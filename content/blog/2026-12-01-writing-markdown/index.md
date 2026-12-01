---
title: 写作与 Markdown
description: 正文支持的写法：提示块、图注、画廊、公式、折叠、摘要分隔，以及 0.2.6 的居中块与实体清洗。
date: 2026-12-01
publishedAt: 2026-12-01 10:30
tags: [写作, Markdown]
draft: false
---

正文用 Markdown，标准写法都在：标题、列表、链接、引用、表格、加粗与斜体。代码块标上语言会高亮，带语言名、行数、复制按钮；行号可以在主题设置里关掉。

## 提示块

四种类型：`note`、`tip`、`info`、`warning`，方括号里的标题可以省略。

:::tip[写完先看摘要]
列表与卡片只读摘要，正文里的占位字符最容易在这里露馅。
:::

## 图注与画廊

图注用一段固定的 HTML，`figure` 类必须保留：

```html
<figure class="figure figure--md figure--center">
  <img src="images/diagram.webp" alt="示意图" />
  <figcaption>图注文字</figcaption>
</figure>
```

宽度用 `figure--sm`、`figure--md`、`figure--lg`、`figure--full`，位置用 `figure--left`、`figure--center`、`figure--right`。画廊是带类的列表，`cols-2` 或 `cols-3` 指定列数：

```html
<ul class="gallery cols-2">
  <li><figure><img src="images/a.webp" alt="" /><figcaption>图注</figcaption></figure></li>
</ul>
```

## 公式与代码

块级公式让 `$$` 各占一行，行内公式把 `$$...$$` 写在同一行里。单个 `$` 不是公式标记，写成 `$5` 会原样显示。

```markdown
$$
\int_0^1 x^2 \, dx
$$
```

折叠用 `<details>` 与 `<summary>`，长表格、长清单塞进去，正文会短一截。

## 居中与 align

0.2.6 起，居中块用容器指令 `:::center`。里面的 Markdown 照常解析：

```markdown
:::center
### 一行居中

这段文字也会居中。
:::
```

写成块级容器后的效果：

:::center
**居中的块可以放标题、段落与图片。**
:::

容器里可以放标题、段落与图片，列表与表格也照常解析；外层只负责把这一块居中。

从 GitHub 粘过来的 `align` 写法也能用。`p`、`h1` 到 `h6` 与 `div` 上的 `align` 只保留 `center`、`left`、`right` 三个值，其他值会被丢掉；脚本与事件属性仍然会被移除。

## 摘要分隔

正文里单独写一行 `<!-- more -->`，它前面的内容作为列表与卡片的摘要；不写时从全文截取。

摘要会先转成纯文本，再去掉标签。以前用 `&emsp;`、`&thinsp;`、`&nbsp;` 排版的段落，实体会原样跑到摘要里，列表上出现一串占位符。0.2.6 起这些命名实体与数字实体会先解码成空白，零宽字符直接删掉，只剩标点或空白的片段不再保留。写正文时不必再为摘要另写一版。

关于页另有 `:::friend`、`:::faq` 一类指令，只在那一个固定页面生效，文章与动态不渲染它们。发布前把预览翻一遍，摘要与居中块的效果当场就能核对。
