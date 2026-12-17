# Agent 文档索引

[使用文档](../README.md)面向部署配置，[开发文档](../developers/README.md)阐述架构实现。本目录面向代码 Agent 与维护者，提供检索入口与修改路径。

本目录按三项原则组织：

- **最短检索路径**：按目录职责、核心入口与修改场景直接给出定位索引。
- **单一事实台账**：版本号、脚本数与字体清单仅在 [facts.md](facts.md) 维护，由单测自动对账。
- **按任务分流**：常见改动均可按「源码入口 → 修改位置 → 最小验证命令」直接执行。

环境要求 Node.js 22.23.4 或更高版本（`.nvmrc` 为 `24.22.1`）。文档若与实现有差异，以源码、`package.json` 与 `src/content.config.ts` 为准。

## 任务分流索引

| 目标场景 | 对应文档 | 核心内容 |
| --- | --- | --- |
| 检索版本、脚本链路、环境变量、集合字段或字体清单 | [facts.md](facts.md) | 与源码自动对账的单一事实台账、`check` 守卫链与 `verify` 十步清单 |
| 新增字段、改设置、调时区、扩展 Markdown、重建字体、重拍截图、同步主题或发版 | [tasks.md](tasks.md) | 高频修改指南：源码入口、修改范围与最小验证命令 |
| 接入 Umami、Plausible 或自建接口回填浏览量与访客数 | [view-stats.md](view-stats.md) | `[data-view-stats]` DOM 契约、`src/lib/view-stats.ts` 接口、CSP 与隐私边界 |
| 写代码或提交前核对架构隔离、生成物与文档门禁 | [rules.md](rules.md) | 工程约束与门禁对照：具体规则、关联校验脚本与违规影响 |
| 查阅站点安装、主题设置、写作语法、本地后台与上线部署 | [使用文档](../README.md) | 面向站点使用者的配置、写作与部署指南 |
| 查阅模块分层、后台接口协议、图标接管或发版工作流细节 | [开发文档](../developers/README.md) | 面向维护者的架构设计、内容 schema 规范与 CI 工作流说明 |

## 仓库目录结构

完整分层模型与数据流见[架构概览](../developers/architecture.md)，顶层目录职责如下：

| 目录 | 职责说明 |
| --- | --- |
| `content/` | 作者内容源目录，含 `about/`、`bits/`、`blog/`、`devlog/`、`projects/` 五个集合；单条目与图片、附件同目录存放 |
| `src/` | 主题源码：`components/`、`layouts/`、`pages/`、`lib/`、`plugins/`、`integrations/`、`styles/`、`scripts/` |
| `src/data/settings/` | 五份站点设置 JSON：`site.json`、`shell.json`、`home.json`、`page.json`、`ui.json` |
| `public/` | 静态资源：生成图标、作者头像、WOFF2 字体分片、站点图片与 `_headers` 响应头模板 |
| `scripts/` | 构建辅助、字体切片、文档截图、主题三方合并与各类源码/产物守卫脚本 |
| `tests/` | Vitest 单元测试、编辑器 Svelte 岛水合测试，以及 `tests/fixtures/` 下的 HTML 快照 |
| `tools/` | 字符集基线、字体清单 `font-manifest.json`、图标与品牌图生成记录及源字体缓存 |
| `docs/` | 使用文档、开发文档、Agent 文档，以及 `docs/images/` 下的站点截图 |
| `.github/workflows/` | 持续集成、Pages 部署、字体工作流、安全审计与发版自动化配置 |

## 核心源码入口

| 模块职责 | 起始文件 |
| --- | --- |
| 全站 HTML 壳层、`<head>`、字体按页加载与页脚 | `src/layouts/BaseLayout.astro` |
| 文章详情页、元信息行、目录栏与上下篇导航 | `src/layouts/ArticleLayout.astro` |
| 首页与博客列表路由 | `src/pages/index.astro`、`src/pages/blog/index.astro` |
| 本地后台页面与写入接口 | `src/pages/admin/`、`src/pages/api/admin/` |
| 五大内容集合与 frontmatter 校验 | `src/content.config.ts` |
| 条目目录扫描与主文件识别 | `src/lib/content-loader.ts`、`src/lib/content-entry-files.ts` |
| 主题设置 schema、默认值与读取门面 | `src/lib/settings/`（`src/lib/theme-settings.ts` 为兼容转发层） |
| 公开端中性常量与存储键 | `src/lib/public-chrome/` |
| 站点时区与条目时区解析 | `src/utils/site-timezone.ts`、`src/lib/entry-timezone.ts` |
| Markdown 渲染与 HTML 白名单消毒 | `src/plugins/markdown-pipeline.mjs`、`src/plugins/sanitize-schema.mjs` |
| 列表摘要清洗与实体解码 | `src/utils/excerpt.ts` |
| 浏览统计槽位与填值工具 | `src/components/ViewStats.astro`、`src/lib/view-stats.ts`、`src/scripts/view-stats.ts` |
| Astro 构建配置与站点基础常量 | `astro.config.mjs`、`site.config.mjs` |
| 主题单向同步与三方合并 | `scripts/theme-update.mjs` |

## 生成物与只读边界

以下路径由脚本全量生成，禁止手改：

| 类别 | 路径 |
| --- | --- |
| 字体 CSS 与分片 | `src/styles/fonts.generated.css`、`src/styles/fonts.dlc.generated.css`、`public/fonts/` |
| 字体清单与字符集 | `tools/font-manifest.json`、`tools/charset-common.txt`、`tools/charset-roles.json` |
| 图标与品牌派生图 | `tools/favicon-generated.json`、`public/images/site/generated/`、`tools/brand-images.json` |
| 快照与构建输出 | `tests/fixtures/`、`dist/`、`.astro/` |
| Git 忽略产物 | `node_modules/`、`dist/`、`.astro/`、`public/images/site/generated/`、`tools/fonts-src/`、`tools/font-sources.lock.json` |

手改生成物会被下次构建覆盖或触发校验失败；如需变更，请修改输入或脚本后按 [facts.md](facts.md#生成物清单) 重新生成。
