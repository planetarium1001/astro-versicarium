# 架构

Versicarium 采用单仓双运行态：生产构建纯静态站点（`output: 'static'`），本地 `astro dev`（`output: 'server'`）挂载写盘后台。

仓库以 `public-chrome/`、`settings/` 读写分离与 AST 门禁隔离双端。运行前置见[安装与运行](../install.md)。

```text
  content/ (Markdown + 附件)                 src/data/settings/*.json (5 个设置文件)
           │                                                  │
           ▼                                                  ▼
   entryDirLoader + Zod schema                      src/lib/settings/ (read/resolve)
   (时区归一化 / 派生 dateText)                                │
           │                                     ┌────────────┴────────────┐
           ▼                                     ▼                         ▼
    src/lib/content.ts                   settings/public.ts        settings/editor.ts
    blog-routing / project-routing               │                         │
           │                              public-chrome/                   │
           └──────────────┬──────────────────────┘                         │
                          ▼                                                ▼
               公开静态页 (src/pages/**)                      本地后台 (/admin/** + /api/admin/**)
               构建期输出纯 HTML + index.json                 仅 DEV 启用 Svelte 岛与写盘事务
                          │                                                │
           ───────────────┼────────────────────────────────────────────────┼───────────────
                          └──── check-import-boundary (AST 依赖图门禁) ────┘
```

## 目录分层与关键入口

| 路径 | 职责与依赖边界 |
| --- | --- |
| `content/`、`src/content.config.ts` | 五集合源目录（含 `images/`、`files/`、`assets/`）与 `entryDirLoader` schema |
| `src/data/settings/` | 五个配置文件：`site.json`、`shell.json`、`home.json`、`page.json`、`ui.json` |
| `src/lib/public-chrome/` | 公开端常量、偏好键与导航辅助；禁引 `node:*`、`theme-settings` 及后台模块 |
| `src/lib/settings/`、`theme-settings.ts` | 设置四层（`schema`/`read`/`public`/`editor`）及同名兼容 barrel |
| `src/lib/`（含 `content.ts`、`entry-timezone.ts`） | 公开查询 `getPublished()`、纯函数路由、归档、系列、`getEntryTimezone` 等 |
| `src/utils/site-timezone.ts`、`timezone.ts` | 站点时区优先级（`SITE_TIMEZONE` > `site.json` > 默认）与时区纯函数 |
| `src/lib/admin-console/`、`src/lib/client/` | 后台服务端读写/校验/写锁（公开仅豁免 `routes` 与图标名）及零 `node:*` 请求层 |
| `src/lib/fonts/`、`src/layouts/`、`src/components/` | 字体注册、`BaseLayout`/`ArticleLayout` 与组件（公开仅复用 `AdminIcon.astro`） |
| `src/pages/`、`src/middleware.ts` | 页面路由、`index.json`、RSS、`/api/admin/**`、生产 404 短路与 DEV token |
| `src/plugins/`、`src/integrations/` | Markdown 管线（`markdown-pipeline.mjs`）与清洗白名单；附件复制与图标接管 |
| `src/scripts/`、`src/styles/`、`public/` | 按需脚本（`admin-*` 仅 DEV）；全局/路由/后台/字体样式；静态资源与 WOFF2 |
| `scripts/`、`tools/`、`tests/`、`astro/site.config.mjs` | 门禁与字体构建脚本、字符集与生成清单、Vitest 与快照、Astro 与站点基础配置 |

## 模块边界

| 边界域 | 隔离约束与实现模块 |
| --- | --- |
| 公开与后台（ARCH-01） | `check-import-boundary.mjs` AST 校验公开三页闭包：Layer 1 止于 settings 门面 `<= 300` 行（仅豁免 `AdminIcon.astro`、`routes.ts`、`admin-icon-names.ts`）；完整闭包 `<= 2,600` 行且 `public-chrome/**` 零后台/`node:*` 依赖（含负向自检） |
| 内容与时区 | `content-loader.ts` + `content-entry-files.ts` 定位唯一主文件；`site-timezone`、`timezone`、`entry-timezone` 无环分层 |
| 路由、系列与 Bits | `blog-routing.ts` / `project-routing.ts` 纯函数不依赖 `astro:content`；`blog-series.ts` 独立投影系列；Bits 拆分为路由、卡片视图模型与查询三模块 |
| 后台契约与浏览数据 | `content-collections.ts` 与 `content-entry-contract.ts` 定义集合能力；`ViewStats.astro` 与 `lib/view-stats.ts` 提供统计槽位，默认 `scripts/view-stats.ts` 为 `export {}` |

宿主按需挂载的前端脚本与 Svelte 岛（编辑器岛由 `admin-content-editor-islands.ts` 按集合选择 `Blog`/`Bits`/`AboutEditorIsland`）：

| 宿主 | 挂载的 `src/scripts/` 入口 |
| --- | --- |
| `BaseLayout` / `ArticleLayout` | `input-modality`、`article-dates`、`page-subtitle`、`sidebar-*`、`view-stats`；`article-toc`、`lightbox` |
| 公开列表与详情页 | `index`/`devlog` 用 `page-pagination`（`devlog` 另含 `excerpts`/`drawer`/`filter`）；`archive`/`Blog`/`Bits` 用 `entry-search`（`archive-scope`、`bits-*`）；`projects-dialog`；版本与系列抽屉共用 `article-version-drawer` |
| 后台五处宿主 | `admin-console/index`、`admin-resources/index`、`admin-data/index`、`admin-content/{filter-menus,editor-recovery}` |

## 数据流

```text
  content/<集合>/<条目>/index.md ──► entryDirLoader (index.md → 唯一 .md → 唯一 entry:true)
        ▼
  src/content.config.ts (校验 timezone → 按生效时区解析日期 → date / dateText / dateHasTime)
        ▼
  src/lib/content.ts getPublished (DEV 含草稿；PROD 滤草稿并对缺 publishedAt 的博客告警)
        ▼
  静态 HTML + dist/content-assets/ (已发布附件) + /blog|bits|archive/index.json (检索/计数/分页)
```

- 客户端 `article-dates` 仅在访客时区异于条目生效时区且含时分时追加时区短名。
- `/blog/index.json` 输出 `seriesKeys`（`series:<slug>`）并入标签搜索；分页基于预渲染 DOM 与 `data-page-size`。

## 路由模型

`ASTRO_VERSICARIUM_BASE_PATH` 归一化为 `/` 或 `/<segment>/`，`trailingSlash` 固定为 `always`。

站内链接与正文资源分别由 `createWithBase()` 与幂等的 `withDeploymentBase()` 拼接：

- **博客路由**：按 `versionGroup` 或 `single` 生成四类页面，见 [content.md](content.md#版本线路由与内容系列)。
- **内容系列**：`buildBlogSeriesIndex()` 每组取最新版一行，以 `series:<slug>` 接入 `?tags=` 筛选。
- **项目与动态**：项目为 `/projects/#<anchor>`（稳定 `slug` 或压平 ID）；动态为 `/bits/#bit-<entry.id>`。
- **归档聚合**：`archive.ts` 用 `dateText` 分年月防跨月偏移，组内按绝对时刻排序。
- **空 `SITE_URL`**：不注册 sitemap，`robots.txt` 省略 `Sitemap` 行，页面省略 `canonical` 与 `og:url`。

## 开发与生产运行模式

- **模式切换**：`astro dev` 为 `server` 并启用 Svelte 岛；`astro build` 为 `static`，生产包不含 Svelte 岛。
- **管理页降级**：五个管理页面在生产构建仅输出带 `noindex,nofollow` 的只读说明壳，编辑动态路由返回空数组。
- **API 门禁**：非 DEV（`VITEST` 除外）下 `/api/admin/**` 双重拦截返 404，静态构建统一输出 9 字节 `Not Found` 占位。
- **DEV 防护**：`requireDevOnly` 校验回环（或 `ASTRO_WHONO_ADMIN_DEV_ALLOW`）、`HttpOnly` token 与同源头。
- **产物校验**：公开页无脚本可读；`check:prod-artifacts` 断言无 API JSON、后台导航或 DEV 资源泄漏。

## 设置解析

`src/data/settings/*.json` 在 `src/lib/settings/` 中分四层解析：

| 子层 | 模块与职责 |
| --- | --- |
| 类型与纯解析层 | `schema`/`defaults`/`coerce`/`normalize`/`resolve.ts`：类型、`SETTINGS_FILE_GROUPS` 与归一化（零 `node:*`） |
| IO 与诊断层 | `read.ts`：磁盘读取、PROD 缓存、四类诊断（异常时禁存）与 `getThemeSettingsRevision(resolved)` SHA-1 |
| 公开派生层 | `public.ts`（配 `entry-display.ts`）：favicon、侧栏、`describeSiteTimezoneControl()` 与版本/系列徽标（零 `node:*`） |
| 后台编辑层 | `editor.ts`：接入 `theme-shared` 校验、兼容映射与变更预览，仅供管理端调用 |

- **时区同源**：按 `SITE_TIMEZONE` > `site.json` > 默认标记来源，双端共用 `describeSiteTimezoneControl()`。
- **字体与保存**：启动期由 `registry.ts` 读取 `ui.json` 注册字体（改后需重启）；保存事务见 [admin.md](admin.md#检查保存与冲突)。
- **ARCH-02 收口**：将 `getEditableThemeSettings*` 迁出 `read.ts` 后，完整闭包后台行数可降至 `<= 300`。

## 布局与样式组织

- **分层与栅格**：`global.css` 汇总公共与生成字体样式，路由与后台样式独立拆分；桌面 `224px` 侧栏三列在 `900px` 切单列。
- **探针与首屏**：`<html>` 内联间隙与滚动条槽宽供 `<head>` 探针同步读取；首页内联 `home-critical.css`。
- **按页 DLC 字体**：`full` 模式按 `pageCharsets` 仅在生僻字命中页挂载 DLC 样式表 `fonts.dlc.generated.css`（无预加载）。
- **品牌与居中**：图标与分享图见 [favicon.md](favicon.md)；`.prose .md-center` 控居中块距，空块用 `md-center--empty`。

| 门禁命令 | 检查范围 |
| --- | --- |
| `check:home-critical-css` / `font-surface` | 首页关键 CSS 无漂移；display/meta/text 角色均被 base 字体面覆盖 |
| `check-import-boundary.mjs` | 公开三页闭包后台行数（Layer 1 `<= 300`、完整闭包 `<= 2,600`） |
| `check:layout-geometry` / `viewport-overflow` | 间距变量、热区净空、浮动列偏移与横向溢出约束 |
| `check:touch-targets` | 公开交互热区 `>= 44px`，并解析后台源样式按 `24px`/覆盖层校验小目标 |
| `check:svelte-bindings` / `admin-console-style` | 扫描 `.svelte` 未声明自由变量；校验后台样式 token 并跑负向自检 |

## Markdown 管线

`createPublicMarkdownConfig({ base })` 在 GFM 与 Smartypants 后串联 remark/rehype 插件：

```text
  remark：remark-math (禁单 $) → directive → 未知文本指令还原 → 关于页指令 → callout → center
  rehype：数学边界保护 → raw → 边界还原 → 关于页展开 → 附件与 base 改写 → sanitize → KaTeX
```

- **高亮与白名单**：Shiki 双主题配工具栏；白名单仅在段落、标题、块与单元格放行 `align` 值 `center|left|right`。
- **提示与居中**：`remark-callout` 渲染四类提示块（豁免 `center`）；`:::center` 转为 `<div class="md-center">`。
- **外链与摘要**：`trailing-links.ts` 剥离文末外链；`excerpt.ts` 以 `cleanMarkdownToText()` 派生纯文本与摘要。
- **同构预览**：后台 `preview.ts` 同构复用插件链与白名单，构建产物由 `check-markdown-smoke.mjs` 冒烟校验。

## 构建流程

1. **前置图标**：`predev` / `prebuild` 执行 `scripts/favicon.mjs` 生成派生图标。
2. **配置固化**：确定 `base`、`output`、字体、sitemap 与 Markdown 管线，注入 `ASTRO_WHONO_SITE_TIMEZONE`。
3. **集合渲染**：五集合校验 `content/`，输出静态 HTML、`index.json`、RSS、`robots.txt` 与初始 sitemap。
4. **后处理**：`astro:build:done` 复制已发布附件至 `dist/content-assets/`，并按 `isLatest` 过滤 sitemap。
5. **全量校验**：`npm run verify` 顺序执行十步校验链，CI 额外运行 `check:subpath` 验证非根子路径构建。
