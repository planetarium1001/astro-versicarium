# 开发文档

Versicarium 单仓维护双运行态：生产构建纯静态站（`output: 'static'`），开发环境（`output: 'server'`）启用写盘后台。

改动前请确认单向依赖、单一事实源与校验门禁。本地需 Node.js 22.23.4+（`.nvmrc` 锁 `24.22.1`），见[安装与运行](../install.md)。

## 文档目录

| 文档 | 覆盖范围与变更入口 | 关键边界约束 |
| --- | --- | --- |
| [architecture.md](architecture.md) | 目录分层、`public-chrome`、数据流、路由、设置解析、样式与构建 | `check:import-boundary` 上限与零后台依赖 |
| [content.md](content.md) | 五集合 `entryDirLoader`、13 种日期与时区、schema、版本系列与 Markdown | 同步核对 schema、纯函数路由与后台写盘计划 |
| [admin.md](admin.md) | 五管理页、八组设置事务、时区控件、零 diff 写盘、排序与安全门禁 | 补丁写回、`revision` 乐观锁与 `requireDevOnly` |
| [architecture-admin-subsystem.md](architecture-admin-subsystem.md) | 管理端子系统化：六层架构、`admin-request.ts` 传输层、状态通道与迁移 | 遵守六层单向依赖与统一请求契约 |
| [development.md](development.md) | 工具链、npm 脚本、`check`/`verify` 十步链、字体管线、测试与快照 | 保持 `check`/`verify` 顺序与快照 `SITE_URL` 同源 |
| [dependencies.md](dependencies.md) | 依赖升级、`overrides` 治理、生产安全审计豁免与回归复测 | 满足 `audit:prod` 与依赖兼容要求 |
| [deploy.md](deploy.md) | 产物结构、`main`/`demo` 双分支、六个工作流、子路径校验与托管 | 通过 `check:subpath` 三类检测与 `check:ci-contract` |
| [release.md](release.md) | 五处版本号同源校验、Release 工作流、归档命名与 `theme.json` | 保持 `check:release-version` 五处版本一致 |
| [provenance.md](provenance.md) | Whono 派生关系、MIT 许可、`theme:update` 合并边界与自有资产保护 | 区分主题维护路径与站点自有资产路径 |
| [favicon.md](favicon.md) | 图标校验、构建前派生、品牌分享图、根路径接管、上传与反代配置 | 维护 `predev`/`prebuild` 清单与静态优先级 |

## 工程规范

- **源码为唯一基准**：默认值与文案以源码为准，动态统计统一记入 [facts.md](../agents/facts.md)。
- **禁改生成物**：生成字体 CSS、`public/fonts/`、`tools/*.json`、`tests/fixtures/` 与 `dist/` 由脚本生成。
- **时区集中维护**：口径仅在 [content.md](content.md#日期与时区解析) 与 [facts.md](../agents/facts.md) 维护。
- **提交前验证**：运行 `npm run verify`（需 `SITE_URL`），见 [development.md](development.md#verify-的十个步骤)。

使用者指南见[使用文档索引](../README.md)；协作规范与事实台账见 [Agent 文档](../agents/README.md)。
