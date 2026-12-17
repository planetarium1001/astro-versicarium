# 主题更新

基于模板建站后，可通过 `npm run theme:update` 单向同步上游主题的新特性与修复（前置条件见[安装与运行](install.md)）。

## 同步机制

- **单向流向**：更新方向固定为「上游仓库 → 个人站点」，不依赖 GitHub fork 关系。
- **三方合并**：对比 `theme.json` 基准提交、上游最新提交与本地文件逐一合并，全部无冲突才推进 `commit`。
- **配置兼容**：仅合并主题源码、公共资源与 `docs/`，新增设置项由代码默认值兜底，不改写本地设置 JSON。
- **文档边界**：`docs/` 随主题同步更新，站点专属说明请写入受保护的 `README.md`、`README.zh-CN.md` 或自建独立文档。

## 站点自有路径保护清单

以下路径归属站点私有资产，`theme:update` 会自动跳过并保持原样：

| 资产类别 | 受保护路径 |
| --- | --- |
| 内容与设置 | `content/`、`src/data/settings/`（五个 JSON） |
| 图像与头像 | `public/images/`、`public/author/` |
| 字库与样式 | `public/fonts/` 与两份 `fonts*.generated.css` |
| 工具与快照 | `tools/`、`tests/fixtures/` |
| 根文件与部署 | `README.md`、`README.zh-CN.md`、`theme.json` 与 `pages.yml` 工作流 |

字体 CSS 按哈希引用 `public/fonts/` 分片，须成套保留以防 404（`--include-fonts` 仅供官方演示站使用）。自定义逻辑建议拆为独立文件以减少冲突。

## 更新步骤

执行前请确保 **Git 工作区干净**（否则脚本拒绝运行）、网络可连上游仓库，并先查阅 `CHANGELOG.md`：

```bash
# 1. 预览变更分类报告，不修改工作区与 theme.json
npm run theme:update -- --check

# 2. 拉取上游提交并执行三方合并
npm run theme:update

# 3. 执行十步完整校验
SITE_URL=<SITE-URL> npm run verify
```

- 变更文件在报告中分为五类：**已更新**、**已合并**、**已跳过**、**存在冲突**、**主题已删除**。
- 上游移除的文件不会在本地自动删除，仅标记为「主题已删除」，确认无引用后手动清理即可。

## 冲突处理与核查

冲突仅发生在本地曾改写且上游同处亦有变动的主题源码中：

1. **中止保护**：发现冲突时写入 Git 冲突标记并以非 0 退出，`theme.json` 不变（二进制冲突默认保留本地版）。
2. **手动消解**：在编辑器中解决冲突并保存，重新运行 `npm run theme:update` 推进基准。
3. **验证提交**：确认 `SITE_URL=<SITE-URL> npm run verify` 通过并提交变更（含合法刷新的快照），再启动 `dev` 抽查页面。

## 版本与 `theme.json`

当前版本为 `0.2.6`（见 `package.json`）。`theme.json` 记录 `repository`、`branch` 与 `commit`，**请勿手改 `commit`**。

底层合并与发布规则详见[开发文档 · 发版](developers/release.md)与[来源与主题同步](developers/provenance.md)。
