import { type FormEvent, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Flag,
  Loader2,
  Newspaper,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  MARKET_DROP_THRESHOLD_OPTIONS,
  PRICE_INTERVAL_OPTIONS,
  STOP_LOSS_OPTIONS,
  formatElapsedPeriod,
  getLotSize,
} from '../game/data';
import { formatSummaryToJa } from '../game/marketTermsJa';
import {
  formatSignedPct,
  formatSignedYen,
  formatYen,
  getHeldSectorCount,
  getHeldStopLossSummary,
  getPortfolioSummary,
  getProjectedBreakEven,
  getStockBreakEven,
  getStopLossInfo,
} from '../game/engine';
import {
  GameState,
  PriceFeedMode,
  PriceFetchIntervalSec,
} from '../game/types';
import { FlaggedChartStock, MarketSentimentChart } from './MarketSentimentChart';
import { MiniSparkline, PriceChart } from './PriceChart';
import { SectorEmblem } from './SectorEmblem';

interface PlayScreenProps {
  state: GameState;
  bestClearSeconds?: number | null;
  onBuy: (stockId: string, shares: number) => void;
  onSell: (stockId: string, shares: number) => void;
  onUpdateAvgCost: (
    stockId: string,
    newAvgCost: number,
    options?: { avgCostUsd?: number }
  ) => void;
  onUpdateShares: (stockId: string, newShares: number) => void;
  onFinishRealtime: (reason?: 'all_stop_loss' | 'manual') => void;
  stopLossPct: number;
  onChangeStopLossPct: (pct: number) => void;
  marketDropThresholdPct: number;
  onChangeMarketDropThresholdPct: (pct: number) => void;
  onToggleMute: () => void;
  onReturnHome: () => void;
  onRestart: () => void;
  onOpenRoster: () => void;
  onOpenReplaceModal: (stockId?: string) => void;
  replacedStockHint?: { oldId: string; newId: string; nonce: number } | null;
  realNewsLoading: boolean;
  realNewsError: string | null;
  onFetchRealNews: () => void;
  livePricesLoading: boolean;
  livePricesError: string | null;
  nextPriceFetchInSec: number;
  onFetchLivePrices: () => void;
  onChangePriceFeed: (mode: PriceFeedMode, intervalSec: PriceFetchIntervalSec) => void;
  lastSavedAt?: string | null;
  storageError?: string | null;
  onManualSave?: () => void;
}

const QTY_OPTIONS = [1, 5, 10] as const;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '$—';
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function isUsdDenomStock(
  def: GameState['stockDefinitions'][number],
  stock: GameState['stocks'][string]
): boolean {
  return (
    stock.nativeCurrency === 'USD' ||
    def.marketLabel === '米国株' ||
    def.marketLabel === '米国ETF'
  );
}

function getEffectiveUsdJpyRate(
  stock: GameState['stocks'][string],
  stateRate: number | null
): number {
  if (isFiniteNumber(stateRate) && stateRate > 0) return stateRate;
  if (
    stock.nativeCurrency === 'USD' &&
    isFiniteNumber(stock.nativePrice) &&
    stock.nativePrice > 0 &&
    isFiniteNumber(stock.price) &&
    stock.price > 0
  ) {
    const implied = stock.price / stock.nativePrice;
    if (Number.isFinite(implied) && implied > 0) return implied;
  }
  return 150;
}

function getDisplayAvgCostUsd(
  stock: GameState['stocks'][string],
  fxRate: number
): number | null {
  if (!isFiniteNumber(stock.avgCost) || stock.avgCost <= 0) return null;
  if (isFiniteNumber(stock.avgCostUsd) && stock.avgCostUsd > 0) return stock.avgCostUsd;
  if (!isFiniteNumber(fxRate) || fxRate <= 0) return null;
  const converted = stock.avgCost / fxRate;
  return Number.isFinite(converted) && converted > 0 ? converted : null;
}

export function PlayScreen({
  state,
  onBuy,
  onSell,
  onUpdateAvgCost,
  onUpdateShares,
  onFinishRealtime,
  stopLossPct,
  onChangeStopLossPct,
  marketDropThresholdPct,
  onChangeMarketDropThresholdPct,
  onToggleMute,
  onReturnHome,
  onRestart,
  onOpenRoster,
  onOpenReplaceModal,
  replacedStockHint,
  realNewsLoading,
  realNewsError,
  onFetchRealNews,
  livePricesLoading,
  livePricesError,
  nextPriceFetchInSec,
  onFetchLivePrices,
  onChangePriceFeed,
  lastSavedAt,
  storageError,
  onManualSave,
}: PlayScreenProps) {
  const [selectedId, setSelectedId] = useState<string>(state.stockDefinitions[0]?.id ?? '');
  const [qtyMode, setQtyMode] = useState<1 | 5 | 10 | 'half' | 'max'>(1);
  const [nowClock, setNowClock] = useState(() => new Date());
  const [isEditingAvgCost, setIsEditingAvgCost] = useState(false);
  const [avgCostDraft, setAvgCostDraft] = useState('');
  const [avgCostCurrency, setAvgCostCurrency] = useState<'JPY' | 'USD'>('JPY');
  const [avgCostError, setAvgCostError] = useState<string | null>(null);
  const [isEditingShares, setIsEditingShares] = useState(false);
  const [sharesDraft, setSharesDraft] = useState('');
  const [sharesError, setSharesError] = useState<string | null>(null);
  const [jpOddLot, setJpOddLot] = useState(false);
  const [showSentimentChart, setShowSentimentChart] = useState(true);

  useEffect(() => {
    const timer = window.setInterval(() => setNowClock(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const clockLabel = nowClock.toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const isRealtime = state.mode === 'realtime';
  const portfolioSummary = useMemo(() => getPortfolioSummary(state), [state]);
  const totalAcquisitionCost = portfolioSummary.acquisitionCost;
  const totalMarketValue = portfolioSummary.marketValue;
  const totalReturn = portfolioSummary.unrealizedProfit;
  const totalReturnPct = portfolioSummary.returnPct;
  const currentMultiple = portfolioSummary.multiple;
  const heldStopLoss = useMemo(
    () => getHeldStopLossSummary(state, stopLossPct, marketDropThresholdPct),
    [state, stopLossPct, marketDropThresholdPct]
  );
  const flaggedRatio =
    heldStopLoss.heldCount > 0
      ? Math.min(1, heldStopLoss.flaggedCount / heldStopLoss.heldCount)
      : 0;
  const heldSectors = useMemo(() => getHeldSectorCount(state), [state]);
  const diversificationActive = heldSectors >= 3;

  const selectedDef =
    state.stockDefinitions.find((d) => d.id === selectedId) ?? state.stockDefinitions[0];
  const selectedStock = state.stocks[selectedDef.id];
  const baseLotSize = getLotSize(selectedDef);
  const isJpStock = baseLotSize === 100;
  const lotSize = isJpStock && jpOddLot ? 1 : baseLotSize;
  const isJpLot = lotSize === 100;
  const lotCost = selectedStock.price * lotSize;
  const heldLots = Math.floor(selectedStock.shares / lotSize);
  const halfSellLots = heldLots >= 1 ? Math.max(1, Math.floor(heldLots / 2)) : 0;
  const halfSellShares =
    halfSellLots > 0
      ? halfSellLots * lotSize
      : selectedStock.shares > 0
        ? Math.max(1, Math.floor(selectedStock.shares / 2))
        : 0;
  const buyShares = qtyMode === 'max' || qtyMode === 'half' ? 0 : qtyMode * lotSize;
  const sellShares =
    qtyMode === 'max'
      ? selectedStock.shares
      : qtyMode === 'half'
        ? halfSellShares
        : Math.min(qtyMode * lotSize, selectedStock.shares);
  const requiredBuyCost = buyShares * selectedStock.price;
  const canBuy = buyShares > 0;
  const canSell = sellShares > 0 && selectedStock.shares >= sellShares;
  const projectedSellProfit =
    canSell && selectedStock.shares > 0
      ? (selectedStock.price - selectedStock.avgCost) * sellShares
      : 0;
  const unrealized =
    selectedStock.shares > 0
      ? (selectedStock.price - selectedStock.avgCost) * selectedStock.shares
      : 0;
  const selectedBreakEven = getStockBreakEven(selectedStock);
  const selectedStockNews = state.stockNews[selectedDef.id] ?? [];
  const projectedBreakEven =
    canBuy && selectedStock.shares > 0 ? getProjectedBreakEven(selectedStock, buyShares) : null;
  const isSelectedUsd = isUsdDenomStock(selectedDef, selectedStock);
  const selectedFxRate = getEffectiveUsdJpyRate(selectedStock, state.usdJpyRate);
  const selectedAvgCostUsd = isSelectedUsd
    ? getDisplayAvgCostUsd(selectedStock, selectedFxRate)
    : null;
  const selectedStopLoss = getStopLossInfo(selectedStock, stopLossPct, {
    def: selectedDef,
    benchmarks: state.marketBenchmarks,
    marketDropThresholdPct,
  });
  const selectedStopLossUsd = (() => {
    if (!selectedStopLoss || !isSelectedUsd) return null;
    const raw =
      selectedAvgCostUsd !== null
        ? selectedAvgCostUsd * (1 - selectedStopLoss.thresholdPct / 100)
        : selectedFxRate > 0
          ? selectedStopLoss.triggerPrice / selectedFxRate
          : NaN;
    return Number.isFinite(raw) ? raw : null;
  })();
  const selectedHardStopLossUsd = (() => {
    if (!selectedStopLoss || !isSelectedUsd) return null;
    const raw =
      selectedAvgCostUsd !== null
        ? selectedAvgCostUsd * (1 - selectedStopLoss.hardThresholdPct / 100)
        : selectedFxRate > 0
          ? selectedStopLoss.hardTriggerPrice / selectedFxRate
          : NaN;
    return Number.isFinite(raw) ? raw : null;
  })();
  const stopLossOverview = useMemo(() => {
    if (stopLossPct <= 0) {
      return { flagged: 0, marketDrag: 0, flaggedStocks: [] as FlaggedChartStock[] };
    }
    let flagged = 0;
    let marketDrag = 0;
    const flaggedStocks: FlaggedChartStock[] = [];
    for (const def of state.stockDefinitions) {
      const st = state.stocks[def.id];
      if (!st) continue;
      const info = getStopLossInfo(st, stopLossPct, {
        def,
        benchmarks: state.marketBenchmarks,
        marketDropThresholdPct,
      });
      if (info?.isTriggered) {
        flagged++;
        flaggedStocks.push({
          id: def.id,
          ticker: def.ticker,
          name: def.name,
          currentPrice: st.price,
          avgCost: st.avgCost,
          triggerPrice: info.triggerPrice,
          diffPctFromCost: info.diffPctFromCost,
          isHeld: info.isHeld,
        });
      } else if (info?.isMarketDrag) {
        marketDrag++;
      }
    }
    return { flagged, marketDrag, flaggedStocks };
  }, [
    state.stockDefinitions,
    state.stocks,
    state.marketBenchmarks,
    stopLossPct,
    marketDropThresholdPct,
  ]);
  const stopLossFlaggedCount = stopLossOverview.flagged;
  const marketDragCount = stopLossOverview.marketDrag;
  const flaggedChartStocks = stopLossOverview.flaggedStocks;
  const selectedChartStock = useMemo<FlaggedChartStock | null>(() => {
    if (!selectedDef || !selectedStock) return null;
    const avgCost = selectedStock.avgCost > 0 ? selectedStock.avgCost : 0;
    return {
      id: selectedDef.id,
      ticker: selectedDef.ticker,
      name: selectedDef.name,
      currentPrice: selectedStock.price,
      avgCost,
      triggerPrice: selectedStopLoss
        ? selectedStopLoss.marketDragActive
          ? selectedStopLoss.hardTriggerPrice
          : selectedStopLoss.triggerPrice
        : 0,
      diffPctFromCost: avgCost > 0 ? (selectedStock.price - avgCost) / avgCost : 0,
      isHeld: selectedStock.shares > 0,
      isFlagged: Boolean(selectedStopLoss?.isTriggered),
      accentColor: selectedDef.accentHex,
    };
  }, [selectedDef, selectedStock, selectedStopLoss]);

  useEffect(() => {
    setIsEditingAvgCost(false);
    setAvgCostError(null);
    setIsEditingShares(false);
    setSharesError(null);
  }, [selectedDef.id]);

  useEffect(() => {
    if (!replacedStockHint) return;
    setSelectedId((prev) =>
      prev === replacedStockHint.oldId ? replacedStockHint.newId : prev
    );
  }, [replacedStockHint]);

  const parseAvgCostDraft = (raw: string): number => {
    const cleaned = raw
      .replace(/[０-９．]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[,円$＄\s]/g, '');
    return cleaned ? Number(cleaned) : NaN;
  };

  const handleOpenAvgCostEdit = () => {
    if (isSelectedUsd) {
      setAvgCostCurrency('USD');
      const usdVal =
        getDisplayAvgCostUsd(selectedStock, selectedFxRate) ??
        (selectedStock.nativeCurrency === 'USD' && selectedStock.nativePrice
          ? selectedStock.nativePrice
          : selectedStock.price / selectedFxRate);
      setAvgCostDraft(String(Math.round(usdVal * 100) / 100));
    } else {
      setAvgCostCurrency('JPY');
      const jpyVal = selectedStock.avgCost > 0 ? selectedStock.avgCost : selectedStock.price;
      setAvgCostDraft(String(Math.round(jpyVal * 100) / 100));
    }
    setAvgCostError(null);
    setIsEditingAvgCost(true);
  };

  const handleSwitchAvgCostCurrency = (nextCurrency: 'JPY' | 'USD') => {
    if (nextCurrency === avgCostCurrency) return;
    const parsed = parseAvgCostDraft(avgCostDraft);
    if (Number.isFinite(parsed) && parsed > 0) {
      const converted =
        nextCurrency === 'USD'
          ? Math.round((parsed / selectedFxRate) * 100) / 100
          : Math.round(parsed * selectedFxRate);
      setAvgCostDraft(String(converted));
    }
    setAvgCostCurrency(nextCurrency);
    setAvgCostError(null);
  };

  const handleCancelAvgCostEdit = () => {
    setIsEditingAvgCost(false);
    setAvgCostError(null);
  };

  const handleSubmitAvgCostEdit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseAvgCostDraft(avgCostDraft);
    if (isSelectedUsd && avgCostCurrency === 'USD') {
      const jpyValue = parsed * selectedFxRate;
      if (
        !Number.isFinite(parsed) ||
        parsed < 0.01 ||
        parsed > 1_000_000 ||
        !Number.isFinite(jpyValue) ||
        jpyValue < 1 ||
        jpyValue > 100_000_000
      ) {
        setAvgCostError('$0.01〜$1,000,000の数値を入力してください');
        return;
      }
      onUpdateAvgCost(selectedDef.id, jpyValue, { avgCostUsd: parsed });
    } else {
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100_000_000) {
        setAvgCostError('1円〜100,000,000円の数値を入力してください');
        return;
      }
      onUpdateAvgCost(selectedDef.id, parsed);
    }
    setIsEditingAvgCost(false);
    setAvgCostError(null);
  };

  const parsedAvgCostPreview = isEditingAvgCost ? parseAvgCostDraft(avgCostDraft) : NaN;

  const parseSharesDraft = (raw: string): number => {
    const cleaned = raw
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[,株\s]/g, '');
    return cleaned ? Number(cleaned) : NaN;
  };

  const handleOpenSharesEdit = () => {
    setSharesDraft(String(selectedStock.shares));
    setSharesError(null);
    setIsEditingShares(true);
  };

  const handleCancelSharesEdit = () => {
    setIsEditingShares(false);
    setSharesError(null);
  };

  const handleSubmitSharesEdit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseSharesDraft(sharesDraft);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 100_000_000) {
      setSharesError('0〜100,000,000の整数を入力してください');
      return;
    }
    onUpdateShares(selectedDef.id, parsed);
    setIsEditingShares(false);
    setSharesError(null);
  };

  const parsedSharesPreview = isEditingShares ? parseSharesDraft(sharesDraft) : NaN;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const num = Number(e.key);
      if (num >= 1 && num <= state.stockDefinitions.length && e.key.length === 1) {
        setSelectedId(state.stockDefinitions[num - 1].id);
        return;
      }
      if ((e.key === 'b' || e.key === 'B') && canBuy) {
        e.preventDefault();
        onBuy(selectedDef.id, buyShares);
        return;
      }
      if ((e.key === 's' || e.key === 'S') && canSell) {
        e.preventDefault();
        onSell(selectedDef.id, sellShares);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.stockDefinitions, selectedDef.id, canBuy, canSell, buyShares, sellShares, onBuy, onSell]);

  return (
    <div className="min-h-screen bg-[#F5F2EB] text-[#1C1F22] flex flex-col">
      {/* Compact Game Top Bar */}
      <header className="w-full border-b border-[#E2DCD0] bg-white sticky top-0 z-20">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onReturnHome}
            className="text-base sm:text-lg font-bold tracking-tight text-[#1C1F22] hover:text-[#185B43] transition-colors whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            カブクエスト
          </button>

          <nav className="flex items-center gap-4 text-xs sm:text-sm text-[#5A6068]">
            <button
              type="button"
              onClick={onToggleMute}
              className="flex items-center gap-1.5 hover:text-[#1C1F22] transition-colors whitespace-nowrap shrink-0"
              aria-label={state.muted ? '効果音をオンにする' : '効果音をミュートする'}
            >
              {state.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              <span className="hidden sm:inline">{state.muted ? '消音中' : '音オン'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenRoster}
              className="hover:text-[#1C1F22] transition-colors whitespace-nowrap shrink-0"
            >
              投資先編集
            </button>
            <button
              type="button"
              onClick={onRestart}
              className="flex items-center gap-1.5 hover:text-[#1C1F22] transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">最初から</span>
            </button>
            {onManualSave && (
              <button
                type="button"
                onClick={onManualSave}
                title={
                  storageError
                    ? `保存エラー: ${storageError}`
                    : lastSavedAt
                      ? `最終自動保存 ${new Date(lastSavedAt).toLocaleTimeString('ja-JP', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}（クリックで今すぐ保存）`
                      : 'クリックして途中経過をローカルストレージに保存'
                }
                className={`flex items-center gap-1 text-xs transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  storageError
                    ? 'font-bold text-[#B84432] hover:text-[#963626]'
                    : 'text-[#5A6068] hover:text-[#185B43]'
                }`}
              >
                <Save className="w-3.5 h-3.5" />
                <span className="hidden md:inline font-mono">
                  {storageError
                    ? '保存失敗'
                    : lastSavedAt
                      ? `保存 ${new Date(lastSavedAt).toLocaleTimeString('ja-JP', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}`
                      : '保存'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onReturnHome}
              title="途中経過をローカルストレージに自動保存してホームへ戻ります"
              className="hover:text-[#1C1F22] transition-colors whitespace-nowrap shrink-0 hidden sm:inline"
            >
              ホーム
            </button>
          </nav>

          <button
            type="button"
            onClick={() => onFinishRealtime('manual')}
            className="px-4 py-2 text-xs sm:text-sm font-bold text-[#1C1F22] border border-[#D4CEC0] hover:border-[#1C1F22] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            終了・結果を見る
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        {storageError && (
          <div
            role="alert"
            className="px-4 py-2.5 rounded-xl bg-[#B84432]/[0.07] border border-[#B84432]/40 text-xs text-[#B84432] flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              <span className="font-bold mr-1">ローカルストレージ保存エラー:</span>
              {storageError}
            </span>
            {onManualSave && (
              <button
                type="button"
                onClick={onManualSave}
                className="px-2.5 py-1 rounded-md border border-[#B84432]/45 bg-white font-bold hover:border-[#B84432] transition-colors whitespace-nowrap shrink-0"
              >
                再試行
              </button>
            )}
          </div>
        )}
        {/* Unified Status, Clocks & Portfolio HUD Card */}
        <section
          aria-label="運用状況・資産・ゲームセット条件・現在価格設定"
          className={`bg-white border rounded-xl p-4 sm:p-5 space-y-3 ${
            heldStopLoss.allFlagged
              ? 'border-[#B84432]/60'
              : heldStopLoss.flaggedCount > 0
                ? 'border-[#A47A29]/45'
                : 'border-[#185B43]/35'
          }`}
        >
          {/* Row 1: Portfolio Valuation (left) + Clocks & Stop-Loss Line (right) */}
          <div className="flex flex-wrap items-start lg:items-center justify-between gap-4">
            <div className="space-y-0.5 min-w-0 tabular-nums">
              <div className="flex items-center gap-2 text-xs text-[#5A6068]">
                <span className="font-medium">評価額</span>
                {stopLossPct > 0 && heldStopLoss.flaggedCount > 0 && (
                  <span
                    className={`inline-flex items-center gap-1 font-bold ${
                      heldStopLoss.allFlagged ? 'text-[#B84432]' : 'text-[#8F681D]'
                    }`}
                  >
                    <Flag className="w-3 h-3" />
                    損切り {heldStopLoss.flaggedCount}/{heldStopLoss.heldCount}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <span className="text-2xl sm:text-3xl font-bold font-mono text-[#1C1F22] leading-tight">
                  {formatYen(totalMarketValue)}
                </span>
                {currentMultiple !== null ? (
                  <span
                    className={`text-xs font-mono font-bold ${
                      totalReturn >= 0 ? 'text-[#185B43]' : 'text-[#B84432]'
                    }`}
                  >
                    {totalReturn >= 0 ? '▲ ' : '▼ '}
                    {currentMultiple.toFixed(2)}倍（{formatSignedYen(totalReturn)} /{' '}
                    {formatSignedPct(totalReturnPct)}）
                  </span>
                ) : (
                  <span className="text-xs text-[#5A6068]">保有銘柄なし</span>
                )}
              </div>
              <p className="text-xs text-[#5A6068]">
                取得総額{' '}
                <span className="font-mono font-bold text-[#1C1F22]">
                  {formatYen(totalAcquisitionCost)}
                </span>
                <span className="mx-1.5 text-[#D4CEC0]">·</span>
                確定損益{' '}
                <span
                  className={`font-mono font-semibold ${
                    state.totalRealizedProfit > 0
                      ? 'text-[#185B43]'
                      : state.totalRealizedProfit < 0
                        ? 'text-[#B84432]'
                        : 'text-[#1C1F22]'
                  }`}
                >
                  {formatSignedYen(state.totalRealizedProfit)}
                </span>
              </p>
            </div>

            <div className="flex items-center gap-4 sm:gap-5 shrink-0 tabular-nums">
              <div className="text-right w-[124px] sm:w-[152px] shrink-0 whitespace-nowrap">
                <p className="text-[11px] text-[#5A6068] flex items-center justify-end gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  現在時刻
                </p>
                <p
                  aria-label={`現在時刻 ${clockLabel}`}
                  className="text-2xl sm:text-3xl font-bold font-mono text-[#1C1F22] leading-tight inline-flex items-baseline justify-end"
                >
                  {Array.from(clockLabel).map((ch, idx) => (
                    <span
                      key={idx}
                      className={`inline-block text-center ${
                        ch === ':' ? 'w-[0.3em]' : 'w-[0.62em]'
                      }`}
                    >
                      {ch}
                    </span>
                  ))}
                </p>
              </div>
              <div className="text-right pl-4 border-l border-[#E2DCD0] w-[96px] shrink-0 whitespace-nowrap">
                <p className="text-[11px] text-[#5A6068]">運用時間</p>
                <p
                  aria-label={`運用時間 ${formatElapsedPeriod(state.tickCount)}`}
                  className="text-xl font-bold font-mono text-[#1C1F22] leading-tight inline-flex items-baseline justify-end"
                >
                  {Array.from(formatElapsedPeriod(state.tickCount)).map((ch, idx) => (
                    <span
                      key={idx}
                      className={`inline-block text-center ${
                        ch === ':' ? 'w-[0.3em]' : 'w-[0.62em]'
                      }`}
                    >
                      {ch}
                    </span>
                  ))}
                </p>
              </div>
              <div className="text-right pl-4 border-l border-[#E2DCD0] w-[84px] shrink-0 whitespace-nowrap">
                <p className="text-[11px] text-[#5A6068]">損切りライン</p>
                <p
                  className={`text-xl font-bold font-mono leading-tight ${
                    stopLossPct > 0 ? 'text-[#B84432]' : 'text-[#5A6068]'
                  }`}
                >
                  {stopLossPct <= 0 ? 'OFF' : `-${stopLossPct}%`}
                </p>
              </div>
            </div>
          </div>

          {/* Row 2: Stop-Loss Progress Bar */}
          <div className="space-y-1">
            <div className="w-full h-2 bg-[#ECE7DC] rounded-full overflow-hidden">
              <div
                className={`h-full transition-transform duration-300 origin-left ${
                  heldStopLoss.heldCount === 0 || stopLossPct <= 0
                    ? 'bg-[#D4CEC0]'
                    : heldStopLoss.flaggedCount === 0
                      ? 'bg-[#185B43]'
                      : heldStopLoss.allFlagged
                        ? 'bg-[#B84432]'
                        : 'bg-[#A47A29]'
                }`}
                style={{
                  transform: `scaleX(${
                    heldStopLoss.heldCount === 0 || stopLossPct <= 0
                      ? 0
                      : heldStopLoss.flaggedCount === 0
                        ? 1
                        : Math.max(0.04, flaggedRatio)
                  })`,
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-[#5A6068] tabular-nums">
              <span className="font-medium">
                {stopLossPct <= 0
                  ? '損切り判定OFF（全対象銘柄に損切りフラグ点灯でゲームセット）'
                  : heldStopLoss.heldCount === 0
                    ? '保有または取得単価設定済みの全銘柄に損切りフラグ点灯でゲームセット'
                    : `損切りフラグ ${heldStopLoss.flaggedCount} / ${heldStopLoss.heldCount} 銘柄（全点灯でゲームセット）`}
                {stopLossPct > 0 &&
                  heldStopLoss.heldCount > 0 &&
                  heldStopLoss.totalStockCount > heldStopLoss.heldCount && (
                    <span className="ml-1.5 text-[#5A6068]">
                      · 対象 {heldStopLoss.heldCount}/{heldStopLoss.totalStockCount}銘柄
                    </span>
                  )}
                {stopLossPct > 0 && heldStopLoss.marketDragCount > 0 && (
                  <span className="ml-2 font-bold text-[#8F681D]">
                    · 地合い悪化 {heldStopLoss.marketDragCount}銘柄
                  </span>
                )}
              </span>
              <span
                className={`font-mono font-semibold ${
                  heldStopLoss.allFlagged ? 'text-[#B84432]' : ''
                }`}
              >
                {stopLossPct <= 0
                  ? '設定ONで自動判定'
                  : heldStopLoss.heldCount === 0
                    ? '1銘柄以上保有・単価設定で開始'
                    : heldStopLoss.allFlagged
                      ? '条件到達'
                      : `残り ${heldStopLoss.heldCount - heldStopLoss.flaggedCount} 銘柄セーフ`}
              </span>
            </div>
          </div>

          {heldStopLoss.allFlagged && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#B84432]/[0.08] border border-[#B84432]/35 text-xs"
            >
              <span className="font-bold text-[#B84432]">
                判定対象の全銘柄（{heldStopLoss.heldCount}銘柄
                {heldStopLoss.totalStockCount > heldStopLoss.heldCount
                  ? ` / 全${heldStopLoss.totalStockCount}銘柄中・未設定の銘柄あり`
                  : ''}
                ）に損切りフラグが点灯しました。他銘柄の取得単価を設定するか、入替候補を探す・ゲームセットに進めます。
              </span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenReplaceModal()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#B84432]/40 hover:border-[#B84432] text-[#B84432] font-bold transition-colors whitespace-nowrap"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  入替候補を抽出
                </button>
                <button
                  type="button"
                  onClick={() => onFinishRealtime('all_stop_loss')}
                  className="px-3.5 py-1.5 rounded-lg bg-[#B84432] hover:bg-[#9C3627] text-white font-bold transition-colors whitespace-nowrap"
                >
                  ゲームセット・結果を見る
                </button>
              </div>
            </div>
          )}

          {/* Row 3: Secondary Stats, Realtime Price Controls & Action Feedback */}
          <div className="pt-2.5 border-t border-[#EEEAE0] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-[#5A6068] tabular-nums">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  売買 <span className="font-mono font-bold text-[#1C1F22]">{state.tradeCount}</span> 回
                </span>
                <span className="text-[#D4CEC0]">·</span>
                <span>
                  分散防御{' '}
                  <span
                    className={`font-bold ${
                      diversificationActive ? 'text-[#185B43]' : 'text-[#1C1F22]'
                    }`}
                  >
                    {diversificationActive ? '発動中（-22%軽減）' : `${heldSectors}/3 業種`}
                  </span>
                </span>
              </div>

              {isRealtime && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label
                    htmlFor="price-feed-select"
                    className="text-[#5A6068] font-medium whitespace-nowrap"
                  >
                    現在価格：
                  </label>
                  <select
                    id="price-feed-select"
                    value={`${state.priceFeedMode}_${state.priceFetchIntervalSec}`}
                    onChange={(e) => {
                      const opt = PRICE_INTERVAL_OPTIONS.find((o) => o.value === e.target.value);
                      if (opt) onChangePriceFeed(opt.mode, opt.intervalSec);
                    }}
                    className="px-2.5 py-1.5 text-xs font-bold bg-[#FAF8F3] border border-[#D4CEC0] rounded-lg text-[#1C1F22] focus:outline-none focus:border-[#185B43]"
                  >
                    {PRICE_INTERVAL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {state.priceFeedMode === 'yahoo' && (
                    <button
                      type="button"
                      disabled={livePricesLoading}
                      onClick={onFetchLivePrices}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold border border-[#254E70]/35 text-[#254E70] hover:border-[#254E70] hover:bg-[#254E70]/[0.06] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {livePricesLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      {livePricesLoading ? '取得中...' : '今すぐ更新'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {isRealtime && (
              state.priceFeedMode === 'yahoo' ? (
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#5A6068] tabular-nums">
                  <span className="font-bold text-[#254E70]">
                    Yahoo!ファイナンス Japan 実値取得
                  </span>
                  {state.lastPricesFetchedAt && (
                    <span>
                      最終取得{' '}
                      <span className="font-mono font-semibold text-[#1C1F22]">
                        {new Date(state.lastPricesFetchedAt).toLocaleTimeString('ja-JP', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </span>
                  )}
                  {state.priceFetchIntervalSec > 0 && (
                    <span>
                      · 次回自動取得あと{' '}
                      <span className="font-mono font-semibold text-[#1C1F22]">
                        {nextPriceFetchInSec}秒
                      </span>
                    </span>
                  )}
                  {state.usdJpyRate !== null && (
                    <span>
                      · 1ドル ={' '}
                      <span className="font-mono font-semibold text-[#1C1F22]">
                        {state.usdJpyRate.toFixed(2)}円
                      </span>
                    </span>
                  )}
                  {isFiniteNumber(state.marketBenchmarks?.nikkei?.changePct) && (
                    <span>
                      · 日経平均{' '}
                      <span
                        className={`font-mono font-semibold ${
                          marketDropThresholdPct > 0 &&
                          state.marketBenchmarks!.nikkei!.changePct * 100 <= -marketDropThresholdPct
                            ? 'text-[#8F681D] font-bold'
                            : state.marketBenchmarks!.nikkei!.changePct >= 0
                              ? 'text-[#185B43]'
                              : 'text-[#B84432]'
                        }`}
                      >
                        {(state.marketBenchmarks!.nikkei!.changePct * 100).toFixed(2).replace(/^(?!-)/, '+')}%
                      </span>
                    </span>
                  )}
                  {isFiniteNumber(state.marketBenchmarks?.sp500?.changePct) && (
                    <span>
                      · S&amp;P500{' '}
                      <span
                        className={`font-mono font-semibold ${
                          marketDropThresholdPct > 0 &&
                          state.marketBenchmarks!.sp500!.changePct * 100 <= -marketDropThresholdPct
                            ? 'text-[#8F681D] font-bold'
                            : state.marketBenchmarks!.sp500!.changePct >= 0
                              ? 'text-[#185B43]'
                              : 'text-[#B84432]'
                        }`}
                      >
                        {(state.marketBenchmarks!.sp500!.changePct * 100).toFixed(2).replace(/^(?!-)/, '+')}%
                      </span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowSentimentChart((prev) => !prev)}
                    aria-expanded={showSentimentChart}
                    className="inline-flex items-center gap-1 ml-1 px-2 py-0.5 rounded-md border border-[#D4CEC0] bg-white hover:bg-[#FAF8F4] text-[11px] font-bold text-[#1C1F22] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Activity className="w-3 h-3 text-[#185B43]" />
                    地合いグラフ
                    {showSentimentChart ? (
                      <ChevronUp className="w-3 h-3 text-[#5A6068]" />
                    ) : (
                      <ChevronDown className="w-3 h-3 text-[#5A6068]" />
                    )}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-medium text-[#5A6068]">
                    擬似相場進行中（1秒＝1秒）
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowSentimentChart((prev) => !prev)}
                    aria-expanded={showSentimentChart}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#D4CEC0] bg-white hover:bg-[#FAF8F4] text-[11px] font-bold text-[#1C1F22] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Activity className="w-3 h-3 text-[#185B43]" />
                    地合いグラフ
                    {showSentimentChart ? (
                      <ChevronUp className="w-3 h-3 text-[#5A6068]" />
                    ) : (
                      <ChevronDown className="w-3 h-3 text-[#5A6068]" />
                    )}
                  </button>
                </div>
              )
            )}

            {isRealtime && showSentimentChart && (
              <MarketSentimentChart
                benchmarks={state.marketBenchmarks}
                flaggedStocks={flaggedChartStocks}
                selectedStock={selectedChartStock}
                marketDropThresholdPct={marketDropThresholdPct}
                onChangeMarketDropThresholdPct={onChangeMarketDropThresholdPct}
                priceFeedMode={state.priceFeedMode}
              />
            )}

            {isRealtime && livePricesError && (
              <p role="alert" className="text-xs text-[#B84432] font-medium">
                {livePricesError}
              </p>
            )}

            {state.toastMessage && (
              <div
                role="status"
                aria-live="polite"
                className="animate-settle pt-2 border-t border-[#EEEAE0] text-xs font-medium text-[#185B43]"
              >
                {state.toastMessage}
              </div>
            )}
          </div>
        </section>

        {/* Main Workspace Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: 6 Stock Cards Grid */}
          <section className="lg:col-span-7 space-y-3" aria-label="銘柄一覧">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-[#1C1F22]">銘柄カード（クリックで売買・詳細）</h2>
                {stopLossFlaggedCount > 0 && (
                  <>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#B84432]/10 border border-[#B84432]/30 text-[11px] font-bold text-[#B84432] tabular-nums whitespace-nowrap">
                      <Flag className="w-3 h-3" />
                      損切り対象 {stopLossFlaggedCount}件
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenReplaceModal()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#185B43]/40 bg-[#185B43]/[0.07] hover:bg-[#185B43]/[0.13] text-[11px] font-bold text-[#185B43] transition-colors whitespace-nowrap shrink-0"
                    >
                      <ArrowLeftRight className="w-3 h-3" />
                      入替候補を抽出
                    </button>
                  </>
                )}
                {marketDragCount > 0 && (
                  <span
                    title={`地合い下落（-${marketDropThresholdPct}%以下）のため、最終ライン（設定×1.5）までは地合い悪化表示になります`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#A47A29]/12 border border-[#A47A29]/35 text-[11px] font-bold text-[#8F681D] tabular-nums whitespace-nowrap"
                  >
                    <Flag className="w-3 h-3" />
                    地合い悪化 {marketDragCount}件
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs text-[#5A6068] whitespace-nowrap">
                  <span>損切りライン</span>
                  <select
                    value={stopLossPct}
                    onChange={(e) => onChangeStopLossPct(Number(e.target.value))}
                    aria-label="損切りラインの設定"
                    className="px-2 py-1 text-[11px] font-bold font-mono bg-white border border-[#D4CEC0] rounded-md text-[#1C1F22] focus:outline-none focus:border-[#B84432]"
                  >
                    {STOP_LOSS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt === 0 ? 'OFF' : `-${opt}%`}
                      </option>
                    ))}
                  </select>
                </label>
                <label
                  title="日経平均（日本株）またはS&P500（米国株）がこの下げ幅以下なら、損切りライン到達時は「地合い悪化」表示に緩和し、1.5倍ラインで本損切りにします"
                  className="inline-flex items-center gap-1.5 text-xs text-[#5A6068] whitespace-nowrap"
                >
                  <span>地合い下げ幅</span>
                  <select
                    value={marketDropThresholdPct}
                    onChange={(e) => onChangeMarketDropThresholdPct(Number(e.target.value))}
                    aria-label="地合い悪化と判定する指数下げ幅の設定"
                    className="px-2 py-1 text-[11px] font-bold font-mono bg-white border border-[#D4CEC0] rounded-md text-[#1C1F22] focus:outline-none focus:border-[#A47A29]"
                  >
                    {MARKET_DROP_THRESHOLD_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt === 0 ? 'OFF' : `-${opt}%`}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={realNewsLoading}
                  onClick={onFetchRealNews}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#254E70] hover:underline disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {realNewsLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  {realNewsLoading ? 'ニュース更新中...' : 'ニュース更新'}
                </button>
                <span className="text-xs text-[#5A6068]">保有中 {heldSectors} 業種</span>
              </div>
            </div>

            {realNewsError && (
              <p role="alert" className="text-xs text-[#B84432] font-medium">
                {realNewsError}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {state.stockDefinitions.map((def) => {
                const s = state.stocks[def.id];
                const isSelected = def.id === selectedDef.id;
                const isUp = s.lastChangePct >= 0;
                const matchedNews = state.stockNews[def.id] ?? [];
                const cardNews = matchedNews.slice(0, 2);
                const cardStopLoss = getStopLossInfo(s, stopLossPct, {
                  def,
                  benchmarks: state.marketBenchmarks,
                  marketDropThresholdPct,
                });
                const isStopLossFlagged = Boolean(cardStopLoss?.isTriggered);
                const isMarketDrag = Boolean(cardStopLoss?.isMarketDrag);

                return (
                  <article
                    key={def.id}
                    className={`bg-white rounded-xl border transition-colors flex flex-col overflow-hidden ${
                      isStopLossFlagged
                        ? isSelected
                          ? 'border-[#B84432] ring-1 ring-[#B84432]/35'
                          : 'border-[#B84432]/65 ring-1 ring-[#B84432]/15 hover:border-[#B84432]'
                        : isMarketDrag
                          ? isSelected
                            ? 'border-[#A47A29] ring-1 ring-[#A47A29]/35'
                            : 'border-[#A47A29]/65 ring-1 ring-[#A47A29]/15 hover:border-[#A47A29]'
                          : isSelected
                            ? 'border-[#185B43] ring-1 ring-[#185B43]/25'
                            : 'border-[#E2DCD0] hover:border-[#BDB4A4]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(def.id)}
                      className="w-full text-left p-4 flex-1 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#185B43]"
                    >
                      <div className="flex items-start justify-between gap-2 mb-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <SectorEmblem sector={def.sector} color={def.accentHex} size={34} />
                          <div className="min-w-0">
                            <p className="text-[11px] text-[#5A6068] truncate">
                              {def.marketLabel} · {def.ticker}
                              {getLotSize(def) === 100 ? ' · 100株単位' : ''}
                            </p>
                            <p className="text-sm font-bold text-[#1C1F22] truncate">{def.name}</p>
                          </div>
                        </div>
                        {isStopLossFlagged && cardStopLoss && (
                          <span
                            title={
                              cardStopLoss.marketDragActive
                                ? `取得単価比 ${(cardStopLoss.diffPctFromCost * 100).toFixed(1)}%（地合い悪化時の最終ライン -${cardStopLoss.hardThresholdPct}%以下）`
                                : `取得単価比 ${(cardStopLoss.diffPctFromCost * 100).toFixed(1)}%（損切りライン -${cardStopLoss.thresholdPct}%以下）`
                            }
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#B84432]/10 border border-[#B84432]/35 text-[10px] font-bold text-[#B84432] whitespace-nowrap shrink-0"
                          >
                            <Flag className="w-2.5 h-2.5" />
                            {cardStopLoss.isHeld ? '損切り' : '損切り目安'}
                          </span>
                        )}
                        {!isStopLossFlagged && isMarketDrag && cardStopLoss && (
                          <span
                            title={`${cardStopLoss.benchmarkLabel ?? '指数'} ${
                              isFiniteNumber(cardStopLoss.benchmarkChangePct)
                                ? `${(cardStopLoss.benchmarkChangePct * 100).toFixed(2)}%`
                                : ''
                            } のため地合い悪化扱い（最終損切りライン -${cardStopLoss.hardThresholdPct}%）`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#A47A29]/12 border border-[#A47A29]/40 text-[10px] font-bold text-[#8F681D] whitespace-nowrap shrink-0"
                          >
                            <Flag className="w-2.5 h-2.5" />
                            地合い悪化
                          </span>
                        )}
                      </div>

                      <div className="flex items-end justify-between gap-3 mb-2">
                        <div>
                          <p className="text-lg font-bold font-mono tabular-nums text-[#1C1F22]">
                            {formatYen(s.price)}
                          </p>
                          <p
                            className={`text-[11px] font-mono tabular-nums flex flex-wrap items-center gap-x-1 ${
                              s.lastChangePct === 0
                                ? 'text-[#5A6068]'
                                : isUp
                                  ? 'text-[#185B43]'
                                  : 'text-[#B84432]'
                            }`}
                          >
                            {s.lastChangePct !== 0 &&
                              (isUp ? (
                                <ArrowUpRight className="w-3 h-3" />
                              ) : (
                                <ArrowDownRight className="w-3 h-3" />
                              ))}
                            <span>
                              {state.priceFeedMode === 'yahoo' && s.marketChangePct !== undefined
                                ? '前日比 '
                                : '直近 '}
                              {formatSignedPct(s.lastChangePct)}
                            </span>
                            {state.priceFeedMode === 'yahoo' &&
                              s.nativeCurrency === 'USD' &&
                              s.nativePrice !== undefined && (
                                <span className="text-[#5A6068]">(${s.nativePrice.toFixed(2)})</span>
                              )}
                          </p>
                        </div>
                        <div className="w-24 shrink-0">
                          <MiniSparkline
                            history={s.history}
                            isPositive={s.avgCost > 0 ? s.price >= s.avgCost : s.price >= def.basePrice}
                            breakEvenPrice={s.avgCost > 0 ? s.avgCost : undefined}
                            height={32}
                          />
                        </div>
                      </div>

                      {s.avgCost > 0 && (() => {
                        const be = getStockBreakEven(s);
                        if (!be) return null;
                        const cardIsUsd = isUsdDenomStock(def, s);
                        const cardAvgCostUsd = cardIsUsd
                          ? getDisplayAvgCostUsd(s, getEffectiveUsdJpyRate(s, state.usdJpyRate))
                          : null;
                        return (
                          <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums pb-1.5 mb-1.5 border-b border-dashed border-[#E2DCD0]">
                            <span className="text-[#8F681D] font-medium truncate">
                              {s.shares > 0 ? '損益分岐 ' : '設定単価 '}
                              {formatYen(be.simpleBreakEven)}
                              {cardAvgCostUsd !== null && (
                                <span className="text-[#6E6A61] font-mono ml-1">
                                  ({formatUsd(cardAvgCostUsd)})
                                </span>
                              )}
                            </span>
                            <span
                              className={`font-mono font-semibold shrink-0 ${
                                be.isAboveSimple ? 'text-[#185B43]' : 'text-[#B84432]'
                              }`}
                            >
                              {be.isAboveSimple
                                ? `クリア +${((be.diffFromSimple / be.simpleBreakEven) * 100).toFixed(1)}%`
                                : `あと +${(be.pctNeededToSimple * 100).toFixed(1)}%`}
                            </span>
                          </div>
                        );
                      })()}

                      <div className="pt-2 border-t border-[#EEEAE0] flex items-center justify-between text-[11px] text-[#5A6068] tabular-nums">
                        <span>
                          保有 {s.shares > 0 ? `${s.shares.toLocaleString('ja-JP')}株` : 'なし'}
                        </span>
                        <span>{def.sectorLabel}</span>
                      </div>
                    </button>

                    {isStopLossFlagged && (
                      <button
                        type="button"
                        onClick={() => onOpenReplaceModal(def.id)}
                        className="w-full border-t border-[#B84432]/25 bg-[#B84432]/[0.05] hover:bg-[#B84432]/[0.1] px-3.5 py-2 flex items-center justify-center gap-1.5 text-[11px] font-bold text-[#B84432] transition-colors"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        この損切り株の代わりを抽出
                      </button>
                    )}

                    {cardNews.length > 0 && (
                      <div className="border-t border-[#E6E0D3] bg-[#FAF8F3] px-3.5 py-2.5 space-y-2">
                        <div className="flex items-center justify-between text-[10px] text-[#5A6068]">
                          <span className="inline-flex items-center gap-1 font-bold text-[#254E70]">
                            <Newspaper className="w-3 h-3" />
                            マッチしたニュース（{matchedNews.length}件）
                          </span>
                          {matchedNews.length > 2 && (
                            <button
                              type="button"
                              onClick={() => setSelectedId(def.id)}
                              className="text-[#254E70] hover:underline font-medium whitespace-nowrap"
                            >
                              他 {matchedNews.length - 2}件
                            </button>
                          )}
                        </div>
                        <ul className="space-y-1.5">
                          {cardNews.map((item) => {
                            const toneLabel =
                              item.tone === 'bull'
                                ? '追い風'
                                : item.tone === 'bear'
                                  ? '逆風'
                                  : item.tone === 'theme'
                                    ? '注目'
                                    : '中立';
                            const toneColor =
                              item.tone === 'bull'
                                ? 'text-[#185B43]'
                                : item.tone === 'bear'
                                  ? 'text-[#B84432]'
                                  : 'text-[#8F681D]';
                            return (
                              <li key={item.id} className="space-y-0.5 text-[11px]">
                                <div className="flex items-center gap-1 min-w-0 text-[10px] text-[#5A6068]">
                                  <span className={`font-bold shrink-0 ${toneColor}`}>{toneLabel}</span>
                                  <span aria-hidden="true" className="text-[#C6BEB0]">·</span>
                                  <span className="truncate">{item.sourceTitle}</span>
                                  <span aria-hidden="true" className="text-[#C6BEB0]">·</span>
                                  <span className="shrink-0">{item.dateLabel}</span>
                                </div>
                                {item.sourceUrl ? (
                                  <a
                                    href={item.sourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="group flex items-start justify-between gap-1.5 text-[#1C1F22] hover:text-[#254E70] leading-snug"
                                  >
                                    <span className="line-clamp-2 font-medium">{item.title}</span>
                                    <ExternalLink className="w-3 h-3 mt-0.5 text-[#5A6068] group-hover:text-[#254E70] shrink-0" />
                                  </a>
                                ) : (
                                  <p className="text-[#1C1F22] font-medium leading-snug line-clamp-2">
                                    {item.title}
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>

          {/* Right: Selected Stock Trade Workbench */}
          <aside className="lg:col-span-5 bg-white border border-[#E2DCD0] rounded-xl p-5 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <SectorEmblem sector={selectedDef.sector} color={selectedDef.accentHex} size={42} />
                <div className="min-w-0">
                  <p className="text-xs text-[#5A6068]">
                    {selectedDef.ticker} · {selectedDef.sectorLabel} ·{' '}
                    {isJpLot ? '100株単位（単元株）' : '1株単位'}
                  </p>
                  <h2 className="text-lg font-bold text-[#1C1F22] truncate flex items-center gap-2">
                    <span className="truncate">{selectedDef.name}</span>
                    {selectedStopLoss?.isTriggered && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B84432]/10 border border-[#B84432]/35 text-[11px] font-bold text-[#B84432] whitespace-nowrap shrink-0">
                        <Flag className="w-3 h-3" />
                        {selectedStopLoss.isHeld ? '損切り対象' : '損切り目安割れ'}
                      </span>
                    )}
                    {!selectedStopLoss?.isTriggered && selectedStopLoss?.isMarketDrag && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#A47A29]/12 border border-[#A47A29]/40 text-[11px] font-bold text-[#8F681D] whitespace-nowrap shrink-0">
                        <Flag className="w-3 h-3" />
                        地合い悪化
                      </span>
                    )}
                  </h2>
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="text-xl font-bold font-mono tabular-nums text-[#1C1F22]">
                  {formatYen(selectedStock.price)}
                </p>
                {selectedStock.nativeCurrency === 'USD' &&
                  selectedStock.nativePrice !== undefined && (
                    <p className="text-[11px] font-mono tabular-nums text-[#5A6068]">
                      {formatUsd(selectedStock.nativePrice)}
                    </p>
                  )}
                <p
                  className={`text-xs font-mono tabular-nums ${
                    selectedStock.lastChangePct >= 0 ? 'text-[#185B43]' : 'text-[#B84432]'
                  }`}
                >
                  {state.priceFeedMode === 'yahoo' && selectedStock.marketChangePct !== undefined
                    ? '前日比 '
                    : ''}
                  {formatSignedPct(selectedStock.lastChangePct)}
                </p>
                {selectedStock.quoteUrl && (
                  <a
                    href={selectedStock.quoteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-end gap-1 text-[10px] text-[#254E70] hover:underline mt-0.5 whitespace-nowrap"
                  >
                    {selectedStock.quoteSource === 'yahoo_jp'
                      ? 'Yahoo!ファイナンスで確認'
                      : 'Yahoo Financeで確認'}
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
              </div>
            </div>

            <PriceChart
              history={selectedStock.history}
              avgCost={selectedStock.avgCost}
              avgCostUsd={selectedAvgCostUsd}
              stopLossPrice={
                selectedStopLoss
                  ? selectedStopLoss.marketDragActive
                    ? selectedStopLoss.hardTriggerPrice
                    : selectedStopLoss.triggerPrice
                  : null
              }
              stopLossPct={
                selectedStopLoss
                  ? selectedStopLoss.marketDragActive
                    ? selectedStopLoss.hardThresholdPct
                    : selectedStopLoss.thresholdPct
                  : undefined
              }
              stopLossUsd={
                selectedStopLoss
                  ? selectedStopLoss.marketDragActive
                    ? selectedHardStopLossUsd
                    : selectedStopLossUsd
                  : null
              }
              basePrice={selectedDef.basePrice}
              stockName={selectedDef.name}
              isRealtime={isRealtime}
              totalTicks={state.tickCount}
            />

            {/* Explicit Break-Even Readout Box (Editable for both held & unheld, JP & US stocks) */}
            <div className="rounded-lg border border-[#E2DCD0] bg-[#FAF8F3] p-3.5 space-y-2 text-xs tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#1C1F22]">
                  {selectedBreakEven
                    ? selectedStock.shares > 0
                      ? '損益分岐点（平均取得単価）'
                      : '設定中の取得単価（未保有）'
                    : '損益分岐点（平均取得単価）'}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {selectedBreakEven ? (
                    <span className="font-mono font-bold text-[#8F681D]">
                      {formatYen(selectedBreakEven.simpleBreakEven)}
                      {selectedAvgCostUsd !== null && (
                        <span className="text-[11px] font-semibold text-[#5A6068] ml-1">
                          ({formatUsd(selectedAvgCostUsd)})
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="font-mono text-[#5A6068]">未設定</span>
                  )}
                  {!isEditingAvgCost && (
                    <button
                      type="button"
                      onClick={handleOpenAvgCostEdit}
                      aria-label="平均取得単価を編集"
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-[#254E70] border border-[#254E70]/30 hover:border-[#254E70] hover:bg-[#254E70]/[0.06] rounded-md transition-colors whitespace-nowrap"
                    >
                      <Pencil className="w-3 h-3" />
                      {selectedBreakEven ? '編集' : '設定'}
                    </button>
                  )}
                </div>
              </div>

              {isEditingAvgCost ? (
                <form
                  onSubmit={handleSubmitAvgCostEdit}
                  className="space-y-2 pt-2 border-t border-[#E2DCD0]"
                >
                  {isSelectedUsd && (
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex p-0.5 bg-[#ECE7DC] rounded-md">
                        {(['USD', 'JPY'] as const).map((cur) => (
                          <button
                            key={cur}
                            type="button"
                            onClick={() => handleSwitchAvgCostCurrency(cur)}
                            className={`px-2.5 py-1 text-[11px] font-bold rounded transition-colors whitespace-nowrap ${
                              avgCostCurrency === cur
                                ? 'bg-white text-[#1C1F22] shadow-sm'
                                : 'text-[#5A6068] hover:text-[#1C1F22]'
                            }`}
                          >
                            {cur === 'USD' ? 'USD ($)' : 'JPY (円)'}
                          </button>
                        ))}
                      </div>
                      <span className="text-[10px] font-mono text-[#5A6068]">
                        1ドル = {selectedFxRate.toFixed(2)}円
                        {state.usdJpyRate === null ? '（概算）' : ''}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      {isSelectedUsd && avgCostCurrency === 'USD' && (
                        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono font-bold text-[#5A6068]">
                          $
                        </span>
                      )}
                      <input
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min={isSelectedUsd && avgCostCurrency === 'USD' ? '0.01' : '1'}
                        max={isSelectedUsd && avgCostCurrency === 'USD' ? '1000000' : '100000000'}
                        autoFocus
                        value={avgCostDraft}
                        onChange={(e) => {
                          setAvgCostDraft(e.target.value);
                          if (avgCostError) setAvgCostError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            handleCancelAvgCostEdit();
                          }
                        }}
                        aria-label={
                          isSelectedUsd && avgCostCurrency === 'USD'
                            ? '新しい平均取得単価（米ドル）'
                            : '新しい平均取得単価（円）'
                        }
                        className={`w-full py-1.5 text-xs font-mono font-bold bg-white border border-[#185B43] rounded-md text-[#1C1F22] focus:outline-none focus:ring-1 focus:ring-[#185B43]/40 ${
                          isSelectedUsd && avgCostCurrency === 'USD'
                            ? 'pl-6 pr-3'
                            : 'pl-2.5 pr-9'
                        }`}
                      />
                      {!(isSelectedUsd && avgCostCurrency === 'USD') && (
                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[#5A6068]">
                          円
                        </span>
                      )}
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-bold text-white bg-[#185B43] hover:bg-[#124835] rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelAvgCostEdit}
                      aria-label="編集をキャンセル"
                      className="inline-flex items-center justify-center p-1.5 text-[#5A6068] hover:text-[#1C1F22] border border-[#D4CEC0] hover:border-[#1C1F22] rounded-md transition-colors shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {isSelectedUsd &&
                    Number.isFinite(parsedAvgCostPreview) &&
                    parsedAvgCostPreview > 0 ? (
                      <p className="text-[11px] font-mono text-[#5A6068]">
                        {avgCostCurrency === 'USD'
                          ? `換算：約 ${formatYen(parsedAvgCostPreview * selectedFxRate)}`
                          : `換算：約 ${formatUsd(parsedAvgCostPreview / selectedFxRate)}`}
                      </p>
                    ) : (
                      <span />
                    )}
                    {selectedStock.shares === 0 && selectedStock.avgCost > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateAvgCost(selectedDef.id, 0);
                          setIsEditingAvgCost(false);
                          setAvgCostError(null);
                        }}
                        className="text-[11px] text-[#5A6068] hover:text-[#B84432] underline whitespace-nowrap"
                      >
                        設定を解除
                      </button>
                    )}
                  </div>
                  {avgCostError && (
                    <p role="alert" className="text-[11px] text-[#B84432] font-medium">
                      {avgCostError}
                    </p>
                  )}
                </form>
              ) : selectedBreakEven ? (
                <div className="space-y-1.5">
                  <p
                    className={`text-[11px] font-mono font-semibold text-right ${
                      selectedBreakEven.isAboveSimple ? 'text-[#185B43]' : 'text-[#B84432]'
                    }`}
                  >
                    {selectedBreakEven.isAboveSimple
                      ? `分岐クリア（${formatSignedYen(selectedBreakEven.diffFromSimple)}/株）`
                      : `分岐まで あと +${formatYen(Math.abs(selectedBreakEven.diffFromSimple))}/株（+${(selectedBreakEven.pctNeededToSimple * 100).toFixed(1)}%）`}
                  </p>
                  {selectedStopLoss &&
                    (selectedStopLoss.isTriggered ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#B84432]/10 border border-[#B84432]/30 px-2.5 py-1.5 text-[11px] text-[#B84432]">
                        <span className="inline-flex items-center gap-1 font-bold">
                          <Flag className="w-3 h-3 shrink-0" />
                          {selectedStopLoss.isHeld ? '損切り対象' : '損切り目安割れ'}（
                          {(selectedStopLoss.diffPctFromCost * 100).toFixed(1)}%）
                        </span>
                        <span className="font-mono font-semibold">
                          {selectedStopLoss.marketDragActive
                            ? `最終ライン -${selectedStopLoss.hardThresholdPct}% = ${formatYen(selectedStopLoss.hardTriggerPrice)}`
                            : `ライン ${formatYen(selectedStopLoss.triggerPrice)}`}
                          {(selectedStopLoss.marketDragActive
                            ? selectedHardStopLossUsd
                            : selectedStopLossUsd) !== null &&
                            ` (${formatUsd(
                              (selectedStopLoss.marketDragActive
                                ? selectedHardStopLossUsd
                                : selectedStopLossUsd)!
                            )})`}
                        </span>
                      </div>
                    ) : selectedStopLoss.isMarketDrag ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#A47A29]/12 border border-[#A47A29]/40 px-2.5 py-1.5 text-[11px] text-[#8F681D]">
                        <span className="inline-flex items-center gap-1 font-bold">
                          <Flag className="w-3 h-3 shrink-0" />
                          地合い悪化・連れ安
                          {selectedStopLoss.benchmarkLabel &&
                          isFiniteNumber(selectedStopLoss.benchmarkChangePct)
                            ? `（${selectedStopLoss.benchmarkLabel} ${(selectedStopLoss.benchmarkChangePct * 100).toFixed(2)}%）`
                            : ''}
                        </span>
                        <span className="font-mono font-semibold">
                          最終 -{selectedStopLoss.hardThresholdPct}% ={' '}
                          {formatYen(selectedStopLoss.hardTriggerPrice)}
                          {selectedHardStopLossUsd !== null &&
                            ` (${formatUsd(selectedHardStopLossUsd)})`}
                        </span>
                      </div>
                    ) : (
                      <p className="text-[11px] font-mono text-[#5A6068] text-right">
                        損切りライン（-{selectedStopLoss.thresholdPct}%）：
                        {formatYen(selectedStopLoss.triggerPrice)}
                        {selectedStopLossUsd !== null && ` (${formatUsd(selectedStopLossUsd)})`}
                        {selectedStopLoss.marketDragActive && (
                          <span className="ml-1.5 text-[#8F681D] font-bold">
                            （地合い悪化中・最終 -{selectedStopLoss.hardThresholdPct}%）
                          </span>
                        )}
                      </p>
                    ))}
                </div>
              ) : (
                <p className="text-[11px] text-[#5A6068] leading-relaxed">
                  未保有のため損益分岐ラインは未設定です。「設定」から任意の取得単価を入力するか、購入すると{' '}
                  <span className="font-mono font-semibold text-[#1C1F22]">
                    {formatYen(selectedStock.price)}
                    {isSelectedUsd && selectedStock.nativeCurrency === 'USD' && selectedStock.nativePrice !== undefined
                      ? ` (${formatUsd(selectedStock.nativePrice)})`
                      : ''}
                  </span>{' '}
                  が最初の損益分岐点になります。
                  {isJpStock && (
                    <span className="block mt-1 text-[#4E545C]">
                      {isJpLot ? (
                        <>
                          日本株は100株単位（1単元 ={' '}
                          <span className="font-mono font-semibold text-[#1C1F22]">
                            {formatYen(lotCost)}
                          </span>
                          ）です。少額から買う場合は下の「1株（単元未満）」に切り替えられます。
                        </>
                      ) : (
                        <>
                          単元未満株モード（1株 ={' '}
                          <span className="font-mono font-semibold text-[#1C1F22]">
                            {formatYen(selectedStock.price)}
                          </span>
                          単位）で売買できます。
                        </>
                      )}
                    </span>
                  )}
                </p>
              )}
            </div>

            <p className="text-xs text-[#4E545C] leading-relaxed">
              {formatSummaryToJa(selectedDef.roleSummary)}
            </p>

            {/* Position Stats */}
            <div className="py-3 border-y border-[#EEEAE0] space-y-2.5">
              <div className="grid grid-cols-3 gap-3 text-xs tabular-nums">
                <div>
                  <p className="text-[#5A6068] mb-0.5 flex items-center gap-1">
                    保有株数
                    {!isEditingShares && (
                      <button
                        type="button"
                        onClick={handleOpenSharesEdit}
                        aria-label="保有株数を編集"
                        className="text-[#254E70] hover:text-[#185B43] transition-colors"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                  </p>
                  <p className="font-mono font-bold text-[#1C1F22]">
                    {selectedStock.shares.toLocaleString('ja-JP')} 株
                    {isJpLot && selectedStock.shares > 0 && (
                      <span className="block text-[10px] font-normal text-[#5A6068]">
                        （{heldLots}単元）
                      </span>
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-[#5A6068] mb-0.5 flex items-center gap-1">
                    平均取得単価
                    {!isEditingAvgCost && (
                      <button
                        type="button"
                        onClick={handleOpenAvgCostEdit}
                        aria-label="平均取得単価を編集"
                        className="text-[#254E70] hover:text-[#185B43] transition-colors"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                  </p>
                  <p className="font-mono font-bold text-[#1C1F22]">
                    {selectedStock.avgCost > 0 ? formatYen(selectedStock.avgCost) : '—'}
                    {selectedAvgCostUsd !== null && (
                      <span className="block text-[10px] font-normal text-[#5A6068]">
                        ({formatUsd(selectedAvgCostUsd)})
                      </span>
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-[#5A6068] mb-0.5">評価損益</p>
                  <p
                    className={`font-mono font-bold ${
                      selectedStock.shares === 0
                        ? 'text-[#5A6068]'
                        : unrealized >= 0
                          ? 'text-[#185B43]'
                          : 'text-[#B84432]'
                    }`}
                  >
                    {selectedStock.shares === 0 ? '—' : formatSignedYen(unrealized)}
                  </p>
                </div>
              </div>

              {isEditingShares && (
                <form
                  onSubmit={handleSubmitSharesEdit}
                  className="space-y-2 pt-2.5 border-t border-[#E2DCD0]"
                >
                  <div className="flex items-center justify-between text-[11px] text-[#5A6068]">
                    <span>保有株数を直接編集（現金は増減しません）</span>
                    {isJpStock && (
                      <span className="font-mono">1単元 = 100株</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type="number"
                        inputMode="numeric"
                        step="1"
                        min="0"
                        max="100000000"
                        autoFocus
                        value={sharesDraft}
                        onChange={(e) => {
                          setSharesDraft(e.target.value);
                          if (sharesError) setSharesError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            handleCancelSharesEdit();
                          }
                        }}
                        aria-label="新しい保有株数"
                        className="w-full py-1.5 pl-2.5 pr-9 text-xs font-mono font-bold bg-white border border-[#185B43] rounded-md text-[#1C1F22] focus:outline-none focus:ring-1 focus:ring-[#185B43]/40"
                      />
                      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[#5A6068]">
                        株
                      </span>
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-bold text-white bg-[#185B43] hover:bg-[#124835] rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelSharesEdit}
                      aria-label="保有株数の編集をキャンセル"
                      className="inline-flex items-center justify-center p-1.5 text-[#5A6068] hover:text-[#1C1F22] border border-[#D4CEC0] hover:border-[#1C1F22] rounded-md transition-colors shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    {Number.isFinite(parsedSharesPreview) &&
                    Number.isInteger(parsedSharesPreview) &&
                    parsedSharesPreview > 0 ? (
                      <p className="font-mono text-[#5A6068]">
                        取得総額（この銘柄）：
                        {formatYen(
                          parsedSharesPreview *
                            (selectedStock.avgCost > 0 ? selectedStock.avgCost : selectedStock.price)
                        )}
                      </p>
                    ) : (
                      <span />
                    )}
                    {selectedStock.shares > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateShares(selectedDef.id, 0);
                          setIsEditingShares(false);
                          setSharesError(null);
                        }}
                        className="text-[#5A6068] hover:text-[#B84432] underline whitespace-nowrap"
                      >
                        0株にする
                      </button>
                    )}
                  </div>
                  {sharesError && (
                    <p role="alert" className="text-[11px] text-[#B84432] font-medium">
                      {sharesError}
                    </p>
                  )}
                </form>
              )}
            </div>

            {/* Trade Quantity Selector */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5A6068] mb-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    取引株数（{isJpStock ? (isJpLot ? '100株単位' : '1株単位') : '1株単位'} ·{' '}
                    {state.stockDefinitions.length > 1
                      ? `1〜${Math.min(9, state.stockDefinitions.length)}`
                      : '1'}
                    {' / B買 / S売'}）
                  </span>
                  {isJpStock && (
                    <div
                      className="inline-flex p-0.5 bg-[#ECE7DC] rounded-md"
                      role="group"
                      aria-label="日本株の売買単位"
                    >
                      <button
                        type="button"
                        onClick={() => setJpOddLot(false)}
                        className={`px-2 py-0.5 text-[10px] font-bold rounded transition-colors whitespace-nowrap ${
                          !jpOddLot
                            ? 'bg-white text-[#1C1F22] shadow-sm'
                            : 'text-[#5A6068] hover:text-[#1C1F22]'
                        }`}
                      >
                        100株
                      </button>
                      <button
                        type="button"
                        onClick={() => setJpOddLot(true)}
                        className={`px-2 py-0.5 text-[10px] font-bold rounded transition-colors whitespace-nowrap ${
                          jpOddLot
                            ? 'bg-white text-[#185B43] shadow-sm'
                            : 'text-[#5A6068] hover:text-[#1C1F22]'
                        }`}
                      >
                        1株（単元未満）
                      </button>
                    </div>
                  )}
                </div>
                <span className="font-mono tabular-nums shrink-0">
                  保有: {selectedStock.shares.toLocaleString('ja-JP')}株
                  {isJpLot && selectedStock.shares > 0 ? `（${heldLots}単元）` : ''}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1 p-1 bg-[#F2EEE5] rounded-lg mb-3">
                {QTY_OPTIONS.map((q) => {
                  const optionShares = q * lotSize;
                  return (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setQtyMode(q)}
                      className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                        qtyMode === q
                          ? 'bg-white text-[#1C1F22] shadow-sm font-bold'
                          : 'text-[#5A6068] hover:text-[#1C1F22]'
                      }`}
                    >
                      {optionShares.toLocaleString('ja-JP')}株
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setQtyMode('half')}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    qtyMode === 'half'
                      ? 'bg-white text-[#1C1F22] shadow-sm font-bold'
                      : 'text-[#5A6068] hover:text-[#1C1F22]'
                  }`}
                >
                  50%
                </button>
                <button
                  type="button"
                  onClick={() => setQtyMode('max')}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    qtyMode === 'max'
                      ? 'bg-white text-[#1C1F22] shadow-sm font-bold'
                      : 'text-[#5A6068] hover:text-[#1C1F22]'
                  }`}
                >
                  最大
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={!canBuy}
                  onClick={() => onBuy(selectedDef.id, buyShares)}
                  className="py-3 px-4 rounded-lg text-sm font-bold text-white bg-[#185B43] hover:bg-[#124835] disabled:bg-[#CFC8B8] disabled:text-[#6E6A61] disabled:cursor-not-allowed transition-colors tabular-nums"
                >
                  {canBuy
                    ? `${buyShares.toLocaleString('ja-JP')}株 購入 (B)`
                    : '購入（株数を選択）'}
                </button>
                <button
                  type="button"
                  disabled={!canSell}
                  onClick={() => onSell(selectedDef.id, sellShares)}
                  className="py-3 px-4 rounded-lg text-sm font-bold text-white bg-[#B84432] hover:bg-[#9A3727] disabled:bg-[#CFC8B8] disabled:text-[#6E6A61] disabled:cursor-not-allowed transition-colors tabular-nums"
                >
                  {canSell
                    ? `${sellShares.toLocaleString('ja-JP')}株 売却 (S)`
                    : '売却（保有なし）'}
                </button>
              </div>
              <div className="mt-2 space-y-1 text-[11px] text-[#5A6068] text-center tabular-nums">
                {canBuy ? (
                  <p>
                    購入金額：{formatYen(requiredBuyCost)}
                    {isJpLot ? `（${buyShares / lotSize}単元）` : ''} · 攻撃 {selectedDef.starAttack}/5 · 防御{' '}
                    {selectedDef.starDefense}/5
                  </p>
                ) : (
                  <p className="text-[#5A6068]">
                    購入時は株数ボタン（1 / 5 / 10）を選択してください（50%・最大は保有株の売却用）
                  </p>
                )}
                {canSell && (
                  <p className="font-medium text-[#1C1F22]">
                    いま売却した場合の確定損益：
                    <span
                      className={`font-mono font-bold ml-1 ${
                        projectedSellProfit >= 0 ? 'text-[#185B43]' : 'text-[#B84432]'
                      }`}
                    >
                      {formatSignedYen(projectedSellProfit)}
                    </span>
                  </p>
                )}
                {projectedBreakEven !== null && (
                  <p className="font-medium text-[#1C1F22]">
                    買い増し後の新・損益分岐：
                    <span className="font-mono text-[#8F681D] ml-1">
                      {formatYen(selectedStock.avgCost)} → {formatYen(projectedBreakEven)}
                    </span>
                    <span
                      className={`font-mono ml-1 ${
                        projectedBreakEven < selectedStock.avgCost
                          ? 'text-[#185B43]'
                          : projectedBreakEven > selectedStock.avgCost
                            ? 'text-[#B84432]'
                            : 'text-[#5A6068]'
                      }`}
                    >
                      ({formatSignedYen(projectedBreakEven - selectedStock.avgCost)})
                    </span>
                  </p>
                )}
              </div>

              {state.tradeLog.length > 0 && (
                <div className="mt-3 pt-3 border-t border-[#EEEAE0] space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#5A6068]">
                    <span className="font-bold text-[#1C1F22]">直近の売買ログ</span>
                    <span className="font-mono tabular-nums">累計 {state.tradeCount}回</span>
                  </div>
                  <ul className="space-y-1 text-[11px] tabular-nums">
                    {state.tradeLog.slice(0, 4).map((entry, idx) => (
                      <li
                        key={`${entry.turn}-${entry.stockId}-${entry.action}-${idx}`}
                        className="flex items-center justify-between gap-2 text-[#4E545C]"
                      >
                        <span className="truncate">
                          <span
                            className={`font-bold mr-1.5 ${
                              entry.action === 'buy' ? 'text-[#185B43]' : 'text-[#B84432]'
                            }`}
                          >
                            {entry.action === 'buy' ? '買' : '売'}
                          </span>
                          {entry.stockName} {entry.shares.toLocaleString('ja-JP')}株 @{' '}
                          {formatYen(entry.price)}
                        </span>
                        <span className="font-mono shrink-0 text-[10px]">
                          {entry.realizedProfit !== undefined ? (
                            <span
                              className={
                                entry.realizedProfit >= 0
                                  ? 'text-[#185B43] font-bold'
                                  : 'text-[#B84432] font-bold'
                              }
                            >
                              {formatSignedYen(entry.realizedProfit)}
                            </span>
                          ) : (
                            <span className="text-[#5A6068]">{formatElapsedPeriod(entry.turn)}</span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Matched External News Links for Selected Stock */}
            <div className="pt-4 border-t border-[#EEEAE0] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-[#1C1F22] flex items-center gap-1.5">
                  <Newspaper className="w-3.5 h-3.5 text-[#254E70]" />
                  関連ニュース（{selectedDef.name}）
                </h3>
                <button
                  type="button"
                  disabled={realNewsLoading}
                  onClick={onFetchRealNews}
                  className="text-[11px] font-bold text-[#254E70] hover:underline disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {realNewsLoading
                    ? '取得中...'
                    : selectedStockNews.length > 0
                      ? 'ニュース更新'
                      : 'RSSで取得'}
                </button>
              </div>

              {selectedStockNews.length > 0 ? (
                <ul className="divide-y divide-[#EEEAE0] border border-[#E6E0D3] rounded-lg bg-[#FAF8F3]">
                  {selectedStockNews.map((item) => {
                    const toneText =
                      item.tone === 'bull'
                        ? '追い風'
                        : item.tone === 'bear'
                          ? '逆風'
                          : item.tone === 'theme'
                            ? '注目'
                            : '中立';
                    const toneColor =
                      item.tone === 'bull'
                        ? 'text-[#185B43]'
                        : item.tone === 'bear'
                          ? 'text-[#B84432]'
                          : 'text-[#8F681D]';

                    return (
                      <li key={item.id} className="p-3 space-y-1.5">
                        <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
                          <span className={`font-bold shrink-0 ${toneColor}`}>{toneText}</span>
                          <span aria-hidden="true" className="text-[#C6BEB0]">·</span>
                          <span className="text-[#5A6068] truncate">{item.sourceTitle}</span>
                          <span aria-hidden="true" className="text-[#C6BEB0]">·</span>
                          <span className="text-[#5A6068] shrink-0">{item.dateLabel}</span>
                        </div>

                        {item.sourceUrl ? (
                          <a
                            href={item.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group flex items-start justify-between gap-2 text-xs font-medium text-[#1C1F22] hover:text-[#254E70] leading-snug"
                          >
                            <span>{item.title}</span>
                            <ExternalLink className="w-3.5 h-3.5 mt-0.5 text-[#5A6068] group-hover:text-[#254E70] shrink-0" />
                          </a>
                        ) : (
                          <p className="text-xs font-medium text-[#1C1F22] leading-snug">{item.title}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-[11px] text-[#5A6068] leading-relaxed bg-[#FAF8F3] border border-[#EEEAE0] rounded-lg px-3 py-2.5">
                  {realNewsLoading
                    ? `${selectedDef.name} に関する最新RSSニュースを自動取得しています...`
                    : `現在、${selectedDef.name} に直接一致する最新RSS記事は見つかりませんでした。「RSSで取得」から再取得できます。`}
                </p>
              )}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
