# Versicarium · 垄录

面向开发者的极简 Astro 写作主题：文章、项目版本、开发日志与动态共用同一套内容结构，附带一个只在本地开发环境可写的后台。

- 运行形态：开发环境提供完整后台；生产构建只输出静态页面，后台只读。
- 目录分工：内容写 `content/`，页面与样式在 `src/`，设置 JSON 在 `src/data/settings/`。
- 主题派生自 [cxro/astro-whono](https://github.com/cxro/astro-whono)，保留 MIT 许可。

## 命名

**Versicarium** 由拉丁语 `versiculus`（短行、`versus` 的指小形式）与 `-arium`（收存之所）组成：把一行行记录收拢归档。中文名「垄录」对应同一意象，一行一垄，一版一录。

## 特性

- **内容模型**：文章、项目、动态、开发日志、关于页五个内容区，共用 frontmatter、日期解析与归档时间线。
- **版本组**：同一篇文章的多次改版归入一个版本组，新版占稳定地址并成为规范链接，历史版保留日期地址并带 `noindex`。
- **内容系列**：同一主题下的独立文章用 `series` 串成有序阅读集合，与版本组互不影响。
- **项目多版本**：项目文档按稳定 `slug` 分组，列表只显示最新版，弹窗内切换全部版本。
- **本地后台**：概览、主题、写作、资源、快照五个页面；写作页带筛选、分组、拖拽排序、批量操作与 Markdown 预览。
- **字体内建**：中文按角色与字频切成基础分片与生僻字分片，随站点自托管，不请求外部字体服务。
- **品牌图链路**：站点图标、作者头像、分享图与首页 hero 全部由 `public/images/brand/versicarium-logo.png` 派生。
- **静态产物**：构建结果是纯静态文件，不需要 Node.js 服务、数据库或运行时后端。

## 快速开始

前置：Node.js 22.12.0 或更高版本（`package.json` 的 `engines.node`），npm 随 Node.js 安装。`.nvmrc` 是 `24.22.1`，用 nvm 时直接 `nvm use`。

获取主题后安装依赖并启动：

```bash
npm install
npm run dev
```

- 终端会打印访问地址，默认 `http://localhost:4321`。
- 后台入口 `http://localhost:4321/admin/`，只在开发环境可写。
- 端口被占用时换端口：`npm run dev -- --port 4322`。
- 首次安装依赖需要联网，之后日常运行可离线。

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

`--depth 1` 只取最新一次提交。要把仓库托管到自己的远程地址时，先删掉模板自带的提交历史与发布工作流再重新初始化：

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
| `npm run check` | 类型检查与全部源码守卫 |
| `npm test` | 运行 Vitest 用例 |
| `npm run verify` | 完整校验：检查、构建、字体覆盖、测试与产物守卫 |
| `npm run new:bit` | 按当前时间生成一条动态草稿 |
| `npm run theme:update` | 按 `theme.json` 基准逐文件同步主题更新 |
| `npm run font:build` | 按当前内容重新生成字体分片与清单 |
| `node scripts/favicon.mjs` | 从品牌源图生成站点图标与作者头像 |
| `node scripts/brand-images.mjs` | 从品牌源图生成分享图与首页 hero |

- `npm run verify` 需要站点地址：`SITE_URL=<SITE-URL> npm run verify`。
- `npm run font:build` 需要 Python 3 与 `fonttools`、`brotli`（`python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`），脚本优先用项目内 `.venv`，也可用 `FONT_PYTHON` 指定；日常开发与构建不需要。
- 全部命令与用途见 [开发文档 · 全部命令](docs/developers/development.md#全部命令)。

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
```

写内容只改 `content/`，改外观只改 `src/data/settings/`；两者都不需要动主题代码。

## 站点地址与构建

构建期两个环境变量决定页面里的绝对地址：

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `SITE_URL` | 站点完整地址，用于订阅源、canonical、`og:url`、分享图与站点地图 | 未设置时回退 `https://example.invalid`，站点地图不生成 |
| `ASTRO_VERSICARIUM_BASE_PATH` | 子目录部署前缀 | `/` |

```bash
SITE_URL=<SITE-URL> npm run build
SITE_URL=<SITE-URL> ASTRO_VERSICARIUM_BASE_PATH=/<SUBDIR>/ npm run build
```

- `<SITE-URL>` 只写协议与域名，不带路径。
- `<SUBDIR>` 前后都要有斜杠；Git Bash 下需加 `MSYS_NO_PATHCONV=1`。
- 部署在域名根目录时只设 `SITE_URL`。

## 部署

### GitHub Pages

仓库自带 `.github/workflows/pages.yml`，改文件开头三处即可：

- `on.push.branches`：发布分支，模板站是 `demo`，自己的站点一般填 `main`。
- `env.SITE_URL`：站点地址，只写协议与域名。
- `env.ASTRO_VERSICARIUM_BASE_PATH`：部署在子目录填 `/<REPO>/`，根目录填 `/`。

然后在仓库 Settings → Pages 把 Source 设为 **GitHub Actions**，推送到发布分支或在 Actions 页面手动运行 `pages` 工作流。工作流先构建，再用 `node ./scripts/check-deployment-base.mjs` 扫产物里的重复前缀、不可解析地址与缺部署 base 的站内 URL（HTML `href`/`src`/`srcset`、JSON 字符串、CSS `url()`），最后上传 `dist/`。

### 其他静态托管

- Netlify：仓库自带 `netlify.toml`（`npm run build` + `dist`）。
- Cloudflare Pages 等：手动填构建命令与输出目录，构建环境里设置 `SITE_URL`。
- 自建服务器：把 `dist/` 内容放到站点目录，Nginx `root` 指向它、`index` 设为 `index.html`，站点按目录生成页面，不需要额外重写规则。

`ci.yml` 只负责推送与 PR 的完整校验，不部署，改顶部的 `SITE_URL` 即可；`release-please.yml` 与 `release.yml` 只服务主题发版，自己的站点不需要保留。

完整步骤、缓存配置与失败排查见[部署上线](docs/deploy.md)。

## 后台

`npm run dev` 后打开 `/admin/`：概览看内容规模与写作活动，主题页改八组设置，写作页管条目，资源页管图片与附件，快照页导入导出设置。后台直接读写仓库文件，没有数据库，也不会自动提交；生产构建里的同一地址只显示只读提示。

字段与操作见[后台使用](docs/admin.md)。

## 预览

| 首页 | 文章页 |
| --- | --- |
| ![首页，亮色](docs/images/home-light.webp) | ![文章页，亮色](docs/images/article-light.webp) |
| **项目版本弹窗** | **后台设置** |
| ![项目版本弹窗](docs/images/projects-dialog-light.webp) | ![后台主题设置](docs/images/admin-light.webp) |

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
