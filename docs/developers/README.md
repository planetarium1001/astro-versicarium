# 开发文档

## 范围

本篇覆盖：开发文档的篇目、每篇职责与常见改动入口。前置：Node.js 22.23.4+，仓库能本地运行，见[安装与运行](../install.md)。

## 篇目

| 文档 | 内容 |
| --- | --- |
| [architecture.md](architecture.md) | 目录分层、模块边界、数据流、路由模型、运行模式、设置与时区解析、布局与样式、Markdown 管线、构建流程 |
| [依赖与工具链基线](dependencies.md) | 依赖升级、override 治理、审计豁免与复测流程 |
| [development.md](development.md) | 环境与 Node 解析、全部命令、`check` 与 `verify` 链路、源码与产物守卫、字体管线、测试组织、浏览器约定、CI |
| [content.md](content.md) | 五个集合与条目加载、日期与时区解析与显示、各集合字段、版本组路由与内容系列、图片与附件、Markdown 插件与白名单、居中写法与摘要清洗、末尾链接组、关于页指令 |
| [architecture-admin-subsystem.md](architecture-admin-subsystem.md) | 管理端分层、统一请求层、状态通道、子系统化选项与迁移步骤 |
| [admin.md](admin.md) | 五个后台页面、八组设置、站点时区控件、保存与冲突、写作与条目时区写回、字段文案、资源、快照、API 分组、生产边界 |
| [deploy.md](deploy.md) | 产物与运行模式、`main` / `demo` 分支、六个工作流、构建期变量、Pages 与 base、`check:subpath`、其他托管 |
| [release.md](release.md) | 版本策略、Release Please、Release 工作流、五处版本一致性、产物命名、发布清单、`theme.json` 基准、下载与校验 |
| [provenance.md](provenance.md) | 与 Whono 的派生关系、MIT 许可、脱离 fork network、`theme:update` 三方合并、站点自有路径 |
| [favicon.md](favicon.md) | 图标字段校验、生成器输出、品牌源图与派生图、根路径接管、后台上传、反向代理放行 |

## 改动入口速查

| 要改什么 | 看哪篇 |
| --- | --- |
| 加内容字段、改日期与时区显示、改路由 | [content.md](content.md) |
| 改后台页面、设置校验、站点时区控件、条目时区写回 | [architecture-admin-subsystem.md](architecture-admin-subsystem.md) | 管理端分层、统一请求层、状态通道、子系统化选项与迁移步骤 |
| [admin.md](admin.md) |
| 加命令、改检查链、改字体生成、改测试位置 | [development.md](development.md) |
| 改部署分支、工作流、构建期变量 | [deploy.md](deploy.md) |
| 改版本号、Release 配置、附件命名 | [release.md](release.md) |
| 改主题同步范围或合并行为 | [provenance.md](provenance.md) |
| 改页面结构、模块边界、样式组织 | [architecture.md](architecture.md) |
| 改站点图标、上传限制、换品牌源图与分享图 | [favicon.md](favicon.md) |

## 约定

- 事实以源码与 `package.json` 为准，命令、路径、版本都能在仓库核实。
- `src/styles/fonts.generated.css`、`src/styles/fonts.dlc.generated.css`、`public/fonts/`、`tools/font-manifest.json`、`tools/favicon-generated.json`、`tools/brand-images.json`、`public/images/site/generated/`、`tests/fixtures/`、`dist/` 是生成物，不手改。
- 提交前跑 `SITE_URL=<SITE-URL> npm run verify`，链路顺序见 [development.md](development.md#verify-的十个步骤)。
- 站点时区的优先级、条目时区与展示口径只在 [content.md](content.md) 与 [facts.md](../agents/facts.md) 记一份；改动时先核 `src/utils/site-timezone.ts`、`src/lib/entry-timezone.ts` 与 `src/content.config.ts`。

使用文档见[使用文档索引](../README.md)，Agent 用的仓库地图与事实台账见 [Agent 文档](../agents/README.md)。
