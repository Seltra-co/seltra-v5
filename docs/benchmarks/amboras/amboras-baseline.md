# Design critique: https://amboras.com

Routes: / | Duration: 160.5s
Conditions: Headless Chromium, win32, no network throttling, desktop 1440x900 / tablet 768x1024 / mobile 390x844. Lab measurements, not field data.

## Scorecard (1-5)

| Dimension | Score | Basis | Evidence |
|---|---|---|---|
| visual_identity | 4 | automated-only | LOW: 4 different font families are in use. / Not visually reviewed: capped at 4 until a screenshot review is recorded. |
| composition | 4 | automated-only | MEDIUM: 1 text block(s) overlap another (e.g. "Backed by"). / Not visually reviewed: capped at 4 until a screenshot review is recorded. |
| typography | 4 | measured | MEDIUM: 18 text element(s) are smaller than 12px. / LOW: Paragraph lines reach about 102 characters. |
| color | 5 | measured | No issues detected by the automated checks. |
| components | 4 | measured | HIGH: 33 interactive element(s) are smaller than 24x24px. |
| responsive | 5 | measured | No issues detected by the automated checks. |
| accessibility | 5 | measured | No issues detected by the automated checks. |
| content | 4 | automated-only | MEDIUM: The same image appears 4 times. / Not visually reviewed: capped at 4 until a screenshot review is recorded. |
| functionality | 3 | measured | HIGH: 18 image(s) failed to load. / MEDIUM: 11 request(s) failed. |
| performance | 1.5 | measured | HIGH: Largest Contentful Paint is 14924ms (budget 2500ms). / HIGH: An interaction took 4000ms (budget 200ms). |
| **overall** | **4** | | |

## Findings (most severe first)

- **HIGH** [functionality] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: 18 image(s) failed to load. _Fix:_ Point images at real files (public/ or a valid URL) and give each a fallback.
- **HIGH** [components] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: 33 interactive element(s) are smaller than 24x24px. _Fix:_ Make tap targets at least 44x44px on touch screens (24px is the WCAG 2.2 minimum).
- **HIGH** [performance] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: Largest Contentful Paint is 14924ms (budget 2500ms). _Fix:_ Prioritize the hero image (fetchpriority=high, correct size, modern format) and defer non-critical scripts.
- **HIGH** [performance] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: An interaction took 4000ms (budget 200ms). _Fix:_ Reduce main-thread work in event handlers; avoid synchronous heavy renders.
- **MEDIUM** [functionality] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: 11 request(s) failed. _Fix:_ Fix or remove requests to missing endpoints and assets.
- **MEDIUM** [composition] / @ mobile 390x844 + tablet 768x1024: 1 text block(s) overlap another (e.g. "Backed by"). _Fix:_ Remove absolute positioning that stacks text, add spacing, and keep decorative layers out of text areas.
- **MEDIUM** [typography] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: 18 text element(s) are smaller than 12px. _Fix:_ Use at least 12px for labels and 16px for body copy; avoid tiny low-contrast captions.
- **MEDIUM** [content] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: The same image appears 4 times. _Fix:_ Use distinct imagery per product or section.
- **MEDIUM** [performance] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: 16 long task(s) blocked the main thread for 4937ms beyond budget. _Fix:_ Code-split routes and defer heavy libraries and animation setup.
- **MEDIUM** [performance] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: JavaScript payload is 543KB (budget 342KB). _Fix:_ Split routes with dynamic import, drop unused dependencies, avoid whole-library imports.
- **LOW** [visual_identity] / @ mobile 390x844 + tablet 768x1024 + desktop 1440x900: 4 different font families are in use. _Fix:_ Use one display and one body family; derive hierarchy from size and weight.
- **LOW** [typography] / @ desktop 1440x900: Paragraph lines reach about 102 characters. _Fix:_ Limit reading width to about 65-75 characters (max-w-prose).

## Screenshots

- / mobile 390x844: `c:\Users\Jenny\Desktop\P.O.WILLIAM\Software Engineering\2026\engineering-at-seltra\seltra-v5\docs\benchmarks\amboras\screenshots\home-mobile.png`
- / tablet 768x1024: `c:\Users\Jenny\Desktop\P.O.WILLIAM\Software Engineering\2026\engineering-at-seltra\seltra-v5\docs\benchmarks\amboras\screenshots\home-tablet.png`
- / desktop 1440x900: `c:\Users\Jenny\Desktop\P.O.WILLIAM\Software Engineering\2026\engineering-at-seltra\seltra-v5\docs\benchmarks\amboras\screenshots\home-desktop.png`

## Lab metrics (worst across viewports)

LCP 14924ms | CLS 0 | JS 583KB | images 615KB | interaction 4000ms