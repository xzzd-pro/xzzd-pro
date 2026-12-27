# Third-Party Notices

XZZD-Pro's original source code is licensed under the [MIT License](./LICENSE).
This project also bundles or incorporates third-party assets and open-source libraries under their respective licenses.

## Fonts

### LXGW WenKai Screen（霞鹜文楷 屏幕阅读版）

- **Version**: 1.520 (June 18, 2025)
- **Upstream**: <https://github.com/lxgw/LxgwWenKai-Screen>
- **Copyright**:
  - Copyright 2021-2024 LXGW (<https://github.com/lxgw/LxgwWenKai-Screen>)
  - Copyright 2020 The Klee Project Authors (<https://github.com/fontworks-fonts/Klee>)
- **License**: SIL Open Font License 1.1 — full text in [licenses/LXGW-WenKai-Screen-OFL.txt](./licenses/LXGW-WenKai-Screen-OFL.txt)
- **Usage & Modification Note**: `src/assets/fonts/lxgw-wen-kai-screen.woff2` is generated from `src/assets/lxgw-wen-kai-screen.ttf` via `scripts/subset-font.py` (Web font subsetting to Latin, punctuation, math symbols, and GB2312 Hanzi + WOFF2 format conversion) solely for browser extension Web font rendering, preserving embedded font metadata and remaining under SIL OFL 1.1.

## Icons & UI Components

### Lucide (Lucide-derived inline SVG icons in `src/components/ui/icons.tsx`)

- **Upstream**: <https://github.com/lucide-icons/lucide>
- **License**: ISC License and MIT License (for portions derived from Feather, Copyright (c) 2013-2026 Cole Bemis)
- **License Text**: [licenses/Lucide-LICENSE.txt](./licenses/Lucide-LICENSE.txt)

### UI Primitives

- **shadcn/ui** & **Radix UI** — MIT License

## Major Open-Source Dependencies

| Package                                                       | License              |
| ------------------------------------------------------------- | -------------------- |
| Plasmo (`plasmo`, `@plasmohq/messaging`, `@plasmohq/storage`) | MIT                  |
| React / ReactDOM                                              | MIT                  |
| Tailwind CSS                                                  | MIT                  |
| DOMPurify                                                     | Apache-2.0 / MPL-2.0 |
| PDF.js (`pdfjs-dist`)                                         | Apache-2.0           |
| Marked (`marked`)                                             | MIT                  |
| fflate                                                        | MIT                  |
| date-fns                                                      | MIT                  |

For the complete dependency tree and exact versions, see [package.json](./package.json) and [pnpm-lock.yaml](./pnpm-lock.yaml).
