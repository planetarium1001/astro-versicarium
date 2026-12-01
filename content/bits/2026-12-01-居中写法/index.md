---
date: 2026-12-01
title: 居中写法
description: ":::center 是正式写法，align 保留兼容，摘要不再带占位实体。"
tags: [Markdown, 排版]
draft: false
---

居中现在有正式写法，块里照常解析 Markdown：

:::center
一行一垄，一版一录。
写下的东西，总要有地方收着。
:::

渲染成 `.md-center`，公开页与编辑器预览共用一条管线。GitHub 上常见的 `align="center"` 也放行，值只认 `center`、`left`、`right`，脚本照旧被移除。摘要会解掉 `&emsp;`、`&nbsp;` 这类实体，零宽字符一并删掉，列表里不再出现空白占位。

手头的 `align` 写法不用改，正式写法留给新内容。`style="text-align:center"` 这种仍然会被剥掉。
