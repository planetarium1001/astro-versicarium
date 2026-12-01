---
title: 写作与 Markdown
description: 正文支持的写法：提示块、图注、画廊、公式、居中块与摘要分隔。
date: 2026-11-26
publishedAt: 2026-11-26 15:00
tags: [写作, Markdown]
draft: false
---

正文是 Markdown。标题、列表、引用、表格、链接、加粗与斜体都按标准写法；分节用 `##`，页面标题由 frontmatter 的 `title` 渲染，正文里不必再写一遍。代码块标上语言会高亮，行号可以在主题设置里关掉。

写完切到预览，大纲放在一侧；图片、公式、折叠与摘要分隔都能从工具条插，0.2.6 的插入工具里多了一条居中块。

## 提示块

```markdown
:::tip[提示]
构建前先跑一次检查。
:::
```

四种类型：`note`、`tip`、`info`、`warning`。方括号里的标题可以省略，省略时只显示正文。

## 代码块

围栏代码块标上语言就会高亮，页面显示语言名、行数与复制按钮；行号在主题设置的代码显示里可以关掉。命令、配置与目录结构放代码块，读的人能直接复制。

## 图注与画廊

图注用一段 `figure` 片段，类名 `figure` 必须保留，`figure--md` 这类控制宽度，`figure--center` 这类控制位置：

```html
<figure class="figure figure--md figure--center">
  <img src="images/diagram.webp" alt="示意图" />
  <figcaption>图注文字</figcaption>
</figure>
```

多张图放画廊，`gallery` 类必须保留，`cols-2` 或 `cols-3` 指定列数：

```html
<ul class="gallery cols-2">
  <li><figure><img src="images/a.webp" alt="" /><figcaption>图注</figcaption></figure></li>
</ul>
```

## 公式与折叠

块级公式让 `$$` 单独占一行，行内公式把 `$$...$$` 写在同一行；单个 `$` 不是公式标记。折叠内容用 `details` 与 `summary`，按普通 HTML 写。

## 居中块

0.2.6 起用 `:::center` 把一块内容居中，块里的 Markdown 照常解析：

```markdown
:::center
**Versicarium** · 垄录
一行一垄，一版一录。
:::
```

上面是写法的样子，下面这一块是真的居中：

:::center
**Versicarium** · 垄录
一行一垄，一版一录。
:::

文字与图片都会居中，窄屏上的对齐不变。从 GitHub 粘过来的 `align="center"` 也能渲染，两套写法的边界见[Markdown 兼容与摘要](/blog/2026-12-01-markdown-compat/)。

## 摘要分隔

在需要截断的地方单独写一行 `<!-- more -->`，它之前的内容进入列表与卡片的摘要；不写时从全文截取。分隔之前留一段能独立成句的话，摘要才有东西可截；没有合适的断点，不写也行。

## 图片

图片放在条目目录，用 `![说明](images/cover.webp)` 引用；文件与正文同目录，路径写错会在检查阶段报出来。

## 链接

站内链接写根路径，例如 `/blog/`、`/projects/#versicarium`、`/devlog/`、`/about/`。站点部署在子目录时这些路径会跟着部署前缀走，不用手写站点地址。

## 写作习惯

一段只说一件事，标题写名词短语，命令与字段名照抄原文，别改大小写。写完切到预览看一遍，图片与链接的错大多在这一步露出来。表格别写太宽，长列表在窄屏上会挤；图片的 alt 写清楚，图注交给 `figcaption`。
