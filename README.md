# Versicarium

[English](./README.md) | [简体中文](./README.zh-CN.md)

Versicarium (Chinese name: `垄录`) is a purely static Astro theme for technical writing and archiving with no runtime backend. It unifies folder-based posts, versioned history, two-tier IANA timezones, self-hosted CJK font slices, and a local dev console.

- Live Demo: <https://planetarium1001.github.io/astro-versicarium/>
- Repository: <https://github.com/planetarium1001/astro-versicarium>
- Version: `0.2.6` (requires `Node.js 22.23.4` or higher)
- License: [MIT](LICENSE)

`main` ships minimal generic starter content, while `demo` uses fictional scenarios to showcase versioned archives, cross-timezone dates, and extended typography. All three Project cards represent real open-source repositories.

## Screenshots

| Home · Light | Article · Dark |
| --- | --- |
| ![Home, Light](docs/images/home-light.webp) | ![Article, Dark](docs/images/article-dark.webp) |
| **Project Dialog · Dark** | **Admin Theme · Light** |
| ![Project Dialog, Dark](docs/images/projects-dialog-dark.webp) | ![Admin Theme, Light](docs/images/admin-light.webp) |

## Quick Start

Requires `Node.js 22.23.4` or higher; `.nvmrc` pins 24.22.1 for nvm use.

```bash
npm install && npm run dev
```

- Preview the site at `http://localhost:4321` (pass `-- --port 4322` if port `4321` is occupied).
- Open `http://localhost:4321/admin/` during `npm run dev` to edit files; production builds render a read-only notice.

<details>
<summary>Option 1: GitHub Template (recommended)</summary>
Click <b>Use this template</b> on GitHub to create a clean repository, clone it locally, and run <code>npm install && npm run dev</code>.
</details>
<details>
<summary>Option 2: Shallow Clone</summary>
<pre><code>git clone --depth 1 --branch main --single-branch https://github.com/planetarium1001/astro-versicarium.git my-site && cd my-site</code></pre>
Remove <code>.git</code> and <code>.github/workflows/release*.yml</code>, then run <code>git init</code> before pushing to your remote.
</details>

## Core Design

- **Directory-based archiving**: Every entry across all five collections lives in its own folder with `index.md` and co-located media assets.
- **Version groups & series**: Track multi-edition revisions via `versionGroup`, organize multi-part guides with `series`, and pin entries via `_order.json`.
- **Development-only console**: Edit source files directly at `/admin/` during `npm run dev`, with zero dynamic endpoints shipped in `dist/`.
- **Self-hosted font slicing**: Split WOFF2 subsets by typographic role and character frequency so first paint loads core glyphs without external CDNs.
- **Two-tier IANA timezones**: Resolve publication dates across global site settings, `SITE_TIMEZONE`, and per-entry `timezone` overrides.
- **Static delivery guards**: Run 16 source checks and artifact validations covering broken links, subpath prefixes, CSP hashes, and touch targets.

Scope: Built for individuals or small teams maintaining Git-backed publications; accounts, live multi-user editing, and comment backends are out of scope.

## Directory Layout

| Path | Purpose |
| --- | --- |
| `content/` | Five content collections (`blog/`, `projects/`, `bits/`, `devlog/`, `about/`) and co-located media; edit here for daily writing |
| `src/data/settings/` | Five theme JSON files (`site`, `shell`, `home`, `page`, `ui`); edit here to customize appearance and navigation |
| `public/` | Static assets: site icons, avatar, WOFF2 font slices, shared images, and `_headers` template |
| `src/` | Theme implementation: `pages/`, `layouts/`, `components/`, `lib/`, and `styles/` |
| `scripts/` & `tools/` | Build guards, font subsetting, `theme:update` script, charset baselines, and font manifest |
| `tests/` & `docs/` | Vitest unit and Svelte island tests, HTML fixtures, and user/developer/agent documentation |

## Local Admin Console

| Route | Responsibility |
| --- | --- |
| `/admin/` | Corpus metrics, draft/revision counts, tags, word count, and 90-day writing activity |
| `/admin/theme/` | Visual editor for eight setting groups with IANA timezone lookup, diff preflight, and conflict locks |
| `/admin/content/` | Collection manager with three-mode sorting, pinning, version creation, and live Markdown preview |
| `/admin/resources/` | Asset tree browser, reference audit, linked renaming, and single-entry ZIP import/export |
| `/admin/data/` | Export or diff-checked import of all theme setting JSON files |

## Common Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start local Astro dev server and writable `/admin/` console |
| `npm run build` | Build static production site into `dist/` (set `SITE_URL` for production) |
| `npm run preview` | Preview built static output in `dist/` locally |
| `npm run check` | Run `astro check` plus 16 source and boundary guard scripts |
| `npm test` | Run Vitest unit test suite |
| `SITE_URL=<URL> npm run verify` | Run 10-step verification: source checks, build, font coverage, fixtures, and artifact guards |
| `npm run theme:update` | Run one-way three-way theme sync against `theme.json` (append `-- --check` for dry run) |
| `npm run font:build` | Rebuild WOFF2 font slices (requires Python 3, `fonttools`, and `brotli`) |

See [docs/developers/development.md](docs/developers/development.md#全部命令) for all 50 npm scripts.

## Deployment & Subpath

| Variable | Purpose | Default |
| --- | --- | --- |
| `SITE_URL` | Public site origin (scheme and host only) | Falls back to `https://example.invalid` and skips sitemap generation |
| `ASTRO_VERSICARIUM_BASE_PATH` | Subdirectory prefix (such as `/blog/`) | `/` (root deployment) |

```bash
SITE_URL=https://example.com ASTRO_VERSICARIUM_BASE_PATH=/blog/ npm run build
```

- **Base path guard**: Post-build checks reject duplicate prefixes, unresolvable URLs, and internal links with a missing deployment base.
- **Static hosting & CSP**: `postbuild` writes inline script SHA-256 hashes into `dist/_headers`, and `.github/workflows/pages.yml` deploys to GitHub Pages.
- **One-way theme sync**: `theme:update` preserves `content/`, settings, fonts, `README.md`, and `README.zh-CN.md` while syncing `docs/` from upstream.

## Documentation Guide

Detailed guides under docs/ are currently written in Simplified Chinese; all CLI commands, file paths, and configuration keys remain universal.

| Goal | Guide | Focus |
| --- | --- | --- |
| First-time setup & local server | [docs/install.md](docs/install.md) | Node.js setup, repository initialization, dev server, and first build |
| Writing, `versionGroup`, `series` & timezones | [docs/content.md](docs/content.md) | Five collections, frontmatter schemas, two-tier timezones, and Markdown syntax |
| Site metadata, CJK font slicing & timezone UI | [docs/settings.md](docs/settings.md) | Eight setting groups, five JSON files, font subset rebuilds, and site icons |
| Local `/admin/` console, pinning & media audit | [docs/admin.md](docs/admin.md) | Five console routes, ordering and pinning rules, and dev-only write boundaries |
| GitHub Pages, subpath prefix & CSP headers | [docs/deploy.md](docs/deploy.md) | `SITE_URL`, subpath configuration, GitHub Pages workflow, CSP, and Nginx |
| One-way `theme:update` & conflict handling | [docs/update.md](docs/update.md) | Three-way merge mechanics, protected site-owned paths, and conflict resolution |
| Troubleshooting & platform quirks | [docs/faq.md](docs/faq.md) | Timezone validation, centering directives, cache cleanup, and build diagnostics |
| Full user docs index | [docs/README.md](docs/README.md) | Recommended reading order and version sync conventions |
| Architecture, schemas, guards & release flow | [docs/developers/](docs/developers/) | Layered boundaries, content schemas, guard scripts, font pipeline, and releases |
| Single source-of-truth ledger & AI agent playbooks | [docs/agents/](docs/agents/) · [facts.md](docs/agents/facts.md) | Canonical repository metrics, coding constraints, and agent modification guides |

## Acknowledgements & License

Derived from [cxro/astro-whono](https://github.com/cxro/astro-whono) and released under the [MIT](LICENSE) License.
