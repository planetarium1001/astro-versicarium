---
date: 2026-12-01
title: 文档重写
description: README 换掉，docs 分三层重写，命令逐条实测，截图按 0.2.6 重拍。
tags: [文档, 维护]
draft: false
---

README 整篇换掉了，docs 分成三层：使用文档 8 篇、开发文档 10 篇、Agent 文档 5 篇。命令逐条跑过，字段与路由对着 0.2.6 的代码核，截图重拍 12 张：五个页面亮暗各一，另加两张移动端。demo 的 README 另写一份，讲站点自己的事。

`scripts/check-doc-contracts.mjs` 里的 needles 跟着文案一起改。文档写了什么，门禁就查什么；两边对不上时，先改文档。
