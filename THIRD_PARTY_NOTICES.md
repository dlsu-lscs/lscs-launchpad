# Third-Party Notices

LSCS Launchpad is licensed under the Apache License, Version 2.0 (see [LICENSE](./LICENSE)).
The following third-party assets, adaptations, and fonts are included in this repository under their respective licenses and terms.

## React Bits (Static Visual Assets & Adapted Component Geometry)

- **Source:** `https://github.com/DavidHDev/react-bits`
- **License:** MIT + Commons Clause License Condition v1.0 (Copyright (c) 2026 David Haz)
- **License blob:** `4069ce9d0ef1a712c93d6ce48ade5d5667e0f5ee` (`LICENSE.md`)
- **Restriction:** May be used as part of an application, website, or product; components and exported assets may not be sold, sublicensed, or redistributed on their own.
- **Included items:**
  - `apps/web/public/brand/catalog-dither-light.png` and `apps/web/public/brand/catalog-dither-dark.png` — static 4×4 Bayer ordered-dither renders generated from `src/ts-tailwind/Backgrounds/Dither/Dither.tsx` (blob `c22b5ec30865ba2754e2fc1255d780840b860140`) with Apollo palette tokens. No runtime WebGL shader is shipped.
  - `apps/web/src/components/StatusMark.tsx` — pure-CSS SVG checkmark/cross geometry and settle transition adapted from `src/ts-tailwind/Micro/StatusMark/StatusMark.tsx` (blob `a33dce011b08e40c99b226d86695a686cb552ee8`), reimplemented without the `motion` runtime dependency.

## Fonts

- **Instrument Sans** (`apps/web/public/fonts/instrument-sans-latin.woff2`) — SIL Open Font License 1.1 (`apps/web/public/fonts/INSTRUMENT-SANS-OFL-1.1.txt`).
- **JetBrains Mono** (`apps/web/public/fonts/jetbrains-mono-latin.woff2`) — SIL Open Font License 1.1 (`apps/web/public/fonts/JETBRAINS-MONO-OFL-1.1.txt`).

## Icons

- **Feather Icons** via `react-icons/fi` — MIT License.
- **Google G mark** via `react-icons/fc` — used strictly for the Google Sign-In button.

## Referenced Patterns Not Shipped as Runtime Dependencies

The following upstream repositories informed design decisions during component evaluation but are **not** bundled or installed as new runtime dependencies:

- `shadcn-ui/ui` (MIT, `LICENSE.md` blob `fad4d887a681dd49233e5ed01ee2c7a1513089a0`) — layout, table, sidebar, dialog, and disclosure structure patterns.
- `ibelick/motion-primitives` (MIT, `LICENCE.md` blob `1a911b3bb726a0ceb00a6270853fdab52dff598d`) — segmented sliding-pill indicator pattern for `ThemeControl.tsx`, implemented in pure CSS.
- `lucide-react` (ISC), `motion`, and `gsap` — intentionally omitted from production dependencies to avoid duplicate icon/animation engines and keep route bundles small.
