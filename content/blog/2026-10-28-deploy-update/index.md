---
title: 部署与更新
description: 静态构建、SITE_URL 与子路径、GitHub Pages 工作流，以及用 theme:update 合并主题新版本。
date: 2026-10-28
publishedAt: 2026-10-28 12:30
tags: [部署, 主题更新]
draft: false
---

构建产物是一组静态文件，放进任何静态托管都能跑，不需要 Node.js 服务与数据库。

## 构建

构建前给站点地址，分享图、订阅源与站点地图都用它：

```bash
SITE_URL=https://example.com npm run build
```

部署在子目录时再加前缀，前后都要有斜杠：

```bash
SITE_URL=https://example.com ASTRO_VERSICARIUM_BASE_PATH=/blog/ npm run build
```

产物在 `dist/`。只设地址不设前缀，站内链接会指向域名根；前缀写错，`node ./scripts/check-deployment-base.mjs` 会拦住。

## 发布工作流

仓库里带着 `.github/workflows/pages.yml`，推上去就构建并发布到 GitHub Pages。文件开头三个值：

- `on.push.branches`：发布分支，这个站是 `demo`；
- `env.SITE_URL`：站点地址，只写协议与域名，这个站是 `https://planetarium1001.github.io`；
- `env.ASTRO_VERSICARIUM_BASE_PATH`：子目录前缀，这个站是 `/astro-versicarium/`。

仓库 Settings → Pages 的 Source 要选 GitHub Actions。工作流自动跑，也可以在 Actions 页面手动运行 `pages`。构建步骤里除了 `npm run build`，还会跑一次部署前缀校验，确认站内地址都能在 `dist/` 里找到对应文件。

## 更新主题

主题仓库与站点是分开的：`theme.json` 记录主题仓库、分支与基准提交，更新时按文件做三方合并。方向是单向的：主题仓库 → 站点。

先看会改什么，不写文件：

```bash
npm run theme:update -- --check
```

再执行合并：

```bash
npm run theme:update
```

字体资产也想跟着主题走，加 `--include-fonts`。命令要求工作区干净，也需要 git 与网络；合并成功后 `theme.json` 的基准提交推进到新版本，中途失败则不更新，修好可以重跑。

站点自有路径不会被覆盖，报告里单独列为已跳过：`content/`、`src/data/settings/`、`public/images/`、`public/author/`、`public/fonts/`、`tools/`、`tests/fixtures/`、`README.md`、`theme.json` 与 Pages 工作流文件。生成的字体样式表与字体分片是一个整体，普通站点整组保留；带 `--include-fonts` 时整组换成主题版本。

冲突标记写进文件，命令以失败结束，`theme.json` 保持原样。手工解决后重跑；二进制文件冲突保留站点版本。合并完成跑一次 `npm run verify`，再打开首页与文章页看样式、图片与字体。

内容与图片是站点自己的资产，更新主题不会碰它们。改内容后要重建字体分片的情况，见[字体分层](/blog/2026-10-15-fonts/)。上线前把构建产物在本地预览一遍，点开首页、一篇文章与归档页，链接和图片的问题当场就能看见。
