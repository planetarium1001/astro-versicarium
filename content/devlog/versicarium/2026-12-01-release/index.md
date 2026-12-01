---
title: 0.2.6 发布
date: 2026-12-01
project: Versicarium
projectSlug: versicarium
kind: release
description: 时区、Markdown 兼容与内容文档重写收进 0.2.6，两站各自过门禁。
draft: false
---

0.2.6 收的是三件事：时区、Markdown 兼容、内容与文档重写。

时区从站点默认值变成两层可配。后台主题 → 站点设置的时区控件可以搜 IANA 名、看当前偏移与站点本地时间；`SITE_TIMEZONE` 覆盖时只读。条目侧新增 frontmatter `timezone`，只覆盖时写，`Z` 与 `±HH:mm` 的写法仍按绝对时刻。归档分组没动，展示与排序口径写进了 docs。

Markdown 补了 `:::center` 容器指令，`align` 的 GitHub 写法进白名单；摘要清洗补齐实体解码、零宽字符与纯占位片段。

后台的日期字段换了说法：发布日期、详细时间、更新日期，另加一个「条目时区」。说明文字统一成「站点时区 Asia/Shanghai（UTC+8）；可只填日期，也可写 2026-12-01 14:30；带 Z 或 +08:00 的写法按绝对时刻」这一口径，悬停提示、aria 描述与校验错误同源。分享图未设置的提示只留「未设置分享图」。

内容两站清空重来：main 一套模板内容，demo 一套示例内容，日期按时间线分散在 2026-10 至 2026-12。旧版本链与系列演示不再保留，版本组与系列两套字段由 docs 说明。README 与 docs 完全替换，12 张截图按生产构建重拍。

收口动作：main 跑 `npm run verify`；demo 先把内容提交，再用 `npm run theme:update -- --include-fonts` 按文件三方合并到 0.2.6，站点自有路径保留，然后单独跑 demo 的 verify。main 的 verify 覆盖 check、build、`font:coverage --strict`、fixtures、单元测试、islands 与产物检查；内容改过之后，字体分片在 main 重建一次，`npm run font:build` 之后 coverage 必须过；demo 用 `--include-fonts` 取这套分片。

版本号 0.2.6，`package.json`、`.release-please-manifest.json` 与 CHANGELOG 同步，`theme.json` 的基准提交更新。推送后由 Pages 工作流构建发布，这里只记版本本身。

[仓库](https://github.com/planetarium1001/astro-versicarium) · [在线演示](https://planetarium1001.github.io/astro-versicarium/)
