# 工程约束与门禁对照

源码边界、产物安全与文档契约由 `npm run check` 与 `verify` 校验。命令见 [facts.md](facts.md#命令全表)，操作见 [tasks.md](tasks.md)。

## 一、公开端与本地后台隔离

后台五页仅在 `npm run dev`（`import.meta.env.DEV`）下可写，生产构建仅输出纯静态站点。

- 公开 UI 层禁止导入 `admin-console/**` 或 `components/admin/**`（白名单≤300 行除外）。
- 前后台共用常量与存储键放入 `src/lib/public-chrome/`，禁止导入 `node:*`、`theme-settings.ts` 或后台模块。
- 后台样式与脚本仅在开发态挂载，禁止向 `dist/` 泄漏 `.admin-*` 样式、后台表单或 emoji 资源。
- `/api/admin/*` 路由在生产构建须导出静态 404 GET 占位；线上变更统一通过提交仓库文件完成。
- **门禁**：`check:import-boundary` 与 `check:prod-artifacts` 拦截越界导入与产物泄漏，防止首屏膨胀。

## 二、生成物与版本号同步

- 禁止手改 `public/fonts/`、`fonts*.generated.css` 与 `tools/` 下的字体清单及字符集；变更后运行 `npm run font:build`。
- 禁止手改派生图标、`tools/brand-images.json` 与 `tests/fixtures/`；快照通过 `npm run test:fixtures` 刷新。
- 禁止在 `public/_headers` 手写 CSP；`postbuild` 由 `check-csp.mjs` 计算 sha256 并写入 `dist/_headers`。
- 版本变更须同步 `package.json`、manifest、`CHANGELOG`、`facts.md` 与项目 `versionLabel` 五处。
- 发布与版本同步流程见[版本与发布](../developers/release.md)。
- **门禁**：由 `check:font-charset`、`font:coverage`、`check:release-version` 与 `check:csp` 拦截。

## 三、单向主题同步与部署路径

- 主题源仓库只保留通用代码、示例内容与文档，不写入私有站点定制。
- `scripts/theme-update.mjs` 默认保护 `content/`、`src/data/settings/`、自有 `public/`、`tools/` 与快照等路径。
- 字体 CSS、`public/fonts/` 与 `font-manifest.json` 须成套更新；仅主题演示站通过 `--include-fonts` 同步上游字体。
- 站内链接与静态资源统一用 `src/utils/format.ts` 的 `createWithBase()` 拼接部署前缀，禁止硬编码 `/xxx`。
- **门禁**：`npm run check:subpath` 校验子路径构建与「缺部署 base」，防止下游同步丢数据或子目录 404。

## 四、时区与日期单一事实源

- 站点时区仅在 `site-timezone.ts` 的 `resolveSiteTimezone()` 实现（`SITE_TIMEZONE` > `site.json` > 默认值）。
- 条目时区仅在 `entry-timezone.ts` 的 `getEntryTimezone()` 实现（后台为 `resolveEntryTimeZone()`），缺省跟随站点。
- 归档分组（`src/lib/archive.ts`）与纯日期列表固定读字面 `dateText`；条目时区仅用于无偏移时刻解析与带时分展示。
- **门禁**：由 `tests/*timezone*.test.ts` 覆盖，防止跨时区月初凌晨条目在归档页被误划入上一月份。

## 五、HTML 白名单消毒与严格 CSP

- 修改 Markdown 指令、HTML 白名单或摘要逻辑时，须同时验证公开页渲染与后台编辑器预览。
- `sanitize-schema.mjs` 中 `align` 须移出 `*` 通配位，仅在标题、段落、`div`、`th`、`td` 放行 `center|left|right`。
- `div` 的 `className` 保持通配白名单放行，禁止改为固定枚举，以免清空 `callout`、`md-center` 等插件类名。
- 摘要统一调用 `src/utils/excerpt.ts` 的 `cleanMarkdownToText()`，保持「去标签前仅解码空白实体、去标签后全量解码」两阶段顺序。
- 公开模板禁止输出 `onload=`、`onclick=` 等内联事件属性；首屏同步脚本使用 `<script is:inline>` 或外部模块。
- **门禁**：`check:csp` 拒绝含 `on*=` 的产物；单测与 `check:markdown-smoke` 守护白名单与实体解码契约。

## 六、文档引用规范与机械契约

- `README.md` 与 `docs/**` 严禁出现 `文件:行号`、`#L` 锚点、「文件名 + 第 N 行」及任何 emoji；定位统一写路径加稳定符号名。
- 相对链接须可解析；维护命令非占位符 `SITE_URL` 须为 `https://planetarium1001.github.io`，Node.js 下限统一写 `22.23.4`。
- 修改后台行为或 `docs/admin.md` 时，须与 `scripts/check-doc-contracts.mjs` 的 `CONTRACTS` 保持一致。
- **门禁**：由 `check:doc-citations`、`check:doc-contracts` 与 `docs-facts.test.ts` 拦截行号漂移与断链。

## 提交前自检与排查

1. 日常修改运行 `npm run check`；改文档后加跑 `node scripts/check-doc-citations.mjs` 与 `docs-facts` 单测。
2. 交付前运行 `SITE_URL=https://planetarium1001.github.io npm run verify`，并核对 `tests/fixtures/` 差异。

| 失败门禁 | 排查与修复方向 |
| --- | --- |
| `check:font-charset` / `font:coverage` | 内容新增了未覆盖字符，执行 `npm run font:build` 重建字库 |
| `check:prod-artifacts` | 确认传入非空 `SITE_URL`，并排查是否有后台样式或脚本被公开页引用 |
| `check:release-version` | 对照第二章列出的五处版本号来源并同步更新 |
| `check:doc-contracts` | 对照 `scripts/check-doc-contracts.mjs` 补齐 `docs/admin.md` 或 `CHANGELOG.md` 最新段关键词 |

端口冲突或 Git Bash 路径问题见[常见问题](../faq.md)，完整提交流程见[开发工作流](../developers/development.md)。
