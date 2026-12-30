# Third-Party Notices

LSCS Launchpad is licensed under the Apache License, Version 2.0 (see [LICENSE](./LICENSE)).
The following third-party assets, adaptations, and fonts are included in this repository under their respective license terms.

## React Bits (Static Visual Assets & Adapted Component Geometry)

- **Source:** `https://github.com/DavidHDev/react-bits`
- **Included artifacts:**
  - `apps/web/public/brand/catalog-dither-light.png` and `apps/web/public/brand/catalog-dither-dark.png` — static 4×4 Bayer ordered-dither renders generated from `src/ts-tailwind/Backgrounds/Dither/Dither.tsx` (Git blob `c22b5ec30865ba2754e2fc1255d780840b860140`) with Apollo palette parameters. No runtime WebGL shader is shipped.
  - `apps/web/src/components/StatusMark.tsx` — pure-CSS SVG checkmark/cross geometry and settle transition adapted from `src/ts-tailwind/Micro/StatusMark/StatusMark.tsx` (Git blob `a33dce011b08e40c99b226d86695a686cb552ee8`), reimplemented without the `motion` runtime dependency.
- **License blob:** `4069ce9d0ef1a712c93d6ce48ade5d5667e0f5ee` (`LICENSE.md`)
- **Verbatim license text:**

```text
MIT + Commons Clause License Condition v1.0

Copyright (c) 2026 David Haz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, and distribute the Software **as part of an application, website, or product**, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

## Commons Clause Restriction

You may use this Software, including for any commercial purpose, **so long as you do not sell, sublicense, or redistribute the components themselves-whether alone, in a bundle, or as a ported version.**

The same restriction covers the React Bits tools (Background Studio, Texture Lab, Shape Magic, Center Stage, Sound Lab and any tools added later) and the sounds in the sound library. **You may not sell, sublicense, or redistribute the tools or the sounds themselves, or offer the tools or a substantially similar copy of them as a hosted service-whether alone, in a bundle, or as a ported version.**

What you make with the tools is yours to use. You can use exported code, images, videos, and audio files in any personal or commercial application, website, or product, including paid ones. **You may not sell or redistribute the exports on their own, either individually or as the product itself, such as a sound, texture, background, or template pack.**

## No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Bundled Fonts (SIL Open Font License 1.1)

- **Instrument Sans** (`apps/web/public/fonts/instrument-sans-latin.woff2`) — full license notice retained at `apps/web/public/fonts/INSTRUMENT-SANS-OFL-1.1.txt`.
- **JetBrains Mono** (`apps/web/public/fonts/jetbrains-mono-latin.woff2`) — full license notice retained at `apps/web/public/fonts/JETBRAINS-MONO-OFL-1.1.txt`.

## Icons

- **Feather Icons** via `react-icons/fi` — MIT License.
- **Google G mark** via `react-icons/fc` — used strictly for the Google Sign-In control.

## Referenced Patterns Not Shipped as Runtime Dependencies

The following upstream repositories informed design decisions during component evaluation and are **not** bundled or installed as new runtime dependencies:

- `shadcn-ui/ui` (MIT, `LICENSE.md` Git blob `fad4d887a681dd49233e5ed01ee2c7a1513089a0`) — layout, table, sidebar, dialog, and disclosure structure patterns.
- `ibelick/motion-primitives` (MIT, `LICENCE.md` Git blob `1a911b3bb726a0ceb00a6270853fdab52dff598d`) — segmented sliding-pill indicator pattern for `apps/web/src/components/ThemeControl.tsx`, implemented in pure CSS.
- `lucide-react` (ISC), `motion`, and `gsap` — evaluated in reference prototypes and intentionally omitted from production dependencies to avoid duplicate icon/animation engines and keep route bundles small.
