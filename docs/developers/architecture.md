# 架构

## 范围

本篇覆盖：目录分层、模块边界、数据流、路由模型、开发与生产运行模式、设置与站点时区解析、布局与样式组织、Markdown 管线、构建流程。前置：仓库能本地运行，见[安装与运行](../install.md)。

## 目录分层

| 路径 | 职责 |
| --- | --- |
| `content/` | 作者内容，按集合分目录；条目目录可带 `images/`、`files/`、`assets/` |
| `src/content.config.ts` | 五个集合的 schema 与加载器声明 |
| `src/pages/` | 页面、JSON、RSS、robots 与后台接口 |
| `src/layouts/` | `BaseLayout` 负责壳层、head、字体与浏览数据槽位；`ArticleLayout` 负责文章页 |
| `src/components/` | 展示组件；`components/admin/` 主要供后台页面使用，公开侧栏只允许复用 `AdminIcon.astro`（由 `check:import-boundary` 守） |
| `src/lib/` | 内容读取、路由模型、归档、设置解析、时区、Markdown 辅助与后台逻辑 |
| `src/lib/public-chrome/` | 公开端借用的常量/存储键/导航助手（首页导语链接、导航装饰默认值、UI 偏好存储键）；零 `node:*`、零 `theme-settings`、零后台依赖 |
| `src/lib/settings/` | 设置分层：`schema`（类型/默认值）、`read`（唯一 IO/缓存/revision）、`public`（公开派生，含站点时区控件状态）、`editor`（后台 canonicalize 入口） |
| `src/lib/admin-console/` | 后台读写、内容与图片索引、设置校验、写队列与文件事务；公开端不得 import，唯一例外是 `routes.ts`/`admin-icon-names.ts` 的导航与图标表 |
| `src/lib/fonts/` | 字体注册表与 Astro Fonts API 选择 |
| `src/plugins/` | Markdown 处理、HTML 白名单与关于页指令 |
| `src/integrations/` | 构建期复制内容附件、接管根路径图标 |
| `src/scripts/` | 浏览器端脚本；`admin-*` 只在开发环境加载 |
| `src/styles/` | 样式入口、组件样式与生成的字体 CSS |
| `src/data/settings/` | 五个设置 JSON |
| `public/` | 静态资源，以及生成的图标与字体 |
| `scripts/` | 检查、字体生成、`new:bit`、`theme:update` |
| `tools/` | 字符集基线、字体清单与生成标记 |
| `tests/` | Vitest 用例与页面快照 |

## 关键入口

| 文件 | 职责 |
| --- | --- |
| `astro.config.mjs` | `output`、部署 base、集成、字体注册、Markdown 处理器与站点时区快照注入 |
| `site.config.mjs` | `SITE_URL`、`CONTENT_ROOT`、`DEFAULT_SITE_TIMEZONE` 与每页条数 |
| `src/content.config.ts` | 五个集合的 schema 与加载器声明 |
| `src/lib/content.ts` | 公开内容查询：`getPublished()`、列表与弹窗数据 |
| `src/utils/site-timezone.ts` | 站点时区优先级的唯一实现：`SITE_TIMEZONE` > `site.json` > 默认值 |
| `src/utils/timezone.ts` | 时区纯函数：IANA 校验、候选清单与搜索、偏移与本地时间预览 |
| `src/lib/entry-timezone.ts` | 条目生效时区：`getEntryTimezone(entry)` = 条目 `timezone` ?? 站点时区 |
| `src/lib/theme-settings.ts` | 设置读取的兼容 barrel：同名 re-export `src/lib/settings/` 的公开导出，57 个既有导入点路径不变；新代码按用途直接 import `settings/read`、`settings/public` 或 `settings/schema` |
| `src/pages/` | 路由层：页面、`index.json`、RSS、robots 与后台接口 |
| `src/plugins/markdown-pipeline.mjs` | Markdown 处理器组装与能力契约（含 `:::center`） |
| `src/scripts/` | 浏览器端入口，由布局与页面按需加载 |
| `scripts/` | 检查、字体生成、`new:bit` 与 `theme:update` |

## 模块边界

- 配置层：`astro.config.mjs` 负责 `output`、部署 base、集成、字体与 Markdown 处理器；`site.config.mjs` 提供 `SITE_URL`、`CONTENT_ROOT`、默认时区与每页条数。该模块会被浏览器端 Svelte 岛间接引入，因此只读 `process.env` 且不直接依赖 `process`。
- 加载层：`src/content.config.ts` 声明集合，`src/lib/content-loader.ts` 实现 `entryDirLoader`，`src/lib/content-entry-files.ts` 决定条目主文件。
- 时区层：`src/utils/site-timezone.ts` 只负责站点时区优先级与浏览器快照，`src/utils/timezone.ts` 放纯函数（校验/候选/搜索/偏移/预览），`src/lib/entry-timezone.ts` 只负责「条目时区 ?? 站点时区」。三处互不反向依赖，内容 schema、展示层与后台从同一组函数取生效时区。
- 路由层：`src/pages/**` 生成静态路径；`src/lib/blog-routing.ts` 与 `src/lib/project-routing.ts` 是不依赖 `astro:content` 的纯函数模型。版本组的路由只在 `blog-routing.ts` 里判定，内容系列不参与任何路由判定，由 `src/lib/blog-series.ts` 单独组织分组、次序与序号。
- 动态模块分三块：`src/lib/bits-public-routing.ts` 管 `/bits/` 路径与 `#bit-<id>` 锚点，`src/lib/bits-card-view-model.ts` 管卡片视图模型，`src/lib/bits.ts` 管查询与索引。
- 后台：页面在 `src/pages/admin/`，接口在 `src/pages/api/admin/`；能力表在 `src/lib/admin-console/content-collections.ts`，条目契约在 `src/lib/admin-console/content-entry-contract.ts`。
- 公开/后台分层（ARCH-01）：公开入口（`src/pages/index.astro`、`src/pages/blog/[slug].astro`、`src/pages/archive/index.astro`、`BaseLayout`、`Sidebar`、`SidebarPublicNav`）只从 `src/lib/public-chrome/` 与 `src/lib/settings/public` 取常量/助手（`settings` 门面内部的 `read.ts` 与允许清单内的 `AdminIcon`/`routes`/`admin-icon-names` 除外），不再从后台主题控制台 barrel 直接取。`node scripts/check-import-boundary.mjs` 用 import 图（TypeScript AST 解析 astro frontmatter 与 `<script>`，不是源码 grep）断言两层指标：
  - **Layer 1 公开 UI 闭包**：从三个公开页出发、把 `src/lib/settings/**` 与 `src/lib/theme-settings.ts` 视为 settings 门面边界不再下钻，admin 模块（`src/lib/admin-console/**` + `src/components/admin/**`）行数 ≤300（审计基线 2,609 → 291）。只允许 `components/admin/AdminIcon.astro`、`admin-console/routes.ts`、`admin-icon-names.ts` 三个图标/导航表模块，任何新增后台依赖直接红。
  - **完整闭包**（含 settings 门面内部）：迁移前 2,631 行 → 当前 2,499 行，门禁上限 2,600（高于当前、低于迁移前，超过即失败）；脚本同时打印当前值与上限。`src/lib/public-chrome/**` 另有硬规则：不得 import `node:*`、`theme-settings.ts`、theme-shared 校验栈或任何后台模块。
  - 门禁自带负向样例自检（Layer 1 超 300、full closure 被抬高、theme-shared barrel、`node:*`、theme-settings、校验栈），自检不过则脚本自身失败。
- 浏览数据只给槽位与写入 API：槽位组件是 `src/components/ViewStats.astro`，写入函数在 `src/lib/view-stats.ts`，接入点 `src/scripts/view-stats.ts` 当前只有 `export {}`，仓库内没有统计实现。
- 浏览器端入口按页面加载，不按 `src/scripts/` 目录全量罗列。以下是页面实际加载的入口，入口按路径 grep 定位。

| 加载方 | 入口 |
| --- | --- |
| `src/layouts/BaseLayout.astro` | `input-modality`、`article-dates`、`page-subtitle`、`sidebar-theme`、`sidebar-rail-nav`、`sidebar-floating-actions`、`sidebar-reading`；另加载 `view-stats` 并调用 `dispatchViewStatsReady()` |
| `src/layouts/ArticleLayout.astro` | `article-toc`、`lightbox` 的 `initArticleLightbox` 与 `initCodeCopyButtons` |
| `src/pages/index.astro` | `page-pagination` |
| `src/pages/archive/index.astro` | `entry-search`、`archive-scope` |
| `src/pages/devlog/index.astro` | `devlog-excerpts`、`devlog-drawer`、`devlog-filter`、`page-pagination` |
| `src/pages/projects/index.astro` | `projects-dialog` |
| `src/components/BlogPageView.astro` | `entry-search` |
| `src/components/BitsPageView.astro` | `entry-search`、`bits-search`、`bits-year-filter`、`bits-lightbox`、`bits-dialog` |
| `src/components/ArticleVersionNotice.astro`、`src/components/ArticleSeriesNotice.astro` | `article-version-drawer`（两套抽屉共用 `[data-article-drawer]` 的交互脚本） |
| `src/pages/admin/theme/index.astro` | `admin-console/index` |
| `src/pages/admin/resources/index.astro` | `admin-resources/index` |
| `src/pages/admin/data/index.astro` | `admin-data/index` |
| `src/pages/admin/content/index.astro` | `admin-content/filter-menus` |
| `src/components/admin/AdminContentEditPage.astro` | `admin-content/editor-recovery` |

后台编辑器与列表操作另用 Svelte 岛（`client:only="svelte"`），由 `src/components/admin/admin-content-editor-islands.ts` 按集合选择 `BlogEditorIsland`、`BitsEditorIsland` 或 `AboutEditorIsland`。

## 数据流

- 内容：`content/` → `entryDirLoader` 读取主 Markdown、拆分 frontmatter、调用 `context.renderMarkdown` 与 `context.parseData` → 写入 `context.store`。
- 主文件顺序为 `index.md` → 目录内唯一 `.md` → 唯一标了 `entry: true` 的文件；没有候选或候选多于一个时报错（`src/lib/content-entry-files.ts`）。
- 日期与时区：`src/content.config.ts` 先校验条目 `timezone`，再用生效时区解析 `date` / `publishedAt` / `updatedAt` 与 `versions[].date`，输出 `date`、`dateText`、`dateHasTime` 等派生字段；无偏移写法按条目时区解释，带 `Z` / `±HH:mm` 的写法是绝对时刻。公开端从 `getEntryTimezone(entry)` 取生效时区，不各自拼回落逻辑。
- `getPublished()` 在开发环境默认包含草稿，生产构建过滤草稿；生产构建对缺少 `publishedAt` 的博客条目逐条告警（`src/lib/content.ts`）。
- 页面：`src/pages/**` 在构建期调用 `src/lib/content.ts` 的查询函数，渲染完整列表与正文。
- 浏览器：页面输出 `index.json`、`data-*` 属性与内联 JSON，脚本据此做筛选、搜索、分页与弹窗，不请求后台。文章页与列表的时间元素带 `data-site-timezone`（条目生效时区）与 `data-date-kind`，`article-dates` 只在访客时区不同且显示时分时追加时区短名。
- `/blog/index.json`、`/bits/index.json`、`/archive/index.json` 为浏览器端提供筛选、搜索与计数数据；分页由 `data-page-size` 与已渲染条目计算。`/blog/index.json` 额外输出 `series` 与 `seriesKeys`（`series:<slug>`），`entry-search` 把系列键并进同一套标签键。
- 设置：`src/data/settings/*.json` → `src/lib/settings/`（`read.ts` 读盘/缓存 + `resolve*.ts` 纯解析，`theme-settings.ts` 为兼容 barrel）→ 页面与后台共用同一份快照。
- 浏览数据：`ViewStats.astro` 输出 `[data-view-stats]` 与 `[data-view-stat-value]`，站点在 `src/scripts/view-stats.ts` 取数后调用 `setViewStatValue()`。
- 附件：`src/integrations/content-assets.mjs` 在 `astro:build:done` 复制被引用的附件到 `dist/content-assets/`。

## 路由模型

- 站内链接统一走部署 base：`ASTRO_VERSICARIUM_BASE_PATH` 在 `astro.config.mjs` 归一化为 `/` 或 `/<segment>/`，`trailingSlash` 固定 `always`。
- `createWithBase()`（`src/utils/format.ts`）处理源码链接，`withDeploymentBase()`（`src/plugins/markdown-pipeline.mjs`）处理 Markdown 正文；对已经带 base 的图片 URL 幂等。
- 博客：分组键为 `versionGroup:<versionGroup>` 或 `single:<id>`；路由类型为 `latest-stable`、`latest-dated`、`latest-alias`、`version`，细节见 [content.md](content.md#版本线路由与内容系列)。
- 内容系列：`src/lib/blog-series.ts` 用 `buildBlogSeriesIndex()` 把路由分组投影成系列索引，同一版本组只贡献一行（取最新版），排序为 `seriesOrder` 升序 → `date` 升序 → 条目 ID。
- 系列筛选键是命名空间化的标签键 `series:<slug>`，由 `getSeriesTagKey()` / `getSeriesFilterHref()` 生成，与标签共用 `?tags=`、`mode` / `ops` 与同一个表达式引擎；`/archive`、`/bits` 不输出系列区块。
- 项目：公开地址是 `/projects/#<anchor>`，最新版用稳定 `slug` 或压平条目 ID，历史版用压平条目 ID。
- 动态：唯一列表页 `/bits/`，锚点为 `#bit-<entry.id>`。
- 归档：`src/lib/archive.ts` 合并博客版本、项目文档版本与 devlog，按年月分组；分组键与行日期文本取 `dateText`，不随条目时区漂移；行排序用绝对时刻。`versionMode` 来自 `page.archive.versionMode`。
- `SITE_URL` 为空时不注册 sitemap，`robots.txt` 不写 Sitemap 行，canonical 与 `og:url` 省略。

## 开发与生产运行模式

- `astro.config.mjs` 用 `NODE_ENV` 选择 `output`：`astro dev` 为 `server`，`astro build` 为 `static`。
- Svelte 集成只在非生产构建注册，后台的交互岛只在开发环境出现。
- 后台写入由 `import.meta.env.DEV` 门禁：四个可写页面在构建期照常生成，`isDev` 为假时渲染只读提示，不渲染表单与后台脚本。
- `/admin/content/<集合>/_edit/<条目 ID>/` 的 `getStaticPaths` 在生产构建返回空数组。
- `/api/admin/**` 在非开发环境返回 404；内容、图片、预览与站点图标上传接口额外放行 `process.env.VITEST`，供测试直接调用。
- 写入请求先过同源校验：JSON 要求 `application/json`，上传要求 `multipart/form-data`，`Origin` 或 `Referer` 必须同源。
- 公开页面在构建期渲染完整内容，无 JavaScript 也能阅读；筛选、搜索、分页与弹窗只操作已渲染的页面。
- 静态构建时带 GET 处理函数的接口被执行一次，产物是 `dist/api/admin/**` 下的 `Not Found` 文本；只有 POST 的接口直接生成 Astro 404 页面。
- `check:prod-artifacts` 断言产物不泄漏 API JSON、不包含后台导航与 DEV 专用资源，且 `/admin/` 带 `noindex,nofollow`。

## 设置解析

- 设置是 `src/data/settings/` 下的五个 JSON：`site.json`、`shell.json`、`home.json`、`page.json`、`ui.json`。
- 设置实现分层在 `src/lib/settings/`：`schema.ts`（类型/形状常量，零 node）、`defaults.ts`、`coerce.ts`/`normalize.ts`/`resolve.ts`（纯解析）、`read.ts`（唯一 IO：读盘/缓存/revision/读取诊断）、`public.ts`（公开派生：favicon/备案图标/侧栏 href/文章元信息标签/站点时区控件状态，零 node）、`editor.ts`（后台 canonicalize 入口，依赖 theme-shared 校验/兼容/变更预览）；`src/lib/theme-settings.ts` 保留为同名 re-export barrel，57 个既有导入点路径不变。
- 文件组与相对路径在 `src/lib/settings/schema.ts` 的 `SETTINGS_FILE_GROUPS` 与 `SETTINGS_RELATIVE_PATHS`，`getThemeSettingsFilePath()`（`settings/read.ts`）负责定位。
- `getThemeSettings()` 逐字段用 `resolveValue(newValue, legacyValue, defaultValue)` 解析，来源记为 `new`、`legacy` 或 `default`；站点时区另按 `SITE_TIMEZONE` > `site.json` > 默认值解析，来源映射为 `env`、`new` 或 `default`（`src/lib/settings/resolve-site.ts`）。
- 站点时区控件状态由 `src/lib/settings/public.ts#describeSiteTimezoneControl()` 统一给出：来源徽标文案、`env` 覆盖时的只读态、`当前：YYYY-MM-DD HH:mm（UTC±H）` 预览与说明句。服务端首屏（`AdminSiteSection.astro`）与浏览器端表单编解码（`src/scripts/admin-console/form-codec/settings.ts`）共用同一份函数，浏览器端只读服务端渲染的 `data-timezone-source`，不读环境变量。
- 时区候选与搜索在 `src/utils/timezone.ts`：常用项置顶（`COMMON_SITE_TIME_ZONES`）+ `Intl.supportedValuesOf('timeZone')`，`Intl` 不支持时降级为常用项 + 自由输入；偏移用同一时刻的墙上时间差算，半小时时区与 DST 不被抹平。
- 读取诊断由 `getThemeSettingsReadDiagnostics()` 产生：`invalid-json`、`invalid-root`、`read-failed`、`schema-mismatch`；`schema-mismatch` 表示字段会在读取时被静默修补。
- 开发环境不缓存（`shouldCacheThemeSettings = import.meta.env.PROD`），改 JSON 后刷新即可；生产构建缓存解析结果。
- 可编辑快照带 `revision`，由 `getThemeSettingsRevision(resolved)` 对规范化快照做 SHA-1 得到：unit 02 起不再有默认参数、也不做 IO，调用方显式传已解析的 `resolved`；有诊断时 `getEditableThemeSettingsState()` 返回 `{ ok: false }`，后台禁用保存。
- ARCH-02 范围（后续 P2）：settings 门面内部仍有后台依赖——`settings/read.ts` 为组文件名 import `theme-shared/change-preview`，`settings/editor.ts` 又经 `theme-settings.ts` barrel 被公开页求值，完整闭包因此带 theme-shared 校验栈（2,499 行，见上文门禁口径 B）。收口手法：把 `getEditableThemeSettingsPayload` / `getEditableThemeSettingsState` 从 `settings/read.ts` 移到 admin-only 入口（公开页不再经 barrel 求值 editor），并同步 4 个 admin 消费点 `src/pages/admin/theme/index.astro`、`src/pages/admin/data/index.astro`、`src/pages/api/admin/settings.ts`、`src/pages/api/admin/data/settings.ts`；完成后再让 full closure 也降到 ≤300。
- 字体选择在 Astro 配置期读取：`resolveTypographyFromRawUiSettings()` 与 `getSelectedAstroApiFonts()`（`src/lib/fonts/registry.ts`）注册选中的字体；改 `ui.json` 的字体后要重启开发服务器。
- 保存、`revision` 冲突与 `?dryRun=1` 的行为见 [admin.md](admin.md#检查保存与冲突)。
- 条目标题行上的版本名与系列呈现由 `ui.entryVersionName`、`ui.entrySeriesMode`、`ui.entrySeriesOrder` 控制；四档解析（`hidden` / `meta` / `pill` / `prefix`）与标题片段组装在 `src/lib/entry-display.ts`。

## 布局与样式组织

- 样式入口是 `src/styles/global.css`，引入公共组件样式与 `src/styles/fonts.generated.css`。
- 页面私有样式在 `src/styles/`：`home.css`、`article.css`、`bits-page.css`、`archive-page.css`、`projects-page.css`、`devlog-page.css`、`about.css`；后台样式在 `src/styles/components/admin/`。
- 桌面壳层是三列栅格 `var(--sidebar) 1px 1fr`，`--sidebar: 224px`；`900px` 及以下切单列，桌面规则从 `901px` 起（`src/styles/global.css`、`src/styles/components/layout.css`）。
- 页面外缘间隙由 `site.pageGapPx` 控制（32–160，默认 32），`BaseLayout` 把 `--page-gap-inline`、`--page-inline` 与 `--scrollbar-gutter-inline` 写到 `<html>` 内联样式。`--scrollbar-gutter-inline` 是 head 内联探针的唯一取值来源：探针在样式表之前执行，只能读 `<html>` 内联属性，这样槽宽在 TS 里只定义一次。
- 窄屏浮动列右缘距离由 `site.railOffsetPx` 控制（0–32，默认 6），写入 `--rail-action-offset-narrow`。
- 首页 critical CSS 外移到 `src/styles/home-critical.css`，`src/pages/index.astro` 用 `?raw` 取回后经 `BaseLayout` 的 `head` 插槽内联在 `global.css` 之后；快照声明集与源样式的同形关系由 `npm run check:home-critical-css` 守。
- 字体 CSS 由 `npm run font:build` 生成；`ui.fontCoverage = 'full'` 时 `BaseLayout` 会在**构建期按内容字符集判断**是否需要 DLC 字体：内容里没有只用 DLC 分片才能显示的字时不输出 `fonts.dlc.generated.css`，需要时才输出且不加 `rel=preload`（低优先级加载）。
- 站点图标由 `scripts/favicon.mjs` 在 `predev`、`prebuild` 生成，分享图与首页 hero 由 `scripts/brand-images.mjs` 生成，细节见 [favicon.md](favicon.md)。
- 居中块样式在 `src/styles/components/prose.css`：`.prose .md-center` 只做对齐与间距，颜色、字号与窄屏档位继承正文；空态 `md-center--empty` 与 `md-center__hint` 给出可读提示。
- 布局相关的产物检查：

| 命令 | 检查对象 |
| --- | --- |
| `npm run check:home-critical-css` | `src/styles/home-critical.css` 与 `global.css`、`components/layout.css` 的声明是否漂移 |
| `node scripts/check-import-boundary.mjs` | 公开三页闭包的 admin 模块行数：Layer 1 ≤300、完整闭包 ≤2,600 |
| `npm run check:layout-geometry` | 产物 CSS 与 `<html>` 内联变量中的间距、热区净空与浮动列偏移 |
| `npm run check:touch-targets` | 交互元素的最终热区不小于 44px；另解析后台源样式（含弹窗小图标与资源页目标）按 24px 下限/覆盖层判定 |
| `npm run check:svelte-bindings` | `.svelte` 的「引用但未声明/导入」自由变量（编辑器岛水合回归的防复发门禁） |
| `npm run check:font-surface` | 按 family+weight 段断言 display/meta/text 角色被各自 base 面覆盖（含 content 标题/小标题/粗体） |
| `npm run check:admin-console-style` | 后台控制台样式 token 化与坏样例负向自检 |
| `npm run check:viewport-overflow` | 滚动条槽、`overflow: clip` 回退与窄屏悬停提示的溢出约束 |

## Markdown 管线

- 公开页面处理器由 `src/plugins/markdown-pipeline.mjs` 的 `createPublicMarkdownConfig({ base })` 组装，在 `astro.config.mjs` 作为 `markdown.processor` 传入。
- Astro 内建的 GFM 与智能标点先执行，项目插件随后处理。
- remark：`remark-math`（`singleDollarTextMath: false`）、`remark-directive`、文本指令还原、关于页指令、提示块、居中块。
- rehype：数学边界保护与还原、`rehype-raw`、关于页指令、内容附件链接改写、部署 base 改写、共享白名单清洗、KaTeX 渲染。
- 代码高亮用 Shiki，浅色 `github-light`、深色 `github-dark`，另有代码块工具栏转换器。
- 白名单在 `src/plugins/sanitize-schema.mjs`：以 `rehype-sanitize` 的 `defaultSchema` 为底，追加 `figure`、`figcaption`、`picture`、`source`、`details`、`summary`、`dialog`、`button`、`svg` 等标签与所需属性；`align` 从 `*` 通配位摘掉，按 `p`、`h1`–`h6`、`div`（以及 GFM 表格的 `th`/`td`）声明值域 `center|left|right`，`div` 的 `className` 仍由通配白名单放行。
- 提示块由 `src/plugins/remark-callout.mjs` 把 `note`、`tip`、`info`、`warning` 容器指令渲染成 `div.callout.<type>`；未知容器按 `note` 处理，`center` 在非提示块名单里。
- 居中块由 `src/plugins/remark-center-directive.mjs` 把 `:::center` 容器指令渲染成 `<div class="md-center">`，块内 Markdown 继续走正常 mdast→hast；空块渲染 `md-center--empty` 与提示段，并给 VFile 一条 warning。`markdownFeatureContract` 里登记为 `center-directive`，公开端与编辑器预览的 remark 段都包含它。
- `projects` 与 `devlog` 的末尾链接组由 `src/lib/trailing-links.ts` 解析，`renderEntryBody()`（`src/lib/entry-body.ts`）先剥离链接组再渲染正文并追加链接行。
- 关于页指令由 `src/plugins/about-directives.mjs` 处理，只在源文件路径匹配 `content/about/index.md` 时生效。
- 摘要与纯文本由 `src/utils/excerpt.ts#deriveMarkdownText` 从同一份正文派生：`plainText` 与 `excerptText` 共用 `cleanMarkdownToText()` 的实体解码、零宽字符清理与占位片段剔除；`<!-- more -->` 决定摘要截断；列表、归档与后台预览都消费这一份结果。
- 后台预览用独立处理器（`src/lib/admin-console/preview.ts`），插件与白名单与公开页共用，差异在标题 ID 与预览专用图片地址。
- 构建冒烟 `scripts/check-markdown-smoke.mjs` 在 `dist/` 上断言提示块、代码块、KaTeX、图片、画廊与 `.md-center`（`Center check` 组）。

## 构建流程

- `npm run dev` 先执行 `predev` 的 `scripts/favicon.mjs`，再启动 `astro dev`；`npm run build` 先执行 `prebuild` 的同名生成器，再执行 `astro build`。
- 配置期读取 `site.config.mjs`、`site.json` 与 `ui.json`，确定 `base`、`output`、字体注册、sitemap 是否注册、Markdown 处理器与注入浏览器端的站点时区快照（`import.meta.env.ASTRO_WHONO_SITE_TIMEZONE`）。
- 五个集合的加载器读取内容，渲染 Markdown 并生成页面、`/blog|bits|archive/index.json`、RSS、robots 与 sitemap。
- `astro:build:done` 阶段复制被引用的内容附件，并按 `/blog/index.json` 的 `isLatest` 允许列表删除 sitemap 中的历史版本与日期别名 URL。
- `npm run verify` 十步顺序固定：`check` → `build` → `font:coverage --strict` → `test:fixtures` → `test` → `test:islands` → `check:prod-artifacts` → `check:layout-geometry` → `check:touch-targets` → `check:viewport-overflow`。
- CI 在 `verify` 之后额外运行 `check:subpath`，以子路径真实构建扫描重复 base 与不可解析 URL。
