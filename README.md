# Versicarium · Live Demo

[English](./README.md) | [简体中文](./README.zh-CN.md)

This `demo` branch hosts the full-feature showcase, while `main` serves as a lightweight starter template. It demonstrates multi-version posts, ordered series, two-tier timezones, extended typography, and subpath builds.

- Live Demo: <https://planetarium1001.github.io/astro-versicarium/>
- Theme Repository: <https://github.com/planetarium1001/astro-versicarium>
- Theme Version: `0.2.6` (requires Node.js 22.23.4 or later) · License: [MIT](LICENSE)

Sample Content Notice: Travel vignettes and daily notes in posts and bits are fictional scenarios demonstrating two-tier timezones and typography.

The `Versicarium`, `astro-whono`, and `Astro` project cards showcase real open-source projects with official icons and previews. Every configuration and rendered output reflects authentic `0.2.6` capabilities.

## Feature Showcase

| Feature | Entry Route | What It Demonstrates |
| --- | --- | --- |
| Multi-version post | `/blog/why-versicarium/` | Top history drawer switching across three editions (`0.1.0`, `0.2.0`, `0.2.6`) on one stable slug |
| Ordered series | `/blog/2026-11-02-directory-as-archive/` | Three-part `craft-of-versicarium` sequence linking directory layout, CJK font slicing, and local admin |
| Cross-midnight timezone | `/blog/2026-11-22-tokyo-night-timezone/` | Entry-level `Asia/Tokyo` override preserving local post-midnight dates alongside `/archive/` grouping |
| Extended typography & excerpt | `/blog/2026-12-02-markdown-symphony/` | Callouts, `:::center`, KaTeX math, image galleries, and two-pass HTML entity excerpt cleaning |
| Project modal & tributes | `/projects/` | Multi-version modal (`0.2.6`, `0.1.0`, `0.0.1`) plus upstream tribute cards for `astro-whono` and `Astro` |
| About page directives | `/about/` | Zero-frontmatter page rendering `:::faq`, `:::friend`, `::site-info`, and `::contact-links` directives |
| Local-only draft workflow | `content/blog/2026-12-09-unpublished-notes/` | `draft: true` entry visible in local `npm run dev` and `/admin/` while excluded from production builds |

## Local Development & Subpath Build

Local runs require Node.js 22.23.4+; `.nvmrc` pins `24.22.1`. Run `npm ci && npm run dev` to preview `http://localhost:4321` and `/admin/`.

```bash
npm ci && npm run dev
SITE_URL=https://planetarium1001.github.io ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/ npm run build
ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/ node ./scripts/check-deployment-base.mjs
```

- `check-deployment-base.mjs` checks `dist/` for duplicate prefixes, broken local paths, and internal URLs with missing deployment base.
- Sync upstream updates one-way (`main -> demo`) via `npm run theme:update -- --check` and `npm run theme:update -- --include-fonts`.
- Site-owned paths such as `README.md`, `README.zh-CN.md`, `content/`, and `src/data/settings/` remain protected from overwrite.

## Documentation Guide

Detailed guides under docs/ are currently written in Simplified Chinese; CLI commands, paths, and configuration keys remain universal.

| Topic | Entry Points |
| --- | --- |
| Getting started & writing guides | [docs/README.md](docs/README.md) · [install.md](docs/install.md) · [content.md](docs/content.md) · [settings.md](docs/settings.md) · [admin.md](docs/admin.md) |
| Deployment, subpath & theme updates | [docs/deploy.md](docs/deploy.md) · [docs/update.md](docs/update.md) · [docs/faq.md](docs/faq.md) |
| Architecture & maintainer docs | [docs/developers/](docs/developers/) |
| Facts ledger & AI agent playbooks | [docs/agents/](docs/agents/) · [facts.md](docs/agents/facts.md) |

## License

Released under the [MIT](LICENSE) License, with thanks to upstream [cxro/astro-whono](https://github.com/cxro/astro-whono).
