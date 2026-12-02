# 开发

## 范围

本篇覆盖：环境与 Node 解析、全部命令、`check` 与 `verify` 链路、源码与产物守卫、字体管线、测试组织、浏览器约定、CI 与发布联动。前置：Node.js 22.23.4+，仓库能本地运行。

## 环境与 Node 解析

- `package.json` 的 `engines.node` 是 `>=22.23.4`，这是实际要求；`.nvmrc` 是建议值 `24.22.1`，本地 nvm 与工作流都以它为准。
- 依赖由 `package-lock.json` 锁定，安装用 `npm ci`；`npm install` 会按需改写锁文件，只在升级依赖时使用。
- 两个版本标识都要保留：`.nvmrc` 供本地版本管理器与工作流使用，`engines.node` 是 npm 安装时的版本门槛。

| 工作流 | Node 解析顺序 |
| --- | --- |
| `.github/workflows/ci.yml` | `.nvmrc` → `package.json` 的 `engines.node` → `24` |
| `.github/workflows/pages.yml` | `.nvmrc` → `24` |
| `.github/workflows/release.yml` | `.nvmrc` → `24` |

`release-please.yml` 只调用 action，不安装 Node。

- 重建字体子集需要 Python 3 与 `fonttools`、`brotli`；仓库根的 `requirements.txt` 锁定这两个版本。
- `scripts/font/python.mjs` 的解析顺序是项目内 `.venv` → `FONT_PYTHON` → PATH 中的 `python3`，并用 `import fontTools, brotli` 探测；全部失败时打印可复制的修复命令。
- `font:subset` 会把 `fonttools` / `brotli` 版本写进 `manifest.inputs.pythonToolchain`；`font:check` 在版本变化时报错，在元数据缺失时只警告。
- 日常开发、构建与 CI 不需要 Python。

## 全部命令

`package.json` 当前有 50 个 script。开发与构建：

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | `astro dev`；开发模式启用 server 输出，后台与 `/api/admin/*` 可写 |
| `npm run predev` | `dev` 前自动运行，调用 `scripts/favicon.mjs` 生成站点图标 |
| `npm run dev:clean` | 删除 `node_modules/.vite` 后启动开发服务器 |
| `npm run build` | `astro build`，输出静态产物到 `dist/` |
| `npm run prebuild` | `build` 前自动运行，生成站点图标 |
| `npm run preview` | `astro preview`，本地预览 `dist/` |
| `npm run new:bit` | 在 `content/bits/` 生成 `bits-YYYY-MM-DD-HHmm` 草稿条目 |
| `npm run theme:update` | 按 `theme.json` 的仓库与基准提交做三方合并；`-- --check` 只报告，`-- --include-fonts` 连同主题字体资产 |

检查与测试：

| 命令 | 用途 |
| --- | --- |
| `npm run check` | `astro check` 与 16 个守卫脚本，顺序见下节 |
| `npm test` | `vitest run --config ./vitest.config.ts` |
| `npm run verify` | 十步完整校验，顺序见下节 |
| `npm run ci` | 等同 `verify`，CI 直接调用 |
| `npm run audit:prod` | `npm audit --omit=dev --audit-level=high`；`.github/workflows/security.yml` 每周一 03:30 + 手动触发，PR CI 不跑（避免 registry 抖动） |
| `npm run test:fixtures` | 从 `dist/` 刷新 `tests/fixtures/` 的页面快照 |
| `npm run test:islands` | 编辑器 Svelte 岛渲染级水合测试，mount 三个工作区（`VITEST_ISLANDS=1`） |
| `npm run smoke:cloud-images` | 检查对象存储上传、列举与清理；`ASTRO_WHONO_CLOUD_SMOKE=1` 时才执行 |

源码守卫：

| 命令 | 用途 |
| --- | --- |
| `npm run check:svelte` | 用 `svelte/compiler` 编译 `src/**/*.svelte` |
| `npm run check:svelte-bindings` | 扫描 `.svelte` 的「引用但未声明/导入」自由变量（编辑器水合回归的防复发门禁） |
| `npm run check:admin-content-source-boundary` | 检查后台内容模块不依赖公开内容模块 |
| `npm run check:admin-editor-emoji-boundary` | 检查编辑器工具栏的 emoji 选择器边界 |
| `npm run check:home-critical-css` | 检查首页首屏样式快照与样式源文件一致 |
| `npm run check:image-references` | 检查 Markdown、HTML、frontmatter 与设置里的本地图片引用 |
| `npm run check:content-corpus` | 检查五个集合的字段、日期、站内链接、图片引用与写作约束 |
| `npm run capture:docs-images` | 用系统 Chrome + CDP 重拍 docs 的 12 张截图（`--only` / `--base` / `--dev-base` 可局部重拍；后台两张需要 dev server，脚本会自起或复用） |
| `npm run check:font-charset` | 用 `font-charset.mjs --check` 检查字符集与戳记是否最新 |
| `npm run check:font-surface` | 按 family+weight 段断言 display/meta/text 角色被各自 base 面覆盖（含 content 标题/小标题/粗体） |
| `npm run check:doc-contracts` | 检查 `docs/admin.md` 的 9 条行为契约与 `CHANGELOG.md` 最新一段的 5 个 needle（合计 10 条契约）；0.2.6 的 needle 是 `站点时区`、`条目时区`、`:::center`、`摘要实体`、`内容重写`，换批时同步替换 |
| `npm run check:import-boundary` | 用 import 图断言公开端不依赖后台主题控制台（Layer 1 ≤300 行 + 完整闭包 ≤2,600） |
| `npm run check:doc-citations` | 扫描 README 与 docs，禁止 `文件:行号` 这类易漂移引用 |
| `npm run check:admin-console-style` | 检查后台控制台样式 token 化（字号/圆角/焦点环/线档/断点/触摸端）与坏样例负向自检 |
| `npm run check:ci-contract` | 离线断言 `font.yml` / `ci.yml` / `pages.yml` 的触发、产物与权限契约（13 条自检） |
| `npm run check:font-incremental` | 断言字体增量短路命中、117 面不变且不启动 `font_ops.py` 子集管线 |
| `npm run check:release-version` | 断言 `package.json` / release-please manifest / CHANGELOG 最新段 / `docs/agents/facts.md` / `content/projects/versicarium/index.md` 的 `versionLabel` 五处版本一致 |

产物守卫：

| 命令 | 用途 |
| --- | --- |
| `npm run check:prod-artifacts` | 检查构建产物的必需文件、只读后台与链接 |
| `npm run check:csp` | 扫描 `dist/` 内联脚本生成 CSP sha256，合并进 `dist/_headers` 并校验；`--check` 只校验不写盘 |
| `npm run check:layout-geometry` | 检查产物中的布局尺寸关系 |
| `npm run check:touch-targets` | 检查产物中交互元素最终热区不小于 44px；另按真实加载顺序解析后台源样式里的 `.admin-content-*` 目标（后台样式只在 DEV 加载、不进产物） |
| `npm run check:viewport-overflow` | 检查窄屏横向溢出相关约束 |
| `npm run check:subpath` | 按 `package.json` 的 `homepage` 推导子路径，真实构建并扫描重复 base、不可解析 URL 与缺部署 base 的站内 URL |
| `npm run check:markdown-smoke` | 在 `dist/` 上检查提示块、代码块工具栏、KaTeX、图片、画廊与 `:::center` 输出 |
| `npm run check:perf-budget` | 只读 `dist/`，对 HTML、首屏 JS/CSS、资源数量与字体体积做预算断言；不在 `verify` 链内，`dist` 缺失或陈旧时非 0 退出 |

字体：

| 命令 | 用途 |
| --- | --- |
| `npm run font:fetch` | 下载并校验源字体到 `tools/fonts-src/` |
| `npm run font:charset` | 重算 `tools/charset-common.txt` |
| `npm run font:roles` | 从 `dist/**/*.html` 提取 text、textOnly、display、meta、brand 角色字符集 |
| `npm run font:subset` | 生成 base/DLC 的 WOFF2、CSS 与 `tools/font-manifest.json` |
| `npm run font:build` | 编排字体生成的完整流程 |
| `npm run font:check` | 校验清单、文件、哈希、CSS 对应与输入是否过期 |
| `npm run font:coverage` | 构建后检查页面字符覆盖；`--strict` 用于 `verify` |
| `npm run font:report` | 输出各页面的字体下载量估算，调试用 |

- `predev` 与 `prebuild` 由 npm 生命周期自动触发。`scripts/favicon.mjs` 的生成物写在 `public/images/site/generated/`，标记文件为 `tools/favicon-generated.json` 与 `public/images/site/generated/.favicon-generated.json`。
- `check:perf-budget` 需先 `SITE_URL=<SITE-URL> npm run build`。
- 当前面数、字节数与生成时间的唯一记录在 [facts.md](../agents/facts.md#字体清单)，本篇不重复会随重建变化的数字。

## verify 的十个步骤

`npm run verify` 严格按 `package.json` 的顺序执行：

1. `npm run check`：只读源码、设置与已提交的字体资产。
2. `npm run build`：产出 `dist/`。
3. `npm run font:coverage -- --strict`：读 `dist/`、字体清单与 `tools/charset-roles.json`，把「源字体有、生成时漏掉」与「内容变了但字体没重建」都判为失败。
4. `npm run test:fixtures`：从 `dist/` 刷新 `tests/fixtures/`。
5. `npm test`：运行 Vitest。
6. `npm run test:islands`：编辑器 Svelte 岛的渲染级水合测试。
7. `npm run check:prod-artifacts`：检查产物、sitemap 与后台只读边界。
8. `npm run check:layout-geometry`：检查布局尺寸。
9. `npm run check:touch-targets`：检查触控热区。
10. `npm run check:viewport-overflow`：检查窄屏溢出约束。

- `npm run ci` 与 `verify` 完全相同，CI 调用的是 `ci`。
- `verify` 必须提供 `SITE_URL`：`check:prod-artifacts` 断言 sitemap 存在，而 `astro.config.mjs` 只在 `SITE_URL` 非空时注册 sitemap。
- `verify` 会改写 `tests/fixtures/`，运行前先确认工作树状态，跑完把快照变化一起提交。
- 快照里的 canonical、`og:url` 与 sitemap 地址来自构建时的 `SITE_URL`。用与已有快照不同的地址跑 `verify`，这些 URL 会整体改写，但不会有断言失败。
- 本仓库的快照按 `https://planetarium1001.github.io` 生成（与 `ci.yml` 的 `env.SITE_URL` 同源），本地复跑请用同一地址；换过站点地址后固定用自己站点的地址。
- `check:subpath` 不在 `verify` 内，只在 CI 与手动运行时执行。

## check 链

`npm run check` 依次运行 `astro check` 与 16 个守卫脚本：

| # | 检查 | 内容 |
| --- | --- | --- |
| 1 | `astro check` | Astro 页面、TypeScript 与模板诊断 |
| 2 | `check:svelte` | 编译 `src/**/*.svelte`；后台 Svelte 岛只在 DEV 挂载，`build` 不会编译它们 |
| 3 | `check:svelte-bindings` | 扫描 `.svelte` 的未声明/未导入自由变量（编辑器岛水合回归的防复发门禁） |
| 4 | `check:admin-content-source-boundary` | 扫描 `src/lib/admin-console/content*.ts` 与 `src/pages/api/admin/content/*`，禁止导入 `src/lib/content.ts`、`src/lib/bits.ts` |
| 5 | `check:admin-editor-emoji-boundary` | 断言 `EditorToolbar.svelte` 通过 `EmojiPickerPopover` 接入、emoji 选择器走动态导入、样式注入 shadow root |
| 6 | `check:home-critical-css` | 比对 `src/pages/index.astro` 中 `homeHeadCriticalCss` 的 `String.raw` 快照与 `global.css`、`components/layout.css` 的对应声明 |
| 7 | `check:image-references` | 覆盖 `content/`、`src/test-fixtures/`、`src/data/settings/`、`src/pages/`、`src/components/`、`src/layouts/` 与 `site.config.mjs` 中的图片引用 |
| 8 | `check:font-charset` | 用与 `font:charset` 相同的采集范围重算字符集，与 `tools/charset-common.txt` 比对，并校验 `tools/charset-common.sha256` 戳记 |
| 9 | `font:check` | 校验清单 schema、文件存在性与字节数、SHA-256、生成 CSS 与清单对应、face 范围互斥与 `manifest.inputs` 是否过期 |
| 10 | `check:font-surface` | 按 family+weight 段断言 display/meta/text 角色被各自 base 面覆盖 |
| 11 | `check:doc-contracts` | 校验 `docs/admin.md` 的 9 条行为契约与 `CHANGELOG.md` 最新一段（合计 10 条；`[Unreleased]` 有内容时取它，只有占位句时取最新版本段）的本批行为关键词 |
| 12 | `check:import-boundary` | TypeScript AST 解析 import 图：公开 UI 闭包 admin 模块 ≤300 行、完整闭包 ≤2,600 行；public-chrome 不得 import `node:*`/theme-settings/theme-shared 校验栈；自带负向自检 |
| 13 | `check:admin-console-style` | 后台控制台样式 token 化与坏样例负向自检 |
| 14 | `check:ci-contract` | 最小 YAML 解析断言 `font.yml`（label 触发 + `git add -N` + `git diff --exit-code` 6 条产物 + `font:check`）与 `ci.yml`、`pages.yml` 契约；13 条自检 |
| 15 | `check:font-incremental` | 断言 `font:subset` 热跑命中、0 产物重写、不调用 `font_ops.py`；用 Python 探针桩证伪 |
| 16 | `check:release-version` | 断言版本号在 `package.json`、`.release-please-manifest.json`、`CHANGELOG.md` 最新段、`docs/agents/facts.md`、`content/projects/versicarium/index.md` 五处一致 |
| 17 | `check:content-corpus` | 校验五个集合的 frontmatter、日期写法、站内链接、图片引用与写作约束；`--date-range=FROM..TO` 可限定发布窗口 |

- 脚本都在 `scripts/` 下，多数命令与文件同名，少数不同：`check:prod-artifacts` 对应 `check-production-artifacts.mjs`，`check:svelte` 对应 `check-svelte-components.mjs`，`check:font-charset` 对应 `font-charset.mjs`。
- `check:csp` 与 `check:doc-citations` 不在 `npm run check` 链内：前者依赖构建产物，后者在文档收口时单独跑。
- 改了 `content/**` 必须重跑 `npm run font:build`，否则 `check:font-charset` 会红。
- `check:doc-contracts` 的契约清单在 `scripts/check-doc-contracts.mjs` 的 `CONTRACTS`；换批时替换 CHANGELOG 的 needle，并同步本节。

## 产物检查

四个产物守卫主要读 `dist/`，必须在 `npm run build` 之后运行；`check:touch-targets` 另外按真实加载顺序读后台源样式（`src/styles/components/admin/content/index.css` 起），`check:subpath` 自己构建一次：

| 检查 | 内容 |
| --- | --- |
| `check:prod-artifacts` | 必需文件、robots 的 Sitemap 行、后台路由不进 sitemap、订阅源与 sitemap 链接、canonical 与 `og:url`、后台只读判定、公共页不泄漏后台样式与 token |
| `check:layout-geometry` | 从产物 CSS 与 `<html>` 内联变量解析最终值，检查侧栏、外缘间隙、浮动列与目录按钮的尺寸关系（`GUTTER = 15`、`MIN_RAIL_INSET = 4`） |
| `check:touch-targets` | 按 CSS 规则顺序取最终生效尺寸，交互元素热区不小于 `MIN_TAP_PX = 44`；后台 `.admin-content-*` 目标从源样式按真实顺序解析，阈值 `ADMIN_MIN_TAP_PX = 24`，行内置顶开关仍要 44，例外逐条打印理由 |
| `check:viewport-overflow` | 检查滚动条预留只在桌面生效、`overflow: clip` 的回退、窄屏 body 裁剪与窄屏浮动提示锚点 |

- 后台只读判定包括：产物里不出现后台写入根节点、初始化数据、后台导航或 DEV 专用资源，且 `/admin/` 带 `noindex,nofollow`。
- `check:prod-artifacts` 还要求 `SITE_URL` 非空。
- `check:markdown-smoke` 读已构建的 `dist/checks/markdown-smoke/`，断言提示块、代码块、KaTeX、图片、画廊与 `.md-center`；`Center check` 组要求父级 `div.md-center`、块内 Markdown 正常、不被 callout 改写、正常内容不出现 `md-center--empty`。
- 改了后台页面、样式或首页 critical CSS 后要重新构建再运行这些检查。

## 字体管线

### 生成顺序

`npm run font:build` 依次运行：

1. `font:fetch`：按 `tools/font-sources.json` 准备源字体到 `tools/fonts-src/`；命中 SHA-256 缓存时不联网。
2. `font:charset`：从 `content/`、`src/pages`、`src/components`、`src/layouts`、`src/data/settings`、`site.config.mjs` 与 `tools/charset-base.txt` 收集字符，写入 `tools/charset-common.txt`。
3. `npm run build`：生成 `dist/`，作为角色字符集的唯一来源。
4. `font:roles`：解析 `dist/**/*.html`，输出 `tools/charset-roles.json`。
5. `font:subset`：生成 base/DLC 分片、`src/styles/fonts.generated.css`、`src/styles/fonts.dlc.generated.css` 与 `tools/font-manifest.json`。
6. `npm run build`：让页面产物引用最新 CSS。

- `font:build` 支持 `--skip-fetch`、`--skip-build`、`--skip-final-build`、`--force`。
- `font:subset` 支持 `--plan-only`、`--from-result`（复用上次分片结果，只重建 CSS、清单与戳记）、`--force`（强制完整重建）与 `--preflight-only`（只做 Python 预检与诊断，不删不写）。
- 增量短路（0.2.3，0.2.5 扩到 117 面）：启动先做输入哈希（`manifest.inputs` vs `collectInputHashes()`）、117 面文件清单（size/sha256/文件名哈希/无孤儿）与派生文件（两份 generated CSS + `charset-common.sha256`）三层判定；全一致则零写入、不删 `public/fonts`、不启动 `font_ops.py`；任一层不符退回 repair/rebuild。完整重建前先做 Python 预检，找不到 `fontTools`/`brotli` 时不会先删产物。
- `font:fetch` 命中缓存时不联网，`--offline` 强制离线，`--force` 重新下载；下载后校验 SHA-256 并写 `tools/font-sources.lock.json`。

### 分片设计

分片由当前内容决定，不是固定集合。档位与目标字节在 `scripts/font/config.mjs` 的 `TARGETS`：

| 档位 | 目标 | 说明 |
| --- | --- | --- |
| `core` | 150 KB | 高频字单文件，验收区间 145–165 KB |
| `mid` | 60 KB | `core` 之后的高频字 |
| `meta` | 50 KB | 界面文案与标签 |
| `display` | 40 KB | 标题用字，额外补 300 个高频字作余量 |
| `dlc` | 240 KB | 生僻字，按 `unicode-range` 按需下载 |

- 每个分片还要带 GSUB/GPOS 等表开销；DLC 单块实测 177–312 KB，验收上限 330 KB。
- 当前清单（面数、字节数与 `generatedAt`）只在 [facts.md](../agents/facts.md#字体清单) 记一份，`npm test` 的 `tests/docs-facts.test.ts` 拿它对着 `tools/font-manifest.json` 的 `summary` 逐项校验；本篇不重复记录会随重建变化的数字，重建后先跑该测试再更新 facts.md。
- 常规 CI 不运行 `font:build`（`verify` 只校验已提交资产与当前 `dist`）；字体可重建性由 `.github/workflows/font.yml` 承担：`workflow_dispatch` 或 PR 打 `font-rebuild` label 触发，重建后对 6 条产物路径做 `git diff --exit-code`，清单一致性交给 `font:check`。**`tools/font-manifest.json` 刻意不参与 diff**：每次重建都会改写 `generatedAt`（首次还会写入 `pythonToolchain`），否则门禁永远红。跨平台 WOFF2 字节等价尚未在 Linux CI 实测，首跑若红按已知限制处理。

### 重建代价

- 需要 Python 3 与 `fonttools`、`brotli`；`FONT_PYTHON` 可指定解释器路径。
- `font:subset` 是耗时主体：完整重建约 227s（本机基线，CPU 占用高）；输入未变时增量短路 <1s。`--from-result` 可复用上次分片结果，只重建 CSS 与清单；`--force` 忽略短路强制完整重建。
- 并行化（多进程 subset）做过字节等价实验，但受内存放大与工具链版本漂移影响实测更慢，已回退；后续若重启需空载机器 + 基准工具链 + 117 面 sha256 不变的前提。
- 生成物约 23.4 MB 需要提交；内容变化会改变分片哈希，访客侧出现一次性重新下载。
- CI 不运行 `font:build`，`verify` 只校验已提交的资产与当前 `dist` 是否一致。

### 资产与清单

- `tools/font-sources.json`：源字体路径、SHA-256、版本、镜像地址与是否可变字体。
- `tools/fonts-src/`：下载的源字体与派生实例，不入库，当前约 240 MB；`tools/font-sources.lock.json` 同样被 `.gitignore` 忽略。
- `tools/charset-base.txt`：3500 常用字基线；`tools/charset-frequency.txt`：通用字频先验。
- `public/fonts/base/`：基础分片，分 core、mid、display、meta、latin；`public/fonts/dlc/`：生僻字分片，按 `unicode-range` 下载。
- `tools/font-manifest.json`：schemaVersion 2，记录 families、faces、targets、inputs 与汇总统计。

### 覆盖策略

`src/data/settings/ui.json` 的 `fontCoverage` 控制加载方式，默认 `full`：

- `full`：加载基础字体与 DLC 两张 CSS，生僻字按 `unicode-range` 下载。
- `common`：只加载基础字体 CSS，生僻字交给系统字体，不请求 DLC。
- `src/layouts/BaseLayout.astro` 根据该值决定是否输出 DLC 样式。
- `font:coverage` 区分「源字体本来没有」与「生成时漏掉」：前者按系统回退处理，后者在 `--strict` 下失败；同时校验 `tools/charset-roles.json` 与当前 `dist` 是否一致。
- 源字体本身覆盖不全：Noto Serif SC 与 LXGW WenKai Lite 都只含部分扩展区字符，manifest 的 `sourceCjkRanges` 记录实际范围。
- `src/lib/fonts/registry.ts` 只把拉丁等宽字体（JetBrains Mono、Fira Code）注册给 Astro Fonts API，`system-mono` 不产生字体请求。
- `public/fonts/`、生成 CSS、`tools/charset-*` 与 `tools/font-manifest.json` 由维护者提交；改了内容或字体选择后重新生成并一起提交。

## 测试组织

- `vitest.config.ts` 默认 Node 环境，`pool: 'threads'`，`include` 为 `tests/**/*.test.ts`，单测与钩子超时均为 15 秒，并开启 `resolve.preserveSymlinks`。
- 需要 DOM 的用例在文件首行写 `// @vitest-environment jsdom`；`vitest 4` 已移除 `environmentMatchGlobs`。
- 用例文件数会随修复增长，统计以 `tests/**/*.test.ts` 为准。

| 范围 | 文件 |
| --- | --- |
| 后台内容、图片、媒体与编辑器 | `tests/admin-*.test.ts` |
| 前台列表、目录、筛选与弹窗 | `tests/*-client.test.ts`、`tests/*-dialog*.test.ts`、`tests/*-filter*.test.ts` |
| Markdown、关于页指令与末尾链接 | `tests/markdown-*.test.ts`、`tests/about-directives.test.ts`、`tests/trailing-links.test.ts` |
| 设置、日期、路由与归档 | `tests/theme-settings.test.ts`、`tests/date-*.test.ts`、`tests/*-routing.test.ts`、`tests/archive-*.test.ts` |
| 时区 | `tests/site-timezone.test.ts`、`tests/admin-theme-timezone.test.ts`、`tests/content-entry-timezone.test.ts`、`tests/display-date-entry-timezone.test.ts`、`tests/archive-entry-timezone.test.ts`、`tests/admin-content-entry-timezone.test.ts`、`tests/admin-content-write-plan.test.ts`、`tests/admin-frontmatter-field-copy.test.ts` |
| 居中与摘要 | `tests/markdown-center-directive.test.ts`、`tests/markdown-raw-html-align.test.ts`、`tests/excerpt-entities.test.ts` |
| 文档事实 | `tests/docs-facts.test.ts` |
| 页面快照与 Markdown 夹具 | `tests/fixtures/`、`src/test-fixtures/` |

- 写入类用例通过 `tests/admin-content-write-fixture.ts` 在系统临时目录里搭内容目录，结束后清理，不碰仓库内容。
- `tests/fixtures/` 是 9 个从 `dist/` 复制的快照：5 个列表页 HTML、1 篇文章页 HTML 与 3 个 `index.json`。
- 文章页快照按「有 `<h2 id=>` 且非 `noindex`」挑选，保证目录与浮动操作列有可断言结构（`scripts/refresh-client-test-fixtures.mjs`）。
- `tests/docs-facts.test.ts` 校验 `docs/agents/facts.md` 与 `package.json`、`.release-please-manifest.json`、`tools/font-manifest.json` 的一致性，并在 facts.md 里找不到版本、命令链、路由、字体数字时红。
- 客户端用例依赖真实渲染后的 `data-*` 属性、内联 JSON 与脚本加载顺序；改了列表页或文章页的服务端输出后，重新构建并提交刷新后的快照。

## 浏览器与交互约定

- 项目卡与列表卡的键盘焦点背景依赖 `:has(:focus-visible)`（`src/styles/projects-page.css`、`src/styles/components/lists.css`）；不支持 `:has()` 的内核退化为没有整卡背景。
- 输入方式记录在 `<html data-input>`，由 `src/scripts/input-modality.ts` 更新；触屏会把指针上报成 `hover: hover`，因此悬停视觉以该标记为准。
- 触屏 tap 后的 800ms 内忽略兼容鼠标事件，`:hover` 不会粘住。
- 主题切换涟漪使用 View Transitions（`src/scripts/sidebar-theme.ts`）；不支持该 API 或用户偏好减少动效时直接切换。
- 指针或触屏点按产生的 `:focus` 不画浏览器默认描边；按 Tab 或再次移动鼠标后恢复设计焦点环。

## CI 与发布联动

- `.github/workflows/ci.yml` 在推送到 `main` 或向 `main` 提 PR 时运行：解析 Node 版本，`npm ci`，再以 `SITE_URL=https://planetarium1001.github.io` 执行 `npm run ci`。
- `SITE_URL` 只给 origin；CI 不设置 `ASTRO_VERSICARIUM_BASE_PATH`，所以 CI 产物按根路径构建，Pages 部署时的子路径由 `pages.yml` 提供。
- `ci` 之后运行 `npm run check:subpath`：从 `package.json` 的 `homepage` 推导子路径，真实构建一次并扫描重复 base、不可解析 URL 与缺部署 base 的站内 URL。
- `.github/workflows/pages.yml` 在推送到 `demo` 或手动触发时运行，构建后先运行 `node ./scripts/check-deployment-base.mjs` 再发布。
- `.github/workflows/font.yml` 与 `.github/workflows/security.yml` 分别负责字体重建与每周生产依赖审计，触发方式见文件头注释。
- `.github/workflows/release-please.yml` 只接受手动触发，维护发布 PR 与 `CHANGELOG.md`。
- `.github/workflows/release.yml` 只接受手动触发，校验标签与 `package.json` 版本一致，用 `git archive` 打包已跟踪文件为 `astro-versicarium-<version>.zip`，生成 `SHA256SUMS` 并上传到已存在的 Release。

分支模型与部署变量见 [deploy.md](deploy.md)，版本策略与产物命名见 [release.md](release.md)，`theme:update` 的合并规则见 [provenance.md](provenance.md)。
