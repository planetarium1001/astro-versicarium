# 部署

上线部署有两项核心边界：生产构建必须彻底剥离本地后台写入接口，子目录部署时全站链接不得重复拼接或遗漏子路径前缀。后台在开发与生产模式下的形态差异见 [admin.md](admin.md)。

## 产物与运行模式

`astro build` 在生产模式下将 `output` 切为 `static`（开发期为 `server`）。`prebuild` 生成站点图标，`postbuild` 将内联脚本哈希写入 `dist/_headers`。

| 产物路径 | 生成来源与用途 |
| --- | --- |
| `dist/index.html`、`dist/{blog,projects,bits,devlog,archive,about}/` | 公开路由静态页面 |
| `dist/{blog,bits,archive}/index.json` | 浏览器端筛选、搜索与计数 JSON 索引 |
| `dist/rss.xml`、`dist/blog/rss.xml`、`dist/sitemap-*.xml` | 全站与文章 RSS 订阅源，以及 `SITE_URL` 非空时生成的 sitemap |
| `dist/content-assets/`、`dist/{admin,api/admin}/` | 按引用复制的条目附件；后台静态只读提示壳与 404 占位文件 |

- `public/` 资源平铺复制至 `dist/`，子路径 `base` 不改变磁盘目录层级，仅改写产物内 URL 前缀。
- `SITE_URL` 为空时不注册 sitemap 集成，也不在 `robots.txt` 中输出 `Sitemap:` 行。

## 分支模型

| 分支 | 承载内容 | 职责 |
| --- | --- | --- |
| `main` | 核心代码、默认设置、精简起步示例与完整文档 | 唯一模板来源；功能迭代与主题更新从此分支发出，不触发 Pages 部署 |
| `demo` | 全功能演示语料、展示向设置与界面截图 | GitHub Pages 部署源；`pages.yml` 仅监听该分支推送 |

- 代码同步方向固定为 `main` → `demo`，严禁将 `demo` 反向合并回 `main`。
- 同步时在 `demo` 执行 `npm run theme:update -- --include-fonts`，字集变动时补跑 `npm run font:build`。
- 三方合并基准规则见 [release.md](release.md#themejson-基准) 与 [provenance.md](provenance.md)。

## 六个工作流

`.github/workflows/` 下共配置六个工作流：`ci.yml`、`pages.yml`、`font.yml`、`security.yml`、`release-please.yml` 与 `release.yml`。

| 工作流 | 触发条件 | 核心步骤 | 权限声明 |
| --- | --- | --- | --- |
| `ci.yml` | 推送 `main` 或提 PR | 解析 Node、`npm ci`、`npm run ci`、`npm run check:subpath` | `contents: read` |
| `pages.yml` | 推送 `demo` 或手动 | 解析 Node、`npm ci`、`npm run build`、`check-deployment-base`、部署 `dist/` | `contents: read`、`pages: write`、`id-token: write` |
| `font.yml` | 手动或 PR 带 `font-rebuild` 标签 | 装 Node/Python、`font:fetch`、`font:build -- --skip-fetch --force`、比对 6 条产物、`font:check` | `contents: read` |
| `security.yml` | 每周一 03:30 或手动 | 解析 Node、`npm ci`、`npm run audit:prod` | `contents: read` |
| `release-please.yml` | 手动（`workflow_dispatch`） | 调用 `release-please-action@v4` 维护版本 PR 与 `CHANGELOG.md` | `contents: write`、`pull-requests: write` |
| `release.yml` | 手动（传入 `tag`） | 校验标签与包版本、确认 Release 存在、`git archive` 打包与 `SHA256SUMS` 上传 | `contents: write` |

- `ci.yml` 与 `pages.yml` 的域名和子路径均提升至文件顶部 `env:`，派生独立站点只需修改顶部配置与触发分支。
- `ci.yml` 的 `paths-ignore` 禁止忽略 `content/**`（由 `check:ci-contract` 离线断言），以防漏检字符集与互链。
- `ci.yml` 按根路径校验快照后跑 `check:subpath`；`pages.yml` 带子路径构建并校验后发布至 `github-pages` 环境。
- `release-please.yml` 与 `release.yml` 均仅响应 `workflow_dispatch`，不在日常推送时自动触发。

## 构建期环境变量与托管配置

| 变量 | 作用 | 未设置或为空时的行为 |
| --- | --- | --- |
| `SITE_URL` | 站点 origin（生成 RSS、`canonical`、`og:url`、分享图与 sitemap） | 回退 `https://example.invalid` 并告警；不输出 `canonical`/`og:image` 与 sitemap，`check:prod-artifacts` 判败 |
| `ASTRO_VERSICARIUM_BASE_PATH` | 部署子目录前缀（传入 Astro `base`，`trailingSlash: 'always'`） | 默认 `/`；非空值规范化为 `/segment/` |
| `SITE_TIMEZONE` | IANA 时区标识符，覆盖 `site.json` | 按 `SITE_TIMEZONE` > `site.json` > `Asia/Shanghai` 回退；非法值直接抛错 |

- `SITE_URL` 仅填协议与域名，子路径必须交由 `ASTRO_VERSICARIUM_BASE_PATH` 表达。
- Windows Git Bash 下传入 `/` 开头变量需前置 `MSYS_NO_PATHCONV=1`，防止被转换为本地盘符路径。
- 生效站点时区由 `resolveSiteTimezone()` 注入客户端（条目 `timezone` 仅管单篇）；改时区或字体后需重启开发服。
- `pages.yml` 须在工作流级 `env` 声明 `SITE_URL` 与 `ASTRO_VERSICARIUM_BASE_PATH`，使构建与校验共享同一 `base`。
- 主页仓库（`<owner>.github.io`）或绑定自定义域名时，将 `ASTRO_VERSICARIUM_BASE_PATH` 设为 `/`。
- GitHub 仓库 Pages 发布源须选 GitHub Actions；GitHub Pages 托管层不解析 `public/_headers`。
- Netlify 与 Cloudflare Pages 发布 `dist` 并解析 `dist/_headers`；自建 Nginx/Caddy 需单配响应头。
- 构建环境要求 Node.js 22.23.4 及以上（`.nvmrc` 为 `24.22.1`），托管平台需容纳约 23.4 MB 的字体分片配额。

## check:subpath

`npm run check:subpath` 调用 `scripts/verify-subpath-build.mjs`，按 `homepage` 构建子路径并扫描 `dist/`，拦截三类问题：

1. **重复 base 前缀**：如 `/astro-versicarium/astro-versicarium/...`；
2. **不可解析的站内地址**：指向 `dist/` 中不存在的目标文件或路由；
3. **缺部署 base** 的站内 URL：部署 `base` 非 `/` 时未携带子路径前缀的站内根相对链接。

该命令独立于 `verify` 链之外，底层 `scripts/check-deployment-base.mjs` 同时供 `pages.yml` 发布门禁与单测复用。

## 本地验证与部署前核对

```bash
SITE_URL=https://planetarium1001.github.io npm run verify
SITE_URL=https://planetarium1001.github.io ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/ npm run build
ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/ npm run preview
npm run check:subpath
```

- 源仓库 `verify`（见 [development.md](development.md#verify-的十个步骤)）用 `ci.yml` 同源地址，派生站填自身 origin。
- 构建后确认 `dist/index.html`、`dist/admin/index.html` 与 `dist/sitemap-index.xml` 均已生成。
- 确认 `dist/admin/*` 无写入挂载点或后台导航，且 `dist/api/admin/*` 均为 404 静态占位。
- 子目录部署确认 `npm run check:subpath` 通过；手动上传 `dist/` 时确认 `dist/fonts/` 下分片无遗漏。
