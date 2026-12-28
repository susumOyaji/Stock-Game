import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  analyzeHeadlineToEvent,
  buildStockFallbackQueries,
  buildStockSearchQuery,
  getStockMatchTerms,
  type StockMatchTarget,
} from './src/game/newsAnalyzer.ts';
import {
  translateExchangeToJa,
  translateIndustryToJa,
} from './src/game/marketTermsJa.ts';
import type {
  GroundedSource,
  LivePriceQuote,
  MarketBenchmarkPoint,
  MarketBenchmarkQuote,
  SectorId,
  StockNewsItem,
} from './src/game/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Simple 5-minute in-memory cache so we stay polite to public RSS feeds
const CACHE_TTL_MS = 5 * 60 * 1000;
const stockNewsCache = new Map<string, { timestamp: number; items: StockNewsItem[] }>();
let googleNewsCooldownUntil = 0;
const GOOGLE_NEWS_COOLDOWN_MS = 60 * 1000;

interface StockLookupResult {
  symbol: string;
  ticker: string;
  name: string;
  marketLabel: string;
  sector: SectorId;
  priceJpy: number;
  nativePrice: number;
  currency: string;
  usdJpyRate?: number;
  risk: 'low' | 'mid' | 'high';
  volatilityPct: number;
  exchangeLabel: string;
  summary: string;
}

const lookupCache = new Map<string, { timestamp: number; data: StockLookupResult }>();
const liveQuoteCache = new Map<string, { timestamp: number; data: Omit<LivePriceQuote, 'stockId'> }>();
const benchmarkCache = new Map<string, { timestamp: number; data: MarketBenchmarkQuote }>();
const stockDailyCache = new Map<
  string,
  { timestamp: number; data: { currency: string; points: Array<{ timeLabel: string; price: number; nativePrice: number }> } }
>();
const LIVE_QUOTE_CACHE_TTL_MS = 10 * 1000;
const BENCHMARK_CACHE_TTL_MS = 30 * 1000;
const STOCK_DAILY_CACHE_TTL_MS = 5 * 60 * 1000;
let usdJpyCache: { timestamp: number; rate: number } | null = null;
const FX_CACHE_TTL_MS = 60 * 1000;

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json, text/html, */*',
};

function normalizeLookupSymbol(raw: string): { symbol: string; displayTicker: string } | null {
  const cleaned = raw.normalize('NFKC').trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned || cleaned.length > 20) return null;
  if (!/^[A-Z0-9.\-^=]+$/.test(cleaned)) return null;

  // Japanese 4-digit security code (e.g. 7203, 9984) or TSE alphanumeric code (e.g. 130A, 215A)
  if (/^[0-9]{4}$/.test(cleaned) || /^[0-9]{3}[A-Z]$/.test(cleaned)) {
    return { symbol: `${cleaned}.T`, displayTicker: cleaned };
  }
  if (/^([0-9]{4}|[0-9]{3}[A-Z])\.T$/.test(cleaned)) {
    return { symbol: cleaned, displayTicker: cleaned.replace(/\.T$/, '') };
  }
  return { symbol: cleaned, displayTicker: cleaned };
}

function mapYahooSectorToGameSector(
  sector: string,
  industry: string,
  quoteType: string,
  displayName: string
): SectorId {
  const combined = `${sector} ${industry} ${displayName}`.toLowerCase();
  if (/純金|ゴールド|gold|silver|原油|oil|energy|basic materials|metals|mining|trading|商社/.test(combined)) {
    return 'energy';
  }
  if (/healthcare|pharma|biotech|medical|薬品|製薬|医療/.test(combined)) {
    return 'bio';
  }
  if (/financial|bank|insurance|証券|銀行|金融|フィナンシャル/.test(combined)) {
    return 'finance';
  }
  if (/consumer defensive|food|beverage|tobacco|grocery|食品|飲料|水産|小売|エンタメ|ゲーム|game/.test(combined)) {
    return 'food';
  }
  if (/technology|software|semiconductor|communication|electronic|internet|半導体|電機|通信|ai|情報/.test(combined)) {
    return 'tech';
  }
  if (quoteType === 'ETF' && /s&p|nasdaq|qqq|tech/.test(combined)) {
    return 'tech';
  }
  return 'infra';
}

function mapMarketLabel(
  symbol: string,
  currency: string,
  quoteType: string,
  exchangeName: string,
  displayName: string
): string {
  const lowerName = displayName.toLowerCase();
  if (/純金|ゴールド|gold|silver|crude|oil|commodity|先物/.test(lowerName) || quoteType === 'FUTURE') {
    return 'コモディティ';
  }
  if (quoteType === 'MUTUALFUND') {
    return '投資信託';
  }
  if (symbol.endsWith('.T') || exchangeName === 'JPX' || currency === 'JPY') {
    return '日本株';
  }
  if (quoteType === 'ETF' && currency === 'USD') {
    return '米国ETF';
  }
  if (currency === 'USD' || /^(NMS|NYQ|NGM|NCM|ASE|PCX|BTS|NASDAQ|NYSE)/i.test(exchangeName)) {
    return '米国株';
  }
  return 'カスタム';
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: YAHOO_HEADERS });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseNumericText(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[,+\s円$%]/g, '').replace(/−/g, '-');
  if (!cleaned || cleaned === '---' || cleaned === '--') return undefined;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

function mapStockToYahooJpSymbol(id: string, ticker: string): string | null {
  if (id === 'orukan') return '0331418A'; // eMAXIS Slim 全世界株式（オール・カントリー）
  const normalized = normalizeLookupSymbol(ticker);
  return normalized ? normalized.symbol : null;
}

async function scrapeYahooJpQuote(
  symbol: string
): Promise<{
  nativePrice: number;
  currency: string;
  changeValue?: number;
  changePct?: number;
  sourceUrl: string;
  source: 'yahoo_jp';
} | null> {
  const sourceUrl = `https://finance.yahoo.co.jp/quote/${encodeURIComponent(symbol)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(sourceUrl, {
      signal: controller.signal,
      headers: { ...YAHOO_HEADERS, Accept: 'text/html' },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const numSpans = [...html.matchAll(/class="[^"]*StyledNumber__value[^"]*"[^>]*>([^<]+)</g)].map(
      (m) => m[1].trim()
    );
    const nativePrice = parseNumericText(numSpans[0]);
    if (nativePrice === undefined || nativePrice <= 0) return null;

    const changeValue = parseNumericText(numSpans[1]);
    const changePctRaw = parseNumericText(numSpans[2]);
    const isJpy = symbol.endsWith('.T') || /^[0-9]{7}[A-Z0-9]$/.test(symbol);

    return {
      nativePrice,
      currency: isJpy ? 'JPY' : 'USD',
      changeValue,
      changePct: changePctRaw !== undefined ? changePctRaw / 100 : undefined,
      sourceUrl,
      source: 'yahoo_jp',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function formatDateLabelInTz(unixSec: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(new Date(unixSec * 1000));
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (m && d) return `${m}/${d}`;
  } catch {
    // fallback below
  }
  const date = new Date(unixSec * 1000);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

async function fetchYahooBenchmarkQuote(
  symbol: string,
  label: string,
  nowIso: string
): Promise<MarketBenchmarkQuote | null> {
  const data = await fetchJsonWithTimeout<{
    chart?: {
      result?: Array<{
        meta?: {
          regularMarketPrice?: number;
          chartPreviousClose?: number;
          previousClose?: number;
          regularMarketTime?: number;
          exchangeTimezoneName?: string;
        };
        timestamp?: number[];
        indicators?: {
          quote?: Array<{ close?: Array<number | null> }>;
        };
      }>;
    };
  }>(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2mo&interval=1d`,
    5000
  );
  const result = data?.chart?.result?.[0];
  const meta = result?.meta;
  const nativePrice = meta?.regularMarketPrice;
  if (typeof nativePrice !== 'number' || !Number.isFinite(nativePrice) || nativePrice <= 0) {
    return null;
  }

  const timeZone =
    typeof meta?.exchangeTimezoneName === 'string' && meta.exchangeTimezoneName
      ? meta.exchangeTimezoneName
      : symbol === '^N225'
        ? 'Asia/Tokyo'
        : 'America/New_York';

  const rawTimestamps = Array.isArray(result?.timestamp) ? result.timestamp : [];
  const rawCloses = Array.isArray(result?.indicators?.quote?.[0]?.close)
    ? result.indicators.quote[0].close
    : [];

  // Deduplicate by trading-day date label in the exchange timezone
  const dailyBars: Array<{ timeLabel: string; price: number }> = [];
  const len = Math.min(rawTimestamps.length, rawCloses.length);
  for (let i = 0; i < len; i++) {
    const ts = rawTimestamps[i];
    const close = rawCloses[i];
    if (
      typeof ts === 'number' &&
      Number.isFinite(ts) &&
      typeof close === 'number' &&
      Number.isFinite(close) &&
      close > 0
    ) {
      const dateLabel = formatDateLabelInTz(ts, timeZone);
      const roundedPrice = Number(close.toFixed(2));
      const last = dailyBars[dailyBars.length - 1];
      if (last && last.timeLabel === dateLabel) {
        dailyBars[dailyBars.length - 1] = { timeLabel: dateLabel, price: roundedPrice };
      } else {
        dailyBars.push({ timeLabel: dateLabel, price: roundedPrice });
      }
    }
  }

  const latestTimeSec =
    typeof meta?.regularMarketTime === 'number' && Number.isFinite(meta.regularMarketTime)
      ? meta.regularMarketTime
      : Math.floor(Date.now() / 1000);
  const latestDateLabel = formatDateLabelInTz(latestTimeSec, timeZone);
  const latestRoundedPrice = Number(nativePrice.toFixed(2));
  if (dailyBars.length === 0) {
    dailyBars.push({ timeLabel: latestDateLabel, price: latestRoundedPrice });
  } else {
    const last = dailyBars[dailyBars.length - 1];
    if (last.timeLabel === latestDateLabel) {
      dailyBars[dailyBars.length - 1] = { timeLabel: latestDateLabel, price: latestRoundedPrice };
    } else {
      dailyBars.push({ timeLabel: latestDateLabel, price: latestRoundedPrice });
    }
  }

  const allPoints: MarketBenchmarkPoint[] = [];
  for (let i = 1; i < dailyBars.length; i++) {
    const prevClose = dailyBars[i - 1].price;
    const bar = dailyBars[i];
    if (prevClose > 0) {
      allPoints.push({
        timeLabel: bar.timeLabel,
        price: bar.price,
        changePct: Number(((bar.price - prevClose) / prevClose).toFixed(6)),
      });
    }
  }

  const fallbackPrev = meta?.previousClose ?? meta?.chartPreviousClose;
  if (
    allPoints.length === 0 &&
    typeof fallbackPrev === 'number' &&
    Number.isFinite(fallbackPrev) &&
    fallbackPrev > 0
  ) {
    allPoints.push({
      timeLabel: latestDateLabel,
      price: latestRoundedPrice,
      changePct: Number(((nativePrice - fallbackPrev) / fallbackPrev).toFixed(6)),
    });
  }

  const MAX_DAYS = 30;
  const history = allPoints.slice(-MAX_DAYS);
  const latestChangePct =
    history.length > 0
      ? history[history.length - 1].changePct
      : typeof fallbackPrev === 'number' && Number.isFinite(fallbackPrev) && fallbackPrev > 0
        ? Number(((nativePrice - fallbackPrev) / fallbackPrev).toFixed(6))
        : 0;

  return {
    symbol,
    label,
    price: latestRoundedPrice,
    changePct: latestChangePct,
    updatedAt: nowIso,
    history,
  };
}

async function fetchYahooChartQuote(
  symbol: string
): Promise<{
  nativePrice: number;
  currency: string;
  changeValue?: number;
  changePct?: number;
  sourceUrl: string;
  source: 'yahoo_chart';
} | null> {
  const data = await fetchJsonWithTimeout<{
    chart?: {
      result?: Array<{
        meta?: {
          regularMarketPrice?: number;
          chartPreviousClose?: number;
          previousClose?: number;
          currency?: string;
        };
      }>;
    };
  }>(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`,
    4500
  );
  const meta = data?.chart?.result?.[0]?.meta;
  const nativePrice = meta?.regularMarketPrice;
  if (typeof nativePrice !== 'number' || !Number.isFinite(nativePrice) || nativePrice <= 0) {
    return null;
  }
  const prev = meta?.previousClose ?? meta?.chartPreviousClose;
  const changeValue =
    typeof prev === 'number' && Number.isFinite(prev) && prev > 0 ? nativePrice - prev : undefined;
  const changePct =
    changeValue !== undefined && typeof prev === 'number' && prev > 0 ? changeValue / prev : undefined;
  return {
    nativePrice,
    currency: (meta?.currency ?? 'USD').toUpperCase(),
    changeValue: changeValue !== undefined ? Number(changeValue.toFixed(2)) : undefined,
    changePct,
    sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`,
    source: 'yahoo_chart',
  };
}

async function fetchUsdJpyRate(forceRefresh = false): Promise<number> {
  if (!forceRefresh && usdJpyCache && Date.now() - usdJpyCache.timestamp < FX_CACHE_TTL_MS) {
    return usdJpyCache.rate;
  }
  // Scrape USD/JPY directly from Yahoo! Finance Japan first
  const jpFx = await scrapeYahooJpQuote('USDJPY=X');
  if (jpFx && jpFx.nativePrice > 50 && jpFx.nativePrice < 300) {
    usdJpyCache = { timestamp: Date.now(), rate: jpFx.nativePrice };
    return jpFx.nativePrice;
  }
  const data = await fetchJsonWithTimeout<{
    chart?: { result?: Array<{ meta?: { regularMarketPrice?: number } }> };
  }>('https://query1.finance.yahoo.com/v8/finance/chart/USDJPY=X?range=1d&interval=1d', 4500);
  const rate = data?.chart?.result?.[0]?.meta?.regularMarketPrice;
  if (typeof rate === 'number' && Number.isFinite(rate) && rate > 50 && rate < 300) {
    usdJpyCache = { timestamp: Date.now(), rate };
    return rate;
  }
  return usdJpyCache?.rate ?? 150;
}

async function fetchJapaneseStockTitle(symbol: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`https://finance.yahoo.co.jp/quote/${encodeURIComponent(symbol)}`, {
      signal: controller.signal,
      headers: { ...YAHOO_HEADERS, Accept: 'text/html' },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/<title>([^<]+)<\/title>/i);
    if (!match?.[1]) return null;
    const rawTitle = decodeXmlEntities(match[1]);
    // Example: "ソフトバンクグループ(株)【9984】：株価・株式情報（夜間PTS含む） - Yahoo!ファイナンス"
    const cleaned = rawTitle
      .replace(/【[^】]+】.*$/, '')
      .replace(/：.*$/, '')
      .replace(/-\s*Yahoo!.*$/i, '')
      .replace(/[（(]株[）)]/g, '')
      .trim();
    return cleaned.length >= 1 ? cleaned : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface RawRssItem {
  title: string;
  link?: string;
  description?: string;
  pubDate?: string;
  sourceName: string;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeHttpUrl(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return undefined;
}

function extractTag(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match && match[1] ? decodeXmlEntities(match[1]) : '';
}

function unwrapBingNewsUrl(rawLink: string): string | undefined {
  const sanitized = sanitizeHttpUrl(rawLink);
  if (!sanitized) return undefined;
  try {
    const parsed = new URL(sanitized);
    if (
      parsed.hostname.endsWith('bing.com') &&
      parsed.pathname.includes('/news/apiclick.aspx')
    ) {
      const target = parsed.searchParams.get('url');
      const unwrapped = sanitizeHttpUrl(target);
      if (unwrapped) return unwrapped;
    }
  } catch {
    // fall back to original sanitized URL
  }
  return sanitized;
}

function parseRssXml(xml: string, defaultSourceName: string): RawRssItem[] {
  const items: RawRssItem[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  for (const rawItem of itemMatches) {
    const title = extractTag(rawItem, 'title');
    if (!title) continue;
    const rawLink = extractTag(rawItem, 'link');
    const description = extractTag(rawItem, 'description');
    const pubDate = extractTag(rawItem, 'pubDate');
    const feedSource = extractTag(rawItem, 'News:Source') || extractTag(rawItem, 'source');

    // Clean Google News trailing " - メディア名" from title when source exists
    const cleanTitle =
      feedSource && title.endsWith(` - ${feedSource}`)
        ? title.slice(0, -(feedSource.length + 3)).trim()
        : title;

    const isRedundantDesc =
      !description ||
      description === title ||
      description === cleanTitle ||
      description.startsWith(cleanTitle.slice(0, 20));

    items.push({
      title: cleanTitle,
      link: unwrapBingNewsUrl(rawLink),
      description: isRedundantDesc ? undefined : description,
      pubDate,
      sourceName: feedSource || defaultSourceName,
    });
  }
  return items;
}

function formatDateLabel(pubDate?: string): string {
  if (!pubDate) return '最新';
  const d = new Date(pubDate);
  if (Number.isNaN(d.getTime())) return '最新';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

async function fetchRssFeedWithStatus(
  url: string,
  sourceName: string,
  timeoutMs = 6000
): Promise<{ items: RawRssItem[]; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; KabuQuestReader/1.0)',
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
      },
    });
    if (!res.ok) return { items: [], status: res.status };
    const xml = await res.text();
    return { items: parseRssXml(xml, sourceName), status: res.status };
  } catch {
    return { items: [], status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRssFeed(url: string, sourceName: string, timeoutMs = 6000): Promise<RawRssItem[]> {
  const { items } = await fetchRssFeedWithStatus(url, sourceName, timeoutMs);
  return items;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/live-prices', async (req, res) => {
    const forceRefresh = Boolean(req.body?.forceRefresh);
    const rawStocks: unknown = req.body?.stocks;
    const targets = Array.isArray(rawStocks)
      ? rawStocks
          .slice(0, 40)
          .map((item) => {
            const rec = (item ?? {}) as Record<string, unknown>;
            const id = String(rec.id ?? '').trim().slice(0, 40);
            const ticker = String(rec.ticker ?? '').trim().slice(0, 20);
            return id && ticker ? { id, ticker } : null;
          })
          .filter((x): x is { id: string; ticker: string } => x !== null)
      : [];

    if (targets.length === 0) {
      res.status(400).json({ error: '取得対象の銘柄が指定されていません。' });
      return;
    }

    const nowIso = new Date().toISOString();
    const needsFx = targets.some((t) => {
      const sym = mapStockToYahooJpSymbol(t.id, t.ticker);
      return sym ? !sym.endsWith('.T') && !/^[0-9]{7}[A-Z0-9]$/.test(sym) : false;
    });
    const fetchBenchmarks = async () => {
      const fetchOne = async (sym: string, label: string): Promise<MarketBenchmarkQuote | null> => {
        const cached = benchmarkCache.get(sym);
        if (!forceRefresh && cached && Date.now() - cached.timestamp < BENCHMARK_CACHE_TTL_MS) {
          return cached.data;
        }
        const quote = await fetchYahooBenchmarkQuote(sym, label, nowIso);
        if (!quote) return cached?.data ?? null;
        benchmarkCache.set(sym, { timestamp: Date.now(), data: quote });
        return quote;
      };
      const [nikkei, sp500] = await Promise.all([
        fetchOne('^N225', '日経平均'),
        fetchOne('^GSPC', 'S&P500'),
      ]);
      return {
        nikkei: nikkei ?? undefined,
        sp500: sp500 ?? undefined,
      };
    };

    const [usdJpyRate, benchmarks] = await Promise.all([
      needsFx ? fetchUsdJpyRate(forceRefresh) : Promise.resolve(usdJpyCache?.rate ?? null),
      fetchBenchmarks(),
    ]);

    const quotes: LivePriceQuote[] = [];
    const errors: string[] = [];

    await Promise.all(
      targets.map(async (target) => {
        const symbol = mapStockToYahooJpSymbol(target.id, target.ticker);
        if (!symbol) {
          errors.push(target.ticker);
          return;
        }

        const cached = liveQuoteCache.get(symbol);
        if (!forceRefresh && cached && Date.now() - cached.timestamp < LIVE_QUOTE_CACHE_TTL_MS) {
          quotes.push({ ...cached.data, stockId: target.id });
          return;
        }

        let scraped:
          | {
              nativePrice: number;
              currency: string;
              changeValue?: number;
              changePct?: number;
              sourceUrl: string;
              source: 'yahoo_jp' | 'yahoo_chart';
            }
          | null = await scrapeYahooJpQuote(symbol);

        if (!scraped) {
          // Fallback to Yahoo chart endpoint for US ETFs (e.g. VOO) that return 404 on finance.yahoo.co.jp
          const fallbackSym = target.id === 'orukan' ? 'ACWI' : symbol;
          scraped = await fetchYahooChartQuote(fallbackSym);
        }

        if (!scraped) {
          errors.push(target.ticker);
          return;
        }

        const fx = scraped.currency === 'USD' ? (usdJpyRate ?? (await fetchUsdJpyRate())) : 1;
        const rawJpy =
          scraped.currency === 'JPY'
            ? scraped.nativePrice
            : scraped.currency === 'USD'
              ? scraped.nativePrice * fx
              : scraped.nativePrice;
        const priceJpy = Math.max(1, Math.round(rawJpy));

        const payload: Omit<LivePriceQuote, 'stockId'> = {
          symbol,
          priceJpy,
          nativePrice: Number(scraped.nativePrice.toFixed(scraped.currency === 'JPY' ? 1 : 2)),
          currency: scraped.currency,
          changeValue: scraped.changeValue,
          changePct: scraped.changePct,
          source: scraped.source,
          sourceUrl: scraped.sourceUrl,
          updatedAt: nowIso,
        };
        liveQuoteCache.set(symbol, { timestamp: Date.now(), data: payload });
        quotes.push({ ...payload, stockId: target.id });
      })
    );

    if (quotes.length === 0) {
      res.status(502).json({
        error: 'Yahoo!ファイナンス Japan から現在価格を取得できませんでした。時間をおいて再試行してください。',
      });
      return;
    }

    res.json({
      fetchedAt: nowIso,
      usdJpyRate: usdJpyRate !== null ? Number(usdJpyRate.toFixed(2)) : null,
      benchmarks,
      quotes,
      errors,
    });
  });

  const resolvedJpSymbolCache = new Map<string, string | null>();
  async function searchYahooJpSymbol(query: string): Promise<string | null> {
    const key = query.normalize('NFKC').trim().toLowerCase();
    if (!key || key.length < 2) return null;
    if (resolvedJpSymbolCache.has(key)) {
      return resolvedJpSymbolCache.get(key) ?? null;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(
        `https://finance.yahoo.co.jp/search/?query=${encodeURIComponent(query.trim())}`,
        {
          signal: controller.signal,
          headers: { ...YAHOO_HEADERS, Accept: 'text/html' },
        }
      );
      if (!res.ok) return null;
      const html = await res.text();
      const match = html.match(/quote\/([0-9]{4}|[0-9]{3}[A-Z])\.T/);
      const found = match?.[1] ? `${match[1].toUpperCase()}.T` : null;
      resolvedJpSymbolCache.set(key, found);
      return found;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  app.post('/api/stock-daily-history', async (req, res) => {
    const forceRefresh = Boolean(req.body?.forceRefresh);
    const rawStocks: unknown = req.body?.stocks;
    const targets = Array.isArray(rawStocks)
      ? rawStocks
          .slice(0, 16)
          .map((item) => {
            const rec = (item ?? {}) as Record<string, unknown>;
            const id = String(rec.id ?? '').trim().slice(0, 40);
            const ticker = String(rec.ticker ?? '').trim().slice(0, 20);
            const name = String(rec.name ?? '').trim().slice(0, 60);
            return id && (ticker || name) ? { id, ticker, name } : null;
          })
          .filter((x): x is { id: string; ticker: string; name: string } => x !== null)
      : [];

    if (targets.length === 0) {
      res.json({ histories: {}, fetchedAt: new Date().toISOString() });
      return;
    }

    const resolveChartSymbol = (id: string, ticker: string): string | null => {
      if (id === 'orukan') return 'ACWI';
      const normalized = normalizeLookupSymbol(ticker);
      return normalized ? normalized.symbol : null;
    };

    type ChartApiResponse = {
      chart?: {
        result?: Array<{
          meta?: {
            currency?: string;
            regularMarketPrice?: number;
            regularMarketTime?: number;
            exchangeTimezoneName?: string;
          };
          timestamp?: number[];
          indicators?: {
            quote?: Array<{ close?: Array<number | null> }>;
          };
        }>;
      };
    };

    const needsFx = targets.some((t) => {
      const sym = resolveChartSymbol(t.id, t.ticker);
      return sym ? !sym.endsWith('.T') : false;
    });
    const usdJpyRate = needsFx ? await fetchUsdJpyRate(false) : (usdJpyCache?.rate ?? 150);

    const histories: Record<
      string,
      { currency: string; points: Array<{ timeLabel: string; price: number; nativePrice: number }> }
    > = {};

    await Promise.all(
      targets.map(async (target) => {
        let symbol = resolveChartSymbol(target.id, target.ticker);

        let cached = symbol ? stockDailyCache.get(symbol) : undefined;
        if (!forceRefresh && cached && Date.now() - cached.timestamp < STOCK_DAILY_CACHE_TTL_MS) {
          histories[target.id] = cached.data;
          return;
        }

        let data = symbol
          ? await fetchJsonWithTimeout<ChartApiResponse>(
              `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2mo&interval=1d`,
              5000
            )
          : null;

        const hasUsableChartData = (resObj: NonNullable<ChartApiResponse['chart']>['result'] extends Array<infer T> | undefined ? T | undefined : never): boolean => {
          if (!resObj?.meta) return false;
          const regPrice = resObj.meta.regularMarketPrice;
          if (typeof regPrice === 'number' && Number.isFinite(regPrice) && regPrice > 0) {
            return true;
          }
          const closes = resObj.indicators?.quote?.[0]?.close;
          return Array.isArray(closes) && closes.some((c) => typeof c === 'number' && Number.isFinite(c) && c > 0);
        };

        let result = data?.chart?.result?.[0];
        let meta = result?.meta;

        // Fallback: resolve Japanese TSE code by stock name/ticker (e.g. "KOA" -> "6999.T")
        if (!hasUsableChartData(result)) {
          const searchQuery =
            target.name && target.name !== target.ticker
              ? target.name
              : target.ticker && target.ticker !== 'MYSTK'
                ? target.ticker
                : '';
          if (searchQuery) {
            const jpSym =
              (await searchYahooJpSymbol(searchQuery)) ??
              (target.ticker && target.ticker !== searchQuery && target.ticker !== 'MYSTK'
                ? await searchYahooJpSymbol(target.ticker)
                : null);
            if (jpSym && jpSym !== symbol) {
              symbol = jpSym;
              cached = stockDailyCache.get(symbol);
              if (!forceRefresh && cached && Date.now() - cached.timestamp < STOCK_DAILY_CACHE_TTL_MS) {
                histories[target.id] = cached.data;
                return;
              }
              data = await fetchJsonWithTimeout<ChartApiResponse>(
                `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2mo&interval=1d`,
                5000
              );
              result = data?.chart?.result?.[0];
              meta = result?.meta;
            }
          }
        }

        if (!symbol || !result || !meta || !hasUsableChartData(result)) {
          if (cached) histories[target.id] = cached.data;
          return;
        }

        const currency = (meta.currency ?? (symbol.endsWith('.T') ? 'JPY' : 'USD')).toUpperCase();
        const fx = currency === 'USD' ? usdJpyRate : 1;
        const timeZone =
          typeof meta.exchangeTimezoneName === 'string' && meta.exchangeTimezoneName
            ? meta.exchangeTimezoneName
            : symbol.endsWith('.T')
              ? 'Asia/Tokyo'
              : 'America/New_York';

        const rawTimestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
        const rawCloses = Array.isArray(result.indicators?.quote?.[0]?.close)
          ? result.indicators.quote[0].close
          : [];

        const deduped: Array<{ timeLabel: string; price: number; nativePrice: number }> = [];
        const len = Math.min(rawTimestamps.length, rawCloses.length);
        for (let i = 0; i < len; i++) {
          const ts = rawTimestamps[i];
          const close = rawCloses[i];
          if (
            typeof ts === 'number' &&
            Number.isFinite(ts) &&
            typeof close === 'number' &&
            Number.isFinite(close) &&
            close > 0
          ) {
            const label = formatDateLabelInTz(ts, timeZone);
            const pt = {
              timeLabel: label,
              nativePrice: Number(close.toFixed(currency === 'JPY' ? 1 : 2)),
              price: Math.max(1, Math.round(close * fx)),
            };
            const last = deduped[deduped.length - 1];
            if (last && last.timeLabel === label) {
              deduped[deduped.length - 1] = pt;
            } else {
              deduped.push(pt);
            }
          }
        }

        if (
          typeof meta.regularMarketPrice === 'number' &&
          Number.isFinite(meta.regularMarketPrice) &&
          meta.regularMarketPrice > 0
        ) {
          const latestTs =
            typeof meta.regularMarketTime === 'number' && Number.isFinite(meta.regularMarketTime)
              ? meta.regularMarketTime
              : Math.floor(Date.now() / 1000);
          const latestLabel = formatDateLabelInTz(latestTs, timeZone);
          const latestPt = {
            timeLabel: latestLabel,
            nativePrice: Number(meta.regularMarketPrice.toFixed(currency === 'JPY' ? 1 : 2)),
            price: Math.max(1, Math.round(meta.regularMarketPrice * fx)),
          };
          const last = deduped[deduped.length - 1];
          if (last && last.timeLabel === latestLabel) {
            deduped[deduped.length - 1] = latestPt;
          } else {
            deduped.push(latestPt);
          }
        }

        const payload = {
          currency,
          points: deduped.slice(-45),
        };
        if (payload.points.length > 0) {
          stockDailyCache.set(symbol, { timestamp: Date.now(), data: payload });
          histories[target.id] = payload;
        }
      })
    );

    res.json({ histories, fetchedAt: new Date().toISOString() });
  });

  app.post('/api/lookup-stock', async (req, res) => {
    const rawQuery = typeof req.body?.query === 'string' ? req.body.query : '';
    const normalized = normalizeLookupSymbol(rawQuery);
    if (!normalized) {
      res.status(400).json({
        error: '有効な証券コードまたはティッカーを入力してください（例：7203、9984、MSFT、AAPL、VOO）。',
      });
      return;
    }

    const cached = lookupCache.get(normalized.symbol);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      res.json(cached.data);
      return;
    }

    type ChartResponse = {
      chart?: {
        result?: Array<{
          meta?: {
            symbol?: string;
            currency?: string;
            exchangeName?: string;
            fullExchangeName?: string;
            instrumentType?: string;
            regularMarketPrice?: number;
            longName?: string;
            shortName?: string;
          };
          indicators?: {
            quote?: Array<{ close?: Array<number | null> }>;
          };
        }>;
      };
    };

    type SearchResponse = {
      quotes?: Array<{
        symbol?: string;
        quoteType?: string;
        longname?: string;
        shortname?: string;
        exchDisp?: string;
        sector?: string;
        industry?: string;
      }>;
    };

    const isJapan = normalized.symbol.endsWith('.T');
    const [chartRes, searchRes, jpTitle, fxRate] = await Promise.all([
      fetchJsonWithTimeout<ChartResponse>(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(normalized.symbol)}?range=1y&interval=1wk`
      ),
      fetchJsonWithTimeout<SearchResponse>(
        `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(normalized.symbol)}&quotesCount=1&newsCount=0`
      ),
      isJapan ? fetchJapaneseStockTitle(normalized.symbol) : Promise.resolve(null),
      isJapan ? Promise.resolve(1) : fetchUsdJpyRate(),
    ]);

    const chartResult = chartRes?.chart?.result?.[0];
    const meta = chartResult?.meta;
    const nativePrice = meta?.regularMarketPrice;

    if (!chartResult || typeof nativePrice !== 'number' || !Number.isFinite(nativePrice) || nativePrice <= 0) {
      res.status(404).json({
        error: `「${rawQuery.trim()}」の銘柄情報が見つかりませんでした。日本株は4桁コード（例：7203）、米国株はティッカー（例：MSFT）をお試しください。`,
      });
      return;
    }

    const searchQuote = searchRes?.quotes?.[0];
    const currency = (meta?.currency ?? 'USD').toUpperCase();
    const quoteType = (searchQuote?.quoteType ?? meta?.instrumentType ?? 'EQUITY').toUpperCase();
    const exchangeName = meta?.exchangeName ?? meta?.fullExchangeName ?? '';
    const rawExchangeLabel = searchQuote?.exchDisp ?? meta?.fullExchangeName ?? exchangeName;
    const exchangeLabel = translateExchangeToJa(rawExchangeLabel);

    const fallbackName =
      meta?.longName ||
      searchQuote?.longname ||
      meta?.shortName ||
      searchQuote?.shortname ||
      normalized.displayTicker;
    const name = (jpTitle || fallbackName).trim().slice(0, 40);

    const marketLabel = mapMarketLabel(normalized.symbol, currency, quoteType, exchangeName, name);
    const sector = mapYahooSectorToGameSector(
      searchQuote?.sector ?? '',
      searchQuote?.industry ?? '',
      quoteType,
      name
    );

    // Estimate annualized volatility from weekly closing prices (converted cleanly to risk tier)
    const closes = (chartResult.indicators?.quote?.[0]?.close ?? []).filter(
      (c): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0
    );
    let annualizedVol = 0.25;
    if (closes.length >= 8) {
      const returns: number[] = [];
      for (let i = 1; i < closes.length; i++) {
        returns.push((closes[i] - closes[i - 1]) / closes[i - 1]);
      }
      const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
      const variance = returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / returns.length;
      annualizedVol = Math.sqrt(variance) * Math.sqrt(52);
    }
    const risk: 'low' | 'mid' | 'high' =
      annualizedVol <= 0.21 ? 'low' : annualizedVol >= 0.36 ? 'high' : 'mid';

    const usdJpyRate = currency === 'USD' ? Number(fxRate.toFixed(1)) : undefined;
    const rawPriceJpy = currency === 'JPY' ? nativePrice : currency === 'USD' ? nativePrice * fxRate : nativePrice;
    const priceJpy = Math.max(100, Math.min(1000000, Math.round(rawPriceJpy / 10) * 10));

    const summaryParts = [exchangeLabel || marketLabel];
    if (searchQuote?.industry) {
      summaryParts.push(translateIndustryToJa(searchQuote.industry));
    }

    const result: StockLookupResult = {
      symbol: meta?.symbol ?? normalized.symbol,
      ticker: normalized.displayTicker,
      name,
      marketLabel,
      sector,
      priceJpy,
      nativePrice: Number(nativePrice.toFixed(2)),
      currency,
      usdJpyRate,
      risk,
      volatilityPct: Math.round(annualizedVol * 100),
      exchangeLabel,
      summary: summaryParts.join(' · ').slice(0, 95),
    };

    lookupCache.set(normalized.symbol, { timestamp: Date.now(), data: result });
    res.json(result);
  });

  type DiscoverMarket = 'all' | 'jp' | 'us';
  type DiscoverStyle = 'growth' | 'dividend' | 'value' | 'momentum';
  type ReplacePolicy = 'near_budget' | 'same_sector' | 'diversify' | 'defensive' | 'momentum';

  interface DiscoveredStockItem {
    ticker: string;
    name: string;
    marketLabel: '日本株' | '米国株' | '米国ETF';
    sector: SectorId;
    risk: 'low' | 'mid' | 'high';
    reason: string;
    nativePrice?: number;
    nativeCurrency?: string;
    dailyChangePct?: number;
    suggestedShares?: number;
    suggestedCostJpy?: number;
    budgetDiffJpy?: number;
  }

  interface LiveDiscoverOptions {
    targetSector?: SectorId;
    excludeSector?: SectorId;
    preferLowRisk?: boolean;
    reasonPrefix?: string;
    budgetJpy?: number;
    usdJpyRate?: number;
    budgetMode?: boolean;
  }

  const VALID_SECTORS: ReadonlySet<string> = new Set([
    'tech',
    'finance',
    'infra',
    'food',
    'energy',
    'bio',
  ]);
  const VALID_RISKS: ReadonlySet<string> = new Set(['low', 'mid', 'high']);
  const VALID_MARKETS: ReadonlySet<string> = new Set(['日本株', '米国株', '米国ETF']);
  const VALID_REPLACE_POLICIES: ReadonlySet<string> = new Set([
    'near_budget',
    'same_sector',
    'diversify',
    'defensive',
    'momentum',
  ]);

  const SECTOR_JP_LABEL: Record<SectorId, string> = {
    tech: 'テクノロジー・AI',
    finance: '金融・銀行',
    infra: '自動車・インフラ',
    food: '食品・エンタメ',
    energy: '商社・資源・金',
    bio: '製薬・ヘルスケア',
  };

  const SECTOR_JP_SEARCH_QUERY: Record<SectorId, string> = {
    tech: '半導体 AI ソフトウェア',
    finance: '銀行 金融 保険',
    infra: '自動車 機械 インフラ',
    food: '食品 小売 エンタメ',
    energy: '総合商社 エネルギー 資源',
    bio: '製薬 医療 ヘルスケア',
  };

  const SECTOR_US_SEARCH_QUERY: Record<SectorId, string> = {
    tech: 'semiconductor software AI',
    finance: 'bank financial insurance',
    infra: 'industrial aerospace infrastructure',
    food: 'consumer staples food retail',
    energy: 'energy oil mining',
    bio: 'healthcare pharma biotech',
  };

  const MARKET_LABEL_PROMPT: Record<DiscoverMarket, string> = {
    all: '日本株・米国株・米国ETFをバランスよく',
    jp: '東証上場の日本株のみ',
    us: '米国株・米国ETFのみ',
  };

  const STYLE_PROMPT: Record<DiscoverStyle, string> = {
    growth: '成長性・AI・業績拡大が期待される',
    dividend: '高配当・株主還元・増配実績が魅力的な',
    value: '割安感があり財務基盤が安定している',
    momentum: '直近の好決算・材料・テーマ性で注目されている',
  };

  const REPLACE_POLICY_PROMPT: Record<ReplacePolicy, string> = {
    near_budget: '売却予定金額に近い購入額（日本株は100株単位、米国株・ETFは1株単位）で買える業績堅調・流動性の高い候補',
    same_sector: '同じ業種・セクター内で業績・トレンドがより堅調な乗換候補',
    diversify: '損切り銘柄とは異なる業種・セクターでリスク分散できる候補',
    defensive: '配当・財務安定性・ディフェンシブ性に優れ下値抵抗力が期待できる候補',
    momentum: '直近の好決算・資金流入・上昇モメンタムが強い入れ替え候補',
  };

  function computeBudgetMatch(
    item: DiscoveredStockItem,
    budgetJpy: number,
    usdJpyRate: number
  ): {
    suggestedShares: number;
    suggestedCostJpy: number;
    budgetDiffJpy: number;
    score: number;
  } | null {
    if (!Number.isFinite(budgetJpy) || budgetJpy <= 0) return null;
    if (
      typeof item.nativePrice !== 'number' ||
      !Number.isFinite(item.nativePrice) ||
      item.nativePrice <= 0
    ) {
      return null;
    }
    const isUsd = item.nativeCurrency === 'USD';
    const unitPriceJpy = isUsd ? item.nativePrice * usdJpyRate : item.nativePrice;
    if (!Number.isFinite(unitPriceJpy) || unitPriceJpy <= 0) return null;

    const isJpLot = item.marketLabel === '日本株';
    const lotSize = isJpLot ? 100 : 1;
    const lotCostJpy = unitPriceJpy * lotSize;

    const floorLots = Math.floor(budgetJpy / lotCostJpy);
    const ceilLots = Math.max(1, Math.ceil(budgetJpy / lotCostJpy));
    let bestLots = ceilLots;
    if (floorLots >= 1) {
      const floorCost = floorLots * lotCostJpy;
      const ceilCost = ceilLots * lotCostJpy;
      const floorDiff = Math.abs(budgetJpy - floorCost);
      const ceilDiff = Math.abs(ceilCost - budgetJpy);
      bestLots = ceilDiff < floorDiff * 0.72 ? ceilLots : floorLots;
    }

    const suggestedShares = bestLots * lotSize;
    const suggestedCostJpy = Math.round(suggestedShares * unitPriceJpy);
    const budgetDiffJpy = suggestedCostJpy - Math.round(budgetJpy);
    const diffRatio = Math.abs(budgetDiffJpy) / budgetJpy;

    let score = diffRatio;
    if (budgetDiffJpy > budgetJpy * 0.08) score += 0.2;
    if (isJpLot && item.nativePrice < 100 && budgetJpy >= 15000) score += 0.6;
    if (isJpLot && bestLots > 5) score += 0.08;
    if (isJpLot && bestLots > 1) score += 0.012 * Math.min(bestLots - 1, 5);
    if (!isJpLot && unitPriceJpy > budgetJpy * 1.15) score += 0.5;

    return { suggestedShares, suggestedCostJpy, budgetDiffJpy, score };
  }

  function applyBudgetScoring(
    items: DiscoveredStockItem[],
    budgetJpy: number,
    usdJpyRate: number,
    limit: number
  ): DiscoveredStockItem[] {
    const scored = items.map((item) => {
      const match = computeBudgetMatch(item, budgetJpy, usdJpyRate);
      if (!match) return { item, score: 99 };
      return {
        item: {
          ...item,
          suggestedShares: match.suggestedShares,
          suggestedCostJpy: match.suggestedCostJpy,
          budgetDiffJpy: match.budgetDiffJpy,
        },
        score: match.score,
      };
    });
    scored.sort((a, b) => a.score - b.score);
    return scored.slice(0, limit).map((s) => s.item);
  }

  function extractJsonArrayFromText(rawText: string): unknown[] | null {
    const trimmed = rawText.trim();
    if (!trimmed) return null;

    const candidates: string[] = [trimmed];
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch?.[1]) {
      candidates.unshift(fenceMatch[1].trim());
    }
    const startIdx = trimmed.indexOf('[');
    const endIdx = trimmed.lastIndexOf(']');
    if (startIdx !== -1 && endIdx > startIdx) {
      candidates.push(trimmed.slice(startIdx, endIdx + 1));
    }

    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate) as unknown;
        if (Array.isArray(parsed)) return parsed;
        if (
          parsed &&
          typeof parsed === 'object' &&
          'items' in parsed &&
          Array.isArray((parsed as { items?: unknown }).items)
        ) {
          return (parsed as { items: unknown[] }).items;
        }
      } catch {
        // try next candidate
      }
    }
    return null;
  }

  let sharedGeminiClient: GoogleGenAI | null = null;
  function getGeminiClient(): GoogleGenAI | null {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) return null;
    if (!sharedGeminiClient) {
      sharedGeminiClient = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
    return sharedGeminiClient;
  }

  const JP_THEME_TO_US_QUERY: Array<[RegExp, string]> = [
    [/半導体|ウエハ|露光|メモリ|chip/i, 'semiconductor'],
    [/ai|人工知能|生成ai|gpu/i, 'artificial intelligence'],
    [/データセンター|クラウド|サーバー/i, 'data center cloud'],
    [/防衛|宇宙|航空|ドローン/i, 'defense aerospace'],
    [/高配当|配当|インカム/i, 'high dividend ETF'],
    [/インバウンド|観光|旅行|ホテル|航空/i, 'travel hotel airline'],
    [/銀行|金融|保険|金利/i, 'bank financial'],
    [/製薬|医療|バイオ|ヘルスケア/i, 'biotech pharma'],
    [/エネルギー|電力|原子力|原油|商社/i, 'energy power'],
    [/金|ゴールド|鉱山|資源/i, 'gold mining'],
    [/自動車|ev|自動運転/i, 'electric vehicle auto'],
    [/食品|飲料|小売|消費/i, 'consumer staples'],
    [/ゲーム|エンタメ|メディア/i, 'video game entertainment'],
    [/不動産|reit|リート/i, 'REIT real estate'],
    [/ロボット|自動化|fa/i, 'robotics automation'],
    [/サイバー|セキュリティ/i, 'cybersecurity'],
  ];

  const JP_ETF_SKIP_RE =
    /日経レバ|ダブルインバース|ブル2倍|ベア|連動型上場投信|上場投信|ETF|ETN|レバレッジ|インバース|REIT|リート/i;

  function translateThemeToUsQuery(theme: string): string {
    for (const [re, query] of JP_THEME_TO_US_QUERY) {
      if (re.test(theme)) return query;
    }
    if (/^[A-Za-z0-9\s.\-]+$/.test(theme)) return theme;
    return 'growth stocks';
  }

  async function discoverJapanStocksLive(
    style: DiscoverStyle,
    theme: string,
    excludeSet: Set<string>,
    limit: number,
    options?: LiveDiscoverOptions
  ): Promise<{ items: DiscoveredStockItem[]; sources: GroundedSource[] }> {
    const items: DiscoveredStockItem[] = [];
    const fallbackItems: DiscoveredStockItem[] = [];
    const sources: GroundedSource[] = [];
    const seen = new Set<string>();
    const wantsEtf = /etf|リート|reit|投信/i.test(theme);
    const effectiveTheme =
      theme || (options?.targetSector ? SECTOR_JP_SEARCH_QUERY[options.targetSector] : '');

    if (effectiveTheme) {
      const [rss1, rss2] = await Promise.all([
        fetchRssFeed(
          `https://news.google.com/rss/search?q=${encodeURIComponent(`${effectiveTheme} 株価・株式情報 Yahoo!ファイナンス`)}&hl=ja&gl=JP&ceid=JP:ja`,
          'Yahoo!ファイナンス',
          5500
        ),
        fetchRssFeed(
          `https://news.google.com/rss/search?q=${encodeURIComponent(`${effectiveTheme} 関連株 銘柄 注目`)}&hl=ja&gl=JP&ceid=JP:ja`,
          'Googleニュース',
          5500
        ),
      ]);
      const allNews = [...rss1, ...rss2];
      const codeToNews = new Map<string, RawRssItem>();
      for (const article of allNews) {
        const matches = [...article.title.matchAll(/【([0-9]{4}|[0-9]{3}[A-Z])】/g)];
        for (const m of matches) {
          const code = m[1].toUpperCase();
          if (excludeSet.has(code) || codeToNews.has(code)) continue;
          codeToNews.set(code, article);
        }
      }

      const candidateCodes = Array.from(codeToNews.keys()).slice(0, 12);
      const enriched = await Promise.all(
        candidateCodes.map(async (code) => {
          const sym = `${code}.T`;
          const [jpTitle, quote] = await Promise.all([
            fetchJapaneseStockTitle(sym),
            fetchYahooChartQuote(sym),
          ]);
          return { code, jpTitle, quote, article: codeToNews.get(code) };
        })
      );

      for (const row of enriched) {
        if (items.length >= limit) break;
        if (!row.jpTitle || seen.has(row.code)) continue;
        if (!wantsEtf && JP_ETF_SKIP_RE.test(row.jpTitle)) continue;
        const detectedSector = mapYahooSectorToGameSector('', effectiveTheme, 'EQUITY', row.jpTitle);
        if (options?.excludeSector && detectedSector === options.excludeSector) continue;
        seen.add(row.code);

        const chgText =
          typeof row.quote?.changePct === 'number'
            ? `前日比 ${row.quote.changePct >= 0 ? '+' : ''}${(row.quote.changePct * 100).toFixed(2)}%`
            : '';
        const headline = (row.article?.title ?? '')
          .replace(/【[^】]+】.*$/, '')
          .replace(/：株価・株式情報.*$/, '')
          .trim()
          .slice(0, 56);
        const prefix =
          options?.reasonPrefix ??
          (theme ? `「${theme}」関連の注目ニュースで浮上` : `「${effectiveTheme}」分野の注目銘柄`);
        const reasonParts = [
          prefix,
          chgText,
          headline && !headline.includes(row.jpTitle) ? `（${headline}）` : '',
        ].filter(Boolean);

        const absChg = Math.abs(row.quote?.changePct ?? 0);
        const risk: 'low' | 'mid' | 'high' =
          absChg >= 0.04 ? 'high' : style === 'dividend' || style === 'value' ? 'low' : 'mid';

        const candidate: DiscoveredStockItem = {
          ticker: row.code,
          name: row.jpTitle.slice(0, 40),
          marketLabel: '日本株',
          sector: detectedSector,
          risk,
          reason: reasonParts.join(' · ').slice(0, 150),
          nativePrice: row.quote?.nativePrice,
          nativeCurrency: row.quote?.currency ?? 'JPY',
          dailyChangePct: row.quote?.changePct,
        };
        if (options?.preferLowRisk && risk === 'high') {
          fallbackItems.push(candidate);
        } else {
          items.push(candidate);
        }
        if (row.article?.link) {
          sources.push({
            url: row.article.link,
            title: `${row.jpTitle}（${row.article.sourceName}）`.slice(0, 70),
          });
        }
      }
    }

    if (items.length < limit) {
      const rankingMeta: Record<DiscoverStyle, { url: string; label: string; metricUnit: string }> = {
        growth: {
          url: 'https://finance.yahoo.co.jp/stocks/ranking/tradingValueHigh?market=all&term=daily',
          label: '売買代金ランキング上位',
          metricUnit: '売買代金上位・主力の注目株',
        },
        dividend: {
          url: 'https://finance.yahoo.co.jp/stocks/ranking/dividendYield?market=all',
          label: '予想配当利回りランキング上位',
          metricUnit: '高配当利回りランキング掲載',
        },
        value: {
          url: 'https://finance.yahoo.co.jp/stocks/ranking/lowPer?market=all',
          label: '低PERランキング上位',
          metricUnit: '割安指標（低PER）ランキング掲載',
        },
        momentum: {
          url: 'https://finance.yahoo.co.jp/stocks/ranking/up?market=all&term=daily',
          label: '値上がり率ランキング上位',
          metricUnit: '値上がり率ランキング掲載',
        },
      };
      const volumeRanking = {
        url: 'https://finance.yahoo.co.jp/stocks/ranking/volume?market=all&term=daily',
        label: '出来高ランキング上位',
        metricUnit: '出来高上位の流動性銘柄',
      };

      const useBudgetPool = Boolean(options?.budgetJpy && options.budgetJpy > 0);
      const rankingTargets = useBudgetPool
        ? options?.budgetMode
          ? [
              { ...rankingMeta.growth, kind: 'growth' as const },
              { ...rankingMeta.dividend, kind: 'dividend' as const },
              { ...rankingMeta.value, kind: 'value' as const },
              { ...volumeRanking, kind: 'volume' as const },
            ]
          : [
              { ...rankingMeta[style], kind: style },
              ...(style !== 'growth' ? [{ ...rankingMeta.growth, kind: 'growth' as const }] : []),
              ...(style !== 'dividend' ? [{ ...rankingMeta.dividend, kind: 'dividend' as const }] : []),
              { ...volumeRanking, kind: 'volume' as const },
            ]
        : [{ ...rankingMeta[style], kind: style }];

      const fetchRankingRows = async (target: {
        url: string;
        label: string;
        metricUnit: string;
        kind: DiscoverStyle | 'volume';
      }) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5500);
        try {
          const res = await fetch(target.url, {
            signal: controller.signal,
            headers: { ...YAHOO_HEADERS, Accept: 'text/html' },
          });
          if (!res.ok) return { target, rows: [] as string[] };
          const html = await res.text();
          return {
            target,
            rows: [...html.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0]),
          };
        } catch {
          return { target, rows: [] as string[] };
        } finally {
          clearTimeout(timer);
        }
      };

      const rankingResults = await Promise.all(rankingTargets.map(fetchRankingRows));
      const poolLimit = useBudgetPool ? 160 : limit;
      const budgetItems: DiscoveredStockItem[] = [];

      for (const { target, rows } of rankingResults) {
        let addedFromRanking = 0;

        for (const rowHtml of rows) {
          if (!useBudgetPool && items.length >= poolLimit) break;
          const codeMatch = rowHtml.match(/quote\/([0-9]{4}|[0-9]{3}[A-Z])\.T/);
          if (!codeMatch?.[1]) continue;
          const code = codeMatch[1].toUpperCase();
          if (seen.has(code) || excludeSet.has(code)) continue;

          const plain = decodeXmlEntities(rowHtml);
          const nameMatch = plain.match(/^\d+\s+(.+?)\s+(?:[0-9]{4}|[0-9]{3}[A-Z])\s+(東証[A-Z]+)/);
          const rawName = (nameMatch?.[1] ?? '')
            .replace(/[（(]株[）)]/g, '')
            .replace(/投資法人/g, '')
            .trim();
          const board = nameMatch?.[2] ?? '東証';
          if (!rawName || rawName.length < 2) continue;
          if (!wantsEtf && JP_ETF_SKIP_RE.test(rawName)) continue;

          const pctMatch = plain.match(/([+-]?\d+(?:\.\d+)?)\s*%/);
          const perMatch = plain.match(/(?:\(連\)|\(単\)|（連）|（単）)\s*(\d+(?:\.\d+)?)\s*$/);
          const priceMatch = plain.match(/掲示板\s+([\d,]+(?:\.\d+)?)/);
          const parsedPrice = priceMatch?.[1]
            ? Number(priceMatch[1].replace(/,/g, ''))
            : undefined;
          if (useBudgetPool && (!parsedPrice || !Number.isFinite(parsedPrice) || parsedPrice <= 0)) {
            continue;
          }

          let detail = target.metricUnit;
          if (target.kind === 'dividend' && pctMatch) {
            const yieldVal = pctMatch[1].replace(/^\+/, '');
            detail = `${board} · 予想配当利回り ${yieldVal}%（ランキング上位）`;
          } else if (target.kind === 'momentum' && pctMatch) {
            detail = `${board} · 前日比 ${pctMatch[1]}% の急上昇（値上がり率上位）`;
          } else if (target.kind === 'value' && perMatch) {
            detail = `${board} · 予想PER ${perMatch[1]}倍 の割安圏（低PER上位）`;
          } else if (target.kind === 'growth' && pctMatch) {
            detail = `${board} · 前日比 ${pctMatch[1]}% · 売買代金トップ級の注目株`;
          } else if (target.kind === 'volume' && pctMatch) {
            detail = `${board} · 前日比 ${pctMatch[1]}% · 出来高上位`;
          }
          if (priceMatch?.[1]) {
            detail = `${detail}（直近値 ${priceMatch[1]}円）`;
          }

          seen.add(code);
          const detectedSector = mapYahooSectorToGameSector('', '', 'EQUITY', rawName);
          const parsedPct = pctMatch?.[1] ? Number(pctMatch[1]) / 100 : undefined;
          const risk: 'low' | 'mid' | 'high' =
            target.kind === 'momentum'
              ? 'high'
              : target.kind === 'dividend' || target.kind === 'value'
                ? 'low'
                : 'mid';
          const candidate: DiscoveredStockItem = {
            ticker: code,
            name: rawName.slice(0, 40),
            marketLabel: '日本株',
            sector: detectedSector,
            risk,
            reason: (options?.reasonPrefix ? `${options.reasonPrefix} · ${detail}` : detail).slice(0, 150),
            nativePrice: Number.isFinite(parsedPrice) ? parsedPrice : undefined,
            nativeCurrency: 'JPY',
            dailyChangePct:
              target.kind !== 'dividend' && Number.isFinite(parsedPct) ? parsedPct : undefined,
          };

          const isExcludedSector =
            Boolean(options?.excludeSector) && detectedSector === options?.excludeSector;
          const isTargetMismatch =
            Boolean(options?.targetSector) && detectedSector !== options?.targetSector;
          const isRiskMismatch = Boolean(options?.preferLowRisk) && risk === 'high';
          if (isExcludedSector || isTargetMismatch || isRiskMismatch) {
            fallbackItems.push(candidate);
            continue;
          }

          addedFromRanking++;
          if (useBudgetPool) {
            budgetItems.push(candidate);
          } else {
            items.push(candidate);
          }
        }

        if (addedFromRanking > 0) {
          sources.push({
            url: target.url,
            title: `Yahoo!ファイナンス ${target.label}`,
          });
        }
      }

      if (useBudgetPool && options?.budgetJpy) {
        const mergedPool = [...items, ...budgetItems];
        const usdRate = options.usdJpyRate ?? 150;
        const rankedPrimary = applyBudgetScoring(mergedPool, options.budgetJpy, usdRate, limit);
        items.length = 0;
        items.push(...rankedPrimary);
        if (items.length < limit && fallbackItems.length > 0) {
          const allowedFb = fallbackItems.filter(
            (fb) => !(options.excludeSector && fb.sector === options.excludeSector)
          );
          const rankedFb = applyBudgetScoring(
            allowedFb,
            options.budgetJpy,
            usdRate,
            limit - items.length
          );
          items.push(...rankedFb);
        }
        return { items, sources };
      }
    }

    if (items.length < limit && fallbackItems.length > 0) {
      for (const fb of fallbackItems) {
        if (items.length >= limit) break;
        if (options?.excludeSector && fb.sector === options.excludeSector) continue;
        items.push(fb);
      }
    }

    return { items, sources };
  }

  async function discoverUsStocksLive(
    style: DiscoverStyle,
    theme: string,
    excludeSet: Set<string>,
    limit: number,
    options?: LiveDiscoverOptions
  ): Promise<{ items: DiscoveredStockItem[]; sources: GroundedSource[] }> {
    const items: DiscoveredStockItem[] = [];
    const fallbackItems: DiscoveredStockItem[] = [];
    const sources: GroundedSource[] = [];
    const seen = new Set<string>();
    const usQuery =
      theme
        ? translateThemeToUsQuery(theme)
        : options?.targetSector
          ? SECTOR_US_SEARCH_QUERY[options.targetSector]
          : options?.preferLowRisk
            ? 'high dividend ETF'
            : '';

    if (usQuery) {
      const searchData = await fetchJsonWithTimeout<{
        quotes?: Array<{
          symbol?: string;
          shortname?: string;
          longname?: string;
          quoteType?: string;
          sector?: string;
          industry?: string;
          exchDisp?: string;
        }>;
      }>(
        `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(usQuery)}&quotesCount=10&newsCount=0`,
        5000
      );
      const candidates = (searchData?.quotes ?? [])
        .filter((q) => {
          const sym = (q.symbol ?? '').trim().toUpperCase();
          if (!/^[A-Z][A-Z0-9.\-]{0,5}$/.test(sym)) return false;
          if (seen.has(sym) || excludeSet.has(sym)) return false;
          return q.quoteType === 'EQUITY' || q.quoteType === 'ETF';
        })
        .slice(0, limit + 2);

      const enriched = await Promise.all(
        candidates.map(async (c) => ({
          meta: c,
          quote: await fetchYahooChartQuote(c.symbol ?? ''),
        }))
      );

      for (const row of enriched) {
        if (items.length >= limit) break;
        const sym = (row.meta.symbol ?? '').trim().toUpperCase();
        if (!sym || seen.has(sym)) continue;
        seen.add(sym);

        const isEtf = row.meta.quoteType === 'ETF';
        const displayName = (row.meta.longname || row.meta.shortname || sym).trim().slice(0, 40);
        const chgPct = row.quote?.changePct;
        const chgStr =
          typeof chgPct === 'number'
            ? `前日比 ${chgPct >= 0 ? '+' : ''}${(chgPct * 100).toFixed(2)}%`
            : '';
        const priceStr = row.quote?.nativePrice ? `現在値 $${row.quote.nativePrice.toFixed(2)}` : '';
        const industryJa = row.meta.industry ? translateIndustryToJa(row.meta.industry) : '';

        const detectedSector = mapYahooSectorToGameSector(
          row.meta.sector ?? '',
          row.meta.industry ?? '',
          row.meta.quoteType ?? 'EQUITY',
          displayName
        );
        if (options?.excludeSector && detectedSector === options.excludeSector) continue;

        const risk: 'low' | 'mid' | 'high' =
          Math.abs(chgPct ?? 0) >= 0.04 ? 'high' : isEtf ? 'low' : 'mid';
        const prefix =
          options?.reasonPrefix ??
          (theme ? `「${theme}」検索ヒット` : `${SECTOR_JP_LABEL[options?.targetSector ?? detectedSector]}候補`);
        const candidate: DiscoveredStockItem = {
          ticker: sym,
          name: displayName,
          marketLabel: isEtf ? '米国ETF' : '米国株',
          sector: detectedSector,
          risk,
          reason: [prefix, industryJa, priceStr, chgStr]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 150),
          nativePrice: row.quote?.nativePrice,
          nativeCurrency: row.quote?.currency ?? 'USD',
          dailyChangePct: chgPct,
        };
        if (options?.preferLowRisk && risk === 'high') {
          fallbackItems.push(candidate);
        } else {
          items.push(candidate);
        }
        sources.push({
          url: `https://finance.yahoo.com/quote/${encodeURIComponent(sym)}`,
          title: `Yahoo Finance: ${sym}`.slice(0, 70),
        });
      }
    }

    if (items.length < limit) {
      const screenerMap: Record<DiscoverStyle, { scrId: string; label: string }> = {
        growth: { scrId: 'growth_technology_stocks', label: '成長テクノロジー株スクリーナー' },
        dividend: { scrId: 'most_actives', label: '売買活発・配当銘柄スクリーナー' },
        value: { scrId: 'undervalued_large_caps', label: '割安大型株スクリーナー' },
        momentum: { scrId: 'day_gainers', label: '値上がり率上位スクリーナー' },
      };
      const target = screenerMap[style];
      const data = await fetchJsonWithTimeout<{
        finance?: {
          result?: Array<{
            quotes?: Array<{
              symbol?: string;
              shortName?: string;
              longName?: string;
              regularMarketPrice?: number;
              regularMarketChangePercent?: number;
              trailingAnnualDividendYield?: number;
              forwardPE?: number;
              quoteType?: string;
            }>;
          }>;
        };
      }>(
        `https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds=${target.scrId}&count=18`,
        5500
      );

      let quotes = (data?.finance?.result?.[0]?.quotes ?? []).filter((q) => {
        const sym = (q.symbol ?? '').trim().toUpperCase();
        return /^[A-Z][A-Z0-9.\-]{0,5}$/.test(sym) && !seen.has(sym) && !excludeSet.has(sym);
      });
      if (style === 'dividend') {
        const withDiv = quotes.filter((q) => (q.trailingAnnualDividendYield ?? 0) > 0.01);
        if (withDiv.length > 0) {
          quotes = withDiv.sort(
            (a, b) => (b.trailingAnnualDividendYield ?? 0) - (a.trailingAnnualDividendYield ?? 0)
          );
        }
      }

      let added = 0;
      for (const q of quotes) {
        if (items.length >= limit) break;
        const sym = (q.symbol ?? '').trim().toUpperCase();
        if (!sym || seen.has(sym)) continue;
        seen.add(sym);
        added++;

        const displayName = (q.longName || q.shortName || sym).trim().slice(0, 40);
        const parts: string[] = [];
        if (typeof q.regularMarketPrice === 'number') {
          parts.push(`現在値 $${q.regularMarketPrice.toFixed(2)}`);
        }
        if (typeof q.regularMarketChangePercent === 'number') {
          parts.push(
            `前日比 ${q.regularMarketChangePercent >= 0 ? '+' : ''}${q.regularMarketChangePercent.toFixed(2)}%`
          );
        }
        if (
          style === 'dividend' &&
          typeof q.trailingAnnualDividendYield === 'number' &&
          q.trailingAnnualDividendYield > 0
        ) {
          parts.push(`配当利回り ${(q.trailingAnnualDividendYield * 100).toFixed(2)}%`);
        }
        if (style === 'value' && typeof q.forwardPE === 'number' && q.forwardPE > 0) {
          parts.push(`予想PER ${q.forwardPE.toFixed(1)}倍`);
        }
        parts.push(target.label);

        const detectedSector = mapYahooSectorToGameSector('', '', q.quoteType ?? 'EQUITY', displayName);
        const risk: 'low' | 'mid' | 'high' =
          style === 'momentum' || Math.abs(q.regularMarketChangePercent ?? 0) >= 4
            ? 'high'
            : style === 'dividend' || style === 'value'
              ? 'low'
              : 'mid';
        const candidate: DiscoveredStockItem = {
          ticker: sym,
          name: displayName,
          marketLabel: q.quoteType === 'ETF' ? '米国ETF' : '米国株',
          sector: detectedSector,
          risk,
          reason: (options?.reasonPrefix
            ? `${options.reasonPrefix} · ${parts.join(' · ')}`
            : parts.join(' · ')
          ).slice(0, 150),
          nativePrice: typeof q.regularMarketPrice === 'number' ? q.regularMarketPrice : undefined,
          nativeCurrency: 'USD',
          dailyChangePct:
            typeof q.regularMarketChangePercent === 'number'
              ? q.regularMarketChangePercent / 100
              : undefined,
        };
        if (options?.excludeSector && detectedSector === options.excludeSector) {
          continue;
        }
        if (options?.preferLowRisk && risk === 'high') {
          fallbackItems.push(candidate);
          continue;
        }
        if (options?.targetSector && detectedSector !== options.targetSector) {
          fallbackItems.push(candidate);
          continue;
        }
        items.push(candidate);
      }

      if (added > 0) {
        sources.push({
          url: `https://finance.yahoo.com/research-hub/screener/${target.scrId}/`,
          title: `Yahoo Finance: ${target.label}`,
        });
      }
    }

    if (options?.budgetJpy && options.budgetJpy > 0) {
      const usdRate = options.usdJpyRate ?? 150;
      const primary = applyBudgetScoring(items, options.budgetJpy, usdRate, limit);
      if (primary.length < limit && fallbackItems.length > 0) {
        const allowedFb = fallbackItems.filter(
          (fb) => !(options.excludeSector && fb.sector === options.excludeSector)
        );
        const fill = applyBudgetScoring(allowedFb, options.budgetJpy, usdRate, limit - primary.length);
        return { items: [...primary, ...fill], sources };
      }
      return { items: primary, sources };
    }

    if (items.length < limit && fallbackItems.length > 0) {
      for (const fb of fallbackItems) {
        if (items.length >= limit) break;
        if (options?.excludeSector && fb.sector === options.excludeSector) continue;
        items.push(fb);
      }
    }

    return { items, sources };
  }

  app.post('/api/discover-stocks', async (req, res) => {
    const rawMarket = String(req.body?.market ?? 'all').trim();
    const market: DiscoverMarket =
      rawMarket === 'jp' || rawMarket === 'us' ? rawMarket : 'all';

    const rawStyle = String(req.body?.style ?? 'growth').trim();
    const style: DiscoverStyle =
      rawStyle === 'dividend' || rawStyle === 'value' || rawStyle === 'momentum'
        ? rawStyle
        : 'growth';

    const theme = String(req.body?.theme ?? '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 80);

    const excludeTickers = Array.isArray(req.body?.excludeTickers)
      ? req.body.excludeTickers
          .slice(0, 30)
          .map((t: unknown) => String(t ?? '').trim().toUpperCase().replace(/\.T$/i, ''))
          .filter((t: string) => /^[A-Z0-9.\-]{1,12}$/.test(t))
      : [];

    const rawReplace = req.body?.replaceTarget;
    const rawBudget = rawReplace && typeof rawReplace === 'object'
      ? Number((rawReplace as Record<string, unknown>).budgetJpy)
      : NaN;
    const rawUsdJpy = rawReplace && typeof rawReplace === 'object'
      ? Number((rawReplace as Record<string, unknown>).usdJpyRate)
      : NaN;
    const replaceTarget =
      rawReplace && typeof rawReplace === 'object'
        ? {
            ticker: String((rawReplace as Record<string, unknown>).ticker ?? '')
              .trim()
              .toUpperCase()
              .replace(/\.T$/i, '')
              .slice(0, 16),
            name: String((rawReplace as Record<string, unknown>).name ?? '').trim().slice(0, 40),
            sector: VALID_SECTORS.has(String((rawReplace as Record<string, unknown>).sector ?? ''))
              ? (String((rawReplace as Record<string, unknown>).sector) as SectorId)
              : undefined,
            marketLabel: String((rawReplace as Record<string, unknown>).marketLabel ?? '').trim().slice(0, 20),
            dropPct: Number.isFinite(Number((rawReplace as Record<string, unknown>).dropPct))
              ? Number((rawReplace as Record<string, unknown>).dropPct)
              : undefined,
            budgetJpy: Number.isFinite(rawBudget) && rawBudget >= 100 ? Math.round(rawBudget) : undefined,
            usdJpyRate: Number.isFinite(rawUsdJpy) && rawUsdJpy > 50 && rawUsdJpy < 400 ? rawUsdJpy : 150,
            policy: VALID_REPLACE_POLICIES.has(String((rawReplace as Record<string, unknown>).policy ?? ''))
              ? (String((rawReplace as Record<string, unknown>).policy) as ReplacePolicy)
              : ('near_budget' as ReplacePolicy),
          }
        : null;

    const effectiveStyle: DiscoverStyle = replaceTarget
      ? replaceTarget.policy === 'defensive'
        ? 'dividend'
        : replaceTarget.policy === 'momentum'
          ? 'momentum'
          : replaceTarget.policy === 'diversify'
            ? style === 'dividend' || style === 'value'
              ? style
              : 'value'
            : style
      : style;

    const ai = getGeminiClient();
    if (!ai) {
      const excludeSet = new Set<string>(excludeTickers);
      if (replaceTarget?.ticker) excludeSet.add(replaceTarget.ticker);
      const jpLimit = market === 'jp' ? 6 : market === 'us' ? 0 : 3;
      const usLimit = market === 'us' ? 6 : market === 'jp' ? 0 : 3;

      const liveOptions: LiveDiscoverOptions | undefined = replaceTarget
        ? {
            targetSector:
              replaceTarget.policy === 'same_sector' ? replaceTarget.sector : undefined,
            excludeSector:
              replaceTarget.policy === 'diversify' ? replaceTarget.sector : undefined,
            preferLowRisk: replaceTarget.policy === 'defensive',
            budgetJpy: replaceTarget.budgetJpy,
            usdJpyRate: replaceTarget.usdJpyRate,
            budgetMode: replaceTarget.policy === 'near_budget',
            reasonPrefix:
              replaceTarget.policy === 'near_budget' && replaceTarget.budgetJpy
                ? `売却額（約${replaceTarget.budgetJpy.toLocaleString('ja-JP')}円）に近い入替候補`
                : replaceTarget.policy === 'same_sector' && replaceTarget.sector
                  ? `同業種（${SECTOR_JP_LABEL[replaceTarget.sector]}）の入替候補`
                  : replaceTarget.policy === 'diversify' && replaceTarget.sector
                    ? `${SECTOR_JP_LABEL[replaceTarget.sector]}からの分散入替候補`
                    : replaceTarget.policy === 'defensive'
                      ? '安定・低変動重視の入替候補'
                      : '上昇トレンド重視の入替候補',
          }
        : undefined;

      const [jpRes, usRes] = await Promise.all([
        jpLimit > 0
          ? discoverJapanStocksLive(effectiveStyle, theme, excludeSet, jpLimit, liveOptions)
          : Promise.resolve({ items: [] as DiscoveredStockItem[], sources: [] as GroundedSource[] }),
        usLimit > 0
          ? discoverUsStocksLive(effectiveStyle, theme, excludeSet, usLimit, liveOptions)
          : Promise.resolve({ items: [] as DiscoveredStockItem[], sources: [] as GroundedSource[] }),
      ]);

      const merged = [...jpRes.items, ...usRes.items];
      const combinedItems = replaceTarget?.budgetJpy
        ? applyBudgetScoring(merged, replaceTarget.budgetJpy, replaceTarget.usdJpyRate, 6)
        : merged.slice(0, 6);
      const sourceMap = new Map<string, GroundedSource>();
      for (const s of [...jpRes.sources, ...usRes.sources]) {
        const cleanUrl = sanitizeHttpUrl(s.url);
        if (cleanUrl && !sourceMap.has(cleanUrl)) {
          sourceMap.set(cleanUrl, { url: cleanUrl, title: s.title });
        }
      }

      if (combinedItems.length === 0) {
        res.status(502).json({
          error: 'リアルタイム市場データから候補銘柄を取得できませんでした。時間をおいて再試行してください。',
        });
        return;
      }

      res.json({
        items: combinedItems,
        sources: Array.from(sourceMap.values()).slice(0, 8),
        fetchedAt: new Date().toISOString(),
        via: 'yahoo_live',
      });
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    const excludeList = replaceTarget?.ticker
      ? Array.from(new Set([...excludeTickers, replaceTarget.ticker]))
      : excludeTickers;
    const excludeLine =
      excludeList.length > 0
        ? `可能であれば以下の既存登録ティッカーは避け、新しい候補を優先してください: ${excludeList.join(', ')}`
        : '';

    const systemInstruction = [
      'あなたは実在する上場株式・ETFをWeb検索して候補を整理するリサーチアシスタントです。',
      '必ずGoogle検索で直近のニュース・決算・評価を調べ、実在する銘柄のみを選んでください。',
      '日本株の ticker は東証の4桁数字または英数字コード（例: "7203", "8035", "285A"）のみ（.Tは付けない）。',
      '米国株・米国ETFの ticker は正確なティッカー（例: "NVDA", "MSFT", "VOO"）。',
      '出力はJSON配列のみを返してください。前後の説明文やマークダウン装飾は不要です。',
      '各要素のスキーマ: { "ticker": string, "name": string, "marketLabel": "日本株"|"米国株"|"米国ETF", "sector": "tech"|"finance"|"infra"|"food"|"energy"|"bio", "risk": "low"|"mid"|"high", "reason": string }',
      'name は日本語で分かりやすい正式名または通称、reason は直近の業績・材料・強みを1〜2文（80〜130文字以内）で簡潔に日本語で記述してください。',
    ].join('\n');

    const replaceBlock = replaceTarget
      ? [
          `【損切り株の入替条件】`,
          `入替対象: ${replaceTarget.name || '対象銘柄'}${replaceTarget.ticker ? `（${replaceTarget.ticker}）` : ''}${replaceTarget.sector ? ` / 業種: ${SECTOR_JP_LABEL[replaceTarget.sector]}` : ''}${typeof replaceTarget.dropPct === 'number' ? ` / 取得単価比: ${replaceTarget.dropPct.toFixed(1)}%` : ''}`,
          replaceTarget.budgetJpy
            ? `目標購入額（売却予定額）: 約${replaceTarget.budgetJpy.toLocaleString('ja-JP')}円（日本株は100株単位なので1株約${Math.round(replaceTarget.budgetJpy / 100).toLocaleString('ja-JP')}円前後、または複数単元で近い金額。米国株・ETFは1株約${replaceTarget.budgetJpy.toLocaleString('ja-JP')}円以下で近い金額）`
            : '',
          `抽出方針: ${REPLACE_POLICY_PROMPT[replaceTarget.policy]}`,
          'reason には「元の銘柄の代わりとして選ばれる理由（業績・安定性・モメンタム・予算適合性等）」を具体的に書いてください。',
        ]
          .filter(Boolean)
          .join('\n')
      : '';

    const userPrompt = [
      `基準日: ${today}`,
      `対象市場: ${MARKET_LABEL_PROMPT[market]}`,
      `投資スタイル: ${STYLE_PROMPT[effectiveStyle]}銘柄`,
      replaceBlock,
      theme ? `希望テーマ・キーワード: ${theme}` : '希望テーマ: 特に指定なし（今の市場で注目度の高いテーマ）',
      excludeLine,
      '上記条件に合う実在の有力候補を5〜6銘柄ピックアップし、指定のJSON配列のみを返してください。',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: systemInstruction,
        input: userPrompt,
        tools: [{ type: 'google_search' }],
      });

      const rawText = typeof interaction.output_text === 'string' ? interaction.output_text : '';
      const rawItems = extractJsonArrayFromText(rawText);

      if (!rawItems || rawItems.length === 0) {
        console.error('[discover-stocks] Could not parse JSON array from model output:', rawText.slice(0, 400));
        res.status(502).json({
          error: '検索結果を整理できませんでした。キーワードを変えてもう一度お試しください。',
        });
        return;
      }

      const seenTickers = new Set<string>();
      const items: DiscoveredStockItem[] = [];

      for (const entry of rawItems) {
        if (items.length >= 8) break;
        const rec = (entry ?? {}) as Record<string, unknown>;
        const rawTicker = String(rec.ticker ?? '')
          .trim()
          .toUpperCase()
          .replace(/\.T$/i, '');
        const rawName = String(rec.name ?? '').trim().slice(0, 40);
        const rawReason = String(rec.reason ?? '').trim().slice(0, 160);

        if (!rawTicker || !/^[A-Z0-9.\-]{1,12}$/.test(rawTicker) || !rawName) continue;
        if (seenTickers.has(rawTicker)) continue;
        seenTickers.add(rawTicker);

        const isJpCode = /^[0-9]{4}$/.test(rawTicker) || /^[0-9]{3}[A-Z]$/.test(rawTicker);
        const marketCandidate = String(rec.marketLabel ?? '').trim();
        const marketLabel: '日本株' | '米国株' | '米国ETF' = VALID_MARKETS.has(marketCandidate)
          ? (marketCandidate as '日本株' | '米国株' | '米国ETF')
          : isJpCode
            ? '日本株'
            : '米国株';

        const sectorCandidate = String(rec.sector ?? '').trim();
        const sector: SectorId = VALID_SECTORS.has(sectorCandidate)
          ? (sectorCandidate as SectorId)
          : 'infra';

        const riskCandidate = String(rec.risk ?? '').trim();
        const risk: 'low' | 'mid' | 'high' = VALID_RISKS.has(riskCandidate)
          ? (riskCandidate as 'low' | 'mid' | 'high')
          : 'mid';

        items.push({
          ticker: rawTicker,
          name: rawName,
          marketLabel,
          sector,
          risk,
          reason: rawReason || '直近の市場動向や業績面で注目されている銘柄です。',
        });
      }

      if (items.length === 0) {
        res.status(502).json({
          error: '条件に合う有効な銘柄候補が見つかりませんでした。条件を変えて再試行してください。',
        });
        return;
      }

      const sourceMap = new Map<string, GroundedSource>();
      const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
      for (const step of steps) {
        if (step?.type === 'model_output' && Array.isArray(step.content)) {
          for (const block of step.content) {
            if (block?.type === 'text' && Array.isArray(block.annotations)) {
              for (const ann of block.annotations) {
                if (
                  ann?.type === 'url_citation' &&
                  typeof ann.url === 'string' &&
                  /^https?:\/\//i.test(ann.url)
                ) {
                  if (!sourceMap.has(ann.url)) {
                    let title = typeof ann.title === 'string' ? ann.title.trim() : '';
                    if (!title) {
                      try {
                        title = new URL(ann.url).hostname;
                      } catch {
                        title = ann.url;
                      }
                    }
                    sourceMap.set(ann.url, { url: ann.url, title: title.slice(0, 80) });
                  }
                }
              }
            }
          }
        }
      }

      let responseItems = items;
      if (replaceTarget?.budgetJpy) {
        const enriched = await Promise.all(
          items.map(async (item) => {
            const sym =
              item.marketLabel === '日本株' && !item.ticker.endsWith('.T')
                ? `${item.ticker}.T`
                : item.ticker;
            const quote = await fetchYahooChartQuote(sym);
            if (!quote) return item;
            return {
              ...item,
              nativePrice: quote.nativePrice,
              nativeCurrency: quote.currency,
              dailyChangePct: quote.changePct,
            };
          })
        );
        responseItems = applyBudgetScoring(
          enriched,
          replaceTarget.budgetJpy,
          replaceTarget.usdJpyRate,
          6
        );
      }

      res.json({
        items: responseItems,
        sources: Array.from(sourceMap.values()).slice(0, 10),
        fetchedAt: new Date().toISOString(),
        via: 'gemini_search',
      });
    } catch (err: unknown) {
      const status =
        err && typeof err === 'object' && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : 0;
      const message = err instanceof Error ? err.message : String(err);
      console.error('[discover-stocks] Gemini API error:', status, message);

      if (status === 429) {
        res.status(429).json({
          error: '検索リクエストが集中しています。少し時間をおいて再試行してください。',
        });
        return;
      }
      if (status === 401 || status === 403 || status === 400) {
        res.status(502).json({
          error: '検索APIの設定エラーが発生しました。Settings > Secrets の API キー設定をご確認ください。',
        });
        return;
      }
      res.status(502).json({
        error: '有力株の検索に失敗しました。時間をおいてもう一度お試しください。',
      });
    }
  });

  app.post('/api/market-news', async (req, res) => {
    const forceRefresh = Boolean(req.body?.forceRefresh);
    const rawStocks: unknown = req.body?.stocks;
    const stockTargets: StockMatchTarget[] = Array.isArray(rawStocks)
      ? rawStocks
          .slice(0, 40)
          .map((s) => {
            const rec = (s ?? {}) as Record<string, unknown>;
            const id = String(rec.id ?? '').trim().slice(0, 40);
            const name = String(rec.name ?? '').trim().slice(0, 40);
            const ticker = String(rec.ticker ?? '').trim().slice(0, 16);
            return id && name ? { id, name, ticker } : null;
          })
          .filter((x): x is StockMatchTarget => x !== null)
      : [];

    const getStockPubTs = (pubDate?: string): number => {
      if (!pubDate) return 0;
      const ms = new Date(pubDate).getTime();
      return Number.isNaN(ms) ? 0 : ms;
    };

    // Fetch stock-matched RSS headlines in parallel for each active stock
    const fetchForStock = async (
      stock: StockMatchTarget
    ): Promise<{ stockId: string; items: StockNewsItem[]; topPubTs: number }> => {
      const query = buildStockSearchQuery(stock);
      const cacheKey = `${stock.id}::${query}`;
      const existing = stockNewsCache.get(cacheKey);
      if (!forceRefresh && existing && Date.now() - existing.timestamp < CACHE_TTL_MS) {
        return { stockId: stock.id, items: existing.items, topPubTs: 0 };
      }

      const matchTerms = getStockMatchTerms(stock);
      const isStaticQuoteTitle = (title: string): boolean =>
        /：株価・株式情報|株価チャート|リアルタイム株価|企業情報・業績|銘柄詳細|掲示板|株主優待一覧/.test(
          title
        );
      const matchesStockRelevance = (raw: RawRssItem): boolean => {
        if (matchTerms.length === 0) return true;
        const haystack = `${raw.title} ${raw.description ?? ''}`.normalize('NFKC').toLowerCase();
        return matchTerms.some((term) => {
          if (/^[a-z0-9.\-]+$/.test(term)) {
            const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(haystack);
          }
          return haystack.includes(term);
        });
      };

      const countRelevant = (list: RawRssItem[]): number =>
        list.filter((r) => !isStaticQuoteTitle(r.title) && matchesStockRelevance(r)).length;

      let rawItems: RawRssItem[] = [];

      const fetchGoogle = async (q: string): Promise<RawRssItem[]> => {
        if (Date.now() < googleNewsCooldownUntil) return [];
        const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ja&gl=JP&ceid=JP:ja`;
        const { items, status } = await fetchRssFeedWithStatus(url, 'Googleニュース', 5000);
        if (status === 429 || status === 503) {
          googleNewsCooldownUntil = Date.now() + GOOGLE_NEWS_COOLDOWN_MS;
        }
        return items;
      };

      if (Date.now() >= googleNewsCooldownUntil) {
        rawItems = await fetchGoogle(`(${query}) when:7d`);
        if (countRelevant(rawItems) < 2 && Date.now() >= googleNewsCooldownUntil) {
          const monthItems = await fetchGoogle(`(${query}) when:30d`);
          rawItems = [...rawItems, ...monthItems];
        }
        if (countRelevant(rawItems) < 2 && Date.now() >= googleNewsCooldownUntil) {
          const fallbackItems = await fetchGoogle(query);
          rawItems = [...rawItems, ...fallbackItems];
        }
      }

      // Fall back to Bing News RSS (non-OR Japanese queries) whenever Google is rate-limited or sparse
      if (countRelevant(rawItems) < 2) {
        const bingQueries = buildStockFallbackQueries(stock);
        for (const bq of bingQueries) {
          const bingUrl = `https://www.bing.com/news/search?q=${encodeURIComponent(bq)}&format=rss&mkt=ja-JP&setlang=ja-jp`;
          const bingItems = await fetchRssFeed(bingUrl, 'Bingニュース', 5500);
          if (bingItems.length > 0) {
            rawItems = [...rawItems, ...bingItems];
            if (countRelevant(rawItems) >= 3) break;
          }
        }
      }

      // Sort strictly newest-first before filtering and capping
      rawItems.sort((a, b) => getStockPubTs(b.pubDate) - getStockPubTs(a.pubDate));

      const seen = new Set<string>();
      const items: StockNewsItem[] = [];
      let topPubTs = 0;

      for (let i = 0; i < rawItems.length && items.length < 4; i++) {
        const raw = rawItems[i];
        if (isStaticQuoteTitle(raw.title)) continue;
        if (!matchesStockRelevance(raw)) continue;
        const key = raw.title.slice(0, 26);
        if (seen.has(key)) continue;
        seen.add(key);

        if (items.length === 0) {
          topPubTs = getStockPubTs(raw.pubDate);
        }

        const analyzed = analyzeHeadlineToEvent({
          id: `stock_news_${stock.id}_${Date.now()}_${i}`,
          title: raw.title,
          summary: raw.description,
          dateLabel: formatDateLabel(raw.pubDate),
          sourceTitle: raw.sourceName,
          sourceUrl: raw.link,
          isRealNews: true,
          matchedStockIds: [stock.id],
          matchedStockNames: [stock.name],
        });

        items.push({
          id: analyzed.id,
          stockId: stock.id,
          title: analyzed.title,
          sourceTitle: raw.sourceName,
          sourceUrl: raw.link,
          dateLabel: formatDateLabel(raw.pubDate),
          tone: analyzed.tone,
          hintText: analyzed.hintText,
        });
      }

      if (items.length > 0) {
        stockNewsCache.set(cacheKey, { timestamp: Date.now(), items });
      }
      return { stockId: stock.id, items, topPubTs };
    };

    const stockResults = await mapWithConcurrency(stockTargets, 3, (s) => fetchForStock(s));

    const stockNews: Record<string, StockNewsItem[]> = {};
    let totalStockArticles = 0;
    const sourceMap = new Map<string, GroundedSource>();
    for (const r of stockResults) {
      if (r.items.length > 0) {
        stockNews[r.stockId] = r.items;
        totalStockArticles += r.items.length;
        for (const item of r.items) {
          if (item.sourceUrl && !sourceMap.has(item.sourceUrl)) {
            try {
              sourceMap.set(item.sourceUrl, {
                url: item.sourceUrl,
                title: item.sourceTitle ?? new URL(item.sourceUrl).hostname,
              });
            } catch {
              // ignore malformed URLs
            }
          }
        }
      }
    }

    if (totalStockArticles === 0) {
      res.status(502).json({
        error: '銘柄にマッチする公開RSSニュースを取得できませんでした。時間をおいて再試行してください。',
      });
      return;
    }

    res.json({
      fetchedAt: new Date().toISOString(),
      events: [],
      stockNews,
      sources: Array.from(sourceMap.values()),
      via: 'rss_matched',
    });
  });

  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      try {
        const templatePath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(templatePath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        next(e);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer();
