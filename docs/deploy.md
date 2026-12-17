# 部署上线

Versicarium 构建产物为 `dist/` 下的纯静态文件，可托管于任意静态平台或 Web 服务器。

部署核心是配置构建期 `SITE_URL` 与 `ASTRO_VERSICARIUM_BASE_PATH`（前置条件见[安装与运行](install.md)）。

## 构建流程

执行 `npm run build` 依次完成三步，构建后可用 `npm run preview` 在本地核验产物：

1. **生成图标**：`prebuild` 运行 `scripts/favicon.mjs`，将多尺寸图标与头像写入 `public/`。
2. **渲染静态页**：自动忽略 `draft: true` 草稿，输出 `dist/` 并将 `/admin/` 固定为只读状态。
3. **写入 CSP**：`postbuild` 运行 `scripts/check-csp.mjs`，计算内联脚本与样式哈希写入 `dist/_headers`。

## 站点地址与子目录

页面绝对 URL 与站内资源前缀由两个构建期环境变量决定（参考模板见仓库根目录 `env.example`）：

| 环境变量 | 用途 | 未设置时的默认行为 |
| --- | --- | --- |
| `SITE_URL` | 公开根地址（生成 RSS、canonical、分享图与站点地图） | 回退 `https://example.invalid`，不产站点地图 |
| `ASTRO_VERSICARIUM_BASE_PATH` | 子目录路径前缀（如 `/blog/`） | `/`（根路径部署） |

- **`SITE_URL` 不含路径**：即使部署在子目录，也只填协议与域名（如 `https://example.com`）。
- **子目录首尾带斜杠**：格式须为 `/<SUBDIR>/`，若含 `:` 或空白字符会在配置解析阶段直接报错中止。
- **Windows Git Bash 保护**：MSYS 会自动转换 `/` 开头的值，执行命令时须前置 `MSYS_NO_PATHCONV=1`。

```bash
# 根路径部署
SITE_URL=<SITE-URL> npm run build

# 子目录部署（Windows Git Bash 前置 MSYS_NO_PATHCONV=1）
SITE_URL=<SITE-URL> ASTRO_VERSICARIUM_BASE_PATH=/<SUBDIR>/ npm run build
```

## GitHub Pages 部署

先在仓库 **Settings → Pages** 将 **Source** 设为 **GitHub Actions**，再调整 `.github/workflows/pages.yml` 顶部三项：

- `on.push.branches`：改为站点发布分支（通常为 `main`）。
- `env.SITE_URL`：填协议与根域名，须保留在工作流顶层 `env` 中以便构建与校验共用。
- `env.ASTRO_VERSICARIUM_BASE_PATH`：项目页填 `/<REPO>/`，用户主页仓库或自定义域名填 `/`。

工作流运行机制与平台边界：

- **基路径校验**：`build` 阶段运行 `check-deployment-base.mjs`，拦截重复前缀、不可解析地址与缺部署 base 的站内 URL。
- **权限与环境**：工作流需保留 `pages: write`、`id-token: write`，并在 `github-pages` 环境规则中放行发布分支。
- **响应头限制**：裸 GitHub Pages 不解析 `dist/_headers`，启用 CSP 等安全响应头需前置 Cloudflare 或换用其他平台。
- **其余工作流**：`ci.yml` 仅做校验，`release*.yml` 仅供上游发版，细节见[开发文档 · 部署](developers/deploy.md)。

## 其他静态托管平台

各静态托管平台的构建环境均需选择 Node.js 22.23.4 或更高版本：

- **Netlify**：自动读取根目录 `netlify.toml`（`npm run build` 与 `dist`），在环境变量配置 `SITE_URL` 即可。
- **Cloudflare Pages**：将构建命令设为 `npm run build`、输出目录设为 `dist`，并在构建环境变量中配置 `SITE_URL`。
- **禁止手写 CSP**：两平台均读取 `dist/_headers`，勿在 `public/_headers` 手写 CSP，否则构建校验会报错。
- **CSP 只读检查**：CI 可执行 `node ./scripts/check-csp.mjs --check` 校验 `_headers` 哈希。

## 自建服务器（Nginx）

构建完成后仅将 `dist/` 内的静态文件同步至服务器目录，切勿上传项目源码或 `node_modules/`：

```bash
rsync -rlptD --delete --chmod=D755,F644 dist/ <SERVER-USER>@<SERVER-HOST>:<SERVER-DIR>/
```

- **静态路由匹配**：各路由均输出目录级 `index.html`，Nginx 直接按静态目录托管，无需额外配置 URL 重写规则。
- **静态资源长缓存**：`/_astro/` 与 `/fonts/` 目录下的文件名带内容哈希，建议配置一年期 `immutable` 强缓存。
- **HTTPS 与安全头**：启用 HTTPS 后须用 `https://` 重新构建，Nginx 不读 `_headers`，安全头需写入 Nginx 配置。

Nginx 静态站点与长缓存配置参考：

```nginx
server {
  listen 80;
  server_name <HOST-NAME>;
  root <SERVER-DIR>;
  index index.html;

  location ~ ^/(_astro|fonts)/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
  }
}
```

修改配置后先执行 `nginx -t` 校验语法，再重载 Nginx 服务。

## 发布前校验与上线核查

发布前建议执行十步完整校验，子目录部署可加跑 `npm run check:subpath` 扫描缺部署 base 等站内链接问题：

```bash
SITE_URL=<SITE-URL> npm run verify
```

- **十步覆盖**：串联 16 项源码检查、构建、字体覆盖率、刷新 `tests/fixtures/` 快照、测试与四项产物检查。
- **快照同步**：若 `tests/fixtures/` 页面快照因合法改动发生更新，应随本次提交一并纳入版本控制。
- **上线抽查**：无痕窗口确认首页样式与 WOFF2 字体正常、canonical 指向 `SITE_URL`、子路径无误且 `/admin/` 只读。

遇到样式失效、图标拦截或时区偏差时，请查阅[常见问题](faq.md)。
