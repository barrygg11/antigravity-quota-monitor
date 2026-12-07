import type { QuotaHealthLevel } from '../../../src/core/types';

interface SparklineProps {
  points: number[];
  health: QuotaHealthLevel;
  width?: number;
  height?: number;
}

export function Sparkline({ points, health, width = 88, height = 22 }: SparklineProps) {
  if (points.length < 2) {
    return null;
  }

  const stroke =
    health === 'healthy'
      ? 'var(--status-healthy)'
      : health === 'warning'
        ? 'var(--status-warning)'
        : 'var(--status-critical)';

  const stepX = width / Math.max(1, points.length - 1);
  const coords = points.map((pct, i) => {
    const x = i * stepX;
    const clamped = Math.max(0, Math.min(100, pct));
    const y = height - (clamped / 100) * (height - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Quota trend from ${points[0]}% to ${points[points.length - 1]}%`}
    >
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(' ')}
      />
    </svg>
  );
}
