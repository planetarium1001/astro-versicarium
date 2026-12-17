# 来源与主题同步

直接对模板仓库执行分支级 `git merge` 会导致示例文章、设置及 `README.md`、`README.zh-CN.md` 覆盖自有内容。本页记录派生关系与 `theme:update` 三方合并机制。

## 派生关系与独立维护边界

- 派生自 [cxro/astro-whono](https://github.com/cxro/astro-whono)，`LICENSE` 并列保留双方署名及 MIT 许可。
- 本仓独立演进了五集合模型、双层时区、本地写盘后台与 WOFF2 字体管线（面数见 [facts.md](../agents/facts.md#字体清单)）。
- 部署子路径统一命名为 `ASTRO_VERSICARIUM_BASE_PATH`；图床、冒烟测试（`ASTRO_WHONO_*`）与内部构建宏保留现役兼容前缀。
- 仓库已脱离 Whono fork network 且不配 `upstream` 远端；下游站点与 `demo` 分支统一按 `theme.json` 执行三方合并。

## theme.json 与三方合并流程

`theme.json` 记录主题源与上次同步基准 `commit`（作为逐文件三方合并的共同祖先）：

```json
{
  "repository": "https://github.com/planetarium1001/astro-versicarium",
  "branch": "main",
  "commit": "<BASE-COMMIT>"
}
```

`npm run theme:update`（`scripts/theme-update.mjs`，64 MB git 缓冲区）按顺序执行合并：

1. 校验 `theme.json` 必填字段与 `git status --porcelain` 工作树干净（`-- --check` 只读模式同样要求干净）。
2. 执行 `git fetch --no-tags --force` 解析 `FETCH_HEAD`；等于本地 `commit` 时输出「已是最新」并以 `0` 退出。
3. 列出差异与二进制文件；命中站点自有路径者直接跳过，归入「站点自有，未覆盖」报告分组。
4. 文本单侧改动取改动方，主题侧删除仅记录不删本地文件，双侧改动调 `git merge-file -p --diff3`。
5. 二进制单侧改动取改动方；双方均修改过时保留站点当前文件并标记为合并冲突。
6. 非 `--check` 时写回结果并清理临时文件；有冲突时以 `1` 退出且不改 `theme.json`，零冲突时推进 `commit`。

| 异常或边界场景 | 脚本行为 |
| --- | --- |
| `theme.json` 缺失或缺少必填字段 | 启动报错，退出码 `1`，零文件写入 |
| 工作树存在未提交改动 | 立即中止，不执行 `fetch` 与任何文件写入 |
| 远端仓库不可达或无访问权限 | 原样输出 `git` 错误信息，退出码 `1` |
| 远端目标提交与本地 `commit` 相同 | 输出「已是最新」，退出码 `0` |
| 存在文本或二进制合并冲突 | 写冲突标记（二进制保留本地），退出码 `1`，`theme.json` 保持不变 |
| 主题侧删除文件 | 仅列入终端五组分类报告，不删除本地工作树文件 |
| 传入 `-- --check` | 仅拉取远端并输出分类报告，不改写工作树与 `theme.json` |

## 站点自有路径与字体原子性

`scripts/theme-update.mjs` 默认保护以下站点自有资产不予覆盖：

| 类别 | 受保护路径或匹配规则 |
| --- | --- |
| `content/`、`src/data/settings/` | 站点内容源文件（取自 `site.config.mjs` 的 `CONTENT_ROOT`）与站点设置 JSON 文件 |
| `public/images/`、`public/author/` | 站点品牌图片、配图与作者头像 |
| `public/fonts/`、`tools/`、`tests/fixtures/` | 站点 WOFF2 字体资产、字集/图标生成清单与页面渲染测试快照 |
| 单文件 `SITE_OWNED_FILES` | `README.md`、`README.zh-CN.md`、`theme.json`、`.github/workflows/pages.yml` |
| 生成字体样式表 | `isGeneratedFontStylesheet` 动态匹配 `src/styles/fonts[.<分层>].generated.css` |

- 传入 `-- --include-fonts` 时，临时放行 `THEME_FONT_PATHS`（`public/fonts/` 与 `tools/` 清单）及生成字体 CSS。
- 生成字体 CSS 的 `url()` 强绑定带哈希的 WOFF2 分片与 `tools/` 清单，三者必须同进同出以防字体请求 404。

## 联动修改与验证

| 改动内容 | 需同步修改的位置 |
| --- | --- |
| 新增站点自有保护路径 | `SITE_OWNED_PREFIXES` 或 `SITE_OWNED_FILES`，以及本页路径表 |
| 修改内容根目录名称 | `site.config.mjs` 的 `CONTENT_ROOT` 及依赖该常量的路径判断逻辑 |
| 增改字体清单或分层样式表 | `THEME_FONT_PATHS`、保持 `fonts[.<分层>].generated.css` 命名、[development.md](development.md#字体管线) |
| 修改 `theme.json` 结构或合并策略 | `readManifest`、`mergeFile`/`mergeBinary`、双分支 `theme.json`、[release.md](release.md#themejson-基准) |

```bash
npm run theme:update -- --check
git status --porcelain
git show HEAD:theme.json
SITE_URL=https://planetarium1001.github.io npm run verify
```
