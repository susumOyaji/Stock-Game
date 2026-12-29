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

  const safeHistory = history.filter((v) => typeof v === 'number' && Number.isFinite(v));

  if (safeHistory.length < 2) {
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

  const hasBreakEven = typeof breakEvenPrice === 'number' && Number.isFinite(breakEvenPrice) && breakEvenPrice > 0;
  const vals = hasBreakEven ? [...safeHistory, breakEvenPrice] : safeHistory;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(1, max - min);
  const pad = 4;

  const toY = (val: number) => height - pad - ((val - min) / span) * (height - pad * 2);

  const points = safeHistory.map((val, idx) => {
    const x = (idx / (safeHistory.length - 1)) * width;
    const y = toY(val);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const lastPoint = points[points.length - 1].split(',');
  const beY = hasBreakEven ? toY(breakEvenPrice) : null;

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
