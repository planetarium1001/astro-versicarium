# 安装与运行

本篇按操作顺序说明环境要求、主题获取、本地开发启动、目录分工与首次静态构建。

## 环境要求

本地运行要求 Node.js 22.23.4 或更高版本（见 `package.json` 的 `engines.node`）与随附 npm。

- **启动期校验**：低版本下 `npm install` 仅报 `EBADENGINE` 警告，实际阻断发生在 `npm run dev` 时。
- **版本切换**：`.nvmrc` 记录了建议版本 `24.22.1`，使用 nvm 或 fnm 时可在根目录执行 `nvm use`。
- **离线开发**：依赖由 `package-lock.json` 锁定，首次安装后日常写作、后台、构建与测试均可离线运行。

## 获取主题

- **方式一：GitHub 模板（推荐）**：在仓库页点击 **Use this template** 创建独立新仓库后克隆至本地：

```bash
git clone <YOUR-REPO> my-site && cd my-site
```

- **方式二：浅克隆并重建历史**：拉取 `main` 最新提交，推送个人远端前移除原有 `.git` 与上游发版工作流：

```bash
git clone --depth 1 --branch main --single-branch https://github.com/planetarium1001/astro-versicarium.git my-site
cd my-site
rm -rf .git .github/workflows/release-please.yml .github/workflows/release.yml
git init -b main && git add -A && git commit -m "chore: 初始化站点"
```

## 安装与首次启动

```bash
npm install
npm run dev
```

- **图标派生**：`predev` 钩子自动调用 `scripts/favicon.mjs` 生成全套站点图标。
- **前台与后台**：默认访问 `http://localhost:4321`，本地后台 `/admin/` 在生产构建中自动转为只读页。
- **启动选项**：严格按锁文件安装可用 `npm ci`，端口冲突加 `-- --port 4322`，清缓存用 `npm run dev:clean`。

## 目录分工

日常维护中，**写作仅需改动 `content/`，调整外观与配置仅需改动 `src/data/settings/`**，无需修改 `src/` 源码。

| 路径 | 职责范围 |
| --- | --- |
| `content/` | 五大集合目录，单条目单目录存放 `index.md` 与配图 |
| `src/data/settings/` | 五个全局设置 JSON，与本地后台主题页一一对应 |
| `public/` | 静态资源：站点图标、头像、WOFF2 分片与 `_headers` |
| `src/` | Astro 页面、布局、Svelte 组件、工具库与样式源码 |
| `scripts/` & `tools/` | 检查、字体、更新脚本，以及字集基线与字体清单 |
| `docs/` & `tests/` | 项目文档、截图、Vitest 测试与 `tests/fixtures/` 快照 |

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动本地开发服务器与可写管理后台 |
| `npm run build` | 构建纯静态产物至 `dist/` |
| `npm run preview` | 本地预览已构建的 `dist/` 产物 |
| `npm run check` | 执行 `astro check` 与 16 项源码检查 |
| `npm test` | 运行 Vitest 单元测试 |
| `npm run verify` | 十步完整校验（需传 `SITE_URL` 并刷新 `tests/fixtures/`） |
| `npm run new:bit` | 按当前站点时区在 `content/bits/` 新建动态草稿 |
| `npm run theme:update` | 按 `theme.json` 基准单向合并上游主题更新 |
| `npm run font:build` | 重建 WOFF2 分片（需 Python 3、`fonttools`、`brotli`） |

全部 50 个脚本说明见[开发文档 · 全部命令](developers/development.md#全部命令)。

## 站点时区与首次构建

无偏移日期按「`SITE_TIMEZONE` 环境变量 > `site.json` 的 `timezone` > 默认 `Asia/Shanghai`」解析。

- 后台修改站点时区后需重启 `dev` 生效，非法 `SITE_TIMEZONE` 会报错 `Invalid SITE_TIMEZONE` 并中止。
- 单篇内容可通过 frontmatter `timezone` 覆盖站点时区，详见[内容与写作 · 条目时区](content.md#条目时区)。

正式构建需传 `SITE_URL`（仅协议与域名），子目录部署还需传 `ASTRO_VERSICARIUM_BASE_PATH`，见[部署上线](deploy.md#站点地址与子目录)：

```bash
SITE_URL=https://example.com npm run build && npm run preview
```

下一步可阅读[内容与写作](content.md)、[主题设置](settings.md)或[部署上线](deploy.md)。
