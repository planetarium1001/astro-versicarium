---
title: 徽标与版本组的边界
description: 系列演示第四篇：第 N/M 篇徽标怎么算，系列与版本组为什么互不干扰。
date: 2026-11-23
publishedAt: 2026-11-23
tags: [ 后台, 演示, 版本 ]
series: admin-ux-demo
seriesName: 后台体验演示
seriesOrder: 40
draft: true
updatedAt: 2026-11-27 22:50
updateCount: 1
---

「第 N/M 篇」里的 M 是系列当前成员数，N 是成员按 `seriesOrder` 升序排好之后重编的位次，不是 `seriesOrder` 的原始值——示例里的 10 / 20 / 30 会显示成第 1 / 2 / 3 篇。

系列与版本组是两条正交的线：一篇内容可以既属于某个系列，又是某个版本组的一版，公开地址与阅读顺序互不影响。

真正需要小心的是删目录：删掉版本组里的一篇会让组里少一版，删掉系列里的一篇会让后面的序号整体前移，删除确认里都会先算给你看。
