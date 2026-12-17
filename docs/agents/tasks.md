# 常见修改指南

本篇按高频维护场景列出源码入口、修改要点与最小验证命令。动手前请先读 [rules.md](rules.md)，命令与字段全表见 [facts.md](facts.md)。

## 一、内容条目与 frontmatter 字段

### A. 新增内容条目

| 集合 | 目录与主文件路径 | 备注 |
| --- | --- | --- |
| 文章 / 动态 | `content/blog/<YYYY-MM-DD>-<SLUG>/index.md`、`content/bits/<YYYY-MM-DD>-<SLUG>/index.md` | 动态可用 `npm run new:bit` 生成 |
| 开发日志 | `content/devlog/<PROJECT>/<YYYY-MM-DD>-<SLUG>/index.md` | frontmatter 必填 `project` |
| 项目 / 关于 | `content/projects/[<YYYY-MM-DD>-]<SLUG>/index.md`、`content/about/index.md` | 关于页为固定单页 |

- 图片与附件放条目同目录 `images/`、`files/` 或 `assets/`，勿放 `public/`。
- 主文件按 `index.md` → 唯一 `.md` → `entry: true` 识别（`src/lib/content-entry-files.ts`）。
- 覆盖时区填合法 IANA `timezone`（否则省略，见[内容与写作](../content.md)）；引入生僻字后跑 `npm run font:build`。
- **验证**：`npm run check:content-corpus && npm run check:image-references && npm run check`

### B. 扩展集合 frontmatter 字段

- **入口**：`src/content.config.ts`、`src/lib/content.ts` 及 `src/lib/admin-console/` 下的字段文案与写盘模块。
- **步骤**：
  1. 在 `src/content.config.ts` 补类型校验与默认值（无偏移日期按条目时区解析），在 `content.ts` 与组件接入。
  2. 如需后台编辑，在 `content-copy.ts`、`frontmatter-layout.ts`、`content-write-plan.ts` 补回显与 YAML 序列化。
  3. 同步更新 [facts.md](facts.md#内容集合与字段) 与[内容模型](../developers/content.md)。
- **验证**：`npm test && npm run check`

## 二、站点配置与主题设置字段

### A. 调整站点设置值

- 编辑 `src/data/settings/*.json` 或在 `/admin/theme/` 保存。
- 文件映射见 [facts.md](facts.md#设置文件与八组设置)，字段含义见[主题设置](../settings.md)。
- 修改 `ui.json` 字体家族、更换图标源文件或调整站点时区后，需重启 `npm run dev`。
- **验证**：`npm run check`

### B. 新增主题设置字段

- **入口**：`src/lib/settings/`、`src/lib/admin-console/theme-shared/`。
- **后台表单与接口**：`src/scripts/admin-console/`、`src/pages/api/admin/settings.ts`。
- **步骤**：
  1. 在 `theme-shared/constants.ts` 与 `src/lib/settings/` 定义值域与默认值（`theme-settings.ts` 仅作转发层）。
  2. 在 `theme-shared/` 补校验与归一化，在后台组件与 `form-codec/` 补编解码（见[后台实现](../developers/admin.md)）。
  3. 公开端共用常量放入 `src/lib/public-chrome/`；站点时区直接复用 `site.json` 与 `describeSiteTimezoneControl()`。
- **验证**：`npm run check && npm test`

## 三、时区解析与日期展示

- **核心入口**：`src/utils/site-timezone.ts`、`timezone.ts` 与 `src/lib/entry-timezone.ts`。
- **展示与归档**：`src/lib/display-date.ts`、`src/lib/archive.ts`。
- **要点**：
  - 站点时区优先级仅在 `resolveSiteTimezone()` 维护；客户端读取注入的 `ASTRO_WHONO_SITE_TIMEZONE`。
  - 归档分组（`src/lib/archive.ts`）固定读字面 `dateText` 不跨月（见[内容模型](../developers/content.md#日期与时区解析)）。
  - 后台日期控件位于 `admin-console/` 的 `date-field.ts`、`datetime-field.ts` 与 `content-write-plan.ts`。
- **验证**：
  ```bash
  npx vitest run tests/site-timezone.test.ts tests/content-entry-timezone.test.ts tests/display-date-entry-timezone.test.ts tests/archive-entry-timezone.test.ts tests/admin-theme-timezone.test.ts tests/admin-content-entry-timezone.test.ts tests/admin-content-write-plan.test.ts
  npm run check
  ```

## 四、Markdown 插件、白名单与摘要

- **入口**：`src/plugins/`（管线、容器指令与 `sanitize-schema.mjs`）及 `src/utils/excerpt.ts`。
- **步骤**：
  1. 新增 `:::xxx` 指令挂载至 `markdown-pipeline.mjs`，在 `remark-callout.mjs` 排除，并在 `prose.css` 补样式。
  2. 扩展 HTML 白名单时在 `sanitize-schema.mjs` 按标签声明：保持 `align` 不进 `*` 通配位，不限制 `div` 的 `className`。
  3. 同步核对后台编辑器插入工具（`src/components/admin/editor/markdown/`）与 `src/utils/excerpt.ts` 的摘要清洗。
- **验证**：
  ```bash
  npx vitest run tests/markdown-center-directive.test.ts tests/markdown-raw-html-align.test.ts tests/excerpt-entities.test.ts tests/markdown-pipeline-contract.test.ts
  npm run check
  ```
  （已有最新 `dist/` 时可加跑 `npm run check:markdown-smoke`。）

## 五、样式布局与公开路由

- **入口**：`src/styles/`（含 `home-critical.css`）、`src/pages/` 与 `astro.config.mjs`。
- **要点**：
  - 改首页首屏布局或关联 token 后须同步 `home-critical.css`；断点为 `900px` / `901px`，触控目标不小于 44px。
  - 新公开路由以 `/` 结尾，链接用 `createWithBase()`，顶层路由登记进 `SITEMAP_ROUTE_ROOTS`，模板禁用 `on*=` 内联事件。
- **验证**：`npm run check:home-critical-css && npm run check`（构建后加跑四项产物守卫）。

## 六、字体家族与分片重建

- **入口**：`src/lib/fonts/registry.ts`、`ui.json`、`scripts/font-build.mjs` 与 `requirements.txt`。
- **步骤**：
  1. 仅改 `registry.ts`、`ui.json` 或 `scripts/font/`，禁手改 `public/fonts/`、字体 CSS 或清单。
  2. 在装好 `requirements.txt` 依赖的 `.venv` 或 `FONT_PYTHON` 下运行 `npm run font:build`。
  3. 生成物须随代码提交；主题源仓库重建后须按 `tools/font-manifest.json` 同步更新 `docs/agents/facts.md` 字体清单表。
- **验证**：
  ```bash
  npm run check:font-charset && npm run font:check && npm run font:coverage -- --strict
  npx vitest run tests/docs-facts.test.ts
  ```

## 七、重拍 `docs/images/` 文档截图

`scripts/capture-docs-images.mjs` 通过 CDP 直连本机 Chrome（可用 `CHROME_PATH` 指定）重拍 12 张亮暗色桌面/移动端 WebP 截图：

- 公开页截图读 `dist/`（自动起静态服务或传 `--base`）；后台截图（`admin-light,admin-dark`）自动复用或起 `npm run dev`。
- **执行与验证**：
  ```bash
  node scripts/capture-docs-images.mjs --list
  node scripts/capture-docs-images.mjs --only=admin-light,admin-dark
  npm run capture:docs-images
  npm run check:image-references
  ```

## 八、同步上游主题与准备发版

### A. 下游站点同步主题（`theme:update`）

- 依据 `theme.json` 的基准 `commit` 与 `scripts/theme-update.mjs` 执行三方合并（冲突处理见[主题更新](../update.md)）：
  ```bash
  npm run theme:update -- --check
  npm run theme:update
  SITE_URL=https://planetarium1001.github.io npm run verify
  ```
- 站点自有路径默认保留本地版本；仅主题演示站附加 `--include-fonts`，下游站点执行 `verify` 时将 `SITE_URL` 换为实际线上地址。

### B. 主题源仓库准备发版

1. 同步五处版本：`package.json`、manifest、`CHANGELOG.md`、`facts.md` 与项目 `versionLabel`。
2. 核对 `CHANGELOG.md` 最新段满足 `scripts/check-doc-contracts.mjs` 的关键词契约，无仓库外路径引用。
3. 定版后更新 `theme.json` 的 `commit`，推 `v<version>` 标签并按[版本与发布](../developers/release.md)触发发版。
- **验证**：
  ```bash
  npm run check:release-version && node scripts/check-doc-citations.mjs
  SITE_URL=https://planetarium1001.github.io npm run verify && npm run check:subpath
  ```
