---
---

Versicarium · 垄录 是一个基于 Astro 的写作主题，把文章、项目、动态、开发日志与关于页收进同一套目录结构，再配一个只在本地开发环境可写的后台。

名字来自拉丁语：`versiculus` 是短行，`-arium` 是收存之所。一行一垄，一版一录，中文名「垄录」照的是这个意思。

## 能力概览

- 五个集合共用一套条目规则：一个条目一个目录，主文件是 `index.md`，图片与附件跟着条目走。
- 文章可以保留多个版本，也可以组成内容系列；项目可以有多份版本文档，卡片点开切换。
- 站点时区与条目时区分开：站点时区在主题页选，单条内容写 `timezone` 覆盖，没写就跟随站点。
- 正文支持提示块、图注、画廊、公式、折叠与摘要分隔，`:::center` 是 0.2.6 起的正式居中写法。
- 本地后台五个页面：概览、主题、写作、资源、快照。开发环境可写，生产构建只读。
- 字体随站点发布，按角色与字频分片，页面不请求外部字体服务。

## 内容结构

| 集合 | 内容 | 位置 |
| --- | --- | --- |
| 文章 | 长文、版本组与内容系列 | `content/blog/` |
| 项目 | 项目介绍与版本文档 | `content/projects/` |
| 动态 | 短记录、图片与作者 | `content/bits/` |
| 开发日志 | 按项目归档的开发进展 | `content/devlog/` |
| 关于 | 这一页 | `content/about/` |

版本组与内容系列的字段还在，这批示例内容不再演示它们，完整字段说明留在 `docs/content.md`。

## 后台与构建

`npm run dev` 之后打开 `http://localhost:4321/admin/`。后台直接读写仓库文件，没有数据库，也不会自动提交；设置改完刷新页面生效，换字体要重启开发服务器。

构建用 `npm run build`，产物在 `dist/`，需要 `SITE_URL`；部署在子目录时再加 `ASTRO_VERSICARIUM_BASE_PATH`。本地完整校验用 `SITE_URL=<SITE-URL> npm run verify`。

## 适合谁

想用仓库里的 Markdown 写长文，同时需要项目版本、动态与开发日志各有着落，又不想为站点养数据库或服务端的人。

只想发纯文字博客，这套结构偏重；需要多人协作与账号权限，也不合适。

## 来源与许可

主题派生自 [cxro/astro-whono](https://github.com/cxro/astro-whono)，以 MIT 许可发布，`LICENSE` 里保留原始版权与本站修改。仓库是 [planetarium1001/astro-versicarium](https://github.com/planetarium1001/astro-versicarium)，示例站是 [planetarium1001.github.io/astro-versicarium](https://planetarium1001.github.io/astro-versicarium/)。

`theme.json` 记录主题来源仓库、分支与基准提交，`npm run theme:update` 按文件做三方合并，站点自有路径不会被覆盖。

## 友链

:::friend{name="Astro" url="https://astro.build"}
主题用的静态站点框架，集成与生态都从这里进。
:::

:::friend{name="astro-whono" url="https://github.com/cxro/astro-whono"}
上游主题仓库，页面布局、后台框架与字体子集流程的起点。
:::
