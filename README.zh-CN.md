# Versicarium · 垄录 · 在线演示站

[English](./README.md) | [简体中文](./README.zh-CN.md)

本 `demo` 分支是在线全功能演示站，`main` 分支为轻量建站模板。本站集中演示多版本归档、有序系列、两级时区、扩展排版与子路径部署。

- 在线演示：<https://planetarium1001.github.io/astro-versicarium/>
- 主题仓库：<https://github.com/planetarium1001/astro-versicarium>
- 主题版本：`0.2.6`（要求 Node.js 22.23.4 或更高版本） · 许可：[MIT](LICENSE)

示例内容声明：站内部分文章与动态中的异地旅途、日常写作情境，是为演示两级时区与排版效果设定的虚构场景。

项目页展示的 `Versicarium`、`astro-whono` 与 `Astro` 三张卡片均为配齐官方图标与预览图的真实开源项目；所有配置与渲染行为均对应 `0.2.6` 真实能力。

## 演示特性导览

| 演示特性 | 入口路由 | 核心看点 |
| --- | --- | --- |
| 多版本文章 | `/blog/why-versicarium/` | 顶部版本历史抽屉在同一稳定路由下切换 `0.1.0`、`0.2.0`、`0.2.6` 三代快照 |
| 有序内容系列 | `/blog/2026-11-02-directory-as-archive/` | `craft-of-versicarium` 三篇系列串联目录模型、字库切片与本地后台 |
| 跨零点条目时区 | `/blog/2026-11-22-tokyo-night-timezone/` | 单篇指定 `Asia/Tokyo` 跨零点时间戳，保留当地日期并与 `/archive/` 月份分组对照 |
| 扩展排版与摘要清洗 | `/blog/2026-12-02-markdown-symphony/` | 四档提示块、`:::center`、KaTeX 公式、双列画廊与两遍 HTML 实体摘要清洗 |
| 项目弹窗与上游致敬 | `/projects/` | `Versicarium` 多版本聚合弹窗，以及 `astro-whono`、`Astro` 官方图标预览图致敬卡片 |
| 关于页专属指令 | `/about/` | 零 frontmatter 单页集中渲染 `:::faq`、`:::friend`、`::site-info` 与 `::contact-links` 四类指令 |
| 本地草稿工作流 | `content/blog/2026-12-09-unpublished-notes/` | `draft: true` 草稿仅在本地 `npm run dev` 与 `/admin/` 可见，生产构建自动排除 |

## 本地运行与子路径构建

本地运行需 Node.js 22.23.4+，`.nvmrc` 固定 `24.22.1`。执行 `npm ci && npm run dev` 可预览站点与 `/admin/` 后台。

```bash
npm ci && npm run dev
SITE_URL=https://planetarium1001.github.io ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/ npm run build
ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/ node ./scripts/check-deployment-base.mjs
```

- `check-deployment-base.mjs` 扫描 `dist/`，拦截重复前缀、无法解析的本地路径与站内链接缺部署 base。
- 主题更新遵循 `main -> demo` 单向同步，可用 `npm run theme:update -- --check` 预检并以 `-- --include-fonts` 合并。
- `README.md`、`README.zh-CN.md`、`content/` 与 `src/data/settings/` 等站点自有路径受保护不覆盖。

## 文档阅读指引

按当前场景直接查阅 `docs/` 下的中文专题文档：

| 阅读场景 | 推荐入口 |
| --- | --- |
| 建站上手、内容写作与主题设置 | [docs/README.md](docs/README.md) · [install.md](docs/install.md) · [content.md](docs/content.md) · [settings.md](docs/settings.md) · [admin.md](docs/admin.md) |
| 静态部署、子路径与主题同步 | [docs/deploy.md](docs/deploy.md) · [docs/update.md](docs/update.md) · [docs/faq.md](docs/faq.md) |
| 架构实现、校验脚本与版本发布 | [docs/developers/](docs/developers/) |
| 单一事实台账与 Agent 改动指南 | [docs/agents/](docs/agents/) · [facts.md](docs/agents/facts.md) |

## 许可

采用 [MIT](LICENSE) 许可发布，致谢上游项目 [cxro/astro-whono](https://github.com/cxro/astro-whono)。
