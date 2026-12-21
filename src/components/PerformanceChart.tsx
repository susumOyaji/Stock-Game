interface PerformanceChartProps {
  assetHistory: number[];
  benchmarkHistory: number[];
  initialCash: number;
  isRealtime?: boolean;
}

export function PerformanceChart({
  assetHistory,
  benchmarkHistory,
  initialCash,
  isRealtime = false,
}: PerformanceChartProps) {
  const width = 680;
  const height = 240;
  const padLeft = 72;
  const padRight = 24;
  const padTop = 20;
  const padBottom = 32;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const cashRate = isRealtime ? 1.0007 : 1.002;
  const cashHistory = assetHistory.map((_, idx) => Math.round(initialCash * Math.pow(cashRate, idx)));
  const allVals = [...assetHistory, ...benchmarkHistory, ...cashHistory];
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const margin = Math.max(40000, (rawMax - rawMin) * 0.14);
  const minVal = rawMin - margin;
  const maxVal = rawMax + margin;
  const span = Math.max(1, maxVal - minVal);

  const count = Math.max(2, assetHistory.length);
  const toX = (idx: number) => padLeft + (idx / (count - 1)) * plotW;
  const toY = (val: number) => padTop + plotH - ((val - minVal) / span) * plotH;

  const pathFor = (arr: number[]) =>
    arr.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');

  const ticks = [minVal + span * 0.1, minVal + span * 0.5, minVal + span * 0.9];

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-3 text-xs text-[#5A6068]">
        <div className="flex items-center gap-2">
          <span className="inline-block w-4 h-0.5 bg-[#185B43]" aria-hidden="true" />
          <span className="font-medium text-[#1C1F22]">あなたの総資産</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block w-4 h-0.5 bg-[#A47A29]" aria-hidden="true" />
          <span>市場平均（ベンチマーク）</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block w-4 h-0.5 border-t border-dashed border-[#8B9097]" aria-hidden="true" />
          <span>現金のまま</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label="総資産と市場平均・現金のみの推移比較チャート"
      >
        {ticks.map((val, idx) => (
          <g key={idx}>
            <line
              x1={padLeft}
              y1={toY(val)}
              x2={width - padRight}
              y2={toY(val)}
              stroke="#E7E2D7"
              strokeWidth="1"
            />
            <text
              x={padLeft - 10}
              y={toY(val) + 4}
              textAnchor="end"
              className="font-mono fill-[#6B717A] text-[10px]"
            >
              {Math.round(val / 10000).toLocaleString('ja-JP')}万円
            </text>
          </g>
        ))}

        {/* Explicit principal break-even baseline */}
        <g>
          <line
            x1={padLeft}
            y1={toY(initialCash)}
            x2={width - padRight}
            y2={toY(initialCash)}
            stroke="#1C1F22"
            strokeWidth="1.2"
            strokeDasharray="3 3"
            strokeOpacity="0.45"
          />
          <text
            x={padLeft + 6}
            y={toY(initialCash) - 5}
            textAnchor="start"
            className="fill-[#1C1F22] text-[10px] font-bold"
            fillOpacity="0.72"
          >
            損益分岐（元本 {Math.round(initialCash / 10000).toLocaleString('ja-JP')}万円）
          </text>
        </g>

        <polyline
          fill="none"
          stroke="#8B9097"
          strokeWidth="1.5"
          strokeDasharray="5 4"
          points={pathFor(cashHistory)}
        />
        <polyline
          fill="none"
          stroke="#A47A29"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={pathFor(benchmarkHistory)}
        />
        <polyline
          fill="none"
          stroke="#185B43"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={pathFor(assetHistory)}
        />

        {assetHistory.map((v, i) => (
          <circle
            key={i}
            cx={toX(i)}
            cy={toY(v)}
            r={i === assetHistory.length - 1 ? 4.5 : assetHistory.length > 20 ? 0 : 2.5}
            fill="#185B43"
          />
        ))}

        <text x={padLeft} y={height - 8} className="font-mono fill-[#6B717A] text-[10px]">
          直近推移
        </text>
        <text
          x={padLeft + plotW / 2}
          y={height - 8}
          textAnchor="middle"
          className="font-mono fill-[#6B717A] text-[10px]"
        >
          中間地点
        </text>
        <text
          x={width - padRight}
          y={height - 8}
          textAnchor="end"
          className="font-mono fill-[#6B717A] text-[10px]"
        >
          レポート時点
        </text>
      </svg>
    </div>
  );
}
