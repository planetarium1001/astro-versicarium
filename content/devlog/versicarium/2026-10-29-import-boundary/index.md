---
title: 把公开页面与后台的 import 边界削到 300 行以内
date: 2026-10-29
project: Versicarium
projectSlug: versicarium
kind: architecture
description: 用 TypeScript AST 扫了一遍构建依赖图，把公开页面无意间拖进来的两千六百行后台代码剥离到只剩三枚轻量图标与路由常量。
draft: false
---

十月底做构建体检时发现了一桩刺眼的事：明明后台只在 `npm run dev` 下才启用，首页、文章页和归档页在构建期顺着 `import` 链一路摸过去，竟然把 `src/lib/admin-console/` 里两千六百多行校验代码和配置工具一并扯进了公开页面的模块依赖链里。虽然最终静态 HTML 没有泄漏后台数据，但任何一处后台重文件只要顶层多挂一点 Node 依赖，前台页面就会跟着躺枪。

排查下来，罪魁祸首是几处图省事的 barrel 导出——公开侧栏只是想读一份导航路由表和几个图标名字，却顺带把整座主题控制台的表单校验器都引了进来。

这一刀切得很干脆：新建 `src/lib/public-chrome/` 专门安放公开壳层需要的纯常量、导航装饰默认值与浏览器偏好存储键，立下「零 `node:*`、零 `theme-settings`、零后台校验代码」的死规矩；设置读取也拆成 `src/lib/settings/` 下的 `schema`、`read`、`public` 与 `editor` 四层，前台组件只认 `public` 派生出口。剥离完再测，公开界面依赖范围（Layer 1）里残留的后台相关代码从 `2,609` 行骤降到 `291` 行，只留下 `AdminIcon.astro`、`routes.ts` 与 `admin-icon-names.ts` 三处真正无害的图标与路由定义。

光靠自觉坚持不了三个版本，顺手写了 `scripts/check-import-boundary.mjs` 放进 `npm run check`：直接用 TypeScript AST 解析 `.astro` 的 frontmatter 与 `<script>`，一旦 Layer 1 越过 `300` 行红线，或是整条公开页依赖链超过 `2,600` 行，自动检查就会立刻报错拦截；每次运行前还会先放进一处故意写错的样例做自检，验证检查脚本确实生效。

[架构文档](https://github.com/planetarium1001/astro-versicarium/blob/main/docs/developers/architecture.md) · [仓库](https://github.com/planetarium1001/astro-versicarium)
