# Versicarium · 垄录

面向开发者的极简 Astro 写作主题。文章、项目、动态、开发日志与关于页共用同一套内容结构与日期口径，开发环境带一个可写的本地后台，构建结果是一组静态文件。

- 在线示例：<https://planetarium1001.github.io/astro-versicarium/>
- 主题仓库：<https://github.com/planetarium1001/astro-versicarium>
- 当前版本：`0.2.6`；Node.js `22.23.4` 或更高
- 许可：[MIT](LICENSE)

## 预览

| 首页 · 亮色 | 文章页 · 暗色 |
| --- | --- |
| ![首页，亮色](docs/images/home-light.webp) | ![文章页，暗色](docs/images/article-dark.webp) |
| **项目弹窗 · 暗色** | **后台主题页 · 亮色** |
| ![项目弹窗，暗色](docs/images/projects-dialog-dark.webp) | ![后台主题页，亮色](docs/images/admin-light.webp) |

归档与移动端截图在 `docs/images/`。

## 定位

内容写在 `content/` 的五个集合里，一个条目一个目录、主文件是 `index.md`；站点外观与行为由 `src/` 的代码和 `src/data/settings/` 的五个 JSON 决定；构建不需要数据库，也不需要 Node.js 服务。

- 适合：单人维护的 Markdown 站点；需要把同一篇内容的多次改版归档；希望字体、页面结构与后台都放在仓库里。
- 不适合：多人同时在线编辑、评论、账号与权限这类需要服务端的功能。后台没有账号系统，只在本地开发环境可写；列表页的关键词与标签筛选在浏览器里完成。

## 特性

- **两级时区**：站点时区可选可搜索，条目可用 frontmatter `timezone` 覆盖；无偏移写法按条目时区解释，带 `Z` 或 `+08:00` 按绝对时刻。
- **内容模型**：五个内容区；版本组收同一篇内容的多次改版，内容系列串起同主题的独立文章；`_order.json` 记置顶与手工次序。
- **本地后台**：概览、主题、写作、资源、快照五页，写作页带编辑、预览、大纲与内联校验；生产构建里只读。
- **字体内建**：中文按用途与字频切分片，自托管、生僻字按需下载，不请求外部字体服务。
- **静态产物**：`npm run build` 输出 `dist/`，可直接交给 GitHub Pages、Netlify 或任意静态托管。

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
cd my-site && npm install && npm run dev
```

`--depth 1` 只取最新一次提交。要换成自己的远程地址，先删掉模板自带的提交历史与两个发版工作流（`rm -rf .git .github/workflows/release-please.yml .github/workflows/release.yml`），再 `git init` 并重新提交。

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
| `npm run theme:update -- --check` | 只列主题更新清单，不写文件 |
| `npm run theme:update` | 按 `theme.json` 基准逐文件同步主题更新 |
| `npm run font:build` | 按当前内容重建字体分片与清单 |
| `npm run check:subpath` | 以子路径真实构建一次并校验产物 |
| `npm run capture:docs-images` | 用系统 Chrome 重拍 docs 的 12 张截图（先 `npm run build`；后台两张自动起 dev server） |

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
