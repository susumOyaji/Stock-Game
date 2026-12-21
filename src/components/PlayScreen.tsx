import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Clock,
  ExternalLink,
  Loader2,
  Newspaper,
  Pause,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Target,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  PRICE_INTERVAL_OPTIONS,
  formatElapsedPeriod,
  getLevelFromXp,
  getLotSize,
} from '../game/data';
import {
  formatSignedPct,
  formatSignedYen,
  formatYen,
  getHeldSectorCount,
  getProjectedBreakEven,
  getStockBreakEven,
  getTotalAssets,
} from '../game/engine';
import {
  GameState,
  PriceFeedMode,
  PriceFetchIntervalSec,
  SkillId,
} from '../game/types';
import { MiniSparkline, PriceChart } from './PriceChart';
import { SectorEmblem } from './SectorEmblem';

interface PlayScreenProps {
  state: GameState;
  bestClearSeconds: number | null;
  onBuy: (stockId: string, shares: number) => void;
  onSell: (stockId: string, shares: number) => void;
  onActivateSkill: (skillId: SkillId) => void;
  onTogglePause: () => void;
  onFinishRealtime: () => void;
  onToggleMute: () => void;
  onReturnHome: () => void;
  onRestart: () => void;
  onOpenRoster: () => void;
  realNewsLoading: boolean;
  realNewsError: string | null;
  onFetchRealNews: () => void;
  livePricesLoading: boolean;
  livePricesError: string | null;
  nextPriceFetchInSec: number;
  onFetchLivePrices: () => void;
  onChangePriceFeed: (mode: PriceFeedMode, intervalSec: PriceFetchIntervalSec) => void;
}

const QTY_OPTIONS = [1, 5, 10] as const;

export function PlayScreen({
  state,
  bestClearSeconds,
  onBuy,
  onSell,
  onActivateSkill,
  onTogglePause,
  onFinishRealtime,
  onToggleMute,
  onReturnHome,
  onRestart,
  onOpenRoster,
  realNewsLoading,
  realNewsError,
  onFetchRealNews,
  livePricesLoading,
  livePricesError,
  nextPriceFetchInSec,
  onFetchLivePrices,
  onChangePriceFeed,
}: PlayScreenProps) {
  const [selectedId, setSelectedId] = useState<string>(state.stockDefinitions[0]?.id ?? '');
  const [qtyMode, setQtyMode] = useState<1 | 5 | 10 | 'half' | 'max'>('half');
  const [nowClock, setNowClock] = useState(() => new Date());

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
  const totalAssets = useMemo(() => getTotalAssets(state), [state]);
  const totalReturn = totalAssets - state.initialCash;
  const totalReturnPct = totalReturn / state.initialCash;
  const currentMultiple = totalAssets / Math.max(1, state.initialCash);
  const goalProgressRatio = Math.max(
    0,
    Math.min(1, (totalAssets - state.initialCash) / Math.max(1, state.targetAssets - state.initialCash))
  );
  const remainingToGoal = Math.max(0, state.targetAssets - totalAssets);
  const heldSectors = useMemo(() => getHeldSectorCount(state), [state]);
  const diversificationActive = heldSectors >= 3;
  const levelInfo = useMemo(() => getLevelFromXp(state.xp), [state.xp]);

  const selectedDef =
    state.stockDefinitions.find((d) => d.id === selectedId) ?? state.stockDefinitions[0];
  const selectedStock = state.stocks[selectedDef.id];
  const lotSize = getLotSize(selectedDef);
  const isJpLot = lotSize === 100;
  const lotCost = selectedStock.price * lotSize;
  const maxBuyLots = Math.floor(state.cash / Math.max(1, lotCost));
  const maxBuyShares = maxBuyLots * lotSize;
  const halfBuyLots = maxBuyLots >= 1 ? Math.max(1, Math.floor(maxBuyLots / 2)) : 0;
  const halfBuyShares = halfBuyLots * lotSize;
  const heldLots = Math.floor(selectedStock.shares / lotSize);
  const halfSellLots = heldLots >= 1 ? Math.max(1, Math.floor(heldLots / 2)) : 0;
  const halfSellShares = halfSellLots * lotSize;
  const buyShares =
    qtyMode === 'max'
      ? maxBuyShares
      : qtyMode === 'half'
        ? halfBuyShares
        : qtyMode * lotSize;
  const sellShares =
    qtyMode === 'max'
      ? selectedStock.shares
      : qtyMode === 'half'
        ? halfSellShares
        : Math.min(qtyMode * lotSize, selectedStock.shares);
  const canBuy = buyShares > 0 && buyShares * selectedStock.price <= state.cash;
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


  const skillIcons: Record<SkillId, React.ReactNode> = {
    scan: <Radar className="w-4 h-4 shrink-0" />,
    shield: <Shield className="w-4 h-4 shrink-0" />,
  };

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
            onClick={onFinishRealtime}
            className="px-4 py-2 text-xs sm:text-sm font-bold text-[#1C1F22] border border-[#D4CEC0] hover:border-[#1C1F22] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            途中終了・結果
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* 10x Challenge Goal Banner & Stopwatch */}
        <section
          aria-label="10倍達成チャレンジの進捗"
          className="bg-white border border-[#185B43]/35 rounded-xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#185B43]/10 text-[#185B43] flex items-center justify-center shrink-0">
                <Target className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-[#185B43] tracking-wide">
                  目標：初期軍資金の10倍（{formatYen(state.targetAssets)}）
                </p>
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 tabular-nums">
                  <span className="text-2xl font-bold font-mono text-[#1C1F22]">
                    {currentMultiple.toFixed(2)}倍
                  </span>
                  <span className="text-xs text-[#5A6068]">
                    現在 {formatYen(totalAssets)} · あと{' '}
                    <span className="font-mono font-semibold text-[#1C1F22]">
                      {formatYen(remainingToGoal)}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-5 tabular-nums">
              <div className="text-right">
                <p className="text-[11px] text-[#5A6068] flex items-center justify-end gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  経過タイム（現実時間）
                </p>
                <p className="text-2xl font-bold font-mono text-[#1C1F22]">
                  {formatElapsedPeriod(state.tickCount)}
                </p>
                <p className="text-[11px] text-[#5A6068]">現在時刻 {clockLabel}</p>
              </div>
              <div className="text-right pl-4 border-l border-[#E2DCD0]">
                <p className="text-[11px] text-[#5A6068]">最速クリア記録</p>
                <p className="text-lg font-bold font-mono text-[#A47A29]">
                  {bestClearSeconds !== null ? formatElapsedPeriod(bestClearSeconds) : '未達成'}
                </p>
                <p className="text-[11px] text-[#5A6068]">Sランク目安 3:00以内</p>
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <div className="w-full h-2.5 bg-[#ECE7DC] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#185B43] transition-transform duration-300 origin-left"
                style={{ transform: `scaleX(${Math.max(0.015, goalProgressRatio)})` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono text-[#5A6068] tabular-nums">
              <span>1.0倍（{formatYen(state.initialCash)}）</span>
              <span>進捗 {(goalProgressRatio * 100).toFixed(1)}%</span>
              <span>10.0倍（{formatYen(state.targetAssets)}）</span>
            </div>
          </div>
        </section>

        {/* Top HUD Strip */}
        <section
          aria-label="プレイヤーの資産とステータス"
          className="grid grid-cols-2 lg:grid-cols-4 gap-4 bg-white border border-[#E2DCD0] rounded-xl p-4"
        >
          <div>
            <p className="text-xs text-[#5A6068] mb-0.5">買付できる現金</p>
            <p className="text-lg font-bold font-mono tabular-nums text-[#1C1F22]">
              {formatYen(state.cash)}
            </p>
            <p className="text-[11px] text-[#5A6068] tabular-nums">
              確定損益 {formatSignedYen(state.totalRealizedProfit)}
            </p>
          </div>

          <div>
            <p className="text-xs text-[#5A6068] mb-0.5">トータル損益</p>
            <p
              className={`text-lg font-bold font-mono tabular-nums ${
                totalReturn >= 0 ? 'text-[#185B43]' : 'text-[#B84432]'
              }`}
            >
              {totalReturn >= 0 ? '▲ ' : '▼ '}
              {formatSignedPct(totalReturnPct)}
            </p>
            <p className="text-[11px] text-[#5A6068] tabular-nums">
              評価損益合計 {formatSignedYen(totalReturn)}
            </p>
          </div>

          <div>
            <p className="text-xs text-[#5A6068] mb-0.5">売買回数 / 分散防御</p>
            <p className="text-sm font-bold text-[#1C1F22] tabular-nums">
              売買 {state.tradeCount}回 ·{' '}
              <span className={diversificationActive ? 'text-[#185B43]' : 'text-[#5A6068]'}>
                {diversificationActive ? '防御発動中' : `分散 ${heldSectors}/3`}
              </span>
            </p>
            <p className="text-[11px] text-[#5A6068]">3業種以上で下落 -22%軽減</p>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-bold text-[#1C1F22]">Lv.{levelInfo.level} {levelInfo.title}</span>
              <span className="font-mono tabular-nums text-[#5A6068]">{state.xp} XP</span>
            </div>
            <div className="w-full h-2 bg-[#ECE7DC] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#A47A29] transition-transform duration-200 origin-left"
                style={{ transform: `scaleX(${Math.max(0.04, levelInfo.progressPct / 100)})` }}
              />
            </div>
            <p className="text-[11px] text-[#5A6068] mt-1 tabular-nums">
              次のランクまで {Math.max(0, levelInfo.nextXp - state.xp)} XP
            </p>
          </div>
        </section>

        {/* Realtime Playback & Yahoo! Finance Live Price Controls */}
        {isRealtime && (
          <section
            aria-label="リアルタイム進行と現在価格取得設定"
            className="bg-white border border-[#E2DCD0] rounded-xl px-4 py-3 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onTogglePause}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    state.paused
                      ? 'bg-[#185B43] text-white hover:bg-[#124835]'
                      : 'bg-[#F2EEE5] text-[#1C1F22] hover:bg-[#E5DFD2]'
                  }`}
                >
                  {state.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {state.paused ? '再開する' : '一時停止'}
                </button>

                <span className="text-xs text-[#5A6068]">
                  {state.paused
                    ? '停止中（自動保存済み · ゆっくり売買できます）'
                    : state.priceFeedMode === 'yahoo'
                      ? '実勢価格モード（1秒＝1秒）'
                      : '擬似相場進行中（1秒＝1秒）'}
                </span>
              </div>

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
            </div>

            {state.priceFeedMode === 'yahoo' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EEEAE0] text-[11px] text-[#5A6068] tabular-nums">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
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
                  {state.priceFetchIntervalSec > 0 && !state.paused && (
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
                </div>
                <span className="text-[#6E6A61]">
                  閉場中は値動きしません（高速プレイ時は「擬似相場」へ切替可）
                </span>
              </div>
            )}

            {livePricesError && (
              <p role="alert" className="text-xs text-[#B84432] font-medium">
                {livePricesError}
              </p>
            )}
          </section>
        )}


        {/* Action Toast Feedback */}
        {state.toastMessage && (
          <div
            role="status"
            aria-live="polite"
            className="animate-settle text-xs sm:text-sm font-medium text-[#185B43] bg-[#185B43]/[0.07] border border-[#185B43]/20 rounded-lg px-4 py-2.5"
          >
            {state.toastMessage}
          </div>
        )}

        {/* Main Workspace Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: 6 Stock Cards Grid */}
          <section className="lg:col-span-7 space-y-3" aria-label="銘柄一覧">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1C1F22]">銘柄カード（クリックで売買・詳細）</h2>
              <div className="flex items-center gap-3">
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

                return (
                  <article
                    key={def.id}
                    className={`bg-white rounded-xl border transition-colors flex flex-col overflow-hidden ${
                      isSelected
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
                            isPositive={s.shares > 0 ? s.price >= s.avgCost : s.price >= def.basePrice}
                            breakEvenPrice={s.shares > 0 ? s.avgCost : undefined}
                            height={32}
                          />
                        </div>
                      </div>

                      {s.shares > 0 && (() => {
                        const be = getStockBreakEven(s);
                        if (!be) return null;
                        return (
                          <div className="flex items-center justify-between text-[11px] tabular-nums pb-1.5 mb-1.5 border-b border-dashed border-[#E2DCD0]">
                            <span className="text-[#8F681D] font-medium">
                              損益分岐 {formatYen(be.simpleBreakEven)}
                            </span>
                            <span
                              className={`font-mono font-semibold ${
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
                        {s.forecastLow !== undefined && s.forecastHigh !== undefined ? (
                          <span className="font-mono font-semibold text-[#8F681D]">
                            予想 {s.forecastLow > 0 ? '+' : ''}
                            {s.forecastLow}%〜{s.forecastHigh > 0 ? '+' : ''}
                            {s.forecastHigh}%
                          </span>
                        ) : (
                          <span>{def.sectorLabel}</span>
                        )}
                      </div>
                    </button>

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
                  <h2 className="text-lg font-bold text-[#1C1F22] truncate">{selectedDef.name}</h2>
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="text-xl font-bold font-mono tabular-nums text-[#1C1F22]">
                  {formatYen(selectedStock.price)}
                </p>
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
              basePrice={selectedDef.basePrice}
              stockName={selectedDef.name}
              isRealtime={isRealtime}
              totalTicks={state.tickCount}
            />

            {/* Explicit Break-Even Readout Box */}
            {selectedBreakEven ? (
              <div className="rounded-lg border border-[#E2DCD0] bg-[#FAF8F3] p-3.5 space-y-1.5 text-xs tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#1C1F22]">損益分岐点（平均取得単価）</span>
                  <span className="font-mono font-bold text-[#8F681D]">
                    {formatYen(selectedBreakEven.simpleBreakEven)}
                  </span>
                </div>
                <p
                  className={`text-[11px] font-mono font-semibold text-right ${
                    selectedBreakEven.isAboveSimple ? 'text-[#185B43]' : 'text-[#B84432]'
                  }`}
                >
                  {selectedBreakEven.isAboveSimple
                    ? `分岐クリア（${formatSignedYen(selectedBreakEven.diffFromSimple)}/株）`
                    : `分岐まで あと +${formatYen(Math.abs(selectedBreakEven.diffFromSimple))}/株（+${(selectedBreakEven.pctNeededToSimple * 100).toFixed(1)}%）`}
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-[#EEEAE0] bg-[#FAF8F3] px-3.5 py-2.5 text-xs text-[#5A6068] tabular-nums">
                未保有のため損益分岐ラインは未設定です。購入すると{' '}
                <span className="font-mono font-semibold text-[#1C1F22]">
                  {formatYen(selectedStock.price)}
                </span>{' '}
                が最初の損益分岐点になります。
                {isJpLot && (
                  <span className="block mt-1 text-[11px] text-[#4E545C]">
                    日本株は100株単位での売買です（1単元 ={' '}
                    <span className="font-mono font-semibold text-[#1C1F22]">
                      {formatYen(lotCost)}
                    </span>
                    ）。
                  </span>
                )}
              </div>
            )}

            <p className="text-xs text-[#4E545C] leading-relaxed">{selectedDef.roleSummary}</p>

            {/* Position Stats */}
            <div className="grid grid-cols-3 gap-3 py-3 border-y border-[#EEEAE0] text-xs tabular-nums">
              <div>
                <p className="text-[#5A6068] mb-0.5">保有株数</p>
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
                <p className="text-[#5A6068] mb-0.5">平均取得単価</p>
                <p className="font-mono font-bold text-[#1C1F22]">
                  {selectedStock.avgCost > 0 ? formatYen(selectedStock.avgCost) : '—'}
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

            {/* Trade Quantity Selector */}
            <div>
              <div className="flex items-center justify-between gap-2 text-xs text-[#5A6068] mb-2">
                <span>
                  取引株数（{isJpLot ? '100株単位 · ' : ''}
                  {state.stockDefinitions.length > 1
                    ? `1〜${Math.min(9, state.stockDefinitions.length)}`
                    : '1'}
                  {' / B買 / S売'}）
                </span>
                <span className="font-mono tabular-nums shrink-0">
                  最大購入: {maxBuyShares.toLocaleString('ja-JP')}株
                  {isJpLot ? `（${maxBuyLots}単元）` : ''}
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
                    : isJpLot
                      ? '購入（1単元不足）'
                      : '購入（資金不足）'}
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
                    購入金額：{formatYen(buyShares * selectedStock.price)}
                    {isJpLot ? `（${buyShares / lotSize}単元）` : ''} · 攻撃 {selectedDef.starAttack}/5 · 防御{' '}
                    {selectedDef.starDefense}/5
                  </p>
                ) : (
                  isJpLot && (
                    <p className="text-[#8F681D]">
                      日本株は100株単位（最低購入額 1単元 = {formatYen(lotCost)}）
                    </p>
                  )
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

        {/* Bottom Row: Skills & Quests */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Tactical Skills */}
          <div className="lg:col-span-6 bg-white border border-[#E2DCD0] rounded-xl p-5">
            <div className="flex items-center justify-between mb-3.5">
              <h2 className="text-sm font-bold text-[#1C1F22]">戦術スキル</h2>
              <span className="text-xs text-[#5A6068]">時間経過で再チャージ</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(['scan', 'shield'] as SkillId[]).map((skillId) => {
                const skill = state.skills[skillId];
                const isActive = skill.activeTicksLeft > 0;
                const onCooldown = skill.cooldownTicksLeft > 0;
                const disabled = isActive || onCooldown;

                const statusLabel = isActive
                  ? `残${skill.activeTicksLeft}秒`
                  : onCooldown
                    ? `回復 ${skill.cooldownTicksLeft}秒`
                    : '準備完了';

                return (
                  <button
                    key={skillId}
                    type="button"
                    disabled={disabled}
                    onClick={() => onActivateSkill(skillId)}
                    className={`text-left p-3.5 rounded-lg border transition-colors ${
                      isActive
                        ? 'border-[#A47A29] bg-[#A47A29]/[0.08]'
                        : !onCooldown
                          ? 'border-[#E2DCD0] bg-[#FAF8F3] hover:border-[#185B43]'
                          : 'border-[#EEEAE0] bg-[#F5F2EB] opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1.5 text-[#1C1F22]">
                      <span className="flex items-center gap-1.5 text-xs font-bold whitespace-nowrap">
                        {skillIcons[skillId]}
                        {skill.name}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-[#5A6068]">
                        {statusLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5A6068] leading-snug">{skill.shortDesc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quests Tracker */}
          <div className="lg:col-span-6 bg-white border border-[#E2DCD0] rounded-xl p-5">
            <div className="flex items-center justify-between mb-3.5">
              <h2 className="text-sm font-bold text-[#1C1F22]">投資クエスト（達成でボーナス）</h2>
              <span className="text-xs font-mono tabular-nums text-[#5A6068]">
                達成 {state.quests.filter((q) => q.completed).length} / {state.quests.length}
              </span>
            </div>

            <div className="space-y-2.5">
              {state.quests.map((q) => (
                <div
                  key={q.id}
                  className={`flex items-center justify-between gap-3 p-3 rounded-lg border ${
                    q.completed
                      ? 'border-[#185B43]/30 bg-[#185B43]/[0.05]'
                      : 'border-[#EEEAE0] bg-[#FAF8F3]'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                        q.completed ? 'bg-[#185B43] text-white' : 'border border-[#C6BEB0]'
                      }`}
                      aria-hidden="true"
                    >
                      {q.completed && <Check className="w-2.5 h-2.5" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#1C1F22] truncate">{q.title}</p>
                      <p className="text-[11px] text-[#5A6068] truncate">{q.conditionLabel}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p
                      className={`text-[11px] font-mono font-semibold ${
                        q.completed ? 'text-[#185B43]' : 'text-[#5A6068]'
                      }`}
                    >
                      {q.completed ? '達成' : q.progressText}
                    </p>
                    <p className="text-[11px] text-[#A47A29] flex items-center justify-end gap-0.5">
                      <Sparkles className="w-3 h-3" />
                      +{formatYen(q.cashBonus)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
