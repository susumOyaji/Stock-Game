import {
  DIFFICULTY_CONFIG,
  MAX_HISTORY_POINTS,
  REALTIME_EVENT_TICKS,
  STOCK_DEFINITIONS,
  TARGET_MULTIPLIER,
  formatElapsedPeriod,
  getLotSize,
} from './data';
import {
  Difficulty,
  GameMode,
  GameState,
  GroundedSource,
  LivePriceQuote,
  MarketBenchmarkPoint,
  MarketBenchmarkQuote,
  MarketBenchmarks,
  MarketEvent,
  PriceFeedMode,
  PriceFetchIntervalSec,
  SavedHighScore,
  StockDefinition,
  StockNewsItem,
  StockState,
} from './types';

import {
  StorageErrorCode,
  StorageWriteResult,
  safeGetItem,
  safeRemoveItem,
  safeSetItem,
} from './storage';

const HIGH_SCORE_KEY = 'kabu_quest_high_score_v1';
const SAVED_GAME_KEY = 'kabu_quest_saved_game_v1';

export interface SavedGameSnapshot {
  version: 1;
  savedAt: string;
  state: GameState;
}

export interface SaveGameOutcome {
  snapshot: SavedGameSnapshot | null;
  result: StorageWriteResult;
  compacted?: boolean;
}

export interface LoadGameOutcome {
  snapshot: SavedGameSnapshot | null;
  errorCode?: StorageErrorCode;
  message?: string;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function finiteNumberList(list: unknown, fallback: number[]): number[] {
  if (!Array.isArray(list)) return fallback;
  const cleaned = list
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    .slice(-MAX_HISTORY_POINTS);
  return cleaned.length > 0 ? cleaned : fallback;
}

function isValidStockDefinition(def: unknown): def is StockDefinition {
  if (!def || typeof def !== 'object') return false;
  const d = def as Partial<StockDefinition>;
  return (
    typeof d.id === 'string' &&
    d.id.length > 0 &&
    typeof d.name === 'string' &&
    d.name.length > 0 &&
    typeof d.ticker === 'string' &&
    typeof d.basePrice === 'number' &&
    Number.isFinite(d.basePrice) &&
    d.basePrice > 0
  );
}

function normalizeBenchmarkHistory(raw: unknown): MarketBenchmarkPoint[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: MarketBenchmarkPoint[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (
      typeof p.timeLabel === 'string' &&
      typeof p.price === 'number' &&
      Number.isFinite(p.price) &&
      typeof p.changePct === 'number' &&
      Number.isFinite(p.changePct)
    ) {
      out.push({
        timeLabel: p.timeLabel.slice(0, 12),
        price: p.price,
        changePct: p.changePct,
      });
    }
  }
  return out.length > 0 ? out.slice(-MAX_HISTORY_POINTS) : undefined;
}

function normalizeMarketBenchmarks(raw: unknown): MarketBenchmarks | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  const out: MarketBenchmarks = {};
  for (const key of ['nikkei', 'sp500'] as const) {
    const item = rec[key];
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    if (
      typeof q.label === 'string' &&
      typeof q.symbol === 'string' &&
      typeof q.price === 'number' &&
      Number.isFinite(q.price) &&
      typeof q.changePct === 'number' &&
      Number.isFinite(q.changePct)
    ) {
      const history = normalizeBenchmarkHistory(q.history);
      out[key] = {
        label: q.label,
        symbol: q.symbol,
        price: q.price,
        changePct: q.changePct,
        updatedAt: typeof q.updatedAt === 'string' ? q.updatedAt : '',
        ...(history ? { history } : {}),
      };
    }
  }
  return out.nikkei || out.sp500 ? out : undefined;
}

function mergeBenchmarkQuote(
  prev: MarketBenchmarkQuote | undefined,
  next: MarketBenchmarkQuote | undefined,
  fetchedAt: string
): MarketBenchmarkQuote | undefined {
  if (!next) return prev;
  if (Array.isArray(next.history) && next.history.length >= 2) {
    return {
      ...next,
      history: next.history.slice(-MAX_HISTORY_POINTS),
    };
  }
  let timeLabel = '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Tokyo',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(new Date(fetchedAt));
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    timeLabel = m && d ? `${m}/${d}` : fetchedAt.slice(5, 10).replace('-', '/');
  } catch {
    timeLabel = fetchedAt.slice(5, 10).replace('-', '/');
  }
  const latestPoint: MarketBenchmarkPoint = next.history?.[next.history.length - 1] ?? {
    timeLabel,
    price: next.price,
    changePct: next.changePct,
  };
  const baseHistory = Array.isArray(prev?.history) ? [...prev.history] : [];
  const last = baseHistory[baseHistory.length - 1];
  if (last && last.timeLabel === latestPoint.timeLabel) {
    baseHistory[baseHistory.length - 1] = latestPoint;
  } else {
    baseHistory.push(latestPoint);
  }
  return {
    ...next,
    history: baseHistory.slice(-MAX_HISTORY_POINTS),
  };
}

function pruneStockNews(
  stockNews: GameState['stockNews'] | undefined,
  defs: StockDefinition[],
  maxPerStock = 3
): GameState['stockNews'] {
  if (!stockNews || typeof stockNews !== 'object') return {};
  const activeIds = new Set(defs.map((d) => d.id));
  const out: GameState['stockNews'] = {};
  for (const [id, list] of Object.entries(stockNews)) {
    if (!activeIds.has(id) || !Array.isArray(list)) continue;
    const trimmed = list
      .filter((item) => item && typeof item === 'object' && typeof item.title === 'string')
      .slice(0, maxPerStock);
    if (trimmed.length > 0) {
      out[id] = trimmed;
    }
  }
  return out;
}

function compactStateForStorage(state: GameState, dropNews = false): GameState {
  const safeDefs = state.stockDefinitions.filter(isValidStockDefinition);
  const safeStocks: Record<string, StockState> = {};
  for (const def of safeDefs) {
    const raw = state.stocks[def.id];
    const safePrice = Math.max(1, finiteOr(raw?.price, def.basePrice));
    safeStocks[def.id] = {
      id: def.id,
      price: safePrice,
      prevPrice: Math.max(1, finiteOr(raw?.prevPrice, safePrice)),
      history: finiteNumberList(raw?.history, [safePrice]),
      shares: Math.max(0, Math.floor(finiteOr(raw?.shares, 0))),
      avgCost: Math.max(0, finiteOr(raw?.avgCost, 0)),
      avgCostUsd:
        typeof raw?.avgCostUsd === 'number' && Number.isFinite(raw.avgCostUsd) && raw.avgCostUsd > 0
          ? raw.avgCostUsd
          : undefined,
      lastChangePct: finiteOr(raw?.lastChangePct, 0),
      nativePrice:
        typeof raw?.nativePrice === 'number' && Number.isFinite(raw.nativePrice)
          ? raw.nativePrice
          : undefined,
      nativeCurrency:
        raw?.nativeCurrency === 'USD' || raw?.nativeCurrency === 'JPY'
          ? raw.nativeCurrency
          : undefined,
      marketChangePct:
        typeof raw?.marketChangePct === 'number' && Number.isFinite(raw.marketChangePct)
          ? raw.marketChangePct
          : undefined,
      quoteUrl: typeof raw?.quoteUrl === 'string' ? raw.quoteUrl : undefined,
      quoteSource: typeof raw?.quoteSource === 'string' ? raw.quoteSource : undefined,
      priceUpdatedAt: typeof raw?.priceUpdatedAt === 'string' ? raw.priceUpdatedAt : undefined,
    };
  }
  const initialCash = Math.max(
    1,
    finiteOr(state.initialCash, DIFFICULTY_CONFIG[state.difficulty]?.initialCash ?? 3000000)
  );
  const safeCash = Math.max(0, finiteOr(state.cash, initialCash));
  return {
    ...state,
    cash: safeCash,
    initialCash,
    targetAssets: Math.max(initialCash, finiteOr(state.targetAssets, initialCash * TARGET_MULTIPLIER)),
    tickCount: Math.max(0, Math.floor(finiteOr(state.tickCount, 0))),
    tradeCount: Math.max(0, Math.floor(finiteOr(state.tradeCount, 0))),
    totalRealizedProfit: finiteOr(state.totalRealizedProfit, 0),
    bestSingleTradeProfit: finiteOr(state.bestSingleTradeProfit, 0),
    maxDrawdownPct: Math.max(0, finiteOr(state.maxDrawdownPct, 0)),
    peakAssets: Math.max(0, finiteOr(state.peakAssets, initialCash)),
    benchmarkValue: Math.max(0, finiteOr(state.benchmarkValue, initialCash)),
    cashOnlyValue: Math.max(0, finiteOr(state.cashOnlyValue, initialCash)),
    usdJpyRate:
      typeof state.usdJpyRate === 'number' && Number.isFinite(state.usdJpyRate) && state.usdJpyRate > 0
        ? state.usdJpyRate
        : null,
    marketBenchmarks: normalizeMarketBenchmarks(state.marketBenchmarks),
    stockDefinitions: safeDefs,
    stocks: safeStocks,
    currentEvent: LOADING_NEWS_EVENT,
    realNewsEvents: [],
    upcomingEventPoolIds: [],
    stockNews: dropNews ? {} : pruneStockNews(state.stockNews, safeDefs, 3),
    realNewsSources: dropNews
      ? []
      : Array.isArray(state.realNewsSources)
        ? state.realNewsSources.slice(0, 12)
        : [],
    tradeLog: Array.isArray(state.tradeLog) ? state.tradeLog.slice(0, 30) : [],
    assetHistory: finiteNumberList(state.assetHistory, [safeCash]),
    benchmarkHistory: finiteNumberList(state.benchmarkHistory, [initialCash]),
  };
}

export function clearSavedGameState(): StorageWriteResult {
  return safeRemoveItem(SAVED_GAME_KEY);
}

export function saveGameStateWithResult(state: GameState): SaveGameOutcome {
  if (state.screen !== 'PLAYING' || state.goalAchieved) {
    const rm = clearSavedGameState();
    return { snapshot: null, result: rm };
  }

  const savedAt = new Date().toISOString();
  const compactState = compactStateForStorage(state, false);
  if (compactState.stockDefinitions.length === 0) {
    return {
      snapshot: null,
      result: {
        ok: false,
        errorCode: 'unknown',
        message: '有効な銘柄データが見つからないため保存をスキップしました。',
      },
    };
  }

  const snapshot: SavedGameSnapshot = {
    version: 1,
    savedAt,
    state: compactState,
  };

  let serialized: string;
  try {
    serialized = JSON.stringify(snapshot);
  } catch {
    return {
      snapshot: null,
      result: {
        ok: false,
        errorCode: 'unknown',
        message: '保存データの変換に失敗しました。',
      },
    };
  }

  const write = safeSetItem(SAVED_GAME_KEY, serialized);
  if (write.ok) {
    return { snapshot, result: write };
  }

  // Automatic quota recovery: retry without heavy cached RSS news
  if (write.errorCode === 'quota') {
    const slimSnapshot: SavedGameSnapshot = {
      version: 1,
      savedAt,
      state: compactStateForStorage(state, true),
    };
    const slimWrite = safeSetItem(SAVED_GAME_KEY, JSON.stringify(slimSnapshot));
    if (slimWrite.ok) {
      return { snapshot: slimSnapshot, result: slimWrite, compacted: true };
    }
    return { snapshot: null, result: slimWrite };
  }

  return { snapshot: null, result: write };
}

export function saveGameState(state: GameState): SavedGameSnapshot | null {
  return saveGameStateWithResult(state).snapshot;
}

export function loadSavedGameStateWithStatus(): LoadGameOutcome {
  const read = safeGetItem(SAVED_GAME_KEY);
  if (!read.ok) {
    return { snapshot: null, errorCode: read.errorCode, message: read.message };
  }
  if (!read.value) {
    return { snapshot: null };
  }

  try {
    const parsed = JSON.parse(read.value) as Partial<SavedGameSnapshot>;
    const st = parsed?.state as Partial<GameState> | undefined;
    if (!parsed || parsed.version !== 1 || !st || typeof st !== 'object') {
      return {
        snapshot: null,
        errorCode: 'parse',
        message: '保存データの形式が古いか破損しているため読み込めませんでした。',
      };
    }

    if (st.screen === 'GAME_OVER' || st.goalAchieved) {
      clearSavedGameState();
      return { snapshot: null };
    }

    const validDefs = Array.isArray(st.stockDefinitions)
      ? st.stockDefinitions.filter(isValidStockDefinition)
      : [];
    if (validDefs.length === 0) {
      return {
        snapshot: null,
        errorCode: 'parse',
        message: '保存データ内の銘柄情報が読み込めませんでした。',
      };
    }

    const rawDifficulty = st.difficulty;
    const difficulty: Difficulty =
      rawDifficulty === 'beginner' || rawDifficulty === 'standard' || rawDifficulty === 'hard'
        ? rawDifficulty
        : 'standard';
    const priceFeedMode: PriceFeedMode = st.priceFeedMode === 'sim' ? 'sim' : 'yahoo';
    const validIntervals: PriceFetchIntervalSec[] = [0, 15, 30, 60, 300];
    const priceFetchIntervalSec: PriceFetchIntervalSec = validIntervals.includes(
      st.priceFetchIntervalSec as PriceFetchIntervalSec
    )
      ? (st.priceFetchIntervalSec as PriceFetchIntervalSec)
      : 30;

    const rawStocks =
      st.stocks && typeof st.stocks === 'object' && !Array.isArray(st.stocks)
        ? (st.stocks as Record<string, Partial<StockState>>)
        : {};
    const stocks: Record<string, StockState> = {};
    for (const def of validDefs) {
      const s = rawStocks[def.id];
      const safePrice = Math.max(1, finiteOr(s?.price, def.basePrice));
      stocks[def.id] = {
        id: def.id,
        price: safePrice,
        prevPrice: Math.max(1, finiteOr(s?.prevPrice, safePrice)),
        history: finiteNumberList(s?.history, [safePrice]),
        shares: Math.max(0, Math.floor(finiteOr(s?.shares, 0))),
        avgCost: Math.max(0, finiteOr(s?.avgCost, 0)),
        avgCostUsd:
          typeof s?.avgCostUsd === 'number' && Number.isFinite(s.avgCostUsd) && s.avgCostUsd > 0
            ? s.avgCostUsd
            : undefined,
        lastChangePct: finiteOr(s?.lastChangePct, 0),
        nativePrice:
          typeof s?.nativePrice === 'number' && Number.isFinite(s.nativePrice)
            ? s.nativePrice
            : undefined,
        nativeCurrency:
          s?.nativeCurrency === 'USD' || s?.nativeCurrency === 'JPY'
            ? s.nativeCurrency
            : undefined,
        marketChangePct:
          typeof s?.marketChangePct === 'number' && Number.isFinite(s.marketChangePct)
            ? s.marketChangePct
            : undefined,
        quoteUrl: typeof s?.quoteUrl === 'string' ? s.quoteUrl : undefined,
        quoteSource: typeof s?.quoteSource === 'string' ? s.quoteSource : undefined,
        priceUpdatedAt: typeof s?.priceUpdatedAt === 'string' ? s.priceUpdatedAt : undefined,
      };
    }

    const defaultInitialCash = DIFFICULTY_CONFIG[difficulty].initialCash;
    const initialCash = Math.max(1, finiteOr(st.initialCash, defaultInitialCash));
    const cash = Math.max(0, finiteOr(st.cash, initialCash));
    const safeEventTicks =
      typeof st.eventTicksLeft === 'number' &&
      Number.isFinite(st.eventTicksLeft) &&
      st.eventTicksLeft > 0 &&
      st.eventTicksLeft <= REALTIME_EVENT_TICKS
        ? Math.floor(st.eventTicksLeft)
        : REALTIME_EVENT_TICKS;
    const savedAt =
      typeof parsed.savedAt === 'string' && !Number.isNaN(new Date(parsed.savedAt).getTime())
        ? parsed.savedAt
        : new Date().toISOString();

    const restoredState: GameState = {
      screen: 'PLAYING',
      mode: 'realtime',
      difficulty,
      turn: Math.max(1, Math.floor(finiteOr(st.turn, 1))),
      tickCount: Math.max(0, Math.floor(finiteOr(st.tickCount, 0))),
      paused: Boolean(st.paused),
      speed: 1,
      eventTicksLeft: safeEventTicks,
      eventDurationTicks: REALTIME_EVENT_TICKS,
      priceFeedMode,
      priceFetchIntervalSec,
      lastPricesFetchedAt:
        typeof st.lastPricesFetchedAt === 'string' ? st.lastPricesFetchedAt : null,
      usdJpyRate:
        typeof st.usdJpyRate === 'number' && Number.isFinite(st.usdJpyRate) && st.usdJpyRate > 0
          ? st.usdJpyRate
          : null,
      marketBenchmarks: normalizeMarketBenchmarks(st.marketBenchmarks),
      cash,
      initialCash,
      targetAssets: Math.max(initialCash, finiteOr(st.targetAssets, initialCash * TARGET_MULTIPLIER)),
      goalAchieved: false,
      goalAchievedAtTicks: null,
      gameOverReason: null,
      stockDefinitions: validDefs,
      stocks,
      currentEvent: LOADING_NEWS_EVENT,
      upcomingEventPoolIds: [],
      realNewsEvents: [],
      realNewsSources: Array.isArray(st.realNewsSources) ? st.realNewsSources.slice(0, 12) : [],
      realNewsFetchedAt: typeof st.realNewsFetchedAt === 'string' ? st.realNewsFetchedAt : null,
      stockNews: pruneStockNews(st.stockNews, validDefs, 3),
      tradeLog: Array.isArray(st.tradeLog) ? st.tradeLog.slice(0, 30) : [],
      assetHistory: finiteNumberList(st.assetHistory, [cash]),
      benchmarkHistory: finiteNumberList(st.benchmarkHistory, [initialCash]),
      benchmarkValue: Math.max(0, finiteOr(st.benchmarkValue, initialCash)),
      cashOnlyValue: Math.max(0, finiteOr(st.cashOnlyValue, initialCash)),
      totalRealizedProfit: finiteOr(st.totalRealizedProfit, 0),
      bestSingleTradeProfit: finiteOr(st.bestSingleTradeProfit, 0),
      maxDrawdownPct: Math.max(0, finiteOr(st.maxDrawdownPct, 0)),
      peakAssets: Math.max(0, finiteOr(st.peakAssets, initialCash)),
      survivedCrash: Boolean(st.survivedCrash),
      distinctSectorsPeak: Math.max(0, Math.floor(finiteOr(st.distinctSectorsPeak, 0))),
      tradeCount: Math.max(0, Math.floor(finiteOr(st.tradeCount, 0))),
      lastSummary: typeof st.lastSummary === 'string' ? st.lastSummary : null,
      toastMessage: typeof st.toastMessage === 'string' ? st.toastMessage : '',
      muted: Boolean(st.muted),
    };

    return {
      snapshot: {
        version: 1,
        savedAt,
        state: restoredState,
      },
    };
  } catch {
    return {
      snapshot: null,
      errorCode: 'parse',
      message: '保存データの解析に失敗しました。新しく開始すると上書き保存されます。',
    };
  }
}

export function loadSavedGameState(): SavedGameSnapshot | null {
  return loadSavedGameStateWithStatus().snapshot;
}

export function formatYen(value: number): string {
  if (!Number.isFinite(value)) return '—円';
  const rounded = Math.round(value);
  return `${rounded.toLocaleString('ja-JP')}円`;
}

export function formatSignedYen(value: number): string {
  if (!Number.isFinite(value)) return '—円';
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toLocaleString('ja-JP')}円`;
}

export function formatSignedPct(pct: number): string {
  if (!Number.isFinite(pct)) return '0.0%';
  const fixed = (pct * 100).toFixed(1);
  const sign = pct > 0 ? '+' : '';
  return `${sign}${fixed}%`;
}

export function loadHighScore(): SavedHighScore | null {
  const read = safeGetItem(HIGH_SCORE_KEY);
  if (!read.ok || !read.value) return null;
  try {
    const parsed = JSON.parse(read.value) as Partial<SavedHighScore>;
    if (
      !parsed ||
      typeof parsed.bestTotalAssets !== 'number' ||
      !Number.isFinite(parsed.bestTotalAssets)
    ) {
      return null;
    }
    return {
      bestTotalAssets: parsed.bestTotalAssets,
      bestReturnPct: finiteOr(parsed.bestReturnPct, 0),
      bestRank:
        parsed.bestRank === 'S' ||
        parsed.bestRank === 'A' ||
        parsed.bestRank === 'B' ||
        parsed.bestRank === 'C'
          ? parsed.bestRank
          : 'C',
      bestDifficulty:
        parsed.bestDifficulty === 'beginner' ||
        parsed.bestDifficulty === 'standard' ||
        parsed.bestDifficulty === 'hard'
          ? parsed.bestDifficulty
          : 'standard',
      bestMode: 'realtime',
      bestClearSeconds:
        typeof parsed.bestClearSeconds === 'number' && Number.isFinite(parsed.bestClearSeconds)
          ? parsed.bestClearSeconds
          : null,
      bestClearDifficulty: parsed.bestClearDifficulty,
      tenXClearCount: finiteOr(parsed.tenXClearCount, 0),
      gamesPlayed: Math.max(0, Math.floor(finiteOr(parsed.gamesPlayed, 0))),
    };
  } catch {
    return null;
  }
}

export function saveHighScore(state: GameState): SavedHighScore {
  const totalAssets = getTotalAssets(state);
  const summary = getPortfolioSummary(state);
  const returnPct =
    summary.acquisitionCost > 0
      ? summary.returnPct * 100
      : state.initialCash > 0
        ? ((totalAssets - state.initialCash) / state.initialCash) * 100
        : 0;
  const rank = computeFinalRank(state).grade;
  const existing = loadHighScore();

  const updated: SavedHighScore = {
    bestTotalAssets: existing ? Math.max(existing.bestTotalAssets, totalAssets) : totalAssets,
    bestReturnPct: existing ? Math.max(existing.bestReturnPct, returnPct) : returnPct,
    bestRank: !existing || totalAssets >= existing.bestTotalAssets ? rank : existing.bestRank,
    bestDifficulty:
      !existing || totalAssets >= existing.bestTotalAssets ? state.difficulty : existing.bestDifficulty,
    bestMode: !existing || totalAssets >= existing.bestTotalAssets ? state.mode : existing.bestMode,
    bestClearSeconds: null,
    bestClearDifficulty: undefined,
    tenXClearCount: 0,
    gamesPlayed: (existing?.gamesPlayed ?? 0) + 1,
  };

  safeSetItem(HIGH_SCORE_KEY, JSON.stringify(updated));

  return updated;
}

export function getHeldStopLossSummary(
  state: GameState,
  stopLossPct: number,
  marketDropThresholdPct = 0
): {
  heldCount: number;
  ownedCount: number;
  totalStockCount: number;
  flaggedCount: number;
  marketDragCount: number;
  allFlagged: boolean;
} {
  let heldCount = 0;
  let ownedCount = 0;
  let flaggedCount = 0;
  let marketDragCount = 0;
  const totalStockCount = state.stockDefinitions.length;
  for (const def of state.stockDefinitions) {
    const s = state.stocks[def.id];
    if (!s) continue;
    const isOwned = s.shares > 0;
    const hasConfiguredCost = Number.isFinite(s.avgCost) && s.avgCost > 0;
    if (!isOwned && !hasConfiguredCost) continue;
    if (isOwned) ownedCount++;
    heldCount++;
    if (stopLossPct > 0) {
      const info = getStopLossInfo(s, stopLossPct, {
        def,
        benchmarks: state.marketBenchmarks,
        marketDropThresholdPct,
      });
      if (info?.isTriggered) {
        flaggedCount++;
      } else if (info?.isMarketDrag) {
        marketDragCount++;
      }
    }
  }
  return {
    heldCount,
    ownedCount,
    totalStockCount,
    flaggedCount,
    marketDragCount,
    allFlagged: stopLossPct > 0 && heldCount > 0 && flaggedCount === heldCount,
  };
}

function finalizeIfAllStopLoss(
  state: GameState,
  stopLossPct: number,
  marketDropThresholdPct = 0
): { state: GameState; justEnded: boolean } {
  if (state.screen === 'GAME_OVER') return { state, justEnded: false };
  const summary = getHeldStopLossSummary(state, stopLossPct, marketDropThresholdPct);
  if (!summary.allFlagged) return { state, justEnded: false };

  return { state, justEnded: false };
}

export const LOADING_NEWS_EVENT: MarketEvent = {
  id: 'rss_loading',
  title: '通常相場',
  headline: '通常相場',
  flavor: '各銘柄にマッチした最新ニュースを確認できます。',
  tone: 'neutral',
  globalShift: 0,
  sectorImpacts: {},
  hintText: '各銘柄カードのマッチしたニュースを参考にしてください',
  isRealNews: false,
};

export function createInitialGameState(
  difficulty: Difficulty,
  muted = false,
  mode: GameMode = 'realtime',
  roster: StockDefinition[] = STOCK_DEFINITIONS,
  priceFeedMode: PriceFeedMode = 'yahoo',
  priceFetchIntervalSec: PriceFetchIntervalSec = 30
): GameState {
  const config = DIFFICULTY_CONFIG[difficulty];
  const stocks: Record<string, StockState> = {};

  for (const def of roster) {
    stocks[def.id] = {
      id: def.id,
      price: def.basePrice,
      prevPrice: def.basePrice,
      history: [def.basePrice],
      shares: 0,
      avgCost: 0,
      lastChangePct: 0,
    };
  }

  return {
    screen: 'PLAYING',
    mode,
    difficulty,
    turn: 1,
    tickCount: 0,
    paused: false,
    speed: 1,
    eventTicksLeft: REALTIME_EVENT_TICKS,
    eventDurationTicks: REALTIME_EVENT_TICKS,
    priceFeedMode,
    priceFetchIntervalSec,
    lastPricesFetchedAt: null,
    usdJpyRate: null,
    cash: config.initialCash,
    initialCash: config.initialCash,
    targetAssets: config.initialCash * TARGET_MULTIPLIER,
    goalAchieved: false,
    goalAchievedAtTicks: null,
    gameOverReason: null,
    stockDefinitions: roster,
    stocks,
    currentEvent: LOADING_NEWS_EVENT,
    upcomingEventPoolIds: [],
    realNewsEvents: [],
    realNewsSources: [],
    realNewsFetchedAt: null,
    stockNews: {},
    tradeLog: [],
    assetHistory: [config.initialCash],
    benchmarkHistory: [config.initialCash],
    benchmarkValue: config.initialCash,
    cashOnlyValue: config.initialCash,
    totalRealizedProfit: 0,
    bestSingleTradeProfit: 0,
    maxDrawdownPct: 0,
    peakAssets: config.initialCash,
    survivedCrash: false,
    distinctSectorsPeak: 0,
    tradeCount: 0,
    lastSummary: null,
    toastMessage: '全ての保有銘柄に損切りフラグがつくとゲームセットです。ニュースと損切りラインを見ながら運用しましょう！',
    muted,
  };
}

export function applyRosterUpdate(
  state: GameState,
  nextRoster: StockDefinition[]
): GameState {
  const nextStocks: Record<string, StockState> = {};
  const nextStockNews: GameState['stockNews'] = {};
  let addedCount = 0;

  for (const def of nextRoster) {
    const existing = state.stocks[def.id];
    if (existing) {
      nextStocks[def.id] = existing;
    } else {
      addedCount++;
      nextStocks[def.id] = {
        id: def.id,
        price: def.basePrice,
        prevPrice: def.basePrice,
        history: [def.basePrice],
        shares: 0,
        avgCost: 0,
        lastChangePct: 0,
      };
    }
    if (state.stockNews[def.id]) {
      nextStockNews[def.id] = state.stockNews[def.id];
    }
  }

  const prevIds = new Set(state.stockDefinitions.map((d) => d.id));
  const removedCount = state.stockDefinitions.filter(
    (d) => !nextRoster.some((n) => n.id === d.id)
  ).length;
  const hasChanged =
    addedCount > 0 ||
    removedCount > 0 ||
    nextRoster.length !== prevIds.size ||
    nextRoster.some((d, idx) => state.stockDefinitions[idx]?.id !== d.id);

  if (!hasChanged) {
    return {
      ...state,
      toastMessage: `適用中の ${nextRoster.length} 銘柄に変更はありません（保有株数・取得単価を保持しています）`,
    };
  }

  return {
    ...state,
    stockDefinitions: nextRoster,
    stocks: nextStocks,
    stockNews: nextStockNews,
    toastMessage: `投資先を更新しました（${nextRoster.length}銘柄 · 適用済み銘柄の内容は保持）`,
  };
}

export function replaceStockInRoster(
  state: GameState,
  oldStockId: string,
  newDef: StockDefinition,
  options?: { sellHeldShares?: boolean }
): GameState {
  const oldDef = state.stockDefinitions.find((d) => d.id === oldStockId);
  const oldStock = state.stocks[oldStockId];
  if (!oldDef || !oldStock || oldDef.id === newDef.id) return state;

  // Avoid creating duplicate entries if newDef is already active
  const alreadyActive = state.stockDefinitions.some((d) => d.id === newDef.id);
  const nextDefinitions = alreadyActive
    ? state.stockDefinitions.filter((d) => d.id !== oldStockId)
    : state.stockDefinitions.map((d) => (d.id === oldStockId ? newDef : d));

  let nextCash = state.cash;
  let nextTradeCount = state.tradeCount;
  let nextTotalRealizedProfit = state.totalRealizedProfit;
  let nextBestSingleTradeProfit = state.bestSingleTradeProfit;
  let nextTradeLog = state.tradeLog;
  let soldSummary = '';

  if (options?.sellHeldShares && oldStock.shares > 0) {
    const proceeds = oldStock.price * oldStock.shares;
    const realizedProfit = (oldStock.price - oldStock.avgCost) * oldStock.shares;
    nextCash += proceeds;
    nextTradeCount += 1;
    nextTotalRealizedProfit += realizedProfit;
    nextBestSingleTradeProfit = Math.max(nextBestSingleTradeProfit, realizedProfit);
    nextTradeLog = [
      {
        turn: state.mode === 'realtime' ? state.tickCount + 1 : state.turn,
        stockId: oldStockId,
        stockName: oldDef.name,
        action: 'sell' as const,
        shares: oldStock.shares,
        price: oldStock.price,
        realizedProfit,
      },
      ...state.tradeLog,
    ].slice(0, 30);
    soldSummary = `（${oldStock.shares.toLocaleString('ja-JP')}株売却 · 確定損益 ${formatSignedYen(realizedProfit)}）`;
  }

  const nextStocks: Record<string, StockState> = {};
  const nextStockNews: GameState['stockNews'] = {};
  for (const def of nextDefinitions) {
    if (state.stocks[def.id]) {
      nextStocks[def.id] = state.stocks[def.id];
    } else {
      nextStocks[def.id] = {
        id: def.id,
        price: def.basePrice,
        prevPrice: def.basePrice,
        history: [def.basePrice],
        shares: 0,
        avgCost: 0,
        lastChangePct: 0,
      };
    }
    if (state.stockNews[def.id]) {
      nextStockNews[def.id] = state.stockNews[def.id];
    }
  }

  return {
    ...state,
    cash: nextCash,
    tradeCount: nextTradeCount,
    totalRealizedProfit: nextTotalRealizedProfit,
    bestSingleTradeProfit: nextBestSingleTradeProfit,
    tradeLog: nextTradeLog,
    stockDefinitions: nextDefinitions,
    stocks: nextStocks,
    stockNews: nextStockNews,
    toastMessage: `「${oldDef.name}」を「${newDef.name}」に入れ替えました${soldSummary}`,
  };
}

export function getPortfolioValue(state: GameState): number {
  return state.stockDefinitions.reduce((sum, def) => {
    const s = state.stocks[def.id];
    return sum + (s ? s.shares * s.price : 0);
  }, 0);
}

export function getTotalAcquisitionCost(state: GameState): number {
  return state.stockDefinitions.reduce((sum, def) => {
    const s = state.stocks[def.id];
    if (!s || s.shares <= 0 || s.avgCost <= 0) return sum;
    return sum + s.shares * s.avgCost;
  }, 0);
}

export function getPortfolioSummary(state: GameState): {
  acquisitionCost: number;
  marketValue: number;
  unrealizedProfit: number;
  returnPct: number;
  multiple: number | null;
} {
  const acquisitionCost = getTotalAcquisitionCost(state);
  const marketValue = getPortfolioValue(state);
  const unrealizedProfit = acquisitionCost > 0 ? marketValue - acquisitionCost : 0;
  const returnPct = acquisitionCost > 0 ? unrealizedProfit / acquisitionCost : 0;
  const multiple = acquisitionCost > 0 ? marketValue / acquisitionCost : null;
  return { acquisitionCost, marketValue, unrealizedProfit, returnPct, multiple };
}

export function getTotalAssets(state: GameState): number {
  return state.cash + getPortfolioValue(state);
}

export function getHeldSectorCount(state: GameState): number {
  const sectors = new Set<string>();
  for (const def of state.stockDefinitions) {
    if ((state.stocks[def.id]?.shares ?? 0) > 0) {
      sectors.add(def.sector);
    }
  }
  return sectors.size;
}

export function executeBuy(state: GameState, stockId: string, shares: number): GameState {
  if (!Number.isInteger(shares) || shares <= 0) return state;
  const stock = state.stocks[stockId];
  const def = state.stockDefinitions.find((d) => d.id === stockId);
  if (!stock || !def) return state;

  const lotSize = getLotSize(def);

  const cost = stock.price * shares;

  const newShares = stock.shares + shares;
  const newAvgCost = (stock.avgCost * stock.shares + cost) / newShares;
  const buyPriceUsd =
    stock.nativeCurrency === 'USD' && stock.nativePrice !== undefined && stock.nativePrice > 0
      ? stock.nativePrice
      : stock.nativeCurrency === 'USD' && state.usdJpyRate !== null && state.usdJpyRate > 0
        ? stock.price / state.usdJpyRate
        : undefined;
  const newAvgCostUsd =
    buyPriceUsd !== undefined && (stock.shares === 0 || stock.avgCostUsd !== undefined)
      ? Math.round((((stock.avgCostUsd ?? 0) * stock.shares + buyPriceUsd * shares) / newShares) * 100) /
        100
      : undefined;
  const qtyLabel =
    lotSize === 100 && shares % lotSize === 0
      ? `${shares.toLocaleString('ja-JP')}株（${shares / lotSize}単元）`
      : `${shares.toLocaleString('ja-JP')}株`;

  const nextState: GameState = {
    ...state,
    cash: Math.max(0, state.cash - cost),
    tradeCount: state.tradeCount + 1,
    stocks: {
      ...state.stocks,
      [stockId]: {
        ...stock,
        shares: newShares,
        avgCost: newAvgCost,
        avgCostUsd: newAvgCostUsd,
      },
    },
    tradeLog: [
      {
        turn: state.mode === 'realtime' ? state.tickCount + 1 : state.turn,
        stockId,
        stockName: def.name,
        action: 'buy' as const,
        shares,
        price: stock.price,
      },
      ...state.tradeLog,
    ].slice(0, 30),
    toastMessage: `${def.name} を ${qtyLabel} 購入しました（-${formatYen(cost)}）`,
  };

  nextState.distinctSectorsPeak = Math.max(nextState.distinctSectorsPeak, getHeldSectorCount(nextState));
  return nextState;
}

export function executeSell(
  state: GameState,
  stockId: string,
  shares: number,
  stopLossPct = 0,
  marketDropThresholdPct = 0
): GameState {
  if (!Number.isInteger(shares) || shares <= 0) return state;
  const stock = state.stocks[stockId];
  const def = state.stockDefinitions.find((d) => d.id === stockId);
  if (!stock || !def || stock.shares < shares) return state;

  const lotSize = getLotSize(def);

  const proceeds = stock.price * shares;
  const realizedProfit = (stock.price - stock.avgCost) * shares;
  const remaining = stock.shares - shares;
  const qtyLabel =
    lotSize === 100 && shares % lotSize === 0
      ? `${shares.toLocaleString('ja-JP')}株（${shares / lotSize}単元）`
      : `${shares.toLocaleString('ja-JP')}株`;

  const nextState: GameState = {
    ...state,
    cash: state.cash + proceeds,
    tradeCount: state.tradeCount + 1,
    totalRealizedProfit: state.totalRealizedProfit + realizedProfit,
    bestSingleTradeProfit: Math.max(state.bestSingleTradeProfit, realizedProfit),
    stocks: {
      ...state.stocks,
      [stockId]: {
        ...stock,
        shares: remaining,
        avgCost: remaining === 0 ? 0 : stock.avgCost,
        avgCostUsd: remaining === 0 ? undefined : stock.avgCostUsd,
      },
    },
    tradeLog: [
      {
        turn: state.mode === 'realtime' ? state.tickCount + 1 : state.turn,
        stockId,
        stockName: def.name,
        action: 'sell' as const,
        shares,
        price: stock.price,
        realizedProfit,
      },
      ...state.tradeLog,
    ].slice(0, 30),
    toastMessage: `${def.name} を ${qtyLabel} 売却（確定損益 ${formatSignedYen(realizedProfit)}）`,
  };

  return finalizeIfAllStopLoss(nextState, stopLossPct, marketDropThresholdPct).state;
}

export function updateStockAvgCost(
  state: GameState,
  stockId: string,
  newAvgCost: number,
  options?: { avgCostUsd?: number }
): GameState {
  const stock = state.stocks[stockId];
  const def = state.stockDefinitions.find((d) => d.id === stockId);
  if (!stock || !def) return state;

  // Allow clearing preset avgCost back to 0 only when unheld
  if (newAvgCost === 0 && stock.shares <= 0) {
    if (stock.avgCost === 0 && stock.avgCostUsd === undefined) return state;
    return {
      ...state,
      stocks: {
        ...state.stocks,
        [stockId]: {
          ...stock,
          avgCost: 0,
          avgCostUsd: undefined,
        },
      },
      toastMessage: `${def.name} の取得単価設定を解除しました`,
    };
  }

  if (!Number.isFinite(newAvgCost) || newAvgCost < 1 || newAvgCost > 100_000_000) {
    return state;
  }

  const normalizedCost = Math.round(newAvgCost * 100) / 100;
  const normalizedUsd =
    options?.avgCostUsd !== undefined && Number.isFinite(options.avgCostUsd) && options.avgCostUsd > 0
      ? Math.round(options.avgCostUsd * 100) / 100
      : undefined;

  if (normalizedCost === stock.avgCost && normalizedUsd === stock.avgCostUsd) return state;

  const toastMessage =
    normalizedUsd !== undefined
      ? `${def.name} の平均取得単価を $${normalizedUsd.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}（約${formatYen(normalizedCost)}）に${stock.shares > 0 ? '変更' : '設定'}しました`
      : `${def.name} の平均取得単価を ${formatYen(normalizedCost)} に${stock.shares > 0 ? '変更' : '設定'}しました`;

  return {
    ...state,
    stocks: {
      ...state.stocks,
      [stockId]: {
        ...stock,
        avgCost: normalizedCost,
        avgCostUsd: normalizedUsd,
      },
    },
    toastMessage,
  };
}

export function updateStockShares(
  state: GameState,
  stockId: string,
  newShares: number
): GameState {
  const stock = state.stocks[stockId];
  const def = state.stockDefinitions.find((d) => d.id === stockId);
  if (!stock || !def) return state;

  if (!Number.isFinite(newShares) || !Number.isInteger(newShares) || newShares < 0 || newShares > 100_000_000) {
    return state;
  }

  if (newShares === stock.shares) return state;

  const shouldInitAvgCost = newShares > 0 && stock.avgCost <= 0;
  const nextAvgCost = shouldInitAvgCost ? stock.price : stock.avgCost;
  const nextAvgCostUsd = shouldInitAvgCost
    ? stock.nativeCurrency === 'USD' && stock.nativePrice && stock.nativePrice > 0
      ? stock.nativePrice
      : undefined
    : stock.avgCostUsd;

  const toastMessage =
    newShares === 0
      ? `${def.name} の保有株数を 0 株にしました`
      : `${def.name} の保有株数を ${newShares.toLocaleString('ja-JP')} 株に${stock.shares > 0 ? '変更' : '設定'}しました`;

  return {
    ...state,
    stocks: {
      ...state.stocks,
      [stockId]: {
        ...stock,
        shares: newShares,
        avgCost: nextAvgCost,
        avgCostUsd: nextAvgCostUsd,
      },
    },
    toastMessage,
  };
}

function getEffectiveExpectedShift(
  def: StockDefinition,
  event: MarketEvent,
  crashMult = 1
): {
  globalPart: number;
  sectorPart: number;
} {
  let globalPart = event.globalShift * (event.isCrash ? crashMult : 1);
  let sectorPart = event.sectorImpacts[def.sector] ?? 0;

  if (def.isSafeHaven) {
    if (event.isCrash) {
      globalPart = Math.abs(event.globalShift) * 0.4;
      sectorPart = Math.max(0.02, sectorPart * 0.5);
    } else {
      globalPart *= 0.25;
      sectorPart *= 0.35;
    }
  } else if (def.isIndex) {
    sectorPart *= 0.45;
    globalPart *= 0.85;
  }

  return { globalPart, sectorPart };
}

export function stepRealtimeTick(
  state: GameState,
  stopLossPct = 0,
  marketDropThresholdPct = 0
): {
  nextState: GameState;
  soundCue: 'game_over' | 'crash' | 'event_shift' | null;
} {
  const config = DIFFICULTY_CONFIG[state.difficulty];
  const activeEvent = state.currentEvent;
  const heldSectors = getHeldSectorCount(state);
  const diversificationBonusActive = heldSectors >= 3;

  const nextTickCount = state.tickCount + 1;

  const isLiveMode = state.priceFeedMode === 'yahoo';
  const tickScale = 0.2;
  const nextStocks: Record<string, StockState> = {};
  let benchmarkPctSum = 0;

  for (const def of state.stockDefinitions) {
    const s = state.stocks[def.id];
    const { globalPart, sectorPart } = getEffectiveExpectedShift(
      def,
      activeEvent,
      config.crashSeverityMult
    );
    const drift = def.trendBias * 0.28;
    const randomNoise =
      (Math.random() - 0.5) * 2 * def.volatility * config.volatilityMult * 0.22;

    let pctChange = drift + globalPart * tickScale + sectorPart * tickScale + randomNoise;

    if (diversificationBonusActive && pctChange < 0 && s.shares > 0) {
      pctChange *= 0.78;
    }

    pctChange = Math.max(-0.11, Math.min(0.12, pctChange));
    benchmarkPctSum += drift + globalPart * tickScale + sectorPart * tickScale + randomNoise * 0.35;

    const newPrice = isLiveMode
      ? s.price
      : Math.max(200, Math.round((s.price * (1 + pctChange)) / 10) * 10);
    const actualPct = isLiveMode ? s.lastChangePct : (newPrice - s.price) / s.price;

    const nextHistory = isLiveMode
      ? s.history
      : [...s.history, newPrice].slice(-MAX_HISTORY_POINTS);

    nextStocks[def.id] = {
      ...s,
      prevPrice: isLiveMode ? s.prevPrice : s.price,
      price: newPrice,
      history: nextHistory,
      lastChangePct: actualPct,
    };
  }

  const avgBenchmarkPct = benchmarkPctSum / state.stockDefinitions.length;
  const nextBenchmark = isLiveMode
    ? state.benchmarkValue
    : Math.round(state.benchmarkValue * (1 + Math.max(-0.09, Math.min(0.09, avgBenchmarkPct))));
  const nextCashOnly = Math.round(state.cashOnlyValue * 1.0007);

  const nextEventTicks = REALTIME_EVENT_TICKS;
  const nextEvent = activeEvent;
  const eventRotated = false;
  const newToast = state.toastMessage;

  const evaluated: GameState = {
    ...state,
    tickCount: nextTickCount,
    cash: state.cash,
    stocks: nextStocks,
    benchmarkValue: nextBenchmark,
    cashOnlyValue: nextCashOnly,
    survivedCrash: state.survivedCrash || (eventRotated && Boolean(activeEvent.isCrash)),
    currentEvent: nextEvent,
    eventTicksLeft: nextEventTicks,
    eventDurationTicks: REALTIME_EVENT_TICKS,
    toastMessage: newToast,
  };

  const totalAssets = getTotalAssets(evaluated);
  const peakAssets = Math.max(evaluated.peakAssets, totalAssets);
  const drawdown = peakAssets > 0 ? ((peakAssets - totalAssets) / peakAssets) * 100 : 0;

  evaluated.peakAssets = peakAssets;
  evaluated.maxDrawdownPct = Math.max(evaluated.maxDrawdownPct, drawdown);
  evaluated.assetHistory = [...evaluated.assetHistory, totalAssets].slice(-MAX_HISTORY_POINTS);
  evaluated.benchmarkHistory = [...evaluated.benchmarkHistory, nextBenchmark].slice(-MAX_HISTORY_POINTS);

  const { state: checkedState, justEnded } = finalizeIfAllStopLoss(
    evaluated,
    stopLossPct,
    marketDropThresholdPct
  );

  let soundCue: 'game_over' | 'crash' | 'event_shift' | null = null;
  if (justEnded) {
    soundCue = 'game_over';
  } else if (eventRotated && nextEvent.isCrash) {
    soundCue = 'crash';
  } else if (eventRotated) {
    soundCue = 'event_shift';
  }

  return { nextState: checkedState, soundCue };
}

export function finishRealtimeSession(
  state: GameState,
  reason: 'all_stop_loss' | 'manual' = 'manual'
): GameState {
  const endedState: GameState = {
    ...state,
    paused: true,
    screen: 'GAME_OVER',
    gameOverReason: reason,
  };
  saveHighScore(endedState);
  return endedState;
}

export function applyLivePrices(
  state: GameState,
  quotes: LivePriceQuote[],
  usdJpyRate: number | null,
  fetchedAt: string,
  stopLossPct = 0,
  options?: {
    benchmarks?: MarketBenchmarks | null;
    marketDropThresholdPct?: number;
  }
): GameState {
  if (quotes.length === 0) return state;
  const quoteMap = new Map(quotes.map((q) => [q.stockId, q]));
  const nextStocks: Record<string, StockState> = { ...state.stocks };
  const isInitialSync = state.lastPricesFetchedAt === null;
  let updatedCount = 0;

  for (const def of state.stockDefinitions) {
    const q = quoteMap.get(def.id);
    const s = state.stocks[def.id];
    if (!q || !s) continue;

    const newPrice = Math.max(1, Math.round(q.priceJpy));
    const deltaPct = s.price > 0 ? (newPrice - s.price) / s.price : 0;
    const effectiveChangePct =
      q.changePct !== undefined && (isInitialSync || newPrice === s.price)
        ? q.changePct
        : deltaPct;

    // On first live sync replace the seeded base price so charts start at the real price cleanly
    const nextHistory = isInitialSync
      ? [newPrice]
      : [...s.history, newPrice].slice(-MAX_HISTORY_POINTS);

    nextStocks[def.id] = {
      ...s,
      prevPrice: isInitialSync ? newPrice : s.price,
      price: newPrice,
      history: nextHistory,
      lastChangePct: effectiveChangePct,
      nativePrice: q.nativePrice,
      nativeCurrency: q.currency,
      marketChangePct: q.changePct,
      quoteUrl: q.sourceUrl,
      quoteSource: q.source,
      priceUpdatedAt: q.updatedAt,
    };
    updatedCount++;
  }

  if (updatedCount === 0) return state;

  const mergedBenchmarks: MarketBenchmarks | null | undefined = options?.benchmarks
    ? {
        nikkei: mergeBenchmarkQuote(
          state.marketBenchmarks?.nikkei,
          options.benchmarks.nikkei,
          fetchedAt
        ),
        sp500: mergeBenchmarkQuote(
          state.marketBenchmarks?.sp500,
          options.benchmarks.sp500,
          fetchedAt
        ),
      }
    : state.marketBenchmarks;

  const updatedState: GameState = {
    ...state,
    stocks: nextStocks,
    lastPricesFetchedAt: fetchedAt,
    usdJpyRate: usdJpyRate ?? state.usdJpyRate,
    marketBenchmarks: mergedBenchmarks,
    toastMessage: `Yahoo!ファイナンス Japan から現在価格を更新しました（${updatedCount}銘柄）`,
  };

  const totalAssets = getTotalAssets(updatedState);
  const peakAssets = Math.max(updatedState.peakAssets, totalAssets);
  const drawdown = peakAssets > 0 ? ((peakAssets - totalAssets) / peakAssets) * 100 : 0;
  updatedState.peakAssets = peakAssets;
  updatedState.maxDrawdownPct = Math.max(updatedState.maxDrawdownPct, drawdown);
  updatedState.assetHistory = isInitialSync
    ? [totalAssets]
    : [...updatedState.assetHistory, totalAssets].slice(-MAX_HISTORY_POINTS);

  return finalizeIfAllStopLoss(
    updatedState,
    stopLossPct,
    options?.marketDropThresholdPct ?? 0
  ).state;
}

export interface StockBreakEvenInfo {
  simpleBreakEven: number; // avgCost
  diffFromSimple: number; // price - simpleBreakEven
  pctNeededToSimple: number; // >0 when underwater, <=0 when above
  isAboveSimple: boolean;
}

export function getStockBreakEven(stock: StockState): StockBreakEvenInfo | null {
  if (stock.avgCost <= 0) return null;
  const simpleBreakEven = stock.avgCost;
  const diffFromSimple = stock.price - simpleBreakEven;
  const pctNeededToSimple = stock.price > 0 ? (simpleBreakEven - stock.price) / stock.price : 0;

  return {
    simpleBreakEven,
    diffFromSimple,
    pctNeededToSimple,
    isAboveSimple: stock.price >= simpleBreakEven,
  };
}

export interface StopLossInfo {
  thresholdPct: number; // positive number, e.g. 8 means -8%
  hardThresholdPct: number; // final floor when softened by market selloff, e.g. 12 means -12%
  triggerPrice: number; // avgCost * (1 - thresholdPct / 100)
  hardTriggerPrice: number; // avgCost * (1 - hardThresholdPct / 100)
  diffPctFromCost: number; // (price - avgCost) / avgCost
  isTriggered: boolean; // hard stop-loss flag (counts toward game set)
  isMarketDrag: boolean; // hit base line during benchmark selloff, above hard floor
  isHeld: boolean; // shares > 0
  marketDragActive: boolean;
  benchmarkLabel?: string;
  benchmarkChangePct?: number; // decimal e.g. -0.024 = -2.4%
}

function pickBenchmarkForStock(
  def?: StockDefinition,
  benchmarks?: MarketBenchmarks | null
) {
  if (!benchmarks || typeof benchmarks !== 'object') return undefined;
  const rawTicker = typeof def?.ticker === 'string' ? def.ticker.replace(/\.T$/i, '') : '';
  const isJp =
    def?.marketLabel === '日本株' ||
    Boolean(rawTicker && (/^[0-9]{4}$/.test(rawTicker) || /^[0-9]{3}[A-Z]$/i.test(rawTicker)));
  const candidate = isJp
    ? benchmarks.nikkei ?? benchmarks.sp500
    : benchmarks.sp500 ?? benchmarks.nikkei;
  if (!candidate || typeof candidate.changePct !== 'number' || !Number.isFinite(candidate.changePct)) {
    return undefined;
  }
  return candidate;
}

export function getStopLossInfo(
  stock: StockState,
  thresholdPct: number,
  options?: {
    def?: StockDefinition;
    benchmarks?: MarketBenchmarks | null;
    marketDropThresholdPct?: number;
  }
): StopLossInfo | null {
  if (
    !stock ||
    !Number.isFinite(thresholdPct) ||
    thresholdPct <= 0 ||
    !Number.isFinite(stock.avgCost) ||
    stock.avgCost <= 0 ||
    !Number.isFinite(stock.price)
  ) {
    return null;
  }
  const triggerPrice = stock.avgCost * (1 - thresholdPct / 100);
  const hardThresholdPct = Math.round(thresholdPct * 1.5 * 10) / 10;
  const hardTriggerPrice = stock.avgCost * (1 - hardThresholdPct / 100);
  const diffPctFromCost = (stock.price - stock.avgCost) / stock.avgCost;

  const rawDropLimit = options?.marketDropThresholdPct ?? 0;
  const dropLimitPct = Number.isFinite(rawDropLimit) ? rawDropLimit : 0;
  const benchmark = pickBenchmarkForStock(options?.def, options?.benchmarks);
  const marketDragActive =
    dropLimitPct > 0 &&
    benchmark !== undefined &&
    benchmark.changePct * 100 <= -dropLimitPct;

  const hitBase = stock.price <= triggerPrice;
  const hitHard = stock.price <= hardTriggerPrice;
  const isTriggered = marketDragActive ? hitHard : hitBase;
  const isMarketDrag = marketDragActive && hitBase && !hitHard;

  return {
    thresholdPct,
    hardThresholdPct,
    triggerPrice,
    hardTriggerPrice,
    diffPctFromCost,
    isTriggered,
    isMarketDrag,
    isHeld: stock.shares > 0,
    marketDragActive,
    benchmarkLabel: benchmark?.label,
    benchmarkChangePct: benchmark?.changePct,
  };
}

export function getProjectedBreakEven(stock: StockState, buyShares: number): number | null {
  if (buyShares <= 0) return null;
  const totalShares = stock.shares + buyShares;
  return (stock.avgCost * stock.shares + stock.price * buyShares) / totalShares;
}

export function applyRealNewsDeck(
  state: GameState,
  events: MarketEvent[],
  sources: GroundedSource[],
  fetchedAt: string,
  stockNews?: Record<string, StockNewsItem[]>,
  options?: { silent?: boolean; forceReplaceCurrent?: boolean }
): GameState {
  if (events.length === 0 && (!stockNews || Object.keys(stockNews).length === 0)) return state;
  const matchedStockTotal = stockNews
    ? Object.values(stockNews).reduce((sum, list) => sum + list.length, 0)
    : 0;
  const nextState: GameState = {
    ...state,
    realNewsEvents: [],
    realNewsSources: sources.slice(0, 12),
    realNewsFetchedAt: fetchedAt,
    stockNews: pruneStockNews(
      stockNews ? { ...state.stockNews, ...stockNews } : state.stockNews,
      state.stockDefinitions,
      4
    ),
    currentEvent: LOADING_NEWS_EVENT,
    eventTicksLeft: REALTIME_EVENT_TICKS,
    eventDurationTicks: REALTIME_EVENT_TICKS,
    upcomingEventPoolIds: [],
    toastMessage: options?.silent
      ? state.toastMessage
      : `マッチしたニュースを更新しました（計 ${matchedStockTotal}件）`,
  };
  return nextState;
}

export function computeFinalRank(state: GameState): {
  grade: 'S' | 'A' | 'B' | 'C';
  title: string;
  comment: string;
} {
  const summary = getPortfolioSummary(state);
  const multiple = summary.multiple ?? 1;
  const isAllStopLoss = state.gameOverReason === 'all_stop_loss';

  if (multiple >= 2.0) {
    return {
      grade: 'S',
      title: isAllStopLoss ? '大幅利益でゲームセット' : '相場マスター',
      comment: `取得総額に対して ${multiple.toFixed(2)}倍 に拡大しました！ニュース分析と損切りラインの管理が的確でした。`,
    };
  }
  if (multiple >= 1.3) {
    return {
      grade: 'A',
      title: isAllStopLoss ? '利益確保でゲームセット' : '堅実な運用プレイヤー',
      comment: `取得総額に対して ${multiple.toFixed(2)}倍 に伸ばせました。次は分散を意識してさらに下落耐性を高めてみましょう。`,
    };
  }
  if (multiple >= 1.0) {
    return {
      grade: 'B',
      title: isAllStopLoss ? 'ゲームセット（元本維持）' : '元本維持の安定運用',
      comment: isAllStopLoss
        ? '全ての保有銘柄に損切りフラグが点灯しましたが、取得総額に対して元本を守れました。'
        : '取得総額を維持しながら運用できました。追い風銘柄と分散投資を組み合わせてみましょう。',
    };
  }
  return {
    grade: 'C',
    title: isAllStopLoss ? '全銘柄損切りでゲームセット' : '運用終了',
    comment: isAllStopLoss
      ? '全ての保有銘柄が損切りラインを下回りました。業種の分散や、早めの利確・損切りで見直してみましょう。'
      : '損切りラインと銘柄別ニュースを手掛かりに、逆風時のリスク管理を試してみましょう。',
  };
}
