# 内容模型

Versicarium 以 `content/` 为唯一数据源，`npm run dev` 实时同步。管线单向分层：目录定边界，schema 按**条目生效时区**归一化日期，纯函数路由裁决规范地址，系列、摘要与附件下游正交派生。

```text
  content/<集合>/<条目>/index.md  (+ images/ , files/ , assets/)
        │  entryDirLoader (content-loader.ts + content-entry-files.ts)
        ▼
  Zod schema (src/content.config.ts)
  校验 timezone → getEntryTimezone 确定条目生效时区 → 解析 13 种日期 → date / dateText / dateHasTime
        ├──► 路由纯函数 (blog-routing.ts / project-routing.ts) ──► 公开 URL / 版本锚点 / sitemap 过滤
        ├──► 系列投影 (blog-series.ts) ──────────────────────────► 每版本组取最新版一行 + series:<slug>
        ├──► 归档聚合 (archive.ts) ──────────────────────────────► 按 dateText 分年月，按绝对时刻排序
        └──► 正文管线 (markdown-pipeline.mjs + excerpt.ts) ──────► :::center / 白名单清洗 / cleanMarkdownToText
```

## 集合与条目加载

五个集合在 `src/content.config.ts` 中通过 `entryDirLoader({ collection, fixedPage })` 声明：

| 集合 | 内容根目录 | 公开路径 | `date` | `timezone` |
| --- | --- | --- | --- | --- |
| `blog` | `content/blog/<条目>/` | `/blog/<公开路径>/` | 必填 | 可选 |
| `projects` | `content/projects/<条目>/` | `/projects/#<锚点>` | 必填 | 可选 |
| `bits` | `content/bits/<条目>/` | `/bits/#bit-<条目 ID>` | 必填 | 可选 |
| `devlog` | `content/devlog/<项目>/<条目>/` | `/devlog/#<压平条目 ID>` | 必填 | 可选 |
| `about` | `content/about/index.md` | `/about/` | 无 | 无 |

- **同步与固定页**：条目 ID 为相对集合根路径；`about` 启用 `fixedPage`，ID 固定为 `index`。
- **主文件优先级**：`index.md`（忽略大小写）→ 目录唯一 `.md` → 唯一 `entry: true` 的 `.md`。
- **异常与隔离**：缺失、多候选歧义或根目录直接放 `.md` 均报错；自动跳过 `images/`、`files/`、`assets/`。
- **新建 ID**：默认 `YYYY-MM-DD-title`（`bits` 为 `bits-YYYY-MM-DD-HHmm`），由 `buildContentEntryId` 生成。

## 日期与时区解析

日期字段结合条目生效时区解析为 `date`、`dateText` 与 `dateHasTime`。

`src/utils/date-only.ts`（`SUPPORTED_CONTENT_DATE_FORMATS`）支持的日期写法共 13 种：

| 格式类别 | 支持写法 | 解析语义 |
| --- | --- | --- |
| 纯日期 | `YYYY-MM-DD`、`YYYY/MM/DD` | 按条目生效时区零点换算绝对时刻，`dateText` 保字面日历日 |
| 无偏移日期时间 | `YYYY[-/]MM[-/]DD[ T]HH:mm[:ss]` | 按条目生效时区墙上时间换算绝对时刻 |
| 带偏移日期时间 | 末尾含 `Z` 或 `±HH:mm`（空格或 `T` 分隔，秒可选） | 按绝对时刻解析，`dateText` 按条目生效时区换算日历日 |

**条目生效时区**优先级（`src/lib/entry-timezone.ts` 的 `getEntryTimezone`）：

1. 条目 frontmatter 顶层 `timezone`（IANA 时区名）；
2. 缺省跟随站点：`SITE_TIMEZONE` > `site.json` 的 `timezone` > 默认值 `Asia/Shanghai`。

校验、写回与展示规则：

- **非法时区**：条目报错 `timezone 必须是 IANA 时区（示例：Asia/Shanghai）`；非法 `SITE_TIMEZONE` 阻断启动。
- **无损写回**：`frontmatter.ts` 保持日期原始字符串，后台仅在时间点改动时归一化写回（`datetime-field.ts`）。
- **顺序与快照**：`updatedAt` 不得早于 `date`/`publishedAt`；改 `site.json` 时区需重启开发服刷新客户端快照。
- **展示与短名**：`resolveArticleDateItems` 输出墙上时间，`article-dates.ts` 在跨时区时追加短名（`CST`/`UTC`）。
- **归档口径**：`archive.ts` 用字面 `dateText` 分年月防跨月，排序、最新版裁决与 RSS `pubDate` 用绝对时刻。

## blog

| 字段 | 必填 | 默认值或约束 |
| --- | --- | --- |
| `title` / `date` | 是 | 非空标题；日期支持 13 种格式 |
| `timezone` | 否 | 条目时区覆盖（IANA）；缺省跟随站点时区 |
| `description` | 否 | 摘要，用于 meta description 与 RSS item |
| `publishedAt` / `updatedAt` | 否 | 发布时间（回退 `date`）；更新时间不得早于 `date` 与 `publishedAt` |
| `tags` / `draft` / `entry` | 否 | 标签默认 `[]`；草稿默认 `false`；多 `.md` 主文件标记 |
| `createdAt` / `updateCount` | 否 | 新建写入一次；有实际 diff 保存时 `+1`（缺省 `0`） |
| `slug` | 否 | 小写连字符路径（允许中文）；`page` 与 `rss.xml` 为保留字 |
| `ogImage` / `ogImageAlt` / `badge` | 否 | `none`、相对图片或 `https://`；替代文本；标题前角标 |
| `articleDateDisplay` / `cardDateDisplay` / `dateGranularity` | 否 | `published` \| `updated` \| `both`；粒度 `date` \| `datetime` |
| `versionGroup` / `versionLabel` / `versionName` / `versionSummary` / `versionOrder` | 否 | 版本组标识与版本元数据（`Order` 缺省 `0`） |
| `series` / `seriesName` / `seriesOrder` | 否 | 内容系列标识、显示名（回退 `series`）与非负阅读次序 |

- 本地图片由 `image()` 生成宽高格式，外链限 `https://`；未填 `slug` 时取压平条目 ID。
- 单篇填版本字段不生历史页；`series*` 仅用于 `buildBlogSeriesIndex()` 与 `?tags=series%3A<slug>` 筛选，不影响 URL。

## bits

| 字段 | 必填 | 默认值或约束 |
| --- | --- | --- |
| `date` | 是 | 日期或日期时间 |
| `timezone` | 否 | 条目时区覆盖（IANA）；缺省跟随站点时区 |
| `title` / `description` / `tags` | 否 | 可选标题、摘要与标签数组 |
| `draft` / `entry` / `createdAt` / `updateCount` | 否 | 语义同 `blog` |
| `slug` | 否 | 检索索引标识；页面定位锚点固定为 `#bit-<条目 ID>` |
| `images` / `author` | 否 | `{ src, alt? }[]`；`{ name?, avatar? }`（回退内页设置默认作者） |

- `author.avatar` 限相对 `public/` 的无前导 `/` 本地图片（`avif`/`gif`/`jpg`/`jpeg`/`png`/`svg`/`webp`）。
- 检索、年份筛选与编辑器「此刻」均按条目生效时区；选择器仅在异于站点时区时落盘 `timezone`，无改动零 diff。

## projects

| 字段 | 必填 | 默认值或约束 |
| --- | --- | --- |
| `title` / `date` | 是 | 项目标题与当前版本文档日期 |
| `timezone` | 否 | 条目时区覆盖（IANA）；缺省跟随站点时区 |
| `subtitle` / `description` / `type` | 否 | 副标题、摘要与标题前类型胶囊 |
| `icon` / `image` | 否 | 卡片图标与缩略图（条目相对路径或 `https://`） |
| `slug` | 否 | 跨版本稳定标识；以 `YYYY-MM-DD-` 开头按单版本处理 |
| `versionLabel` / `versionName` / `versionSummary` / `versionOrder` | 否 | 当前版本元数据；配 `versions` 时 `versionLabel` 必填 |
| `versions` | 否 | 只读历史版本 `{ label, date, name?, summary?, order? }[]` |
| `draft` / `entry` / `createdAt` / `updateCount` | 否 | 语义同 `blog` |

- `versions[]` 日期按条目生效时区解析且不晚于当前 `date`，仅合并展示不生独立页；外链统一写在文末链接组。

## devlog

| 字段 | 必填 | 默认值或约束 |
| --- | --- | --- |
| `title` / `date` | 是 | 日志标题与日期时间 |
| `timezone` | 否 | 条目时区覆盖（IANA）；缺省跟随站点时区 |
| `project` / `projectSlug` | 是 / 否 | 显示名；关联项目 `slug`/ID/锚点（非空未命中时回退 `project` 并告警） |
| `kind` | 否 | 自由文本（常用 `feature`、`fix`、`improvement`、`breaking`、`docs`） |
| `description` / `draft` / `entry` / `createdAt` / `updateCount` | 否 | 摘要与状态元数据，语义同 `blog` |

- 公开定位为 `/devlog/#<压平条目 ID>`；不设 `tags` 与外链字段，外链写在文末链接组。

## about

- `about` 使用 `z.looseObject({})`，无必填字段约束。
- 正文读 `content/about/index.md`，标题取自 `page.json` 的 `about.*`，并启用关于页专用指令。

## 版本线路由与内容系列

`blog-routing.ts` 按 `versionGroup` 或 `single` 分组，按 `date` 降序 → `versionOrder` 降序 → ID 升序排列。

同组非空 `slug` 须一致且最新版必填，须匹配 `BLOG_PUBLIC_SLUG_RE` 并避开保留词 `page`、`rss.xml`。

| 路由类型 | 生成路径 | 规范地址（Canonical） | `noindex` |
| --- | --- | --- | --- |
| `latest-stable` | `/blog/<slug>/` | 自身 | 否 |
| `latest-dated` | `/blog/<条目 ID 压平>/` | 自身 | 否 |
| `latest-alias` | 最新版日期路径（配稳定 `slug` 且路径不同时生成） | 版本组稳定规范地址 | 否 |
| `version` | 历史版本各自的日期路径 | 版本组最新规范地址 | 是 |

- RSS 与 sitemap 仅收录最新版；构建结束按 `/blog/index.json` 的 `isLatest` 白名单过滤 sitemap。
- `buildBlogSeriesIndex()` 每组取最新版一行按 `seriesOrder` 升序编号，以 `series:<slug>` 接入筛选。

## 项目多版本路由

`project-routing.ts` 仅将非空且不以 `YYYY-MM-DD-` 开头的合法 `slug` 归并为多版本组：

| 属性 | 规则 |
| --- | --- |
| 锚点与排序 | `/projects/#<锚点>`（最新版用稳定 `slug` 或压平 ID，历史版用压平 ID）；排序同博客，跨项冲突报错 |
| 深链与弹窗 | 按「版本锚点 → 条目 ID → 最新锚点」匹配；`getVisibleProjectDialogItems` 合并 `versions[]` 与关联 `devlog` |

## 图片附件与共享资源

| 引用场景 | 路径规范 |
| --- | --- |
| 正文图片与 schema `image()` | `blog` 支持相对路径或 `/<public>`，`projects`/`devlog` 建议 `/<public>`；`ogImage` 等支持相对路径或 `https://`（`none` 关闭） |
| `bits.author.avatar` | 相对 `public/` 的本地路径，无前导 `/` 且禁外链 |
| 下载附件与跨条目共享 | 相对条目路径（如 `files/checklist.pdf`）；共享资源放 `content/<集合>/_shared/{images,files}/` |

- `content-assets.mjs` 构建结束复制已发布条目的非图片本地附件至 `dist/content-assets/`（`DEV` 实时映射）。
- `resolveContentAssetReference` 支持 `images/`、`assets/` 回退并防越界；后台保存 `blog` 时拦截缺失本地图片。

## Markdown 插件与白名单

`createPublicMarkdownConfig` 在 GFM 与智能标点后串联自定义插件链（后台预览共享同构插件链与白名单）：

- **remark 链**：依次执行 `math`（禁单 `$`）、`directive`、`:xx` 文本还原、`about`、`callout`、`center`。
- **rehype 链**：依次执行数学边界保护、`raw`、关于页展开、附件与 base 改写、`sanitize`、`katex`（配 Shiki 双主题）。
- **提示与居中**：`remark-callout` 转换四类提示块（豁免 `center`）；`:::center` 转为 `md-center` 容器块。
- **清洗白名单**：`sanitize-schema.mjs` 移除通配 `align`，仅对段落、标题、`div`、`th`、`td` 放行 `center|left|right`。

## 摘要与纯文本

- `cleanMarkdownToText()`（`excerpt.ts`）双遍解码命名与数字实体，并清理零宽字符与纯标点独立占位段。
- `deriveMarkdownText()` 同源输出全文 `plainText` 与 `<!-- more -->` 截断摘要 `excerptText`，供列表、归档与预览共用。

## 末尾链接组

- `projects` 与 `devlog` 文末空行后的连续 `http(s)/mailto/tel` 链接行由 `trailing-links.ts` 解析（`blog` 不启用）。
- 提取摘要前先行剥离链接组，正文经 `renderEntryBody` 渲染后再追加 `<p class="trailing-links">`。

## 关于页指令

`src/plugins/about-directives.mjs` 仅对 `content/about/index.md`（及后台显式开启的预览）生效：

| 指令 | 类型与属性 | 渲染行为 |
| --- | --- | --- |
| `::site-info{...}` | 叶指令；可选 `name`、`url`、`description`、`avatar` | 全空不输出；合法 `url` 渲染链接，`avatar` 纯文本展示配复制按钮 |
| `:::friend{...}` | 容器；必填 `name`、`url`，可选 `avatar` | 连续节点合并为 `ul.friend-list`；`avatar` 限本地或 `https://`，缺省取首字 |
| `:::faq{question="..."}` | 容器；必填 `question`，正文为回答 | 连续节点合并为 `div.qa-list`，单项渲染 `details.qa-item` |
| `::contact-links` | 叶指令，无属性 | 输出占位容器，由 `about/index.astro` 读取 `site.json` 可见社交链接替换 |

## 检查与测试

- `npm test` 覆盖时区、路由、摘要与白名单单测；`npm run verify` 跑全量门禁，构建后可跑 `check:markdown-smoke`。
- 非法日期/`timezone`、时间逆序、缺 `versionLabel`、路径冲突与主文件歧义阻断构建。
- 缺 `publishedAt`、`versionOrder` 重复与 `projectSlug` 未命中仅告警；增改字段需同步后台，见 [admin.md](admin.md)。
