# Versicarium · 垄录

[English](./README.md) | [简体中文](./README.zh-CN.md)

Versicarium 是面向技术写作与长期归档的纯静态 Astro 主题，无需数据库或常驻后端。它将目录式归档、多版本演进、两级 IANA 时区、自托管字体切片与开发期后台收束在同一仓库。

- 在线演示：<https://planetarium1001.github.io/astro-versicarium/>
- 主题仓库：<https://github.com/planetarium1001/astro-versicarium>
- 当前版本：`0.2.6`（要求 `Node.js 22.23.4` 或更高版本）
- 开源许可：[MIT](LICENSE)

`main` 含最小通用起步示例，`demo` 在线演示站用含虚构写作情境的语料展示多版本归档、跨时区与扩展排版。项目页三张卡片均为真实开源项目。

## 界面预览

| 首页 · 亮色 | 文章页 · 暗色 |
| --- | --- |
| ![首页，亮色](docs/images/home-light.webp) | ![文章页，暗色](docs/images/article-dark.webp) |
| **项目弹窗 · 暗色** | **后台主题页 · 亮色** |
| ![项目弹窗，暗色](docs/images/projects-dialog-dark.webp) | ![后台主题页，亮色](docs/images/admin-light.webp) |

## 快速开始

本地运行要求 `Node.js 22.23.4` 或更高版本；仓库 .nvmrc 记录了建议版本 24.22.1，可执行 `nvm use` 切换。

```bash
npm install && npm run dev
```

- 默认访问 `http://localhost:4321` 预览站点（端口冲突可加 `-- --port 4322`）。
- 开发期访问 `http://localhost:4321/admin/` 读写源文件，生产构建自动转为只读提示页。

<details>
<summary>方式一：使用 GitHub 模板初始化（推荐）</summary>
点击仓库页 <b>Use this template</b> 创建新仓库，克隆到本地后执行 <code>npm install && npm run dev</code>。
</details>
<details>
<summary>方式二：浅克隆主干初始化</summary>
<pre><code>git clone --depth 1 --branch main --single-branch https://github.com/planetarium1001/astro-versicarium.git my-site && cd my-site</code></pre>
推送个人远端前移除 <code>.git</code> 与 <code>.github/workflows/release*.yml</code> 并重新执行 <code>git init</code>。
</details>

## 核心设计

- **目录式归档**：五大集合均采用单条目单目录结构，正文 `index.md` 与随文配图同处一处。
- **多版本与系列**：通过 `versionGroup` 保留改版历史，配合 `series` 组织连载并由 `_order.json` 管理置顶排序。
- **开发期后台**：`npm run dev` 期间在 `/admin/` 直接读写本地源文件，`dist/` 生产产物不含动态写入接口。
- **自托管字体切片**：按排版角色与字频切分 WOFF2 字库，首屏仅加载核心高频字集，无需外部 CDN。
- **两级 IANA 时区**：统一解析全局站点时区、`SITE_TIMEZONE` 环境变量覆盖与单篇条目 `timezone` 覆盖。
- **静态交付门禁**：内置 16 项源码检查与产物校验，守护断链、子路径前缀、CSP 哈希与触控尺寸。

适用边界：适合单人或小团队通过 Git 维护技术博客与项目档案，不含多人实时协同、账号体系或动态评论后端。

## 目录结构

| 路径 | 职责说明 |
| --- | --- |
| `content/` | 五大内容集合（`blog/`、`projects/`、`bits/`、`devlog/`、`about/`）与随文媒体；日常写作只改此处 |
| `src/data/settings/` | 五个主题设置 JSON（`site`、`shell`、`home`、`page`、`ui`）；调整外观与导航只改此处 |
| `public/` | 静态资源：站点图标、头像、WOFF2 字体分片、共享图片与 `_headers` 模板 |
| `src/` | 主题实现源码：`pages/`、`layouts/`、`components/`、`lib/` 与 `styles/` |
| `scripts/` & `tools/` | 自动化校验守卫、字体切片、`theme:update` 脚本、字集基线与字体清单 |
| `tests/` & `docs/` | Vitest 单元测试、Svelte 组件测试、HTML 快照，以及使用、开发与 Agent 文档 |

## 本地后台

| 路由 | 核心职责 |
| --- | --- |
| `/admin/` | 统计条目数（含草稿与历史版本）、标签、总字数、最近更新与近 90 天写作分布 |
| `/admin/theme/` | 可视化编辑八组主题设置，提供 IANA 时区检索、变更预检与并发冲突保护 |
| `/admin/content/` | 管理五大集合条目，支持三态排序、置顶编排、新版本创建与 Markdown 实时预览 |
| `/admin/resources/` | 媒体目录树浏览、引用状态盘点、联动改名及单条目 ZIP 导入导出 |
| `/admin/data/` | 导出整套主题设置 JSON，或经差异预检后批量导入配置 |

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动本地开发服务器与 `/admin/` 可写后台 |
| `npm run build` | 构建纯静态产物至 `dist/`（正式构建需传 `SITE_URL`） |
| `npm run preview` | 本地预览已构建的 `dist/` 静态产物 |
| `npm run check` | 执行 `astro check` 与 16 项源码及边界守卫检查 |
| `npm test` | 运行 Vitest 单元测试套件 |
| `SITE_URL=<URL> npm run verify` | 执行十步完整校验：源码检查、构建、字体覆盖、快照与产物守卫 |
| `npm run theme:update` | 按 `theme.json` 执行单向三方合并更新（追加 `-- --check` 预演） |
| `npm run font:build` | 重建 WOFF2 字体分片（需 Python 3、`fonttools` 与 `brotli`） |

全部 50 个脚本说明见[开发文档 · 全部命令](docs/developers/development.md#全部命令)。

## 部署与子路径

| 环境变量 | 用途 | 默认行为 |
| --- | --- | --- |
| `SITE_URL` | 公开站点根地址（仅协议与域名） | 回退至 `https://example.invalid`，且不生成站点地图 |
| `ASTRO_VERSICARIUM_BASE_PATH` | 子目录部署前缀（如 `/blog/`） | `/`（根路径部署） |

```bash
SITE_URL=https://example.com ASTRO_VERSICARIUM_BASE_PATH=/blog/ npm run build
```

- **基路径守卫**：构建后自动拦截重复前缀、不可解析地址与缺部署 base 的站内 URL。
- **静态托管与 CSP**：`postbuild` 自动写入 `dist/_headers` 哈希，改 `pages.yml` 可发 GitHub Pages。
- **单向主题同步**：`theme:update` 保护 `content/`、设置、字库、`README.md` 与 `README.zh-CN.md`。

## 文档阅读指引

| 你想做什么 | 直达文档 | 核心内容 |
| --- | --- | --- |
| 首次安装与本地启动 | [docs/install.md](docs/install.md) | Node.js 环境准备、仓库初始化、开发服务器启动与首次构建 |
| 写作、多版本、系列与两级时区 | [docs/content.md](docs/content.md) | 五大集合结构、frontmatter 字段、两级时区与扩展 Markdown 语法 |
| 站点信息、字库切片与时区配置 | [docs/settings.md](docs/settings.md) | 八组设置项、五个 JSON 配置文件、字体重建与站点图标 |
| 本地后台操作、置顶排序与资源盘点 | [docs/admin.md](docs/admin.md) | `/admin/` 五大页面操作、置顶与三态排序规则及开发期读写边界 |
| 静态部署、子路径前缀与响应头 | [docs/deploy.md](docs/deploy.md) | `SITE_URL`、子路径前缀配置、GitHub Pages 工作流、CSP 与 Nginx |
| 单向主题同步与冲突处理 | [docs/update.md](docs/update.md) | `theme:update` 三方合并机制、站点自有路径保护清单与冲突消解 |
| 常见报错与平台排障 | [docs/faq.md](docs/faq.md) | 时区校验、居中指令与摘要清洗、缓存清理与构建排障 |
| 使用文档总索引 | [docs/README.md](docs/README.md) | 推荐阅读顺序、章节导览与文档版本同步约定 |
| 架构分层、校验脚本与版本发布 | [docs/developers/](docs/developers/) | 架构边界、内容 Schema、守卫脚本、字体管线与发版流程 |
| 单一事实台账与代码 Agent 改动指南 | [docs/agents/](docs/agents/) · [facts.md](docs/agents/facts.md) | 仓库核心指标台账、代码边界约束与常见任务改动入口 |

## 致谢与许可

本主题派生自 [cxro/astro-whono](https://github.com/cxro/astro-whono)，代码与文档基于 [MIT](LICENSE) 许可发布。
