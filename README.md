# Versicarium · 垄录 · 示例站

[Versicarium](https://github.com/planetarium1001/astro-versicarium) 主题的示例站，用一整套内容展示五个集合、两级时区、后台与部署方式。

- 在线站点：<https://planetarium1001.github.io/astro-versicarium/>
- 主题仓库：<https://github.com/planetarium1001/astro-versicarium>
- 主题版本：`0.2.6`
- 许可：MIT

## 分支定位

- `main` 是模板与更新来源，放主题代码、默认设置与全部文档。
- `demo` 是示例站，放这套示例内容与示例设置，部署到 GitHub Pages。
- 同步方向只有 `main` → `demo`，用 `npm run theme:update -- --include-fonts` 按文件合并。
- 站点自有路径不被覆盖：`content/`、`src/data/settings/`、`public/images/`、`public/author/`、`public/fonts/`、`tools/`、`tests/fixtures/`、`README.md`、`theme.json`、`.github/workflows/pages.yml`。

## 内容结构

| 集合 | 篇目 | 演示内容 |
| --- | --- | --- |
| 文章 | 9 篇 | 主题介绍、快速开始、内容模型、写作与 Markdown、时区、后台、设置、部署与更新、字体；其中「主题介绍 → 快速开始 → 主题设置」是一条从认识到上手的阅读系列 |
| 项目 | 1 个 | Versicarium 项目卡与版本标签 |
| 动态 | 5 条 | 发布记录、时区设计、居中写法、字体分片、文档重写 |
| 开发日志 | 4 篇 | 0.2.6 发布、时区作为设计、Markdown 居中与摘要清洗、文档重写 |
| 关于 | 1 页 | 站点定位、命名由来、来源与许可、友链 |

正文覆盖 0.2.6 的行为：`:::center` 居中块与 `align` 兼容写法、摘要实体清洗、站点时区与条目时区（有一篇文章写了 `timezone: "Asia/Tokyo"`）、字体分层、GitHub Pages 部署与 `theme:update`。

## 本地运行

需要 Node.js 22.23.4 或更高版本；`.nvmrc` 里的 `24.22.1` 是建议版本。

```bash
npm ci
npm run dev
```

- 启动后访问 `http://localhost:4321`，后台在 `http://localhost:4321/admin/`。
- 端口被占用时换端口：`npm run dev -- --port 4322`。
- 构建示例站的产物：`SITE_URL=https://planetarium1001.github.io ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/ npm run build`。

## 部署

`demo` 分支推送后由 `.github/workflows/pages.yml` 构建 `dist/` 并发布到 <https://planetarium1001.github.io/astro-versicarium/>，站点位于 `/astro-versicarium/` 子路径下。

工作流里写死了两处配置：

- `env.SITE_URL`：`https://planetarium1001.github.io`
- `env.ASTRO_VERSICARIUM_BASE_PATH`：`/astro-versicarium/`

构建后工作流会跑 `node ./scripts/check-deployment-base.mjs`，检查产物里的重复前缀、不可解析的站内地址与缺部署 base 的站内 URL，通过后再把 `dist/` 上传成 Pages 产物。

也可以在 Actions 页面手动运行 `pages` 工作流。

## 文档

主题的使用、开发与 Agent 文档都在 `docs/`：

- [使用文档](docs/README.md)
- [开发文档](docs/developers/README.md)
- [Agent 文档](docs/agents/README.md)

## 许可

MIT，见 [LICENSE](LICENSE)。主题派生自 [cxro/astro-whono](https://github.com/cxro/astro-whono)，保留原版权声明。
