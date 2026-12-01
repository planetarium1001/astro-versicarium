# 常见改动入口

## 范围

本篇覆盖：常见改动的文件、注意事项与验证命令。前置：读过 [facts.md](facts.md)，能运行 `npm run check`。

## 改站点设置

- 改哪些文件
  - `src/data/settings/site.json`：标题、描述、时区、页脚、备案、社交链接、站点图标
  - `src/data/settings/shell.json`：侧栏站点名、导航
  - `src/data/settings/home.json`：首页导语与 hero
  - `src/data/settings/page.json`：列表页标题、分页、订阅源、动态默认作者
  - `src/data/settings/ui.json`：文章元信息、卡片日期、排版、条目版本、条目系列、代码显示、浮动操作列、浏览数据
- 注意
  - 八组设置与文件的对应见 [facts.md](facts.md#设置文件与八组设置)。
  - 解析与默认值在 `src/lib/settings/`（`schema.ts`/`defaults.ts`/`resolve*.ts`），`src/lib/theme-settings.ts` 只是兼容 barrel；非法值会被修补并产生诊断。
  - 站点时区按 `SITE_TIMEZONE` > `site.json` > `site.config.mjs` 默认值解析，后台主题页只读写 `site.json` 的 `timezone` 同一个键。
  - 开发环境改完刷新即可；生产构建缓存解析结果，需要重新构建。
  - 换字体、换图标源图后要重启 `npm run dev`。
- 验证
  - `npm run check`
  - `npm run dev` 后查看对应页面
- 字段说明见[主题设置](../settings.md)。

## 加一条内容

- 改哪些文件
  - 文章：`content/blog/<YYYY-MM-DD>-<SLUG>/index.md`
  - 动态：`content/bits/<YYYY-MM-DD>-<SLUG>/index.md`，或用 `npm run new:bit` 生成草稿
  - 开发日志：`content/devlog/<PROJECT>/<YYYY-MM-DD>-<SLUG>/index.md`
  - 项目：最新版 `content/projects/<SLUG>/index.md`，历史版 `content/projects/<YYYY-MM-DD>-<SLUG>/index.md`
  - 关于页：`content/about/index.md`，固定单页
- 注意
  - 目录名以 `YYYY-MM-DD` 开头，`<SLUG>` 换成地址标识，`<PROJECT>` 换成项目目录名。
  - 开发日志的 frontmatter 需要 `project`；文章可带 `versionGroup`、`versionLabel` 等版本组字段，也可带 `series`、`seriesName`、`seriesOrder` 系列字段。
  - 条目级时区用顶层 `timezone`（IANA，可选）：写了就按它解释该条无偏移日期；缺省跟随站点时区。只在需要覆盖时写，不写空值。
  - 条目主文件顺序：`index.md` → 目录内唯一 `.md` → 唯一标了 `entry: true` 的文件。
  - 图片与附件放条目目录的 `images/`、`files/`、`assets/`，不要放进 `public/`。
  - 改内容后必须重跑 `npm run font:build`，否则 `check:font-charset` 会红。
- 验证
  - `npm run check`
  - `npm run check:image-references`
  - `npm run build`
- 字段与正文写法见[内容与写作](../content.md)。

## 改时区与日期展示

- 改哪些文件
  - `src/utils/site-timezone.ts`：站点时区优先级（`SITE_TIMEZONE` > `site.json` > `site.config.mjs`），只改这一处
  - `src/utils/timezone.ts`：IANA 校验、候选清单与搜索、偏移与本地时间预览
  - `src/lib/entry-timezone.ts`：条目生效时区（`timezone` ?? 站点时区）与字段级错误文案
  - `src/content.config.ts`：schema 里先校验时区、再用生效时区解析日期
  - `src/lib/display-date.ts`、`src/layouts/ArticleLayout.astro`、`src/components/BlogCard.astro`、`src/components/EntryListItem.astro`：时刻展示
  - `src/lib/archive.ts`：归档分组继续用 `dateText`，不随条目时区漂移
  - `src/lib/admin-console/date-field.ts`、`datetime-field.ts`、`content-write-plan.ts`、`frontmatter-layout.ts`：后台控件、回显与写回
- 注意
  - 站点时区优先级只保留一份实现；浏览器端用 `astro.config.mjs` 注入的 `ASTRO_WHONO_SITE_TIMEZONE` 快照，改时区后要重启 dev server。
  - 条目时区只改「无偏移写法的解释」与「时刻展示」；归档分组、列表日期文本与排序口径的取舍见[内容模型](../developers/content.md#日期与时区解析)。
  - 后台时区控件与日期控件共用 `resolveEntryTimeZone*`，不要新增第三份回落逻辑。
- 验证
  - `npx vitest run tests/site-timezone.test.ts tests/content-entry-timezone.test.ts tests/display-date-entry-timezone.test.ts tests/archive-entry-timezone.test.ts`
  - `npx vitest run tests/admin-theme-timezone.test.ts tests/admin-content-entry-timezone.test.ts tests/admin-content-write-plan.test.ts`
  - `npm run check`

## 改 Markdown 居中、白名单与摘要

- 改哪些文件
  - `src/plugins/remark-center-directive.mjs`：`:::center` → `div.md-center`，空块提示
  - `src/plugins/markdown-pipeline.mjs`：remark/rehype 段与 `markdownFeatureContract`
  - `src/plugins/remark-callout.mjs`：非提示块名单（新增容器指令必须登记）
  - `src/plugins/sanitize-schema.mjs`：`align` 值域与 HTML 白名单
  - `src/utils/excerpt.ts`：实体解码、零宽字符清理与占位片段剔除
  - `src/styles/components/prose.css`：`.md-center` 样式
  - 编辑器：`src/components/admin/editor/markdown/insert-tools.ts`、`markdown-syntax-examples.ts`、`editor-markdown-transforms.ts`
- 注意
  - `align` 要从 `*` 通配位摘掉再按标签声明值域，否则 `hast-util-sanitize` 会回退到通配位，收紧失效。
  - `div` 的 `className` 不要声明值域，否则 `callout`、`code-block`、`md-center` 的 class 会被整条清空。
  - 摘要清洗在去标签前后分两阶段解码实体，避免 `&lt;` 先变成 `<` 后被标签正则吞掉相邻文字。
  - 公开页与编辑器预览共用同一套管线，改完两处都要看。
- 验证
  - `npx vitest run tests/markdown-center-directive.test.ts tests/markdown-raw-html-align.test.ts tests/excerpt-entities.test.ts tests/markdown-pipeline-contract.test.ts`
  - `npm run build && npm run check:markdown-smoke`

## 改样式

- 改哪些文件
  - `src/styles/global.css`：全局入口
  - `src/styles/` 下的页面样式：`home.css`、`article.css`、`bits-page.css` 等
  - `src/styles/components/`：组件样式，后台样式在其下的 `admin/`
  - `src/styles/home-critical.css`：首页 critical CSS 快照（`index.astro` 用 `?raw` 引入后仍内联）
- 注意
  - 不改 `src/styles/fonts.generated.css` 与 `src/styles/fonts.dlc.generated.css`。
  - 改首页布局要同步 `src/styles/home-critical.css` 的 critical CSS 快照。
  - 窄屏规则从 `900px` 及以下生效，桌面规则从 `901px` 起。
- 验证
  - `npm run check:home-critical-css`
  - `npm run check:layout-geometry`
  - `npm run check:touch-targets`
  - `npm run check:viewport-overflow`

## 加一个页面

- 改哪些文件
  - `src/pages/`：新增页面，路由由目录与文件名决定
  - `astro.config.mjs`：新增顶层路由时同步 `SITEMAP_ROUTE_ROOTS`
- 注意
  - `trailingSlash` 固定 `always`，页面路径以 `/` 结尾。
  - 普通页面用 `src/layouts/BaseLayout.astro`，文章类页面用 `src/layouts/ArticleLayout.astro`。
  - 站内链接用 `createWithBase()`（`src/utils/format.ts`）拼接部署 base，不手写前缀。
  - 页面需要内容数据时走 `src/lib/content.ts` 的查询函数，不直接读文件。
- 验证
  - `npm run check`
  - `npm run build`
  - `npm run check:prod-artifacts`

## 改字体

- 改哪些文件
  - `src/data/settings/ui.json` 的 `typography` 与 `fontCoverage`：四个字体角色与覆盖策略
  - `src/lib/fonts/registry.ts`：可选字体与注册
  - 生成物：`public/fonts/`、两个字体 CSS、`tools/font-manifest.json` 与字符集文件
- 注意
  - 重建用 `npm run font:build`，顺序是拉取、字符集、构建、角色、子集、再构建。
  - 字体管线需要 Python 3 与 `fonttools`、`brotli`，解释器路径用 `FONT_PYTHON` 指定。
  - CI 不运行 `font:build`，字体资产必须由维护者提交；清单数字只在 [facts.md](facts.md#字体清单) 记一份。
  - 换字体后要重启 `npm run dev` 才会生效。
- 验证
  - `npm run check:font-charset`
  - `npm run font:check`
  - `npm run font:coverage -- --strict`

## 发版

- 改哪些文件
  - `package.json`：版本号
  - `.release-please-manifest.json`：Release Please 读取的当前版本
  - `CHANGELOG.md`：变更记录
  - `docs/agents/facts.md`：主题版本、版本清单、最新变更记录三行
  - `content/projects/versicarium/index.md`：示例项目的 `versionLabel`
  - `theme.json`：站点合并基准
- 注意
  - 稳定版由 Release Please 打开发布 PR；预览候选（如 `0.1.0-rc.x`）由维护者手动写入。
  - 标签形如 `v<version>`；创建 Release 后手动运行 `release.yml` 打包模板 zip 与 `SHA256SUMS`。
  - 五处版本一致由 `npm run check:release-version` 断言，`docs/agents/facts.md` 的三行改完再跑。
  - `theme.json` 的 `commit` 是站点合并基准，发版后同步为发布提交。
- 验证
  - `SITE_URL=https://planetarium1001.github.io npm run verify`
  - `npm run check:subpath`
- 工作流与产物命名见[版本与发布](../developers/release.md)。

## 同步主题

- 改哪些文件
  - `theme.json`：合并基准提交
  - 主题代码与脚本：按远端更新
  - 站点自有路径：保留本地版本
- 注意
  - 先看变更：`npm run theme:update -- --check`。
  - 再合并：`npm run theme:update`，按文件三方合并并更新基准提交。
  - `--include-fonts` 会把字体资产纳入合并，只给主题演示站使用。
  - 站点自有路径不覆盖：`content/`、`src/data/settings/`、`public/images/`、`public/author/`、`public/fonts/`、`tools/`、`tests/fixtures/`。
  - 站点自有文件不覆盖：`README.md`、`theme.json`、`.github/workflows/pages.yml`。
  - 生成的字体样式表（`src/styles/fonts[.<分层>].generated.css`）按模式识别，与 `public/fonts/` 的分片同源，必须整套同进同出。
  - 冲突按文件报告，需要手工处理后重新运行。
- 验证
  - `npm run check`
  - `SITE_URL=https://planetarium1001.github.io npm run verify`
- 步骤与冲突处理见[主题更新](../update.md)。

## 改后台设置字段

- 改哪些文件
  - `src/lib/settings/schema.ts`、`src/lib/settings/defaults.ts`、`src/lib/settings/resolve*.ts`：类型、默认值与解析
  - `src/lib/admin-console/theme-shared/`：服务端校验（`validate.ts`）、归一化（`guards.ts`）与规范化（`canonicalize.ts`）
  - `src/components/admin/`：表单控件
  - `src/scripts/admin-console/controls.ts`：控件引用
  - `src/scripts/admin-console/form-codec/`：表单编码（入口 `index.ts`）
  - `src/pages/api/admin/settings.ts`：写入接口
- 注意
  - 服务端归一化与客户端编码要保持一致，两处都要改。
  - 保存需提交完整快照与 `revision`，过期返回 409。
  - 生产构建只读，字段只在开发环境可写，见 [rules.md](rules.md)。
  - 站点时区字段不在后台新增设置键：控件只读写 `site.json` 的 `timezone`，展示状态由 `src/lib/settings/public.ts#describeSiteTimezoneControl` 统一给出。
- 验证
  - `npm run check`
  - `npm test`
  - `npm run dev` 下保存一次，确认回写
- 实现细节见[后台实现](../developers/admin.md)。
