---
title: 版本组演示初稿
description: 版本组演示的第一版：先写一版能读的说明，再看怎么发下一版。
date: 2026-11-24
publishedAt: 2026-11-24
tags: [后台, 演示, 版本]
versionGroup: admin-ux-version-demo
versionLabel: v1.0
versionName: 初稿
versionOrder: 1
draft: true
---

版本组里的第一篇是初稿，之后每一版都是新目录，旧目录保留，读者通过版本抽屉在几版之间切换。

初稿只写清楚一件事：这个组用来演示「版本组不参与拖拽、按版本顺序展示」，所以两篇的 `versionOrder` 一定是 1 和 2。

发布新版本时后台会复制当前版本再改 `versionLabel`，目录名与地址随之变化，旧地址仍然能打开对应版本。
