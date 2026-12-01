# 安装与运行

## 范围

本篇覆盖：环境准备、获取主题、安装依赖、首次运行、后台入口、目录结构、常用命令与首次构建。前置：Node.js 22.23.4 或更高版本与 npm。

## 准备环境

- Node.js 22.23.4 或更高版本（`package.json` 的 `engines.node`）。仓库没有 `.npmrc`，也没开 `engine-strict`，所以版本不达标时 `npm install` 只打印 `EBADENGINE` 警告并照常装完；真正被拒的是 `npm run dev` 与 `npm run build`：Astro 自己的启动检查会打印「Node.js vX is not supported by Astro!」并以非 0 退出。
- `.nvmrc` 是 `24.22.1`，用 nvm 时 `nvm use` 即可；仓库里的工作流也优先读它。
- npm 随 Node.js 安装，不需要单独准备；依赖版本由 `package-lock.json` 锁定。
- 首次安装依赖需要联网；日常开发、构建与测试不依赖外网。

## 获取主题

两条路径任选一条。用模板得到的仓库历史独立；浅克隆只取最新一次提交。

<details>
<summary>用模板建仓库</summary>

在仓库页面选择 **Use this template**，得到一份保留主题代码与示例内容的新仓库，再克隆并安装：

```bash
git clone <YOUR-REPO> my-site
cd my-site
npm install
```

`<YOUR-REPO>` 换成自己仓库的地址，`my-site` 换成想要的文件夹名。

</details>

<details>
<summary>浅克隆主题仓库</summary>

```bash
git clone --depth 1 --branch main --single-branch \
  https://github.com/planetarium1001/astro-versicarium.git my-site
cd my-site
```

`--depth 1` 只取最新一次提交。要把仓库托管到自己的远程地址时，先删掉模板自带的提交历史与两个发版工作流，再重新初始化：

```bash
rm -rf .git .github/workflows/release-please.yml .github/workflows/release.yml
git init -b main
git add -A
git commit -m "chore: 初始化站点"
git remote add origin <YOUR-REPO>
git push -u origin main
```

</details>

## 安装依赖与首次运行

```bash
npm install
npm run dev
```

- 严格按 `package-lock.json` 安装时用 `npm ci`；`npm install` 会按需改写锁文件，只在升级依赖时使用。
- 终端会打印访问地址，默认 `http://localhost:4321`。
- 首次启动会先跑 `predev` 的 `scripts/favicon.mjs` 生成站点图标，多等几秒。
- 后台入口是 `http://localhost:4321/admin/`，只在开发环境可写；构建出来的线上站点只读。
- 端口被占用时换端口：`npm run dev -- --port 4322`。
- Vite 缓存出现异常时用 `npm run dev:clean`，它会先清缓存再启动。

## 目录结构

只列会用到的层级。

- `content/`：内容
  - `blog/`、`projects/`、`bits/`、`devlog/`、`about/`
  - 一个条目一个目录，主文件是 `index.md`
- `src/`：主题代码与设置
  - `src/data/settings/`：五个设置文件 `site.json`、`shell.json`、`home.json`、`page.json`、`ui.json`
- `public/`：随站点发布的静态资源
  - `images/`、`author/`、`fonts/`、`_headers`
- `scripts/`：检查、字体、内容与主题同步脚本
- `tools/`：字符集基线、字体清单与生成标记
- `docs/`：使用文档、开发文档、Agent 文档与截图
- `tests/`：Vitest 用例与页面快照

写内容只改 `content/`，改外观只改 `src/data/settings/`，两者都不需要动主题代码。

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
| `npm run theme:update` | 同步主题新版本 |
| `npm run font:build` | 按当前内容重新生成字体 |

- `npm run verify` 需要站点地址，见下一节；它会刷新 `tests/fixtures/` 的页面快照，快照有变化时与改动一起提交。
- `npm run font:build` 需要 Python 3 与 `fonttools`、`brotli`，只在改动内容或字体时使用；日常开发与构建不需要。
- 全部命令与用途见[开发文档 · 全部命令](developers/development.md#全部命令)。

## 站点时区

站点时区决定没写偏移的日期按哪个时区解释，取值顺序是 `SITE_TIMEZONE` 环境变量 > `src/data/settings/site.json` 的 `timezone` > `site.config.mjs` 的默认值 `Asia/Shanghai`。

- 临时改：启动或构建时带上环境变量，`SITE_TIMEZONE=Asia/Tokyo npm run dev`。
- 长期改：后台主题页的站点设置选一个 IANA 时区，或直接改 `site.json`；两者都写同一个键。
- `SITE_TIMEZONE` 写错时启动与构建会报 `Invalid SITE_TIMEZONE: <值>`，不会静默回退。

单个条目还能用 frontmatter `timezone` 覆盖站点时区，见[内容与写作 · 条目时区](content.md#条目时区)。

## 首次构建

构建需要站点地址，订阅源、canonical、分享图与站点地图都用它：

```bash
SITE_URL=<SITE-URL> npm run build
```

- `<SITE-URL>` 换成站点最终地址，只写协议与域名，不带路径。
- 还没定域名时可以先填占位地址，正式发布前再改。
- 站点部署在子目录时再加 `ASTRO_VERSICARIUM_BASE_PATH=/<SUBDIR>/`，完整说明见[部署上线](deploy.md#站点地址与子目录)。

构建产物在 `dist/`，可以交给任意静态托管；本地确认效果先构建再 `npm run preview`。

## 下一步

- 写第一篇内容：[内容与写作](content.md)
- 改标题、导航与字体：[主题设置](settings.md)
- 发布到线上：[部署上线](deploy.md)
