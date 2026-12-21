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
  const returnPct = ((totalAssets - state.initialCash) / state.initialCash) * 100;
  const rank = computeFinalRank(state).grade;
  const existing = loadHighScore();

  const achievedTime =
    state.goalAchieved && state.goalAchievedAtTicks !== null ? state.goalAchievedAtTicks : null;
  const prevBest = existing?.bestClearSeconds ?? null;
  const isNewBestTime =
    achievedTime !== null && (prevBest === null || achievedTime < prevBest);

  const updated: SavedHighScore = {
    bestTotalAssets: existing ? Math.max(existing.bestTotalAssets, totalAssets) : totalAssets,
    bestReturnPct: existing ? Math.max(existing.bestReturnPct, returnPct) : returnPct,
    bestRank: !existing || totalAssets >= existing.bestTotalAssets ? rank : existing.bestRank,
    bestDifficulty:
      !existing || totalAssets >= existing.bestTotalAssets ? state.difficulty : existing.bestDifficulty,
    bestMode: !existing || totalAssets >= existing.bestTotalAssets ? state.mode : existing.bestMode,
    bestClearSeconds: isNewBestTime ? achievedTime : prevBest,
    bestClearDifficulty: isNewBestTime ? state.difficulty : existing?.bestClearDifficulty,
    tenXClearCount: (existing?.tenXClearCount ?? 0) + (achievedTime !== null ? 1 : 0),
    gamesPlayed: (existing?.gamesPlayed ?? 0) + 1,
  };

  try {
    localStorage.setItem(HIGH_SCORE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors
  }

  return updated;
}

function finalizeIfGoalReached(state: GameState): { state: GameState; justCleared: boolean } {
  if (state.goalAchieved) return { state, justCleared: false };
  const totalAssets = getTotalAssets(state);
  if (totalAssets < state.targetAssets) return { state, justCleared: false };

  const achievedState: GameState = {
    ...state,
    goalAchieved: true,
    goalAchievedAtTicks: state.tickCount,
    paused: true,
    screen: 'GAME_OVER',
    toastMessage: `目標10倍達成！クリアタイム ${formatElapsedPeriod(state.tickCount)}`,
  };
  saveHighScore(achievedState);
  return { state: achievedState, justCleared: true };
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
    toastMessage: `目標：初期資金の10倍（${formatYen(config.initialCash * TARGET_MULTIPLIER)}）。各銘柄のマッチしたニュースを手掛かりに売買しましょう！`,
    muted,
  };
}

export function getPortfolioValue(state: GameState): number {
  return state.stockDefinitions.reduce((sum, def) => {
    const s = state.stocks[def.id];
    return sum + (s ? s.shares * s.price : 0);
  }, 0);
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
  if (shares <= 0) return state;
  const stock = state.stocks[stockId];
  const def = state.stockDefinitions.find((d) => d.id === stockId);
  if (!stock || !def) return state;

  const lotSize = getLotSize(def);
  if (shares % lotSize !== 0) return state;

  const cost = stock.price * shares;
  if (cost > state.cash) return state;

  const newShares = stock.shares + shares;
  const newAvgCost = (stock.avgCost * stock.shares + cost) / newShares;
  const qtyLabel =
    lotSize === 100
      ? `${shares.toLocaleString('ja-JP')}株（${shares / lotSize}単元）`
      : `${shares.toLocaleString('ja-JP')}株`;

  const nextState: GameState = {
    ...state,
    cash: state.cash - cost,
    tradeCount: state.tradeCount + 1,
    xp: state.xp + 12,
    stocks: {
      ...state.stocks,
      [stockId]: {
        ...stock,
        shares: newShares,
        avgCost: newAvgCost,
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
  return finalizeIfGoalReached(evaluateQuests(nextState)).state;
}

export function executeSell(state: GameState, stockId: string, shares: number): GameState {
  if (shares <= 0) return state;
  const stock = state.stocks[stockId];
  const def = state.stockDefinitions.find((d) => d.id === stockId);
  if (!stock || !def || stock.shares < shares) return state;

  const lotSize = getLotSize(def);
  if (shares % lotSize !== 0 && shares !== stock.shares) return state;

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

  return finalizeIfGoalReached(evaluateQuests(nextState)).state;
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

export function stepRealtimeTick(state: GameState): {
  nextState: GameState;
  soundCue: 'goal' | 'quest' | 'crash' | 'event_shift' | null;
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

  const { state: checkedState, justCleared } = finalizeIfGoalReached(evaluated);

  let soundCue: 'goal' | 'quest' | 'crash' | 'event_shift' | null = null;
  if (justCleared) {
    soundCue = 'goal';
  } else if (completedNow.length > 0) {
    soundCue = 'quest';
  } else if (eventRotated && nextEvent.isCrash) {
    soundCue = 'crash';
  } else if (eventRotated) {
    soundCue = 'event_shift';
  }

  return { nextState: checkedState, soundCue };
}

export function finishRealtimeSession(state: GameState): GameState {
  saveHighScore(state);
  return {
    ...state,
    paused: true,
    screen: 'GAME_OVER',
  };
}

export function applyLivePrices(
  state: GameState,
  quotes: LivePriceQuote[],
  usdJpyRate: number | null,
  fetchedAt: string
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

  return finalizeIfGoalReached(updatedState).state;
}

export interface StockBreakEvenInfo {
  simpleBreakEven: number; // avgCost
  diffFromSimple: number; // price - simpleBreakEven
  pctNeededToSimple: number; // >0 when underwater, <=0 when above
  isAboveSimple: boolean;
}

export function getStockBreakEven(stock: StockState): StockBreakEvenInfo | null {
  if (stock.shares <= 0 || stock.avgCost <= 0) return null;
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
  const totalAssets = getTotalAssets(state);
  const multiple = totalAssets / Math.max(1, state.initialCash);

  if (state.goalAchieved && state.goalAchievedAtTicks !== null) {
    const sec = state.goalAchievedAtTicks;
    if (sec <= 180) {
      return {
        grade: 'S',
        title: '神速のテンバガー達成',
        comment: `わずか ${formatElapsedPeriod(sec)} で初期軍資金10倍を突破！ニュースの即断と大胆な回転売買が見事です。`,
      };
    }
    if (sec <= 360) {
      return {
        grade: 'A',
        title: '俊敏な相場ハンター',
        comment: `${formatElapsedPeriod(sec)} で10倍達成！追い風ニュースへの乗り換えが的確でした。次は3分以内を目指しましょう。`,
      };
    }
    if (sec <= 720) {
      return {
        grade: 'B',
        title: '堅実なテンバガー達成',
        comment: `${formatElapsedPeriod(sec)} で10倍を達成しました。逆風時の早めな利確・退避でさらにタイムを短縮できます。`,
      };
    }
    return {
      grade: 'C',
      title: '見事10倍達成！',
      comment: `${formatElapsedPeriod(sec)} かけて最後まで10倍を達成しました。ニュース切替直後の買い替えで大幅短縮を狙えます。`,
    };
  }

  if (multiple >= 5) {
    return {
      grade: 'A',
      title: `10倍まであと少し（${multiple.toFixed(2)}倍）`,
      comment: '大きな資産成長です。追い風ニュースの業種へ早めに資金を移すと10倍到達が一気に近づきます。',
    };
  }
  if (multiple >= 2.5) {
    return {
      grade: 'B',
      title: `軌道に乗った投資家（${multiple.toFixed(2)}倍）`,
      comment: '順調に資金を伸ばせています。ニュースが切り替わるたびに「追い風」と「逆風」を見直して売買を繰り返しましょう。',
    };
  }
  return {
    grade: 'C',
    title: `10倍チャレンジ途中（${multiple.toFixed(2)}倍）`,
    comment: 'まずは市況ニュースの「追い風」銘柄を買い、逆風になったら迷わず売却して乗り換える回転売買を試してみましょう。',
  };
}
