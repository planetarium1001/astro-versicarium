---
title: 加入与移出系列
description: 系列演示第三篇：成员变更时 frontmatter 怎么改，空系列怎么收尾。
date: 2026-11-22
publishedAt: 2026-11-22
tags: [ 后台, 演示, 系列 ]
series: admin-ux-demo
seriesName: 后台体验演示
seriesOrder: 10
draft: true
updatedAt: 2026-11-27 22:50
updateCount: 2
---

把一篇文章加入系列，实际写的是三个字段：`series`、`seriesName` 与 `seriesOrder`，其中 `seriesOrder` 由后台按当前成员数补在末尾。

移出系列时会同时清掉 `seriesOrder`，避免留下一个没有归属的序号；如果移出的是最后一篇，`seriesName` 也一起删掉，不要留下只有名字的空系列。

公开端只按 `series` 分组，`seriesName` 缺失时回退显示键名，所以改显示名不必动目录。
