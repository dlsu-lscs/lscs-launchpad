# Launchpad Motion System (Apollo)

Launchpad uses a lightweight, dependency-free motion foundation anchored in the Apollo visual language: **minimal interface, expressive entry environment, and fast operational screens**.

## Timing & Easing Tokens

Defined in `apps/web/src/lib/motion.ts` and mirrored as CSS custom properties in `apps/web/src/app/globals.css`:

| Token | Value | Use |
|---|---|---|
| `--dur-micro` / `MOTION_DURATION.micro` | `120ms` | Hover, press, active indicator, and toggle feedback |
| `--dur-std` / `MOTION_DURATION.standard` | `180ms` | Standard state transitions and inline disclosures |
| `--dur-emphasis` / `MOTION_DURATION.emphasis` | `280ms` | Sidebar collapse and drawer presentation |
| `MOTION_DURATION.ambientIntro` | `4200ms` | Initial ambient horizon entrance on `/sign-in` (always `< 5s`) |
| `MOTION_DURATION.ambientInteract` | `1350ms` | Smooth pointer-driven ripple before returning to rest |
| `MOTION_DURATION.ambientFocus` | `1450ms` | Primary sign-in button hover/focus accent response |
| `MOTION_DURATION.ambientTouch` | `900ms` | Brief touch response on mobile viewports |
| `--ease-prod` / `MOTION_EASE.productive` | `cubic-bezier(0.2, 0, 0.38, 0.9)` | Crisp, restrained UI feedback |
| `--ease-settle` / `MOTION_EASE.settle` | `cubic-bezier(0.16, 1, 0.3, 1)` | Decelerating arrival and calm resting transitions |

## Animation Rules

1. **GPU-friendly properties only** on UI controls (`transform`, `opacity`, `background-color`, `border-color`, `box-shadow`). Avoid animating layout geometry on hot interaction paths.
2. **Entry surface only for ambient graphics:** The ordered 4×4 Bayer canvas (`SignalHorizonCanvas`) belongs exclusively on `/sign-in`. Authenticated operational views (`Services`, `Deployments`) stay calm, static, and optimized for scanning and throughput.
3. **Zero React re-renders per frame:** Ambient rendering runs outside React state inside a dedicated `requestAnimationFrame` loop capped at ~30 FPS (`AMBIENT_FRAME_MS = 33`), controlled imperatively via ref handles (`setEmphasis`).
4. **Continuous gentle ambient motion with pause control (WCAG 2.2.2):** On `/sign-in`, the horizon drifts continuously while visible and active (`data-horizon-state="animating"`), paired with an accessible Pause/Resume toggle (`data-horizon-state="paused"`). Loops pause immediately when `document.hidden` is true or when offscreen (`IntersectionObserver`), and clean up all observers and listeners on unmount.
5. **Graceful degradation & reduced motion:**
   - Honor `prefers-reduced-motion: reduce` globally (`0ms` CSS transitions, single static resting frame with zero `requestAnimationFrame` loop).
   - Detect constrained hardware (`hardwareConcurrency <= 2` or `deviceMemory <= 2`) to render at reduced pixel resolution as a crisp static frame.
   - Provide a pure CSS static horizon fallback on `.lp-horizon-surface` so authentication stays complete and legible even when Canvas 2D is unavailable or JavaScript is disabled.
6. **Recovery states stay calm:** On error, denied, cancelled, or session-expired views, pass `calm={true}` to suppress reactive ambient motion so users focus on actionable recovery.
7. **Privacy:** Pointer coordinates are interpolated strictly in memory for local rendering and are never stored, logged, or transmitted.

## Three-Level Expression Hierarchy

Launchpad keeps motion and visual expression proportional to user intent:

1. **Level 1 — Authentication (`/sign-in`):** Expressive entry environment featuring the interactive ordered 4×4 Bayer canvas (`SignalHorizonCanvas`) with WCAG 2.2.2 Pause/Resume control and calm recovery fallbacks.
2. **Level 2 — Authenticated Arrival (`/services`):** Restrained brand continuity via static source-backed React Bits Dither PNG renders (`catalog-dither-light.png` / `catalog-dither-dark.png`, zero runtime WebGL, zero JavaScript animation, zero `requestAnimationFrame` loops) masked softly into the right edge of the arrival card.
3. **Level 3 — Operational Workflows (`/services/[id]`, `/deployments`, `/deployments/[id]`):** Calm, high-clarity surfaces driven by spacing, typography, hairline dividers, progressive disclosure (`<details>`), and a connected 5-stage `LifecycleStepper` using pure-CSS SVG `StatusMark` geometry.

## Authenticated Workspace Guidelines

- **Zero extra animation engines:** `StatusMark` (adapted from React Bits `StatusMark.tsx`) and `ThemeControl` (sliding pill inspired by Motion Primitives `AnimatedBackground`) are implemented in pure CSS + SVG with zero `motion` or `gsap` runtime dependencies. Live WebGL `Dither`, `SpotlightCard`, `BlurText`, `AnimatedContent`, and `ComponentLab` stay strictly out of production routes and bundles.
- **Surfaces & hierarchy:** Group related decision context inside calm bordered sheets and hairline divider rows. Reserve modal confirmation (`Review request`) for reviewing exact immutable deployment parameters before submission.
- **Status communication:** Pair every semantic state (`StatusPill`, `LifecycleStepper`, `StatusMark`) with a distinct icon, clear text label, and verified WCAG AA contrast (`>= 4.5:1`) in both Light and Dark themes. Never communicate status with color alone, and never place `#E9B949` gold text directly on `#F5F3ED` Warm Ivory.
- **Restrained motion:** Use GPU-composited transitions (`transform`, `opacity`, `var(--dur-std)`) for the segmented appearance toggle, popovers, drawers, and newly revealed confirmation/reconciliation/readiness panels (`lp-animate-in`, `lp-drawer-in`, `lp-theme-slider`). Authenticated routes run zero persistent `requestAnimationFrame` loops and respect `prefers-reduced-motion: reduce` (`0ms` duration).
- **Copy & provenance:** Follow `apps/web/src/lib/copy.ts` for plain-English wording free of backend implementation jargon. Surface real backend status derived from `/api/v1/services` and `/api/v1/intents`, show full untruncated immutable hashes/digests on detail and review views, and clearly distinguish synthetic/fixture modes and active security holds (`EXECUTOR_MODE=disabled`).
- **Action emphasis:** Highlight only the single next permitted lifecycle action with `.lp-btn-primary` so completed (`verified_ready`), rejected, or held states stay visually calm.
