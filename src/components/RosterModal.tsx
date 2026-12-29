import { useState } from 'react';
import {
  Check,
  ExternalLink,
  Loader2,
  PenLine,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { INVESTOR_PRESETS, STOCK_CATALOG } from '../game/data';
import { formatYen } from '../game/engine';
import { formatSummaryToJa } from '../game/marketTermsJa';
import { GroundedSource, SectorId, StockDefinition, StockState } from '../game/types';
import { SectorEmblem } from './SectorEmblem';

interface RosterModalProps {
  selectedIds: string[];
  customStocks: StockDefinition[];
  stockOverrides: Record<string, StockDefinition>;
  hiddenCatalogIds: string[];
  currentStocks?: Record<string, StockState>;
  usdJpyRate?: number | null;
  onApply: (nextIds: string[]) => void;
  onAddCustom: (stock: StockDefinition) => void;
  onUpdateStock: (
    stock: StockDefinition,
    position?: { avgCost: number; avgCostUsd?: number; shares: number }
  ) => void;
  onResetOverride: (id: string) => void;
  onDeleteStock: (id: string) => void;
  onRestoreHiddenCatalog: () => void;
  onClose: () => void;
}

const SECTOR_OPTIONS: Array<{ id: SectorId; label: string; color: string; roleTitle: string }> = [
  { id: 'tech', label: 'テクノロジー・AI', color: '#254E70', roleTitle: 'アタッカー' },
  { id: 'finance', label: '金融・銀行', color: '#4C4A52', roleTitle: 'ストラテジスト' },
  { id: 'infra', label: '自動車・インフラ', color: '#35666B', roleTitle: 'オールラウンダー' },
  { id: 'food', label: '食品・エンタメ', color: '#8E622B', roleTitle: 'タンク' },
  { id: 'energy', label: '商社・資源・金', color: '#185B43', roleTitle: 'サポーター' },
  { id: 'bio', label: '製薬・ヘルスケア', color: '#7A3B5C', roleTitle: 'ヒーラー' },
];

const MARKET_OPTIONS = ['日本株', '米国株', '米国ETF', '投資信託', 'コモディティ', 'カスタム'] as const;

type RiskProfile = 'low' | 'mid' | 'high';
type DiscoverMarket = 'all' | 'jp' | 'us';
type DiscoverStyle = 'growth' | 'dividend' | 'value' | 'momentum';

interface DiscoveredStockItem {
  ticker: string;
  name: string;
  marketLabel: '日本株' | '米国株' | '米国ETF';
  sector: SectorId;
  risk: RiskProfile;
  reason: string;
}

const DISCOVER_MARKETS: Array<{ id: DiscoverMarket; label: string }> = [
  { id: 'all', label: 'すべて' },
  { id: 'jp', label: '日本株' },
  { id: 'us', label: '米国株・ETF' },
];

const DISCOVER_STYLES: Array<{ id: DiscoverStyle; label: string }> = [
  { id: 'growth', label: '成長・AI' },
  { id: 'dividend', label: '高配当' },
  { id: 'value', label: '割安・安定' },
  { id: 'momentum', label: '好決算・話題' },
];

const THEME_SUGGESTIONS = ['半導体', '防衛・インフラ', 'インバウンド', 'データセンター', '高配当大型'];

const RISK_LABEL_JA: Record<RiskProfile, string> = {
  low: '安定',
  mid: '標準',
  high: '高変動',
};

const RISK_BADGE_CLASS: Record<RiskProfile, string> = {
  low: 'bg-[#185B43]/10 text-[#185B43]',
  mid: 'bg-[#254E70]/10 text-[#254E70]',
  high: 'bg-[#B84432]/10 text-[#B84432]',
};

function inferRiskProfile(volatility: number): RiskProfile {
  if (volatility <= 0.075) return 'low';
  if (volatility >= 0.13) return 'high';
  return 'mid';
}

function buildYahooFinanceQuoteUrl(ticker: string, marketLabel: string): string {
  const clean = ticker.trim().toUpperCase().replace(/\.T$/i, '');
  if (!clean) return 'https://finance.yahoo.co.jp/';
  if (marketLabel === '日本株') {
    return `https://finance.yahoo.co.jp/quote/${encodeURIComponent(clean)}.T`;
  }
  if (marketLabel === '米国ETF') {
    return `https://finance.yahoo.com/quote/${encodeURIComponent(clean)}`;
  }
  return `https://finance.yahoo.co.jp/quote/${encodeURIComponent(clean)}`;
}

export function RosterModal({
  selectedIds,
  customStocks,
  stockOverrides,
  hiddenCatalogIds,
  currentStocks,
  usdJpyRate,
  onApply,
  onAddCustom,
  onUpdateStock,
  onResetOverride,
  onDeleteStock,
  onRestoreHiddenCatalog,
  onClose,
}: RosterModalProps) {
  const [draftIds, setDraftIds] = useState<string[]>(selectedIds);
  const [tab, setTab] = useState<'catalog' | 'custom' | 'discover'>('catalog');
  const [marketFilter, setMarketFilter] = useState<string>('all');
  const [editingStock, setEditingStock] = useState<StockDefinition | null>(null);

  const [name, setName] = useState('');
  const [ticker, setTicker] = useState('');
  const [marketLabel, setMarketLabel] = useState<string>('カスタム');
  const [sector, setSector] = useState<SectorId>('tech');
  const [priceInput, setPriceInput] = useState('5000');
  const [risk, setRisk] = useState<RiskProfile>('mid');
  const [summaryInput, setSummaryInput] = useState('');
  const [avgCostInput, setAvgCostInput] = useState('');
  const [avgCostCurrency, setAvgCostCurrency] = useState<'JPY' | 'USD'>('JPY');
  const [sharesInput, setSharesInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [discoverMarket, setDiscoverMarket] = useState<DiscoverMarket>('jp');
  const [discoverStyle, setDiscoverStyle] = useState<DiscoverStyle>('growth');
  const [discoverTheme, setDiscoverTheme] = useState('');
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoverNotice, setDiscoverNotice] = useState<string | null>(null);
  const [discoverItems, setDiscoverItems] = useState<DiscoveredStockItem[]>([]);
  const [discoverSources, setDiscoverSources] = useState<GroundedSource[]>([]);
  const [discoverFetchedAt, setDiscoverFetchedAt] = useState<string | null>(null);
  const [discoverVia, setDiscoverVia] = useState<'gemini_search' | 'yahoo_live' | null>(null);
  const [addingTicker, setAddingTicker] = useState<string | null>(null);
  const [manualFallbackItem, setManualFallbackItem] = useState<DiscoveredStockItem | null>(null);

  const effectiveCatalog = STOCK_CATALOG.filter(
    (item) => !hiddenCatalogIds.includes(item.id)
  ).map((item) => stockOverrides[item.id] ?? item);
  const allTargets = [...effectiveCatalog, ...customStocks];
  const filteredTargets =
    marketFilter === 'all'
      ? allTargets
      : allTargets.filter((item) => item.marketLabel === marketFilter);
  const canDeleteAny = allTargets.length > 1;

  const effectiveFxRate =
    typeof usdJpyRate === 'number' && Number.isFinite(usdJpyRate) && usdJpyRate > 0
      ? usdJpyRate
      : 150;
  const isUsdFormMarket = marketLabel === '米国株' || marketLabel === '米国ETF';

  const resetFormFields = () => {
    setEditingStock(null);
    setName('');
    setTicker('');
    setMarketLabel('カスタム');
    setSector('tech');
    setPriceInput('5000');
    setRisk('mid');
    setSummaryInput('');
    setAvgCostInput('');
    setAvgCostCurrency('JPY');
    setSharesInput('');
    setFormError(null);
    setLookupMessage(null);
    setLookupError(null);
  };

  const openEditForm = (item: StockDefinition) => {
    const live = currentStocks?.[item.id];
    const isUsd =
      item.marketLabel === '米国株' ||
      item.marketLabel === '米国ETF' ||
      live?.nativeCurrency === 'USD';
    const initialShares = live ? live.shares : item.defaultShares ?? 0;
    const initialAvgCostJpy = live ? live.avgCost : item.defaultAvgCost ?? 0;
    const initialAvgCostUsd = live ? live.avgCostUsd : item.defaultAvgCostUsd;

    setEditingStock(item);
    setName(item.name);
    setTicker(item.ticker);
    setMarketLabel(item.marketLabel);
    setSector(item.sector);
    setPriceInput(String(item.basePrice));
    setRisk(inferRiskProfile(item.volatility));
    setSummaryInput(formatSummaryToJa(item.roleSummary));
    setSharesInput(initialShares > 0 ? String(initialShares) : '');
    if (isUsd && typeof initialAvgCostUsd === 'number' && initialAvgCostUsd > 0) {
      setAvgCostCurrency('USD');
      setAvgCostInput(String(initialAvgCostUsd));
    } else if (initialAvgCostJpy > 0) {
      setAvgCostCurrency('JPY');
      setAvgCostInput(String(initialAvgCostJpy));
    } else {
      setAvgCostCurrency(isUsd ? 'USD' : 'JPY');
      setAvgCostInput('');
    }
    setFormError(null);
    setLookupMessage(null);
    setLookupError(null);
    setTab('custom');
  };

  const handleSwitchAvgCostCurrency = (nextCur: 'JPY' | 'USD') => {
    if (nextCur === avgCostCurrency) return;
    const raw = avgCostInput.trim();
    const num = Number(raw);
    if (raw && Number.isFinite(num) && num > 0) {
      if (nextCur === 'USD') {
        setAvgCostInput((num / effectiveFxRate).toFixed(2));
      } else {
        setAvgCostInput(String(Math.round(num * effectiveFxRate)));
      }
    }
    setAvgCostCurrency(nextCur);
  };

  const handleLookupStock = async () => {
    const query = ticker.trim();
    if (!query || lookupLoading) {
      setLookupError('先にコードまたはティッカーを入力してください（例：7203、9984、MSFT）。');
      setLookupMessage(null);
      return;
    }

    setLookupLoading(true);
    setLookupError(null);
    setLookupMessage(null);
    setFormError(null);

    try {
      const res = await fetch('/api/lookup-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      const data = (await res.json()) as {
        symbol?: string;
        ticker?: string;
        name?: string;
        marketLabel?: string;
        sector?: SectorId;
        priceJpy?: number;
        nativePrice?: number;
        currency?: string;
        usdJpyRate?: number;
        risk?: RiskProfile;
        summary?: string;
        error?: string;
      };

      if (!res.ok || !data.name || !data.priceJpy) {
        setLookupError(data.error ?? '銘柄情報の取得に失敗しました。手入力も可能です。');
        return;
      }

      setTicker(data.ticker ?? query.toUpperCase());
      setName(data.name);
      if (data.marketLabel) setMarketLabel(data.marketLabel);
      if (data.sector) setSector(data.sector);
      setPriceInput(String(data.priceJpy));
      if (data.risk) setRisk(data.risk);
      if (data.summary) setSummaryInput(formatSummaryToJa(data.summary));

      const normalizedTicker = (data.ticker ?? query).trim().toUpperCase().replace(/\.T$/i, '');
      const normalizedName = data.name.trim().toLowerCase();
      const existingMatch = allTargets.find((item) => {
        if (editingStock && item.id === editingStock.id) return false;
        const itemTicker = item.ticker.trim().toUpperCase().replace(/\.T$/i, '');
        if (normalizedTicker && itemTicker && normalizedTicker !== 'MYSTK' && itemTicker === normalizedTicker) {
          return true;
        }
        return item.name.trim().toLowerCase() === normalizedName;
      });

      const fxNote =
        data.currency === 'USD' && typeof data.nativePrice === 'number' && data.usdJpyRate
          ? `（$${data.nativePrice.toLocaleString('en-US')} × 約${data.usdJpyRate}円換算）`
          : '';
      if (existingMatch) {
        const alreadyApplied = selectedIds.includes(existingMatch.id);
        setLookupError(
          `「${existingMatch.name}（${existingMatch.ticker}）」はすでに${
            alreadyApplied ? '適用済み' : '一覧に登録済み'
          }です。多重登録はできません。`
        );
      } else {
        setLookupMessage(
          `${data.name}（${data.symbol ?? data.ticker}）を自動入力しました · 市場：${data.marketLabel} · 株価：${formatYen(data.priceJpy)}${fxNote}`
        );
      }
    } catch {
      setLookupError('検索サーバーへの接続に失敗しました。通信環境をご確認いただくか、手入力してください。');
    } finally {
      setLookupLoading(false);
    }
  };

  const toggleId = (id: string) => {
    setDraftIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id);
      }
      return Array.from(new Set([...prev, id]));
    });
  };

  const applyPreset = (ids: string[]) => {
    const validIds = Array.from(new Set(ids.filter((id) => allTargets.some((t) => t.id === id))));
    setDraftIds(validIds);
  };

  const normalizeTickerKey = (raw: string): string =>
    raw.trim().toUpperCase().replace(/\.T$/i, '');

  const findDuplicateStock = (
    rawTicker: string,
    rawName: string,
    excludeId?: string
  ): StockDefinition | undefined => {
    const tickerKey = normalizeTickerKey(rawTicker);
    const nameKey = rawName.trim().toLowerCase();
    return allTargets.find((item) => {
      if (excludeId && item.id === excludeId) return false;
      const itemTickerKey = normalizeTickerKey(item.ticker);
      if (tickerKey && tickerKey !== 'MYSTK' && itemTickerKey && itemTickerKey === tickerKey) {
        return true;
      }
      return Boolean(nameKey) && item.name.trim().toLowerCase() === nameKey;
    });
  };

  const liveDuplicate = !editingStock
    ? findDuplicateStock(ticker, name)
    : findDuplicateStock(ticker, name, editingStock.id);

  const handleCreateCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedTicker = ticker.trim().toUpperCase();
    const parsedPrice = Math.round(Number(priceInput));

    if (!trimmedName) {
      setFormError('銘柄名を入力してください。');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 100 || parsedPrice > 1000000) {
      setFormError('参考株価は 100円 〜 1,000,000円 の間で入力してください。');
      return;
    }

    const dup = findDuplicateStock(trimmedTicker, trimmedName, editingStock?.id);
    if (dup) {
      const alreadyApplied = selectedIds.includes(dup.id);
      setFormError(
        `「${dup.name}（${dup.ticker}）」はすでに${
          alreadyApplied ? '適用済み' : '一覧に登録済み'
        }です。多重登録はできません。`
      );
      return;
    }

    const rawAvg = avgCostInput.trim();
    let nextAvgCost = 0;
    let nextAvgCostUsd: number | undefined = undefined;
    if (rawAvg !== '') {
      const parsedAvg = Number(rawAvg);
      const useUsd = isUsdFormMarket && avgCostCurrency === 'USD';
      if (useUsd) {
        if (!Number.isFinite(parsedAvg) || parsedAvg < 0 || parsedAvg > 1000000) {
          setFormError('取得単価（USD）は $0 〜 $1,000,000 の間で入力してください。');
          return;
        }
        if (parsedAvg > 0 && parsedAvg < 0.01) {
          setFormError('取得単価（USD）は $0.01 以上、または空欄（未設定）で入力してください。');
          return;
        }
        if (parsedAvg > 0) {
          nextAvgCostUsd = Math.round(parsedAvg * 100) / 100;
          nextAvgCost = Math.round(nextAvgCostUsd * effectiveFxRate * 100) / 100;
        }
      } else {
        if (!Number.isFinite(parsedAvg) || parsedAvg < 0 || parsedAvg > 100000000) {
          setFormError('取得単価は 0円 〜 100,000,000円 の間で入力してください。');
          return;
        }
        if (parsedAvg > 0 && parsedAvg < 1) {
          setFormError('取得単価は 1円 以上、または空欄（未設定）で入力してください。');
          return;
        }
        if (parsedAvg > 0) {
          nextAvgCost = Math.round(parsedAvg * 100) / 100;
        }
      }
    }

    const rawShares = sharesInput.trim();
    let nextShares = 0;
    if (rawShares !== '') {
      const parsedShares = Number(rawShares);
      if (
        !Number.isFinite(parsedShares) ||
        !Number.isInteger(parsedShares) ||
        parsedShares < 0 ||
        parsedShares > 100000000
      ) {
        setFormError('保有株数は 0 〜 100,000,000 の整数で入力してください。');
        return;
      }
      nextShares = parsedShares;
    }

    if (nextShares > 0 && nextAvgCost <= 0) {
      const live = editingStock ? currentStocks?.[editingStock.id] : undefined;
      nextAvgCost = live && live.price > 0 ? live.price : parsedPrice;
      if (isUsdFormMarket && live?.nativeCurrency === 'USD' && live.nativePrice && live.nativePrice > 0) {
        nextAvgCostUsd = live.nativePrice;
      }
    }

    const sectorMeta = SECTOR_OPTIONS.find((s) => s.id === sector) ?? SECTOR_OPTIONS[0];
    const volatility = risk === 'low' ? 0.06 : risk === 'high' ? 0.17 : 0.1;
    const starAttack = risk === 'low' ? 2 : risk === 'high' ? 5 : 3;
    const starDefense = risk === 'low' ? 5 : risk === 'high' ? 2 : 3;

    const defaultSummary = `ユーザー設定銘柄（${sectorMeta.label} · ${
      risk === 'low' ? '安定型' : risk === 'high' ? 'ハイリスク型' : '標準型'
    }）`;

    if (editingStock) {
      const updatedStock: StockDefinition = {
        ...editingStock,
        name: trimmedName,
        ticker: trimmedTicker || editingStock.ticker,
        marketLabel: marketLabel || editingStock.marketLabel,
        sector,
        sectorLabel: sectorMeta.label,
        roleTitle: sectorMeta.roleTitle,
        roleSummary: summaryInput.trim() || defaultSummary,
        basePrice: parsedPrice,
        volatility,
        trendBias: risk === 'high' ? 0.022 : risk === 'mid' ? 0.015 : 0.01,
        accentHex: sectorMeta.color,
        starAttack,
        starDefense,
        defaultAvgCost: nextAvgCost > 0 ? nextAvgCost : undefined,
        defaultAvgCostUsd: nextAvgCostUsd,
        defaultShares: nextShares > 0 ? nextShares : undefined,
      };
      onUpdateStock(updatedStock, {
        avgCost: nextAvgCost,
        avgCostUsd: nextAvgCostUsd,
        shares: nextShares,
      });
      resetFormFields();
      setTab('catalog');
      return;
    }

    const newStock: StockDefinition = {
      id: `custom_${Date.now()}`,
      name: trimmedName,
      ticker: trimmedTicker || 'MYSTK',
      marketLabel: marketLabel || 'カスタム',
      sector,
      sectorLabel: sectorMeta.label,
      roleTitle: sectorMeta.roleTitle,
      roleSummary: summaryInput.trim() || defaultSummary,
      basePrice: parsedPrice,
      volatility,
      trendBias: risk === 'high' ? 0.022 : risk === 'mid' ? 0.015 : 0.01,
      accentHex: sectorMeta.color,
      starAttack,
      starDefense,
      isCustom: true,
      defaultAvgCost: nextAvgCost > 0 ? nextAvgCost : undefined,
      defaultAvgCostUsd: nextAvgCostUsd,
      defaultShares: nextShares > 0 ? nextShares : undefined,
    };

    onAddCustom(newStock);
    setDraftIds((prev) => (prev.includes(newStock.id) ? prev : [...prev, newStock.id]));
    resetFormFields();
    setTab('catalog');
  };

  const openPrefilledCustom = (item: DiscoveredStockItem) => {
    resetFormFields();
    setTicker(item.ticker);
    setName(item.name);
    setMarketLabel(item.marketLabel);
    setSector(item.sector);
    setRisk(item.risk);
    setSummaryInput(item.reason.slice(0, 100));
    setLookupError('自動株価取得ができなかったため、参考株価をご確認のうえ追加してください。');
    setManualFallbackItem(null);
    setTab('custom');
  };

  const handleDiscoverStocks = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (discoverLoading) return;

    setDiscoverLoading(true);
    setDiscoverError(null);
    setDiscoverNotice(null);
    setManualFallbackItem(null);

    try {
      const excludeTickers = allTargets
        .map((s) => normalizeTickerKey(s.ticker))
        .filter((t) => Boolean(t) && t !== 'MYSTK')
        .slice(0, 30);

      const res = await fetch('/api/discover-stocks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          market: discoverMarket,
          style: discoverStyle,
          theme: discoverTheme.trim(),
          excludeTickers,
        }),
      });
      const data = (await res.json()) as {
        items?: DiscoveredStockItem[];
        sources?: GroundedSource[];
        fetchedAt?: string;
        via?: 'gemini_search' | 'yahoo_live';
        error?: string;
      };

      if (!res.ok || !Array.isArray(data.items) || data.items.length === 0) {
        setDiscoverError(data.error ?? '有力株の検索に失敗しました。条件を変えて再試行してください。');
        return;
      }

      setDiscoverItems(data.items);
      setDiscoverSources(Array.isArray(data.sources) ? data.sources : []);
      setDiscoverFetchedAt(data.fetchedAt ?? null);
      setDiscoverVia(data.via ?? null);
    } catch {
      setDiscoverError('検索サーバーへの接続に失敗しました。通信環境をご確認のうえ再試行してください。');
    } finally {
      setDiscoverLoading(false);
    }
  };

  const handleAddDiscoveredStock = async (item: DiscoveredStockItem) => {
    if (addingTicker) return;
    setDiscoverError(null);
    setDiscoverNotice(null);
    setManualFallbackItem(null);

    const existing = findDuplicateStock(item.ticker, item.name);
    if (existing) {
      if (!draftIds.includes(existing.id)) {
        setDraftIds((prev) => [...prev, existing.id]);
      }
      setDiscoverNotice(`「${existing.name}（${existing.ticker}）」はすでに登録済みのため選択枠に反映しました。`);
      return;
    }

    setAddingTicker(item.ticker);
    try {
      const res = await fetch('/api/lookup-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: item.ticker }),
      });
      const data = (await res.json()) as {
        symbol?: string;
        ticker?: string;
        name?: string;
        marketLabel?: string;
        sector?: SectorId;
        priceJpy?: number;
        nativePrice?: number;
        currency?: string;
        usdJpyRate?: number;
        risk?: RiskProfile;
        summary?: string;
        error?: string;
      };

      if (!res.ok || !data.name || !data.priceJpy) {
        setDiscoverError(
          `「${item.name}（${item.ticker}）」の実値取得に失敗しました。手入力で追加することもできます。`
        );
        setManualFallbackItem(item);
        return;
      }

      const resolvedTicker = (data.ticker ?? item.ticker).trim().toUpperCase();
      const resolvedName = data.name.trim();
      const resolvedDup = findDuplicateStock(resolvedTicker, resolvedName);
      if (resolvedDup) {
        if (!draftIds.includes(resolvedDup.id)) {
          setDraftIds((prev) => [...prev, resolvedDup.id]);
        }
        setDiscoverNotice(
          `「${resolvedDup.name}（${resolvedDup.ticker}）」はすでに登録済みのため二重登録せず選択枠に反映しました。`
        );
        return;
      }

      const resolvedSector: SectorId = data.sector ?? item.sector;
      const resolvedRisk: RiskProfile = data.risk ?? item.risk;
      const sectorMeta = SECTOR_OPTIONS.find((s) => s.id === resolvedSector) ?? SECTOR_OPTIONS[0];
      const volatility = resolvedRisk === 'low' ? 0.06 : resolvedRisk === 'high' ? 0.17 : 0.1;
      const starAttack = resolvedRisk === 'low' ? 2 : resolvedRisk === 'high' ? 5 : 3;
      const starDefense = resolvedRisk === 'low' ? 5 : resolvedRisk === 'high' ? 2 : 3;
      const summaryText = item.reason.trim().slice(0, 100) || (data.summary ? formatSummaryToJa(data.summary) : '');

      const newStock: StockDefinition = {
        id: `custom_${Date.now()}_${resolvedTicker.replace(/[^A-Z0-9]/g, '')}`,
        name: resolvedName,
        ticker: resolvedTicker,
        marketLabel: data.marketLabel ?? item.marketLabel,
        sector: resolvedSector,
        sectorLabel: sectorMeta.label,
        roleTitle: sectorMeta.roleTitle,
        roleSummary: summaryText || `注目銘柄（${sectorMeta.label}）`,
        basePrice: data.priceJpy,
        volatility,
        trendBias: resolvedRisk === 'high' ? 0.022 : resolvedRisk === 'mid' ? 0.015 : 0.01,
        accentHex: sectorMeta.color,
        starAttack,
        starDefense,
        isCustom: true,
      };

      onAddCustom(newStock);
      setDraftIds((prev) => (prev.includes(newStock.id) ? prev : [...prev, newStock.id]));

      const fxNote =
        data.currency === 'USD' && typeof data.nativePrice === 'number' && data.usdJpyRate
          ? `（$${data.nativePrice.toLocaleString('en-US')} × 約${data.usdJpyRate}円）`
          : '';
      setDiscoverNotice(
        `「${newStock.name}（${newStock.ticker}）」を ${formatYen(newStock.basePrice)}${fxNote} で追加し、選択枠に入れました。`
      );
    } catch {
      setDiscoverError(`「${item.name}」の株価取得中に通信エラーが発生しました。`);
      setManualFallbackItem(item);
    } finally {
      setAddingTicker(null);
    }
  };

  const canSave = draftIds.length >= 1;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1C1F22]/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="roster-modal-title"
    >
      <div className="animate-settle w-full max-w-[880px] max-h-[90vh] bg-white border border-[#E2DCD0] rounded-xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2DCD0] flex items-center justify-between gap-4">
          <div>
            <h2 id="roster-modal-title" className="text-lg font-bold text-[#1C1F22]">
              投資先のカスタマイズ（銘柄数は自由）
            </h2>
            <p className="text-xs text-[#5A6068]">
              1銘柄以上から好きな数だけ選んで組み合わせたり、任意のオリジナル銘柄を追加できます。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="p-2 rounded-lg text-[#5A6068] hover:text-[#1C1F22] hover:bg-[#F5F2EB] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 pt-4 pb-3 border-b border-[#EEEAE0] space-y-3 bg-[#FAF8F3]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#EAE4D8] rounded-lg">
              <button
                type="button"
                onClick={() => {
                  resetFormFields();
                  setTab('catalog');
                }}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap ${
                  tab === 'catalog' ? 'bg-white text-[#1C1F22] shadow-sm' : 'text-[#5A6068] hover:text-[#1C1F22]'
                }`}
              >
                実在カタログから選ぶ
              </button>
              <button
                type="button"
                onClick={() => {
                  if (tab === 'catalog' || tab === 'discover') {
                    resetFormFields();
                  }
                  setTab('custom');
                }}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                  tab === 'custom' ? 'bg-white text-[#1C1F22] shadow-sm' : 'text-[#5A6068] hover:text-[#1C1F22]'
                }`}
              >
                {editingStock ? <PenLine className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {editingStock ? '銘柄を編集中' : '自分の銘柄を追加'}
              </button>
              <button
                type="button"
                onClick={() => {
                  resetFormFields();
                  setTab('discover');
                }}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                  tab === 'discover' ? 'bg-white text-[#185B43] shadow-sm' : 'text-[#5A6068] hover:text-[#1C1F22]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                有力株を検索
              </button>
            </div>
            <div className="flex items-center gap-3">
              {draftIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDraftIds([])}
                  className="text-[11px] font-medium text-[#5A6068] hover:text-[#B84432] transition-colors whitespace-nowrap"
                >
                  すべて解除
                </button>
              )}
              <span className={`text-xs font-mono font-bold tabular-nums ${canSave ? 'text-[#185B43]' : 'text-[#B84432]'}`}>
                選択中 {draftIds.length} 銘柄
              </span>
            </div>
          </div>

          {tab === 'catalog' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-[#5A6068]">プリセット：</span>
              {INVESTOR_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.stockIds)}
                  className="px-3 py-1.5 text-[11px] font-medium border border-[#D8D1C3] bg-white hover:border-[#185B43] rounded-md text-[#1C1F22] transition-colors whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'catalog' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {['all', '日本株', '米国株', '米国ETF', '投資信託', 'コモディティ', 'カスタム'].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMarketFilter(m)}
                      className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap ${
                        marketFilter === m
                          ? 'bg-[#1C1F22] text-white font-medium'
                          : 'text-[#5A6068] hover:bg-[#F2EEE5]'
                      }`}
                    >
                      {m === 'all' ? 'すべて' : m}
                    </button>
                  ))}
                </div>
                {hiddenCatalogIds.length > 0 && (
                  <button
                    type="button"
                    onClick={onRestoreHiddenCatalog}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#254E70] hover:underline whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    削除した銘柄を戻す（{hiddenCatalogIds.length}件）
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredTargets.map((item) => {
                  const selected = draftIds.includes(item.id);
                  const isApplied = selectedIds.includes(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3.5 transition-colors flex flex-col justify-between gap-2 ${
                        selected
                          ? 'border-[#185B43] bg-[#185B43]/[0.05]'
                          : isApplied
                            ? 'border-[#254E70]/35 bg-[#254E70]/[0.03]'
                            : 'border-[#E2DCD0] bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleId(item.id)}
                        className="text-left flex-1"
                      >
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <SectorEmblem sector={item.sector} color={item.accentHex} size={32} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <p className="text-[11px] text-[#5A6068] truncate">
                                  {item.marketLabel} · {item.ticker}
                                </p>
                                {isApplied && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#185B43]/12 text-[#185B43] whitespace-nowrap shrink-0">
                                    適用済み
                                  </span>
                                )}
                              </div>
                              <p className="text-sm font-bold text-[#1C1F22] truncate">{item.name}</p>
                            </div>
                          </div>
                          <div
                            className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                              selected ? 'bg-[#185B43] text-white' : 'border border-[#C6BEB0]'
                            }`}
                          >
                            {selected && <Check className="w-3 h-3" />}
                          </div>
                        </div>

                        <p className="text-[11px] text-[#5A6068] leading-snug mb-2">
                          {item.sectorLabel} · {item.roleTitle}
                        </p>
                        <div className="flex items-center justify-between text-[11px] tabular-nums font-mono text-[#1C1F22]">
                          <span>{formatYen(item.basePrice)}</span>
                          <span className="text-[#5A6068]">{item.marketLabel === '日本株' && !item.isIndex && !item.isSafeHaven ? '100株単位' : '1株単位'}</span>
                        </div>
                        {(() => {
                          const live = currentStocks?.[item.id];
                          const sh = live ? live.shares : item.defaultShares ?? 0;
                          const cost = live ? live.avgCost : item.defaultAvgCost ?? 0;
                          if (sh <= 0 && cost <= 0) return null;
                          return (
                            <p className="text-[10px] font-mono tabular-nums text-[#254E70] truncate">
                              {sh > 0 ? `保有 ${sh.toLocaleString('ja-JP')}株` : '未保有'}
                              {cost > 0 ? ` · 単価 ${formatYen(cost)}` : ''}
                            </p>
                          );
                        })()}
                      </button>

                      <div className="pt-1.5 border-t border-[#EEEAE0] flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => openEditForm(item)}
                            className="inline-flex items-center gap-1 font-medium text-[#254E70] hover:underline whitespace-nowrap"
                          >
                            <PenLine className="w-3 h-3" />
                            編集
                          </button>
                          {!item.isCustom && stockOverrides[item.id] && (
                            <button
                              type="button"
                              onClick={() => onResetOverride(item.id)}
                              className="inline-flex items-center gap-1 text-[#5A6068] hover:text-[#1C1F22] hover:underline whitespace-nowrap"
                            >
                              <RotateCcw className="w-3 h-3" />
                              初期値
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={!canDeleteAny}
                          onClick={() => {
                            if (!canDeleteAny) return;
                            setDraftIds((prev) => prev.filter((x) => x !== item.id));
                            if (editingStock?.id === item.id) resetFormFields();
                            onDeleteStock(item.id);
                          }}
                          aria-label={`${item.name} を削除`}
                          title={canDeleteAny ? `${item.name} を削除` : '最低1銘柄は残す必要があります'}
                          className="inline-flex items-center gap-1 text-[#B84432] hover:underline disabled:opacity-40 disabled:cursor-not-allowed disabled:no-underline whitespace-nowrap"
                        >
                          <Trash2 className="w-3 h-3" />
                          削除
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : tab === 'discover' ? (
            <div className="space-y-4">
              <form
                onSubmit={handleDiscoverStocks}
                className="p-4 rounded-xl border border-[#E2DCD0] bg-[#FAF8F3] space-y-3"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <span className="text-[11px] font-bold text-[#5A6068] block mb-1.5">対象市場</span>
                    <div className="flex flex-wrap gap-1.5">
                      {DISCOVER_MARKETS.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setDiscoverMarket(m.id)}
                          className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap ${
                            discoverMarket === m.id
                              ? 'bg-[#1C1F22] text-white font-bold'
                              : 'bg-white border border-[#D8D1C3] text-[#1C1F22] hover:border-[#185B43]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <span className="text-[11px] font-bold text-[#5A6068] block mb-1.5">注目スタイル</span>
                    <div className="flex flex-wrap gap-1.5">
                      {DISCOVER_STYLES.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setDiscoverStyle(s.id)}
                          className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap ${
                            discoverStyle === s.id
                              ? 'bg-[#185B43] text-white font-bold'
                              : 'bg-white border border-[#D8D1C3] text-[#1C1F22] hover:border-[#185B43]'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block">
                    <span className="text-[11px] font-bold text-[#5A6068] block mb-1">
                      テーマ・キーワード（任意）
                    </span>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        value={discoverTheme}
                        onChange={(e) => setDiscoverTheme(e.target.value)}
                        placeholder="例：半導体、防衛、インバウンド、データセンター"
                        maxLength={80}
                        className="flex-1 min-w-0 px-3 py-2 text-sm bg-white border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                      />
                      <button
                        type="submit"
                        disabled={discoverLoading}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#185B43] hover:bg-[#124835] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        {discoverLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Search className="w-3.5 h-3.5" />
                        )}
                        {discoverLoading ? 'Web検索中...' : '有力株を検索'}
                      </button>
                    </div>
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[11px] text-[#5A6068]">よく探されるテーマ：</span>
                    {THEME_SUGGESTIONS.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setDiscoverTheme(t)}
                        className="text-[11px] text-[#254E70] hover:underline whitespace-nowrap"
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-[11px] text-[#5A6068]">
                  ※ Web検索の直近情報から候補を抽出します。実際の投資助言ではなく、追加時にYahoo!ファイナンスの現在値を取得します。
                </p>
              </form>

              {discoverNotice && (
                <p
                  role="status"
                  className="px-3.5 py-2.5 rounded-lg border border-[#185B43]/30 bg-[#185B43]/[0.06] text-xs font-medium text-[#185B43]"
                >
                  {discoverNotice}
                </p>
              )}

              {discoverError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-lg border border-[#B84432]/30 bg-[#B84432]/[0.06] text-xs font-medium text-[#B84432] flex flex-wrap items-center justify-between gap-2"
                >
                  <span>{discoverError}</span>
                  {manualFallbackItem && (
                    <button
                      type="button"
                      onClick={() => openPrefilledCustom(manualFallbackItem)}
                      className="text-[11px] font-bold text-[#254E70] underline whitespace-nowrap"
                    >
                      手入力フォームで開く
                    </button>
                  )}
                </div>
              )}

              {discoverLoading && discoverItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#5A6068] space-y-2">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#185B43]" />
                  <p>最新の市場ニュース・決算情報から有力候補を探しています…</p>
                </div>
              ) : discoverItems.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#5A6068] border border-dashed border-[#D8D1C3] rounded-xl bg-white">
                  市場と注目スタイルを選んで「有力株を検索」を押すと、Web検索から候補銘柄を一覧表示します。
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5A6068]">
                    <span>
                      検索結果 {discoverItems.length} 銘柄
                      {discoverVia === 'gemini_search'
                        ? ' · Web検索（Gemini + Google検索）'
                        : discoverVia === 'yahoo_live'
                          ? ' · Yahoo!ファイナンス / ニュース検索'
                          : ''}
                    </span>
                    {discoverFetchedAt && (
                      <span className="font-mono tabular-nums">
                        取得 {new Date(discoverFetchedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {discoverItems.map((item) => {
                      const existing = findDuplicateStock(item.ticker, item.name);
                      const isApplied = existing ? selectedIds.includes(existing.id) : false;
                      const isAdding = addingTicker === item.ticker;
                      const sectorMeta =
                        SECTOR_OPTIONS.find((s) => s.id === item.sector) ?? SECTOR_OPTIONS[0];
                      return (
                        <div
                          key={`${item.marketLabel}_${item.ticker}`}
                          className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                            existing ? 'border-[#254E70]/30 bg-[#254E70]/[0.02]' : 'border-[#E2DCD0] bg-white'
                          }`}
                        >
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <SectorEmblem sector={item.sector} color={sectorMeta.color} size={32} />
                                <div className="min-w-0">
                                  <p className="text-[11px] text-[#5A6068] truncate font-mono">
                                    {item.marketLabel} · {item.ticker}
                                  </p>
                                  <p className="text-sm font-bold text-[#1C1F22] truncate">{item.name}</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${RISK_BADGE_CLASS[item.risk]}`}
                                >
                                  {RISK_LABEL_JA[item.risk]}
                                </span>
                                {existing && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#185B43]/12 text-[#185B43] whitespace-nowrap">
                                    {isApplied ? '適用済み' : '登録済み'}
                                  </span>
                                )}
                              </div>
                            </div>

                            <p className="text-[11px] text-[#5A6068]">{sectorMeta.label}</p>
                            <p className="text-xs text-[#1C1F22] leading-relaxed">{item.reason}</p>
                          </div>

                          <div className="pt-2 border-t border-[#EEEAE0] flex flex-wrap items-center justify-between gap-2">
                            <a
                              href={buildYahooFinanceQuoteUrl(item.ticker, item.marketLabel)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#254E70] hover:underline whitespace-nowrap"
                            >
                              <span>Yahoo!ファイナンスで確認</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openPrefilledCustom(item)}
                                disabled={Boolean(existing)}
                                className="text-[11px] text-[#5A6068] hover:text-[#1C1F22] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                              >
                                手入力で編集
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(existing) || Boolean(addingTicker)}
                                onClick={() => handleAddDiscoveredStock(item)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap bg-[#185B43] text-white hover:bg-[#124835] disabled:bg-[#EAE4D8] disabled:text-[#6E6A61] disabled:cursor-not-allowed"
                              >
                                {isAdding ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : existing ? (
                                  <Check className="w-3.5 h-3.5" />
                                ) : (
                                  <Plus className="w-3.5 h-3.5" />
                                )}
                                {isAdding
                                  ? '実値取得中...'
                                  : existing
                                    ? isApplied
                                      ? '適用済み'
                                      : '登録済み'
                                    : 'リストに追加'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {discoverSources.length > 0 && (
                    <div className="pt-3 border-t border-[#E2DCD0] space-y-1.5">
                      <p className="text-[11px] font-bold text-[#5A6068]">参考出典</p>
                      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
                        {discoverSources
                          .filter((src) => /^https?:\/\//i.test(src.url))
                          .map((src) => (
                            <li key={src.url} className="min-w-0 max-w-full">
                              <a
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-[#254E70] hover:underline break-all"
                              >
                                <span className="truncate max-w-[260px]">{src.title || src.url}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            </li>
                          ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleCreateCustom} className="max-w-lg mx-auto space-y-4">
              {editingStock && (
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border border-[#254E70]/30 bg-[#254E70]/[0.05] text-xs">
                  <span className="font-bold text-[#254E70] truncate">
                    「{editingStock.name}」を編集中
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      resetFormFields();
                      setTab('catalog');
                    }}
                    className="text-[#5A6068] hover:text-[#1C1F22] font-medium whitespace-nowrap shrink-0"
                  >
                    編集をやめる
                  </button>
                </div>
              )}

              <div className="p-3.5 rounded-lg border border-[#E2DCD0] bg-[#FAF8F3] space-y-2">
                <label className="block">
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">
                    コード / ティッカーで自動検索
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={ticker}
                      onChange={(e) => setTicker(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleLookupStock();
                        }
                      }}
                      placeholder="例：7203 / 9984 / MSFT / VOO"
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-white border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                    />
                    <button
                      type="button"
                      disabled={lookupLoading}
                      onClick={handleLookupStock}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#254E70] hover:bg-[#1D3E59] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {lookupLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Search className="w-3.5 h-3.5" />
                      )}
                      {lookupLoading ? '検索中...' : '自動入力'}
                    </button>
                  </div>
                </label>
                <p className="text-[11px] text-[#5A6068]">
                  日本株は4桁コード、米国株・ETFはティッカーを入力すると銘柄名・市場区分・現在値を取得します（APIキー不要）。
                </p>
                {lookupMessage && (
                  <p role="status" className="text-[11px] font-medium text-[#185B43] leading-relaxed">
                    {lookupMessage}
                  </p>
                )}
                {lookupError && (
                  <p role="alert" className="text-[11px] font-medium text-[#B84432] leading-relaxed">
                    {lookupError}
                  </p>
                )}
              </div>

              <label className="block">
                <span className="text-xs font-bold text-[#1C1F22] block mb-1">銘柄名 *</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例：ソフトバンクグループ / Microsoft"
                  className="w-full px-3 py-2 text-sm border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">市場区分</span>
                  <select
                    value={marketLabel}
                    onChange={(e) => setMarketLabel(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#D4CEC0] rounded-lg bg-white focus:outline-none focus:border-[#185B43]"
                  >
                    {MARKET_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">業種（イベント連動）</span>
                  <select
                    value={sector}
                    onChange={(e) => setSector(e.target.value as SectorId)}
                    className="w-full px-3 py-2 text-sm border border-[#D4CEC0] rounded-lg bg-white focus:outline-none focus:border-[#185B43]"
                  >
                    {SECTOR_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}（{opt.roleTitle}）
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">参考株価（円）</span>
                  <input
                    type="number"
                    min={100}
                    max={1000000}
                    step={1}
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                  />
                </label>
                <div>
                  <span className="text-xs font-bold text-[#1C1F22] block mb-1">値動きリスク</span>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-[#F2EEE5] rounded-lg">
                    {(
                      [
                        ['low', '安定'],
                        ['mid', '標準'],
                        ['high', '高変動'],
                      ] as Array<[RiskProfile, string]>
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setRisk(val)}
                        className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                          risk === val ? 'bg-white text-[#1C1F22] shadow-sm font-bold' : 'text-[#5A6068]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-[#E2DCD0] bg-[#FAF8F3] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1C1F22]">取得単価・保有株数（任意）</span>
                  {isUsdFormMarket && (
                    <div className="inline-flex p-0.5 bg-[#ECE7DC] rounded-md">
                      {(['USD', 'JPY'] as const).map((cur) => (
                        <button
                          key={cur}
                          type="button"
                          onClick={() => handleSwitchAvgCostCurrency(cur)}
                          className={`px-2 py-0.5 text-[10px] font-bold rounded transition-colors whitespace-nowrap ${
                            avgCostCurrency === cur
                              ? 'bg-white text-[#1C1F22] shadow-sm'
                              : 'text-[#5A6068] hover:text-[#1C1F22]'
                          }`}
                        >
                          {cur === 'USD' ? 'USD ($)' : 'JPY (円)'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[11px] font-bold text-[#5A6068] block mb-1">
                      平均取得単価（{isUsdFormMarket && avgCostCurrency === 'USD' ? 'USD' : '円'}）
                    </span>
                    <div className="relative">
                      {isUsdFormMarket && avgCostCurrency === 'USD' && (
                        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-[#5A6068]">
                          $
                        </span>
                      )}
                      <input
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min={0}
                        max={isUsdFormMarket && avgCostCurrency === 'USD' ? 1000000 : 100000000}
                        value={avgCostInput}
                        onChange={(e) => setAvgCostInput(e.target.value)}
                        placeholder={isUsdFormMarket && avgCostCurrency === 'USD' ? '例：120.50' : '未設定'}
                        className={`w-full py-2 text-sm font-mono tabular-nums bg-white border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43] ${
                          isUsdFormMarket && avgCostCurrency === 'USD' ? 'pl-6 pr-3' : 'pl-3 pr-8'
                        }`}
                      />
                      {!(isUsdFormMarket && avgCostCurrency === 'USD') && (
                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-[#5A6068]">
                          円
                        </span>
                      )}
                    </div>
                  </label>

                  <label className="block">
                    <span className="text-[11px] font-bold text-[#5A6068] block mb-1">
                      保有株数（株）
                    </span>
                    <div className="relative">
                      <input
                        type="number"
                        inputMode="numeric"
                        step={1}
                        min={0}
                        max={100000000}
                        value={sharesInput}
                        onChange={(e) => setSharesInput(e.target.value)}
                        placeholder="0"
                        className="w-full py-2 pl-3 pr-8 text-sm font-mono tabular-nums bg-white border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                      />
                      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-[#5A6068]">
                        株
                      </span>
                    </div>
                  </label>
                </div>

                <p className="text-[10.5px] text-[#5A6068] leading-relaxed">
                  {isUsdFormMarket && avgCostCurrency === 'USD'
                    ? `1ドル = ${effectiveFxRate.toFixed(2)}円${usdJpyRate == null ? '（概算）' : ''}で円換算して損切り判定に反映します。`
                    : '空欄または 0 で未設定・未保有になります。保有株数を 1 以上にして単価が空欄の場合は参考株価で設定されます。'}
                </p>
              </div>

              <label className="block">
                <span className="text-xs font-bold text-[#1C1F22] block mb-1">ひとこと特徴・メモ（任意）</span>
                <input
                  type="text"
                  value={summaryInput}
                  onChange={(e) => setSummaryInput(e.target.value)}
                  placeholder="例：値動きが大きく短期売買向きの主力銘柄"
                  maxLength={100}
                  className="w-full px-3 py-2 text-sm border border-[#D4CEC0] rounded-lg focus:outline-none focus:border-[#185B43]"
                />
              </label>

              {liveDuplicate && (
                <p role="alert" className="text-xs text-[#B84432] font-medium">
                  「{liveDuplicate.name}（{liveDuplicate.ticker}）」はすでに
                  {selectedIds.includes(liveDuplicate.id) ? '適用済み' : '一覧に登録済み'}
                  です。多重登録はできません。
                </p>
              )}
              {formError && <p className="text-xs text-[#B84432] font-medium">{formError}</p>}

              <div className="flex items-center gap-2">
                {editingStock && !editingStock.isCustom && stockOverrides[editingStock.id] && (
                  <button
                    type="button"
                    onClick={() => {
                      onResetOverride(editingStock.id);
                      resetFormFields();
                      setTab('catalog');
                    }}
                    className="py-2.5 px-4 text-xs font-bold text-[#5A6068] border border-[#D4CEC0] hover:border-[#1C1F22] hover:text-[#1C1F22] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    初期値に戻す
                  </button>
                )}
                <button
                  type="submit"
                  disabled={Boolean(liveDuplicate)}
                  className="flex-1 py-2.5 px-4 text-sm font-bold text-white bg-[#185B43] hover:bg-[#124835] disabled:bg-[#CFC8B8] disabled:text-[#6E6A61] disabled:cursor-not-allowed rounded-lg transition-colors"
                >
                  {liveDuplicate
                    ? selectedIds.includes(liveDuplicate.id)
                      ? 'すでに適用済みです'
                      : 'すでに登録済みです'
                    : editingStock
                      ? '変更を保存する'
                      : 'この銘柄を追加して選択枠に入れる'}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="px-6 py-4 border-t border-[#E2DCD0] bg-[#FAF8F3] flex items-center justify-between gap-4">
          <p className="text-xs text-[#5A6068]">
            {canSave
              ? `この ${draftIds.length} 銘柄でゲームを開始できます。`
              : '1銘柄以上選択してください。'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#1C1F22] border border-[#D4CEC0] hover:border-[#1C1F22] rounded-lg transition-colors"
            >
              キャンセル
            </button>
            <button
              type="button"
              disabled={!canSave}
              onClick={() => {
                onApply(Array.from(new Set(draftIds)));
                onClose();
              }}
              className="px-5 py-2 text-xs font-bold text-white bg-[#185B43] hover:bg-[#124835] disabled:bg-[#CFC8B8] disabled:cursor-not-allowed rounded-lg transition-colors"
            >
              {canSave ? `この ${draftIds.length} 銘柄を適用する` : '銘柄を選択してください'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
