---
title: 0.2.6 发布
date: 2026-12-01
project: Versicarium
projectSlug: versicarium
kind: release
description: 时区设计、Markdown 居中兼容与内容文档重写一起发布。
draft: false
---

`0.2.6` 发布了。这一版改的是内容的解释方式与写法边界，外观没怎么动。

## 时区

站点时区从写死的默认值变成可选设计：后台主题页能搜 IANA 时区，常用项置顶，下方显示当前偏移与站点本地时间；`SITE_TIMEZONE` 环境变量仍然优先，设了就只读并说明来源。

条目可以单独写 `timezone`，没写就跟随站点。日期不带偏移时按条目时区解释，带 `Z` 或 `+08:00` 的写法仍按绝对时刻。归档分组继续用 frontmatter 的日期文本，条目时区不会把记录挪到相邻月份。

信息弹窗里能切换「跟随站点 / 指定时区」，日期与详细时间控件跟着变；保存只在覆盖时写字段，切回跟随站点时删掉，没改动的保存不产生 diff。

## 字段文案

日期、详细时间、更新日期、条目时区与分享图这组字段的中文名与说明重写了一遍，悬停提示、aria 描述与校验文案同源。分享图未设置时只提示「未设置分享图」，括号里的补充说明去掉了。

## Markdown

`:::center` 成为正式居中写法，块内 Markdown 正常解析；GitHub 风格 `align="center"` 也放行，`p`、`h1` 到 `h6`、`div` 上的 `align` 只保留 `center`、`left`、`right` 三个值，脚本与事件属性照旧移除。

摘要派生时会先解码 HTML 实体、去掉零宽字符与纯占位片段，列表摘要、归档摘要与后台预览共用同一套清洗，`&emsp;` 这类残留不再出现。编辑器预览走的是同一条 Markdown 管线，居中块在写作页里也能看到效果。

## 内容与文档

两站内容清空重写，日期按时间线分散在 2026-10 至 2026-12，不再保留历史版本链与系列演示；版本组与内容系列的字段仍在，说明留在 `docs/content.md`。README 完全替换，使用、开发与 Agent 三层文档同步新事实，12 张截图按生产构建重拍。

## 门禁与检查

门禁跟着事实一起动：类型检查、图片引用、字体字符集、文档契约与发布版本一致性都在 `npm run check` 里；构建之后还有产物检查与页面快照。内容大改之后先重建字体分片，再跑一次完整校验，快照有变化就一起提交。

发版前后各跑一次 `SITE_URL=<SITE-URL> npm run verify`；版本号在 `package.json`、`.release-please-manifest.json`、`CHANGELOG.md` 与事实台账之间对齐。

[仓库](https://github.com/planetarium1001/astro-versicarium) · [更新日志](https://github.com/planetarium1001/astro-versicarium/blob/main/CHANGELOG.md)
