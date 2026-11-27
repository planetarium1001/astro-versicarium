---
title: 系列视图里的拖拽与顺序
description: 系列演示第二篇：拖拽改序会写回什么，哪些位置不能拖。
date: 2026-11-21
publishedAt: 2026-11-21
tags: [ 后台, 演示, 排序 ]
series: admin-ux-demo
seriesName: 后台体验演示
seriesOrder: 20
draft: true
updatedAt: 2026-11-27 22:50
updateCount: 2
---

系列视图把同一 `series` 的条目收成一列，拖拽改的是 `seriesOrder`，不是日期，也不是目录名。

拖动时只有系列成员之间会交换位置，版本组的成员不会被拖走：版本组按 `versionOrder` 和日期排序，改成手工拖动会让「当前版本」失去意义。

松手之后写入计划只碰被改动条目的 frontmatter，其余条目逐字节不变，所以拖错一次也能靠 diff 看清影响了哪几行。
