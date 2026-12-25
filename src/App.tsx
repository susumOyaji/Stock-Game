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
  loadHiddenCatalogIds,
  loadMarketDropThresholdPct,
  loadPriceFeedPrefs,
  loadSelectedRosterIds,
  loadStockOverrides,
  loadStopLossPct,
  resolveRosterDefinitions,
  saveCustomStocks,
  saveHiddenCatalogIds,
  saveMarketDropThresholdPct,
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
  saveGameState,
  stepRealtimeTick,
  updateStockAvgCost,
  updateStockShares,
} from './game/engine';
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
  const [difficulty, setDifficulty] = useState<Difficulty>('standard');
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
  const [stopLossPct, setStopLossPct] = useState<number>(() => loadStopLossPct());
  const stopLossPctRef = useRef(stopLossPct);
  stopLossPctRef.current = stopLossPct;
  const handleChangeStopLossPct = useCallback((nextPct: number) => {
    setStopLossPct(nextPct);
    saveStopLossPct(nextPct);
  }, []);
  const [marketDropThresholdPct, setMarketDropThresholdPct] = useState<number>(() =>
    loadMarketDropThresholdPct()
  );
  const marketDropThresholdPctRef = useRef(marketDropThresholdPct);
  marketDropThresholdPctRef.current = marketDropThresholdPct;
  const handleChangeMarketDropThresholdPct = useCallback((nextPct: number) => {
    setMarketDropThresholdPct(nextPct);
    saveMarketDropThresholdPct(nextPct);
  }, []);
  const [savedGame, setSavedGame] = useState<SavedGameSnapshot | null>(() => loadSavedGameState());
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [muted, setMuted] = useState(false);
  const [realNewsLoading, setRealNewsLoading] = useState(false);
  const [realNewsError, setRealNewsError] = useState<string | null>(null);
  const [livePricesLoading, setLivePricesLoading] = useState(false);
  const [livePricesError, setLivePricesError] = useState<string | null>(null);
  const [nextPriceFetchInSec, setNextPriceFetchInSec] = useState<number>(
    () => loadPriceFeedPrefs().intervalSec
  );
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
    if (!gameState) return;
    if (gameState.screen === 'GAME_OVER' || gameState.goalAchieved) {
      clearSavedGameState();
      setSavedGame(null);
      if (gameState.screen === 'GAME_OVER') {
        setHighScore(loadHighScore());
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    if (gameState.screen === 'PLAYING') {
      saveGameState(gameState);
    }
  }, [gameState]);

  // Flush latest mid-game state if the tab is closed or hidden
  useEffect(() => {
    const flushSave = () => {
      const current = latestGameStateRef.current;
      if (current && current.screen === 'PLAYING' && !current.goalAchieved) {
        saveGameState(current);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushSave();
    };
    window.addEventListener('beforeunload', flushSave);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushSave);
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
    const snapshot = loadSavedGameState();
    if (!snapshot) {
      setSavedGame(null);
      return;
    }
    const restored = snapshot.state;
    playSound('skill', restored.muted);
    setRealNewsError(null);
    setLivePricesError(null);
    setDifficulty(restored.difficulty);
    setMuted(restored.muted);
    setPriceFeedMode(restored.priceFeedMode);
    setPriceFetchIntervalSec(restored.priceFetchIntervalSec);
    setNextPriceFetchInSec(restored.priceFetchIntervalSec);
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
    clearSavedGameState();
    setSavedGame(null);
  };

  const handleChangePriceFeed = (
    nextMode: PriceFeedMode,
    nextIntervalSec: PriceFetchIntervalSec
  ) => {
    setPriceFeedMode(nextMode);
    setPriceFetchIntervalSec(nextIntervalSec);
    savePriceFeedPrefs(nextMode, nextIntervalSec);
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
    saveSelectedRosterIds(dedupedIds);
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
      const next = [...prev, stock];
      saveCustomStocks(next);
      return next;
    });
  };

  const handleUpdateStock = (updated: StockDefinition) => {
    if (updated.isCustom) {
      setCustomStocks((prev) => {
        const next = prev.map((s) => (s.id === updated.id ? updated : s));
        saveCustomStocks(next);
        return next;
      });
    } else {
      setStockOverrides((prev) => {
        const next = { ...prev, [updated.id]: updated };
        saveStockOverrides(next);
        return next;
      });
    }

    // Sync active game definition immediately so edits reflect without losing progress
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
      return {
        ...prev,
        stockDefinitions: prev.stockDefinitions.map((d) => (d.id === updated.id ? updated : d)),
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
      saveStockOverrides(next);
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
      setCustomStocks((prev) => {
        const next = prev.filter((s) => s.id !== id);
        saveCustomStocks(next);
        return next;
      });
    } else {
      setHiddenCatalogIds((prev) => {
        if (prev.includes(id)) return prev;
        const next = [...prev, id];
        saveHiddenCatalogIds(next);
        return next;
      });
    }
    setSelectedRosterIds((prev) => {
      if (!prev.includes(id)) return prev;
      const next = prev.filter((x) => x !== id);
      if (next.length >= 1) {
        saveSelectedRosterIds(next);
        return next;
      }
      return prev;
    });
  };

  const handleRestoreHiddenCatalog = () => {
    setHiddenCatalogIds([]);
    saveHiddenCatalogIds([]);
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
      const deduped = Array.from(new Set([...prev, newStock.id]));
      saveSelectedRosterIds(deduped);
      return deduped;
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

  const handleUpdateShares = (stockId: string, newShares: number) => {
    setGameState((prev) => (prev ? updateStockShares(prev, stockId, newShares) : prev));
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
    setMuted((prev) => {
      const next = !prev;
      setGameState((gs) => (gs ? { ...gs, muted: next } : gs));
      return next;
    });
  };

  const handleReturnHome = () => {
    if (gameState && gameState.screen === 'PLAYING' && !gameState.goalAchieved) {
      const snap = saveGameState(gameState);
      setSavedGame(snap ?? loadSavedGameState());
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
          onSelectDifficulty={setDifficulty}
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
          bestClearSeconds={highScore?.bestClearSeconds ?? null}
          onBuy={handleBuy}
          onSell={handleSell}
          onUpdateAvgCost={handleUpdateAvgCost}
          onUpdateShares={handleUpdateShares}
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
        />
      )}

      {rosterModalOpen && (
        <RosterModal
          selectedIds={selectedRosterIds}
          customStocks={customStocks}
          stockOverrides={stockOverrides}
          hiddenCatalogIds={hiddenCatalogIds}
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
