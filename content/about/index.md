---
---

这是 Versicarium · 垄录 的示例站。主题代码在 [planetarium1001/astro-versicarium](https://github.com/planetarium1001/astro-versicarium)，`demo` 分支装着一套完整内容，用来演示五个集合、时区写法、后台与部署；模板形态的内容在 `main` 分支。

站点跑在 0.2.6 上，构建产物是纯静态文件，没有服务端。

## 内容结构

内容放在仓库根的 `content/` 目录。每个条目一个目录，主文件是 `index.md`；图片与附件放在旁边，正文里用相对路径引用，删条目时一起清掉。

| 集合 | 入口 | 放什么 |
| --- | --- | --- |
| 文章 | `/blog/` | 长文，可按版本组保留多版，也可组成系列 |
| 项目 | `/projects/` | 项目介绍与版本卡片 |
| 动态 | `/bits/` | 短记录，带日期、标签与可选图片 |
| 开发日志 | `/devlog/` | 按项目归档的改动记录 |
| 关于 | `/about/` | 这一页 |

草稿写 `draft: true`，只在本机出现，构建后的站点、列表与订阅源都会跳过。归档在 `/archive/`，把文章、项目与日志按年月串起来，可以按集合筛。

## 部署方式

推送 `demo` 分支后，`.github/workflows/pages.yml` 构建 `dist/` 并发布到 GitHub Pages。工作流里两个环境变量决定地址：`SITE_URL=https://planetarium1001.github.io` 与 `ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/`，站内链接因此都带 `/astro-versicarium/` 前缀。

本地跑 `npm run dev`，后台在 `http://localhost:4321/admin/`，只在开发环境可写；线上是只读的静态页面。构建用 `npm run build`，预览用 `npm run preview`，发布前带上 `SITE_URL` 跑 `npm run verify`。

主题更新是单向的，main → demo。`npm run theme:update -- --include-fonts` 按文件三方合并，`content/`、`src/data/settings/`、`public/images/` 等站点自有路径不动，字体按主题版本整套更新；`theme.json` 记着来源仓库、分支与基准提交。

## 命名由来

Versicarium 由拉丁语 `versiculus` 与 `-arium` 拼成。

`versiculus` 是 `versus` 的指小形式。`versus` 出自动词 `vertere`，本义是转：古人用牛耕式书写，一行写到头要转回行首，犁沟、诗行、排版里的行，用的是同一个词。`versiculus` 是这一转里切出来的最小单元，一小行。

`-arium` 是收存物件的后缀，水族箱、标本馆、天文馆都用它。两段合起来，是把这些短行与版本收进一处的地方。

中文名垄录顺着这层意思：垄是垄亩，也是笔耕留下的行；录是记录与归档。一行一垄，一版一录。

## 来源与许可

这个主题从 [cxro/astro-whono](https://github.com/cxro/astro-whono) 派生，许可是 MIT。`LICENSE` 里两行版权：原作者的 `2026 cxro`，与本站修改的 `2026 Planetarium (modifications)`。

这个仓库已经脱离上游的 fork network。提 Issue、发 PR、推送，都只对着 [planetarium1001/astro-versicarium](https://github.com/planetarium1001/astro-versicarium) 这一个仓库；主题更新认 `theme.json` 里记的来源，不看上游。

## 友链

:::friend{name="Astro" url="https://astro.build"}
本站使用的静态站点框架，文档与集成入口都在这里。
:::

:::friend{name="Astro 文档" url="https://docs.astro.build"}
框架官方文档，查配置、路由与集成先看这里。
:::

:::friend{name="Whono" url="https://github.com/cxro/astro-whono"}
主题的设计起点，双栏布局与本地后台从它的思路来。
:::

:::friend{name="GitHub Pages" url="https://pages.github.com"}
这个站点用的托管方式，推送后由工作流构建发布。
:::

## 站点信息

::site-info{name="Versicarium · 垄录" url="https://planetarium1001.github.io/astro-versicarium/" description="用 Astro 搭的主题示例站：文章、项目、动态、开发日志与关于共用一套目录式内容。"}

## 联系

::contact-links
