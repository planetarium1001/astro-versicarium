# 内容与写作

## 范围

本篇覆盖：五个内容区、文件开头的字段、条目时区与时间字段写法、自动维护的时间字段、展示顺序与置顶、版本组与内容系列、项目卡片、图片与附件、正文写法、摘要清洗、关于页。前置：站点能在本地运行，见[安装与运行](install.md)。

## 内容放在哪

内容都在 `content/`，一个条目一个目录，主文件是 `index.md`。

| 区 | 内容 | 位置 |
| --- | --- | --- |
| 文章 | 长文，可按版本组保留多版，也可组成系列 | `content/blog/` |
| 项目 | 项目介绍与历史版本 | `content/projects/` |
| 动态 | 短记录、图片与作者 | `content/bits/` |
| 开发日志 | 按项目归档的开发进展 | `content/devlog/` |
| 关于页 | 固定单页介绍 | `content/about/` |

- 文章、项目与开发日志的目录名写成 `2026-05-01-标题`；开发日志再套一层项目目录 `content/devlog/<项目>/<条目>/`；动态默认用 `bits-2026-05-01-0930`，由 `npm run new:bit` 按站点时区当前时间生成；`content/bits/2026-05-01-标题` 这类写法同样合法。
- 目录里只有一个 Markdown 文件时，主文件可以不起名 `index.md`；有多个 Markdown 文件时，给主文件标 `entry: true`。主文件按「`index.md` → 唯一 `.md` → 唯一 `entry: true`」的顺序确定，找不到或有多个候选时构建报错。
- `_` 开头的文件与目录不是内容条目，例如集合根目录的 `_order.json`。
- 新建内容有两种方式：后台（`npm run dev` 后打开 `/admin/`，在写作页选区新建，目录、主文件与常用字段自动生成）或手动建目录与 `index.md`。
- 草稿只在本机可见：文件开头写 `draft: true`，开发环境能看到，构建后的站点、列表与订阅源都会跳过，草稿里链接的附件也不会被复制进构建产物；准备发布时改回 `draft: false`。

## 文件开头的设置

文件开头两条 `---` 之间的内容决定标题、日期与是否公开。

| 字段 | 用途 |
| --- | --- |
| `title` | 标题。动态可以省略 |
| `date` | 日期，可带时间与时区，见下文「时间字段写法」 |
| `description` | 一句话摘要，列表、归档与搜索会用到 |
| `tags` | 标签列表，例如 `[记录, 整理]` |
| `timezone` | 条目时区（IANA），覆盖站点时区，见下文「条目时区」 |
| `draft` | 草稿。`true` 时只在本机可见 |

各区的必填项不同：文章与项目要 `title` 与 `date`，动态只要 `date`，开发日志要 `title`、`date`、`project`，关于页不需要任何字段。日期格式写错或时区不是合法 IANA 名称时构建直接报错，错误会指到具体文件与字段。

<details>
<summary>一篇文章开头的设置</summary>

```markdown
---
title: <TITLE>
date: <DATE>
description: <SUMMARY>
tags: [<TAG-1>, <TAG-2>]
draft: false
---

正文从这里开始。
```

- `<TITLE>`、`<DATE>`、`<SUMMARY>` 换成标题、日期与摘要。
- `<TAG-1>`、`<TAG-2>` 换成标签。

</details>

## 时间字段写法

`date`、`publishedAt`、`updatedAt` 接受同一组写法：

| 写法 | 例子 |
| --- | --- |
| 日期 | `2026-11-09`、`2026/11/09` |
| 日期 + 时间，无时区 | `2026-11-09 14:30`、`2026-11-09T14:30`、`2026-11-09 14:30:00` |
| 带时区 | `2026-11-09T06:30Z`、`2026-11-09T14:30+08:00`、`2026-11-09 14:30:00+08:00` |

- 没写偏移的时间按生效时区解释：条目写了 `timezone` 就用条目时区，否则用站点时区（`SITE_TIMEZONE` > `site.json` > 默认 `Asia/Shanghai`）。
- 带 `Z` 或 `±HH:mm` 的写法是绝对时刻，不随站点时区变化。
- 纯日期按生效时区的当日零点解释。
- `updatedAt` 不能早于 `date`，也不能早于 `publishedAt`（按两者中较晚的一个比较）；比较在解析后的绝对时刻上进行。
- 后台用「日期 + 时间」两个控件录入，按条目时区显示并标注时区；「精确编辑」里可以粘贴上面任意一种写法。只填日期保存成 `2026-11-09`，填了时间保存成 `2026-11-09 14:30`。
- 作者没改动的字段不会被重写：原文是 `2026-11-09T06:30Z` 时，打开再保存不会变成别的写法。

后台的字段文案与页面显示：

| 字段 | 中文名 | 说明 |
| --- | --- | --- |
| `date` | 发布日期 | 决定归档与列表排序；可只填日期，也可写到分钟 |
| `publishedAt` | 详细时间 | 可选，精确到分钟的发布时间；日期需与发布日期一致，留空时只用发布日期 |
| `updatedAt` | 更新日期 | 可选；填写后文章页会显示「更新于 …」 |
| `timezone` | 条目时区 | 留空跟随站点时区；填写后这条内容里没有偏移的日期都按它解释 |

## 条目时区

一个站点可以用一个时区写内容，个别条目再单独指定时区。写法是在 frontmatter 顶层加一行 `timezone`：

```markdown
---
title: <TITLE>
date: 2026-12-01 14:30
publishedAt: 2026-12-01 14:30
timezone: Asia/Tokyo
---
```

- 值必须是合法的 IANA 名称，例如 `Asia/Tokyo`、`Europe/London`、`UTC`；写错时报 `timezone 必须是 IANA 时区（示例：Asia/Shanghai）`，构建中断。
- 缺省跟随站点时区；后台只在覆盖时才写这一行，与站点时区相同就不写，切回跟随站点时删除该字段。没改动的条目保存不会产生多余 diff；磁盘上冗余的『等于站点时区』值会在首次保存时被规范化删除。
- 无偏移写法按条目时区解释；带 `Z` 或 `±HH:mm` 的写法仍是绝对时刻。上面那段里 `2026-12-01 14:30` 按东京时间解释，等于 `2026-12-01T05:30Z`，也等于上海的 13:30。
- 文章页的时刻按条目时区展示；访客时区与条目时区不同时，时间后面补一个时区短名（上海 → `CST`，东京 → `UTC+9`），悬停可看到完整偏移。
- 列表、卡片与归档分组用解析后的日期文本：无偏移写法就是写下的日历日，带偏移写法按条目时区换算成日历日。改动条目时区不会挪动无偏移写法的归档月份。
- 排序、版本最新判定与 RSS `pubDate` 用绝对时刻，同一批条目在列表里的先后与设置哪个时区无关。
- 后台的「条目时区」在信息弹窗的时间组里：留空时提示「跟随站点（Asia/Shanghai）」，填写后可搜索 IANA 名称，旁边显示生效偏移；弹窗头部的源文件路径旁也会显示「生效时区 …（UTC+8）」。

## 自动维护的时间字段

| 字段 | 含义 | 自动维护规则 |
| --- | --- | --- |
| `createdAt` | 创建时间 | 新建条目时写一次（站点时区时间戳）；之后保留原值，删掉也不会补造 |
| `updatedAt` | 最后更新时间 | 保存确有改动时刷新为「此刻」；无改动不写 |
| `updateCount` | 保存次数 | 与 `updatedAt` 同一次 +1；无改动不变 |

- 手工改 `updatedAt` / `updateCount` 时按作者写的值落盘，后台不覆盖也不计数。
- 缺失时按「未知 / 0」处理。

## 展示顺序与置顶

`/blog/`、首页最新列表与 `/projects/` 的卡片默认按日期倒序。要手工调整顺序，改集合根目录下的 `_order.json`（后台排序模式保存时写的也是它）：

```json
{
  "schema": 1,
  "updatedAt": "2026-11-27T20:00:00+08:00",
  "pinned": [],
  "order": []
}
```

- `pinned` 只出现在 `content/blog/_order.json`：置顶条目排在最前，先后按数组次序；项目没有置顶段。
- `order` 是其余条目的手工次序，数组越靠前显示越靠前；既不在 `pinned` 也不在 `order` 的条目，按 `date` 倒序补在最后。
- 键是「展示单元」而不是文件：`versionGroup:<versionGroup>`（同一内容的各版本共用一个键，发新版本不用改）、`slug:<稳定 slug>`（`frontmatter.slug`，没写时用条目目录名）或 `single:<entryId>`（既没有版本组也没有稳定 slug 时）。手改拿不准就让后台保存一次，它会写成规范键。
- 自愈分两档：引用了不存在条目的键、重复键、非字符串键只忽略该键，其余顺序照常生效；文件缺失、写坏（坏 JSON）、`schema` 不是 `1`、或字段类型写错（例如 `order` 写成字符串）时整份文档不可用，残留的 `pinned` / `order` 一律不生效，整体回退日期倒序（控制台提示一次）。删掉文件即回到日期序。
- `_` 开头的文件不是内容条目（loader 会跳过），所以 `_order.json` 不会被当成文章或项目。
- `updatedAt` 只是「上次保存时间」，不参与排序。

谁消费、谁不消费：

| 位置 | 是否消费 `_order.json` |
| --- | --- |
| `/blog/`、首页最新列表、`/blog/index.json` | 是 |
| `/projects/` 的项目卡片顺序 | 是（`content/projects/_order.json`） |
| 后台内容列表（文章 / 项目） | 是，与公开端共用同一份键与同一份实现 |
| `/archive/`、`/blog/rss.xml`、`/rss.xml`、sitemap | 否，始终按日期 |
| 版本组内部（哪一版是最新） | 否，始终 `date` → `versionOrder` |
| 内容系列的阅读次序 | 否，由 `seriesOrder` 决定 |

## 版本组与内容系列

普通文章不需要额外字段。有两类字段按需添加，作用不同：版本组表示同一篇文章的多次改版，内容系列表示同一主题下并列的独立文章。两者互不影响，一篇文章可以同时属于一个版本组和一个系列。自带示例内容没有版本组，字段本身照常生效。

### 版本组

新版取代旧版、读者只需读最新那份时用版本组。每个版本一个目录，各自写日期，所有版本填同一个 `versionGroup`。

| 字段 | 用途 |
| --- | --- |
| `versionGroup` | 版本组标识，同一内容的各版本保持一致；规则同 `slug` |
| `versionLabel` | 版本号，例如 `0.5.0`、`v2` |
| `versionName` | 版本的可读名，例如「早期版本」；缺省用标题 |
| `versionSummary` | 该版本的摘要；缺省用 `description` |
| `versionOrder` | 同一天的多个版本之间的次序，非负整数，越大越新；缺省按 `0` 参与排序 |

- 排序是 `date` 倒序 → `versionOrder` 倒序 → 条目 ID，排在最前的是最新版。
- 需要固定地址时各版本写同一个 `slug`：最新版占 `/blog/<slug>/`，历史版本留在 `YYYY-MM-DD-...` 日期地址上并带 `noindex`，读者仍能读到。同组 `slug` 必须一致，否则构建报错。
- 历史版本文章页有提示条与版本抽屉，可以跳回最新版；订阅源与 sitemap 只收录最新版。

<details>
<summary>两个版本的写法</summary>

```markdown
---
title: <TITLE>
date: <DATE>
versionGroup: <VERSION-GROUP>
versionLabel: <VERSION-LABEL>
versionName: <VERSION-NAME>
versionOrder: 2
slug: <VERSION-GROUP>
---
```

- `<VERSION-GROUP>` 换成版本组标识，所有版本保持一致；`<VERSION-LABEL>` 换成版本号。
- `versionOrder` 写同一天的次序，越大越新。
- 最后一行是地址标识，与版本组标识相同；不需要固定地址时删掉。

</details>

项目不用 `versionGroup`：每个版本一个目录，所有版本填同一个稳定 `slug`，再分别写 `versionLabel` 与 `versionName`；项目列表只显示最新版，点开卡片可以切换其他版本。

目录法之外，项目 frontmatter 还接受一组「历史版本」元数据与排序键，用来补齐「旧版本没有独立页面」的情况：

| 字段 | 用途 |
| --- | --- |
| `versions[]` | 历史版本元数据数组，每项必填 `label`（版本号）与 `date`，可选 `name`、`summary`、`order`（非负整数，越大越新）；不生成可打开的页面 |
| `versionOrder` | 同一天有多个版本文档时的次序，非负整数，越大越新 |
| `versionSummary` | 当前版本的摘要，缺省回退 `description` |

- 项目卡片的版本列表与归档行的版本信息会把目录条目和 `versions[]` 合并展示；来自 `versions[]` 的那几项没有锚点，不可点开。
- 填了 `versions` 时必须有 `versionLabel`，每个历史版本的 `date` 不得晚于项目 `date`；同一 `label` + 同一 `date` 同时来自目录与 `versions[]` 时以目录条目为准。
- 字段细节与校验规则见[开发文档](developers/content.md#projects)。

![文章页的目录与版本入口](images/article-light.webp)

![项目版本弹窗](images/projects-dialog-light.webp)

### 内容系列

同一主题下的一组独立文章用内容系列串起来，每篇都是完整有效的文章，按次序阅读。

| 字段 | 用途 |
| --- | --- |
| `series` | 系列标识，同一系列填同一个值；规则同 `slug` |
| `seriesName` | 系列显示名；缺省回退 `series` |
| `seriesOrder` | 阅读次序，非负整数，越小越靠前；缺省排在最后 |

- 排序是 `seriesOrder` 升序 → `date` 升序 → 条目 ID，序号就是排序后的第几篇。
- 系列不改变任何文章的地址，也不产生「最新版 / 历史版」：成员之间平等，不会互相标记过时。
- 文章页有「同系列」抽屉，按序号列出全部成员并标出正在阅读的一篇；系列只有一篇时不显示。
- 列表卡片的元信息行（日期之后、标签之前）与文章页底部的元信息行都会给出「系列名 N/M」：它和标签一样是筛选入口，点一下就在列表页按该系列筛选。
- 同一篇内容的多个版本在系列清单里只占一行，取最新版那一条。
- `/blog/` 的筛选面板里，系列排在标签区块下面，与标签共用同一套筛选表达式与 `+` / `/` 开关，可以多选；链接形如 `/blog/?tags=series%3A<slug>&mode=and`。
- 条目上的系列呈现由主题设置的两组选项决定，见[主题设置](settings.md#条目系列)。

<details>
<summary>三篇同系列的写法</summary>

```markdown
---
title: <TITLE>
date: <DATE>
series: <SERIES-ID>
seriesName: <SERIES-NAME>
seriesOrder: 2
---
```

- `<SERIES-ID>` 三篇保持一致；`<SERIES-NAME>` 换成系列显示名，写在其中一篇也可以，缺省用 `<SERIES-ID>`。
- `seriesOrder` 按阅读次序写 1、2、3，公开侧的序号随之确定。

</details>

### 何时用哪个

- 新版取代旧版，旧版只作为历史留存：用 `versionGroup`。
- 多篇文章各自成立、合起来才完整：用 `series`。
- 两件事都要时同时写：版本组决定「哪一份是新的」，系列决定「按什么顺序读」。

## 项目卡片

- `image` 是卡片右侧的缩略图，也用在项目弹窗里；`icon` 是标题前的图标。
- 两者都可以写条目目录里的相对路径或 `https://` 地址，都不填时显示纯文字卡片。
- `subtitle` 是副标题，`type` 是标题前的分类标签。

<details>
<summary>项目卡片的设置</summary>

```markdown
---
title: <PROJECT-NAME>
date: <DATE>
image: images/cover.webp
icon: images/icon.svg
---
```

- `<PROJECT-NAME>` 换成项目名，`images/cover.webp` 与 `images/icon.svg` 换成条目目录里的实际文件。

</details>

## 末尾链接组

- 项目与开发日志的正文末尾可以放一组外链：最后一段只放 Markdown 链接，前面空一行。
- 链接之间用 `·` 分隔，只支持 `http`、`https`、`mailto` 与 `tel`；这一段单独排成一行，不参与摘要，混入其他文字会当成普通段落。
- 文章与动态不使用这种写法，链接直接写在正文里。

<details>
<summary>末尾链接组的写法</summary>

```markdown
[仓库](https://github.com/<USER>/<REPO>) · [演示](https://example.com)
```

- `<USER>` 与 `<REPO>` 换成仓库地址，链接文字也可以换。

</details>

## 动态的图片与作者

- `images` 按书写顺序显示，`src` 写条目内的相对路径或 `https://` 地址，`alt` 是图片说明。
- `author.name` 是署名，`author.avatar` 是头像路径；头像相对 `public/` 书写，不写 `public/`、不以 `/` 开头，不填时用内页设置里的动态默认作者。

<details>
<summary>带图片与作者的动态</summary>

```markdown
---
date: <DATE-TIME>
images:
  - src: images/shot.webp
    alt: <ALT>
author:
  name: <AUTHOR>
  avatar: author/avatar.png
---
```

- `<DATE-TIME>` 换成日期与时间，`<ALT>` 换成图片说明。
- `<AUTHOR>` 换成署名。

</details>

## 分享图

`ogImage` 用于链接预览，不会显示在页面上；写条目内的相对路径（相对条目目录）或 `https://` 地址，写 `none` 时关闭。没有配置 `SITE_URL` 时不输出。

- 优先级：显式传入的图片（例如图片元数据）> frontmatter 的 `ogImage` > 站点默认 `/og-default.png`；配置了 `SITE_URL` 才输出绝对地址。
- 站点默认分享图是 `public/og-default.png`（1200×630），由 `node scripts/brand-images.mjs` 从品牌源图 `public/images/brand/versicarium-logo.png` 生成；同一脚本也生成首页 hero `src/assets/hero.png`。
- 分享图里的站名与题眼是脚本栅格化进 PNG 的文字，不是 SVG 文本；换文字或换源图后重跑脚本即可。

## 图片、附件与共享资源

| 类型 | 位置与写法 |
| --- | --- |
| 正文图片 | 放在条目目录，用相对路径引用，例如 `images/diagram.webp` |
| `public/` 里的图片 | 用 `/` 开头的路径引用 |
| 附件 | 放在条目目录，例如 `files/checklist.pdf`，正文里用普通链接 |
| 多个条目共用的图片 | 放在该区的 `_shared/images/`，例如文章区的 `_shared/images/` |

- 附件只在被正文链接时复制到构建结果，没引用的不会上传；共享资源用相对路径引用，例如 `../_shared/images/logo.webp`。
- 图片路径写错时，`npm run check:image-references` 与 `npm run verify` 会报错。

## 正文写法

正文用 Markdown，标题、列表、链接、引用、表格、加粗与斜体都是标准写法。少量 HTML 也能写，只保留白名单里的标签与属性。

### 提示块

```markdown
:::warning[注意]
构建前先跑一次完整检查。
:::
```

四种类型：`note`、`tip`、`info`、`warning`。方括号里的标题可以省略。

### 图注

```html
<figure class="figure figure--md figure--left">
  <img src="images/diagram.webp" alt="示意图" />
  <figcaption>图注文字</figcaption>
</figure>
```

`figure` 类必须保留。`figure--sm`、`figure--md`、`figure--lg`、`figure--full` 控制宽度，`figure--left`、`figure--center`、`figure--right` 控制位置。

### 画廊

```html
<ul class="gallery cols-2">
  <li><figure><img src="images/a.webp" alt="" /><figcaption>图注</figcaption></figure></li>
</ul>
```

`gallery` 类必须保留，`cols-2` 或 `cols-3` 指定列数。

### 公式

```markdown
$$
\int_0^1 x^2 \, dx
$$
```

行内公式把 `$$...$$` 写在同一行里，块级公式让 `$$` 单独占一行。单个 `$` 不是公式标记。

### 代码块

围栏代码块标上语言，站点会高亮，并显示语言名、行数与复制按钮。行号可以在主题设置的代码显示里关掉。

### 折叠

```markdown
<details>
<summary>标题</summary>

折叠的正文。

</details>
```

### 居中块

需要居中的文字、图片或列表写成容器指令：

```markdown
:::center
![图表](images/diagram.webp)
:::
```

- 块内的 Markdown 照常解析，公开端与编辑器预览都渲染成 `<div class="md-center">`。
- 居中只改对齐：字号、颜色与窄屏档位继承正文；列表整体居中、列表文字仍左对齐。
- 块里没有内容时渲染一条可读提示（`md-center--empty`），同时在构建日志与预览里给出一条警告，不会产出空容器。
- 编辑器工具栏的「内容块」组与插入菜单都有「居中块」，选中整块再按一次可以解开。

### align 兼容

从 GitHub 复制过来的写法可以继续用：

```html
<p align="center">居中的一行</p>
```

- `p`、`h1`–`h6`、`div` 上的 `align` 只保留 `center`、`left`、`right`，其他值被移除；`th`/`td` 的 `align` 供表格列对齐使用。
- 脚本、事件属性与白名单之外的标签照常被 sanitize 移除。
- 新内容建议用 `:::center`，块内可以放多段 Markdown。

### 摘要分隔

在正文里单独写一行 `<!-- more -->`，它之前的内容用于列表与卡片的摘要；不写时用全文清洗后的文字。

## 摘要与清洗

列表卡片、归档与后台预览里的摘要来自正文派生，规则相同：

- frontmatter 写了 `description` 时优先用它；没写时从正文派生，去掉代码块、表格、容器指令标记与末尾链接组，保留内联代码文字。
- 派生时先解码命名实体与数字实体：`&emsp;`、`&thinsp;`、`&nbsp;` 这类空白实体变成空格，`&amp;` 这类文本实体还原成字符，未收录的实体原样保留。
- 零宽与不可见字符（`&#x200b;`、零宽连接符、BOM、软连字符等）直接删除。
- 只剩标点的片段（单独一段的 `—`、`……`）不进入摘要；`A & B` 里的 `&` 有语义，会保留。
- 摘要按上限截断，超长时优先收在句末标点，其次回退到最后一个空格。

## 关于页

关于页是固定单页，位置是 `content/about/index.md`，文件开头不写字段，只写正文。

- 友链用 `:::friend{name="<NAME>" url="<URL>"}`，正文是一句话简介，`avatar` 可选。
- 常见问题用 `:::faq{question="<QUESTION>"}`，正文是回答。
- 站点信息用 `::site-info{...}`，联系入口用 `::contact-links`。

字段与渲染细节见[开发文档 · 内容模型](developers/content.md#关于页指令)。
