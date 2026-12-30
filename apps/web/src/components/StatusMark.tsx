/**
 * Pure-CSS SVG status mark adapted from React Bits StatusMark.tsx
 * (DavidHDev/react-bits, blob a33dce011b08e40c99b226d86695a686cb552ee8,
 * MIT + Commons Clause v1.0). Zero JS animation engine, zero rAF loops.
 */
export type StatusMarkState = 'pending' | 'done' | 'failed';

const CHECK_PATH = 'M7.5 12.25 10.5 15.25 16.75 8.75';
const CROSS_PATH = 'M8.5 8.5 15.5 15.5M15.5 8.5 8.5 15.5';

export function StatusMark({
  status,
  size = 24,
  strokeWidth = 2,
  label,
  className = '',
}: {
  status: StatusMarkState;
  size?: number;
  strokeWidth?: number;
  label?: string;
  className?: string;
}) {
  const colorVar =
    status === 'done'
      ? 'var(--ready-ink)'
      : status === 'failed'
        ? 'var(--danger-ink)'
        : 'var(--ink-3)';
  const r = 10 - strokeWidth / 2;

  return (
    <svg
      className={`lp-status-mark shrink-0 overflow-visible ${className}`}
      data-status={status}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ color: colorVar }}
    >
      <circle
        className="lp-status-mark-ring"
        cx="12"
        cy="12"
        r={r}
        stroke="currentColor"
        strokeWidth={strokeWidth}
        fill="currentColor"
      />
      {status === 'done' && (
        <path
          className="lp-status-mark-glyph"
          d={CHECK_PATH}
          pathLength={1}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {status === 'failed' && (
        <path
          className="lp-status-mark-glyph"
          d={CROSS_PATH}
          pathLength={1}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}
