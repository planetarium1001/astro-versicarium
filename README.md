# Versicarium · 垄录

Versicarium 是面向技术写作与长期归档的纯静态 Astro 主题，无需数据库或常驻后端。它将目录式归档、多版本演进、两级时区、自托管字体切片与开发期后台收束在同一仓库。

- 在线演示：<https://planetarium1001.github.io/astro-versicarium/>
- 主题仓库：<https://github.com/planetarium1001/astro-versicarium>
- 当前版本：`0.2.6`（要求 Node.js 22.23.4 或更高版本）
- 开源许可：[MIT](LICENSE)

示例内容说明：`main` 附带起步模板，`demo` 含展示特性的虚构写作场景。项目页三张卡片 `Versicarium`、`astro-whono` 与 `Astro` 均为带官方图标与预览图的真实开源项目。

## 界面预览

| 首页 · 亮色 | 文章页 · 暗色 |
| --- | --- |
| ![首页，亮色](docs/images/home-light.webp) | ![文章页，暗色](docs/images/article-dark.webp) |
| **项目弹窗 · 暗色** | **后台主题页 · 亮色** |
| ![项目弹窗，暗色](docs/images/projects-dialog-dark.webp) | ![后台主题页，亮色](docs/images/admin-light.webp) |

归档页与移动端视图截图位于 `docs/images/` 目录。

## 快速开始

本地运行要求 Node.js 22.23.4 或更高版本，`.nvmrc` 记录了建议版本 `24.22.1`，可执行 `nvm use` 切换。

```bash
# 方式一：点击 GitHub 仓库页 Use this template 创建新仓库后克隆
git clone <YOUR-REPO> my-site && cd my-site

# 方式二：浅克隆主干（推送个人远端前移除 .git 与 release*.yml 并重新 git init）
git clone --depth 1 --branch main --single-branch https://github.com/planetarium1001/astro-versicarium.git my-site && cd my-site

npm install
npm run dev
```

- 默认访问 `http://localhost:4321`，端口冲突时可执行 `npm run dev -- --port 4322`。
- 本地后台 `/admin/` 仅在开发模式下可写，生产构建产物中自动转为只读提示页。
- 首次启动会自动生成站点图标，依赖安装后即可全离线写作与构建。

## 核心设计

- **目录式归档**：五大集合均采用单条目单目录结构，正文 `index.md` 与配图同处一处。
- **多版本与系列**：通过 `versionGroup` 保留改版历史，支持 `series` 系列与 `_order.json` 置顶排序。
- **开发期后台**：`npm run dev` 期间在 `/admin/` 直接读写文件，涵盖概览、设置、实时编辑与资源盘点。
- **自托管字体切片**：按排版角色与字频切分 WOFF2 字库，首屏仅加载高频字集，无需外部 CDN。
- **两级 IANA 时区**：支持全局站点时区、`SITE_TIMEZONE` 环境变量与单篇 `timezone` 覆盖。
- **静态交付门禁**：内置 16 项源码检查与产物校验，守护断链、子路径、CSP 哈希与触控尺寸。

适用边界：适合单人或小团队通过 Git 维护技术博客与项目档案，不含多人实时协同、账号体系或动态评论后端。

## 目录结构

日常写作只需改动 `content/`，调整外观与配置只需改动 `src/data/settings/`，无需修改 `src/` 源码。

```text
content/            五大内容集合与随文资源：blog/、projects/、bits/、devlog/、about/
src/data/settings/  五个主题设置 JSON：site、shell、home、page、ui
public/             静态资源：站点图标、头像、WOFF2 字体分片、共享图片与 _headers
src/                主题源码：pages/、layouts/、components/、lib/、styles/
scripts/ & tools/   自动化校验、字体切片、theme:update 脚本，以及字集基线与字体清单
tests/ & docs/      Vitest 测试、Svelte 组件测试、HTML 快照，以及使用/开发/Agent 文档
```

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动本地开发服务器与 `/admin/` 可写后台 |
| `npm run build` | 构建静态产物至 `dist/`（正式构建需传 `SITE_URL`） |
| `npm run preview` | 本地预览已构建的 `dist/` 静态产物 |
| `npm run check` | 执行 `astro check` 与 16 项源码检查 |
| `npm test` | 运行 Vitest 单元测试 |
| `SITE_URL=<URL> npm run verify` | 执行十步完整校验：源码、构建、字体覆盖、快照与产物检查 |
| `npm run theme:update` | 按 `theme.json` 单向三方合并更新（加 `-- --check` 预览） |
| `npm run font:build` | 重建 WOFF2 分片（需 Python 3、`fonttools`、`brotli`） |

全部 50 个脚本说明见[开发文档 · 全部命令](docs/developers/development.md#全部命令)。

## 部署与主题更新

| 环境变量 | 用途 | 默认行为 |
| --- | --- | --- |
| `SITE_URL` | 公开根地址（仅协议与域名） | 回退 `https://example.invalid`，不生成站点地图 |
| `ASTRO_VERSICARIUM_BASE_PATH` | 子目录前缀（如 `/blog/`） | `/`（根路径部署） |

```bash
SITE_URL=https://example.com npm run build
SITE_URL=https://example.com ASTRO_VERSICARIUM_BASE_PATH=/blog/ npm run build
```

- **GitHub Pages**：修改 `.github/workflows/pages.yml` 顶部的分支、`SITE_URL` 与子路径前缀即可发布。
- **基路径守卫**：工作流构建后自动校验重复前缀、不可解析地址与缺部署 base 的站内 URL。
- **静态托管平台**：构建 `dist/` 时，`postbuild` 会自动将 CSP 哈希写入 `dist/_headers`。
- **单向主题更新**：`theme:update` 自动保护 `content/`、设置、字库与 `README.md`，而 `docs/` 随上游同步。

## 文档与许可

| 使用文档 | 核心内容 |
| --- | --- |
| [安装与运行](docs/install.md) | Node.js 环境要求、模板初始化、本地启动与首次构建 |
| [内容与写作](docs/content.md) | 五大集合、多版本与系列、两级时区及 Markdown 扩展语法 |
| [主题设置](docs/settings.md) | 八组设置项、五个 JSON 配置、字体重建与站点图标 |
| [后台使用](docs/admin.md) | `/admin/` 五大页面功能、排序分组规则与读写边界 |
| [部署上线](docs/deploy.md) | 站点地址与子目录、GitHub Pages、CSP 响应头与 Nginx 配置 |
| [主题更新](docs/update.md) | 单向三方合并机制、自有路径保护清单与冲突消解 |
| [常见问题](docs/faq.md) | 时区、排版、缓存、路径转换与构建校验排障 |

延伸阅读：[使用文档索引](docs/README.md) · [开发文档](docs/developers/) · [Agent 文档](docs/agents/)

本主题派生自 [cxro/astro-whono](https://github.com/cxro/astro-whono)，代码与文档基于 [MIT](LICENSE) 许可发布。
