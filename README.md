# Versicarium · 垄录

面向开发者的极简 Astro 写作主题。文章、项目、动态、开发日志与关于页共用同一套内容结构与日期口径，开发环境带一个可写的本地后台，构建结果是一组静态文件。

- 在线示例：<https://planetarium1001.github.io/astro-versicarium/>
- 主题仓库：<https://github.com/planetarium1001/astro-versicarium>
- 当前版本：`0.2.6`；Node.js `22.23.4` 或更高
- 许可：[MIT](LICENSE)

## 定位

内容写在 `content/` 的五个集合里，一个条目一个目录、主文件是 `index.md`；站点外观与行为由 `src/` 的代码和 `src/data/settings/` 的五个 JSON 决定；构建不需要数据库，也不需要 Node.js 服务。

- 适合：单人维护的 Markdown 站点；需要把同一篇内容的多次改版归档；希望字体、页面结构与后台都放在仓库里。
- 不适合：多人同时在线编辑、评论、账号与权限这类需要服务端的功能。后台没有账号系统，只在本地开发环境可写；列表页的关键词与标签筛选在浏览器里完成。

## 特性

- **两级时区**：站点时区在后台可选可搜索（`SITE_TIMEZONE` > `site.json` > 默认值），单个条目用 frontmatter `timezone` 覆盖；无偏移的日期按条目时区解释，带 `Z` 或 `+08:00` 的写法按绝对时刻。
- **Markdown 写法齐**：`:::center` 居中块、GitHub 风格 `align` 兼容、四类提示块、图注、画廊、公式、折叠与摘要分隔；列表与归档的摘要会解码实体、删掉零宽字符与纯占位片段。
- **内容模型**：五个内容区；版本组把同一篇内容的多次改版收进一个稳定地址，内容系列把同一主题下的独立文章串成有序阅读；`_order.json` 记置顶与手工次序；归档按年月汇总。
- **本地后台**：概览、主题、写作、资源、快照五页；写作页带 Markdown 编辑、预览、大纲与内联校验；生产构建里的同一地址只读。
- **字体内建**：中文按用途与字频切分片，随站点自托管，生僻字按需下载，不请求外部字体服务。
- **静态产物**：`npm run build` 输出 `dist/`，可以直接交给 GitHub Pages、Netlify 或任意静态托管。

## 快速开始

前置：Node.js 22.23.4 或更高（`package.json` 的 `engines.node`）。`.nvmrc` 是 `24.22.1`，用 nvm 时直接 `nvm use`。

```bash
npm install
npm run dev
```

- 终端会打印访问地址，默认 `http://localhost:4321`。
- 后台入口 `http://localhost:4321/admin/`，只在开发环境可写。
- 端口被占用时换端口：`npm run dev -- --port 4322`。
- 首次安装依赖需要联网，之后日常运行可离线；`predev` 会先生成站点图标。

### 获取主题

<details>
<summary>用模板建仓库</summary>

在 GitHub 仓库页面选择 **Use this template**，得到一份历史独立、保留主题代码与示例内容的新仓库，再克隆到本地：

```bash
git clone <YOUR-REPO> my-site
cd my-site
npm install
npm run dev
```

`<YOUR-REPO>` 换成自己仓库的地址，`my-site` 换成文件夹名。

</details>

<details>
<summary>浅克隆主题仓库</summary>

```bash
git clone --depth 1 --branch main --single-branch \
  https://github.com/planetarium1001/astro-versicarium.git my-site
cd my-site
npm install
npm run dev
```

`--depth 1` 只取最新一次提交。要托管到自己的远程地址时，先删掉模板自带的提交历史与两个发版工作流，再重新初始化：

```bash
rm -rf .git .github/workflows/release-please.yml .github/workflows/release.yml
git init -b main
git add -A
git commit -m "chore: 初始化站点"
git remote add origin <YOUR-REPO>
git push -u origin main
```

</details>

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动开发服务器与本地后台 |
| `npm run build` | 构建静态产物到 `dist/` |
| `npm run preview` | 预览上一次构建的产物 |
| `npm run check` | `astro check` 与 16 个源码守卫 |
| `npm test` | 运行 Vitest 用例，不构建 |
| `npm run verify` | 十步完整校验：检查、构建、字体覆盖、页面快照、测试、编辑器岛与产物守卫 |
| `npm run new:bit` | 按站点时区生成一条动态草稿 |
| `npm run theme:update -- --check` | 只列主题更新清单，不写文件 |
| `npm run theme:update` | 按 `theme.json` 基准逐文件同步主题更新 |
| `npm run font:build` | 按当前内容重建字体分片与清单 |
| `npm run check:subpath` | 以子路径真实构建一次并校验产物 |
| `npm run check:markdown-smoke` | 校验生产构建里的 Markdown 冒烟页，先 `npm run build` |
| `node scripts/favicon.mjs` | 从品牌源图生成站点图标与作者头像 |
| `npm run capture:docs-images` | 用系统 Chrome 重拍 docs 的 12 张截图（先 `npm run build`；后台两张自动起 dev server） |
| `node scripts/brand-images.mjs` | 从品牌源图生成分享图与首页 hero |

- `npm run verify` 需要站点地址：`SITE_URL=<SITE-URL> npm run verify`。
- `npm run font:build` 需要 Python 3 与 `fonttools`、`brotli`：`python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`；脚本优先用项目内 `.venv`，也可以用 `FONT_PYTHON` 指定解释器。日常开发与构建不需要这套环境。
- 全部命令与用途见[开发文档 · 全部命令](docs/developers/development.md#全部命令)。

## 目录结构

只列会用到的层级：

```text
content/            作者内容：blog/、projects/、bits/、devlog/、about/
src/                主题代码：pages/、layouts/、components/、lib/、styles/
src/data/settings/  五个设置 JSON：site、shell、home、page、ui
public/             静态资源：图标、头像、字体、图片与 _headers
scripts/            检查、字体、内容与主题同步脚本
docs/               使用文档、开发文档、Agent 文档与截图
tools/              字符集基线、字体清单与生成标记
tests/              Vitest 用例与页面快照
.github/workflows/  CI、Pages 部署与发版工作流
```

写内容只改 `content/`，改外观只改 `src/data/settings/`；两者都不需要动主题代码。

## 时区与日期

站点时区只有一个优先级实现：`SITE_TIMEZONE` 环境变量 > `src/data/settings/site.json` 的 `timezone` > `site.config.mjs` 的默认值 `Asia/Shanghai`。后台主题页的站点时区控件可搜索 IANA 名称，下方显示当前偏移与站点本地时间，并标出这个值来自环境变量、设置文件还是默认值；`SITE_TIMEZONE` 覆盖时控件只读。

单个条目可以在 frontmatter 顶层写 `timezone` 覆盖站点时区。保存规则：覆盖时才写这一行；与站点时区相同不写；切回跟随站点时删除。

`date`、`publishedAt`、`updatedAt` 接受同一组写法：

| 写法 | 例子 | 含义 |
| --- | --- | --- |
| 日期 | `2026-12-01`、`2026/12/01` | 生效时区的当日零点 |
| 日期 + 时间，无时区 | `2026-12-01 14:30`、`2026-12-01T14:30` | 按生效时区解释（条目时区，缺省站点时区） |
| 带时区 | `2026-12-01T06:30Z`、`2026-12-01T14:30+08:00` | 绝对时刻 |

- 文章页的时刻按条目时区展示；访客时区与条目时区不同时，时间后面补时区短名。
- 列表、卡片与归档分组用解析后的日期文本；排序、版本最新判定与 RSS `pubDate` 用绝对时刻。改站点或条目时区不会挪动无偏移写法的归档月份。

字段全表与后台操作见[内容与写作 · 时间字段](docs/content.md#时间字段写法)与[主题设置 · 站点设置](docs/settings.md#站点设置)。

## Markdown 写法

正文是 Markdown。需要居中时写容器指令：

```markdown
:::center
![图表](images/diagram.webp)
:::
```

块内的 Markdown 照常解析，输出 `<div class="md-center">`；块里没有内容时渲染一条可读提示，不产出空容器。旧写法 `<p align="center">`、`<h1 align="center">`、`<div align="center">` 继续兼容，`align` 只放行 `center`、`left`、`right`，`th`/`td` 的 `align` 供表格列对齐；脚本与事件属性会被 sanitize 移除。

其余可用写法：

| 写法 | 语法 |
| --- | --- |
| 提示块 | `:::note`、`:::tip`、`:::info`、`:::warning`，方括号标题可省 |
| 图注 | `<figure class="figure figure--md">` 与 `<figcaption>` |
| 画廊 | `<ul class="gallery cols-2">` |
| 公式 | `$$...$$`，单个 `$` 不是公式标记 |
| 折叠 | `<details><summary>标题</summary>…</details>` |
| 摘要分隔 | 单独一行 `<!-- more -->` |

列表、归档与后台预览用的摘要会先清洗：解码 `&emsp;`、`&nbsp;` 这类实体，删掉零宽字符，丢弃只剩标点的占位片段。编辑器工具栏与插入菜单都有「居中块」。写法细节见[内容与写作 · 正文写法](docs/content.md#正文写法)。

## 本地后台

`npm run dev` 后打开 `/admin/`，侧栏底部也有入口。后台直接读写仓库文件，没有数据库，也不会自动提交。

| 侧栏 | 路由 | 作用 |
| --- | --- | --- |
| 概览 | `/admin/` | 内容规模、标签、字数、最近条目与写作活动 |
| 主题 | `/admin/theme/` | 八组主题设置与站点时区 |
| 写作 | `/admin/content/` | 五个内容区的条目管理、编辑与预览 |
| 资源 | `/admin/resources/` | 图片、附件、引用状态与批量操作 |
| 快照 | `/admin/data/` | 设置的导出与导入 |

生产构建里的后台只显示只读提示。操作细节见[后台使用](docs/admin.md)。

## 部署

构建期两个环境变量决定页面里的绝对地址：

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `SITE_URL` | 站点完整地址，用于订阅源、canonical、`og:url`、分享图与站点地图 | 未设置时回退 `https://example.invalid`，站点地图不生成 |
| `ASTRO_VERSICARIUM_BASE_PATH` | 子目录部署前缀 | `/` |

```bash
SITE_URL=<SITE-URL> npm run build
SITE_URL=<SITE-URL> ASTRO_VERSICARIUM_BASE_PATH=/<SUBDIR>/ npm run build
```

仓库自带 `.github/workflows/pages.yml`。改文件开头三处即可：`on.push.branches` 的发布分支、`env.SITE_URL`、`env.ASTRO_VERSICARIUM_BASE_PATH`。工作流在构建后运行 `node ./scripts/check-deployment-base.mjs`，检查重复前缀、不可解析的站内地址与缺部署 base 的站内 URL，再把 `dist/` 上传成 Pages 产物。

- Netlify 读仓库自带的 `netlify.toml`（`npm run build` + `dist`）。
- Cloudflare Pages 等平台手动填构建命令与输出目录，在构建环境里设置 `SITE_URL`。
- 发布前跑一次完整校验：`SITE_URL=<SITE-URL> npm run verify`。

完整步骤、失败排查与子目录写法见[部署上线](docs/deploy.md)。

## 主题更新

主题更新单向走 `main` → 自己的站点。`theme.json` 记录仓库地址、分支与基准提交，`npm run theme:update` 按文件三方合并，成功后把基准提交换成目标提交。

- 先看清单：`npm run theme:update -- --check`。
- 站点自有路径不被覆盖：`content/`、`src/data/settings/`、`public/images/`、`public/author/`、`public/fonts/`、`tools/`、`tests/fixtures/`、`README.md`、`theme.json`、`.github/workflows/pages.yml`，以及生成的字体样式表。
- `docs/` 不算站点自有路径，会随主题一起更新。
- 演示站同步字体资产时加 `--include-fonts`，普通站点不加。
- 冲突标记写进文件，命令以失败状态结束，解决后重跑。

步骤与冲突处理见[主题更新](docs/update.md)。

## 预览

| 首页 | 文章页 |
| --- | --- |
| ![首页，亮色](docs/images/home-light.webp) | ![文章页，亮色](docs/images/article-light.webp) |
| **项目弹窗** | **后台主题页** |
| ![项目弹窗](docs/images/projects-dialog-light.webp) | ![后台主题页](docs/images/admin-light.webp) |

暗色、移动端与归档截图在 `docs/images/`。

## 文档

使用文档，按阅读顺序：

- [安装与运行](docs/install.md)
- [内容与写作](docs/content.md)
- [主题设置](docs/settings.md)
- [后台使用](docs/admin.md)
- [部署上线](docs/deploy.md)
- [主题更新](docs/update.md)
- [常见问题](docs/faq.md)

其他：

- [使用文档索引](docs/README.md)
- [开发文档](docs/developers/)：改主题代码、维护仓库、发布版本。
- [Agent 文档](docs/agents/)：仓库地图、事实台账与常见改动入口。

## 致谢与许可

- 主题设计起点：[cxro/astro-whono](https://github.com/cxro/astro-whono)，页面布局、后台框架、Markdown 扩展与字体子集流程来自该项目。
- 许可：[MIT](LICENSE)。
