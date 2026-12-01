---
date: 2026-12-01
title: 字体分片
description: 内容重写后字体要重算，基础分片随页面加载，生僻字按需下载。
tags: [字体, 性能]
draft: false
---

内容重写之后，字体分片要跟着重算。中文字体按用途与字频切片，打开页面只下载命中的基础分片，生僻字走 `unicode-range` 按需加载。

分片按这个站自己的内容算，每个站的字表都不一样。内容大改后不重建，`npm run font:coverage -- --strict` 会先报缺字。

重建跑 `npm run font:build`；`public/fonts/` 下的分片、两份生成 CSS 与 `tools/font-manifest.json` 会一起变，提交时别落下。
