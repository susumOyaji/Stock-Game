import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { MARKET_DROP_THRESHOLD_OPTIONS } from '../game/data';
import { MarketBenchmarkQuote, MarketBenchmarks } from '../game/types';

export interface FlaggedChartStock {
  id: string;
  ticker: string;
  name: string;
  currentPrice: number;
  avgCost: number;
  triggerPrice: number;
  diffPctFromCost: number;
  isHeld: boolean;
  isFlagged?: boolean;
  accentColor?: string;
}

interface DailyHistoryPoint {
  timeLabel: string;
  price: number;
  nativePrice: number;
}

interface StockDailyHistoryPayload {
  currency: string;
  points: DailyHistoryPoint[];
}

interface MarketSentimentChartProps {
  benchmarks?: MarketBenchmarks | null;
  flaggedStocks: FlaggedChartStock[];
  selectedStock?: FlaggedChartStock | null;
  marketDropThresholdPct: number;
  onChangeMarketDropThresholdPct?: (pct: number) => void;
  priceFeedMode: 'yahoo' | 'sim';
}

type BenchmarkKey = 'nikkei' | 'sp500' | 'sox';

const BENCHMARK_META: Record<BenchmarkKey, { label: string; unit: string }> = {
  nikkei: { label: '日経平均', unit: '円' },
  sp500: { label: 'S&P500', unit: 'pt' },
  sox: { label: 'SOX指数', unit: 'pt' },
};

const BENCHMARK_KEYS: BenchmarkKey[] = ['nikkei', 'sp500', 'sox'];

const LINE_PALETTE = ['#254E70', '#7A3B5C', '#1E5B52', '#8E622B', '#4C4A52', '#5B4B8A'];

function formatPctLabel(pctDecimal: number, digits = 2): string {
  const val = pctDecimal * 100;
  return `${val >= 0 ? '+' : ''}${val.toFixed(digits)}%`;
}

function formatFallbackDate(iso?: string): string {
  if (!iso) return '最新';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Tokyo',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(new Date(iso));
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (m && d) return `${m}/${d}`;
  } catch {
    // fallback below
  }
  return '最新';
}

function buildDailyHistory(quote?: MarketBenchmarkQuote) {
  if (!quote) return { points: [], isLegacyIntraday: false };
  if (Array.isArray(quote.history) && quote.history.length > 0) {
    const isLegacyIntraday = quote.history.some((p) => p.timeLabel.includes(':'));
    return { points: quote.history, isLegacyIntraday };
  }
  return {
    points: [
      {
        timeLabel: formatFallbackDate(quote.updatedAt),
        price: quote.price,
        changePct: quote.changePct,
      },
    ],
    isLegacyIntraday: false,
  };
}

function alignStockSeriesToDates(
  dates: string[],
  historyPoints: DailyHistoryPoint[] | undefined,
  currentPrice: number
): Array<number | null> {
  if (dates.length === 0) return [];
  if (!historyPoints || historyPoints.length === 0) {
    return dates.map((_, i) => (i === dates.length - 1 ? currentPrice : null));
  }

  const byDate = new Map<string, number>();
  for (const pt of historyPoints) {
    byDate.set(pt.timeLabel, pt.price);
  }

  const parseMdKey = (md: string): number => {
    const [mStr, dStr] = md.split('/');
    const m = Number(mStr);
    const d = Number(dStr);
    if (!Number.isFinite(m) || !Number.isFinite(d)) return -1;
    // Handle Dec -> Jan wrap-around cleanly relative to the latest bar date
    return m * 100 + d;
  };

  const firstBarKey = parseMdKey(historyPoints[0].timeLabel);
  const lastDateKey = parseMdKey(dates[dates.length - 1]);
  const hasWrap = firstBarKey > lastDateKey;
  const toLinearOrder = (md: string) => {
    const k = parseMdKey(md);
    if (k < 0) return -1;
    return hasWrap && k >= firstBarKey ? k - 1200 : k;
  };

  const sortedHistory = historyPoints
    .map((p) => ({ order: toLinearOrder(p.timeLabel), price: p.price }))
    .filter((p) => p.order >= 0)
    .sort((a, b) => a.order - b.order);

  return dates.map((dateLabel, idx) => {
    if (idx === dates.length - 1) return currentPrice;
    const exact = byDate.get(dateLabel);
    if (typeof exact === 'number' && Number.isFinite(exact) && exact > 0) return exact;

    const targetOrder = toLinearOrder(dateLabel);
    if (targetOrder < 0 || sortedHistory.length === 0) return null;

    // Carry forward most recent trading-day close on or before this Nikkei date
    let best: number | null = null;
    for (const h of sortedHistory) {
      if (h.order <= targetOrder) {
        best = h.price;
      } else {
        break;
      }
    }
    return best;
  });
}

function formatYenShort(val: number): string {
  return `${Math.round(val).toLocaleString('ja-JP')}円`;
}

export function MarketSentimentChart({
  benchmarks,
  flaggedStocks,
  selectedStock,
  marketDropThresholdPct,
  onChangeMarketDropThresholdPct,
  priceFeedMode,
}: MarketSentimentChartProps) {
  const [activeBenchmark, setActiveBenchmark] = useState<BenchmarkKey>('nikkei');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [activeAxisStockId, setActiveAxisStockId] = useState<string>('');
  const [stockHistories, setStockHistories] = useState<Record<string, StockDailyHistoryPayload>>({});
  const [historyLoading, setHistoryLoading] = useState(false);
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const attemptedKeysRef = useRef<Set<string>>(new Set());
  const displayStocksRef = useRef<Array<FlaggedChartStock & { isSelectedCard: boolean; isFlaggedStop: boolean }>>([]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeMeta = BENCHMARK_META[activeBenchmark];
  const activeQuote = benchmarks?.[activeBenchmark];
  const { points, isLegacyIntraday } = useMemo(() => buildDailyHistory(activeQuote), [activeQuote]);

  // Show only the clicked/selected stock (no permanent pinning of other flagged stocks)
  const displayStocks = useMemo<Array<FlaggedChartStock & { isSelectedCard: boolean; isFlaggedStop: boolean }>>(() => {
    if (!selectedStock) return [];
    const flaggedMatch = flaggedStocks.find((s) => s.id === selectedStock.id);
    return [
      {
        ...selectedStock,
        isSelectedCard: true,
        isFlaggedStop: Boolean(selectedStock.isFlagged ?? flaggedMatch),
      },
    ];
  }, [selectedStock, flaggedStocks]);
  displayStocksRef.current = displayStocks;

  const displayKey = useMemo(
    () => displayStocks.map((s) => `${s.id}:${s.ticker}`).join('|'),
    [displayStocks]
  );

  // Focus right Y-axis on the newly clicked stock card
  useEffect(() => {
    if (selectedStock?.id) {
      setActiveAxisStockId(selectedStock.id);
    }
  }, [selectedStock?.id]);

  // Keep right-axis stock selection valid when displayed stock list changes
  useEffect(() => {
    if (displayStocks.length === 0) {
      if (activeAxisStockId !== '') setActiveAxisStockId('');
      return;
    }
    if (!displayStocks.some((s) => s.id === activeAxisStockId)) {
      setActiveAxisStockId(displayStocks[0].id);
    }
  }, [displayStocks, activeAxisStockId]);

  // Fetch 2-month daily closing prices for newly displayed stocks (selected + flagged)
  useEffect(() => {
    if (priceFeedMode === 'sim') return;
    const currentList = displayStocksRef.current;
    if (currentList.length === 0) return;
    const missing = currentList.filter((s) => {
      const cacheKey = `${s.id}:${s.ticker}`;
      return (
        !stockHistories[cacheKey] &&
        !inFlightKeysRef.current.has(cacheKey) &&
        !attemptedKeysRef.current.has(cacheKey)
      );
    });
    if (missing.length === 0) return;

    const reqKeys = missing.map((s) => `${s.id}:${s.ticker}`);
    reqKeys.forEach((k) => {
      inFlightKeysRef.current.add(k);
      attemptedKeysRef.current.add(k);
    });
    const keyById = new Map(missing.map((s) => [s.id, `${s.id}:${s.ticker}`]));

    setHistoryLoading(true);
    fetch('/api/stock-daily-history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stocks: missing.map((s) => ({ id: s.id, ticker: s.ticker, name: s.name })),
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { histories?: Record<string, StockDailyHistoryPayload> } | null) => {
        if (!mountedRef.current || !data?.histories) return;
        setStockHistories((prev) => {
          const next = { ...prev };
          for (const [id, payload] of Object.entries(data.histories!)) {
            const cacheKey = keyById.get(id);
            if (cacheKey) next[cacheKey] = payload;
          }
          return next;
        });
      })
      .catch(() => {
        // Allow retry on next selection change after transient network error
        reqKeys.forEach((k) => attemptedKeysRef.current.delete(k));
      })
      .finally(() => {
        reqKeys.forEach((k) => inFlightKeysRef.current.delete(k));
        if (mountedRef.current && inFlightKeysRef.current.size === 0) {
          setHistoryLoading(false);
        }
      });
  }, [displayKey, priceFeedMode]);

  const dateLabels = useMemo(() => points.map((p) => p.timeLabel), [points]);

  const overlaySeries = useMemo(
    () =>
      displayStocks.map((stock, idx) => {
        const color = stock.isSelectedCard
          ? stock.accentColor || '#254E70'
          : LINE_PALETTE[(idx + 1) % LINE_PALETTE.length];
        const alignedPrices = alignStockSeriesToDates(
          dateLabels,
          stockHistories[`${stock.id}:${stock.ticker}`]?.points,
          stock.currentPrice
        );
        const validPrices = alignedPrices.filter(
          (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
        );
        const includeRefLines = stock.id === activeAxisStockId || displayStocks.length === 1;
        const refVals = includeRefLines
          ? [
              ...validPrices,
              ...(stock.avgCost > 0 ? [stock.avgCost] : []),
              ...(stock.triggerPrice > 0 ? [stock.triggerPrice] : []),
            ].filter((v) => Number.isFinite(v) && v > 0)
          : validPrices;
        const rawMin = refVals.length > 0 ? Math.min(...refVals) : stock.currentPrice * 0.9;
        const rawMax = refVals.length > 0 ? Math.max(...refVals) : stock.currentPrice * 1.1;
        const margin = Math.max(5, (rawMax - rawMin) * 0.14);
        return {
          stock,
          color,
          alignedPrices,
          minPrice: Math.max(1, rawMin - margin),
          maxPrice: rawMax + margin,
        };
      }),
    [displayStocks, dateLabels, stockHistories, activeAxisStockId]
  );

  const axisOverlay =
    overlaySeries.find((s) => s.stock.id === activeAxisStockId) ?? overlaySeries[0] ?? null;
  const hasOverlays = overlaySeries.length > 0;

  const width = 820;
  const height = 216;
  const padLeft = 48;
  const padRight = hasOverlays ? 68 : 16;
  const padTop = 20;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const pctValues = points.map((p) => p.changePct * 100);
  const thresholdVal = marketDropThresholdPct > 0 ? -marketDropThresholdPct : null;
  const isLatestDrag =
    activeQuote !== undefined && thresholdVal !== null && activeQuote.changePct * 100 <= thresholdVal;
  const dragDayCount =
    thresholdVal !== null ? pctValues.filter((v) => v <= thresholdVal).length : 0;

  const refPctVals = [0, ...pctValues, ...(thresholdVal !== null ? [thresholdVal] : [])];
  const rawMinPct = Math.min(...refPctVals);
  const rawMaxPct = Math.max(...refPctVals);
  const padSpanPct = Math.max(0.4, (rawMaxPct - rawMinPct) * 0.16);
  const minPct = rawMinPct - padSpanPct;
  const maxPct = rawMaxPct + padSpanPct;
  const spanPct = Math.max(0.4, maxPct - minPct);

  const slotW = plotW / Math.max(1, points.length);
  const barW = Math.max(4, Math.min(20, slotW * 0.62));
  const barCenterX = (idx: number) => padLeft + slotW * idx + slotW / 2;
  const toPctY = (pctVal: number) => padTop + plotH - ((pctVal - minPct) / spanPct) * plotH;

  const zeroY = toPctY(0);
  const thresholdY = thresholdVal !== null ? toPctY(thresholdVal) : null;

  const pctTicks = [maxPct - spanPct * 0.1, 0, minPct + spanPct * 0.1].filter((v, idx, arr) => {
    if (idx === 0 || idx === 2) return Math.abs(v) >= 0.25;
    return arr.indexOf(v) === idx;
  });

  const activePoint =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length ? points[hoverIdx] : null;
  const displayNikkeiPct = activePoint ? activePoint.changePct : activeQuote?.changePct ?? 0;
  const displayNikkeiPrice = activePoint ? activePoint.price : activeQuote?.price ?? 0;
  const displayDate = activePoint ? activePoint.timeLabel : points[points.length - 1]?.timeLabel;
  const isDisplayDrag = thresholdVal !== null && displayNikkeiPct * 100 <= thresholdVal;

  const handlePointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (points.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const rawIdx = Math.floor((relX - padLeft) / slotW);
    setHoverIdx(Math.max(0, Math.min(points.length - 1, rawIdx)));
  };

  const labelIndices =
    points.length <= 6
      ? points.map((_, i) => i)
      : Array.from(
          new Set([
            0,
            Math.floor(points.length * 0.2),
            Math.floor(points.length * 0.4),
            Math.floor(points.length * 0.6),
            Math.floor(points.length * 0.8),
            points.length - 1,
          ])
        );

  const rightAxisTicks = axisOverlay
    ? [
        axisOverlay.maxPrice - (axisOverlay.maxPrice - axisOverlay.minPrice) * 0.12,
        (axisOverlay.maxPrice + axisOverlay.minPrice) / 2,
        axisOverlay.minPrice + (axisOverlay.maxPrice - axisOverlay.minPrice) * 0.12,
      ]
    : [];

  return (
    <div className="pt-3 border-t border-[#EEEAE0] space-y-2.5">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#F2EEE5] border border-[#DDD6C6] text-[10px] font-bold text-[#5A6068] tracking-wide whitespace-nowrap shrink-0 leading-none select-text">
            C：地合いグラフエリア
          </span>
          <span className="font-bold text-[#1C1F22]">
            {axisOverlay
              ? `地合いグラフ（${activeMeta.label}・日単位）＋ ${axisOverlay.stock.name} 株価`
              : `地合いグラフ（${activeMeta.label}・日単位）＋ 株価推移`}
          </span>
          <div
            role="group"
            aria-label="表示する指数を切り替え"
            className="inline-flex items-center rounded-md border border-[#D4CEC0] bg-[#FAF8F4] p-0.5"
          >
            {BENCHMARK_KEYS.map((key) => {
              const selected = activeBenchmark === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setActiveBenchmark(key);
                    setHoverIdx(null);
                  }}
                  aria-pressed={selected}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded transition-colors whitespace-nowrap ${
                    selected
                      ? 'bg-[#254E70] text-white'
                      : 'text-[#5A6068] hover:text-[#1C1F22]'
                  }`}
                >
                  {BENCHMARK_META[key].label}
                </button>
              );
            })}
          </div>
          <span className="inline-flex items-center gap-2 text-[10px] text-[#5A6068]">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2 h-2 rounded-xs bg-[#185B43]" aria-hidden="true" />
              上昇
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2 h-2 rounded-xs bg-[#B84432]" aria-hidden="true" />
              下落
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2 h-2 rounded-xs bg-[#A47A29]" aria-hidden="true" />
              地合い悪化
            </span>
          </span>
          {historyLoading && (
            <span className="inline-flex items-center gap-1 text-[10px] text-[#5A6068]">
              <Loader2 className="w-3 h-3 animate-spin" />
              株価推移を取得中...
            </span>
          )}
        </div>
        {onChangeMarketDropThresholdPct && (
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#5A6068] whitespace-nowrap">
            <span>地合い下げ幅</span>
            <select
              value={marketDropThresholdPct}
              onChange={(e) => onChangeMarketDropThresholdPct(Number(e.target.value))}
              aria-label="地合いグラフ上の下げ幅基準"
              className="px-2 py-0.5 text-[11px] font-bold font-mono bg-white border border-[#D4CEC0] rounded-md text-[#1C1F22] focus:outline-none focus:border-[#A47A29]"
            >
              {MARKET_DROP_THRESHOLD_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === 0 ? 'OFF' : `-${opt}%`}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {!activeQuote ? (
        <div className="rounded-lg border border-[#E7E2D7] bg-[#FAF8F4] p-4 text-xs text-[#6B717A]">
          {priceFeedMode === 'sim'
            ? `擬似相場モード中は外部指数を取得しません。実勢モードに切り替えると${activeMeta.label}の日足推移と選択銘柄の折れ線を表示します。`
            : `${activeMeta.label}データをまだ取得していません。「今すぐ更新」で直近30営業日の日足推移を読み込みます。`}
        </div>
      ) : (
        <div
          className={`rounded-lg border p-3 transition-colors ${
            isLatestDrag
              ? 'border-[#A47A29]/60 bg-[#A47A29]/[0.04]'
              : 'border-[#E7E2D7] bg-[#FAF8F4]'
          }`}
        >
          {/* Live/hover summary row */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-xs font-bold text-[#1C1F22] whitespace-nowrap">
                {activeMeta.label}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                  isLatestDrag
                    ? 'bg-[#A47A29]/15 text-[#8F681D] border border-[#A47A29]/40'
                    : 'bg-[#185B43]/10 text-[#185B43]'
                }`}
              >
                {isLatestDrag ? '地合い悪化中' : '通常判定'}
              </span>
              <span
                className={`text-sm font-mono font-bold tabular-nums ${
                  isDisplayDrag
                    ? 'text-[#8F681D]'
                    : displayNikkeiPct >= 0
                      ? 'text-[#185B43]'
                      : 'text-[#B84432]'
                }`}
              >
                {formatPctLabel(displayNikkeiPct)}
              </span>
              <span className="text-[11px] font-mono text-[#5A6068] tabular-nums">
                {displayNikkeiPrice.toLocaleString('ja-JP', { maximumFractionDigits: 2 })}
                {activeMeta.unit}
              </span>
              {displayDate && (
                <span className="text-[11px] font-mono text-[#8B9097] tabular-nums">
                  ({displayDate})
                </span>
              )}
            </div>

            {/* Selected stock legend chip */}
            <div className="flex flex-wrap items-center gap-1.5">
              {overlaySeries.map((ov) => {
                const hoverPrice =
                  hoverIdx !== null ? ov.alignedPrices[hoverIdx] : ov.stock.currentPrice;
                const displayPrice =
                  typeof hoverPrice === 'number' && Number.isFinite(hoverPrice)
                    ? hoverPrice
                    : ov.stock.currentPrice;
                const hasAvgCost = ov.stock.avgCost > 0;
                const pctColor = ov.stock.isFlaggedStop
                  ? 'text-[#B84432]'
                  : ov.stock.diffPctFromCost >= 0
                    ? 'text-[#185B43]'
                    : 'text-[#B84432]';
                return (
                  <div
                    key={ov.stock.id}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border bg-white border-[#1C1F22]/40 font-bold text-[#1C1F22] text-[11px] whitespace-nowrap"
                  >
                    <span
                      className="inline-block w-3 h-0.5 rounded-full shrink-0"
                      style={{ backgroundColor: ov.color }}
                      aria-hidden="true"
                    />
                    {ov.stock.isFlaggedStop && (
                      <span className="text-[9.5px] font-bold text-[#B84432]">損切</span>
                    )}
                    <span>{ov.stock.name}</span>
                    <span className="font-mono tabular-nums" style={{ color: ov.color }}>
                      {formatYenShort(displayPrice)}
                    </span>
                    {hasAvgCost && (
                      <span className={`text-[10px] font-mono ${pctColor}`}>
                        ({ov.stock.diffPctFromCost >= 0 ? '+' : ''}
                        {(ov.stock.diffPctFromCost * 100).toFixed(1)}%)
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto block cursor-crosshair select-none"
            role="img"
            aria-label={`${activeMeta.label}の日単位騰落率と選択中の銘柄の株価折れ線グラフ`}
            onMouseMove={handlePointerMove}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Market-drag danger zone shading below threshold */}
            {thresholdY !== null && (
              <rect
                x={padLeft}
                y={thresholdY}
                width={plotW}
                height={Math.max(0, padTop + plotH - thresholdY)}
                fill="#A47A29"
                fillOpacity="0.10"
              />
            )}

            {/* Left Y-axis horizontal grid ticks (Nikkei %) */}
            {pctTicks.map((val, idx) => {
              const y = toPctY(val);
              const isZero = Math.abs(val) < 0.001;
              return (
                <g key={idx}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke={isZero ? '#6B717A' : '#E7E2D7'}
                    strokeWidth={isZero ? 1.1 : 1}
                  />
                  <text
                    x={padLeft - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    className="font-mono fill-[#6B717A] text-[10px]"
                  >
                    {val > 0 ? `+${val.toFixed(1)}%` : `${val.toFixed(1)}%`}
                  </text>
                </g>
              );
            })}

            {/* Right Y-axis ticks (selected stop-loss stock price in JPY) */}
            {axisOverlay &&
              rightAxisTicks.map((val, idx) => {
                const spanP = Math.max(1, axisOverlay.maxPrice - axisOverlay.minPrice);
                const y = padTop + plotH - ((val - axisOverlay.minPrice) / spanP) * plotH;
                return (
                  <text
                    key={idx}
                    x={width - padRight + 6}
                    y={y + 3.5}
                    textAnchor="start"
                    className="font-mono text-[10px]"
                    fill={axisOverlay.color}
                  >
                    {Math.round(val).toLocaleString('ja-JP')}円
                  </text>
                );
              })}

            {/* Hover column highlight */}
            {hoverIdx !== null && (
              <rect
                x={padLeft + slotW * hoverIdx}
                y={padTop}
                width={slotW}
                height={plotH}
                fill="#1C1F22"
                fillOpacity="0.06"
              />
            )}

            {/* Nikkei daily bars */}
            {points.map((p, i) => {
              const valPct = p.changePct * 100;
              const isDragDay = thresholdVal !== null && valPct <= thresholdVal;
              const fill = isDragDay ? '#A47A29' : valPct >= 0 ? '#185B43' : '#B84432';
              const yVal = toPctY(valPct);
              const topY = Math.min(zeroY, yVal);
              const barH = Math.max(1.5, Math.abs(zeroY - yVal));
              const isLatest = i === points.length - 1;
              const isHovered = i === hoverIdx;
              return (
                <rect
                  key={`${p.timeLabel}-${i}`}
                  x={barCenterX(i) - barW / 2}
                  y={topY}
                  width={barW}
                  height={barH}
                  rx={Math.min(2, barW / 3)}
                  fill={fill}
                  fillOpacity={hasOverlays ? (isHovered ? 0.85 : 0.42) : isHovered ? 1 : isLatest ? 0.95 : 0.78}
                  stroke={isHovered ? '#1C1F22' : 'none'}
                  strokeWidth={isHovered ? 1 : 0}
                  strokeOpacity={0.4}
                />
              );
            })}

            {/* Market-drop threshold line */}
            {thresholdY !== null && thresholdVal !== null && (
              <g>
                <line
                  x1={padLeft}
                  y1={thresholdY}
                  x2={width - padRight}
                  y2={thresholdY}
                  stroke="#A47A29"
                  strokeWidth="1.4"
                  strokeDasharray="5 3"
                />
                <text
                  x={padLeft + 4}
                  y={Math.min(padTop + plotH - 4, Math.max(padTop + 11, thresholdY - 3))}
                  textAnchor="start"
                  className="fill-[#8F681D] text-[9.5px] font-bold"
                >
                  地合い基準 {thresholdVal}%
                </text>
              </g>
            )}

            {/* Active right-axis stock reference stop-loss & avgCost dashed lines */}
            {axisOverlay &&
              (() => {
                const spanP = Math.max(1, axisOverlay.maxPrice - axisOverlay.minPrice);
                const toPriceY = (price: number) =>
                  padTop + plotH - ((price - axisOverlay.minPrice) / spanP) * plotH;
                const avgY = toPriceY(axisOverlay.stock.avgCost);
                const trigY = toPriceY(axisOverlay.stock.triggerPrice);
                return (
                  <g>
                    {axisOverlay.stock.avgCost > 0 && avgY >= padTop && avgY <= padTop + plotH && (
                      <>
                        <line
                          x1={padLeft}
                          y1={avgY}
                          x2={width - padRight}
                          y2={avgY}
                          stroke={axisOverlay.color}
                          strokeWidth="1"
                          strokeDasharray="2 3"
                          strokeOpacity="0.65"
                        />
                        <text
                          x={width - padRight - 4}
                          y={Math.max(padTop + 10, avgY - 3)}
                          textAnchor="end"
                          fill={axisOverlay.color}
                          className="text-[9.5px] font-bold"
                        >
                          {axisOverlay.stock.isHeld ? '取得単価' : '設定単価'}{' '}
                          {formatYenShort(axisOverlay.stock.avgCost)}
                        </text>
                      </>
                    )}
                    {axisOverlay.stock.triggerPrice > 0 &&
                      trigY >= padTop &&
                      trigY <= padTop + plotH && (
                        <>
                          <line
                            x1={padLeft}
                            y1={trigY}
                            x2={width - padRight}
                            y2={trigY}
                            stroke="#B84432"
                            strokeWidth="1.1"
                            strokeDasharray="4 3"
                            strokeOpacity="0.8"
                          />
                          <text
                            x={width - padRight - 4}
                            y={Math.min(padTop + plotH - 3, trigY + 11)}
                            textAnchor="end"
                            className="fill-[#B84432] text-[9.5px] font-bold"
                          >
                            損切り目安 {formatYenShort(axisOverlay.stock.triggerPrice)}
                          </text>
                        </>
                      )}
                  </g>
                );
              })()}

            {/* Overlaid stock price polylines (secondary flagged first, active axis stock on top) */}
            {[...overlaySeries]
              .sort((a, b) =>
                a.stock.id === axisOverlay?.stock.id
                  ? 1
                  : b.stock.id === axisOverlay?.stock.id
                    ? -1
                    : 0
              )
              .map((ov) => {
                const isAxis = ov.stock.id === axisOverlay?.stock.id;
                const spanP = Math.max(1, ov.maxPrice - ov.minPrice);
                const toPriceY = (price: number) =>
                  padTop + plotH - ((price - ov.minPrice) / spanP) * plotH;

                const segments: string[] = [];
                let currentSeg: string[] = [];
                ov.alignedPrices.forEach((price, i) => {
                  if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
                    currentSeg.push(`${barCenterX(i).toFixed(1)},${toPriceY(price).toFixed(1)}`);
                  } else if (currentSeg.length > 0) {
                    segments.push(currentSeg.join(' '));
                    currentSeg = [];
                  }
                });
                if (currentSeg.length > 0) segments.push(currentSeg.join(' '));

                const lastValidIdx = (() => {
                  for (let i = ov.alignedPrices.length - 1; i >= 0; i--) {
                    const v = ov.alignedPrices[i];
                    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return i;
                  }
                  return -1;
                })();

                const hoverPrice = hoverIdx !== null ? ov.alignedPrices[hoverIdx] : null;

                return (
                  <g key={ov.stock.id} opacity={isAxis ? 1 : 0.72}>
                    {/* Subtle white halo behind polyline so it reads clearly over bars */}
                    {segments.map((pts, sIdx) => (
                      <polyline
                        key={`halo-${sIdx}`}
                        fill="none"
                        stroke="#FAF8F4"
                        strokeWidth={isAxis ? '4.8' : '3.6'}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeOpacity="0.9"
                        points={pts}
                      />
                    ))}
                    {segments.map((pts, sIdx) => (
                      <polyline
                        key={`line-${sIdx}`}
                        fill="none"
                        stroke={ov.color}
                        strokeWidth={isAxis ? '2.6' : '1.8'}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={pts}
                      />
                    ))}
                    {lastValidIdx >= 0 && (
                      <circle
                        cx={barCenterX(lastValidIdx)}
                        cy={toPriceY(ov.alignedPrices[lastValidIdx]!)}
                        r={isAxis ? '4' : '3'}
                        fill={ov.color}
                        stroke="#FFFFFF"
                        strokeWidth="1.5"
                      />
                    )}
                    {hoverIdx !== null &&
                      typeof hoverPrice === 'number' &&
                      Number.isFinite(hoverPrice) &&
                      hoverPrice > 0 && (
                        <circle
                          cx={barCenterX(hoverIdx)}
                          cy={toPriceY(hoverPrice)}
                          r={isAxis ? '4.6' : '3.6'}
                          fill="#FFFFFF"
                          stroke={ov.color}
                          strokeWidth={isAxis ? '2.4' : '2'}
                        />
                      )}
                  </g>
                );
              })}

            {/* Axis corner labels */}
            <text x={padLeft} y={padTop - 6} className="fill-[#6B717A] text-[9.5px]">
              左軸: {activeMeta.label} 前日比(%)
            </text>
            {axisOverlay && (
              <text
                x={width - padRight}
                y={padTop - 6}
                textAnchor="end"
                fill={axisOverlay.color}
                className="text-[9.5px] font-bold"
              >
                右軸: {axisOverlay.stock.name} 株価(円)
              </text>
            )}

            {/* X axis date labels */}
            {labelIndices.map((idx) => (
              <text
                key={idx}
                x={barCenterX(idx)}
                y={height - 7}
                textAnchor={idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'}
                className="fill-[#6B717A] text-[10px] font-mono"
              >
                {points[idx]?.timeLabel ?? ''}
              </text>
            ))}
          </svg>

          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#6B717A]">
            <span>
              {isLegacyIntraday
                ? '※ 旧形式（時刻）のデータです。「今すぐ更新」で日足データに切り替わります。'
                : points.length <= 1
                  ? '※ 「今すぐ更新」で直近30営業日の日足データを取得します。'
                  : overlaySeries.length === 0
                    ? `直近 ${points.length} 営業日（${activeMeta.label}の前日比騰落率）`
                    : `直近 ${points.length} 営業日 · ${activeMeta.label}（棒）と ${overlaySeries[0].stock.name} の株価（折れ線）`}
            </span>
            {thresholdVal !== null && !isLegacyIntraday && points.length > 1 && (
              <span className="font-mono">
                地合い悪化{' '}
                <strong className={dragDayCount > 0 ? 'text-[#8F681D]' : 'text-[#1C1F22]'}>
                  {dragDayCount}/{points.length}日
                </strong>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
