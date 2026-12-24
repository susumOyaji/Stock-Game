import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  analyzeHeadlineToEvent,
  buildStockSearchQuery,
  type StockMatchTarget,
} from './src/game/newsAnalyzer.ts';
import {
  translateExchangeToJa,
  translateIndustryToJa,
} from './src/game/marketTermsJa.ts';
import type {
  GroundedSource,
  LivePriceQuote,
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
const LIVE_QUOTE_CACHE_TTL_MS = 10 * 1000;
let usdJpyCache: { timestamp: number; rate: number } | null = null;
const FX_CACHE_TTL_MS = 60 * 1000;

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json, text/html, */*',
};

function normalizeLookupSymbol(raw: string): { symbol: string; displayTicker: string } | null {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '');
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

function parseRssXml(xml: string, defaultSourceName: string): RawRssItem[] {
  const items: RawRssItem[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  for (const rawItem of itemMatches) {
    const title = extractTag(rawItem, 'title');
    if (!title) continue;
    const rawLink = extractTag(rawItem, 'link');
    const description = extractTag(rawItem, 'description');
    const pubDate = extractTag(rawItem, 'pubDate');
    const feedSource = extractTag(rawItem, 'source');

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
      link: sanitizeHttpUrl(rawLink),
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

async function fetchRssFeed(url: string, sourceName: string, timeoutMs = 6000): Promise<RawRssItem[]> {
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
    if (!res.ok) return [];
    const xml = await res.text();
    return parseRssXml(xml, sourceName);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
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
    const usdJpyRate = needsFx ? await fetchUsdJpyRate(forceRefresh) : usdJpyCache?.rate ?? null;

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
      quotes,
      errors,
    });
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

      const recentUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`(${query}) when:7d`)}&hl=ja&gl=JP&ceid=JP:ja`;
      let rawItems = await fetchRssFeed(recentUrl, 'Googleニュース', 5500);
      if (rawItems.length < 2) {
        const fallbackUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ja&gl=JP&ceid=JP:ja`;
        const fallbackItems = await fetchRssFeed(fallbackUrl, 'Googleニュース', 5500);
        rawItems = [...rawItems, ...fallbackItems];
      }

      // Sort strictly newest-first before filtering and capping
      rawItems.sort((a, b) => getStockPubTs(b.pubDate) - getStockPubTs(a.pubDate));

      const seen = new Set<string>();
      const items: StockNewsItem[] = [];
      let topPubTs = 0;

      for (let i = 0; i < rawItems.length && items.length < 4; i++) {
        const raw = rawItems[i];
        const isStaticQuotePage =
          /：株価・株式情報|株価チャート|リアルタイム株価|企業情報・業績|銘柄詳細|掲示板|株主優待一覧/.test(
            raw.title
          );
        if (isStaticQuotePage) continue;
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

    const stockResults = await Promise.all(stockTargets.map((s) => fetchForStock(s)));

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
