---
title: 部署与主题更新
description: 构建与站点地址、静态托管，以及用 theme:update 做三方合并的更新流程。
date: 2026-11-14
publishedAt: 2026-11-14 16:10
tags: [部署, 更新]
draft: false
---

站点是纯静态的，构建一次，把 `dist/` 交给托管就行。要留意的两件事：地址变量，以及主题怎么更新进来。

## 构建

```bash
SITE_URL=https://example.com npm run build
```

`SITE_URL` 决定订阅源、canonical、分享图与站点地图里的地址；不设时退回 `https://example.invalid`，站点地图不生成，产物检查也会失败。部署在子目录时再加 `ASTRO_VERSICARIUM_BASE_PATH=/<子目录>/`，根目录写 `/` 或省略。Git Bash 会把 `/blog/` 当成磁盘路径改写，命令前加 `MSYS_NO_PATHCONV=1`。

产物在 `dist/`，纯静态文件，不需要 Node.js 服务与数据库。构建前 `prebuild` 会自动跑 `scripts/favicon.mjs`，图标与头像随产物一起更新。本地确认效果先构建，再 `npm run preview`。

## 静态托管

GitHub Pages 用仓库自带的工作流：仓库 Settings → Pages 把 Source 设成 GitHub Actions，再改 `.github/workflows/pages.yml` 的三处——发布分支、`SITE_URL`、`ASTRO_VERSICARIUM_BASE_PATH`。项目页地址是 `https://<用户名>.github.io/<仓库名>/`，子目录写 `/仓库名/`；用户主页仓库与自定义域名部署在根路径，子目录写 `/`。

其他静态托管按同样两个变量配置，Netlify 直接读仓库里的 `netlify.toml`。自有域名与 HTTPS 在托管商那一侧配置，证书签好之后把 `SITE_URL` 改成 `https://` 开头再构建一次。

## 主题更新

更新是单向的：主题仓库 → 站点。命令读 `theme.json` 记录的仓库、分支与基准提交，按文件做三方合并，成功后把基准提交写回 `theme.json`。

```bash
npm run theme:update -- --check   # 只列清单，不写文件
npm run theme:update              # 拉取并合并
```

站点自有路径不覆盖：`content/`、`src/data/settings/`、`public/images/`、`public/author/`、`public/fonts/`、`tools/`、`tests/fixtures/`、`README.md`、`theme.json` 与 `.github/workflows/pages.yml`。主题新增的默认设置不会盖掉已有的设置文件。

冲突时冲突标记写进文件，命令以失败结束，`theme.json` 保持原样；解决后重跑即可。主题删掉的文件不会自动删，只列在报告里。演示站要连字体产物一起同步时加 `--include-fonts`。

合并后跑一次 `npm run verify`，页面快照有变化就与改动一起提交。上线前把 `draft` 关掉，`npm run check` 与 `npm run verify` 都过一遍再发布。

## 发布前

`npm run check` 跑类型检查与各项源码守卫；`npm run verify` 再加构建、字体覆盖、测试与产物守卫。内容改动多时先跑 `npm run font:build` 把分片按当前内容重算，不然字体字符集那一关过不去。构建完本地 `npm run preview` 点一遍，比看日志快。

## 回滚

内容与主题代码分开提交，出问题可以只回滚其中一边。主题合并失败时 `theme.json` 不动，修正冲突后重跑命令；已经合并的文件走 git 回退。提交前看一眼 `git status`，别把本地缓存带进去。
