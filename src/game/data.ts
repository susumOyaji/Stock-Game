import { Difficulty, PriceFeedMode, PriceFetchIntervalSec, StockDefinition } from './types';
import { StorageWriteResult, safeGetItem, safeSetItem } from './storage';

export const TARGET_MULTIPLIER = 10;
export const REALTIME_EVENT_TICKS = 30; // 30 real seconds
export const MAX_HISTORY_POINTS = 48;

export const JP_STOCK_LOT_SIZE = 100;

export function getLotSize(
  def: Pick<StockDefinition, 'marketLabel' | 'isIndex' | 'isSafeHaven'>
): number {
  return def.marketLabel === '日本株' && !def.isIndex && !def.isSafeHaven
    ? JP_STOCK_LOT_SIZE
    : 1;
}

export const PRICE_INTERVAL_OPTIONS: Array<{
  value: string;
  label: string;
  mode: PriceFeedMode;
  intervalSec: PriceFetchIntervalSec;
}> = [
  { value: 'yahoo_0', label: 'Yahoo!実勢 · 手動のみ', mode: 'yahoo', intervalSec: 0 },
  { value: 'yahoo_15', label: 'Yahoo!実勢 · 15秒ごと', mode: 'yahoo', intervalSec: 15 },
  { value: 'yahoo_30', label: 'Yahoo!実勢 · 30秒ごと', mode: 'yahoo', intervalSec: 30 },
  { value: 'yahoo_60', label: 'Yahoo!実勢 · 60秒ごと', mode: 'yahoo', intervalSec: 60 },
  { value: 'yahoo_300', label: 'Yahoo!実勢 · 5分ごと', mode: 'yahoo', intervalSec: 300 },
  { value: 'sim_0', label: '擬似相場（オフ）', mode: 'sim', intervalSec: 0 },
];

export const PRICE_FEED_STORAGE_KEY = 'kabu_quest_price_feed_v1';

export function loadPriceFeedPrefs(): {
  mode: PriceFeedMode;
  intervalSec: PriceFetchIntervalSec;
} {
  const read = safeGetItem(PRICE_FEED_STORAGE_KEY);
  if (!read.ok || !read.value) return { mode: 'yahoo', intervalSec: 30 };
  try {
    const parsed = JSON.parse(read.value) as { mode?: string; intervalSec?: number };
    const mode: PriceFeedMode = parsed.mode === 'sim' ? 'sim' : 'yahoo';
    const valid: PriceFetchIntervalSec[] = [0, 15, 30, 60, 300];
    const intervalSec = valid.includes(parsed.intervalSec as PriceFetchIntervalSec)
      ? (parsed.intervalSec as PriceFetchIntervalSec)
      : 30;
    return { mode, intervalSec };
  } catch {
    return { mode: 'yahoo', intervalSec: 30 };
  }
}

export function savePriceFeedPrefs(
  mode: PriceFeedMode,
  intervalSec: PriceFetchIntervalSec
): StorageWriteResult {
  return safeSetItem(PRICE_FEED_STORAGE_KEY, JSON.stringify({ mode, intervalSec }));
}

export const DIFFICULTY_STORAGE_KEY = 'kabu_quest_difficulty_v1';

export function loadDifficultyPref(): Difficulty {
  const read = safeGetItem(DIFFICULTY_STORAGE_KEY);
  if (!read.ok || !read.value) return 'standard';
  return read.value === 'beginner' || read.value === 'standard' || read.value === 'hard'
    ? read.value
    : 'standard';
}

export function saveDifficultyPref(difficulty: Difficulty): StorageWriteResult {
  return safeSetItem(DIFFICULTY_STORAGE_KEY, difficulty);
}

export const MUTED_STORAGE_KEY = 'kabu_quest_muted_v1';

export function loadMutedPref(): boolean {
  const read = safeGetItem(MUTED_STORAGE_KEY);
  return read.ok && read.value === '1';
}

export function saveMutedPref(muted: boolean): StorageWriteResult {
  return safeSetItem(MUTED_STORAGE_KEY, muted ? '1' : '0');
}

export const STOP_LOSS_OPTIONS = [0, 5, 8, 10, 15, 20] as const;
export const STOP_LOSS_STORAGE_KEY = 'kabu_quest_stop_loss_pct_v1';

export function loadStopLossPct(): number {
  const read = safeGetItem(STOP_LOSS_STORAGE_KEY);
  if (!read.ok || read.value === null) return 8;
  const num = Number(read.value);
  return (STOP_LOSS_OPTIONS as readonly number[]).includes(num) ? num : 8;
}

export function saveStopLossPct(pct: number): StorageWriteResult {
  return safeSetItem(STOP_LOSS_STORAGE_KEY, String(pct));
}

export const MARKET_DROP_THRESHOLD_OPTIONS = [0, 1, 1.5, 2, 3, 4, 5] as const;
export const MARKET_DROP_STORAGE_KEY = 'kabu_quest_market_drop_pct_v1';

export function loadMarketDropThresholdPct(): number {
  const read = safeGetItem(MARKET_DROP_STORAGE_KEY);
  if (!read.ok || read.value === null) return 2;
  const num = Number(read.value);
  return (MARKET_DROP_THRESHOLD_OPTIONS as readonly number[]).includes(num) ? num : 2;
}

export function saveMarketDropThresholdPct(pct: number): StorageWriteResult {
  return safeSetItem(MARKET_DROP_STORAGE_KEY, String(pct));
}

export const SPEED_INTERVAL_MS: Record<1, number> = {
  1: 1000, // Exact real-time: 1 tick per 1 real second
};

export const HERO_IMAGE_PATH = '/src/assets/images/hero_kabu_board_1797740273774.jpg';
export const TROPHY_IMAGE_PATH = '/src/assets/images/rank_investor_trophy_1797740274059.jpg';

export function formatElapsedPeriod(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(remSec).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatDurationLabel(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (hours > 0) return `${hours}時間${String(mins).padStart(2, '0')}分`;
  if (mins > 0) return remSec > 0 ? `${mins}分${remSec}秒` : `${mins}分`;
  return `${sec}秒`;
}

export const DIFFICULTY_CONFIG: Record<
  Difficulty,
  {
    label: string;
    subtitle: string;
    initialCash: number;
    volatilityMult: number;
    crashSeverityMult: number;
  }
> = {
  beginner: {
    label: 'ビギナー',
    subtitle: '値動きが穏やかで、仕組みを学びやすい入門モード',
    initialCash: 3000000,
    volatilityMult: 0.78,
    crashSeverityMult: 0.7,
  },
  standard: {
    label: 'スタンダード',
    subtitle: '実在相場に近い振れ幅と、やりごたえのある標準モード',
    initialCash: 3000000,
    volatilityMult: 1.0,
    crashSeverityMult: 1.0,
  },
  hard: {
    label: 'ハード',
    subtitle: '急変と暴落が襲う、リスク管理が問われる上級モード',
    initialCash: 3000000,
    volatilityMult: 1.25,
    crashSeverityMult: 1.28,
  },
};

export const STOCK_CATALOG: StockDefinition[] = [
  {
    id: 'toyota',
    ticker: '7203',
    name: 'トヨタ自動車',
    marketLabel: '日本株',
    sector: 'infra',
    sectorLabel: '自動車・製造',
    roleTitle: 'オールラウンダー',
    roleSummary: '世界トップクラスの販売網と堅調な業績を誇る日本の主力銘柄。',
    basePrice: 2800,
    volatility: 0.085,
    trendBias: 0.015,
    accentHex: '#35666B',
    starAttack: 3,
    starDefense: 4,
  },
  {
    id: 'sony',
    ticker: '6758',
    name: 'ソニーグループ',
    marketLabel: '日本株',
    sector: 'tech',
    sectorLabel: '電機・エンタメ',
    roleTitle: 'アタッカー',
    roleSummary: 'ゲーム・音楽・半導体センサーを軸に世界中で成長する代表株。',
    basePrice: 3400,
    volatility: 0.115,
    trendBias: 0.02,
    accentHex: '#254E70',
    starAttack: 4,
    starDefense: 3,
  },
  {
    id: 'smfg',
    ticker: '8316',
    name: '三井住友FG',
    marketLabel: '日本株',
    sector: 'finance',
    sectorLabel: '金融・銀行',
    roleTitle: 'ストラテジスト',
    roleSummary: '金利上昇局面で追い風を受けやすい、国内トップ級のメガバンク。',
    basePrice: 3800,
    volatility: 0.095,
    trendBias: 0.016,
    accentHex: '#4C4A52',
    starAttack: 3,
    starDefense: 3,
  },
  {
    id: 'nvda',
    ticker: 'NVDA',
    name: 'NVIDIA',
    marketLabel: '米国株',
    sector: 'tech',
    sectorLabel: 'AI・半導体',
    roleTitle: 'エース火力',
    roleSummary: 'AI計算需要を牽引する超高成長株。上昇力も急落幅もトップ級。',
    basePrice: 21000,
    volatility: 0.19,
    trendBias: 0.028,
    accentHex: '#185B43',
    starAttack: 5,
    starDefense: 1,
  },
  {
    id: 'orukan',
    ticker: 'ACWI',
    name: '全世界株式（オルカン）',
    marketLabel: '投資信託',
    sector: 'infra',
    sectorLabel: '全世界分散',
    roleTitle: 'バランス守護神',
    roleSummary: '世界の主要企業へまるごと分散。急落の揺れを和らげる土台資産。',
    basePrice: 26000,
    volatility: 0.055,
    trendBias: 0.017,
    accentHex: '#1E5B52',
    starAttack: 3,
    starDefense: 5,
    isIndex: true,
  },
  {
    id: 'takeda',
    ticker: '4502',
    name: '武田薬品工業',
    marketLabel: '日本株',
    sector: 'bio',
    sectorLabel: '製薬・ヘルスケア',
    roleTitle: 'ヒーラー',
    roleSummary: 'ディフェンシブな安定感を持ちつつ、新薬ニュースで大きく跳ねる銘柄。',
    basePrice: 4200,
    volatility: 0.09,
    trendBias: 0.008,
    accentHex: '#7A3B5C',
    starAttack: 2,
    starDefense: 4,
  },
  {
    id: 'sp500',
    ticker: 'VOO',
    name: 'S&P500 連動ETF',
    marketLabel: '米国ETF',
    sector: 'tech',
    sectorLabel: '米国大型株',
    roleTitle: '主力インデックス',
    roleSummary: '米国を代表する500社に分散投資。長期の成長エンジンになりやすい。',
    basePrice: 25000,
    volatility: 0.068,
    trendBias: 0.019,
    accentHex: '#254E70',
    starAttack: 4,
    starDefense: 4,
    isIndex: true,
  },
  {
    id: 'aapl',
    ticker: 'AAPL',
    name: 'Apple',
    marketLabel: '米国株',
    sector: 'tech',
    sectorLabel: 'テクノロジー',
    roleTitle: '王道成長株',
    roleSummary: '高いブランド力とサービス収益を併せ持つ、米国市場の巨大企業。',
    basePrice: 34000,
    volatility: 0.11,
    trendBias: 0.018,
    accentHex: '#3A424E',
    starAttack: 4,
    starDefense: 3,
  },
  {
    id: 'mitsubishi',
    ticker: '8058',
    name: '三菱商事',
    marketLabel: '日本株',
    sector: 'energy',
    sectorLabel: '総合商社・資源',
    roleTitle: 'サポーター',
    roleSummary: 'エネルギー・金属・食料を幅広く手掛け、資源高局面に強い総合商社。',
    basePrice: 2600,
    volatility: 0.095,
    trendBias: 0.016,
    accentHex: '#185B43',
    starAttack: 3,
    starDefense: 3,
  },
  {
    id: 'nintendo',
    ticker: '7974',
    name: '任天堂',
    marketLabel: '日本株',
    sector: 'food',
    sectorLabel: 'ゲーム・IP',
    roleTitle: 'トリックスター',
    roleSummary: '強力なIPと豊富な手元資金を持つ。新作サイクルで大きく動く人気株。',
    basePrice: 9200,
    volatility: 0.125,
    trendBias: 0.016,
    accentHex: '#B84432',
    starAttack: 4,
    starDefense: 3,
  },
  {
    id: 'ajinomoto',
    ticker: '2802',
    name: '味の素',
    marketLabel: '日本株',
    sector: 'food',
    sectorLabel: '食品・半導体材料',
    roleTitle: 'タンク',
    roleSummary: '身近な食品の安定感に加え、先端半導体材料も手掛けるディフェンシブ株。',
    basePrice: 3900,
    volatility: 0.072,
    trendBias: 0.014,
    accentHex: '#8E622B',
    starAttack: 3,
    starDefense: 5,
  },
  {
    id: 'jreast',
    ticker: '9020',
    name: 'JR東日本',
    marketLabel: '日本株',
    sector: 'infra',
    sectorLabel: '鉄道・インフラ',
    roleTitle: 'インフラ防衛',
    roleSummary: '首都圏の鉄道網と観光・駅ビル収益で景気変動の影響を抑えやすい。',
    basePrice: 2900,
    volatility: 0.065,
    trendBias: 0.01,
    accentHex: '#35666B',
    starAttack: 2,
    starDefense: 5,
  },
  {
    id: 'ko',
    ticker: 'KO',
    name: 'コカ・コーラ',
    marketLabel: '米国株',
    sector: 'food',
    sectorLabel: '生活必需品',
    roleTitle: 'ディフェンシブの盾',
    roleSummary: '不況時も売れ続ける世界ブランド。安定した収益基盤と低い値動きが魅力。',
    basePrice: 9800,
    volatility: 0.055,
    trendBias: 0.01,
    accentHex: '#9C3B31',
    starAttack: 2,
    starDefense: 5,
  },
  {
    id: 'gold',
    ticker: '1540',
    name: '純金上場信託（金）',
    marketLabel: 'コモディティ',
    sector: 'energy',
    sectorLabel: '安全資産',
    roleTitle: '暴落シールド',
    roleSummary: '世界同時株安やインフレの逆風に強い、守りの切り札となる安全資産。',
    basePrice: 13500,
    volatility: 0.06,
    trendBias: 0.012,
    accentHex: '#A47A29',
    starAttack: 2,
    starDefense: 5,
    isSafeHaven: true,
  },
  {
    id: 'jxmetals',
    ticker: '5016',
    name: 'JX金属',
    marketLabel: '日本株',
    sector: 'energy',
    sectorLabel: '非鉄金属・半導体材料',
    roleTitle: '資源テック',
    roleSummary: '銅やレアメタル開発に加え、半導体向け先端素材も手掛ける東証プライム銘柄。',
    basePrice: 820,
    volatility: 0.13,
    trendBias: 0.015,
    accentHex: '#8E622B',
    starAttack: 4,
    starDefense: 2,
  },
];

export const DEFAULT_ROSTER_IDS = ['toyota', 'sony', 'smfg', 'nvda', 'orukan', 'takeda', 'jxmetals'];

export const STOCK_DEFINITIONS: StockDefinition[] = DEFAULT_ROSTER_IDS.map(
  (id) => STOCK_CATALOG.find((s) => s.id === id)!
);

export const INVESTOR_PRESETS: Array<{
  id: string;
  label: string;
  description: string;
  stockIds: string[];
}> = [
  {
    id: 'balanced',
    label: '王道バランス（日米＋全世界）',
    description: '日本主力・米国AI・オルカン・製薬・非鉄金属を揃えた標準構成',
    stockIds: ['toyota', 'sony', 'smfg', 'nvda', 'orukan', 'takeda', 'jxmetals'],
  },
  {
    id: 'jp_large',
    label: '日本株 大型主力ポートフォリオ',
    description: '値動きの安定感と景気耐性を重視した国内大型株中心',
    stockIds: ['smfg', 'takeda', 'mitsubishi', 'toyota', 'ajinomoto', 'jreast'],
  },
  {
    id: 'us_global',
    label: '米国グロース＆守り資産',
    description: 'S&P500・AI・テックに、コカ・コーラと金で守りを追加',
    stockIds: ['nvda', 'aapl', 'sp500', 'orukan', 'ko', 'gold'],
  },
];

export const CUSTOM_STOCKS_STORAGE_KEY = 'kabu_quest_custom_stocks_v1';
export const SELECTED_ROSTER_STORAGE_KEY = 'kabu_quest_selected_roster_v1';
const ROSTER_DEFAULTS_MIGRATION_KEY = 'kabu_quest_roster_defaults_v2';
export const STOCK_OVERRIDES_STORAGE_KEY = 'kabu_quest_stock_overrides_v1';
export const HIDDEN_CATALOG_STORAGE_KEY = 'kabu_quest_hidden_catalog_v1';

function isValidStoredStockDefinition(item: unknown): item is StockDefinition {
  if (!item || typeof item !== 'object') return false;
  const d = item as Partial<StockDefinition>;
  return (
    typeof d.id === 'string' &&
    d.id.length > 0 &&
    typeof d.ticker === 'string' &&
    typeof d.name === 'string' &&
    d.name.length > 0 &&
    typeof d.basePrice === 'number' &&
    Number.isFinite(d.basePrice) &&
    d.basePrice > 0
  );
}

export function loadHiddenCatalogIds(): string[] {
  const read = safeGetItem(HIDDEN_CATALOG_STORAGE_KEY);
  if (!read.ok || !read.value) return [];
  try {
    const parsed = JSON.parse(read.value);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function saveHiddenCatalogIds(ids: string[]): StorageWriteResult {
  return safeSetItem(HIDDEN_CATALOG_STORAGE_KEY, JSON.stringify(ids));
}

export function loadCustomStocks(): StockDefinition[] {
  const read = safeGetItem(CUSTOM_STOCKS_STORAGE_KEY);
  if (!read.ok || !read.value) return [];
  try {
    const parsed = JSON.parse(read.value);
    return Array.isArray(parsed) ? parsed.filter(isValidStoredStockDefinition) : [];
  } catch {
    return [];
  }
}

export function saveCustomStocks(customs: StockDefinition[]): StorageWriteResult {
  return safeSetItem(CUSTOM_STOCKS_STORAGE_KEY, JSON.stringify(customs));
}

export function loadStockOverrides(): Record<string, StockDefinition> {
  const read = safeGetItem(STOCK_OVERRIDES_STORAGE_KEY);
  if (!read.ok || !read.value) return {};
  try {
    const parsed = JSON.parse(read.value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, StockDefinition> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (isValidStoredStockDefinition(val)) {
        out[key] = val;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveStockOverrides(overrides: Record<string, StockDefinition>): StorageWriteResult {
  return safeSetItem(STOCK_OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
}

export function loadSelectedRosterIds(): string[] {
  const read = safeGetItem(SELECTED_ROSTER_STORAGE_KEY);
  const migrated = safeGetItem(ROSTER_DEFAULTS_MIGRATION_KEY);
  const needsDefaultJx = !migrated.ok || migrated.value !== '1';

  if (!read.ok || !read.value) {
    if (needsDefaultJx) safeSetItem(ROSTER_DEFAULTS_MIGRATION_KEY, '1');
    return DEFAULT_ROSTER_IDS;
  }
  try {
    const parsed = JSON.parse(read.value);
    if (Array.isArray(parsed) && parsed.length >= 1 && parsed.every((id) => typeof id === 'string')) {
      const uniqueIds = Array.from(new Set(parsed));
      if (needsDefaultJx) {
        const hiddenIds = loadHiddenCatalogIds();
        if (!hiddenIds.includes('jxmetals') && !uniqueIds.includes('jxmetals')) {
          uniqueIds.push('jxmetals');
          saveSelectedRosterIds(uniqueIds);
        }
        safeSetItem(ROSTER_DEFAULTS_MIGRATION_KEY, '1');
      }
      return uniqueIds;
    }
    if (needsDefaultJx) safeSetItem(ROSTER_DEFAULTS_MIGRATION_KEY, '1');
    return DEFAULT_ROSTER_IDS;
  } catch {
    if (needsDefaultJx) safeSetItem(ROSTER_DEFAULTS_MIGRATION_KEY, '1');
    return DEFAULT_ROSTER_IDS;
  }
}

export function saveSelectedRosterIds(ids: string[]): StorageWriteResult {
  return safeSetItem(SELECTED_ROSTER_STORAGE_KEY, JSON.stringify(Array.from(new Set(ids))));
}

export function resolveRosterDefinitions(
  selectedIds: string[],
  customStocks: StockDefinition[],
  stockOverrides: Record<string, StockDefinition> = {}
): StockDefinition[] {
  const effectiveCatalog = STOCK_CATALOG.map((item) => stockOverrides[item.id] ?? item);
  const all = [...effectiveCatalog, ...customStocks];
  const resolved: StockDefinition[] = [];
  for (const id of selectedIds) {
    const found = all.find((s) => s.id === id);
    if (found && !resolved.some((r) => r.id === found.id)) {
      resolved.push(found);
    }
  }
  if (resolved.length === 0) {
    for (const id of DEFAULT_ROSTER_IDS) {
      const found = effectiveCatalog.find((s) => s.id === id);
      if (found) resolved.push(found);
    }
    if (resolved.length === 0 && effectiveCatalog.length > 0) {
      resolved.push(effectiveCatalog[0]);
    }
  }
  return resolved;
}
