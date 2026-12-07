import type { QuotaHealthLevel } from '../../../src/core/types';

interface ArcReading {
  remainingPercentage: number;
  level: QuotaHealthLevel;
}

interface WeeklyArcReading extends ArcReading {
  label: string;
  resetLabel: string;
}

interface QuotaDialProps {
  outer: ArcReading;
  inner?: WeeklyArcReading;
  remainingPercentage: number;
  availableLabel: string;
}

// Both paths sweep 270° around (106, 104). The larger inner radius leaves the readout clear.
const OUTER_PATH = 'M 38.12 171.88 A 96 96 0 1 1 173.88 171.88';
const INNER_PATH = 'M 50.14 159.86 A 79 79 0 1 1 161.86 159.86';

function QuotaArc({ reading, position }: { reading: ArcReading; position: 'outer' | 'inner' }) {
  const path = position === 'outer' ? OUTER_PATH : INNER_PATH;
  const percentage = reading.remainingPercentage;

  return (
    <g className={`quota-arc quota-arc-${position}`}>
      <path className="quota-arc-track" d={path} />
      {percentage > 0 && (
        <path
          className={`quota-arc-reading quota-mark ${reading.level}`}
          d={path}
          pathLength={100}
          stroke-dasharray={percentage < 100 ? `${percentage} 100` : undefined}
        />
      )}
    </g>
  );
}

export function QuotaDial({ outer, inner, remainingPercentage, availableLabel }: QuotaDialProps) {
  return (
    <div className="quota-dial">
      <div className="quota-dial-chart">
        <svg viewBox="0 0 212 182" aria-hidden="true" focusable="false">
          <QuotaArc reading={outer} position="outer" />
          {inner && <QuotaArc reading={inner} position="inner" />}
        </svg>
        <div className="quota-dial-label">
          <strong className="tabular">{remainingPercentage}<span>%</span></strong>
          <span>{availableLabel}</span>
        </div>
      </div>
      {inner && (
        <div className="quota-dial-weekly tabular">
          <div className={`quota-dial-weekly-value quota-mark ${inner.level}`}>
            <span className="arc-key-mark" aria-hidden="true" />
            <span>{inner.label}</span>
            <strong>{inner.remainingPercentage}%</strong>
          </div>
          <span className="quota-dial-weekly-reset">{inner.resetLabel}</span>
        </div>
      )}
    </div>
  );
}
