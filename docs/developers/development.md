# 开发

常规构建只校验模板编译与 frontmatter，无法拦截后台代码混入公开包、字体分片漏字或文档引用漂移。仓库通过 16 道源码守卫与十步 `verify` 链执行自动化门禁。

本地开发要求 Node.js 22.23.4 及以上版本；首次初始化见[安装与运行](../install.md)。

## 环境与 Node 解析

`package.json` 的 `engines.node` 为 `>=22.23.4`（未开 `engine-strict`）。低版本仅报 `EBADENGINE`，启动 `npm run dev` 或构建时阻断。

`.nvmrc` 锁定建议版本 `24.22.1`，供本地与 CI 对齐运行时。依赖由 `package-lock.json` 锁定，常规与 CI 均用 `npm ci`，仅升级依赖时用 `npm install`。

| 工作流 | Node 解析顺序 |
| --- | --- |
| `.github/workflows/ci.yml` | `.nvmrc` → `package.json` 的 `engines.node` → `24` |
| `.github/workflows/pages.yml` | `.nvmrc` → `24` |
| `.github/workflows/release.yml` | `.nvmrc` → `24`（`release-please.yml` 不安装 Node） |

日常开发、单测与构建不依赖 Python，仅重建字体子集时需 Python 3 及 `requirements.txt` 中的 `fonttools` 与 `brotli`。

- `scripts/font/python.mjs` 按 `.venv` → `FONT_PYTHON` → `PATH` 的 `python3` 解析，未命中时输出初始化命令。
- `font:subset` 将 `fonttools` 与 `brotli` 版本写入 `manifest.inputs.pythonToolchain`。
- 压缩库小版本变化会改变 WOFF2 输出哈希，`font:check` 检测到版本偏离时直接报错。

## 全部命令

`package.json` 共定义 50 个 script，按职责分为五组。

开发与构建：

| 命令 | 用途 |
| --- | --- |
| `npm run dev` / `predev` | 启动 `astro dev`（`server` 输出，挂载 `/api/admin/*`）；`predev` 自动触发 `scripts/favicon.mjs` |
| `npm run dev:clean` | 清理 `node_modules/.vite` 缓存后启动开发服务器 |
| `npm run build` / `prebuild` | 输出纯静态产物至 `dist/`；`prebuild` 自动生成站点图标派生件 |
| `npm run postbuild` | `build` 后自动运行 `scripts/check-csp.mjs`，将内联脚本 SHA-256 写入 `dist/_headers` |
| `npm run preview` | 启动 `astro preview`，本地预览 `dist/` 静态产物 |
| `npm run new:bit` | 在 `content/bits/` 下生成 `bits-YYYY-MM-DD-HHmm` 草稿目录 |
| `npm run theme:update` | 按 `theme.json` 执行三方合并；支持 `-- --check` 预演与 `-- --include-fonts` 同步字体 |

总控检查与测试：

| 命令 | 用途 |
| --- | --- |
| `npm run check` / `npm test` | 执行 `astro check` 与 16 个源码守卫；运行 `vitest run --config ./vitest.config.ts` |
| `npm run verify` / `npm run ci` | 执行十步完整校验链路；`ci` 等同 `verify`，供 `.github/workflows/ci.yml` 调用 |
| `npm run test:fixtures` | 从最新构建的 `dist/` 刷新 `tests/fixtures/` 页面快照 |
| `npm run test:islands` | 以 `VITEST_ISLANDS=1` 挂载后台编辑器三个 Svelte 工作区执行水合测试 |
| `npm run audit:prod` | 执行生产依赖高危审计（`security.yml` 每周一 03:30 触发，不纳入 PR CI） |
| `npm run smoke:cloud-images` | 在 `ASTRO_WHONO_CLOUD_SMOKE=1` 时验证对象存储上传、列举与清理流程 |

源码、产物守卫与字体管线：

| 命令 | 用途 |
| --- | --- |
| `npm run capture:docs-images` | 通过 Chrome CDP 重拍 `docs/images/` 的 12 张截图（支持 `--only` / `--base` / `--dev-base`） |
| `npm run check:doc-citations` | 扫描 `README.md` 与 `docs/**`，禁止出现随源码漂移的文件加行号引用 |
| 其余 15 个 `check:*` 与 `font:check` | 组成 `npm run check` 的源码级守卫，详见下节「`check` 链」17 项清单 |
| `npm run check:prod-artifacts` | 校验必需页面、sitemap、订阅源、canonical 与生产包中后台的只读隔离 |
| `npm run check:csp` | 扫描 `dist/` 生成 CSP `sha256` 写入 `dist/_headers`（`-- --check` 仅校验不写盘） |
| `npm run check:layout-geometry` | 解析产物 CSS 与内联变量，校验侧栏、留白（`GUTTER=15`）与浮动操作列几何关系 |
| `npm run check:touch-targets` | 校验公开产物触控热区 `>= 44px`，并按加载序解析后台源样式 `.admin-content-*` 目标 |
| `npm run check:viewport-overflow` | 校验桌面滚动条预留、`overflow: clip` 回退、窄屏横向裁切与提示框锚点 |
| `npm run check:subpath` | 从 `homepage` 推导子路径做真实构建，扫描重复 base、不可解析 URL 与缺部署 base 的链接 |
| `npm run check:markdown-smoke` | 校验 `dist/checks/markdown-smoke/` 的提示块、代码工具栏、KaTeX、画廊与 `:::center` |
| `npm run check:perf-budget` | 只读扫描 `dist/`，对 HTML、首屏 JS/CSS、资源数量与字体体积执行预算断言 |
| `npm run font:fetch` / `font:charset` | 下载校验源字体至 `tools/fonts-src/`；采集全站字符重算 `tools/charset-common.txt` |
| `npm run font:roles` / `font:subset` | 从 `dist/` 提取五类角色字符集；切分 WOFF2 分片、样式表与 `tools/font-manifest.json` |
| `npm run font:build` | 编排完整的六步字体生成流程 |
| `npm run font:check` / `font:coverage` / `font:report` | 校验清单与分片哈希；检查字符覆盖率（`-- --strict` 阻断漏字）；输出典型页面字体体积估算 |

- `scripts/favicon.mjs` 派生至 `public/images/site/generated/`，记录写 `tools/favicon-generated.json`。
- 运行 `check:perf-budget` 前须先执行 `SITE_URL=https://planetarium1001.github.io npm run build`。
- 字体面数与字节数仅在 [facts.md](../agents/facts.md#字体清单) 维护唯一台账，本页不重复记录动态数值。

## verify 的十个步骤

`npm run verify`（与 `npm run ci` 等价）按先后依赖串联十步，拦截跨编译边界回归：

1. `npm run check`：只读校验源码、设置与已提交字体资产。
2. `npm run build`：生成静态 `dist/`（连带触发 `prebuild` 与 `postbuild`）。
3. `npm run font:coverage -- --strict`：比对 `dist/` 与字体清单，阻断分片漏字或改文未重切字库。
4. `npm run test:fixtures`：从最新 `dist/` 刷新 `tests/fixtures/` 页面快照。
5. `npm test`：运行全量 Vitest 用例。
6. `npm run test:islands`：执行后台编辑器 Svelte 岛水合测试。
7. `npm run check:prod-artifacts`：校验生产产物完整性、sitemap 与后台只读隔离。
8. `npm run check:layout-geometry`：校验侧栏、留白、浮动列与目录按钮几何关系。
9. `npm run check:touch-targets`：校验公开产物与后台源样式触控热区下限。
10. `npm run check:viewport-overflow`：校验窄屏横向裁切与桌面滚动条预留。

```bash
SITE_URL=https://planetarium1001.github.io npm run verify
```

- `SITE_URL` 必填：为空时不注册 sitemap，第 7 步会因缺少 `sitemap-index.xml` 失败。
- 本仓库的快照按 `https://planetarium1001.github.io` 生成，源仓库复跑固定用该地址；派生站点用自身正式地址。
- 第 4 步会更新 `tests/fixtures/`，合理快照变更需一并提交。
- `check:subpath` 会用子路径覆盖 `dist/`，不纳入 `verify`，仅在 CI 与子路径验收时运行。

## check 链与产物守卫

`npm run check` 依次执行 `astro check` 与 `scripts/` 下的 16 个守卫脚本：

| # | 检查 | 校验范围与防回归目标 |
| --- | --- | --- |
| 1 | `astro check` | Astro 模板、组件 Props 与全仓 TypeScript 类型诊断 |
| 2 | `check:svelte` | 编译 `src/**/*.svelte`（`check-svelte-components.mjs`），防止仅 DEV 挂载的后台岛语法损坏 |
| 3 | `check:svelte-bindings` | 扫描 `.svelte` 中未声明且未导入的自由标识符，防止水合期引用异常 |
| 4 | `check:admin-content-source-boundary` | 禁止后台内容读写模块反向导入依赖 Astro 集合缓存的 `src/lib/content.ts` 与 `bits.ts` |
| 5 | `check:admin-editor-emoji-boundary` | 断言 `EditorToolbar.svelte` 动态按需引入 emoji 选择器且样式隔离于 shadow root |
| 6 | `check:home-critical-css` | 比对 `src/pages/index.astro` 内联首屏 CSS 快照与 `global.css`、`components/layout.css` 规则一致性 |
| 7 | `check:image-references` | 检查 `content/`、测试夹具、设置、页面组件与 `site.config.mjs` 的本地图片断链 |
| 8 | `check:font-charset` | 执行 `font-charset.mjs --check`，核对全站字符集与 `tools/charset-common.sha256` 新鲜度 |
| 9 | `font:check` | 校验 `tools/font-manifest.json` schema、WOFF2 分片字节与哈希、CSS 映射、`unicode-range` 互斥及输入戳记 |
| 10 | `check:font-surface` | 按 `family+weight` 断言 `display`、`meta`、`text` 角色均被 base 分片覆盖，防浏览器合成字重 |
| 11 | `check:doc-contracts` | 校验 `docs/admin.md` 9 条契约与 `CHANGELOG.md` 最新段关键词（换版本批次时同步更新 `CONTRACTS`） |
| 12 | `check:import-boundary` | AST 解析 import 图：公开 UI 闭包后台模块 `<= 300` 行、全闭包 `<= 2,600` 行，`public-chrome` 禁引 `node:*` 与校验栈 |
| 13 | `check:admin-console-style` | 检查后台控制台样式 token 规范（字号、圆角、焦点环、断点、触控端）及负向样例自检 |
| 14 | `check:ci-contract` | 离线解析 `font.yml`、`ci.yml`、`pages.yml` 的触发条件、产物比对与权限契约（含 13 条自检） |
| 15 | `check:font-incremental` | 验证输入未变时 `font:subset` 增量短路命中、零分片重写且不启动 `font_ops.py` |
| 16 | `check:release-version` | 断言 `package.json`、Release Please 清单、`CHANGELOG.md`、`facts.md` 与内置项目卡五处版本一致 |
| 17 | `check:content-corpus` | 跨集合校验字段、日期、站内链接、图片与禁用词（支持 `--date-range=FROM..TO`） |

修改模板或全局样式后，须先重新执行 `npm run build` 再运行产物守卫。

- `check:touch-targets` 另从 `src/styles/components/admin/content/index.css` 按序解析仅 DEV 加载的后台源样式。
- `check:markdown-smoke` 校验 `dist/checks/markdown-smoke/` 的提示块、代码块、KaTeX、画廊与 `div.md-center`。

## 字体管线

仓库结合 DOM 排版角色与字频先验，将源字库切分为体积受控的 WOFF2 分片（精确面数见 `facts.md`）。首屏仅加载高频 base 分片，低频字放入 DLC 按 `unicode-range` 按需拉取。

`npm run font:build`（支持 `--skip-fetch`、`--skip-build`、`--skip-final-build`、`--force`）串联六步：

1. `font:fetch`：按 `tools/font-sources.json` 拉取源字体至 `tools/fonts-src/`（支持 `--offline`）。
2. `font:charset`：汇总内容、源码与 `tools/charset-base.txt`，写入 `tools/charset-common.txt`。
3. `npm run build`：首轮构建 `dist/`，供提取含组件模板与日期格式化的真实 DOM 用字。
4. `font:roles`：解析 `dist/**/*.html`，输出五类角色字符映射至 `tools/charset-roles.json`。
5. `font:subset`：切分 `public/fonts/{base,dlc}/` WOFF2，生成字体 CSS 与 `tools/font-manifest.json`。
6. `npm run build`：二次构建，使最终 HTML 引用带最新哈希的字体 CSS。

| 档位 | 单片目标 | 说明 |
| --- | --- | --- |
| `core` | 150 KB | 最高频正文字单文件，验收区间 145–165 KB |
| `mid` | 60 KB | 紧随 `core` 之后的次高频字 |
| `meta` | 50 KB | 导航、日期、标签等界面文案用字 |
| `display` | 40 KB | 页面与文章标题用字，额外补充 300 个高频字余量 |
| `dlc` | 240 KB | 低频与生僻字，浏览器按 `unicode-range` 按需请求（验收上限 330 KB） |

- `font:subset` 支持 `--plan-only`、`--from-result`、`--force` 与 `--preflight-only`。
- 三层增量短路依次核对输入哈希、WOFF2 分片与生成 CSS，全命中时 `< 1s` 零写入退出。
- 完整重建前先跑 Python 预检，缺少依赖时直接报错中止，不会清空既有字体产物。
- `tests/docs-facts.test.ts` 将 `facts.md` 与 `tools/font-manifest.json` 逐项核对，重建字库后需同步更新台账。
- `font.yml` 按需重建并比对 6 条产物路径（不含每次更新 `generatedAt` 的 `tools/font-manifest.json`）。
- 分片、字体 CSS 与 `tools/` 清单入库（约 23.4 MB）；`tools/fonts-src/` 与 `font-sources.lock.json` 忽略。
- `ui.json` 的 `fontCoverage` 默认 `full` 按路由 `pageCharsets` 按需挂载 DLC，`common` 仅加载 base。
- `font:coverage` 依据 `sourceCjkRanges` 区分源字体未收录（允许回退）与切分遗漏（`--strict` 判败）。
- 代码等宽字体由 `src/lib/fonts/registry.ts` 注册至 Astro Fonts API，选用 `system-mono` 时零网络请求。

## 测试、交互与 CI 联动

`vitest.config.ts` 默认用 Node `threads` 池（超时 15s，`preserveSymlinks`）；客户端测试首行声明 `// @vitest-environment jsdom`。

| 覆盖范围 | 测试文件与目录 |
| --- | --- |
| 后台读写与前台交互 | `tests/admin-*.test.ts`、`tests/*-client.test.ts`、`tests/*-dialog*.test.ts`、`tests/*-filter*.test.ts` |
| Markdown 管线与指令 | `tests/markdown-*.test.ts`、`tests/about-directives.test.ts`、`tests/trailing-links.test.ts` |
| 主题设置、日期、路由与归档 | `tests/theme-settings.test.ts`、`tests/date-*.test.ts`、`tests/*-routing.test.ts`、`tests/archive-*.test.ts` |
| 站点与条目双层时区及写回 | `tests/site-timezone.test.ts`、`tests/admin-theme-timezone.test.ts`、`tests/content-entry-timezone.test.ts`、`tests/display-date-entry-timezone.test.ts`、`tests/archive-entry-timezone.test.ts`、`tests/admin-content-entry-timezone.test.ts`、`tests/admin-content-write-plan.test.ts`、`tests/admin-frontmatter-field-copy.test.ts` |
| 居中指令、`align` 与摘要实体 | `tests/markdown-center-directive.test.ts`、`tests/markdown-raw-html-align.test.ts`、`tests/excerpt-entities.test.ts` |
| 文档事实台账与构建快照 | `tests/docs-facts.test.ts`、`tests/fixtures/`（9 份真实构建快照）、`src/test-fixtures/` |

- 后台写盘测试通过 `tests/admin-content-write-fixture.ts` 在系统临时目录执行，不触碰仓库真实内容。
- 修改列表或文章服务端模板后，须重新构建并提交刷新后的 `tests/fixtures/` 快照。
- 整卡键盘高亮依赖 `:has(:focus-visible)`；点按 `:focus` 隐藏外框，按 Tab 或移动指针恢复焦点环。
- `input-modality.ts` 维护 `<html data-input>`，屏蔽触屏后 800ms 合成鼠标事件防 `:hover` 粘连。
- 主题切换基于 View Transitions API，不支持或开启 `prefers-reduced-motion` 时瞬时切换。
- `ci.yml` 以 `SITE_URL=https://planetarium1001.github.io` 跑根路径 `npm run ci`，确保快照同源。
- 随后 `ci.yml` 运行 `npm run check:subpath`，扫描重复 base、不可解析 URL 与缺部署 base 的站内 URL。

双分支部署、五处版本一致性与三方合并规则分别见 [deploy.md](deploy.md)、[release.md](release.md) 与 [provenance.md](provenance.md)。
