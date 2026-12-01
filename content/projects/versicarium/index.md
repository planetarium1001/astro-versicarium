---
title: Versicarium
subtitle: 0.2.6 演示项目
description: 面向开发者的内容与版本管理主题，五个集合、可配时区、Markdown 居中与一套本地后台。
type: 主题
date: 2026-12-01
slug: versicarium
versionLabel: "0.2.6"
image: images/preview.webp
draft: false
---

Versicarium 是一个用 Astro 搭的静态主题，把文章、项目、动态、开发日志与关于放进同一套目录式内容里。这个 demo 站跑的就是它：内容、设置与图片都在仓库里，构建出来是纯静态文件。

## 五个集合

内容在仓库根的 `content/`，一个条目一个目录，主文件是 `index.md`。图片与附件放在条目目录里，正文用相对路径引用，删条目时一起清理。

| 集合 | 放什么 |
| --- | --- |
| 文章 | 长文、版本组与内容系列 |
| 项目 | 项目介绍与版本卡片 |
| 动态 | 短记录、标签与可选图片 |
| 开发日志 | 按项目归档的改动记录 |
| 关于 | 固定单页 |

## 0.2.6 的能力

- 时区：站点时区在后台主题 → 站点设置里选，`SITE_TIMEZONE` 环境变量优先；单条内容可以在 frontmatter 写 `timezone` 覆盖。
- Markdown：`:::center` 居中块，GitHub 风格的 `align` 也放行；摘要里的 `&emsp;`、`&nbsp;` 一类实体会被清掉。
- 后台：概览、主题、写作、资源、快照五页，只在 `npm run dev` 时可写。
- 设置：八组，分布在 `src/data/settings/` 下的 site、shell、home、page、ui 五个 JSON 文件。
- 字体：中文字体按角色与字频切片，常用字随页面加载，生僻字按需下载。
- 归档与筛选：文章、项目与日志按年月排在一起；文章列表页可以按标签与系列筛。

## 适合谁

想长期维护文章、项目文档与开发日志，又不想为此部署数据库或服务端的人，用起来顺手。内容留在仓库里，备份与迁移交给 git，后台只在本地开。

只发纯文字博客，这套结构偏重；要多人协作、账号与权限控制，也不合适。

## 当前版本

0.2.6 同时收了三件事：时区做成两层可配，Markdown 补上居中写法与摘要清洗，两站内容与文档换了一套新的。上一版 0.2.5 修的是后台与字体管线的回归，没有动公开端的结构。

[仓库](https://github.com/planetarium1001/astro-versicarium) · [在线演示](https://planetarium1001.github.io/astro-versicarium/) · [文档](https://github.com/planetarium1001/astro-versicarium/tree/main/docs)
