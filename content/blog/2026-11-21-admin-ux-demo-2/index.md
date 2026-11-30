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

系列视图把同一 `series` 的条目收成一列，拖拽改的是成员的阅读次序，不是日期，也不是目录名。

拖动只改页面上的次序：松手后点「保存次序」才把 `seriesOrder` 写进 frontmatter，点「撤销」直接退回；保存时只 PATCH 次序有变化的成员，其余条目逐字节不变，拖错一次也能靠 diff 看清影响了哪几行。

版本组不做这个动作：版本组按 `versionOrder` 和日期排序，改成手工拖动会让「当前版本」失去意义，所以组内成员不参与系列拖拽。
