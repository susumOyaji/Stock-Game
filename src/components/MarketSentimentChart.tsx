import { useEffect, useMemo, useState } from 'react';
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
  marketDropThresholdPct: number;
  onChangeMarketDropThresholdPct?: (pct: number) => void;
  priceFeedMode: 'yahoo' | 'sim';
}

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
  marketDropThresholdPct,
  onChangeMarketDropThresholdPct,
  priceFeedMode,
}: MarketSentimentChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [activeAxisStockId, setActiveAxisStockId] = useState<string>('');
  const [stockHistories, setStockHistories] = useState<Record<string, StockDailyHistoryPayload>>({});
  const [historyLoading, setHistoryLoading] = useState(false);

  const nikkei = benchmarks?.nikkei;
  const { points, isLegacyIntraday } = useMemo(() => buildDailyHistory(nikkei), [nikkei]);

  const flaggedKey = useMemo(
    () => flaggedStocks.map((s) => `${s.id}:${s.ticker}`).join('|'),
    [flaggedStocks]
  );

  // Keep right-axis stock selection valid when flagged list changes
  useEffect(() => {
    if (flaggedStocks.length === 0) {
      if (activeAxisStockId !== '') setActiveAxisStockId('');
      return;
    }
    if (!flaggedStocks.some((s) => s.id === activeAxisStockId)) {
      setActiveAxisStockId(flaggedStocks[0].id);
    }
  }, [flaggedStocks, activeAxisStockId]);

  // Fetch 2-month daily closing prices for newly flagged stop-loss stocks
  useEffect(() => {
    if (priceFeedMode === 'sim' || flaggedStocks.length === 0) return;
    const missing = flaggedStocks.filter((s) => !stockHistories[s.id]);
    if (missing.length === 0) return;

    let cancelled = false;
    setHistoryLoading(true);
    fetch('/api/stock-daily-history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stocks: missing.map((s) => ({ id: s.id, ticker: s.ticker })),
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { histories?: Record<string, StockDailyHistoryPayload> } | null) => {
        if (cancelled || !data?.histories) return;
        setStockHistories((prev) => ({ ...prev, ...data.histories }));
      })
      .catch(() => {
        // Non-fatal: latest dot still plots even if daily history fetch fails
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [flaggedKey, priceFeedMode]);

  const dateLabels = useMemo(() => points.map((p) => p.timeLabel), [points]);

  const overlaySeries = useMemo(
    () =>
      flaggedStocks.map((stock, idx) => {
        const color = LINE_PALETTE[idx % LINE_PALETTE.length];
        const alignedPrices = alignStockSeriesToDates(
          dateLabels,
          stockHistories[stock.id]?.points,
          stock.currentPrice
        );
        const validPrices = alignedPrices.filter(
          (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
        );
        const refVals =
          flaggedStocks.length === 1
            ? [...validPrices, stock.avgCost, stock.triggerPrice].filter(
                (v) => Number.isFinite(v) && v > 0
              )
            : validPrices;
        const rawMin = refVals.length > 0 ? Math.min(...refVals) : stock.currentPrice * 0.9;
        const rawMax = refVals.length > 0 ? Math.max(...refVals) : stock.currentPrice * 1.1;
        const margin = Math.max(20, (rawMax - rawMin) * 0.14);
        return {
          stock,
          color,
          alignedPrices,
          minPrice: Math.max(1, rawMin - margin),
          maxPrice: rawMax + margin,
        };
      }),
    [flaggedStocks, dateLabels, stockHistories]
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
    nikkei !== undefined && thresholdVal !== null && nikkei.changePct * 100 <= thresholdVal;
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
  const displayNikkeiPct = activePoint ? activePoint.changePct : nikkei?.changePct ?? 0;
  const displayNikkeiPrice = activePoint ? activePoint.price : nikkei?.price ?? 0;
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
          <span className="font-bold text-[#1C1F22]">
            地合いグラフ（日経平均・日単位）＋ 損切り対象銘柄の株価
          </span>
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

      {!nikkei ? (
        <div className="rounded-lg border border-[#E7E2D7] bg-[#FAF8F4] p-4 text-xs text-[#6B717A]">
          {priceFeedMode === 'sim'
            ? '擬似相場モード中は外部指数を取得しません。実勢モードに切り替えると日経平均の日足推移と損切り対象銘柄の折れ線を表示します。'
            : '日経平均データをまだ取得していません。「今すぐ更新」で直近30営業日の日足推移を読み込みます。'}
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
              <span className="text-xs font-bold text-[#1C1F22] whitespace-nowrap">日経平均</span>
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
                {displayNikkeiPrice.toLocaleString('ja-JP', { maximumFractionDigits: 2 })}円
              </span>
              {displayDate && (
                <span className="text-[11px] font-mono text-[#8B9097] tabular-nums">
                  ({displayDate})
                </span>
              )}
            </div>

            {/* Flagged stock legend chips (click to switch right Y-axis when multiple) */}
            <div className="flex flex-wrap items-center gap-1.5">
              {overlaySeries.map((ov) => {
                const isSelectedAxis = axisOverlay?.stock.id === ov.stock.id;
                const hoverPrice =
                  hoverIdx !== null ? ov.alignedPrices[hoverIdx] : ov.stock.currentPrice;
                const displayPrice =
                  typeof hoverPrice === 'number' && Number.isFinite(hoverPrice)
                    ? hoverPrice
                    : ov.stock.currentPrice;
                return (
                  <button
                    key={ov.stock.id}
                    type="button"
                    onClick={() => setActiveAxisStockId(ov.stock.id)}
                    title="クリックすると右軸の株価目盛りをこの銘柄に切り替えます"
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] transition-colors whitespace-nowrap ${
                      isSelectedAxis
                        ? 'bg-white border-[#1C1F22]/40 font-bold text-[#1C1F22]'
                        : 'bg-white/60 border-[#D4CEC0] text-[#4E545C] hover:bg-white'
                    }`}
                  >
                    <span
                      className="inline-block w-3 h-0.5 rounded-full shrink-0"
                      style={{ backgroundColor: ov.color }}
                      aria-hidden="true"
                    />
                    <span>{ov.stock.name}</span>
                    <span className="font-mono tabular-nums" style={{ color: ov.color }}>
                      {formatYenShort(displayPrice)}
                    </span>
                    <span className="text-[10px] font-mono text-[#B84432]">
                      ({(ov.stock.diffPctFromCost * 100).toFixed(1)}%)
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto block cursor-crosshair select-none"
            role="img"
            aria-label="日経平均の日単位騰落率と損切り対象銘柄の株価折れ線グラフ"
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

            {/* Single-stock reference stop-loss & avgCost dashed lines on right axis */}
            {overlaySeries.length === 1 &&
              axisOverlay &&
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

            {/* Overlaid stop-loss stock price polylines */}
            {overlaySeries.map((ov) => {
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
                <g key={ov.stock.id}>
                  {/* Subtle white halo behind polyline so it reads clearly over bars */}
                  {segments.map((pts, sIdx) => (
                    <polyline
                      key={`halo-${sIdx}`}
                      fill="none"
                      stroke="#FAF8F4"
                      strokeWidth="4.4"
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
                      strokeWidth="2.3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={pts}
                    />
                  ))}
                  {lastValidIdx >= 0 && (
                    <circle
                      cx={barCenterX(lastValidIdx)}
                      cy={toPriceY(ov.alignedPrices[lastValidIdx]!)}
                      r="3.8"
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
                        r="4.5"
                        fill="#FFFFFF"
                        stroke={ov.color}
                        strokeWidth="2.4"
                      />
                    )}
                </g>
              );
            })}

            {/* Axis corner labels */}
            <text x={padLeft} y={padTop - 6} className="fill-[#6B717A] text-[9.5px]">
              左軸: 日経平均 前日比(%)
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
                    ? `直近 ${points.length} 営業日（日経平均の前日比騰落率） · 現在、損切り対象銘柄はありません`
                    : `直近 ${points.length} 営業日 · 日経平均（棒）と損切り対象 ${overlaySeries.length}銘柄の株価（折れ線）`}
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
