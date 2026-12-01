---
date: 2026-12-01 09:30
timezone: "Asia/Tokyo"
title: 时区示例
description: 条目时区写 Asia/Tokyo，页面按东京时间显示 09:30。
tags: [时区, 示例]
author:
  name: Versicarium
  avatar: author/avatar.png
draft: false
---

这条写在东京的上午九点半。frontmatter 里的 `timezone` 是 `Asia/Tokyo`，`date` 没带偏移，按条目时区解释。

页面显示 2026-12-01 09:30。同一时刻，北京是 08:30，UTC 是 00:30；换成绝对时刻的写法就是 `2026-12-01T00:30:00Z`。

时区只在需要另一个时区的条目上写，跟随站点时区的条目不用加这个字段。
