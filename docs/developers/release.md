# 版本与发布

仓库通过 `check:release-version` 门禁锁定五处版本同源，并由两个手动触发的工作流分别处理变更日志聚合与离线源码包分发。双分支职责见 [deploy.md](deploy.md)。

## 版本策略与关键文件

- 仓库为 `private: true` 源码模板，不发布 npm；采用 `0.y.z` 语义化版本方案。
- `1.0.0` 前破坏性变更递增次版本位（`0.y`），向后兼容的新功能与修复递增修订版本位（`z`）。
- `npm run check:release-version` 机械断言五处版本号一致，Git 标签用 `v<version>` 格式并在打包阶段核对。

| 变更类型 | 递增版本位 | 示例 |
| --- | --- | --- |
| 破坏性变更（配置、字段或目录契约不兼容） | 次版本（Minor） | `0.1.0` → `0.2.0` |
| 向后兼容的新功能与修复 | 修订版本（Patch） | `0.2.5` → `0.2.6` |

关键文件与入口：

| 文件或工作流 | 职责 |
| --- | --- |
| `package.json`、`CHANGELOG.md` | 版本号主来源（声明 `private: true`）；按版本分节的变更记录（受 `check:doc-contracts` 校验） |
| `.release-please-manifest.json` | Release Please 读取与回写的当前版本清单 |
| `docs/agents/facts.md` | 仓库数字事实台账，顶部登记三行版本事实 |
| `content/projects/versicarium/index.md` | 内置示例项目卡片，`versionLabel` 须与包版本保持一致 |
| `scripts/check-release-version.mjs` | 纳入 `npm run check` 的五处版本号一致性门禁脚本 |
| `release-please-config.json` | 声明 `node` 发布类型、`0.x` 递增规则与 `rc` 预发布策略 |
| `.github/workflows/release-please.yml` | 手动触发，调用 `release-please-action@v4` 聚合提交并维护发版 PR |
| `.github/workflows/release.yml` | 手动传入 `tag` 触发；校验标签与包版本、确认 Release 存在后执行 `git archive` 打包上传 |
| `theme.json`、`scripts/theme-update.mjs` | 三方合并基准记录与下游站点、`demo` 分支同步脚本（字集变动后配 `scripts/font-build.mjs` 重建） |

## Release Please 与 Release 工作流

`release-please.yml` 与 `release.yml` 均仅响应 `workflow_dispatch`，不在日常 push 时自动运行：

| 配置字段 | 设定值 |
| --- | --- |
| `release-type` | `node` |
| `initial-version` | `0.1.0-rc.1` |
| `bump-minor-pre-major` | `true` |
| `bump-patch-for-minor-pre-major` | `true` |
| `include-v-in-tag` / `include-component-in-tag` | `true` / `false` |
| `versioning` / `prerelease` / `prerelease-type` | `prerelease` / `true` / `rc` |
| `packages["."]` | `package-name: astro-versicarium`，`changelog-path: CHANGELOG.md` |

Conventional Commits 与交付资产约定：

| 提交类型或交付物 | 版本位影响与命名格式 |
| --- | --- |
| `feat`、`fix`、`perf` | 递增修订版本（`0.x` 下由 `bump-patch-for-minor-pre-major` 控制） |
| `feat!`、`fix!` 或 `BREAKING CHANGE` | 递增次版本（`0.x` 下由 `bump-minor-pre-major` 控制） |
| `docs`、`refactor`、`chore`、`ci`、`build` | 不触发版本号变更 |
| Git 标签 | `v<version>` |
| 模板源码压缩包 | `astro-versicarium-<version>.zip` |
| 解压顶层目录 | `astro-versicarium-<version>/` |
| 哈希校验文件 | `SHA256SUMS` |

- Release Please 自动更新前三处文件；合并前须同分支补齐 `facts.md` 与内置项目卡以通过 `check:release-version`。
- 切换正式稳定版策略前，需移除 `release-please-config.json` 中的三个预发布字段；手工版本可直接改齐五处提 PR。
- `release.yml` 检出标签并比对 `package.json` 版本，同时调用 `gh release view` 确认 GitHub Release 已预先创建。
- `git archive` 仅导出已跟踪文件（排除 `node_modules/` 与 `dist/`），最后通过 `gh release upload --clobber` 上传附件。
- 预构建的 `public/fonts/` 与 `docs/images/` 完整随包分发，用户解压后无需安装 Python 即可运行 `npm ci && npm run dev`。

## 数据流与发布清单

1. 向 `main` 推送符合 Conventional Commits 的提交并通过 `ci.yml` 全量校验。
2. 手动运行 `release-please` 工作流生成发版 PR，补齐五处版本事实并通过 `check:release-version` 后合并。
3. 基于最新 `main` 手动创建 `v<version>` 标签与对应的 GitHub Release。
4. 手动运行 `release` 工作流并填入 `v<version>`，确认 `.zip` 与 `SHA256SUMS` 挂载成功。
5. 切至 `demo` 分支执行 `npm run theme:update -- --include-fonts`（字集变动时补跑 `npm run font:build`）并推送。

## theme.json 基准

语义化版本号不作为 Git 合并祖先。`theme.json` 的 `commit` 记录真实提交哈希，供 `theme:update`（见 [provenance.md](provenance.md)）确定基准：

- **`main` 分支**：停留在最近一次发布或里程碑提交，日常提交不改写；新克隆或解压站点凭此基准合并至最新 `main`。
- **`demo` 与下游站点**：无冲突合并完成后由 `theme:update` 自动推进；遇冲突退出时保持原值，待消解重跑后再更新。

## 联动修改、下载与校验

| 改动内容 | 需同步修改的位置 |
| --- | --- |
| 提升主题版本号 | 五处同源文件及文档引用版本，执行 `npm run check:release-version` |
| 修改标签前缀或格式 | `release-please-config.json`、`release.yml` 版本剥离逻辑及本页 |
| 修改归档包或目录命名 | `release.yml` 的 `name` 变量、下载校验命令、本页产物表与使用文档 |
| 调整工作流或 `theme.json` 字段 | `release*.yml`、[deploy.md](deploy.md) 工作流表、`readManifest` 及 [provenance.md](provenance.md) |

```bash
VERSION=<VERSION>
BASE="https://github.com/planetarium1001/astro-versicarium/releases/download/v${VERSION}"
curl -LO "${BASE}/astro-versicarium-${VERSION}.zip" && curl -LO "${BASE}/SHA256SUMS"
sha256sum -c SHA256SUMS   # macOS 用 shasum -a 256 -c SHA256SUMS
unzip "astro-versicarium-${VERSION}.zip" && cd "astro-versicarium-${VERSION}" && npm ci
```

- `<VERSION>` 填不带 `v` 的版本号；`git archive` 压缩包不含 `.git`，独立建站需按 [README](../../README.md) 初始化仓库。
- 哈希校验失败时切勿解压使用；线上附件状态可在已认证环境中通过 `gh release view v<VERSION>` 核查。

本地版本链自检：

```bash
node -p "require('./package.json').version"
cat .release-please-manifest.json
node scripts/check-release-version.mjs
git tag -l
SITE_URL=https://planetarium1001.github.io npm run ci
```
