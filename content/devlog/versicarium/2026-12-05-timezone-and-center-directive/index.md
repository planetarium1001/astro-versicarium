---
title: 两级 IANA 时区刻度与 :::center 居中容器落地
date: 2026-12-05
project: Versicarium
projectSlug: versicarium
kind: feature
description: 0.2.6 把写死的东八区拆成站点与条目两级可配的 IANA 时区，同时接通 :::center 容器指令与实体摘要清洗。
draft: false
---

过去主题里所有无偏移的日期都默认按 `Asia/Shanghai` 解释，平时在家写稿相安无事，一旦出门旅行或者给海外服务器配构建，时间戳就开始拧巴。`0.2.6` 把这套时间刻度拆成了清晰的两层：站点级在后台「主题 → 站点设置」里提供带实时偏移预览的 IANA 搜索框，优先级严格遵循 `SITE_TIMEZONE` 环境变量高于 `site.json`、再兜底回默认东八区；单篇内容只要在 frontmatter 写上 `timezone: "Asia/Tokyo"`，这一条的发布时间与编辑器回显就单独按东京时间走，跟站点一致时保存则自动删键，绝不在仓库里留一行多余的 diff。

这里特意做了一个克制的取舍：排序和「谁是最新版」一律比较解析后的绝对时刻，而 `/archive/` 的月份分组采用条目生效时区下的日历日期（`dateText`），写无偏移本地时间时写下几月几日就稳稳归入哪个月。这样哪怕跨了八九个时区，月底深夜写完的文章也不会莫名其妙跳进上个月的抽屉里。

同一批落地的还有呼声很高的居中排版。以前从 GitHub README 粘过来的 `<p align="center">` 会被安全白名单一刀切掉，现在既有了正式的 `:::center` 容器指令（渲染为 `<div class="md-center">`，内部照常支持加粗、斜体、图片与公式，空块还会给出醒目的占位提醒），也在 `rehype-sanitize` 里给段落和标题按 `center|left|right` 值域精准放行了 `align` 属性，而内联 `style` 与脚本事件依旧严防死守。配合重写后的两遍实体解码摘要器，`&emsp;`、`&nbsp;` 和零宽字符在列表摘要里彻底绝迹，公开页与后台实时预览从此严丝合缝。

[内容模型文档](https://github.com/planetarium1001/astro-versicarium/blob/main/docs/developers/content.md) · [在线演示](https://planetarium1001.github.io/astro-versicarium/)
