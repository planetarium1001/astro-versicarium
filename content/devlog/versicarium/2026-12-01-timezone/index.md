---
title: 时区从常量变成设计
date: 2026-12-01
project: Versicarium
projectSlug: versicarium
kind: feature
description: 站点时区有了选择器，条目可以单独写 timezone，解析、展示与归档各自有了明确口径。
draft: false
---

时区之前只有一处能改：`src/data/settings/site.json` 的 `timezone`，或者构建时给一个 `SITE_TIMEZONE`。读代码的人能改，用后台的人看不见。这一轮把它拆成两层：站点一层，条目一层。

站点时区仍是单一来源 `resolveSiteTimezone`。优先级 `SITE_TIMEZONE` > `site.json` > `site.config.mjs` 的默认值 `Asia/Shanghai`，这条没动；动的是后台那个纯文本输入框，换成可搜索的 IANA 选择器，常用项置顶，下面跟一行「当前 YYYY-MM-DD HH:mm（UTC±H）」的预览。环境变量覆盖时控件只读，并写明改完要重启。

条目时区是新东西。`content.config.ts` 给四个集合加了可选的 `timezone`：先按 IANA 规则校验，再用生效时区解释 `date`、`publishedAt`、`updatedAt`。没有偏移的写法按条目时区算，带了 `Z` 或 `±HH:mm` 的仍是绝对时刻。看代码时容易把两件事混在一起：日期的解释归条目时区，日期的原文不动。归档分组继续用 frontmatter 的日期文本，所以同一篇文章不会因为换时区跳到上个月；排序、最新版判定这些要比较时刻的地方，用 `Date`。

编辑器那边，日期与详细时间控件接受 `timeZone`，回显跟着条目时区走；信息弹窗头部多一枚「生效时区」徽标。保存规则谨慎：跟站点一致就不写字段，覆盖才写 `timezone`，切回跟随站点时删掉。没改动过的字段保留原文，所以打开再保存不会多一行 diff。

公开端的改动面很窄。文章页的时间与「更新于」按条目时区展示；卡片与列表继续用 frontmatter 的日期文本，具体时刻只在需要时分的地方换算；RSS 的 `pubDate` 保持绝对时刻，不做二次换算。同一篇内容在列表、文章页与订阅里指向的是同一个时刻，URL 与归档月份也不跟着变。版本组与项目的「最新版」判定同样比较绝对时刻，换时区不会把旧版本排到前面。

代价写进文档：极端跨时区的条目，归档月份可能与文章页显示的日期差一天。归档按作者写的日期文本分组，读者点进去才看到条目时区的时刻，这是有意的取舍。

测试分三层：内容契约在 `tests/content-entry-timezone.test.ts`，展示在 `tests/display-date-entry-timezone.test.ts`，归档在 `tests/archive-entry-timezone.test.ts`；后台侧另有 `tests/admin-content-entry-timezone.test.ts` 与写回计划。访客本地时区切换没做——静态站在构建期不知道访客在哪，硬做只能靠浏览器补，收益不抵复杂度。
