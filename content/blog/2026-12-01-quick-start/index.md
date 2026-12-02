---
title: 快速开始
description: 从克隆仓库到本地跑起来：环境、安装、后台入口、第一条内容的写法与构建。
date: 2026-12-01
publishedAt: 2026-12-01 09:30
tags: [上手, 本地运行]
draft: false
series: theme-basics
seriesName: 用这个主题做站
seriesOrder: 2
---

上一篇讲这套结构长什么样，这一篇从零跑起来。

主题与默认设置放在 `planetarium1001/astro-versicarium` 的 `main` 分支，文档也在一起；这套内容与示例设置放在 `demo` 分支，跑起来两边的用法一样。

## 环境

Node.js 22.23.4 或更高版本，`package.json` 的 `engines` 写得明白。仓库根有 `.nvmrc`，建议版本 24.22.1，用 nvm 时执行 `nvm use` 即可。npm 跟着 Node.js 一起安装，不用另外准备。

首次安装依赖要联网；装好之后，日常开发与构建都可以离线。

## 安装与启动

克隆仓库并进入目录：

```bash
git clone https://github.com/planetarium1001/astro-versicarium.git
cd astro-versicarium
npm ci
npm run dev
```

`npm ci` 严格按 `package-lock.json` 的版本安装；只是试一下的话，`npm install` 也可以。想看这套示例内容，在 `npm ci` 之前执行 `git switch demo`。启动后打开 `http://localhost:4321`，后台在 `http://localhost:4321/admin/`。端口被占用时换一个：`npm run dev -- --port 4322`。

首次启动会顺带生成站点图标，多等几秒。开发服务器自带热更新，改内容或设置后页面会自己刷新；后台保存的文件直接落在仓库里，随时可以用 git 看改动。

## 第一条内容

后台写作页最省事：新建条目，填标题、日期，写正文，存草稿。草稿只在开发环境可见，构建后的站点、列表与订阅源都会跳过；确认没问题再点发布，发布只改文件里的 `draft` 字段。

也可以手写。在 `content/blog/` 下建一个目录，目录名按 `2026-12-01-标题` 的样式，里面放 `index.md`：

```markdown
---
title: 第一条内容
date: 2026-12-01
description: 一句话说明这条内容。
tags: [记录]
draft: false
---

正文从这里开始。
```

日期支持只写日期，也支持日期加时间与带偏移的写法，口径见[时区](/blog/2026-12-01-timezone/)。字段全表在[五个集合](/blog/2026-11-24-content-model/)。

## 改站点信息

站点标题、描述、语言与时区在后台主题页的「站点设置」里改，保存后写到 `src/data/settings/site.json`。也可以直接改这个文件，刷新页面生效。换字体要重启开发服务，原因写在[主题设置](/blog/2026-11-10-settings/)。

## 构建

构建前给站点地址：

```bash
SITE_URL=https://example.com npm run build
```

产物在 `dist/`，是纯静态文件。部署在子目录时再加 `ASTRO_VERSICARIUM_BASE_PATH`，见[部署与更新](/blog/2026-10-28-deploy-update/)。本地看构建结果用 `npm run preview`。

后台长什么样、五页各自做什么，在[本地后台](/blog/2026-11-18-admin/)里讲。
