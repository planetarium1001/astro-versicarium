# 基本事实台账

## 范围

本篇覆盖：版本与环境、命令表、`check` 与 `verify` 链路、环境变量、后台路由、设置文件、内容集合与字段、时区与日期口径、Markdown 与摘要、测试位置、字体清单、生成物。前置：仓库已检出，能读 `package.json`、`src/content.config.ts` 与 `tools/font-manifest.json`。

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

- 版本号在五处一致：`package.json`、`.release-please-manifest.json`、`CHANGELOG.md` 最新段、本文件的三行、`content/projects/versicarium/index.md` 的 `versionLabel`。`npm run check:release-version` 断言这五处，口径见[开发文档](../developers/release.md)。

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
| `npm run check:font-charset` | 字符集基线 |
| `npm run check:font-surface` | 角色字符集 × family/weight 段覆盖断言 |
| `npm run check:doc-contracts` | 文档行为契约 |
| `npm run check:import-boundary` | 公开/后台 import 边界（Layer 1 ≤300 行 + 完整闭包 ≤2,600） |
| `npm run check:doc-citations` | 文档引用守卫：禁止 README/docs 里易漂移的 `文件:行号` 引用 |
| `npm run check:admin-console-style` | 后台控制台样式 token 化与负向自检 |
| `npm run check:ci-contract` | 字体/安全 CI 工作流契约（离线断言，13 条自检） |
| `npm run check:font-incremental` | 字体增量短路（热跑 <10s、117 面不变、不启动 font_ops） |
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

- `npm run check` 链：`astro check`、`check:svelte`、`check:svelte-bindings`、`check:admin-content-source-boundary`、`check:admin-editor-emoji-boundary`、`check:home-critical-css`、`check:image-references`、`check:font-charset`、`font:check`、`check:font-surface`、`check:doc-contracts`、`check:import-boundary`、`check:admin-console-style`、`check:ci-contract`、`check:font-incremental`、`check:release-version`、`check:content-corpus`。
- `check:csp` 与 `check:doc-citations` 不在 `npm run check` 链内：前者依赖构建产物，后者在文档收口时单独跑。
- `theme:update` 支持 `--check` 与 `--include-fonts`；`font:coverage` 支持 `--strict`。
- `font:build` 支持 `--skip-fetch`、`--skip-build`、`--skip-final-build`；`font:subset` 支持 `--plan-only`、`--from-result`、`--force`、`--preflight-only`（只读诊断，不删不写）。
- `npm run check:perf-budget` 只读 `dist/` 做体积与资源预算断言，需先 `SITE_URL=<SITE-URL> npm run build`，不在 `verify` 链内。
- `check:doc-contracts` 只校验跨版本容易漂移的行为契约：`docs/admin.md` 的 9 条契约与 `CHANGELOG.md` 最新一段的 5 个 needle（合计 10 条契约）。0.2.6 的 needle 是 `站点时区`、`条目时区`、`:::center`、`摘要实体`、`内容重写`。needle 清单以 `scripts/check-doc-contracts.mjs` 的 `CONTRACTS` 为准。
- 脚本定义与门禁说明见[开发文档](../developers/development.md)。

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

- `npm run ci` 等同 `npm run verify`。
- `check:subpath` 只在 CI 与手动运行，不在 `verify` 内。
- 第 4 步会改写 `tests/fixtures/` 快照，属于预期行为。
- `verify` 需要非空 `SITE_URL`，否则产物守卫会因缺少 sitemap 失败。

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

- `ASTRO_WHONO_S3_*` 共 9 个：`ASTRO_WHONO_S3_ENDPOINT`、`ASTRO_WHONO_S3_REGION`、`ASTRO_WHONO_S3_BUCKET`、`ASTRO_WHONO_S3_ACCESS_KEY_ID`、`ASTRO_WHONO_S3_SECRET_ACCESS_KEY`、`ASTRO_WHONO_S3_SESSION_TOKEN`、`ASTRO_WHONO_S3_PUBLIC_BASE_URL`、`ASTRO_WHONO_S3_PREFIX`、`ASTRO_WHONO_S3_FORCE_PATH_STYLE`。
- `astro.config.mjs` 在配置期把站点时区快照注入浏览器端 `import.meta.env.ASTRO_WHONO_SITE_TIMEZONE`，值同样按 `SITE_TIMEZONE` > `site.json` > 默认值解析；改时区后要重启 dev server。
- `SITE_URL` 与 `ASTRO_VERSICARIUM_BASE_PATH` 的用法见[部署](../deploy.md)。
- Git Bash 下的子目录写法见[常见问题](../faq.md)。

## 后台路由

五个页面定义在 `src/lib/admin-console/routes.ts` 的 `ADMIN_ROUTES`。

| 侧栏名称 | 路由 | 作用 |
|---|---|---|
| 概览 | `/admin/` | 后台首页 |
| 主题 | `/admin/theme/` | 主题设置 |
| 写作 | `/admin/content/` | 内容管理 |
| 资源 | `/admin/resources/` | 图片与附件管理 |
| 快照 | `/admin/data/` | 设置导入导出 |

- 只在开发环境可写，由 `import.meta.env.DEV` 门禁；生产构建只渲染只读提示。
- 生产构建不输出控制台根节点与 bootstrap 数据，`/api/admin/*` 只返回 404 占位。
- `/admin/images` 由 `astro.config.mjs` 的 `redirects` 指向 `admin/resources/`。
- 资源页是单页工作区，实现是 `src/scripts/admin-resources/index.ts`。
- 后台只有这五个页面，没有图片浏览器、媒体控制台或附件控制台。
- 页面与接口边界见[后台使用](../admin.md)，接口分组与写入流程见[后台实现](../developers/admin.md)。

## 设置文件与八组设置

| 文件 | 设置组 |
|---|---|
| `src/data/settings/site.json` | 站点设置 |
| `src/data/settings/shell.json` | 侧栏设置 |
| `src/data/settings/home.json` | 首页设置 |
| `src/data/settings/page.json` | 内页设置 |
| `src/data/settings/ui.json` | 条目版本、条目系列、代码显示、排版字体 |

- 八组依次为：站点设置、侧栏设置、首页设置、内页设置、条目版本、条目系列、代码显示、排版字体。
- 文件组映射在 `src/lib/settings/schema.ts` 的 `SETTINGS_FILE_GROUPS` 与 `SETTINGS_RELATIVE_PATHS`。
- 解析与默认值在 `src/lib/settings/`（`schema.ts`/`defaults.ts`/`resolve*.ts`；`src/lib/theme-settings.ts` 是兼容 barrel）；字段说明见[主题设置](../settings.md)。
- 站点时区是 `site.json` 的 `timezone` 字段，后台主题页写入同一个键；生效值仍按 `SITE_TIMEZONE` > `site.json` > `site.config.mjs` 的默认值解析。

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

- `timezone` 在 `blog`、`projects`、`bits`、`devlog` 四个集合生效；`about` 是固定单页，没有条目时区。
- 非法 `timezone` 只报 `timezone` 字段并停止解析日期，报错文案是 `timezone 必须是 IANA 时区（示例：Asia/Shanghai）`；空白串与 `null` 视为未写。
- 日期写法由 `src/utils/date-only.ts` 的 `SUPPORTED_CONTENT_DATE_FORMATS` 列出（13 种），归为三类：纯日期、无偏移日期时间、带 `Z` 或 `±HH:mm` 的绝对时刻。无偏移写法按条目生效时区解释。
- `publishedAt` / `updatedAt`（`blog`）与 `versions[].date`（`projects`）同样按条目生效时区解析；`updatedAt` 不得早于 `date` 与 `publishedAt` 中较晚者，比较用解析后的绝对时刻。
- `blog` 另有 `description`、`publishedAt`、`updatedAt`、`tags`、`slug`、`ogImage`、`ogImageAlt`、`articleDateDisplay`、`cardDateDisplay`、`dateGranularity`、`badge`，以及版本组字段（`versionGroup`、`versionLabel`、`versionName`、`versionSummary`、`versionOrder`）与内容系列字段（`series`、`seriesName`、`seriesOrder`）。
- `projects` 另有 `subtitle`、`description`、`type`、`icon`、`image`、`slug`、`versionLabel`、`versionName`、`versionSummary`、`versionOrder`、`versions`（历史版本数组，每项必填 `label` 与 `date`）。
- `bits` 另有 `title`、`description`、`tags`、`slug`、`images`（每项 `src` 必填）、`author`（`name`、`avatar` 可选）。
- `devlog` 另有 `title`、`project`、`projectSlug`、`kind`、`description`。
- `about` 用 `z.looseObject({})`，不校验字段；正文只读 `content/about/index.md`。
- 后台字段中文名：`date` 发布日期、`publishedAt` 详细时间、`updatedAt` 更新日期、`timezone` 条目时区、`ogImage` 分享图，定义在 `src/lib/admin-console/content-copy.ts`。

## 时区与日期口径

站点时区优先级只有 `src/utils/site-timezone.ts#resolveSiteTimezone` 一份实现：`SITE_TIMEZONE` > `src/data/settings/site.json` 的 `timezone` > `site.config.mjs` 的 `DEFAULT_SITE_TIMEZONE`（`Asia/Shanghai`）。

- 非空且非法的 `SITE_TIMEZONE` 直接抛错；非法的 `site.json` 值回退默认值，后台在站点设置里给出「时区无效」。
- 条目生效时区由 `src/lib/entry-timezone.ts#getEntryTimezone` 给出：合法的 frontmatter `timezone` 优先，否则跟随站点时区；后台对应 `src/lib/admin-console/date-field.ts#resolveEntryTimeZone`。
- 展示口径：文章页的时间、更新于与版本日期用条目生效时区（`src/layouts/ArticleLayout.astro` → `resolveArticleDateItems({ timeZone })`）；列表与卡片只在显示时分时用条目时区，只显示日期时沿用 frontmatter 日期文本。
- 归档：分组键与行日期文本取 schema 的 `dateText`（`src/lib/archive.ts#toDateMeta`），条目时区不会把条目挪到相邻月份；归档行排序用绝对时刻。
- 排序与最新版判定：跨条目排序、版本组最新版都按解析后的 `Date` 绝对时刻（`src/lib/content.ts`）。
- RSS：`pubDate` 取 `publishedAt ?? date` 的绝对时刻（`src/pages/blog/rss.xml.js`）。
- 浏览器端后缀：`src/scripts/article-dates.ts` 只给 `data-date-kind="datetime"` 的 `<time>` 追加生效时区短名；`data-site-timezone` 属性名沿用历史命名，值是条目生效时区。
- 后台：站点设置控件可搜索 IANA、显示来源徽标与「当前：YYYY-MM-DD HH:mm（UTC±H）」预览，`SITE_TIMEZONE` 覆盖时输入只读；条目时区控件在「时间」组，覆盖时才写 frontmatter，切回跟随站点时删除；列表日期标签、总览日期与发布回执的「此刻」按条目时区，自动时间字段 `createdAt`/`updatedAt` 由写盘计划按站点时区写成 `YYYY-MM-DD HH:mm:ss`。
- 后台站点设置控件文案与来源三态由 `src/lib/settings/public.ts#describeSiteTimezoneControl` 统一给出（`env` / `new` / `default`）。

## Markdown 与摘要

- 公开页与编辑器预览共用 `src/plugins/markdown-pipeline.mjs`：remark 段顺序为 `remark-math`、`remark-directive`、`remark-literal-text-directives`、`remark-about-directives`、`remark-callout`、`remark-center-directive`；rehype 段为数学边界保护、`rehype-raw`、关于页指令、内容附件链接、部署 base、`rehype-sanitize`、`rehype-katex`。
- 居中：`:::center` 容器指令渲染为 `<div class="md-center">`，块内 Markdown 正常解析；空块渲染 `md-center--empty` 与可读提示，并写一条构建/预览 warning。样式在 `src/styles/components/prose.css`；编辑器插入工具与语法示例各有一条「居中块」。
- `align` 兼容：`src/plugins/sanitize-schema.mjs` 把 `align` 从 `*` 通配位摘掉，按标签声明值域 `center|left|right`（`p`、`h1`–`h6`、`div`，另外 `th`/`td` 供 GFM 表格）；`div` 的 `className` 仍由通配白名单放行（`md-center`、`callout`、`code-block` 等）；脚本与事件属性仍被移除。
- 摘要与纯文本：`src/utils/excerpt.ts#cleanMarkdownToText` 先去标签前解码空白/零宽实体、去标签后全量解码命名与数字实体（两遍），删除零宽字符，丢弃只剩标点的占位片段；`deriveMarkdownText` 同时产出 `plainText` 与 `excerptText`，`<!-- more -->` 单独一行决定摘要截断。列表摘要、归档摘要与后台预览共用这一份实现。
- 构建冒烟：`scripts/check-markdown-smoke.mjs` 的 `Center check` 断言 `.md-center`、块内 Markdown、不被 callout 改写、正常内容不出现 `md-center--empty`；fixture 在 `src/test-fixtures/markdown-smoke.md`。

## 测试位置

- 站点时区：`tests/site-timezone.test.ts`、`tests/admin-theme-timezone.test.ts`。
- 条目时区契约：`tests/content-entry-timezone.test.ts`。
- 公开端展示与归档：`tests/display-date-entry-timezone.test.ts`、`tests/archive-entry-timezone.test.ts`。
- 编辑器时区、字段文案与写盘计划：`tests/admin-content-entry-timezone.test.ts`、`tests/admin-content-write-plan.test.ts`、`tests/admin-frontmatter-field-copy.test.ts`。
- Markdown 与摘要：`tests/markdown-center-directive.test.ts`、`tests/markdown-raw-html-align.test.ts`、`tests/excerpt-entities.test.ts`。
- 文档事实：`tests/docs-facts.test.ts` 校验本文件与 `tools/font-manifest.json`、`package.json` 的版本与命令链是否一致。
- 测试组织与全量命令见[开发文档](../developers/development.md)。

## 字体清单

数字来自 `tools/font-manifest.json` 的 `summary`、`byTier` 与 `generatedAt`，由 `npm run font:build` 生成；重建后以 manifest 为准，`npm test` 的 `tests/docs-facts.test.ts` 会校验本表与 manifest 逐项一致（常用页估算来自 `font:check` 输出，不在这条门禁里）。

| 项 | 值 |
|---|---|
| base 分片 | 35 个 WOFF2，2,363,108 字节 |
| DLC 分片 | 82 个 WOFF2，21,081,360 字节 |
| 合计 | 117 个 WOFF2，23,444,468 字节 |
| base 档位 | core 3 面 447,200 字节、mid 23 面 1,623,608 字节、display 2 面 78,216 字节、meta 3 面 161,528 字节、latin 4 面 52,556 字节 |
| 源字体家族 | `noto-serif-sc`、`lxgw-wenkai-lite`、`noto-sans-sc` |
| 常用页估算 | 333.7 KB（341,716 字节，`font:check` 输出） |
| 单个 DLC 分片上限 | 319,716 字节 |
| 生成时间 | 2026-12-02T08:03:50.774Z |

- 字体 CSS 为 `src/styles/fonts.generated.css` 与 `src/styles/fonts.dlc.generated.css`。
- 字体文件在 `public/fonts/base/` 与 `public/fonts/dlc/`。
- 改字体的步骤见 [tasks.md](tasks.md)。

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

- 以上文件不手改；需要调整时改输入或脚本，再运行对应命令。
- `tools/fonts-src/` 由 `npm run font:fetch` 生成，已在 `.gitignore` 中忽略。
- 根路径图标接管由 `src/integrations/site-favicon.mjs` 在构建与开发服务器执行，共享的默认路径与接管计划在 `scripts/favicon-shared.mjs`。
