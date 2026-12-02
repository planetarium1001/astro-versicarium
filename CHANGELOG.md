# Changelog

本文件记录面向模板使用者的公共变更。版本号遵循 Semantic Versioning 的 `0.y.z` 方案，日期使用 `YYYY-MM-DD`。

## [Unreleased]

暂无未发布变更。

## [0.2.6] - 2026-12-01

时区从写死的常量变成「站点默认 + 条目覆盖」两层设计，Markdown 补上居中的正式写法与摘要清洗；模板站与 demo 站的内容、项目图、文档与截图整体重写。公开端信息架构、`--accent`、版式与既有真实契约（44px 热区、1px 线档、组头与行标题不同号不同重、三态排序、草稿可见性）不变。

### Added

- **站点时区选择器**：后台主题「站点设置」里的时区从纯文本升级为可搜索 IANA 选择器（常用项置顶、当前偏移与站点本地时间预览、来源徽标）。优先级仍是 `SITE_TIMEZONE` > `site.json` > `site.config.mjs`；环境变量覆盖时输入框只读并说明改完要重启。
- **条目时区**：blog / projects / bits / devlog 的 frontmatter 新增可选 `timezone`（IANA）。写了就按条目时区解释无偏移的日期写法，`Z` 与 `±HH:mm` 仍是绝对时刻；缺省跟随站点时区。schema 先校验时区再解析日期，非法值只报 `timezone` 字段。
- **信息弹窗时区调整**：时间组新增「条目时区」选择器（跟随站点 / 指定时区），日期、详细时间、更新日期与「今天/现在」快捷按生效时区解释与回显；源文件路径旁显示只读「生效时区 Asia/Shanghai（UTC+8）」徽标。保存只在覆盖时写 `timezone`，切回跟随站点删除该键，未改动保存零 diff；bits 的时间条也按条目时区解释与取「此刻」。
- **Markdown 居中**：新增 `:::center` 容器指令（公开端与编辑器预览共用同一管线，块内 Markdown 正常解析；空块给可见提示而不是空 div）。GitHub 风格的 `align` 收进白名单，值域只留 `center|left|right`（p / h1–h6 / div，另放行 th / td 供表格对齐），脚本与事件属性继续被剥离。编辑器工具条与插入菜单新增「居中块」，可选中行包一层、再按一次解开。
- **摘要清洗**：`cleanMarkdownToText` 去标签前后解码命名/数字实体（`&emsp;`、`&thinsp;`、`&nbsp;` 等转空白），删除零宽与不可见字符，合并空白后丢弃只剩标点的占位片段；`plainText` 与 `excerptText` 同源，列表摘要、归档摘要与后台预览不再漏出实体。

### Changed

- **字段文案**：日期相关字段统一为「发布日期 / 详细时间 / 更新日期 / 条目时区」，说明改成人类口径（无时区按条目时区解释、带偏移按绝对时刻）；悬停提示、`aria-describedby` 与字段级校验错误同源。分享图未设置提示只留「未设置分享图」。
- **内容重写（清空重来）**：模板站与 demo 站旧内容全部删除，各重写一套新内容（两站合计的日期覆盖 2026-10 至 2026-12）。模板站：9 篇文章、4 条动态、3 条开发日志、1 个项目与关于页；demo 站：9 篇文章、5 条动态、4 条开发日志、1 个项目与关于页。文章演示站点时区与条目时区、`:::center` 与 `align`、摘要实体清洗；两站不再保留文章版本组演示；内容系列改成三篇一组（模板站「主题定制手记」讲定制，demo 站「用这个主题做站」按认识→上手→改样子串起三篇），把系列字段、阅读次序与公开端的「系列名 N/M」走一遍。
- **项目图与截图**：项目卡图与分享图由当前品牌资产（`public/og-default.png`）重采样生成；docs 12 张截图按 0.2.6 生产构建重拍（首页 / 文章 / 归档 / 后台 / 项目弹窗 × 亮暗 + 两张移动端），新增可重跑的 `scripts/capture-docs-images.mjs`。
- **文档重写**：README 整篇替换；docs 使用文档 8 篇、开发文档 10 篇、Agent 文档 5 篇重写，记录时区优先级、条目时区、`:::center`、摘要清洗与新门禁；demo 分支 README 重写。`check-doc-contracts` 的 needles 随文案更新。
- **字体**：按 0.2.6 的新内容重建分片（117 面；base 35 面 / 2.25 MB，DLC 82 面 / 20.11 MB）；`tools/charset-*`、`tools/font-manifest.json` 与生成 CSS 同步。
- **门禁与测试**：新增条目时区、居中指令、`align` 白名单、摘要实体、字段文案五组测试；`check-markdown-smoke` 增加 `.md-center` 断言；`check-release-version` 的内容事实源改为单版本项目卡（示例内容不再保留文章版本标签）。
- **demo 分支**：用本地 `theme:update --include-fonts` 三方合并同步到 0.2.6，站点自有 `content/`、`src/data/settings/`、`public/images/`、`README.md` 与 `theme.json` 保留，字体按 demo 内容重建。

### Fixed

- 项目版本与 `projects-dialog` 的仓库内容契约测试不再依赖示例内容里必须存在多版本文档；历史目录回落与排序由 `project-routing` 夹具锁住。
- 字体 surface 的内容断言改为读取真实内容当前标题，内容整批替换后不再误报。
- 编辑器 `FrontmatterSidebar` 的时区控件与 `BitsPublishStrip` 的「此刻」取值统一按条目生效时区，避免手写 `timezone` 的条目出现时刻偏移。

## [0.2.5] - 2026-12-01

修复 0.2.3 本地验收发现的 5 类 UI/bug（P0 编辑器回归 + 字体/系列/弹窗/资源页），另修列表排序覆盖与字体管线字节确定性。公开端信息架构、`--accent`、版式与既有真实契约（44px 热区、1px 线档、组头与行标题不同号不同重、三态排序、草稿可见性）不变。

### Fixed

- **编辑器水合（P0）**：0.2.3 编辑器共享控制器重构漏改 3 个自由变量（`focusBodyEditor`、`editorAdapter`、`issues`），DEV 27 个编辑页中 25 个空白；修复后 27/27 水合、0 `ReferenceError`、`?panel=info` 深链恢复（blog 22 / projects 9 / devlog 6 字段）。「跳到正文」逻辑收敛为控制器单一实现。
- **字体覆盖**：`display` 角色字符集并入 content 的标题/小标题/粗体（跳过代码围栏与行内代码），重建字体后 dev 预览的 600/700 字重不再回退系统 Songti SC；生产已发布页面行为不变。display 面 1→2 个分片（59,556→67,512 字节），`noto-serif-sc/600` 的 DLC 分片按 base 覆盖扩大重切，其余 97 面字节不变。字体管线把 `head.modified` 固定为构建基线并在 `manifest.inputs` 记录 `fontOps`，保证输入不变时重建字节稳定（本次仅 serif-600 的 20 个分片按设计重切）。
- **系列模块标题可点**：内容系列折叠带与 `?series=` 系列视图的成员行标题改为编辑链接（复用列表行同一枚 `<a class="admin-content-row-title">`）；`?order=manual` 排序模式保持纯文本，拖拽、位次与脏状态拦截不变。
- **修改信息弹窗悬停闪烁**：①ⓘ 帮助按钮补 24×24/触摸端 44×44 命中覆盖层并加 240ms 驻留延迟（指针沿 16px 边缘抖动不再 146 次/2s 闪现）；②字段 label 盒宽收敛，`<label for>` 改 `<span>` + `aria-labelledby`，悬停标签文字不再点亮 29px 外控件、点 label 行尾不再打开日期浮层；③日期/时间浮层打开后跟随滚动/resize 重定位并按实测高度定位，不再悬在无关字段上；④触摸端不再常驻 hover 提示。
- **资源页系统元数据**：集合根目录的 `_` 前缀文件（`_order.json` 等）不再出现在资源列表、目录树、筛选计数与详情；批量删除/移动/重命名接口拒绝这类文件，避免误删排序与置顶元数据。
- **列表排序**：`?sort=title` / `?sort=recent` 不再被置顶同步改回手工顺序；非 manual 排序下置顶控件隐藏并提示先切回默认顺序，`?order=manual` 与置顶写盘语义保持。
- **资源页弹窗**：详情/上传/导入/重命名/移动/删除确认统一为 `.admin-modal`，替换 `window.prompt/confirm`；非法文件名前端拦截、删除确认含文件名、孤儿禁用「导出条目」；修复 0.2.3 拆模块后 `dialogs.ts` 捕获 stale state 导致「已选目录仍提示请先选择」的回归。

### Changed

- **资源页重设计**：布局/工具条/目录树/列表/卡片/空态/分页/筛选对齐后台列表视觉规范——字号只 11/12/13、列表行 40px、行间 1px 虚线、面板/控件用共享 token、焦点环 `--admin-focus-ring`、断点 900/560/444、触摸端 44px、深色徽标对比度 ≥4.5:1；去掉定高与嵌套滚动。`resources.css` 改为 DEV-only 加载，生产 `admin/resources/index.html` 不再多链 24KB 后台 CSS。
- **门禁**：`npm run check` 新增 `check:svelte-bindings`、`check:font-surface`、`check:admin-console-style` 三段；`npm run verify` 新增 `test:islands`（编辑器岛渲染级水合测试）；`check:touch-targets` 扩到弹窗小图标与资源页目标；`check:prod-artifacts` 增加资源页 CSS 边界断言。
- **测试**：新增 `tests/admin-editor-island-hydration.test.ts`、`tests/vitest.islands.config.ts`、`tests/font-surface.test.ts`、`tests/date-field-position.test.ts`、`tests/admin-frontmatter-hover-contract.test.ts`、`tests/admin-media-system-files.test.ts`、`tests/admin-content-sort-pin.test.ts`、`tests/admin-resource-a11y.test.ts`、`tests/admin-resource-dialogs.test.ts` 等。
- **文档**：`docs/admin.md`、`docs/developers/admin.md`、`docs/developers/development.md`、`docs/developers/architecture.md`、`docs/agents/facts.md` 同步资源页规范、系统元数据语义、新门禁与字体清单（117 面）。

## [0.2.3] - 2026-12-01

结构债收口：修完 0.2.2 深度审计记录的 16 项 P1（14 项结构债 + P2 提升项 REUSE-04 + P1-3 依赖安全债 SEC-02）。公开端信息架构、`--accent`、版式与既有真实契约（44px 热区、1px 线档、组头与行标题不同号不同重、三态排序、草稿可见性）均不变。

### Added

- **公开/后台边界门禁**：新增 `src/lib/public-chrome/` 中性层与 `npm run check:import-boundary`（TypeScript AST 解析 import 图）。Layer 1 公开 UI 闭包的 admin 模块由 2,609 行降到 291 行（≤300），完整闭包 2,631→2,499（≤2,600 防增长）；带负向样例自检。
- **字体增量短路**：`font:subset` 输入未变时命中缓存、不重写产物、不启动 font_ops 子集管线，热跑 <1s（全量基线 226.7s）；`npm run check:font-incremental` 做机械判定，`--force` 强制重建、`--preflight-only` 只读诊断。
- **字体 CI 可复核**：新增 `.github/workflows/font.yml`（`workflow_dispatch` + PR `font-rebuild` label）对重建产物做 `git add -N` + `git diff --exit-code`（覆盖 `public/fonts/**`、两份 generated CSS、`tools/charset-*`），清单一致性交给 `npm run font:check`；`npm run check:ci-contract` 离线断言工作流契约（13 条自检）。
- **依赖安全门禁**：新增 `tests/dependency-baseline.test.ts`（版本下限离线基线）、`.github/workflows/security.yml`（每周一 03:30 + 手动跑 `npm run audit:prod`）与 `.github/dependabot.yml`；依赖与工具链基线见 [docs/developers/dependencies.md](docs/developers/dependencies.md)。

### Changed

- **结构拆分（行为等价）**：`theme-settings.ts` 2,519 行 → 69 行同名 barrel + `src/lib/settings/` 分层（schema/read/public/editor/resolve*，7 条 type 环清零）；`order-mode.ts` 2,907 行 → 12 个模块（2,011 行单闭包 → 13 行装配，57 个导出名与 `?url` 入口不变）；`admin-resources/index.ts` 1,344→117 行并导出 `initResources(root, deps)`；后台三编辑器 2,743→1,850 行共享保存/预览控制器；23 个 admin endpoint 的 404/DEV 守卫/JSON 脚手架收敛到 `src/middleware.ts` + `admin-api.ts`。
- **主题设置单一来源**：读路径不再自建 `NAV_IDS`/`EMAIL_RE`/`GITHUB_HOSTS`/`X_HOSTS`/`SOCIAL_CUSTOM_LIMIT` 与 `as*` 模式判定，改为复用 theme-shared guards/schema；`getThemeSettings()` 拆成可注入 reader 的 IO 层与纯解析层，缓存开关作工厂参数；`getThemeSettingsRevision()` 去掉默认参数 IO。
- **首页 critical CSS 单一来源**：745 行内联快照外移 `src/styles/home-critical.css`（`?raw` 引入后仍内联，首页内联样式 +0.62% ≤1%），守护从 13 点扩到「快照声明集 ⊆ global ∪ layout」全量（365 条声明 / 41 条白名单），`index.astro` 889→148 行。
- **依赖升级（P1-3 / SEC-02）**：astro ^7.4.13、@lucide/astro ^1.84.0、@astrojs/sitemap ^3.7.6、@astrojs/markdown-remark ^7.3.10、@astrojs/svelte ^9.1.6、@astrojs/check ^0.9.12、sharp ^0.35.6、svelte ^5.59.2、vitest ^4.1.12；overrides 增补 undici/fast-uri/fast-xml-parser/devalue/svgo/source-map-js/smol-toml/zod/ajv 并删除死 rollup pin。生产依赖 `npm audit --omit=dev` 由 22 项（2 critical / 18 high）降到 0；全量 audit 仅 4 项 dev-only low（KaTeX 链，书面豁免）。`@lucide/astro` 1.84 的图标改名已随迁。
- **字体工具链对齐**：`requirements.txt` 锁 fonttools 4.67.0 / brotli 1.2.0（与已提交 116 面产物的实际生成版本同源）。
- `npm run check` 链新增 `check:import-boundary`、`check:ci-contract`、`check:font-incremental` 三段；`package.json` 脚本 37→40。

### Fixed

- 后台主题「条目系列/字体覆盖」等设置的校验聚焦映射改为表驱动，读路径/校验路径两套归一化合并为单一来源，新增 parity 测试。
- 测试行为化：`readModuleDir` 用户 8→0，order-ui / admin-resource 的源码文本断言改为注入假 DOM/deps 的行为断言；`docs/**` 按新分层与新门禁同步。

## [0.2.2] - 2026-11-30

一次可复核的质量收口：7 维加权审计与 12 路并行深度审计、P0/P1 修复、README 与 `docs/**` 全量重写、示例内容文案重写、历史缓存清理。没有公开端信息架构、`--accent` 与版式变化。

### Added

- **性能预算门禁**：新增 `scripts/check-perf-budget.mjs` 与 `npm run check:perf-budget`，只读 `dist/` 断言 HTML / JS / CSS / 字体 / 资源槽位 / 整体体积，`dist` 缺失或陈旧时给出明确提示并非 0 退出。阈值按 0.2.1 实测基线加余量，默认不并入 `verify`，先观察一轮。
- **sitemap 过滤抽成可测模块**：`src/lib/sitemap-blog-filter.mjs` 承载「只保留最新版博客 URL」的过滤逻辑，`astro.config.mjs` 的构建钩子改调它，配套单测覆盖 `base === '/'` 与子路径部署两种形态。
- **字体管线可复现**：新增 `requirements.txt` 锁定 `fonttools` / `brotli` 版本；`font:subset` 把工具链版本写进 `manifest.inputs`，`font:check` 对版本变化报错、对元数据缺失只警告。
- 公开 JSON 索引补部署 base：`/blog/index.json`、`/archive/index.json` 的 `href` / `latestHref` 在子路径部署时带前缀，此前只有 HTML 链接是正确口径。

### Changed

- **README 与 `docs/**` 全量重写**：1 篇 README + 22 篇文档；命令、路径、配置键、字体数字与生成物逐条对照代码核实，补 0.2.1 已交付的列表视觉、排序入口收敛与品牌图链路，并记录 `check:doc-contracts` 缺失的命令行。
- **示例内容文案重写**：`content/**` 的 22 个条目统一语气与事实口径；示例项目与「主题介绍」版本组的版本号同步到当前版本；集合结构、字段语义与公开地址未变。字体分片随新字符集重建。
- **列表排序入口收敛（0.2.1 起）**：只保留「默认顺序 / 发布日期 / 标题」三态与系列成员的拖动＋保存；「调整系列顺序 / 撤销 / 保存系列顺序」已整组移除，`content/blog/_series-order.json` 不再读写。
- **子路径部署守卫**：`scripts/check-deployment-base.mjs` 新增「缺部署 base 的站内 URL」检测（HTML `href` / `src` / `srcset`、JSON 字符串、CSS `url()`），修掉此前 `base=/astro-versicarium/` 构建里 18 条链接漏检、门禁仍判 OK 的问题。
- **文章页目录入场不再改布局**：目录列从第一帧就是最终宽度，入场只做淡入与把手形变，不再用「先收起再展开」的列宽过渡（消除首屏布局位移）；点击收起 / 展开与阅读模式过渡不变。
- **DLC 字体按需加载**：`ui.fontCoverage = 'full'` 时不再无条件加载 `fonts.dlc.generated.css`——构建期按内容字符集判断，当前示例内容不需要任何 DLC 分片，因此不输出该样式表（每页少约 138 KB / gzip 41 KB 首屏 CSS）；将来内容出现生僻字时才输出，且不加 `rel=preload`。
- **媒体 / 图片改名只改自己的条目**：裸相对引用（`images/x.png`）的批量替换收敛到来源条目作用域，命中其它条目的同名引用时跳过并在结果里回报 `skipped` / `skippedReferences`，不再跨条目改坏图片引用。
- **后台写盘行为收紧**：媒体 / 图片改名进入与内容保存同一把写锁并事务化（失败回滚）；`images/rename` 补同源与 JSON 写校验（415 / 403 / 400）；`projects` / `devlog` 保存改为按站点时区写回日期原文，时间点未变时不再重写 `date`、不再无意义刷新 `updatedAt` / `updateCount`；`SITE_TIMEZONE` 在编辑器与浏览器快照侧同样生效。
- **次要文字与标签色达到 WCAG AA**：`--faint` 两套主题的对比度从 2.50:1 / 3.67:1 提到 5.31:1 / 5.74:1，标签色 `#d34` 改用 `var(--accent)`；主导航补 `<nav aria-label="站点导航">` landmark（视觉不变）。

### Fixed

- **子路径部署下 sitemap 丢光全部博客 URL**：sitemap 过滤钩子用「剥掉 base 的路径」去比对「已补 base 的 `/blog/index.json` href」，永远不命中，把每条 `/blog/<slug>/` 当旧版本删掉。现在两侧统一到无 base 站点路径后比对（实测 `base=/astro-versicarium/`：修复前 sitemap 里 0 条博客 URL，修复后 7 条最新版全部保留、仅删 dated 别名）。
- **字体覆盖门禁的构建时刻漂移**：admin 概览的 `Last Build` 把构建墙钟渲进页面文本并采样进 meta 角色，字符集随「小时 / 分钟」里的数字漂移，`npm run verify` 的 `font:coverage --strict` 因此间歇性报「meta 新增 1 字: 7」。现在该时刻节点带 `data-font-role-clock`，采样时把数字归一为 0–9 全集，快照不再随构建时刻变化。
- **公开 JSON 索引在子路径部署下指向域名根**：`/blog/index.json`、`/archive/index.json` 的站内 `href` 缺少部署 base，下游消费方会拿到错误链接。
- **归档页内联 JSON 可被标签文案突破**：`<script type="application/json">` 的内容改为经 `escapeInlineJson` 序列化（`<`、`>`、`&`、U+2028/2029 转成 `\uXXXX`），标签里写 `</script>` 或 `<!--` 不再能提前闭合脚本块；现有内容输出逐字节不变。
- **frontmatter 切分不再 fail-open**：BOM、混合行尾、关闭标记无尾换行三种边界不再把整篇判成「无 frontmatter」或写出 `---正文`；写回保留原文行尾，并在写回前做「还能切回来 + 正文逐字节保留 + YAML 合法」的自校验，不满足即拒绝写入。
- **多文件写盘事务回滚不再丢文件**：备份清理移出提交 `try` 并用 `allSettled`；回滚只对「备份仍存在」的操作删新文件，避免「备份已删 + 新文件被删 → 新旧两版都没了」。
- **集合清单读取失败不再伪装成空集合**：`listAdminCollectionSourceFiles` 不再吞异常返回 `[]`；否则后台列表会静默变空，保存顺序时把 `_order.json` 的置顶与手排次序清空。
- **`_order.json` 坏 schema 真正回退日期序**：`schema` 不匹配、顶层字段类型错误或 JSON 坏掉时，残留的 `pinned` / `order` 不再生效，公开端与后台一致按日期排序（键级问题仍只忽略该键）；警告文案按「整份不可用」与「可局部自愈」分两档。
- **`updatedAt` 不再能早于发布日期**：校验改为与 `date`、`publishedAt` 中较晚者比较，避免文章页与 RSS 出现「更新于」早于「发布于」。
- **草稿条目的附件不再进构建产物**：构建期复制附件时跳过 `draft: true` 条目，草稿 PDF / zip 不会被直接下载（开发中间件行为不变）。

### Known issues

- `npm audit --omit=dev` 仍报 22 个漏洞（2 critical / 18 high / 2 low），集中在 astro 工具链，当前依赖版本下 `No fix available`；修复需跨大版本升级并联网更新锁文件，留待单独排期（复现命令：`npm run audit:prod`）。
- 结构性重构留待后续版本：`src/scripts/admin-content/order-mode.ts`（约 2,900 行、单闭包 2,000 行）、`src/lib/theme-settings.ts`（约 2,500 行）等巨型模块拆分，21 个后台 endpoint 的 404 / DEV 守卫 / JSON 样板去重，字体管线增量与并行化，CI 三次完整构建收敛。本轮只记录不重构，避免发布提交里混入大范围行为风险。
- `tools/fonts-src/`（约 240 MB）与 `.tools/`（Playwright、npm 缓存）是本机离线工作资产，不进仓库、不随主题发布。

### Removed

- 仓库内构建缓存与死资产：`dist/`、`.astro/`、`.DS_Store`、无引用的 `src/assets/brand-mark.svg` 与 `src/components/Icon.astro`（857 行、零导入）、可取回的 `public/images/site/` 生成缓存；仓库外历史备份与旧仓快照（约 819 MB）经确认后删除。

## [0.2.1] - 2026-11-30

以作者设计的圆形徽章为唯一品牌源图，接入站点图标、作者头像、分享图与首页 hero；同时把 0.2.1 线的内容系列与列表几何改动一并收进本版。

### Added

- **品牌图换成作者设计的圆形徽章**：唯一视觉源 `public/images/brand/versicarium-logo.png`（801×801 RGBA，不做重编码）。favicon 家族（16/32 PNG、16/32/48 三帧 ICO、180 apple-touch、192/512 PWA 与 manifest）、`favicon.svg`（内嵌 64px PNG base64，不超过 32KB，`<head>` 同时保留 PNG 兜底）、作者头像 `public/author/avatar.png`、分享图 `public/og-default.png` 与首页 hero 全部由它派生；旧的 GitHub Primer 便签本图标退役。
- **分享图有默认回退**：`BaseLayout` 在没有页面级 `ogImage` 时回退站点默认 `/og-default.png`，只有配置 `SITE_URL` 才输出绝对地址；`og:image:alt` 与 `twitter:image:alt` 回退站点描述。此前没有任何页面输出 `og:image`。
- 新增 `scripts/brand-images.mjs`：分享图与首页 hero 从源图可重跑，文字在脚本内栅格化成 PNG（交付物里没有 `<text>`），生成记录写在 `tools/brand-images.json`。
- **0.2.1：内容系列可展开、可独立排序**。系列带默认折叠，展开后显示成员行（重复行没有复选框，不进入批量选择）；系列内拖动只改页面次序，每个系列带底部用「保存次序 / 撤销」显式写回成员 `seriesOrder`；系列之间的手工排序在本版内收敛下线（见 Changed），也不影响 `_order.json` 的全局文章次序。
- 后台行内元信息统一成一套胶囊：系列写「系列名 · 第 N/M 篇」，版本写「版本号 · 第 N/M 版 · 最新/历史」（版本序号按 `versionOrder` / 日期升序），另有「置顶」「草稿」。三个分组的组头同构为「名称 + 稳定键 + 条目数 + 排序依据」，「版本组：」这类类型前缀不再出现在条目行内。
- 拖拽排序补上跟手动效：按下把手立刻进入拖拽态（不再误选中文字），被拖行浮起跟随指针、原位留空标出落点，兄弟行按 FLIP 滑入新位置；系统开启「减弱动态效果」时改为直接落位。
- 内容系列小节改为显式保存：拖动只改页面次序，组内「保存次序 / 撤销」控件点下去才写 `seriesOrder`，只 PATCH 次序有变化的成员；`?series=` 系列视图用同一套控件。
- 编辑页侧栏与系列选择器显示真实位次「第 N/M 篇」「第 N/M 版」，不再把 `seriesOrder` 的 10/20/30 编码当成第几篇。

### Changed

- **0.2.1：后台写作页列表视觉统一**：段标题与原生分组同一套度量（13px/600、段头到首行 20–22px），组头去掉浅面色底与圆角、改 40px 行高（版本组头吸顶保留，底色改页面底色），字号收敛为 13 / 11 / 12 三级；「调整系列顺序 / 撤销 / 保存系列顺序」从独占一行并入「内容系列」标题行右侧，列表内操作统一为 24px 文字式按钮（触摸端 44px 命中区）。列表分隔线改为更淡的一档、只在行与行之间画，首行顶部与组头不再画线、组尾收一条线；组头右端「调整阅读次序」链接移除（成员次序在展开区拖动 + 保存，系列视图入口改由行内系列胶囊承担）；同时**下线系列间排序**——「调整系列顺序 / 撤销 / 保存系列顺序」整组移除，`content/blog/_series-order.json` 不再读写，列表里只保留每个系列带底部的成员保存条，避免两套保存按钮并存。三套语法（分区 / 投影 / 可展开）的结构与行为不变。
- **0.2.1：站点图标生成链改成从品牌源图原生生成**：生成器优先取 `public/images/brand/versicarium-logo.png`，16/32/180/192/512 不再从 32px 放大；`<head>` 增加 16×16 标签页链接，`generated/favicon.ico` 死产物停止生成，两处 apple-touch 统一为同一张不透明暖白图（根 `/apple-touch-icon.png` 为准），根 `/favicon.ico` 由生成器重写（生成记录 `rootIco:true`）。
- 作者头像从矢量模板图形改为品牌徽章：`public/author/avatar.png`（256×256，暖白实底），`site.config.mjs`、`page.json` 的动态默认作者与示例内容同步；`public/author/avatar.svg` 删除。
- **0.2.1：列表去掉 3 处 7 条 1px 重分隔线**（段头下边线、版本组头上边线、置顶行下边线；其中 2 处叠成 2px），改为「段间留白 + 高对比段头 + 浅面色组容器 + 行虚线」的三套语法；置顶行用额外缩进表达归属。内容系列由「一行索引带」改为可展开的系列带，保留索引带信息与「调整阅读次序」入口。
- 后台与文档的术语统一：`versionGroup` 的中文名由「版本线」改为「版本组」（`docs/content.md` 保留一句旧称说明）；`blog` 内容区在后台由「博客」改为「文章」，`devlog` 由「更新」改为「开发日志」；`versionOrder`、`seriesOrder` 与新增的 `projectOrder` 三个次序字段的标签直接写明方向（越大越新 / 越小越靠前 / 越小越靠前）。字段名、frontmatter 键与公开路由均未变。
- 后台文案收敛到单一来源 `src/lib/admin-console/content-copy.ts`：集合名、字段中文名、次序方向短语与排序模式字面量不再在多个模块各写一份。
- 编辑页「页面信息预览」不再显示「归属」行：系列与版本组只在「修改信息」弹窗与侧栏查看与修改。
- 版本组段明确不可拖动，组头写明「按版本顺序（date → versionOrder）」；排序模式与系列保存统一为「拖动只改本地、点保存才写盘」，保存回写不再整表重排导致页面抖动。
- 修复展开分组后每行的「更多」面板同时绘制、遮挡条目数的问题；390px 窄屏下条目标题改为独占一行，不再被压成两三个字。

- 列表分组换成**两套语法**：独立文章 / 版本组是分区（版本组可折叠、组头吸顶并带「最新 v2.0 · 2026-11-25 · 草稿」摘要），内容系列是投影（一行索引带：名称 · 稳定键 · 篇数/最新日期/草稿数 · 「调整阅读次序」）。同一篇文章不再渲染两次（`?collection=blog` 行数 21 → 14）。
- 排序依据说明从「每个组头重复」上提为「每段一次」；组头名称 12 → 13px 并收紧行高，组头高度仍是 40.25px。
- 列表几何归一：日期列固定 64px、标题列单值化（改前 8 个 x 值 / 日期列 3 档抖动 4.37px）、成员行缩进归零、分组竖线删除、行高统一 40px、560px 断点组头不折行。
- 置顶控件重做：一单元一钮、移到折叠容器之外、对比度 2.50:1 → 7.57:1、命中区 22px → 48×40；新增「置顶」区（DOM 移动，不重渲染）、可见的成功/失败/冲突提示、「全部取消置顶」与失效置顶键提示。
- 信息弹窗：宽度 860 → 960px、组体 2 轨 → 6 轨按值定宽、双列空洞 2 处 → 0、字段标签行高 1.75 → 1.3、页脚 91.64 → 54px、publish 分组用 `:empty` 收起；全展开内容高 1628 → 1282px。
- 地基 token：新增 `--admin-text-muted`（改前被引用 13 次、0 次定义，12 处 `color` 静默失效）；结构线收敛为两档并达到 3:1 对比度（`--admin-border-strong` 由 2.16:1 改为 3.11:1）。
- 门禁：`check:touch-targets` 新增后台 `.admin-content-*` 交互目标（改前零命中；后台样式只在 DEV 加载、不进构建产物，因此从源样式按真实顺序解析）；新增 `check:doc-contracts` 校验本文与 `docs/admin.md` 的关键行为仍在。

### Fixed

- **置顶在列表里是假生效**：`filterAdminContentItems` 在默认分支无条件按日期重排，把 `_order.json` 的「置顶 → 手工次序」整段丢弃（写盘成功、行不动，公开端已变）。现在排序是**三态**（`默认顺序` / `发布日期` / `标题`，三态都写进 URL），默认顺序直接消费 `_order.json`；只有显式 `?sort=recent` 才按日期重排。
- 新建条目在顺序表已被写满时会掉到列表末尾：现在按发布日期**自动插入** `_order.json` 的正确位次；写盘失败会在新建弹窗里可见提示，不再只留服务端日志。
- 开发日志编辑页「修改信息」弹窗打不开：`$derived(<工厂函数>)` 让值变成函数本身，combobox 触发 `findIndex is not a function` 并使整页空白；改为 `$derived.by`。
- 折叠分组的「未保存」徽标在折叠后与保存入口分离（有徽标、点不到保存）：系列段不再用折叠容器承载，列表里因此不存在该状态。

## [0.2.0] - 2026-11-09

版本家族与内容系列解耦：版本家族键从 `series` 改名为 `versionGroup`，`series` 归还真正的「内容系列」。主题暂无外部使用者，本次不做兼容读取，仓库内示例内容已随本次迁移。

### Breaking Changes

- frontmatter 的版本家族键从 `series` 改为 `versionGroup`；`versionLabel`、`versionName`、`versionSummary`、`versionOrder` 语义不变。
- 旧的 `series` 写法不再被当作版本家族：只写 `series` 的多篇内容会被当成彼此独立的普通文章，不再产生「最新版 / 历史版」与版本抽屉。
- 从旧写法迁移：

  1. 把同一版本家族各版本的 `series: <key>` 全部改成 `versionGroup: <key>`，同组取值保持一致。
  2. 复查原来表示「同一主题下多篇文章」的 `series`：确实要按顺序阅读的才保留，并补 `seriesName`（可选）与 `seriesOrder`（按次序写 1、2、3）。
  3. 运行 `npm run build`，确认没有同组 `slug` 不一致或路径冲突导致的 `BlogRoutingError`。
  4. 打开相关文章页，确认版本提示条落在版本组上、「同系列」抽屉落在系列成员上。

### Added

- 内容系列字段 `series`、`seriesName`、`seriesOrder`：同 `series` 的文章构成有序阅读集合，次序为 `seriesOrder` 升序 → `date` 升序 → 条目 ID，序号是 1-based 位置；系列不改变任何文章的 URL，也不产生「最新版 / 历史版」。缺省 `seriesName` 回退 `series`，缺省 `seriesOrder` 排在最后。
- 文章页新增「同系列」抽屉，复用版本历史抽屉的视觉与交互，列出全部成员的序号与标题并标出「正在阅读」，没有版本语义文案；系列只有一篇时不渲染。
- 主题页新增「条目系列」分组：`ui.entrySeriesMode` 取 `hidden` / `meta`（默认）/ `pill` / `prefix`，`ui.entrySeriesOrder` 取 `show`（默认）/ `hide`，两者都带列表与归档实时预览；旧 `ui.json` 缺这两个字段时回落到默认值。
- `/blog` 筛选面板新增系列区块：位于标签区块下方，用一条淡色分割线分隔，支持多选并与标签共用同一条表达式与同一个 `+` / `/` 开关；筛选 URL 仍只有 `?tags=` 一套，系列键为命名空间化的 `series:<slug>`（例如 `/blog/?tags=series%3Apc-build&mode=and`）。
- 后台编辑器新增 `series`、`seriesName`、`seriesOrder` 输入与校验；后台内容列表在行内给出系列徽标（系列名 + 第 N/M 篇）。
- 日期字段统一支持 `YYYY-MM-DD`、`YYYY/MM/DD`、`YYYY-MM-DD HH:mm[:ss]`、`YYYY-MM-DDTHH:mm[:ss]`（无时区按站点时区解释）、`YYYY-MM-DDTHH:mm[:ss]Z` 与 `YYYY-MM-DDTHH:mm:ss+08:00`（也接受空格分隔带偏移的写法）；校验失败提示改为列出可读写法，不再只说 ISO。

### Changed

- 后台发布日期、详细时间与更新时间改为「日期 + 时间」双原生控件，按站点时区解释并标注时区（`SITE_TIMEZONE` > `site.json` 的 `timezone` > 默认 `Asia/Shanghai`）；`<details>` 内保留可粘贴任意支持写法的原文入口，「设为当前 / 设为今日」改用站点时区。
- `updatedAt` 不再被压成纯日期；时间点未变时保留 frontmatter 原文，不产生无意义 diff。
- 后台动态（bits）发布条的时间改用站点时区并写入 `YYYY-MM-DD HH:mm`，不再用浏览器本地时区与硬编码偏移；只填日期时按 `00:00` 补齐，与改造前一致。
- 后台内容列表的分组标题从「系列」改为「版本组」；媒体库的分组与查询参数同步改为 `versionGroup`，旧的 `?series=` 链接仍能打开同一分组。
- 主题页设置分组由七组变为八组，「条目系列」紧跟「条目版本」。
- 文档同步新语义：`docs/content.md` 拆出版本线、内容系列与时间字段写法三节，`docs/developers/` 记录系列模型与筛选命名空间键。
- `/archive` 与 `/bits` 的筛选面板与 URL 行为不变。

## [0.1.0-rc.1] - 2026-10-31

版本线从 `1.0.0-rc.2` 重启为 `0.y.z`：0.x 阶段破坏性变更提升次版本，功能与修复提升修订版本；旧版本线 `v1.0.0-rc.x` 标签保留，不再推进。

### Added

- 站点配置自定义 favicon 时，构建与开发服务器接管根路径默认图标：`/favicon-32x32.png`、`/apple-touch-icon.png` 使用自定义生成分片；配置了自定义 SVG 时 `/favicon.svg` 使用该文件，否则返回 404；根 `favicon.ico` 也以自定义源图为准。

### Changed

- `release-please-config.json` 启用 `bump-minor-pre-major` 与 `bump-patch-for-minor-pre-major`，对应 0.x 的版本位规则。
- README 徽章、文档与当前示例内容的版本引用更新到 `0.1.0-rc.1`。

## [1.0.0-rc.2] - 2026-10-21

第二个预览候选：修复 rc.1 真机验收发现的移动端回归，新增窄屏浮动列右侧距离设置，并加入自托管字体的角色分层与生僻字 DLC。

本条目对应 `v1.0.0-rc.2` 标签（标签指向版本提交 `89fc493`）。字体分层与随后的渲染修复在标签之后提交，标签已推送，GitHub Release 尚未创建；这些改动随下一次候选或稳定版发布时收录。

### Added

- 后台「主题 → 站点设置」新增「窄屏浮动列右侧距离」（`site.railOffsetPx`，0–32px，默认 6），构建期输出 `--rail-action-offset-narrow`，窄屏浮动列按配置贴边。
- 浮动列四个按钮增加触摸 pointer 保底：部分内核吞掉 click 时，按住抬起仍能一次触发，并保留鼠标与键盘的原生 click 路径。
- 自托管字体按用途与字符层分片：base 分片随页面加载，生僻字 DLC 按 `unicode-range` 按需下载；默认常用页首屏约 305 KB。
- 后台「主题 → 排版字体」新增 `full` / `common` 覆盖策略与预算摘要；`full` 为默认，`common` 下生僻字回退系统字体。
- 新增 `font:fetch`、`font:roles`、`font:check`、`font:coverage`、`font:report` 与 `font:build` 编排，字体资产由清单和字符集生成。
- `noto-sans-sc` 从 fontsource 整段文件迁入自托管分层子集。

### Changed

- `public/fonts/` 从 9 个固定子集改为带内容哈希的 base/DLC 分片，共 115 个 WOFF2（base 33 + DLC 82），合计 23,431,664 字节，约 22.3 MB。
- 字体版本沿用上游 `astro-whono`：LXGW WenKai Lite v1.521、Noto Serif SC 2.003；生成的子集保留 OFL 版权与许可元数据。
- `global.css` 不再手写 `@font-face`；`BaseLayout` 在 `full` 模式异步引入 DLC CSS，避免阻塞首屏。

### Fixed

- 修复窄屏横向溢出与右侧滚动条槽残留：窄屏只在桌面启用 `scrollbar-gutter`，布局视口由 body 裁剪保底；后台概览的窄屏结构行不再撑宽整页。
- 修复文章版本提示的未发布状态圆点与窄屏换行：窄屏提示排成两行，不再挤出容器。
- 修复窄屏动作图标的提示气泡被顶部裁切：提示改到按钮下方并对齐右缘。
- 修复 bits 卡片日期在纯日期条目显示 `00:00` 与多余分隔符的问题，日期按 frontmatter 里的时间精度显示。
- 修复触屏点按后公开页面残留悬停高亮、导航链接残留默认焦点描边与细下划线的问题；窄屏当前页下划线统一为桌面档粗细与位置。
- 修复主题切换涟漪在移动端圆心偏出按钮的问题：用命名快照探针校正快照原点偏移，并加超时后清理。
- 修复窄屏浮动列点击困难：相邻 44px 热区留出净空、触控热区不再朝右缘外溢，并支持后台配置贴边距离。
- 修复窄屏导航的胶囊设计残留与焦点视觉冲突：窄屏导航改为普通文字链接，保留 44px 触控高度与当前页下划线。
- 修复列表页搜索浮层的不透明遮罩与生硬开合：改为半透明模糊 + 四角径向渐隐蒙版，内容层淡入与轻微位移，遵循 reduced-motion。
- 修复描述行回退两行时的孤立分隔符；一行显示时描述点与计数组内部点距一致。

## [1.0.0-rc.1] - 2026-10-20

首个预览候选，项目更名为 Versicarium · 垄录。稳定版 `1.0.0` 将在预览验证与文档补全后发布。上游基于 [cxro/astro-whono](https://github.com/cxro/astro-whono)（MIT）。

本条目对应本地标签 `v1.0.0-rc.1`，尚未创建 GitHub Release。

### Added

- 项目支持多版本文档：同一项目可共享稳定 `slug`，每个版本独立成文，并可在 `/projects/` 弹窗中切换查看。
- 后台资源库支持集合级共享资源、资源状态与共享目录上传。
- 归档支持项目版本行与项目名过滤，开发日志与归档共用同一套摘要派生。
- 文章版本界面增加版本历史入口与退出动画，项目版本弹窗支持深链与版本切换。
- Release Please 管理版本与 CHANGELOG；Release 创建后打包模板源码压缩包与 SHA-256 校验文件。
- 完整的开发者向示例内容：主题手册系列、项目版本、开发日志与动态。
- Versicarium · 垄录品牌资源：logo、avatar、favicon、apple touch icon 与 hero 图。

### Changed

- 项目、仓库与包名迁移到 `astro-versicarium`；示例站部署在 `https://planetarium1001.github.io/astro-versicarium/`。
- 行文与界面文案统一为 Versicarium · 垄录的说法；旧名字只保留在上游致敬与必要历史说明中。
- `main` 作为最小模板分支，`demo` 作为完整示例站；主题更新继续按文件合并。
- 条目排版统一为分类、标题与版本号的固定顺序，版本名称位置可配置。
- 后台主题设置、内容列表、媒体资源与错误提示统一为同一套界面语言。
- 主题文档、README 与示例内容围绕开发者使用场景重写。

### Fixed

- 版本历史下划线位置、关闭按钮焦点与弹窗滚动条遮挡文字。
- 开发日志时间线断线、归档与开发日志摘要不一致。
- 后台资源状态长期停留在“准备中”。
- 构建期重复 `description` 字段与若干注释残留。

### Removed

- 上游示例内容、示例图片、头像与截图。
- 已废弃的条目格式组合器与相关后台字段。
- 内部设计草稿、临时文档与未使用的静态资源。
- 旧的 `1.1.0` 版本记录与 `v*` 标签发布流程。
