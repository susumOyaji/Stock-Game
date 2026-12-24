import {
  DIFFICULTY_CONFIG,
  MAX_HISTORY_POINTS,
  REALTIME_EVENT_TICKS,
  STOCK_DEFINITIONS,
  TARGET_MULTIPLIER,
  createInitialQuests,
  createInitialSkills,
  formatElapsedPeriod,
  getLevelFromXp,
  getLotSize,
} from './data';
import {
  Difficulty,
  GameMode,
  GameState,
  GroundedSource,
  LivePriceQuote,
  MarketEvent,
  PriceFeedMode,
  PriceFetchIntervalSec,
  SavedHighScore,
  SkillId,
  StockDefinition,
  StockNewsItem,
  StockState,
} from './types';

const HIGH_SCORE_KEY = 'kabu_quest_high_score_v1';
const SAVED_GAME_KEY = 'kabu_quest_saved_game_v1';

export interface SavedGameSnapshot {
  version: 1;
  savedAt: string;
  state: GameState;
}

export function clearSavedGameState(): void {
  try {
    localStorage.removeItem(SAVED_GAME_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function saveGameState(state: GameState): SavedGameSnapshot | null {
  if (state.screen !== 'PLAYING' || state.goalAchieved) {
    clearSavedGameState();
    return null;
  }

  const snapshot: SavedGameSnapshot = {
    version: 1,
    savedAt: new Date().toISOString(),
    state,
  };

  try {
    localStorage.setItem(SAVED_GAME_KEY, JSON.stringify(snapshot));
    return snapshot;
  } catch {
    return null;
  }
}

export function loadSavedGameState(): SavedGameSnapshot | null {
  try {
    const raw = localStorage.getItem(SAVED_GAME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedGameSnapshot>;
    const st = parsed?.state;
    if (
      parsed?.version !== 1 ||
      typeof parsed.savedAt !== 'string' ||
      !st ||
      st.screen !== 'PLAYING' ||
      st.goalAchieved ||
      !Array.isArray(st.stockDefinitions) ||
      st.stockDefinitions.length === 0 ||
      typeof st.cash !== 'number' ||
      typeof st.tickCount !== 'number' ||
      !st.stocks ||
      typeof st.stocks !== 'object'
    ) {
      clearSavedGameState();
      return null;
    }
    // Normalize older snapshots that may still contain removed dividend fields/skills/quests
    const cleanedQuests = Array.isArray(st.quests)
      ? st.quests.filter((q) => q.id !== 'dividend_master')
      : createInitialQuests();
    const fallbackSkills = createInitialSkills(st.difficulty);
    const rawSkills = st.skills as Partial<Record<SkillId, GameState['skills'][SkillId]>> | undefined;
    const cleanedSkills: GameState['skills'] = {
      scan: rawSkills?.scan ?? fallbackSkills.scan,
      shield: rawSkills?.shield ?? fallbackSkills.shield,
    };
    const safeEventTicks =
      typeof st.eventTicksLeft === 'number' &&
      Number.isFinite(st.eventTicksLeft) &&
      st.eventTicksLeft > 0 &&
      st.eventTicksLeft <= REALTIME_EVENT_TICKS
        ? Math.floor(st.eventTicksLeft)
        : REALTIME_EVENT_TICKS;
    return {
      version: 1,
      savedAt: parsed.savedAt,
      state: {
        ...st,
        mode: 'realtime',
        currentEvent: LOADING_NEWS_EVENT,
        realNewsEvents: [],
        upcomingEventPoolIds: [],
        eventTicksLeft: safeEventTicks,
        eventDurationTicks: REALTIME_EVENT_TICKS,
        quests: cleanedQuests,
        skills: cleanedSkills,
      },
    };
  } catch {
    clearSavedGameState();
    return null;
  }
}

export function formatYen(value: number): string {
  const rounded = Math.round(value);
  return `${rounded.toLocaleString('ja-JP')}円`;
}

export function formatSignedYen(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toLocaleString('ja-JP')}円`;
}

export function formatSignedPct(pct: number): string {
  const fixed = (pct * 100).toFixed(1);
  const sign = pct > 0 ? '+' : '';
  return `${sign}${fixed}%`;
}

export function loadHighScore(): SavedHighScore | null {
  try {
    const raw = localStorage.getItem(HIGH_SCORE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SavedHighScore;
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
      : ((totalAssets - state.initialCash) / state.initialCash) * 100;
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

  try {
    localStorage.setItem(HIGH_SCORE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors
  }

  return updated;
}

export function getHeldStopLossSummary(
  state: GameState,
  stopLossPct: number
): { heldCount: number; flaggedCount: number; allFlagged: boolean } {
  let heldCount = 0;
  let flaggedCount = 0;
  for (const def of state.stockDefinitions) {
    const s = state.stocks[def.id];
    if (!s || s.shares <= 0) continue;
    heldCount++;
    if (stopLossPct > 0 && getStopLossInfo(s, stopLossPct)?.isTriggered) {
      flaggedCount++;
    }
  }
  return {
    heldCount,
    flaggedCount,
    allFlagged: stopLossPct > 0 && heldCount > 0 && flaggedCount === heldCount,
  };
}

function finalizeIfAllStopLoss(
  state: GameState,
  stopLossPct: number
): { state: GameState; justEnded: boolean } {
  if (state.screen === 'GAME_OVER') return { state, justEnded: false };
  const summary = getHeldStopLossSummary(state, stopLossPct);
  if (!summary.allFlagged) return { state, justEnded: false };

  const endedState: GameState = {
    ...state,
    paused: true,
    screen: 'GAME_OVER',
    gameOverReason: 'all_stop_loss',
    toastMessage: '全ての保有銘柄に損切りフラグが点灯しました（ゲームセット）',
  };
  saveHighScore(endedState);
  return { state: endedState, justEnded: true };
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
    xp: 0,
    level: 1,
    stockDefinitions: roster,
    stocks,
    currentEvent: LOADING_NEWS_EVENT,
    upcomingEventPoolIds: [],
    realNewsEvents: [],
    realNewsSources: [],
    realNewsFetchedAt: null,
    stockNews: {},
    skills: createInitialSkills(difficulty),
    quests: createInitialQuests(),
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
    xp: state.xp + 12,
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
  return evaluateQuests(nextState);
}

export function executeSell(
  state: GameState,
  stockId: string,
  shares: number,
  stopLossPct = 0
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
    xp: state.xp + (realizedProfit > 0 ? 22 : 10),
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

  return finalizeIfAllStopLoss(evaluateQuests(nextState), stopLossPct).state;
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

function applyForecasts(state: GameState): Record<string, StockState> {
  const config = DIFFICULTY_CONFIG[state.difficulty];
  const nextStocks: Record<string, StockState> = { ...state.stocks };
  for (const def of state.stockDefinitions) {
    const s = state.stocks[def.id];
    const { globalPart, sectorPart } = getEffectiveExpectedShift(
      def,
      state.currentEvent,
      config.crashSeverityMult
    );
    const expected = globalPart + sectorPart + def.trendBias;
    const band = def.volatility * config.volatilityMult * 0.55;
    const low = Math.round((expected - band) * 100);
    const high = Math.round((expected + band) * 100);
    const trend = expected >= 0.02 ? 'up' : expected <= -0.02 ? 'down' : 'flat';
    nextStocks[def.id] = {
      ...s,
      forecastLow: low,
      forecastHigh: high,
      forecastTrend: trend,
    };
  }
  return nextStocks;
}

export function activateSkill(state: GameState, skillId: SkillId): GameState {
  const skill = state.skills[skillId];
  if (!skill) return state;

  const isRealtime = state.mode === 'realtime';
  if (isRealtime) {
    if (skill.cooldownTicksLeft > 0 || skill.activeTicksLeft > 0) return state;
  } else {
    if (skill.usesLeft <= 0 || skill.activeThisTurn) return state;
  }

  const nextSkills = {
    ...state.skills,
    [skillId]: {
      ...skill,
      usesLeft: isRealtime ? skill.usesLeft : skill.usesLeft - 1,
      activeThisTurn: true,
      activeTicksLeft: isRealtime ? 20 : 0,
      cooldownTicksLeft: isRealtime ? skill.cooldownDuration : 0,
    },
  };

  let nextStocks = state.stocks;
  let toast = `${skill.name} を発動しました`;

  if (skillId === 'scan') {
    nextStocks = applyForecasts(state);
    toast = '決算スキャン発動：20秒間、予想レンジを表示します';
  } else if (skillId === 'shield') {
    toast = '防御シールド発動：20秒間、下落ダメージを半減します';
  }

  return {
    ...state,
    skills: nextSkills,
    stocks: nextStocks,
    xp: state.xp + 20,
    toastMessage: toast,
  };
}

function evaluateQuests(state: GameState): GameState {
  const sectorCount = getHeldSectorCount(state);
  let bonusXp = 0;
  let bonusCash = 0;

  const nextQuests = state.quests.map((q) => {
    if (q.completed) return q;

    if (q.id === 'diversify_3') {
      const done = sectorCount >= 3;
      if (done) {
        bonusXp += q.xpReward;
        bonusCash += q.cashBonus;
      }
      return {
        ...q,
        completed: done,
        progressText: `${Math.min(sectorCount, 3)} / 3 業種`,
      };
    }

    if (q.id === 'realize_profit') {
      const current = Math.max(0, Math.round(state.totalRealizedProfit));
      const done = state.totalRealizedProfit >= 30000;
      if (done) {
        bonusXp += q.xpReward;
        bonusCash += q.cashBonus;
      }
      return {
        ...q,
        completed: done,
        progressText: `${Math.min(current, 30000).toLocaleString('ja-JP')} / 30,000円`,
      };
    }

    return q;
  });

  const newXp = state.xp + bonusXp;
  const newLevel = getLevelFromXp(newXp).level;

  return {
    ...state,
    quests: nextQuests,
    xp: newXp,
    level: newLevel,
    cash: state.cash + bonusCash,
  };
}

export function stepRealtimeTick(
  state: GameState,
  stopLossPct = 0
): {
  nextState: GameState;
  soundCue: 'game_over' | 'quest' | 'crash' | 'event_shift' | null;
} {
  const config = DIFFICULTY_CONFIG[state.difficulty];
  const activeEvent = state.currentEvent;
  const heldSectors = getHeldSectorCount(state);
  const diversificationBonusActive = heldSectors >= 3;
  const shieldActive = state.skills.shield.activeTicksLeft > 0;
  const scanActive = state.skills.scan.activeTicksLeft > 0;

  const nextTickCount = state.tickCount + 1;

  const prevQuestDoneIds = new Set(state.quests.filter((q) => q.completed).map((q) => q.id));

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

    if (shieldActive && s.shares > 0 && pctChange < 0) {
      pctChange *= 0.5;
    }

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
      forecastLow: scanActive ? s.forecastLow : undefined,
      forecastHigh: scanActive ? s.forecastHigh : undefined,
      forecastTrend: scanActive ? s.forecastTrend : undefined,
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

  const tickSkill = (sk: GameState['skills'][SkillId]) => {
    const nextActive = Math.max(0, sk.activeTicksLeft - 1);
    const nextCooldown = Math.max(0, sk.cooldownTicksLeft - 1);
    return {
      ...sk,
      activeTicksLeft: nextActive,
      activeThisTurn: nextActive > 0,
      cooldownTicksLeft: nextCooldown,
    };
  };

  const nextSkills = {
    scan: tickSkill(state.skills.scan),
    shield: tickSkill(state.skills.shield),
  };

  const draft: GameState = {
    ...state,
    tickCount: nextTickCount,
    cash: state.cash,
    stocks: nextStocks,
    xp: state.xp + (nextTickCount % 3 === 0 ? 8 : 0) + (eventRotated && activeEvent.isCrash ? 25 : 0),
    benchmarkValue: nextBenchmark,
    cashOnlyValue: nextCashOnly,
    survivedCrash: state.survivedCrash || (eventRotated && Boolean(activeEvent.isCrash)),
    currentEvent: nextEvent,
    eventTicksLeft: nextEventTicks,
    eventDurationTicks: REALTIME_EVENT_TICKS,
    skills: nextSkills,
    toastMessage: newToast,
  };

  if (eventRotated && nextSkills.scan.activeTicksLeft > 0) {
    draft.stocks = applyForecasts(draft);
  }

  const evaluated = evaluateQuests(draft);
  const completedNow = evaluated.quests.filter((q) => q.completed && !prevQuestDoneIds.has(q.id));
  if (completedNow.length > 0) {
    evaluated.toastMessage = `クエスト達成：「${completedNow[0].title}」ボーナス +${formatYen(completedNow[0].cashBonus)}`;
  }

  const totalAssets = getTotalAssets(evaluated);
  const peakAssets = Math.max(evaluated.peakAssets, totalAssets);
  const drawdown = peakAssets > 0 ? ((peakAssets - totalAssets) / peakAssets) * 100 : 0;

  evaluated.peakAssets = peakAssets;
  evaluated.maxDrawdownPct = Math.max(evaluated.maxDrawdownPct, drawdown);
  evaluated.assetHistory = [...evaluated.assetHistory, totalAssets].slice(-MAX_HISTORY_POINTS);
  evaluated.benchmarkHistory = [...evaluated.benchmarkHistory, nextBenchmark].slice(-MAX_HISTORY_POINTS);
  evaluated.level = getLevelFromXp(evaluated.xp).level;

  const { state: checkedState, justEnded } = finalizeIfAllStopLoss(evaluated, stopLossPct);

  let soundCue: 'game_over' | 'quest' | 'crash' | 'event_shift' | null = null;
  if (justEnded) {
    soundCue = 'game_over';
  } else if (completedNow.length > 0) {
    soundCue = 'quest';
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
  stopLossPct = 0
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

  const updatedState: GameState = {
    ...state,
    stocks: nextStocks,
    lastPricesFetchedAt: fetchedAt,
    usdJpyRate: usdJpyRate ?? state.usdJpyRate,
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

  return finalizeIfAllStopLoss(updatedState, stopLossPct).state;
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
  triggerPrice: number; // avgCost * (1 - thresholdPct / 100)
  diffPctFromCost: number; // (price - avgCost) / avgCost
  isTriggered: boolean; // price <= triggerPrice
  isHeld: boolean; // shares > 0
}

export function getStopLossInfo(stock: StockState, thresholdPct: number): StopLossInfo | null {
  if (thresholdPct <= 0 || stock.avgCost <= 0) return null;
  const triggerPrice = stock.avgCost * (1 - thresholdPct / 100);
  const diffPctFromCost = (stock.price - stock.avgCost) / stock.avgCost;
  return {
    thresholdPct,
    triggerPrice,
    diffPctFromCost,
    isTriggered: stock.price <= triggerPrice,
    isHeld: stock.shares > 0,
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
    realNewsSources: sources,
    realNewsFetchedAt: fetchedAt,
    stockNews: stockNews ? { ...state.stockNews, ...stockNews } : state.stockNews,
    currentEvent: LOADING_NEWS_EVENT,
    eventTicksLeft: REALTIME_EVENT_TICKS,
    eventDurationTicks: REALTIME_EVENT_TICKS,
    upcomingEventPoolIds: [],
    toastMessage: options?.silent
      ? state.toastMessage
      : `マッチしたニュースを更新しました（計 ${matchedStockTotal}件）`,
  };
  if (nextState.skills.scan.activeTicksLeft > 0 || nextState.skills.scan.activeThisTurn) {
    nextState.stocks = applyForecasts(nextState);
  }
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
