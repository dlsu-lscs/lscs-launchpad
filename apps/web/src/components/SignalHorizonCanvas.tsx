'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import {
  AMBIENT_FRAME_MS,
  MOTION_DURATION,
  clamp,
  isConstrainedDevice,
  smoothstep,
} from '@/lib/motion';

export type SignalHorizonHandle = {
  /** Imperatively shifts the horizon crest intensity without triggering React re-renders. */
  setEmphasis: (active: boolean) => void;
};

export type SignalHorizonCanvasProps = {
  theme: 'light' | 'dark';
  /** Suppresses reactive animation during error/recovery states. */
  calm?: boolean;
};

type Rgb = readonly [number, number, number];

const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

const DARK_PALETTE: readonly Rgb[] = [
  [15, 25, 41],   // #0F1929 Apollo Night base
  [20, 35, 53],
  [29, 50, 76],
  [42, 66, 94],
  [61, 80, 105],
  [101, 105, 109],
  [161, 137, 84],
  [233, 185, 73], // #E9B949 Apollo Gold crest
];

const LIGHT_PALETTE: readonly Rgb[] = [
  [245, 243, 237], // #F5F3ED Warm Ivory Control Paper base
  [237, 232, 220], // #EDE8DC parchment well
  [216, 217, 212],
  [178, 191, 210],
  [120, 142, 173],
  [58, 82, 118],   // Slate Navy ridge
  [162, 134, 72],  // Muted Apollo Gold bridge
  [229, 179, 68],  // Apollo Gold horizon crest
];

type RenderState = {
  mouseX: number;
  mouseY: number;
  targetX: number;
  targetY: number;
  power: number;
  powerTarget: number;
  emphasis: number;
  emphasisTarget: number;
  fieldTime: number;
  rafId: number;
  until: number;
  lastTick: number;
  visible: boolean;
  theme: 'light' | 'dark';
  calm: boolean;
  reduced: boolean;
  constrained: boolean;
  data: ImageData | null;
  animate: (ms?: number) => void;
  draw: () => void;
};

/**
 * Dependency-free ordered 4x4 Bayer Canvas 2D renderer for the Signal Horizon
 * entry environment. Strictly decorative (pointer-events: none, aria-hidden).
 * Stops animation when idle, offscreen, hidden, calm, or under reduced motion.
 */
export const SignalHorizonCanvas = forwardRef<SignalHorizonHandle, SignalHorizonCanvasProps>(
  function SignalHorizonCanvas({ theme, calm = false }, ref) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const stateRef = useRef<RenderState>({
      mouseX: 0.8,
      mouseY: 0.84,
      targetX: 0.8,
      targetY: 0.84,
      power: 0,
      powerTarget: 0,
      emphasis: 0,
      emphasisTarget: 0,
      fieldTime: 0,
      rafId: 0,
      until: 0,
      lastTick: 0,
      visible: true,
      theme,
      calm,
      reduced: false,
      constrained: false,
      data: null,
      animate: () => {},
      draw: () => {},
    });

    useImperativeHandle(
      ref,
      () => ({
        setEmphasis(active: boolean) {
          const s = stateRef.current;
          s.emphasisTarget = active ? 1 : 0;
          if (!s.reduced && !s.calm && !s.constrained) {
            s.animate(active ? MOTION_DURATION.ambientFocus : 1100);
          }
        },
      }),
      []
    );

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const host = canvas.parentElement;
      if (!host) return;

      let ctx: CanvasRenderingContext2D | null = null;
      try {
        ctx = canvas.getContext('2d', { alpha: false });
      } catch {
        ctx = null;
      }
      if (!ctx) {
        canvas.dataset.horizonState = 'fallback';
        return;
      }

      const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const s = stateRef.current;
      s.reduced = reducedMq.matches;
      s.constrained = isConstrainedDevice();

      const stopLoop = (mode: 'resting' | 'reduced' | 'static' | 'paused') => {
        if (s.rafId) {
          cancelAnimationFrame(s.rafId);
          s.rafId = 0;
        }
        s.lastTick = 0;
        canvas.dataset.horizonState = mode;
      };

      const draw = () => {
        if (!ctx || !s.data) return;
        const w = canvas.width;
        const h = canvas.height;
        const ink = s.data.data;
        const palette = s.theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
        const lastIdx = palette.length - 1;
        const t = s.fieldTime / 1000;
        const px = s.mouseX;
        const py = s.mouseY;
        const power = s.reduced || s.calm || s.constrained ? 0 : s.power;
        const emphasis = s.reduced || s.calm || s.constrained ? 0 : s.emphasis;
        const aspect = w / h;
        const edgeGain = s.theme === 'dark' ? 0.055 : 0.04;
        const fieldScale = s.theme === 'dark' ? 0.6 : 0.58;
        const goldLift = s.theme === 'dark' ? 0.68 : 0.78;
        const isPortrait = h > w;
        const waveBase = isPortrait ? 0.96 : 0.84;
        const waveSlope = isPortrait ? 0.14 : 0.245;
        const goldVStart = isPortrait ? 0.84 : 0.72;
        const lowVStart = isPortrait ? 0.80 : 0.71;
        const sideGain = w < 100 ? edgeGain * 0.4 : edgeGain;

        for (let y = 0; y < h; y++) {
          const v = h > 1 ? y / (h - 1) : 0;
          const bayerRow = (y & 3) * 4;
          const low = smoothstep(isPortrait ? 0.78 : 0.62, 1, v);
          const lowZone = 0.8 * smoothstep(lowVStart, 0.99, v);

          for (let x = 0; x < w; x++) {
            const u = w > 1 ? x / (w - 1) : 0;
            // Quiet center around auth column; rising wave along right/bottom horizon.
            const wave =
              waveBase -
              waveSlope * u +
              (isPortrait ? 0.055 : 0.1) * Math.sin(u * 5.4 + t * 0.46) +
              (isPortrait ? 0.02 : 0.035) * Math.cos(u * 13 - t * 0.63);
            const distFromCenter = Math.abs(u - 0.5) * 2;
            const edge = smoothstep(isPortrait ? 0.76 : 0.6, 1, distFromCenter);
            const central = smoothstep(isPortrait ? 0.44 : 0.32, isPortrait ? 0.92 : 0.83, distFromCenter + lowZone);
            const dx = (u - px) * aspect;
            const dy = v - py;
            const reactive =
              power > 0.001 ? Math.exp(-(dx * dx + dy * dy) * 12) * power : 0;
            const field =
              smoothstep(-0.12, 0.23, v - wave + reactive * 0.085 + emphasis * 0.025) *
              central;
            const crest =
              0.38 *
              Math.exp(-Math.pow((v - wave - 0.01 + reactive * 0.045) * 13, 2)) *
              central;
            const gold =
              smoothstep(0.57, 1, u) *
              smoothstep(goldVStart, 1, v) *
              (0.9 + 0.11 * Math.sin(t * 0.55 + u * 7));
            const side = sideGain * edge * (0.8 + 0.2 * Math.sin(t * 0.28 + v * 4));
            const intensity = clamp(
              (field * fieldScale +
                crest * 0.2 +
                side +
                reactive * 0.09 * central +
                emphasis * 0.1 * low * central) *
                (1 + gold * goldLift)
            );
            const val = intensity * lastIdx;
            const base = Math.floor(val);
            const threshold = ((BAYER_4X4[bayerRow + (x & 3)] ?? 0) + 0.5) / 16;
            const lev = Math.min(lastIdx, base + (val - base > threshold ? 1 : 0));
            const c = palette[lev] ?? palette[0]!;
            const i = (y * w + x) * 4;
            ink[i] = c[0];
            ink[i + 1] = c[1];
            ink[i + 2] = c[2];
            ink[i + 3] = 255;
          }
        }
        ctx.putImageData(s.data, 0, 0);
      };
      s.draw = draw;

      const tick = (now: number) => {
        s.rafId = 0;
        if (!s.visible || document.hidden || s.reduced || s.calm || s.constrained) {
          stopLoop(s.reduced ? 'reduced' : s.calm || s.constrained ? 'static' : 'paused');
          return;
        }
        if (now - s.lastTick >= AMBIENT_FRAME_MS) {
          const dt = s.lastTick ? Math.min(now - s.lastTick, 45) : 16;
          s.lastTick = now;
          s.fieldTime += dt;
          s.mouseX += (s.targetX - s.mouseX) * 0.08;
          s.mouseY += (s.targetY - s.mouseY) * 0.08;
          s.power += (s.powerTarget - s.power) * 0.075;
          s.emphasis += (s.emphasisTarget - s.emphasis) * 0.08;
          draw();
        }
        if (now < s.until) {
          s.rafId = requestAnimationFrame(tick);
        } else {
          stopLoop('resting');
        }
      };

      const animate = (ms: number = MOTION_DURATION.ambientInteract) => {
        if (s.reduced || s.calm || s.constrained || !s.visible || document.hidden) return;
        canvas.dataset.horizonState = 'animating';
        s.until = Math.max(s.until, performance.now() + ms);
        if (!s.rafId) {
          s.rafId = requestAnimationFrame(tick);
        }
      };
      s.animate = animate;

      const resize = () => {
        const rect = host.getBoundingClientRect();
        const block = s.constrained ? 8 : rect.width < 500 ? 4 : 5;
        canvas.width = Math.max(2, Math.ceil(rect.width / block));
        canvas.height = Math.max(2, Math.ceil(rect.height / block));
        s.data = ctx!.createImageData(canvas.width, canvas.height);
        draw();
      };

      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(host);

      const intersectionObserver = new IntersectionObserver(([entry]) => {
        s.visible = entry ? entry.isIntersecting : true;
        if (!s.visible) {
          stopLoop('paused');
        }
      });
      intersectionObserver.observe(host);

      const onPointerMove = (e: PointerEvent) => {
        if (s.reduced || s.calm || s.constrained || e.pointerType === 'touch') return;
        const r = host.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        s.targetX = clamp((e.clientX - r.left) / r.width);
        s.targetY = clamp((e.clientY - r.top) / r.height);
        s.powerTarget = 1;
        animate(MOTION_DURATION.ambientInteract);
      };

      const onPointerDown = (e: PointerEvent) => {
        if (s.reduced || s.calm || s.constrained || e.pointerType !== 'touch') return;
        const r = host.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        s.targetX = clamp((e.clientX - r.left) / r.width);
        s.targetY = clamp((e.clientY - r.top) / r.height);
        s.powerTarget = 0.7;
        animate(MOTION_DURATION.ambientTouch);
        window.setTimeout(() => {
          s.powerTarget = 0;
        }, 280);
      };

      const onPointerLeave = () => {
        s.powerTarget = 0;
        animate(1100);
      };

      const onVisibilityChange = () => {
        if (document.hidden) {
          stopLoop('paused');
        }
      };

      const onReducedChange = () => {
        s.reduced = reducedMq.matches;
        if (s.reduced) {
          s.power = 0;
          s.powerTarget = 0;
          s.emphasis = 0;
          s.emphasisTarget = 0;
          stopLoop('reduced');
          draw();
        } else if (!s.calm && !s.constrained) {
          animate(MOTION_DURATION.ambientInteract);
        }
      };

      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerdown', onPointerDown, { passive: true });
      document.documentElement.addEventListener('pointerleave', onPointerLeave, { passive: true });
      document.addEventListener('visibilitychange', onVisibilityChange);
      reducedMq.addEventListener('change', onReducedChange);

      resize();
      if (s.reduced) {
        stopLoop('reduced');
      } else if (s.calm || s.constrained) {
        stopLoop('static');
      } else {
        animate(MOTION_DURATION.ambientIntro);
      }

      return () => {
        if (s.rafId) cancelAnimationFrame(s.rafId);
        s.rafId = 0;
        s.animate = () => {};
        s.draw = () => {};
        resizeObserver.disconnect();
        intersectionObserver.disconnect();
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerdown', onPointerDown);
        document.documentElement.removeEventListener('pointerleave', onPointerLeave);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        reducedMq.removeEventListener('change', onReducedChange);
      };
    }, []);

    // Re-draw immediately when theme or calm mode changes without re-mounting the canvas.
    useEffect(() => {
      const canvas = canvasRef.current;
      const s = stateRef.current;
      s.theme = theme;
      s.calm = calm;
      if (!canvas || !s.data) return;
      if (s.calm || s.reduced || s.constrained) {
        if (s.rafId) {
          cancelAnimationFrame(s.rafId);
          s.rafId = 0;
        }
        s.power = 0;
        s.powerTarget = 0;
        s.emphasis = 0;
        s.emphasisTarget = 0;
        canvas.dataset.horizonState = s.reduced ? 'reduced' : 'static';
      }
      s.draw();
    }, [theme, calm]);

    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="lp-horizon-canvas"
      />
    );
  }
);
