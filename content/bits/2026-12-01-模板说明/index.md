---
date: 2026-12-01
title: 模板说明
description: 示例内容只演示结构，替换时改这几处就够。
tags: [模板, 整理]
author:
  name: Versicarium
  avatar: author/avatar.png
draft: false
---

示例内容不是成品站点，换起来不必整仓重写。

先换站点信息：标题与描述在 `src/data/settings/site.json`，侧栏导航在 `shell.json`，首页导语在 `home.json`。这几处在后台主题页改的是同一批文件，保存后刷新页面。

再换内容。文章、项目、动态、开发日志各留自己的一批条目，旧的图片跟着旧目录一起删，不留孤儿文件。日期写自己的，2026-12-01 只是这批示例的占位。

改完跑 `npm run check:image-references` 与 `SITE_URL=<SITE-URL> npm run verify` 收个尾。
