export type GameScreen = 'TITLE_MENU' | 'PLAYING' | 'GAME_OVER';

export type GameMode = 'realtime' | 'turn';

export type PriceFeedMode = 'yahoo' | 'sim';

export type PriceFetchIntervalSec = 0 | 15 | 30 | 60 | 300;

export type MarketSpeed = 1;

export type Difficulty = 'beginner' | 'standard' | 'hard';

export type SectorId = 'tech' | 'energy' | 'food' | 'bio' | 'infra' | 'finance';

export type SkillId = 'scan' | 'shield';

export interface StockDefinition {
  id: string;
  ticker: string;
  name: string;
  marketLabel: string; // 日本株 / 米国株 / 米国ETF / 投資信託 / コモディティ / カスタム
  sector: SectorId;
  sectorLabel: string;
  roleTitle: string;
  roleSummary: string;
  basePrice: number;
  volatility: number; // 0.04 to 0.24
  trendBias: number; // slight structural drift
  accentHex: string;
  starAttack: number; // 1-5 return power
  starDefense: number; // 1-5 crash resistance
  isCustom?: boolean;
  isIndex?: boolean;
  isSafeHaven?: boolean;
}

export interface MarketEvent {
  id: string;
  title: string;
  headline: string;
  flavor: string;
  tone: 'bull' | 'bear' | 'neutral' | 'theme';
  globalShift: number;
  sectorImpacts: Partial<Record<SectorId, number>>;
  hintText: string;
  isCrash?: boolean;
  isRealNews?: boolean;
  sourceTitle?: string;
  sourceUrl?: string;
  dateLabel?: string;
  analysisNote?: string;
  matchedStockIds?: string[];
  matchedStockNames?: string[];
}

export interface StockNewsItem {
  id: string;
  stockId: string;
  title: string;
  sourceTitle: string;
  sourceUrl?: string;
  dateLabel: string;
  tone: 'bull' | 'bear' | 'neutral' | 'theme';
  hintText: string;
}

export interface GroundedSource {
  title: string;
  url: string;
}

export interface LivePriceQuote {
  stockId: string;
  symbol: string;
  priceJpy: number;
  nativePrice: number;
  currency: string;
  changeValue?: number;
  changePct?: number; // decimal e.g. 0.0323 = +3.23%
  source: 'yahoo_jp' | 'yahoo_chart';
  sourceUrl: string;
  updatedAt: string;
}

export interface StockState {
  id: string;
  price: number;
  prevPrice: number;
  history: number[];
  shares: number;
  avgCost: number;
  avgCostUsd?: number;
  lastChangePct: number;
  forecastLow?: number;
  forecastHigh?: number;
  forecastTrend?: 'up' | 'down' | 'flat';
  nativePrice?: number;
  nativeCurrency?: string;
  marketChangePct?: number;
  quoteUrl?: string;
  quoteSource?: 'yahoo_jp' | 'yahoo_chart';
  priceUpdatedAt?: string;
}

export interface TradeLogEntry {
  turn: number;
  stockId: string;
  stockName: string;
  action: 'buy' | 'sell';
  shares: number;
  price: number;
  realizedProfit?: number;
}

export interface Quest {
  id: string;
  title: string;
  conditionLabel: string;
  xpReward: number;
  cashBonus: number;
  completed: boolean;
  progressText: string;
}

export interface SkillState {
  id: SkillId;
  name: string;
  shortDesc: string;
  usesLeft: number;
  activeThisTurn: boolean;
  activeTicksLeft: number;
  cooldownTicksLeft: number;
  cooldownDuration: number;
}

export interface TurnSummaryData {
  turn: number;
  event: MarketEvent;
  stockChanges: Array<{
    stockId: string;
    name: string;
    ticker: string;
    sectorLabel: string;
    beforePrice: number;
    afterPrice: number;
    changePct: number;
    sharesHeld: number;
    valueDelta: number;
    shielded: boolean;
  }>;
  totalValueDelta: number;
  diversificationBonusActive: boolean;
  shieldSavedAmount: number;
  xpGained: number;
  completedQuests: string[];
  leveledUpTo?: number;
}

export interface SavedHighScore {
  bestTotalAssets: number;
  bestReturnPct: number;
  bestRank: string;
  bestDifficulty: Difficulty;
  bestMode?: GameMode;
  bestClearSeconds?: number | null;
  bestClearDifficulty?: Difficulty;
  tenXClearCount?: number;
  gamesPlayed: number;
}

export interface GameState {
  screen: GameScreen;
  mode: GameMode;
  difficulty: Difficulty;
  turn: number;
  tickCount: number;
  paused: boolean;
  speed: MarketSpeed;
  eventTicksLeft: number;
  eventDurationTicks: number;
  priceFeedMode: PriceFeedMode;
  priceFetchIntervalSec: PriceFetchIntervalSec;
  lastPricesFetchedAt: string | null;
  usdJpyRate: number | null;
  cash: number;
  initialCash: number;
  targetAssets: number;
  goalAchieved: boolean;
  goalAchievedAtTicks: number | null;
  gameOverReason?: 'all_stop_loss' | 'manual' | null;
  xp: number;
  level: number;
  stockDefinitions: StockDefinition[];
  stocks: Record<string, StockState>;
  currentEvent: MarketEvent;
  upcomingEventPoolIds: string[];
  realNewsEvents: MarketEvent[];
  realNewsSources: GroundedSource[];
  realNewsFetchedAt: string | null;
  stockNews: Record<string, StockNewsItem[]>;
  skills: Record<SkillId, SkillState>;
  quests: Quest[];
  tradeLog: TradeLogEntry[];
  assetHistory: number[];
  benchmarkHistory: number[];
  benchmarkValue: number;
  cashOnlyValue: number;
  totalRealizedProfit: number;
  bestSingleTradeProfit: number;
  maxDrawdownPct: number;
  peakAssets: number;
  survivedCrash: boolean;
  distinctSectorsPeak: number;
  tradeCount: number;
  lastSummary: TurnSummaryData | null;
  toastMessage: string | null;
  muted: boolean;
}
