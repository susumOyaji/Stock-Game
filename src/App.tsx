/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PlayScreen } from './components/PlayScreen';
import { FlaggedStockEntry, ReplacementModal } from './components/ReplacementModal';
import { ResultScreen } from './components/ResultScreen';
import { RosterModal } from './components/RosterModal';
import { TitleScreen } from './components/TitleScreen';
import { playSound } from './game/audio';
import {
  SPEED_INTERVAL_MS,
  STOCK_CATALOG,
  loadCustomStocks,
  loadDifficultyPref,
  loadHiddenCatalogIds,
  loadMarketDropThresholdPct,
  loadMutedPref,
  loadPriceFeedPrefs,
  loadSelectedRosterIds,
  loadStockOverrides,
  loadStopLossPct,
  resolveRosterDefinitions,
  saveCustomStocks,
  saveDifficultyPref,
  saveHiddenCatalogIds,
  saveMarketDropThresholdPct,
  saveMutedPref,
  savePriceFeedPrefs,
  saveSelectedRosterIds,
  saveStockOverrides,
  saveStopLossPct,
} from './game/data';
import {
  SavedGameSnapshot,
  applyLivePrices,
  applyRealNewsDeck,
  applyRosterUpdate,
  clearSavedGameState,
  createInitialGameState,
  executeBuy,
  executeSell,
  finishRealtimeSession,
  getStopLossInfo,
  loadHighScore,
  loadSavedGameState,
  loadSavedGameStateWithStatus,
  saveGameStateWithResult,
  stepRealtimeTick,
  updateStockAvgCost,
} from './game/engine';
import { StorageWriteResult, checkLocalStorageAvailability } from './game/storage';
import {
  Difficulty,
  GameMode,
  GameState,
  GroundedSource,
  LivePriceQuote,
  MarketBenchmarks,
  MarketEvent,
  PriceFeedMode,
  PriceFetchIntervalSec,
  SavedHighScore,
  StockDefinition,
  StockNewsItem,
} from './game/types';

export default function App() {
  const mode: GameMode = 'realtime';
  const [difficulty, setDifficulty] = useState<Difficulty>(() => loadDifficultyPref());
  const [customStocks, setCustomStocks] = useState<StockDefinition[]>(() => loadCustomStocks());
  const [stockOverrides, setStockOverrides] = useState<Record<string, StockDefinition>>(() =>
    loadStockOverrides()
  );
  const [hiddenCatalogIds, setHiddenCatalogIds] = useState<string[]>(() => loadHiddenCatalogIds());
  const [selectedRosterIds, setSelectedRosterIds] = useState<string[]>(() => loadSelectedRosterIds());
  const [rosterModalOpen, setRosterModalOpen] = useState(false);
  const [replaceModalState, setReplaceModalState] = useState<{
    open: boolean;
    targetStockId?: string;
  }>({ open: false });
  const [replacedStockHint, setReplacedStockHint] = useState<{
    oldId: string;
    newId: string;
    nonce: number;
  } | null>(null);
  const [highScore, setHighScore] = useState<SavedHighScore | null>(() => loadHighScore());
  const [prevBestClearSeconds, setPrevBestClearSeconds] = useState<number | null>(
    () => loadHighScore()?.bestClearSeconds ?? null
  );
  const [priceFeedMode, setPriceFeedMode] = useState<PriceFeedMode>(() => loadPriceFeedPrefs().mode);
  const [priceFetchIntervalSec, setPriceFetchIntervalSec] = useState<PriceFetchIntervalSec>(
    () => loadPriceFeedPrefs().intervalSec
  );
  const [storageError, setStorageError] = useState<string | null>(() => {
    const avail = checkLocalStorageAvailability();
    if (!avail.available) return avail.message ?? 'ローカルストレージが利用できません。';
    const loaded = loadSavedGameStateWithStatus();
    return loaded.message ?? null;
  });
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const handleStorageResult = useCallback((res: StorageWriteResult) => {
    if (res.ok) {
      setStorageError((prev) => (prev ? null : prev));
    } else if (res.message) {
      setStorageError(res.message);
    }
  }, []);
  const handleSelectDifficulty = useCallback(
    (next: Difficulty) => {
      setDifficulty(next);
      handleStorageResult(saveDifficultyPref(next));
    },
    [handleStorageResult]
  );
  const [stopLossPct, setStopLossPct] = useState<number>(() => loadStopLossPct());
  const stopLossPctRef = useRef(stopLossPct);
  stopLossPctRef.current = stopLossPct;
  const handleChangeStopLossPct = useCallback(
    (nextPct: number) => {
      setStopLossPct(nextPct);
      handleStorageResult(saveStopLossPct(nextPct));
    },
    [handleStorageResult]
  );
  const [marketDropThresholdPct, setMarketDropThresholdPct] = useState<number>(() =>
    loadMarketDropThresholdPct()
  );
  const marketDropThresholdPctRef = useRef(marketDropThresholdPct);
  marketDropThresholdPctRef.current = marketDropThresholdPct;
  const handleChangeMarketDropThresholdPct = useCallback(
    (nextPct: number) => {
      setMarketDropThresholdPct(nextPct);
      handleStorageResult(saveMarketDropThresholdPct(nextPct));
    },
    [handleStorageResult]
  );
  const [savedGame, setSavedGame] = useState<SavedGameSnapshot | null>(() => {
    const loaded = loadSavedGameStateWithStatus();
    return loaded.snapshot;
  });
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [muted, setMuted] = useState<boolean>(() => loadMutedPref());
  const [realNewsLoading, setRealNewsLoading] = useState(false);
  const [realNewsError, setRealNewsError] = useState<string | null>(null);
  const [livePricesLoading, setLivePricesLoading] = useState(false);
  const [livePricesError, setLivePricesError] = useState<string | null>(null);
  const [nextPriceFetchInSec, setNextPriceFetchInSec] = useState<number>(
    () => loadPriceFeedPrefs().intervalSec
  );
  const didMountPrefsRef = useRef(false);
  const liveFetchInFlightRef = useRef(false);
  const newsFetchInFlightRef = useRef(false);
  const pendingNewsFetchRef = useRef<{
    stocks: StockDefinition[];
    options?: { forceRefresh?: boolean; silent?: boolean; forceReplaceCurrent?: boolean };
  } | null>(null);
  const latestGameStateRef = useRef<GameState | null>(null);
  latestGameStateRef.current = gameState;

  const activeRoster = useMemo(
    () => resolveRosterDefinitions(selectedRosterIds, customStocks, stockOverrides),
    [selectedRosterIds, customStocks, stockOverrides]
  );

  const allRegisteredStocks = useMemo(() => {
    const effectiveCatalog = STOCK_CATALOG.filter(
      (item) => !hiddenCatalogIds.includes(item.id)
    ).map((item) => stockOverrides[item.id] ?? item);
    return [...effectiveCatalog, ...customStocks];
  }, [hiddenCatalogIds, stockOverrides, customStocks]);

  const flaggedStopLossEntries = useMemo<FlaggedStockEntry[]>(() => {
    if (!gameState || stopLossPct <= 0) return [];
    const list: FlaggedStockEntry[] = [];
    for (const def of gameState.stockDefinitions) {
      const stock = gameState.stocks[def.id];
      if (!stock) continue;
      const info = getStopLossInfo(stock, stopLossPct, {
        def,
        benchmarks: gameState.marketBenchmarks,
        marketDropThresholdPct,
      });
      if (info?.isTriggered) {
        list.push({ def, stock, info });
      }
    }
    return list;
  }, [gameState, stopLossPct, marketDropThresholdPct]);

  // Real-time endless market simulation loop (pause automatically when editing roster or replacing)
  const isRealtimeRunning =
    gameState?.screen === 'PLAYING' &&
    gameState.mode === 'realtime' &&
    !gameState.paused &&
    !rosterModalOpen &&
    !replaceModalState.open;
  const activeSpeed = gameState?.speed ?? 1;

  useEffect(() => {
    if (!isRealtimeRunning) return;
    const intervalMs = SPEED_INTERVAL_MS[activeSpeed];
    const timer = window.setInterval(() => {
      setGameState((prev) => {
        if (!prev || prev.screen !== 'PLAYING' || prev.mode !== 'realtime' || prev.paused) {
          return prev;
        }
        const { nextState, soundCue } = stepRealtimeTick(
          prev,
          stopLossPctRef.current,
          marketDropThresholdPctRef.current
        );
        if (soundCue === 'game_over' || soundCue === 'crash') {
          playSound('crash', prev.muted);
        } else if (soundCue === 'event_shift') {
          playSound('turn_up', prev.muted);
        }
        return nextState;
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [isRealtimeRunning, activeSpeed]);

  useEffect(() => {
    if (!didMountPrefsRef.current) {
      didMountPrefsRef.current = true;
      return;
    }
    const results = [
      saveCustomStocks(customStocks),
      saveStockOverrides(stockOverrides),
      saveHiddenCatalogIds(hiddenCatalogIds),
      saveSelectedRosterIds(selectedRosterIds),
    ];
    const failed = results.find((r) => !r.ok);
    if (failed) {
      handleStorageResult(failed);
    } else {
      setStorageError((prev) => (prev ? null : prev));
    }
  }, [customStocks, stockOverrides, hiddenCatalogIds, selectedRosterIds, handleStorageResult]);

  useEffect(() => {
    if (!gameState) return;
    if (gameState.screen === 'GAME_OVER' || gameState.goalAchieved) {
      const rm = clearSavedGameState();
      handleStorageResult(rm);
      setSavedGame(null);
      setLastSavedAt(null);
      if (gameState.screen === 'GAME_OVER') {
        setHighScore(loadHighScore());
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    if (gameState.screen === 'PLAYING') {
      const outcome = saveGameStateWithResult(gameState);
      if (outcome.result.ok && outcome.snapshot) {
        setLastSavedAt(outcome.snapshot.savedAt);
        setStorageError((prev) => (prev ? null : prev));
      } else {
        handleStorageResult(outcome.result);
      }
    }
  }, [gameState, handleStorageResult]);

  // Flush latest mid-game state if the tab is closed, navigated away, or hidden
  useEffect(() => {
    const flushSave = () => {
      const current = latestGameStateRef.current;
      if (current && current.screen === 'PLAYING' && !current.goalAchieved) {
        const outcome = saveGameStateWithResult(current);
        if (!outcome.result.ok && outcome.result.message) {
          setStorageError(outcome.result.message);
        }
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushSave();
    };
    window.addEventListener('beforeunload', flushSave);
    window.addEventListener('pagehide', flushSave);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushSave);
      window.removeEventListener('pagehide', flushSave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (replaceModalState.open) {
          setReplaceModalState({ open: false });
          return;
        }
        if (rosterModalOpen) {
          setRosterModalOpen(false);
          return;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const fetchLivePrices = useCallback(
    async (stocks: StockDefinition[], forceRefresh = false) => {
      if (liveFetchInFlightRef.current || stocks.length === 0) return;
      liveFetchInFlightRef.current = true;
      setLivePricesLoading(true);
      setLivePricesError(null);
      try {
        const response = await fetch('/api/live-prices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            forceRefresh,
            stocks: stocks.map((s) => ({
              id: s.id,
              ticker: s.ticker,
              name: s.name,
              marketLabel: s.marketLabel,
            })),
          }),
        });
        const data = (await response.json()) as {
          fetchedAt?: string;
          usdJpyRate?: number | null;
          benchmarks?: MarketBenchmarks;
          quotes?: LivePriceQuote[];
          errors?: string[];
          error?: string;
        };
        if (!response.ok || !data.quotes || data.quotes.length === 0) {
          setLivePricesError(
            data.error ?? 'Yahoo!ファイナンス Japan から現在価格を取得できませんでした。'
          );
          return;
        }
        setGameState((prev) => {
          if (!prev) return prev;
          const next = applyLivePrices(
            prev,
            data.quotes!,
            data.usdJpyRate ?? null,
            data.fetchedAt ?? new Date().toISOString(),
            stopLossPctRef.current,
            {
              benchmarks: data.benchmarks ?? null,
              marketDropThresholdPct: marketDropThresholdPctRef.current,
            }
          );
          if (next.screen === 'GAME_OVER' && prev.screen !== 'GAME_OVER') {
            playSound('crash', prev.muted);
          }
          return next;
        });
        if (data.errors && data.errors.length > 0) {
          setLivePricesError(`一部銘柄の取得に失敗: ${data.errors.join(', ')}`);
        }
      } catch {
        setLivePricesError('現在価格サーバーへの接続に失敗しました。');
      } finally {
        liveFetchInFlightRef.current = false;
        setLivePricesLoading(false);
      }
    },
    []
  );

  // Automatic Yahoo! Finance Japan price polling loop honoring the chosen fetch interval
  const isLivePollingActive =
    gameState?.screen === 'PLAYING' &&
    gameState.priceFeedMode === 'yahoo' &&
    gameState.priceFetchIntervalSec > 0 &&
    !gameState.paused &&
    !rosterModalOpen &&
    !replaceModalState.open;
  const activeStockDefsRef = useRef<StockDefinition[]>([]);
  activeStockDefsRef.current = gameState?.stockDefinitions ?? [];

  useEffect(() => {
    if (!isLivePollingActive || !gameState) return;
    const intervalSec = gameState.priceFetchIntervalSec;
    const timer = window.setInterval(() => {
      setNextPriceFetchInSec((prev) => {
        if (prev <= 1) {
          void fetchLivePrices(activeStockDefsRef.current, false);
          return intervalSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLivePollingActive, gameState?.priceFetchIntervalSec, fetchLivePrices]);

  const fetchMarketNews = useCallback(
    async (
      stocks: StockDefinition[],
      options?: { forceRefresh?: boolean; silent?: boolean; forceReplaceCurrent?: boolean }
    ) => {
      if (stocks.length === 0) return;
      if (newsFetchInFlightRef.current) {
        pendingNewsFetchRef.current = { stocks, options };
        return;
      }
      newsFetchInFlightRef.current = true;
      setRealNewsLoading(true);
      if (!options?.silent) {
        setRealNewsError(null);
      }
      try {
        const response = await fetch('/api/market-news', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            forceRefresh: Boolean(options?.forceRefresh),
            stocks: stocks.map((s) => ({
              id: s.id,
              name: s.name,
              ticker: s.ticker,
              sectorLabel: s.sectorLabel,
            })),
          }),
        });
        const data = (await response.json()) as {
          events?: MarketEvent[];
          stockNews?: Record<string, StockNewsItem[]>;
          sources?: GroundedSource[];
          fetchedAt?: string;
          error?: string;
        };
        if (
          !response.ok ||
          ((!data.events || data.events.length === 0) &&
            (!data.stockNews || Object.keys(data.stockNews).length === 0))
        ) {
          setRealNewsError(data.error ?? '公開RSSニュースの取得に失敗しました。');
          return;
        }
        setRealNewsError(null);
        setGameState((prev) =>
          prev
            ? applyRealNewsDeck(
                prev,
                data.events ?? [],
                data.sources ?? [],
                data.fetchedAt ?? new Date().toISOString(),
                data.stockNews,
                {
                  silent: options?.silent,
                  forceReplaceCurrent: options?.forceReplaceCurrent,
                }
              )
            : prev
        );
        if (!options?.silent) {
          playSound('skill', muted);
        }
      } catch {
        setRealNewsError(
          'ニュースサーバーへの接続に失敗しました。「ニュース更新」で再試行してください。'
        );
      } finally {
        newsFetchInFlightRef.current = false;
        setRealNewsLoading(false);
        const queued = pendingNewsFetchRef.current;
        if (queued) {
          pendingNewsFetchRef.current = null;
          void fetchMarketNews(queued.stocks, queued.options);
        }
      }
    },
    [muted]
  );

  // Always keep public RSS news fresh every 5 minutes while playing
  const isPlayingScreen = gameState?.screen === 'PLAYING';
  useEffect(() => {
    if (!isPlayingScreen) return;
    const timer = window.setInterval(() => {
      void fetchMarketNews(activeStockDefsRef.current, {
        forceRefresh: true,
        silent: true,
        forceReplaceCurrent: false,
      });
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [isPlayingScreen, fetchMarketNews]);

  const handleStartGame = (rosterOverride?: StockDefinition[]) => {
    playSound('skill', muted);
    setRealNewsError(null);
    setLivePricesError(null);
    setPrevBestClearSeconds(loadHighScore()?.bestClearSeconds ?? null);
    const chosenRoster = rosterOverride ?? activeRoster;
    setNextPriceFetchInSec(priceFetchIntervalSec);
    setGameState(
      createInitialGameState(
        difficulty,
        muted,
        mode,
        chosenRoster,
        priceFeedMode,
        priceFetchIntervalSec
      )
    );
    // Always fetch real public RSS news immediately when starting a session
    void fetchMarketNews(chosenRoster, {
      forceRefresh: false,
      silent: true,
      forceReplaceCurrent: true,
    });
    if (priceFeedMode === 'yahoo') {
      void fetchLivePrices(chosenRoster, false);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleResumeGame = () => {
    const loaded = loadSavedGameStateWithStatus();
    if (!loaded.snapshot) {
      setSavedGame(null);
      if (loaded.message) setStorageError(loaded.message);
      return;
    }
    const restored = loaded.snapshot.state;
    playSound('skill', restored.muted);
    setRealNewsError(null);
    setLivePricesError(null);
    setDifficulty(restored.difficulty);
    handleStorageResult(saveDifficultyPref(restored.difficulty));
    setMuted(restored.muted);
    handleStorageResult(saveMutedPref(restored.muted));
    setPriceFeedMode(restored.priceFeedMode);
    setPriceFetchIntervalSec(restored.priceFetchIntervalSec);
    setNextPriceFetchInSec(restored.priceFetchIntervalSec);
    setLastSavedAt(loaded.snapshot.savedAt);
    setPrevBestClearSeconds(loadHighScore()?.bestClearSeconds ?? null);
    setGameState({
      ...restored,
      paused: false,
      toastMessage: '前回の途中経過から再開しました',
    });

    const fetchedMs = restored.realNewsFetchedAt ? new Date(restored.realNewsFetchedAt).getTime() : 0;
    const hasStockNews = Object.keys(restored.stockNews ?? {}).length > 0;
    const isNewsStale =
      !hasStockNews || Number.isNaN(fetchedMs) || Date.now() - fetchedMs > 5 * 60 * 1000;
    if (isNewsStale) {
      void fetchMarketNews(restored.stockDefinitions, {
        forceRefresh: false,
        silent: true,
        forceReplaceCurrent: !hasStockNews,
      });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDiscardSavedGame = () => {
    handleStorageResult(clearSavedGameState());
    setSavedGame(null);
    setLastSavedAt(null);
  };

  const handleChangePriceFeed = (
    nextMode: PriceFeedMode,
    nextIntervalSec: PriceFetchIntervalSec
  ) => {
    setPriceFeedMode(nextMode);
    setPriceFetchIntervalSec(nextIntervalSec);
    handleStorageResult(savePriceFeedPrefs(nextMode, nextIntervalSec));
    setNextPriceFetchInSec(nextIntervalSec);
    setLivePricesError(null);
    setGameState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        priceFeedMode: nextMode,
        priceFetchIntervalSec: nextIntervalSec,
        toastMessage:
          nextMode === 'yahoo'
            ? nextIntervalSec > 0
              ? `Yahoo!ファイナンス実勢価格に切替（${nextIntervalSec >= 60 ? `${nextIntervalSec / 60}分` : `${nextIntervalSec}秒`}ごと自動取得）`
              : 'Yahoo!ファイナンス実勢価格に切替（手動更新のみ）'
            : '擬似相場モード（1秒ごとに変動）に切り替えました',
      };
    });
    if (nextMode === 'yahoo' && gameState) {
      void fetchLivePrices(gameState.stockDefinitions, false);
    }
  };

  const handleManualFetchLivePrices = () => {
    if (!gameState) return;
    setNextPriceFetchInSec(gameState.priceFetchIntervalSec);
    void fetchLivePrices(gameState.stockDefinitions, true);
  };

  const handleFetchRealNews = () => {
    if (!gameState || realNewsLoading) return;
    void fetchMarketNews(gameState.stockDefinitions, {
      forceRefresh: true,
      silent: false,
      forceReplaceCurrent: true,
    });
  };

  const handleApplyRoster = (nextIds: string[]) => {
    const dedupedIds = Array.from(new Set(nextIds));
    setSelectedRosterIds(dedupedIds);
    const nextRoster = resolveRosterDefinitions(dedupedIds, customStocks, stockOverrides);
    if (gameState) {
      const hasAdded = nextRoster.some((d) => !gameState.stocks[d.id]);
      const needsNews = nextRoster.some(
        (d) => !gameState.stocks[d.id] || !(gameState.stockNews[d.id]?.length)
      );
      setGameState((prev) => (prev ? applyRosterUpdate(prev, nextRoster) : prev));
      if (hasAdded && priceFeedMode === 'yahoo') {
        setNextPriceFetchInSec(priceFetchIntervalSec);
        void fetchLivePrices(nextRoster, false);
      }
      if (needsNews) {
        void fetchMarketNews(nextRoster, {
          forceRefresh: false,
          silent: true,
          forceReplaceCurrent: false,
        });
      }
    }
  };

  const handleAddCustomStock = (stock: StockDefinition) => {
    setCustomStocks((prev) => {
      const targetTicker = stock.ticker.trim().toUpperCase().replace(/\.T$/i, '');
      const targetName = stock.name.trim().toLowerCase();
      const catalogExists = STOCK_CATALOG.filter((s) => !hiddenCatalogIds.includes(s.id)).some(
        (item) => {
          const effective = stockOverrides[item.id] ?? item;
          const itemTicker = effective.ticker.trim().toUpperCase().replace(/\.T$/i, '');
          return (
            (targetTicker && targetTicker !== 'MYSTK' && itemTicker === targetTicker) ||
            effective.name.trim().toLowerCase() === targetName
          );
        }
      );
      const customExists = prev.some((item) => {
        if (item.id === stock.id) return true;
        const itemTicker = item.ticker.trim().toUpperCase().replace(/\.T$/i, '');
        return (
          (targetTicker && targetTicker !== 'MYSTK' && itemTicker === targetTicker) ||
          item.name.trim().toLowerCase() === targetName
        );
      });
      if (catalogExists || customExists) return prev;
      return [...prev, stock];
    });
  };

  const handleUpdateStock = (
    updated: StockDefinition,
    position?: { avgCost: number; avgCostUsd?: number; shares: number }
  ) => {
    if (updated.isCustom) {
      setCustomStocks((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } else {
      setStockOverrides((prev) => ({ ...prev, [updated.id]: updated }));
    }

    // Sync active game definition & position immediately so edits reflect without losing progress
    const prevActive = gameState?.stockDefinitions.find((d) => d.id === updated.id);
    const identityChanged =
      Boolean(prevActive) &&
      (prevActive?.name !== updated.name || prevActive?.ticker !== updated.ticker);
    setGameState((prev) => {
      if (!prev) return prev;
      if (!prev.stockDefinitions.some((d) => d.id === updated.id)) return prev;
      const nextStockNews = identityChanged
        ? Object.fromEntries(Object.entries(prev.stockNews).filter(([k]) => k !== updated.id))
        : prev.stockNews;
      const existingStock = prev.stocks[updated.id];
      const nextStocks =
        position && existingStock
          ? {
              ...prev.stocks,
              [updated.id]: {
                ...existingStock,
                avgCost: position.avgCost,
                avgCostUsd: position.avgCostUsd,
                shares: position.shares,
              },
            }
          : prev.stocks;
      return {
        ...prev,
        stockDefinitions: prev.stockDefinitions.map((d) => (d.id === updated.id ? updated : d)),
        stocks: nextStocks,
        stockNews: nextStockNews,
        toastMessage: `「${updated.name}」の銘柄設定を更新しました`,
      };
    });
    if (identityChanged && gameState) {
      const updatedRoster = gameState.stockDefinitions.map((d) =>
        d.id === updated.id ? updated : d
      );
      void fetchMarketNews(updatedRoster, {
        forceRefresh: true,
        silent: true,
        forceReplaceCurrent: false,
      });
    }
  };

  const handleResetOverride = (id: string) => {
    setStockOverrides((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    const original = STOCK_CATALOG.find((s) => s.id === id);
    if (original) {
      setGameState((prev) => {
        if (!prev) return prev;
        if (!prev.stockDefinitions.some((d) => d.id === id)) return prev;
        return {
          ...prev,
          stockDefinitions: prev.stockDefinitions.map((d) => (d.id === id ? original : d)),
          toastMessage: `「${original.name}」を初期設定に戻しました`,
        };
      });
    }
  };

  const handleDeleteStock = (id: string) => {
    const isCustom = customStocks.some((s) => s.id === id);
    if (isCustom) {
      setCustomStocks((prev) => prev.filter((s) => s.id !== id));
    } else {
      setHiddenCatalogIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    }
    setSelectedRosterIds((prev) => {
      if (!prev.includes(id)) return prev;
      const next = prev.filter((x) => x !== id);
      return next.length >= 1 ? next : prev;
    });
  };

  const handleRestoreHiddenCatalog = () => {
    setHiddenCatalogIds([]);
  };

  const handleOpenReplaceModal = (stockId?: string) => {
    setReplaceModalState({ open: true, targetStockId: stockId });
  };

  const handleAddReplacementStock = ({
    newStock,
    isExistingRegistered,
  }: {
    newStock: StockDefinition;
    isExistingRegistered: boolean;
  }) => {
    if (!isExistingRegistered) {
      handleAddCustomStock(newStock);
    }

    setSelectedRosterIds((prev) => {
      if (prev.includes(newStock.id)) return prev;
      return Array.from(new Set([...prev, newStock.id]));
    });

    const current = latestGameStateRef.current;
    if (!current) return;

    const alreadyActive = current.stockDefinitions.some((d) => d.id === newStock.id);
    const nextRoster = alreadyActive
      ? current.stockDefinitions
      : [...current.stockDefinitions, newStock];

    const updated = applyRosterUpdate(current, nextRoster);
    setGameState({
      ...updated,
      toastMessage: `「${newStock.name}」を追加して選択枠に入れました（計 ${nextRoster.length}銘柄）`,
    });
    setReplacedStockHint({ oldId: '', newId: newStock.id, nonce: Date.now() });
    playSound('buy', muted);

    if (updated.priceFeedMode === 'yahoo') {
      setNextPriceFetchInSec(updated.priceFetchIntervalSec);
      void fetchLivePrices(nextRoster, true);
    }
    void fetchMarketNews(nextRoster, {
      forceRefresh: true,
      silent: true,
      forceReplaceCurrent: false,
    });
  };

  const handleBuy = (stockId: string, shares: number) => {
    setGameState((prev) => {
      if (!prev) return prev;
      const next = executeBuy(prev, stockId, shares);
      if (next !== prev) {
        playSound(next.goalAchieved && !prev.goalAchieved ? 'victory' : 'buy', muted);
      }
      return next;
    });
  };

  const handleSell = (stockId: string, shares: number) => {
    setGameState((prev) => {
      if (!prev) return prev;
      const next = executeSell(
        prev,
        stockId,
        shares,
        stopLossPctRef.current,
        marketDropThresholdPctRef.current
      );
      if (next !== prev) {
        playSound(next.screen === 'GAME_OVER' && prev.screen !== 'GAME_OVER' ? 'crash' : 'sell', muted);
      }
      return next;
    });
  };

  const handleUpdateAvgCost = (
    stockId: string,
    newAvgCost: number,
    options?: { avgCostUsd?: number }
  ) => {
    setGameState((prev) => (prev ? updateStockAvgCost(prev, stockId, newAvgCost, options) : prev));
  };

  const handleFinishRealtime = (reason: 'all_stop_loss' | 'manual' = 'manual') => {
    setGameState((prev) => {
      if (!prev) return prev;
      playSound(reason === 'all_stop_loss' ? 'crash' : 'victory', muted);
      const next = finishRealtimeSession(prev, reason);
      setHighScore(loadHighScore());
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return next;
    });
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    handleStorageResult(saveMutedPref(next));
    setGameState((gs) => (gs ? { ...gs, muted: next } : gs));
  };

  const handleManualSave = () => {
    const current = latestGameStateRef.current;
    if (!current || current.screen !== 'PLAYING' || current.goalAchieved) return;
    const outcome = saveGameStateWithResult(current);
    if (outcome.result.ok && outcome.snapshot) {
      setLastSavedAt(outcome.snapshot.savedAt);
      setSavedGame(outcome.snapshot);
      setStorageError(null);
      setGameState((prev) =>
        prev
          ? {
              ...prev,
              toastMessage: outcome.compacted
                ? '保存容量を抑えるためニュースを省いて途中経過を保存しました'
                : '途中経過をローカルストレージに保存しました',
            }
          : prev
      );
    } else {
      handleStorageResult(outcome.result);
    }
  };

  const handleReturnHome = () => {
    const current = latestGameStateRef.current ?? gameState;
    if (current && current.screen === 'PLAYING' && !current.goalAchieved) {
      const outcome = saveGameStateWithResult(current);
      handleStorageResult(outcome.result);
      setSavedGame(outcome.snapshot ?? loadSavedGameState());
      if (outcome.snapshot) setLastSavedAt(outcome.snapshot.savedAt);
    } else {
      setSavedGame(loadSavedGameState());
    }
    setGameState(null);
    setRealNewsError(null);
    setHighScore(loadHighScore());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <>
      {!gameState || gameState.screen === 'TITLE_MENU' ? (
        <TitleScreen
          difficulty={difficulty}
          roster={activeRoster}
          highScore={highScore}
          savedGame={savedGame}
          storageError={storageError}
          onSelectDifficulty={handleSelectDifficulty}
          onOpenRoster={() => setRosterModalOpen(true)}
          onStartGame={() => handleStartGame()}
          onResumeGame={handleResumeGame}
          onDiscardSavedGame={handleDiscardSavedGame}
        />
      ) : gameState.screen === 'GAME_OVER' ? (
        <ResultScreen
          state={gameState}
          highScore={highScore}
          previousBestClearSeconds={prevBestClearSeconds}
          onPlayAgain={() => handleStartGame()}
          onReturnHome={handleReturnHome}
        />
      ) : (
        <PlayScreen
          state={gameState}
          onBuy={handleBuy}
          onSell={handleSell}
          onUpdateAvgCost={handleUpdateAvgCost}
          onFinishRealtime={handleFinishRealtime}
          onToggleMute={handleToggleMute}
          onReturnHome={handleReturnHome}
          onRestart={() => handleStartGame()}
          onOpenRoster={() => setRosterModalOpen(true)}
          onOpenReplaceModal={handleOpenReplaceModal}
          replacedStockHint={replacedStockHint}
          stopLossPct={stopLossPct}
          onChangeStopLossPct={handleChangeStopLossPct}
          marketDropThresholdPct={marketDropThresholdPct}
          onChangeMarketDropThresholdPct={handleChangeMarketDropThresholdPct}
          realNewsLoading={realNewsLoading}
          realNewsError={realNewsError}
          onFetchRealNews={handleFetchRealNews}
          livePricesLoading={livePricesLoading}
          livePricesError={livePricesError}
          nextPriceFetchInSec={nextPriceFetchInSec}
          onFetchLivePrices={handleManualFetchLivePrices}
          onChangePriceFeed={handleChangePriceFeed}
          lastSavedAt={lastSavedAt}
          storageError={storageError}
          onManualSave={handleManualSave}
        />
      )}

      {rosterModalOpen && (
        <RosterModal
          selectedIds={selectedRosterIds}
          customStocks={customStocks}
          stockOverrides={stockOverrides}
          hiddenCatalogIds={hiddenCatalogIds}
          currentStocks={gameState?.stocks}
          usdJpyRate={gameState?.usdJpyRate ?? null}
          onApply={handleApplyRoster}
          onAddCustom={handleAddCustomStock}
          onUpdateStock={handleUpdateStock}
          onResetOverride={handleResetOverride}
          onDeleteStock={handleDeleteStock}
          onRestoreHiddenCatalog={handleRestoreHiddenCatalog}
          onClose={() => setRosterModalOpen(false)}
        />
      )}

      {replaceModalState.open && gameState && (
        <ReplacementModal
          flaggedItems={flaggedStopLossEntries}
          initialTargetId={replaceModalState.targetStockId}
          activeStockDefinitions={gameState.stockDefinitions}
          allRegisteredStocks={allRegisteredStocks}
          stopLossPct={stopLossPct}
          usdJpyRate={gameState.usdJpyRate}
          onAddStock={handleAddReplacementStock}
          onClose={() => setReplaceModalState({ open: false })}
        />
      )}
    </>
  );
}
