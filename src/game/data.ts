import { Difficulty, MarketEvent, PriceFeedMode, PriceFetchIntervalSec, Quest, SkillState, StockDefinition } from './types';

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
  try {
    const raw = localStorage.getItem(PRICE_FEED_STORAGE_KEY);
    if (!raw) return { mode: 'yahoo', intervalSec: 30 };
    const parsed = JSON.parse(raw) as { mode?: string; intervalSec?: number };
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

export function savePriceFeedPrefs(mode: PriceFeedMode, intervalSec: PriceFetchIntervalSec): void {
  try {
    localStorage.setItem(PRICE_FEED_STORAGE_KEY, JSON.stringify({ mode, intervalSec }));
  } catch {
    // ignore storage errors
  }
}

export const STOP_LOSS_OPTIONS = [0, 5, 8, 10, 15, 20] as const;
export const STOP_LOSS_STORAGE_KEY = 'kabu_quest_stop_loss_pct_v1';

export function loadStopLossPct(): number {
  try {
    const raw = localStorage.getItem(STOP_LOSS_STORAGE_KEY);
    if (raw === null) return 8;
    const num = Number(raw);
    return (STOP_LOSS_OPTIONS as readonly number[]).includes(num) ? num : 8;
  } catch {
    return 8;
  }
}

export function saveStopLossPct(pct: number): void {
  try {
    localStorage.setItem(STOP_LOSS_STORAGE_KEY, String(pct));
  } catch {
    // ignore storage errors
  }
}

export const SPEED_INTERVAL_MS: Record<1, number> = {
  1: 1000, // Exact real-time: 1 tick per 1 real second
};

export const HERO_IMAGE_PATH = '/src/assets/images/hero_kabu_board_1797740273774.jpg';
export const RISE_IMAGE_PATH = '/src/assets/images/event_market_rise_1797740271316.jpg';
export const STORM_IMAGE_PATH = '/src/assets/images/event_market_storm_1797740273410.jpg';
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
    skillCharges: { scan: number; shield: number };
  }
> = {
  beginner: {
    label: 'ビギナー',
    subtitle: '値動きが穏やかで、仕組みを学びやすい入門モード',
    initialCash: 3000000,
    volatilityMult: 0.78,
    crashSeverityMult: 0.7,
    skillCharges: { scan: 3, shield: 3 },
  },
  standard: {
    label: 'スタンダード',
    subtitle: '実在相場に近い振れ幅と、やりごたえのある標準モード',
    initialCash: 3000000,
    volatilityMult: 1.0,
    crashSeverityMult: 1.0,
    skillCharges: { scan: 2, shield: 2 },
  },
  hard: {
    label: 'ハード',
    subtitle: '急変と暴落が襲う、リスク管理が問われる上級モード',
    initialCash: 3000000,
    volatilityMult: 1.25,
    crashSeverityMult: 1.28,
    skillCharges: { scan: 2, shield: 1 },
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
];

export const DEFAULT_ROSTER_IDS = ['toyota', 'sony', 'smfg', 'nvda', 'orukan', 'takeda'];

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
    description: '日本主力・米国AI・オルカン・製薬を揃えた標準構成',
    stockIds: ['toyota', 'sony', 'smfg', 'nvda', 'orukan', 'takeda'],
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
export const STOCK_OVERRIDES_STORAGE_KEY = 'kabu_quest_stock_overrides_v1';
export const HIDDEN_CATALOG_STORAGE_KEY = 'kabu_quest_hidden_catalog_v1';

export function loadHiddenCatalogIds(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_CATALOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function saveHiddenCatalogIds(ids: string[]): void {
  try {
    localStorage.setItem(HIDDEN_CATALOG_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

export function loadCustomStocks(): StockDefinition[] {
  try {
    const raw = localStorage.getItem(CUSTOM_STOCKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomStocks(customs: StockDefinition[]): void {
  try {
    localStorage.setItem(CUSTOM_STOCKS_STORAGE_KEY, JSON.stringify(customs));
  } catch {
    // ignore storage errors
  }
}

export function loadStockOverrides(): Record<string, StockDefinition> {
  try {
    const raw = localStorage.getItem(STOCK_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, StockDefinition>)
      : {};
  } catch {
    return {};
  }
}

export function saveStockOverrides(overrides: Record<string, StockDefinition>): void {
  try {
    localStorage.setItem(STOCK_OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // ignore storage errors
  }
}

export function loadSelectedRosterIds(): string[] {
  try {
    const raw = localStorage.getItem(SELECTED_ROSTER_STORAGE_KEY);
    if (!raw) return DEFAULT_ROSTER_IDS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length >= 1 && parsed.every((id) => typeof id === 'string')) {
      return parsed;
    }
    return DEFAULT_ROSTER_IDS;
  } catch {
    return DEFAULT_ROSTER_IDS;
  }
}

export function saveSelectedRosterIds(ids: string[]): void {
  try {
    localStorage.setItem(SELECTED_ROSTER_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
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

export const MARKET_EVENTS: MarketEvent[] = [
  {
    id: 'ai_boom',
    title: 'AI半導体・設備投資ラッシュ',
    headline: '次世代AIチップと自動化の受注が過去最高を更新',
    flavor: '大手テックや半導体への投資が加速。ハイテク・AI関連を中心に強い買い意欲が広がる見通し。',
    tone: 'bull',
    globalShift: 0.03,
    sectorImpacts: { tech: 0.14, energy: 0.05, finance: 0.03 },
    hintText: 'テクノロジー・AIが大きく有利 · 商社・金融にも波及',
  },
  {
    id: 'rate_hike',
    title: '中央銀行が利上げを発表',
    headline: '景気過熱を抑えるため金利が引き上げられる',
    flavor: '金利上昇で銀行の収益改善が期待される一方、借入の多い成長株やハイテク株には逆風となりやすい。',
    tone: 'theme',
    globalShift: -0.01,
    sectorImpacts: { finance: 0.13, tech: -0.08, bio: -0.06, food: 0.02 },
    hintText: '金融・銀行が有利 · ハイテクは逆風',
  },
  {
    id: 'green_policy',
    title: '脱炭素・エネルギー資源投資が拡大',
    headline: '政府・企業がインフラ・資源開発への大型投資を決定',
    flavor: 'エネルギー・資源・商社に強い追い風。自動車や鉄道などのインフラ関連も底堅い動きに。',
    tone: 'bull',
    globalShift: 0.025,
    sectorImpacts: { energy: 0.14, infra: 0.07, tech: 0.03 },
    hintText: '商社・資源が絶好調 · インフラも追い風',
  },
  {
    id: 'bio_breakthrough',
    title: '新薬の最終治験が成功',
    headline: '画期的な治療薬が承認間近と報道',
    flavor: '市場の期待が製薬・ヘルスケアに集中。業績改善期待から買いが入りやすい展開。',
    tone: 'theme',
    globalShift: 0.015,
    sectorImpacts: { bio: 0.19, food: 0.01, tech: 0.01 },
    hintText: '製薬・ヘルスケアに特大チャンス',
  },
  {
    id: 'inbound_surge',
    title: '記録的なインバウンド・消費拡大',
    headline: '訪日客数と個人消費が過去最高を更新',
    flavor: '鉄道・観光インフラや食品・エンタメ企業の売上が大幅に伸長。安定した追い風が吹きそう。',
    tone: 'bull',
    globalShift: 0.03,
    sectorImpacts: { infra: 0.11, food: 0.09, finance: 0.04 },
    hintText: 'インフラ・鉄道と食品・エンタメが堅調',
  },
  {
    id: 'global_shock',
    title: '世界同時株安ショック',
    headline: '海外市場の急落を受けて投資家心理が一気に悪化',
    flavor: 'リスク回避の売りが全面に広がる局面。生活必需品・金（ゴールド）・「分散防御」が守りの鍵を握る。',
    tone: 'bear',
    globalShift: -0.1,
    sectorImpacts: { tech: -0.11, bio: -0.07, finance: -0.07, energy: -0.04, infra: -0.04, food: 0.01 },
    hintText: '全面安に警戒 · 金・生活必需品・分散防御が有効',
    isCrash: true,
  },
  {
    id: 'supply_crunch',
    title: '原材料・物流コストの高騰',
    headline: '資源高と供給網の停滞で企業収益に懸念',
    flavor: '総合商社・資源・金には追い風となる場合があるが、製造・ハイテクはやや圧迫。',
    tone: 'bear',
    globalShift: -0.035,
    sectorImpacts: { energy: 0.09, food: -0.03, tech: -0.05, infra: -0.05, bio: -0.02 },
    hintText: '商社・資源は耐性あり · 他の業種は慎重に',
  },
  {
    id: 'bio_delay',
    title: '臨床試験の一時中断ニュース',
    headline: '規制当局が一部パイプラインの追加調査を要請',
    flavor: '製薬セクターに売り圧力。一方で資金がディフェンシブな食品・インフラ株へ逃避しやすい展開。',
    tone: 'bear',
    globalShift: -0.02,
    sectorImpacts: { bio: -0.14, food: 0.06, infra: 0.05, finance: 0.02 },
    hintText: '製薬は下落リスク · 資金の逃避先に注目',
  },
  {
    id: 'earnings_beat',
    title: '上場企業の好決算シーズン',
    headline: '主要企業の約7割が市場予想を上回る増益を発表',
    flavor: '地合いは明るく、幅広い業種に買い戻しが入る展開。業績上方修正への期待も高まっている。',
    tone: 'bull',
    globalShift: 0.05,
    sectorImpacts: { tech: 0.06, finance: 0.06, food: 0.04, infra: 0.04, energy: 0.04, bio: 0.05 },
    hintText: '全体が底上げされる追い風相場',
  },
  {
    id: 'inflation_wave',
    title: '物価上昇と賃上げサイクル',
    headline: '生活防衛意識が高まり、価格転嫁力のある企業に注目',
    flavor: '食品・金融・金が選好されやすい。現金のままでは実質的な価値が目減りしやすい局面。',
    tone: 'theme',
    globalShift: 0.015,
    sectorImpacts: { food: 0.09, finance: 0.08, infra: 0.03, tech: -0.02, bio: -0.02 },
    hintText: '食品と金融に資金が集まりやすい',
  },
  {
    id: 'steady_quarter',
    title: '穏やかなレンジ相場',
    headline: '大きな材料に乏しく、次の決算を待つ落ち着いた展開',
    flavor: '急騰急落は起きにくい。値動きの落ち着いた銘柄への仕込みや、分散のバランス調整に最適な局面。',
    tone: 'neutral',
    globalShift: 0.01,
    sectorImpacts: { infra: 0.03, food: 0.03, energy: 0.02, finance: 0.02 },
    hintText: '仕込みとリバランスに適した落ち着いた相場',
  },
  {
    id: 'liquidity_rally',
    title: '金融緩和とリスクオン相場',
    headline: '市場への資金流入が加速し、成長株を中心に全面高',
    flavor: '攻撃力の高いテクノロジー・AI・エンタメが大きく躍動するボーナスタイム。',
    tone: 'bull',
    globalShift: 0.065,
    sectorImpacts: { tech: 0.11, bio: 0.08, energy: 0.06, finance: 0.04 },
    hintText: '攻撃的な成長株が特に有利な追い風局面',
  },
];

export function createInitialSkills(difficulty: Difficulty): Record<SkillState['id'], SkillState> {
  const charges = DIFFICULTY_CONFIG[difficulty].skillCharges;
  return {
    scan: {
      id: 'scan',
      name: '決算スキャン',
      shortDesc: '全銘柄の値動き予想レンジを表示（20秒間有効）',
      usesLeft: charges.scan,
      activeThisTurn: false,
      activeTicksLeft: 0,
      cooldownTicksLeft: 0,
      cooldownDuration: 40,
    },
    shield: {
      id: 'shield',
      name: '防御シールド',
      shortDesc: '保有株の下落ダメージを半減（20秒間有効）',
      usesLeft: charges.shield,
      activeThisTurn: false,
      activeTicksLeft: 0,
      cooldownTicksLeft: 0,
      cooldownDuration: 50,
    },
  };
}

export function createInitialQuests(): Quest[] {
  return [
    {
      id: 'diversify_3',
      title: '3セクター分散パーティ',
      conditionLabel: '同時に3業種以上の銘柄を保有する',
      xpReward: 120,
      cashBonus: 25000,
      completed: false,
      progressText: '0 / 3 業種',
    },
    {
      id: 'realize_profit',
      title: 'はじめての利益確定',
      conditionLabel: '売却による確定利益の合計が +30,000円 に到達',
      xpReward: 150,
      cashBonus: 30000,
      completed: false,
      progressText: '0 / 30,000円',
    },
  ];
}

export const INVESTOR_LEVEL_TITLES: Array<{ level: number; minXp: number; title: string }> = [
  { level: 1, minXp: 0, title: '見習いトレーダー' },
  { level: 2, minXp: 120, title: '分散の使い手' },
  { level: 3, minXp: 280, title: '相場ハンター' },
  { level: 4, minXp: 460, title: '市場の賢者' },
  { level: 5, minXp: 680, title: '伝説の投資家' },
];

export function getLevelFromXp(xp: number): { level: number; title: string; nextXp: number; progressPct: number } {
  let current = INVESTOR_LEVEL_TITLES[0];
  let next = INVESTOR_LEVEL_TITLES[1];
  for (let i = 0; i < INVESTOR_LEVEL_TITLES.length; i++) {
    if (xp >= INVESTOR_LEVEL_TITLES[i].minXp) {
      current = INVESTOR_LEVEL_TITLES[i];
      next = INVESTOR_LEVEL_TITLES[i + 1] ?? current;
    }
  }
  const span = Math.max(1, next.minXp - current.minXp);
  const progressPct = next.level === current.level ? 100 : Math.min(100, Math.round(((xp - current.minXp) / span) * 100));
  return { level: current.level, title: current.title, nextXp: next.minXp, progressPct };
}
