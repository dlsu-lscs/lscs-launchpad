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

## Future Authenticated Surface Guidance

When extending motion to authenticated workflows, reuse `--dur-micro` / `--dur-std` and `--ease-prod`:
- Service catalog search/filtering: subtle instant list updates with `opacity` transition only where content swaps cleanly.
- Deployment request & review feedback: crisp pressed (`translateY(1px)`) and confirmation feedback without blocking controls or adding decorative spinners.
- Release verification states: pair icon, text, and color changes with restrained state transitions rather than pulsing badges or looping motion.
