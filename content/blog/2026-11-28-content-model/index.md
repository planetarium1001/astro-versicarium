---
title: 内容模型
description: 五个内容区、条目目录规范、常用字段与草稿、图片的位置。
date: 2026-11-28
publishedAt: 2026-11-28 14:20
tags: [内容, 结构]
draft: false
---

五个内容区都在 `content/` 下。一个条目一个目录，主文件是 `index.md`；目录名建议写成 `YYYY-MM-DD-slug`，日期在前，排序不用另做。

| 区 | 放什么 | 位置 |
| --- | --- | --- |
| 文章 | 长文与需要长期维护的记录 | `content/blog/` |
| 项目 | 项目介绍与版本 | `content/projects/` |
| 动态 | 短句、图片与作者 | `content/bits/` |
| 开发日志 | 挂在项目下的开发进展 | `content/devlog/` |
| 关于页 | 固定单页介绍 | `content/about/` |

## 条目目录

目录里只有一个 Markdown 文件时，主文件可以不叫 `index.md`；有多个 Markdown 文件时，给主文件标 `entry: true`。开发日志再套一层项目目录，写成 `content/devlog/<项目>/<条目>/`。动态的目录习惯用 `bits-2026-12-01-0930`，`npm run new:bit` 按当前时间生成。

`_` 开头的文件不是条目，排序表 `_order.json` 就是靠这条规则跳过的。

## 开头的字段

| 字段 | 用途 |
| --- | --- |
| `title` | 标题，动态可以省略 |
| `date` | 日期，可带时间与时区 |
| `description` | 一句话摘要，列表与搜索会用到 |
| `tags` | 标签列表，例如 `[记录, 整理]` |
| `draft` | 草稿，`true` 时只在本机可见 |
| `publishedAt` | 详细时间，给到分钟 |
| `timezone` | 条目时区，IANA 名称，0.2.6 新增 |

必填项各区不同：文章与项目要 `title` 与 `date`，动态只要 `date`，开发日志还要 `project`，关于页不写字段。日期格式写错时构建直接报错。`timezone` 不写就跟随站点时区，解释与展示口径见[时区设计](/blog/2026-12-01-timezone-design/)。

## 草稿

`draft: true` 的条目只在开发环境出现，构建后的站点、列表与订阅源都会跳过；草稿里链接的附件也不会被复制进产物。确认公开后改回 `draft: false` 再构建。

## 图片与附件

正文图片放在条目目录，正文用相对路径引用，例如 `![图注](images/cover.webp)`；附件放 `files/`，用普通链接。多个条目共用的图片放该区的 `_shared/images/`，用 `../_shared/images/logo.webp` 引用。

没被正文引用的附件不会复制进构建结果；路径写错时 `npm run check:image-references` 会报错。排序默认按日期倒序，要手工调整就改集合根目录下的 `_order.json`，后台的「调整顺序」写的也是它。

## 条目名与地址

目录名同时是默认的公开地址：文章目录 `2026-12-01-content-model` 对应 `/blog/2026-11-28-content-model/`。改目录名等于改链接，所以名字尽量一次定好。需要固定地址时写 frontmatter 的 `slug`，同一篇内容的各版本共用同一个值。

## 关于页

关于页是固定单页，位置是 `content/about/index.md`，文件开头不写字段，只写正文。友链用 `:::friend`，常见问题用 `:::faq`，站点信息用 `::site-info`，写法见 `docs/content.md`。
