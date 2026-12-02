# 内容模型

## 范围

本篇覆盖：五个集合与条目加载、日期与时区解析、各集合字段、版本组路由与内容系列、项目多版本路由、图片附件与共享资源、Markdown 插件与白名单、居中写法与摘要清洗、末尾链接组、关于页指令、检查与测试。前置：能运行 `npm run dev`，内容放在 `content/`。

## 集合与条目加载

| 集合 | 内容根 | 公开位置 | `date` | `timezone` |
| --- | --- | --- | --- | --- |
| `blog` | `content/blog/<条目>/` | `/blog/<公开路径>/` | 必填 | 可选 |
| `projects` | `content/projects/<条目>/` | `/projects/#<锚点>` | 必填 | 可选 |
| `bits` | `content/bits/<条目>/` | `/bits/#bit-<条目 ID>` | 必填 | 可选 |
| `devlog` | `content/devlog/<项目>/<条目>/` | `/devlog/#<压平条目 ID>` | 必填 | 可选 |
| `about` | `content/about/index.md` | `/about/` | 无 | 无 |

- 集合在 `src/content.config.ts` 用 `entryDirLoader({ collection, fixedPage })` 声明，加载器实现在 `src/lib/content-loader.ts`。
- `sync()` 找到每个条目的主文件，读取源码、拆分 frontmatter、调用 `context.renderMarkdown` 与 `context.parseData`，写入 `context.store`，并删除本轮未出现的旧条目。
- 开发环境监听集合根目录，防抖后重新同步；条目 ID 是目录相对集合根目录的路径，可以多层。
- `about` 使用固定页面加载器，只读 `content/about/index.md`，entryId 固定为 `index`。

主文件按以下顺序确定（`src/lib/content-entry-files.ts`）：

1. 名为 `index.md` 的文件，不区分大小写；
2. 目录内唯一的 `.md`；
3. 唯一一个 `entry: true` 的 `.md`。

- 没有候选或候选多于一个时构建报错；集合根目录直接放 Markdown 也会报错。
- 遍历条目目录时跳过 `images/`、`files/`、`assets/`，这些目录里的 Markdown 不会被当成条目。
- 文件命名只是约定，schema 不校验：后台新建 `blog`、`projects`、`devlog` 用 `YYYY-MM-DD-title`，`bits` 用 `bits-YYYY-MM-DD-HHmm`；`bits` 用其他目录名也合法（`/bits/` 锚点是 `bit-<entryId>`，与目录名形状无关）。
- `buildContentEntryId()`（`src/utils/slug-rules.ts`）把标题转成 slug 部分：NFKC 归一、小写、空白与符号转连字符、折叠重复连字符、超长截断并追加短哈希、空标题回退 `untitled`。

## 日期与时区解析

`date`、`publishedAt`、`updatedAt` 与 `versions[].date` 在 schema 里先以 `z.unknown()` 接收，再由 transform 解析成 `date`、`dateText`、`dateHasTime` 等字段（`src/content.config.ts`）。可接受写法清单在 `src/utils/date-only.ts` 的 `SUPPORTED_CONTENT_DATE_FORMATS`，共 13 种，归为三类：

| 写法 | 说明 |
| --- | --- |
| `YYYY-MM-DD`、`YYYY/MM/DD` | 纯日期，按条目生效时区当日零点解释 |
| `YYYY-MM-DD HH:mm[:ss]`、`YYYY-MM-DDTHH:mm[:ss]`、`YYYY/MM/DD HH:mm[:ss]` | 无偏移日期时间，分隔符可以是空格或 `T`，按条目生效时区解释 |
| 带 `Z` 或 `±HH:mm` 偏移 | 按绝对时间解析，`T` 与空格分隔都接受，偏移前可以带秒 |

条目生效时区按以下顺序确定（`src/lib/entry-timezone.ts#getEntryTimezone`）：

1. frontmatter 顶层的 `timezone`（IANA 名称，`blog`、`projects`、`bits`、`devlog` 支持）；
2. 缺省跟随站点时区：`SITE_TIMEZONE` > `src/data/settings/site.json` 的 `timezone` > `site.config.mjs` 的 `DEFAULT_SITE_TIMEZONE`（默认 `Asia/Shanghai`，只有 `src/utils/site-timezone.ts#resolveSiteTimezone` 一份实现）。

- 非法 `timezone` 只报 `timezone` 字段并停止解析日期，文案是 `timezone 必须是 IANA 时区（示例：Asia/Shanghai）`；空白串与 `null` 视为未写，不写回空值。
- 无偏移写法解释成条目时区的墙上时间；带 `Z` / `±HH:mm` 的写法是绝对时刻，`dateText` 按条目时区换算日历日期；纯日期保留作者写的日历日。
- 非法的 `SITE_TIMEZONE` 在启动/构建期抛错；非法的 `site.json` 时区回退默认值，后台站点设置显示「时区无效」。
- 后台写回只在作者改动时间点时归一化：带时间写 `YYYY-MM-DD HH:mm`，只写日期写 `YYYY-MM-DD`；时间点没变则沿用原文，UTC 写法不会被顺手改写。控件侧拆分与合并在 `src/lib/admin-console/datetime-field.ts`。
- YAML 解析 frontmatter 时 `2026-11-09`、`2026-11-09 14:30` 都是字符串（`src/lib/frontmatter.ts` 用 `YAML.parseDocument` 的 core schema），纯日期不会被解析成 `Date`；`parseContentDateInput` 的 `Date` 分支只服务程序化输入，UTC 零点视为纯日期、其余保留时分。
- `updatedAt` 不得早于 `date` 与 `publishedAt` 中较晚者，比较在解析后的绝对时刻上进行（避免「更新于」早于「发布于」）。
- 浏览器端使用配置期注入的站点时区快照（`import.meta.env.ASTRO_WHONO_SITE_TIMEZONE`）；改 `site.json` 的时区后要重启开发服务器。

显示由 `src/lib/display-date.ts` 的 `resolveArticleDateItems` 计算：

- `articleDateDisplay` 可选 `published`、`updated`、`both`；缺省取 `ui.articleMeta.dateDisplay`，`both` 在缺 `updatedAt` 时只显示发布项。
- `dateGranularity` 可选 `date`、`datetime`；只有值为 `datetime` 且来源本身写了时分才显示 `YYYY-MM-DD HH:mm`。
- 文章页、列表卡与弹窗的时间用条目生效时区；只显示日期时沿用 frontmatter 的 `dateText`。历史博客版本强制只显示「版本日期：」，不受该设置影响。
- 服务端只输出条目生效时区的墙上时间；`src/scripts/article-dates.ts` 在访客时区不同时追加生效时区短名（`Asia/Shanghai` 固定显示 `CST`，其余用 `Intl` 的 short 名称，`GMT` 前缀统一写成 `UTC`），`data-site-timezone` 属性承载生效时区。
- 归档分组与行日期文本取 `dateText`（`src/lib/archive.ts#toDateMeta`），条目时区不会把条目挪到相邻月份；归档行排序、跨条目排序与版本组最新版判定都用绝对时刻。
- RSS `pubDate` 取 `publishedAt ?? date` 的绝对时刻，与展示时区无关。

## blog

| 字段 | 必填 | 默认或约束 |
| --- | --- | --- |
| `title` | ✓ | 去首尾空白后的字符串 |
| `date` | ✓ | 日期或日期时间 |
| `timezone` | ✗ | 条目时区覆盖（IANA）；缺省跟随站点时区 |
| `description` | ✗ | 摘要；文章页 description 与 RSS item 使用 |
| `publishedAt` | ✗ | 发布显示与 RSS `pubDate`；缺失回退 `date` |
| `updatedAt` | ✗ | 更新日期；不得早于 `date` 与 `publishedAt` 中较晚者 |
| `tags` | ✗ | 字符串数组，默认 `[]` |
| `draft` | ✗ | 布尔，默认 `false` |
| `entry` | ✗ | 布尔，仅用于标记主文件 |
| `createdAt` | ✗ | 创建时间；新建条目时由后台写一次，之后保留原值 |
| `updateCount` | ✗ | 非负整数；确有 diff 的保存时 +1，缺失按 0 |
| `slug` | ✗ | 公开路径；必须小写、单词之间用连字符，允许中文；`page` 与 `rss.xml` 保留 |
| `ogImage` | ✗ | `none`（转成 `null`）、条目内相对图片或 `https://` 地址 |
| `ogImageAlt` | ✗ | 分享图替代文本 |
| `badge` | ✗ | 标题前的纯文本角标 |
| `articleDateDisplay`、`cardDateDisplay` | ✗ | `published`、`updated`、`both`；覆盖设置里的默认值 |
| `dateGranularity` | ✗ | `date` 或 `datetime` |
| `versionGroup` | ✗ | 版本组标识；规则同 `slug`，同一内容的各版本填同一个值 |
| `versionLabel`、`versionName`、`versionSummary`、`versionOrder` | ✗ | 版本号、版本名称、版本摘要与组内排序 |
| `series` | ✗ | 内容系列标识；规则同 `slug`，同一系列填同一个值 |
| `seriesName` | ✗ | 系列显示名；缺省回退 `series` |
| `seriesOrder` | ✗ | 系列内阅读次序，非负整数，升序；缺省排在最后 |

- 版本字段：`versionName` 缺省用标题，`versionSummary` 缺省用 `description`，`versionOrder` 缺省按 `0` 参与排序。
- 图片字段由 schema 的 `image()` 处理：本地图片会优化并带 `width`、`height`、`format`，外链只接受 `https://`。
- `slug` 不填时，默认公开路径取条目 ID 压平后的值，因此带日期前缀。
- `versionGroup` 与版本字段只有同一 `versionGroup` 下才参与路由分组，单篇文章填了也不会产生版本页面。
- `series`、`seriesName`、`seriesOrder` 只参与系列索引与呈现，不参与路由判定，不影响任何条目的公开地址。
- 系列索引由 `src/lib/blog-series.ts` 的 `buildBlogSeriesIndex()` 生成（同一版本组只占一行）；列表与归档经 `buildEntrySeriesLookup()` 反查，文章页在 `src/pages/blog/[slug].astro` 的 `getStaticPaths` 里一次建好索引并作为 `series` prop 传入 `ArticleLayout`。
- 文章页元信息行的系列入口与列表共用 `.meta-line .entry-series-link` 与 `getSeriesFilterHref()`，链接同样是 `?tags=series%3A<slug>&mode=and`。

## bits

| 字段 | 必填 | 默认或约束 |
| --- | --- | --- |
| `date` | ✓ | 日期或日期时间 |
| `timezone` | ✗ | 条目时区覆盖（IANA）；缺省跟随站点时区 |
| `title` | ✗ | 可以没有标题 |
| `description` | ✗ | 摘要 |
| `tags` | ✗ | 字符串数组，默认 `[]` |
| `draft` | ✗ | 布尔，默认 `false` |
| `entry` | ✗ | 主文件标记 |
| `createdAt`、`updateCount` | ✗ | 与 blog 同义 |
| `slug` | ✗ | 检索数据里的标识；页面锚点仍用条目 ID |
| `images` | ✗ | 数组，每项 `src` 必填，`alt` 可选 |
| `author` | ✗ | `{ name, avatar }`，两项都可选 |

- `author.avatar` 只接受相对 `public/` 的本地图片路径，不能带前置 `/`、不能写 `public/`、不能用 URL 或 `..`、`?`、`#`。
- 扩展名限 avif、gif、jpg、jpeg、png、svg、webp；不填时用后台设置的动态默认作者（`src/utils/format.ts`）。
- bits 的时区与其它内容区同一口径：搜索索引、年份选项、卡片与弹窗时间、发布条的时间解析与「此刻」都按条目时区；编辑器发布条下方提供可搜索的时区选择器，保存只在覆盖且与站点时区不同时写 `timezone`，切回跟随站点会删除该行，未改动的保存不会多出字段。

## projects

| 字段 | 必填 | 默认或约束 |
| --- | --- | --- |
| `title` | ✓ | 项目标题 |
| `date` | ✓ | 当前版本文档的日期 |
| `timezone` | ✗ | 条目时区覆盖（IANA）；缺省跟随站点时区 |
| `subtitle` | ✗ | 副标题；`description` 是摘要；`type` 是自由文本，显示为标题前的胶囊 |
| `icon` | ✗ | 卡片图标：条目内相对图片或 `https://` |
| `image` | ✗ | 卡片缩略图：条目内相对图片或 `https://` |
| `slug` | ✗ | 同一项目所有版本文档共用的稳定标识；写成 `YYYY-MM-DD-...` 时按单版本处理 |
| `versionLabel` | ✗ | 当前版本号；填了 `versions` 时必填 |
| `versions` | ✗ | 历史版本元数据数组 |
| `draft` | ✗ | 布尔，默认 `false`；`entry` 是主文件标记 |
| `createdAt`、`updateCount` | ✗ | 与 blog 同义 |

- 当前版本另有 `versionName`（缺省用 `title`）、`versionSummary`（缺省用 `description`）与 `versionOrder`（非负整数，同日期时的排序依据）。
- `versions[]` 每项必填 `label`（非空）与 `date`，可选 `name`、`summary`、`order`（非负整数）；`date` 按条目时区解析。
- 填了 `versions` 时当前条目必须有 `versionLabel`；每个历史版本日期不得晚于项目 `date`。
- `versions[]` 只作为历史元数据出现在版本列表里，不生成可打开的页面。
- `projects` 没有 `tags`、`repo`、`demo` 字段，仓库与演示链接写在正文末尾的链接组。

## devlog

| 字段 | 必填 | 默认或约束 |
| --- | --- | --- |
| `title` | ✓ | 标题 |
| `date` | ✓ | 日期或日期时间 |
| `timezone` | ✗ | 条目时区覆盖（IANA）；缺省跟随站点时区 |
| `project` | ✓ | 项目显示名，自由文本，不生成链接 |
| `projectSlug` | ✗ | 项目标识；可写稳定标识、任一版本文档的条目 ID 或版本锚点 |
| `kind` | ✗ | 自由文本；常用 `feature`、`fix`、`improvement`、`breaking`、`docs` |
| `description` | ✗ | 摘要；`draft` 布尔，默认 `false`；`entry` 是主文件标记 |
| `createdAt`、`updateCount` | ✗ | 与 blog 同义 |

- `devlog` 没有 `tags` 与链接字段，外链写在正文末尾的链接组。
- 页面位置是 `/devlog/#<压平后的条目 ID>`，条目 ID 里的 `/` 换成 `-`。
- `projectSlug` 解析不到时回退 `project` 显示名，非空且未命中的值构建时告警一次。

## about

- `about` 使用 `z.looseObject({})`，没有字段约束，未知字段也会保留（`src/content.config.ts`）。
- 正文只从 `content/about/index.md` 读取。
- 页面标题与副标题来自 `src/data/settings/page.json` 的 `about.title` 与 `about.subtitle`，不读 frontmatter。
- 关于页专用指令只在这个文件生效。

## 版本线路由与内容系列

- 分组键由 `versionGroup` 决定：有 `versionGroup` 用 `versionGroup:<值>`，没有则单条一组 `single:<条目 ID>`（`src/lib/blog-routing.ts`）。
- 组内排序为 `date` 降序、`versionOrder` 降序、条目 ID 升序，排在最前的是最新版；`date` 比较用绝对时刻。
- 同组所有非空 `slug` 必须一致，否则抛 `BlogRoutingError`；有版本写了 `slug` 时最新版必须也写。
- 稳定 `slug` 必须匹配 `BLOG_PUBLIC_SLUG_RE`，且不能是保留名 `page`、`rss.xml`；不同分组产生相同路径时报错。

| 类型 | 路径 | 规范地址 | `noindex` |
| --- | --- | --- | --- |
| `latest-stable` | `/blog/<slug>/` | 自身 | ✗ |
| `latest-dated` | `/blog/<条目 ID 压平>/` | 自身 | ✗ |
| `latest-alias` | 最新版的日期路径 | 稳定地址 | ✗ |
| `version` | 历史版各自的日期路径 | 组的规范地址 | ✓ |

- `latest-alias` 只在版本组设置了 `slug`、且最新版的日期路径与稳定路径不同时生成。
- 历史版本页面只显示版本日期；RSS 与 sitemap 只保留最新版，`/rss.xml` 与 `/blog/rss.xml` 条目相同、频道标题不同。
- sitemap 在构建结束后按 `/blog/index.json` 中 `isLatest` 条目的 href 生成规范地址集合，移除历史版本与日期别名（`astro.config.mjs`）。
- 修改已发布版本组的 `slug` 会改变规范地址，旧链接失效。

内容系列不进路由层：

- `buildBlogSeriesIndex(entries, routing)` 只从 `routing.groups` 取「每个版本组一行」（组内最新版，`href` 用组的规范地址），系列清单因此不会重复列出同一内容的多个版本。
- 排序为 `seriesOrder` 升序（缺失视为无穷大排最后）→ `date` 升序 → 条目 ID，序号是 1-based 位置；显示名取排序后第一个非空 `seriesName`，缺省回退 slug。
- 筛选键是命名空间化的标签键 `series:<slug>`（`getSeriesTagKey()`），链接由 `getSeriesFilterHref()` 生成 `/blog/?tags=series%3A<slug>&mode=and`；表达式引擎不区分标签与系列。
- 条目上的四档呈现由 `ui.entrySeriesMode`（`hidden` / `meta` / `pill` / `prefix`，默认 `meta`）与 `ui.entrySeriesOrder`（`show` / `hide`）控制，解析在 `src/lib/entry-display.ts`。

## 项目多版本路由

- 项目分组只看 `slug`：非空且不是 `YYYY-MM-DD-` 开头的稳定值才参与分组，否则按单版本处理（`src/lib/project-routing.ts`）。
- 稳定 `slug` 必须匹配 `BLOG_PUBLIC_SLUG_RE`，校验失败会列出该组全部条目 ID。

| 项 | 规则 |
| --- | --- |
| 最新版锚点 | 稳定 `slug`；没有稳定 `slug` 时用条目 ID 压平值 |
| 历史版本文档锚点 | 各自条目 ID 的压平值 |
| 公开位置 | `/projects/#<锚点>` |
| 排序 | `date` 降序、`versionOrder` 降序、条目 ID 升序 |
| 冲突 | 不同项目产生相同锚点时构建失败 |
| 深链解析 | 先精确匹配版本锚点，再回退条目 ID，最后匹配最新版锚点 |

- 列表只显示每个项目的最新版卡片，弹窗内可切换全部版本文档；同组重复 `versionOrder` 只告警。
- `versions[]` 里的历史元数据并入最新版分组的版本列表：按 `label|date` 去重，已有版本文档优先；这些项没有锚点与链接。
- 项目弹窗通过 `getVisibleProjectDialogItems` 组装正文、链接与开发日志更新（`src/lib/content.ts`）。
- 开发日志用 `projectSlug` 解析到项目：先按版本锚点、再按版本文档条目 ID 查找，未命中时按 `project` 显示名做唯一匹配。

## 图片附件与共享资源

| 场景 | 解析方式 |
| --- | --- |
| 正文 Markdown 与 HTML 图片 | `blog` 正文相对条目目录，或以 `/` 开头按 `public/` 解析；`projects` 与 `devlog` 正文由 `renderEntryBody` 渲染，建议用 `/` 开头的 public 路径 |
| `ogImage`、`projects.icon`、`projects.image`、`bits.images[].src` | schema 的 `image()`：条目内相对图片或 `https://`；`ogImage: none` 关闭 |
| `bits.author.avatar` 与默认作者头像 | 相对 `public/` 的本地图片路径，不带前导 `/`，不接受 URL |
| 正文附件链接 | 相对条目目录，例如 `files/checklist.pdf` |
| 多个条目共用的资源 | 集合级 `content/<集合>/_shared/images/` 或 `_shared/files/` |

- 附件由 `src/integrations/content-assets.mjs` 在构建结束时处理：只扫描每个条目的主 Markdown，去掉代码围栏与行内代码，收集 Markdown 链接与 `<a href>` 里的非图片、非 Markdown 文件，复制到 `dist/content-assets/<content 相对路径>`。构建期（`PROD`）用 `readRawFrontmatter` 跳过 `draft: true` 条目的主 Markdown，草稿引用的 PDF/zip 不会进 `dist/`；开发环境不走这条复制链路，`/content-assets/` 中间件仍按需读盘。
- 开发环境用中间件把 `/content-assets/` 映射回 `content/`；`rehypeContentAssetLinks` 把正文里的本地附件 href 改写成 `/content-assets/...`。
- 共享资源通过 `resolveContentAssetReference` 解析：先按条目相对路径，再尝试同目录 `images/`、`assets/` 回退，最终限制在内容根内（`src/lib/content-asset-paths.mjs`）。
- 后台把共享上传写到 `content/<集合>/_shared/`；`_shared` 没有 Markdown 主文件，不会被当成条目。
- 正文里的站内根路径会在渲染时补部署 base，`a`、`img`、`source` 与 `srcset` 都处理；后台保存 `blog` 正文时也会拒绝不存在的本地图片引用（`src/lib/admin-console/content-write-plan.ts`）。

## Markdown 插件与白名单

公开页面用 `astro.config.mjs` 注册的统一处理器，配置由 `createPublicMarkdownConfig` 生成（`src/plugins/markdown-pipeline.mjs`）。Astro 内建的 GFM 与智能标点先执行，随后是项目插件：

- remark：`remark-math`、`remark-directive`、`remark-literal-text-directives`、`remark-about-directives`、`remark-callout`、`remark-center-directive`。
- rehype：数学边界保护、`rehype-raw`、恢复数学边界、关于页指令、内容附件链接改写、部署 base、`rehype-sanitize`、`rehype-katex`。
- 代码高亮：Shiki，浅色 `github-light`、深色 `github-dark`，附加工具栏转换器（`src/plugins/shiki-toolbar.mjs`）。
- 后台预览使用另一套处理器，插件与 `sanitize-schema.mjs` 与公开页共用，差异集中在标题 id、预览专用属性与高亮实现；改 Markdown 行为要同时检查公开页与预览。
- 公式：`remarkMath` 配置 `singleDollarTextMath: false`，单个 `$` 不是定界符；行内用 `$$...$$`，块级让 `$$` 单独成行。代码围栏与行内代码里的 `$$` 由数学边界插件保护。
- 提示块：`remark-callout` 把 `note`、`tip`、`info`、`warning` 四种容器指令渲染成 `div.callout.<type>`；未知容器指令按 `note` 处理（`src/plugins/remark-callout.mjs`），`center` 在非提示块名单里，不会被改写。
- 居中块：`:::center` 容器指令由 `src/plugins/remark-center-directive.mjs` 渲染成 `<div class="md-center">`，块内 Markdown 按正常规则解析；空块渲染 `md-center--empty` 与可读提示，并给构建日志/预览状态栏一条 warning。样式在 `src/styles/components/prose.css` 的 `.prose .md-center`。
- 原始 HTML 经 `rehype-sanitize` 清洗：`sanitize-schema.mjs` 以 `defaultSchema` 为基础，增加 `figure`、`figcaption`、`picture`、`source`、`details`、`summary`、`dialog`、`button`、`svg` 等标签；`align` 从 `*` 通配位摘掉后按标签声明值域 `center|left|right`（`p`、`h1`–`h6`、`div`，另外 `th`/`td` 供 GFM 表格对齐），值域外的写法被移除；`div` 的 `className` 仍由通配白名单放行（`md-center`、`callout`、`code-block` 等），`script` 与事件属性仍被移除。新增需要保留的标签、属性或 class 时要同时改这份白名单。
- 图注与画廊依赖白名单放行的 class：`figure` 保留尺寸与对齐类，`figcaption` 保留 `figure-caption`，`ul` 保留 `gallery`、`cols-2`、`cols-3`（`src/plugins/sanitize-schema.mjs`）。
- `remark-literal-text-directives` 把主题不认识的文本指令还原成原文，避免正文里的时间写法被当成空元素。
- 编辑器预览与插入工具：`src/components/admin/editor/markdown/insert-tools.ts` 与 `markdown-syntax-examples.ts` 各有一条「居中块」（`:::center`），预览走同一套 remark/rehype 段。

## 摘要与纯文本

- `src/utils/excerpt.ts` 的 `cleanMarkdownToText()` 把 Markdown 正文派生成纯文本：先去掉代码围栏、链接目标、表格行与容器指令行，去标签前解码空白/零宽实体，去标签后全量解码命名与数字实体（跑两遍，消化 `&amp;nbsp;` 这类双层写法），删除零宽字符，丢弃只剩标点的占位片段（`—`、`……` 单独成段不进入摘要，`A & B` 里的 `&` 保留）。
- 命名实体只收录排版、空白与符号子集，未收录的 `&foo;` 原样保留；零宽字符按 Unicode 区间删除。
- `deriveMarkdownText()` 同时产出 `plainText` 与 `excerptText`：`<!-- more -->` 单独一行时，摘要只取标记之前的内容，`plainText` 仍是全文。
- 列表摘要、归档摘要、搜索索引与后台预览都消费这一份实现；改清洗规则要同时看 `tests/excerpt.test.ts` 与 `tests/excerpt-entities.test.ts`。

## 末尾链接组

`projects` 与 `devlog` 的正文末尾可以放一组外链，解析与渲染在 `src/lib/trailing-links.ts`，入口是 `renderEntryBody`（`src/lib/entry-body.ts`）：

- 链接组必须是文末连续的纯链接行，每行只由 Markdown 链接与空白、`·`、`|`、`、`、`,`、`，`、`/` 组成。
- 链接组前至少要有一个空行，或正文本身只有链接组；只接受 `http`、`https`、`mailto`、`tel` 协议。
- 按书写顺序输出为 `<p class="trailing-links">`，链接之间只留等距间隔；渲染正文与派生摘要前会先剥离链接组。

`blog` 不走这套机制，正文链接按普通 Markdown 渲染。项目卡片与归档摘要复用同一套模块的解析与剥离函数。

## 关于页指令

关于页指令由 `src/plugins/about-directives.mjs` 处理，只在源文件路径匹配 `content/about/index.md` 时生效；后台预览通过 `enabled` 选项单独开启。remark 阶段把指令转成带 `data-about-*` 的节点，rehype 阶段生成结构。

| 指令 | 写法 | 行为 |
| --- | --- | --- |
| `::site-info{...}` | 叶指令，属性 `name`、`url`、`description`、`avatar` 全部可选 | 四项全空不输出；`url` 为 `http`/`https` 时渲染链接；输出字段列表与复制按钮 |
| `:::friend{...}` | 容器指令，需要 `name` 与 `url`，正文是简介，`avatar` 可选 | 连续的多个 friend 合成 `ul.friend-list`；头像缺失时用名称首字 |
| `:::faq{question="..."}` | 容器指令，`question` 必填，正文是回答 | 连续的多个 faq 合成 `div.qa-list`，每项是 `details.qa-item` |
| `::contact-links` | 叶指令，无属性 | 生成占位容器，`src/pages/about/index.astro` 用可见的 `site.json` 社交项替换（`src/lib/about-contact-links.ts`） |

- `friend` 与 `faq` 的连续项之间允许空白文本节点；`friend` 的 `avatar` 只接受本地 public 相对路径或 `https://` 图片。
- `site-info` 的 `avatar` 只作为文本字段显示，不渲染图片；关于页标题与副标题来自 `page.json`。

## 检查与测试

- `npm test`：内容与时区相关用例集中在 `tests/content-entry-timezone.test.ts`、`tests/date-only.test.ts`、`tests/display-date.test.ts`、`tests/display-date-entry-timezone.test.ts`、`tests/archive-entry-timezone.test.ts`、`tests/excerpt.test.ts`、`tests/excerpt-entities.test.ts`、`tests/markdown-center-directive.test.ts`、`tests/markdown-raw-html-align.test.ts`、`tests/markdown-pipeline-contract.test.ts`；路由与内容结构在 `tests/blog-routing.test.ts`、`tests/project-routing.test.ts`、`tests/content-entry-files.test.ts`、`tests/trailing-links.test.ts`、`tests/about-directives.test.ts`。
- `npm run verify`：类型检查、构建、字体覆盖、测试与产物检查；schema 与路由错误会在构建期暴露。
- 构建期失败：非法日期、非法 `timezone`、`updatedAt` 早于 `date` 或 `publishedAt`、`versions` 缺少 `versionLabel`、历史版本日期晚于项目 `date`、博客版本组 `slug` 不一致、博客或项目 `slug` 格式非法、博客路径重复、项目锚点冲突、条目主文件缺失、保留 `slug` 被占用。
- 构建期告警：已发布文章缺 `publishedAt`、项目同组 `versionOrder` 重复、`devlog.projectSlug` 非空但未解析。
- Markdown 构建冒烟：`npm run build && npm run check:markdown-smoke`，断言提示块、代码块工具栏、KaTeX、图片、画廊与 `:::center` 的输出。

字段变更通常还要同步后台编辑器与校验逻辑（`src/lib/admin-console/`），后台细节见 [admin.md](admin.md)。
