# 内容与写作

全站内容均以纯文本目录存储在 `content/` 下，不依赖数据库，便于通过 Git 管理正文、配图、附件与版本记录。

常规写作只需填写 `title` 与 `date`。本地启动后（见[安装与运行](install.md)），可在 `/admin/` 后台或直接在目录中编写 Markdown。

## 内容目录与集合

每个条目对应一个独立子目录，默认入口为 `index.md`。五个内容集合的路径与职责如下：

| 集合 | 用途与必填字段 | 路径 |
| --- | --- | --- |
| 文章 | 独立长文，支持版本组与内容系列；必填 `title`、`date` | `content/blog/` |
| 项目 | 项目展示卡片与说明，支持关联历史版本；必填 `title`、`date` | `content/projects/` |
| 动态 | 简短记录、多图与独立作者署名；仅必填 `date` | `content/bits/` |
| 开发日志 | 按项目归档的迭代记录；必填 `title`、`date`、`project` | `content/devlog/<项目>/<条目>/` |
| 关于页 | 固定单页说明，支持友链与问答指令；无需 frontmatter | `content/about/index.md` |

目录加载与草稿规则：

- **目录命名**：文章与项目常命名为 `2026-05-01-标题`；动态可用 `npm run new:bit` 自动生成目录。
- **主文件识别**：加载器按「`index.md` → 唯一 `.md` → 唯一 `entry: true`」识别主文件，不唯一或缺失时报错。
- **系统文件隔离**：以 `_` 开头的文件与目录（如 `_order.json`、`_shared/`）不作为内容条目加载。
- **草稿可见性**：`draft: true` 仅本地开发可见；正式构建会跳过其页面、搜索索引、RSS 与未引用的本地附件。

## 文件头部与时间字段

主文件顶部的 `---` 块用于声明元数据，日期格式非法或 `timezone` 非有效 IANA 名称时构建会直接报错：

| 字段 | 后台名称 | 说明 |
| --- | --- | --- |
| `title` | 标题 | 条目标题；动态可省略 |
| `date` | 发布日期 | 决定归档月份与默认排序；支持纯日期、本地时间或带偏移绝对时间 |
| `publishedAt` | 详细时间 | 可选，精确到分钟，日期部分须与 `date` 一致 |
| `updatedAt` | 更新日期 | 可选，换算绝对时刻后不得早于 `date` 与 `publishedAt`；展示为「更新于 …」 |
| `description` | 摘要 | 用于列表卡片、归档检索与搜索引擎元数据 |
| `tags` | 标签 | 标签数组，例如 `[记录, 整理]` |
| `timezone` | 条目时区 | IANA 时区名，留空时跟随站点时区 |
| `draft` | 草稿状态 | 设为 `true` 时仅本地开发可见，发布时改为 `false` |

`date`、`publishedAt`、`updatedAt` 支持三种写法：

| 写法 | 示例 | 解析口径 |
| --- | --- | --- |
| 纯日期 | `2026-11-09`、`2026/11/09` | 按条目生效时区的当日零点解析 |
| 本地时间 | `2026-11-09 14:30`、`2026-11-09T14:30:00` | 按条目生效时区的本地时刻解析 |
| 带偏移时间 | `2026-11-09T06:30Z`、`2026-11-09 14:30:00+08:00` | 按绝对时刻解析，不随站点或条目时区改变 |

后台新建条目时写入一次 `createdAt`，保存且产生实际内容变更时自动刷新 `updatedAt` 并将 `updateCount` 加一。手动指定的值原样保留，未改动的原始时间文本不会被后台重写。

<details>
<summary>文章 frontmatter 最小模板</summary>

```markdown
---
title: <TITLE>
date: 2026-11-09
description: <SUMMARY>
tags: [<TAG-1>, <TAG-2>]
draft: false
---

正文从这里开始。
```

</details>

## 条目时区

全站默认使用站点时区（`SITE_TIMEZONE` > `site.json` > `Asia/Shanghai`）。单篇需跨时区记录时，可在顶层声明 `timezone`（如 `Asia/Tokyo`）：

- **格式校验**：非法值会触发构建报错 `timezone 必须是 IANA 时区（示例：Asia/Shanghai）`。
- **最小写回**：后台仅在覆盖值与站点时区不同时写入 `timezone`，切回跟随站点时自动移除。
- **文章页展示**：时间按条目生效时区输出；与访客本地时区不一致时附加简称（如 `UTC+9`），悬停显示偏移。
- **归档与排序**：无偏移日期保留字面月份归档；列表排序、版本组最新判定与 RSS 均按绝对时刻比较。

## 展示顺序与置顶

公开列表默认按发布日期倒序排列。在集合根目录放置 `_order.json`（或通过后台「调整顺序」）可自定义置顶与次序：

```json
{
  "schema": 1,
  "updatedAt": "2026-11-27T20:00:00+08:00",
  "pinned": [],
  "order": []
}
```

- **置顶列表**：`pinned` 仅对 `content/blog/_order.json` 生效，列入项固定排在列表最前。
- **自定义次序**：`order` 决定其余条目顺序；未列入项按 `date` 倒序追加在末尾。
- **展示单元键名**：版本组用 `versionGroup:<versionGroup>`，稳定单篇用 `slug:<稳定 slug>`，其余用 `single:<entryId>`。
- **分级容错**：单条失效键仅忽略该项；顶层结构或 `schema` 损坏时整表回退为日期倒序。
- **采用范围**：`/blog/`、首页、`/projects/` 与后台列表读取该表；归档、RSS、sitemap 与组内次序不读取。

## 版本组与内容系列

主题提供两套正交分组机制：**版本组**管理同一文档的迭代替代，**内容系列**串联多篇独立文章按序连读；同一文章可同时启用两者。

### 版本组

新版旨在替代旧版时，为各版本建立独立目录并填写相同的 `versionGroup`：

| 字段 | 说明 |
| --- | --- |
| `versionGroup` | 版本组标识，同组各版须一致 |
| `versionLabel` | 版本号，如 `0.5.0`、`v2` |
| `versionName` | 版本名称，如「定稿」；缺省回退为 `title` |
| `versionSummary` | 当前版本摘要；缺省回退为 `description` |
| `versionOrder` | 同日多版本的排序权重（非负整数，越大越新，默认 `0`） |

组内按「`date` 倒序 → `versionOrder` 倒序 → 条目 ID」判定最新版，正文上方自动渲染版本切换抽屉，RSS 与 sitemap 仅收录最新版。

同组填写一致 `slug` 时，最新版固定占用 `/blog/<slug>/`，历史版保留日期路径并自动添加 `noindex` 标记。

项目集合不用 `versionGroup`，改用多目录共享 `slug` 与 `versionLabel` 归组；早期版本见下表与[开发文档](developers/content.md#projects)：

| 字段 | 用途 |
| --- | --- |
| `versions[]` | 历史版本数组（必填 `label`、`date`，可选 `name`、`summary`、`order`），仅展示元数据，不生成页面 |
| `versionOrder` | 同日多版本文档的排序权重（非负整数，越大越新） |
| `versionSummary` | 当前版本摘要，缺省回退为 `description` |

- 声明 `versions[]` 时当前项目须同时填写 `versionLabel`，且历史版 `date` 不得晚于当前项目。
- 相同 `label` 与 `date` 同时存在于独立目录与 `versions[]` 时，以独立目录为准。

<details>
<summary>文章版本组模板</summary>

```markdown
---
title: <TITLE>
date: 2026-11-25
versionGroup: <GROUP-ID>
versionLabel: v2.0
versionName: 定稿
versionOrder: 2
slug: <GROUP-ID>
---
```

</details>

![文章页的目录与版本入口](images/article-light.webp)

![项目版本弹窗](images/projects-dialog-light.webp)

### 内容系列

串联同一主题下的多篇并列文章时，在各篇 frontmatter 中填写系列字段：

| 字段 | 说明 |
| --- | --- |
| `series` | 系列标识，同系列各篇一致 |
| `seriesName` | 公开显示名称；缺省回退为 `series` |
| `seriesOrder` | 阅读次序（非负整数，**越小越靠前**；未填排末尾） |

系列不改变文章 URL。阅读序号按「`seriesOrder` 升序 → `date` 升序 → 条目 ID」计算：

- **同系列抽屉**：满两篇时文章页展示「同系列」抽屉并高亮当前篇；版本组成员仅收录最新版。
- **筛选与样式**：元信息行显示「系列名 N/M」，点击可在 `/blog/` 联动筛选；展示位置见[主题设置](settings.md#条目系列)。

## 专项字段与静态资源

项目、动态与社交预览支持以下专用配置：

- **项目卡片**：`subtitle` 设副标题，`type` 设分类；`image` 与 `icon` 支持相对路径或 `https://` 地址。
- **末尾链接组**：项目与开发日志末段若仅含 `http`/`https`/`mailto`/`tel` 链接，会单独排版为底部外链栏并从摘要剔除。
- **动态多图与署名**：`images` 填写 `src` 与 `alt`；`author.avatar` 相对于 `public/` 书写（不加 `/` 前缀）。
- **分享图取值**：`ogImage` 支持条目相对路径、`https://` 或 `none`（需配置 `SITE_URL`），优先级高于 `/og-default.png`。
- **品牌图生成**：默认分享图与 `src/assets/hero.png` 由 `node scripts/brand-images.mjs` 基于品牌源图生成。

| 资源类型 | 存放位置与引用方式 |
| --- | --- |
| 条目图片与附件 | 存于当前条目目录，用相对路径（如 `images/a.webp`、`files/doc.pdf`）；未链接附件不输出 |
| 集合共享图片 | 存于 `content/<集合>/_shared/images/`，用 `../_shared/images/logo.webp` 引用 |
| 全局公共资源 | 存于 `public/`，用 `/` 根路径引用；缺失图片会被 `npm run check:image-references` 拦截 |

<details>
<summary>动态多图与末尾链接组示例</summary>

```markdown
---
date: 2026-12-01 09:30
images:
  - src: images/shot.webp
    alt: 截图说明
author:
  name: 作者名
  avatar: author/avatar.png
---

[仓库](https://github.com/<USER>/<REPO>) · [演示](https://example.com)
```

</details>

## 正文写法

正文采用标准 Markdown，内置排版扩展指令，并放行经安全白名单（sanitize）过滤的少量 HTML：

- **提示块**：使用 `:::note`、`:::tip`、`:::info` 或 `:::warning[自定义标题]` 包裹段落，标题可省略。
- **数学公式**：基于 KaTeX，单个 `$` 不触发公式；行内用同行 `$$...$$`，块级让起止 `$$` 独占一行。
- **代码块**：标注语言（如 ```` ```ts ````）自动生成语法高亮、行数与复制按钮；行号可在主题设置关闭。
- **折叠块**：使用原生 `<details>` 与 `<summary>`，结束标签后需空一行再书写 Markdown。
- **单图排版**：用 `<figure class="figure">` 配宽度（`sm`/`md`/`lg`/`full`）与对齐（`left`/`center`/`right`）。
- **多图画廊**：使用 `<ul class="gallery cols-2">`（或 `cols-3`）包裹多张图片实现并排画廊。
- **居中块指令**：`:::center` 渲染为 `<div class="md-center">`（列表整体居中、项内左对齐，空块输出 `md-center--empty` 告警）。
- **HTML 对齐兼容**：白名单放行 `p`、`h1`–`h6`、`div`、`th`、`td` 上的 `align="center|left|right"`。
- **摘要分隔**：正文单独一行写 `<!-- more -->`，列表与卡片即截取该标记前的内容生成摘要。

<details>
<summary>常用排版扩展语法速查</summary>

```markdown
:::tip[提示]
正文提示内容。
:::

:::center
![示意图](images/diagram.webp)
:::

<figure class="figure figure--md figure--left">
  <img src="images/diagram.webp" alt="示意图" />
  <figcaption>图注文字</figcaption>
</figure>
```

</details>

## 摘要与清洗

列表卡片、归档与后台预览共用同一套摘要生成与文本清洗管线：

- **取值优先级**：优先采用 `description`；未填时从正文派生，剥离代码块、表格、指令与末尾链接组，保留行内代码文字。
- **实体与零宽清理**：空白实体转普通空格，`&amp;` 等已知实体还原字符；`&#x200b;`、BOM 与软连字符直接剔除。
- **纯标点过滤**：仅剩孤立标点（如 `—`、`……`）的片段不进摘要，`A & B` 等语义符号保留；超长截断优先落在句末标点。

## 关于页

关于页固定位于 `content/about/index.md`，不写 frontmatter，支持四项专用指令：

- **友链条目**：`:::friend{name="<NAME>" url="<URL>"}` 正文写简介，支持可选属性 `avatar`。
- **常见问题**：`:::faq{question="<QUESTION>"}` 容器正文为回答内容。
- **站点信息与联系**：使用 `::site-info{...}` 与 `::contact-links`，属性见[开发文档](developers/content.md#关于页指令)。
