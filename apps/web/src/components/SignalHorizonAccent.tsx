/**
 * Pure static ordered-dither horizon accent for the authenticated arrival header.
 * Zero JavaScript animation, zero requestAnimationFrame loops, theme-aware via CSS vars.
 */
const HORIZON_PIXELS: ReadonlyArray<{ x: number; y: number; tone: 'gold' | 'navy'; o: number }> = [
  // Bottom row (row 0, y=96)
  { x: 240, y: 96, tone: 'navy', o: 0.05 },
  { x: 252, y: 96, tone: 'navy', o: 0.06 },
  { x: 264, y: 96, tone: 'gold', o: 0.14 },
  { x: 276, y: 96, tone: 'navy', o: 0.08 },
  { x: 288, y: 96, tone: 'navy', o: 0.10 },
  { x: 300, y: 96, tone: 'gold', o: 0.18 },
  { x: 312, y: 96, tone: 'navy', o: 0.12 },
  { x: 324, y: 96, tone: 'navy', o: 0.16 },
  { x: 336, y: 96, tone: 'gold', o: 0.24 },
  { x: 348, y: 96, tone: 'navy', o: 0.18 },
  { x: 360, y: 96, tone: 'gold', o: 0.30 },
  { x: 372, y: 96, tone: 'gold', o: 0.36 },
  { x: 384, y: 96, tone: 'gold', o: 0.44 },
  { x: 396, y: 96, tone: 'gold', o: 0.50 },
  { x: 408, y: 96, tone: 'gold', o: 0.56 },
  // Row 1 (y=84)
  { x: 276, y: 84, tone: 'navy', o: 0.05 },
  { x: 300, y: 84, tone: 'navy', o: 0.07 },
  { x: 312, y: 84, tone: 'gold', o: 0.12 },
  { x: 324, y: 84, tone: 'navy', o: 0.10 },
  { x: 336, y: 84, tone: 'navy', o: 0.13 },
  { x: 348, y: 84, tone: 'gold', o: 0.20 },
  { x: 360, y: 84, tone: 'navy', o: 0.16 },
  { x: 372, y: 84, tone: 'gold', o: 0.26 },
  { x: 384, y: 84, tone: 'navy', o: 0.20 },
  { x: 396, y: 84, tone: 'gold', o: 0.34 },
  { x: 408, y: 84, tone: 'gold', o: 0.42 },
  // Row 2 (y=72)
  { x: 324, y: 72, tone: 'navy', o: 0.06 },
  { x: 336, y: 72, tone: 'navy', o: 0.08 },
  { x: 360, y: 72, tone: 'gold', o: 0.15 },
  { x: 372, y: 72, tone: 'navy', o: 0.12 },
  { x: 384, y: 72, tone: 'gold', o: 0.20 },
  { x: 396, y: 72, tone: 'navy', o: 0.17 },
  { x: 408, y: 72, tone: 'gold', o: 0.28 },
  // Row 3 (y=60)
  { x: 348, y: 60, tone: 'navy', o: 0.06 },
  { x: 372, y: 60, tone: 'gold', o: 0.12 },
  { x: 384, y: 60, tone: 'navy', o: 0.10 },
  { x: 396, y: 60, tone: 'navy', o: 0.13 },
  { x: 408, y: 60, tone: 'navy', o: 0.18 },
  // Row 4 (y=48)
  { x: 384, y: 48, tone: 'navy', o: 0.06 },
  { x: 396, y: 48, tone: 'gold', o: 0.10 },
  { x: 408, y: 48, tone: 'navy', o: 0.12 },
  // Row 5 (y=36)
  { x: 408, y: 36, tone: 'navy', o: 0.07 },
  { x: 396, y: 36, tone: 'navy', o: 0.04 },
];

export function SignalHorizonAccent() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 420 108"
      className="lp-horizon-accent pointer-events-none hidden select-none sm:block"
      fill="none"
    >
      {HORIZON_PIXELS.map((p, idx) => (
        <rect
          key={idx}
          x={p.x}
          y={p.y}
          width={9}
          height={9}
          rx={1}
          fill={p.tone === 'gold' ? 'var(--accent-pixel-gold)' : 'var(--accent-pixel-navy)'}
          fillOpacity={p.o}
        />
      ))}
    </svg>
  );
}
