/**
 * Reusable Apollo motion tokens and lifecycle helpers.
 * Zero external dependencies. Keep operational screens free of ambient loops;
 * reserve ambient canvas motion for entry surfaces such as /sign-in.
 */

export const MOTION_DURATION = {
  /** Micro hover, press, and toggle feedback (ms). */
  micro: 120,
  /** Standard state and reveal transitions (ms). */
  standard: 180,
  /** Emphasized component transitions (ms). */
  emphasis: 280,
  /** Initial ambient horizon settle (< 5s per accessibility guidance). */
  ambientIntro: 4200,
  /** Brief pointer-triggered horizon response before returning to rest. */
  ambientInteract: 1350,
  /** Focus or hover emphasis on primary authentication action. */
  ambientFocus: 1450,
  /** Brief touch-triggered ambient response on mobile devices. */
  ambientTouch: 900,
} as const;

export const MOTION_EASE = {
  productive: 'cubic-bezier(0.2, 0, 0.38, 0.9)',
  settle: 'cubic-bezier(0.16, 1, 0.3, 1)',
} as const;

/** Adaptive ~30 FPS cap for non-critical ambient background rendering. */
export const AMBIENT_FRAME_MS = 33;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isConstrainedDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const cores = navigator.hardwareConcurrency;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return (typeof cores === 'number' && cores > 0 && cores <= 2) ||
    (typeof memory === 'number' && memory > 0 && memory <= 2);
}

export function clamp(n: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, n));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const v = clamp((x - edge0) / (edge1 - edge0));
  return v * v * (3 - 2 * v);
}
