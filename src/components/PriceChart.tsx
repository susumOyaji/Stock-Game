interface SparklineProps {
  history: number[];
  isPositive: boolean;
  height?: number;
  breakEvenPrice?: number;
}

export function MiniSparkline({
  history,
  isPositive,
  height = 30,
  breakEvenPrice,
}: SparklineProps) {
  const width = 100;
  const stroke = isPositive ? '#185B43' : '#B84432';

  if (history.length < 2) {
    return (
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }} aria-hidden="true">
        <line
          x1="0"
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="#CFC8B8"
          strokeWidth="1.5"
          strokeDasharray="3 3"
        />
      </svg>
    );
  }

  const vals = breakEvenPrice && breakEvenPrice > 0 ? [...history, breakEvenPrice] : history;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(1, max - min);
  const pad = 4;

  const toY = (val: number) => height - pad - ((val - min) / span) * (height - pad * 2);

  const points = history.map((val, idx) => {
    const x = (idx / (history.length - 1)) * width;
    const y = toY(val);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const lastPoint = points[points.length - 1].split(',');
  const beY = breakEvenPrice && breakEvenPrice > 0 ? toY(breakEvenPrice) : null;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }} aria-hidden="true">
      {beY !== null && (
        <line
          x1="0"
          y1={beY}
          x2={width}
          y2={beY}
          stroke="#A47A29"
          strokeWidth="1.2"
          strokeDasharray="3 2"
        />
      )}
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points.join(' ')}
      />
      <circle cx={lastPoint[0]} cy={lastPoint[1]} r="2.6" fill={stroke} />
    </svg>
  );
}

interface PriceChartProps {
  history: number[];
  avgCost: number;
  avgCostUsd?: number | null;
  stopLossPrice?: number | null;
  stopLossPct?: number;
  stopLossUsd?: number | null;
  basePrice: number;
  stockName: string;
  isRealtime?: boolean;
  totalTicks?: number;
}

export function PriceChart({
  history,
  avgCost,
  avgCostUsd,
  stopLossPrice,
  stopLossPct,
  stopLossUsd,
  basePrice,
  stockName,
  isRealtime = false,
  totalTicks = 0,
}: PriceChartProps) {
  const width = 560;
  const height = 205;
  const padLeft = 60;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const hasPosition = avgCost > 0;
  const hasStopLoss = hasPosition && stopLossPrice != null && stopLossPrice > 0;

  const refValues = [
    ...history,
    basePrice,
    ...(hasPosition ? [avgCost] : []),
    ...(hasStopLoss ? [stopLossPrice] : []),
  ];

  const rawMin = Math.min(...refValues);
  const rawMax = Math.max(...refValues);
  const margin = Math.max(200, (rawMax - rawMin) * 0.18);
  const minVal = Math.max(100, rawMin - margin);
  const maxVal = rawMax + margin;
  const span = Math.max(1, maxVal - minVal);

  const toX = (idx: number) =>
    history.length <= 1 ? padLeft + plotW / 2 : padLeft + (idx / (history.length - 1)) * plotW;
  const toY = (val: number) => padTop + plotH - ((val - minVal) / span) * plotH;

  const lastPrice = history[history.length - 1];
  const isUp = hasPosition ? lastPrice >= avgCost : lastPrice >= basePrice;
  const lineColor = isUp ? '#185B43' : '#B84432';
  const fillId = `price-fill-${isUp ? 'up' : 'down'}`;

  const polylinePts = history.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');
  const areaPath =
    history.length >= 2
      ? `M ${toX(0).toFixed(1)},${(padTop + plotH).toFixed(1)} L ${history
          .map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`)
          .join(' L ')} L ${toX(history.length - 1).toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
      : '';

  const gridLevels = [minVal + span * 0.1, minVal + span * 0.5, minVal + span * 0.9];
  const startSec = Math.max(0, totalTicks - history.length + 1);
  const xStartLabel = isRealtime ? `${startSec}秒` : 'T1';
  const xEndLabel = isRealtime ? `${totalTicks}秒` : `T${history.length}`;

  const breakEvenY = hasPosition ? toY(avgCost) : null;
  const stopLossY = hasStopLoss ? toY(stopLossPrice) : null;

  return (
    <div className="w-full overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`${stockName} の株価推移チャートと損益分岐ライン`}
      >
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={lineColor} stopOpacity="0.14" />
            <stop offset="100%" stopColor={lineColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Profit / Loss zone shading relative to break-even */}
        {breakEvenY !== null && (
          <>
            <rect
              x={padLeft}
              y={padTop}
              width={plotW}
              height={Math.max(0, breakEvenY - padTop)}
              fill="#185B43"
              fillOpacity="0.05"
            />
            <rect
              x={padLeft}
              y={breakEvenY}
              width={plotW}
              height={Math.max(0, padTop + plotH - breakEvenY)}
              fill="#B84432"
              fillOpacity="0.05"
            />
          </>
        )}

        {gridLevels.map((val, idx) => {
          const y = toY(val);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#E7E2D7"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                className="font-mono fill-[#6B717A] text-[10px]"
              >
                {Math.round(val).toLocaleString('ja-JP')}
              </text>
            </g>
          );
        })}

        {/* Main break-even line (avgCost) */}
        {breakEvenY !== null && (
          <g>
            <line
              x1={padLeft}
              y1={breakEvenY}
              x2={width - padRight}
              y2={breakEvenY}
              stroke="#A47A29"
              strokeWidth="1.8"
              strokeDasharray="6 4"
            />
            <text
              x={padLeft + 6}
              y={Math.max(padTop + 11, breakEvenY - 5)}
              textAnchor="start"
              className="fill-[#8F681D] text-[10px] font-bold"
            >
              損益分岐 {Math.round(avgCost).toLocaleString('ja-JP')}円
              {avgCostUsd != null && avgCostUsd > 0
                ? ` ($${avgCostUsd.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })})`
                : ''}
            </text>
            <text
              x={width - padRight - 4}
              y={padTop + 12}
              textAnchor="end"
              className="fill-[#185B43] text-[9px] font-medium"
            >
              利益ゾーン
            </text>
            <text
              x={width - padRight - 4}
              y={padTop + plotH - 6}
              textAnchor="end"
              className="fill-[#B84432] text-[9px] font-medium"
            >
              損失ゾーン
            </text>
          </g>
        )}

        {/* Stop-loss line */}
        {stopLossY !== null && hasStopLoss && (
          <g>
            <line
              x1={padLeft}
              y1={stopLossY}
              x2={width - padRight}
              y2={stopLossY}
              stroke="#B84432"
              strokeWidth="1.4"
              strokeDasharray="4 3"
              strokeOpacity="0.85"
            />
            <text
              x={padLeft + 6}
              y={Math.min(padTop + plotH - 4, stopLossY + 12)}
              textAnchor="start"
              className="fill-[#B84432] text-[9.5px] font-bold"
            >
              損切り{stopLossPct ? `(-${stopLossPct}%)` : ''} {Math.round(stopLossPrice).toLocaleString('ja-JP')}円
              {stopLossUsd != null && stopLossUsd > 0
                ? ` ($${stopLossUsd.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })})`
                : ''}
            </text>
          </g>
        )}

        {history.length === 1 && (
          <>
            <line
              x1={padLeft}
              y1={toY(history[0])}
              x2={width - padRight}
              y2={toY(history[0])}
              stroke={lineColor}
              strokeWidth="1.5"
              strokeDasharray="4 4"
              strokeOpacity="0.5"
            />
            <circle cx={toX(0)} cy={toY(history[0])} r="4.5" fill={lineColor} />
          </>
        )}

        {history.length >= 2 && (
          <>
            <path d={areaPath} fill={`url(#${fillId})`} />
            <polyline
              fill="none"
              stroke={lineColor}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePts}
            />
            {history.map((v, i) => (
              <circle
                key={i}
                cx={toX(i)}
                cy={toY(v)}
                r={i === history.length - 1 ? 4.4 : history.length > 20 ? 0 : 2.5}
                fill={i === history.length - 1 ? lineColor : '#FFFFFF'}
                stroke={lineColor}
                strokeWidth="2"
              />
            ))}
          </>
        )}

        <text x={padLeft} y={height - 6} className="fill-[#6B717A] text-[10px] font-mono">
          {xStartLabel}
        </text>
        {history.length > 1 && (
          <text
            x={width - padRight}
            y={height - 6}
            textAnchor="end"
            className="fill-[#6B717A] text-[10px] font-mono"
          >
            {xEndLabel}
          </text>
        )}
      </svg>
    </div>
  );
}
