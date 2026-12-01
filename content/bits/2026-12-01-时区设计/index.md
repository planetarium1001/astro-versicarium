---
date: 2026-12-01
title: 时区设计
description: 站点时区在后台选，条目时区写 frontmatter，日期写法与展示口径一起说清。
tags: [时区, 设计]
draft: false
---

站点时区在后台主题 → 站点设置里选，可以搜 IANA 名，常用项排在上面，下面显示当前偏移与站点本地时间。优先级没变，从高到低：`SITE_TIMEZONE`、`site.json` 的 `timezone`、默认的 `Asia/Shanghai`。

单条内容要另一个时区，就在 frontmatter 写 `timezone: "Asia/Tokyo"`。没带时区的写法按这条的时区解释；写了 `Z` 或 `+08:00` 的，还是绝对的某一刻。归档月份仍按日期原文分组，不跟着时区漂。

站点时区改了之后，没写时区的时间会按新时区重新解释，已有的条目也一样。要固定住某一刻，就写带偏移的日期。
