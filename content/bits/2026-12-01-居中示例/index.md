---
date: 2026-12-01
title: 居中示例
description: 正文里的 :::center 块，两行字也能居中。
tags: [Markdown, 示例]
author:
  name: Versicarium
  avatar: author/avatar.png
draft: false
---

`:::center` 是 0.2.6 起的正式居中写法，块内照常写 Markdown。

:::center
一行一垄，
一版一录。
:::

这块只放两行字，也够说明用法。块开始与结束各占一行，中间照常写 Markdown，标题、链接与强调都能用。

摘要会取块里的文字，`:::` 标记不进摘要；`&emsp;`、`&nbsp;` 这类排空实体也在 0.2.6 的清洗范围里，不会再出现在列表摘要中。窄屏换行之后每一行仍然居中，宽度跟着正文容器走，不必再用空格对位。
