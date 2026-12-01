---
title: 快速开始
description: 从安装依赖到本地后台，再到第一条内容与首次构建。
date: 2026-12-01
publishedAt: 2026-12-01 10:30
tags: [开始, 安装]
draft: false
---

前置只有两样：Node.js 22.23.4 或更高版本（`package.json` 的 `engines.node`），以及随 Node.js 安装的 npm。依赖由 `package-lock.json` 锁定，首次安装需要联网。

## 装依赖与启动

```bash
npm install
npm run dev
```

终端会打印访问地址，默认 `http://localhost:4321`。首次启动先跑一遍 `scripts/favicon.mjs` 生成站点图标，多等几秒。端口被占了就换一个：`npm run dev -- --port 4322`。

## 目录怎么分

内容在 `content/`，一个条目一个目录；设置文件在 `src/data/settings/`；`public/` 放随站点发布的图片、头像与字体；`scripts/` 是检查、字体与主题同步用的脚本。写内容与改外观各占一边，主题代码一般不用碰。

## 后台入口

开发环境的后台在 `http://localhost:4321/admin/`。概览、主题、写作、资源、快照五页分工，写作页用来建条目和改正文；侧栏底部也有后台入口，点一下就到。线上构建只输出静态页面，后台打开只有一行只读提示。

## 改站点信息

站点标题、描述与时区都在主题页的「站点设置」里，保存后写进 `src/data/settings/site.json`。时区一项可以按名字搜 IANA 时区，下方显示当前偏移与站点本地时间；存在 `SITE_TIMEZONE` 环境变量时这一项标为只读并说明来源，改完环境变量要重启开发服务。

侧栏的站点名在「侧栏设置」里，写进 `shell.json` 的 `brandTitle`，与站点标题分开。

## 第一条内容

在写作页选文章区点新建，目录、主文件与常用字段会自动生成，默认是草稿。也可以手动建一个：

```markdown
---
title: 第一篇文章
date: 2026-12-01
description: 一句话说明这篇写什么。
tags: [记录]
draft: true
---
```

`title` 与 `date` 是文章必填项，`draft: true` 的条目只在本机可见。图片放进条目目录的 `images/`，正文用 `images/cover.webp` 这样的相对路径引用。确认可以公开后，把 `draft` 改回 `false`。

## 构建

```bash
SITE_URL=https://example.com npm run build
```

`SITE_URL` 决定订阅源、canonical 与站点地图里的地址，不设会退回占位地址并让产物检查失败。构建结果在 `dist/`，交给任意静态托管即可。构建失败时先看终端最后一段报错，字段与图片路径的问题通常写在那里。条目目录、字段与草稿规则见[内容模型](/blog/2026-11-28-content-model/)。

## 常见卡点

Node.js 版本低于 22.23.4 时，`npm install` 只打印 `EBADENGINE` 警告，真正被拦下的是 `npm run dev` 与 `npm run build`。设置文件写坏时后台会进入只读状态，修好文件再点「重新检测」。端口被占就换端口；后台写出的文件不会自动提交，改完看一眼 `git status` 再决定要不要一起提交。
