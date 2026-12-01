---
title: Versicarium
subtitle: 内容与版本管理的博客主题
description: 用目录式内容结构管理文章、项目、动态与开发日志，0.2.6 的时区与 Markdown 居中都在这一版。
type: 主题
date: 2026-12-01
slug: versicarium
versionLabel: "0.2.6"
image: images/preview.png
draft: false
---

Versicarium 是一个基于 Astro 的写作主题，文章、项目、动态、开发日志与关于页收在同一套目录结构里。内容放在 `content/`，一个条目一个目录，正文、图片与附件跟着条目走；主题代码在 `src/`，升级主题不覆盖站点内容。

## 内容怎么放

| 集合 | 内容 | 位置 |
| --- | --- | --- |
| 文章 | 长文、版本组与内容系列 | `content/blog/` |
| 项目 | 项目介绍与版本文档 | `content/projects/` |
| 动态 | 短记录、图片与作者 | `content/bits/` |
| 开发日志 | 按项目归档的开发进展 | `content/devlog/` |
| 关于 | 固定单页 | `content/about/` |

主文件通常叫 `index.md`，图片与附件放在条目目录里，正文用相对路径引用。`draft: true` 的条目只在本机可见，构建与订阅源都会跳过。关于页是固定单页，文件开头不写字段，只写正文。

## 能做什么

- 文章按日期排，项目用卡片排，动态按年份筛，开发日志挂在项目下；归档把这些内容按年月串起来。
- 站点时区与条目时区分开管。站点时区在后台主题页选，`SITE_TIMEZONE` 环境变量可以覆盖；单条内容需要另一个时区时，在 frontmatter 写 `timezone`，没写就跟随站点。
- 正文支持提示块、图注、画廊、公式、折叠与摘要分隔。0.2.6 起 `:::center` 是正式居中写法，GitHub 风格的 `align="center"` 也能用。
- 本地后台五个页面：概览、主题、写作、资源、快照。开发环境可写，生产构建只输出静态页面。
- 字体随站点发布，按角色与字频分片，页面不请求外部字体服务。

## 0.2.6

当前版本是 `0.2.6`。这一版把时区从常量变成可配置的设计，补了 Markdown 居中兼容与摘要清洗，内容与文档按新事实重写了一遍。

版本组与内容系列字段还在，示例内容不再演示它们，字段说明留在 `docs/content.md`。

## 适合谁

适合需要长期维护文章与项目文档的站点：内容留在仓库里，写作在本地后台完成，发布交给静态托管。只想发纯文字博客时，这套结构偏重；需要账号体系与多人协作的站点也不合适。

## 跑起来

克隆之后 `npm install`，再 `npm run dev`，后台在 `/admin/`。构建需要 `SITE_URL`，部署在子目录时再加 `ASTRO_VERSICARIUM_BASE_PATH`；本地完整校验用 `SITE_URL=<SITE-URL> npm run verify`。主题更新用 `npm run theme:update`，按文件三方合并，站点自有路径不会被覆盖。

[仓库](https://github.com/planetarium1001/astro-versicarium) · [演示站点](https://planetarium1001.github.io/astro-versicarium/)
