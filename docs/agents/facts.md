# 基本事实台账

本页集中记录版本门槛、命令链、环境变量、后台路由、设置分组、集合字段、时区与摘要规则及字体与生成物清单。`tests/docs-facts.test.ts` 对照源码与清单自动核对本页数据。

## 版本与环境

| 项 | 值 | 来源 |
|---|---|---|
| 主题版本 | `0.2.6` | `package.json` |
| 版本清单 | `{".": "0.2.6"}` | `.release-please-manifest.json` |
| 最新变更记录 | `[0.2.6] - 2026-12-01` | `CHANGELOG.md` |
| 标签 | 发布标签仍是 `v1.0.0-rc.1`、`v1.0.0-rc.2`；0.x 版本线的 `v0.x.y` 标签按发版流程创建；`backup/*`、`baseline/*`、`demo-before-content-refactor` 等是历史备份标签，不是发布版本 | `git tag -l` |
| Node 要求 | `>=22.23.4` | `package.json` 的 `engines` |
| `.nvmrc` | `24.22.1` | `.nvmrc` |
| 包管理器 | npm，锁文件 `package-lock.json` | 仓库根 |
| 仓库地址 | `https://github.com/planetarium1001/astro-versicarium` | `package.json` 的 `repository` |
| 许可 | MIT | `LICENSE` |
| 主题基准 | `repository`、`branch`、`commit` 三个字段 | `theme.json` |

- 版本号须在五处一致：`package.json`、manifest、`CHANGELOG.md` 最新段、本页三行与项目 `versionLabel`。
- `npm run check:release-version` 断言上述五处（见[开发文档](../developers/release.md)）。

## 命令全表

`package.json` 共 50 个 script。

开发与构建：

| 命令 | 作用 |
|---|---|
| `npm run dev` | 启动开发服务器与本地后台 |
| `npm run predev` | 启动前生成站点图标 |
| `npm run dev:clean` | 清理 Vite 缓存后启动 |
| `npm run build` | 构建静态产物到 `dist/` |
| `npm run prebuild` | 构建前生成站点图标 |
| `npm run postbuild` | 构建后计算内联脚本 SHA-256 并写入 `dist/_headers` |
| `npm run preview` | 预览构建产物 |
| `npm run new:bit` | 按当前时间生成一条动态草稿 |
| `npm run theme:update` | 按 `theme.json` 基准逐文件同步主题 |

检查与测试：

| 命令 | 作用 |
|---|---|
| `npm run check` | `astro check` 与 16 个守卫脚本 |
| `npm test` | Vitest 全量用例 |
| `npm run verify` | 十步完整检查（含编辑器岛水合测试） |
| `npm run ci` | 等同 `npm run verify` |
| `npm run audit:prod` | 生产依赖高危漏洞审计（`.github/workflows/security.yml` 每周一 + 手动） |
| `npm run test:fixtures` | 刷新 `tests/fixtures/` 快照 |
| `npm run test:islands` | 编辑器 Svelte 岛渲染级水合测试（mount 三个工作区） |
| `npm run smoke:cloud-images` | 对象存储上传冒烟，需 `ASTRO_WHONO_CLOUD_SMOKE=1` |

源码守卫：

| 命令 | 作用 |
|---|---|
| `npm run check:svelte` | Svelte 组件编译检查 |
| `npm run check:svelte-bindings` | Svelte 引用但未声明/导入的自由变量扫描 |
| `npm run check:admin-content-source-boundary` | 后台内容源码边界 |
| `npm run check:admin-editor-emoji-boundary` | 编辑器 emoji 边界 |
| `npm run check:home-critical-css` | 首页 critical CSS 与样式漂移 |
| `npm run check:image-references` | 图片引用存在性 |
| `npm run check:content-corpus` | 内容语料的字段、日期、链接、图片与写作约束 |
| `npm run capture:docs-images` | 通过系统 Chrome 与 CDP 重拍 `docs/images/` 的 12 张截图 |
| `npm run check:font-charset` | 字符集基线 |
| `npm run check:font-surface` | 角色字符集 × family/weight 段覆盖断言 |
| `npm run check:doc-contracts` | 文档行为契约 |
| `npm run check:import-boundary` | 公开/后台 import 边界（Layer 1 ≤300 行 + 完整闭包 ≤2,600） |
| `npm run check:doc-citations` | 文档引用守卫：禁止 README/docs 里易漂移的 `文件:行号` 引用 |
| `npm run check:admin-console-style` | 后台控制台样式 token 化与负向自检 |
| `npm run check:ci-contract` | 字体/安全 CI 工作流契约（离线断言，13 条自检） |
| `npm run check:font-incremental` | 字体增量短路（热跑 <10s、119 面不变、不启动 font_ops） |
| `npm run check:release-version` | 版本 `0.2.6` 在五处事实来源（package/manifest/CHANGELOG/本文件/内容项目 `versionLabel`）一致 |

产物守卫：

| 命令 | 作用 |
|---|---|
| `npm run check:prod-artifacts` | 生产产物不泄漏后台与接口数据 |
| `npm run check:csp` | 构建产物的 CSP：为内联脚本生成 sha256 并校验 `_headers`（`--check` 只读） |
| `npm run check:layout-geometry` | 产物布局间距与热区净空 |
| `npm run check:touch-targets` | 触控目标不小于 44px |
| `npm run check:viewport-overflow` | 窄屏溢出与滚动条槽 |
| `npm run check:subpath` | 子路径真实构建并扫描重复 base |
| `npm run check:markdown-smoke` | Markdown 渲染冒烟，按需运行，读已构建的 `dist/`；含提示块、代码块、KaTeX、图片、画廊与 `:::center` 断言 |
| `npm run check:perf-budget` | 性能预算门禁：读 `dist/` 断言 HTML / JS / CSS / 字体与资源体积，`dist` 缺失或陈旧时非 0 退出 |

字体：

| 命令 | 作用 |
|---|---|
| `npm run font:fetch` | 拉取源字体到 `tools/fonts-src/` |
| `npm run font:charset` | 生成常用字字符集 |
| `npm run font:roles` | 从 `dist/` 提取角色字符集 |
| `npm run font:subset` | 生成 WOFF2、字体 CSS 与清单 |
| `npm run font:build` | 串起上述字体步骤并重建两次 `dist/` |
| `npm run font:check` | 字体配置与清单校验 |
| `npm run font:coverage` | 覆盖率报告，`--strict` 校验角色字符集新鲜度 |
| `npm run font:report` | 字体体积报告，调试用 |

`npm run check` 执行顺序（`astro check` 加 16 项守卫）：

| 阶段 | 串联命令 |
|---|---|
| 类型与后台边界 | `astro check` → `check:svelte` → `check:svelte-bindings` → `check:admin-content-source-boundary` → `check:admin-editor-emoji-boundary` |
| 样式、资源与字体 | `check:home-critical-css` → `check:image-references` → `check:font-charset` → `font:check` → `check:font-surface` |
| 架构、CI 与语料 | `check:doc-contracts` → `check:import-boundary` → `check:admin-console-style` → `check:ci-contract` → `check:font-incremental` → `check:release-version` → `check:content-corpus` |

- `check:csp` 与 `check:doc-citations` 不在 `npm run check` 链内：前者依赖 `dist/`，后者在文档收口时单独跑。
- `theme:update` 支持 `--check` 与 `--include-fonts`；`font:coverage` 支持 `--strict`。
- `font:build` 支持 `--skip-fetch`、`--skip-build`、`--skip-final-build`。
- `font:subset` 支持 `--plan-only`、`--from-result`、`--force` 与只读诊断 `--preflight-only`。
- `check:perf-budget` 只读 `dist/` 断言体积预算，需先带 `SITE_URL` 构建，不在 `verify` 链内。
- `check:doc-contracts` 校验 `docs/admin.md` 9 条契约与 `CHANGELOG.md` 最新段 5 个 needle。
- 0.2.6 needle：`站点时区`、`条目时区`、`:::center`、`摘要实体`、`内容重写`（见[开发文档](../developers/development.md)）。

## verify 十步

顺序固定，任一步失败即中止：

1. `npm run check`
2. `npm run build`
3. `npm run font:coverage -- --strict`
4. `npm run test:fixtures`
5. `npm test`
6. `npm run test:islands`
7. `npm run check:prod-artifacts`
8. `npm run check:layout-geometry`
9. `npm run check:touch-targets`
10. `npm run check:viewport-overflow`

- `npm run ci` 等同 `npm run verify`；`check:subpath` 只在 CI 与手动运行，不在 `verify` 内。
- 第 4 步会刷新 `tests/fixtures/` 快照；执行 `verify` 须传非空 `SITE_URL`，否则会因缺 sitemap 失败。

## 环境变量

| 变量 | 作用 | 读取位置 |
|---|---|---|
| `SITE_URL` | 站点完整地址；为空时不注册 sitemap、不写 canonical | `site.config.mjs` |
| `ASTRO_VERSICARIUM_BASE_PATH` | 子目录部署前缀，例如 `/blog/` | `astro.config.mjs` |
| `SITE_TIMEZONE` | 站点时区，优先级最高；非法值在启动/构建期抛错 | `src/utils/site-timezone.ts`、`src/lib/settings/read.ts`、`astro.config.mjs`、`scripts/new-bit.mjs` |
| `FONT_PYTHON` | 字体管线 Python 解释器（探测顺序：项目内 `.venv` → `FONT_PYTHON` → PATH `python3`；依赖版本见 `requirements.txt`） | `scripts/font/python.mjs` |
| `ASTRO_WHONO_CLOUD_SMOKE` | 设为 `1` 才执行云端图片冒烟 | `scripts/smoke-admin-image-cloud.mjs` |
| `ASTRO_WHONO_IMAGE_STORAGE` | 设为 `s3` 启用对象存储 | `src/lib/admin-console/image-cloud-storage.ts` |
| `ASTRO_WHONO_S3_*`（9 个） | 对象存储连接、凭据与公开地址 | 同上 |
| `MSYS_NO_PATHCONV` | Windows Git Bash 下阻止路径改写 | Git Bash 行为 |

- S3 连接项：`ENDPOINT`、`REGION`、`BUCKET`、`PUBLIC_BASE_URL`、`PREFIX`、`FORCE_PATH_STYLE`。
- S3 凭据项：`ACCESS_KEY_ID`、`SECRET_ACCESS_KEY`、`SESSION_TOKEN`（共 9 项，前缀均为 `ASTRO_WHONO_S3_`）。
- `astro.config.mjs` 将生效时区注入 `import.meta.env.ASTRO_WHONO_SITE_TIMEZONE`，改时区后需重启 dev server。
- 部署变量用法见[部署](../deploy.md)，Git Bash 子目录写法见[常见问题](../faq.md)。

## 后台路由

五个页面定义在 `src/lib/admin-console/routes.ts` 的 `ADMIN_ROUTES`。

| 侧栏名称 | 路由 | 作用 |
|---|---|---|
| 概览 | `/admin/` | 后台首页 |
| 主题 | `/admin/theme/` | 主题设置 |
| 写作 | `/admin/content/` | 内容管理 |
| 资源 | `/admin/resources/` | 图片与附件管理 |
| 快照 | `/admin/data/` | 设置导入导出 |

- 仅开发环境（`import.meta.env.DEV`）可写；生产构建仅输出只读提示，`/api/admin/*` 返回 404 占位。
- `/admin/images` 重定向至 `admin/resources/`；资源页为单页工作区（`src/scripts/admin-resources/index.ts`）。
- 后台仅有这五页；使用边界见[后台使用](../admin.md)，接口协议见[后台实现](../developers/admin.md)。

## 设置文件与八组设置

| 文件 | 设置组 |
|---|---|
| `src/data/settings/site.json` | 站点设置 |
| `src/data/settings/shell.json` | 侧栏设置 |
| `src/data/settings/home.json` | 首页设置 |
| `src/data/settings/page.json` | 内页设置 |
| `src/data/settings/ui.json` | 条目版本、条目系列、代码显示、排版字体 |

- 八组依次为：站点设置、侧栏设置、首页设置、内页设置、条目版本、条目系列、代码显示、排版字体。
- 文件映射位于 `src/lib/settings/schema.ts` 的 `SETTINGS_FILE_GROUPS` 与 `SETTINGS_RELATIVE_PATHS`。
- 解析与默认值位于 `src/lib/settings/`（`src/lib/theme-settings.ts` 为兼容转发层），说明见[主题设置](../settings.md)。
- 后台主题页直接读写 `site.json` 的 `timezone` 字段，生效优先级仍受 `SITE_TIMEZONE` 覆盖。

## 内容集合与字段

五个集合定义在 `src/content.config.ts`，加载器是 `src/lib/content-loader.ts` 的 `entryDirLoader`。

| 集合 | 内容根 | 公开位置 | 必填字段 |
|---|---|---|---|
| `blog` | `content/blog/<条目>/` | `/blog/<公开路径>/` | `title`、`date` |
| `projects` | `content/projects/<条目>/` | `/projects/#<锚点>` | `title`、`date` |
| `bits` | `content/bits/<条目>/` | `/bits/#bit-<条目 ID>` | `date` |
| `devlog` | `content/devlog/<项目>/<条目>/` | `/devlog/#<压平条目 ID>` | `title`、`date`、`project` |
| `about` | `content/about/index.md` | `/about/` | 无 |

通用字段（`baseFields`）：

| 字段 | 类型或约束 | 说明 |
|---|---|---|
| `date` | 日期或日期时间，必填 | 归档、排序与默认发布时间的来源 |
| `timezone` | IANA 时区名，可选 | 条目时区覆盖；缺省跟随站点时区，非法值字段级报错 |
| `draft` | 布尔，默认 `false` | 草稿只在开发环境可见 |
| `entry` | 布尔，可选 | 目录内多个 `.md` 时标记主文件 |
| `createdAt` | 字符串时间戳，可选 | 新建条目时写入一次，之后保留原值 |
| `updateCount` | 非负整数，可选 | 确有 diff 的保存时 +1，缺失按 0 |

各集合扩展字段：

| 集合 | 扩展字段 |
|---|---|
| `blog` | `description`、`publishedAt`、`updatedAt`、`tags`、`slug`、`ogImage`、`ogImageAlt`、`articleDateDisplay`、`cardDateDisplay`、`dateGranularity`、`badge`、版本组（`versionGroup`/`versionLabel`/`versionName`/`versionSummary`/`versionOrder`）、系列（`series`/`seriesName`/`seriesOrder`） |
| `projects` | `subtitle`、`description`、`type`、`icon`、`image`、`slug`、`versionLabel`、`versionName`、`versionSummary`、`versionOrder`、`versions`（每项必填 `label` 与 `date`） |
| `bits` | `title`、`description`、`tags`、`slug`、`images`（每项 `src` 必填）、`author`（`name`、`avatar` 可选） |
| `devlog` | `title`、`project`、`projectSlug`、`kind`、`description` |
| `about` | 使用 `z.looseObject({})` 不校验字段，正文固定读取 `content/about/index.md` |

- `timezone` 在 `blog`、`projects`、`bits`、`devlog` 生效；`about` 为固定单页，无条目时区。
- 非法 `timezone` 报错文案为 `timezone 必须是 IANA 时区（示例：Asia/Shanghai）`；空白串与 `null` 视为未写。
- `SUPPORTED_CONTENT_DATE_FORMATS` 支持 13 种日期写法（纯日期、无偏移时刻、带偏移绝对时刻）；无偏移写法按条目生效时区解析。
- `publishedAt`、`updatedAt` 与 `versions[].date` 按条目时区解析；`updatedAt` 不得早于发布时刻。
- 后台中文标签（发布日期、详细时间、更新日期、条目时区、分享图）定义在 `src/lib/admin-console/content-copy.ts`。

## 时区与日期口径

| 职责 | 单一实现与规则 |
|---|---|
| 站点时区 | `src/utils/site-timezone.ts` 的 `resolveSiteTimezone`：`SITE_TIMEZONE` > `src/data/settings/site.json` 的 `timezone` > `site.config.mjs` 的 `DEFAULT_SITE_TIMEZONE`（`Asia/Shanghai`） |
| 条目时区 | `src/lib/entry-timezone.ts` 的 `getEntryTimezone`（后台对应 `resolveEntryTimeZone`）：frontmatter `timezone` 优先，缺省跟随站点时区 |

- 非法 `SITE_TIMEZONE` 直接抛错；非法 `site.json` 回退默认值，并在后台提示「时区无效」。
- 文章页时刻与版本日期按条目时区展示；列表与卡片仅在带时分时用条目时区，纯日期沿用字面文本。
- 归档分组取字面 `dateText`（`src/lib/archive.ts` 的 `toDateMeta`），不跨月偏移；排序、最新版判定与 RSS 均用绝对时刻。
- `src/scripts/article-dates.ts` 仅为 `data-date-kind="datetime"` 的 `<time>` 追加生效时区短名。
- 后台站点时区控件支持 IANA 搜索与三态来源提示（`src/lib/settings/public.ts` 的 `describeSiteTimezoneControl`）。
- 条目时区仅在覆盖时写入 frontmatter；自动字段 `createdAt`/`updatedAt` 按站点时区写为 `YYYY-MM-DD HH:mm:ss`。

## Markdown 与摘要

公开页与编辑器预览共用 `src/plugins/markdown-pipeline.mjs`，插件顺序如下：

| 阶段 | 插件顺序 |
|---|---|
| remark | `remark-math` → `remark-directive` → `remark-literal-text-directives` → `remark-about-directives` → `remark-callout` → `remark-center-directive` |
| rehype | 数学边界保护 → `rehype-raw` → 关于页指令 → 内容附件链接 → 部署 base → `rehype-sanitize` → `rehype-katex` |

- `:::center` 渲染为 `<div class="md-center">`，空块输出 `md-center--empty` 与 warning；样式在 `prose.css`。
- `sanitize-schema.mjs` 将 `align` 移出通配位，仅对段落、标题、`div`、`th`、`td` 放行 `center|left|right`。
- `div` 的 `className` 仍由通配白名单放行（保留 `md-center`、`callout` 等），脚本与内联事件属性一律移除。
- `src/utils/excerpt.ts` 的 `cleanMarkdownToText` 先解码空白实体再去标签、后全量解码实体；`<!-- more -->` 决定摘要截断。
- `scripts/check-markdown-smoke.mjs` 用 `markdown-smoke.md` 断言 `.md-center` 渲染契约。

## 测试位置

| 领域 | 测试文件 |
|---|---|
| 站点与条目时区 | `tests/site-timezone.test.ts`、`tests/admin-theme-timezone.test.ts`、`tests/content-entry-timezone.test.ts` |
| 公开展示与归档 | `tests/display-date-entry-timezone.test.ts`、`tests/archive-entry-timezone.test.ts` |
| 后台时区与写盘 | `tests/admin-content-entry-timezone.test.ts`、`tests/admin-content-write-plan.test.ts`、`tests/admin-frontmatter-field-copy.test.ts` |
| Markdown 与摘要 | `tests/markdown-center-directive.test.ts`、`tests/markdown-raw-html-align.test.ts`、`tests/excerpt-entities.test.ts` |
| 文档事实台账 | `tests/docs-facts.test.ts`（对照 `tools/font-manifest.json` 与 `package.json` 校验本页，全量测试见[开发文档](../developers/development.md)） |

## 字体清单

本表数据源自 `tools/font-manifest.json`（`npm run font:build` 生成），由 `tests/docs-facts.test.ts` 自动对账（常用页估算除外）。

| 项 | 值 |
|---|---|
| base 分片 | 37 个 WOFF2，2,384,832 字节 |
| DLC 分片 | 82 个 WOFF2，21,067,748 字节 |
| 合计 | 119 个 WOFF2，23,452,580 字节 |
| base 档位 | core 3 面 444,640 字节、mid 23 面 1,582,244 字节、display 2 面 84,380 字节、meta 5 面 220,900 字节、latin 4 面 52,668 字节 |
| 源字体家族 | `noto-serif-sc`、`lxgw-wenkai-lite`、`noto-sans-sc` |
| 常用页估算 | 330.6 KB（`font:check` 输出） |
| 单个 DLC 分片上限 | 320,100 字节 |
| 生成时间 | 2026-12-16T23:10:19.815Z |

- 字体样式表位于 `src/styles/fonts.generated.css` 与 `src/styles/fonts.dlc.generated.css`。
- WOFF2 分片位于 `public/fonts/base/` 与 `public/fonts/dlc/`；修改流程见 [tasks.md](tasks.md)。

## 生成物清单

| 生成物 | 生成命令 |
|---|---|
| `src/styles/fonts.generated.css`、`src/styles/fonts.dlc.generated.css` | `npm run font:build` |
| `public/fonts/base/`、`public/fonts/dlc/` | `npm run font:build` |
| `tools/font-manifest.json`、`tools/charset-common.txt`、`tools/charset-roles.json` | `npm run font:build` |
| `tools/favicon-generated.json`、`public/images/site/generated/`、根图标与头像 | `predev` 与 `prebuild` 的 `scripts/favicon.mjs` |
| `tools/brand-images.json`、`public/og-default.png`、`src/assets/hero.png` | `node scripts/brand-images.mjs` |
| `tests/fixtures/` | `npm run test:fixtures` |
| `dist/` | `npm run build` |
| `.astro/` | `npm run dev` 与 `npm run build` 的缓存 |

- 以上文件禁止手改；需调整时修改上游输入或生成脚本，再运行对应命令。
- `tools/fonts-src/` 由 `npm run font:fetch` 拉取，已在 `.gitignore` 中忽略。
- 根路径图标接管由 `src/integrations/site-favicon.mjs` 执行，共用配置位于 `scripts/favicon-shared.mjs`。
