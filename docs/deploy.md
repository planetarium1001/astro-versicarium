# 部署上线

## 范围

本篇覆盖：构建与产物、站点地址与子目录、GitHub Pages、其他静态托管、自建服务器与发布前检查。前置：站点能在本地构建，见[安装与运行](install.md)。

## 构建与产物

- `npm run build` 生成 `dist/`，内容是网页、样式、脚本、图片与字体。
- 产物是纯静态文件，任何静态托管都能放，不需要 Node.js 服务与数据库。
- 构建读取 `content/` 与 `src/data/settings/`；构建出来的后台只读。
- 本地确认效果：先构建，再运行 `npm run preview`。
- 构建前会自动跑 `prebuild` 的 `scripts/favicon.mjs`，把站点图标与作者头像生成到 `public/`。

## 站点地址与子目录

两个环境变量决定页面里的地址（完整清单与默认值见仓库根 `.env.example`）：

| 变量 | 作用 |
| --- | --- |
| `SITE_URL` | 站点完整地址，用于订阅源、canonical、`og:url`、分享图与站点地图 |
| `ASTRO_VERSICARIUM_BASE_PATH` | 子目录部署前缀，默认 `/` |

- 不设置 `SITE_URL` 时退回占位地址 `https://example.invalid`，站点地图不生成，`robots.txt` 也不写 Sitemap 行，产物检查会失败。
- 部署在域名根目录时只设 `SITE_URL`；部署在 `https://example.com/blog/` 时再把子目录设成 `/blog/`。
- 只设地址不设子目录，站内链接会指向站点根目录。
- `SITE_URL` 只写协议与域名，带路径时行为不一致（`robots.txt` 保留路径段，canonical 会丢掉路径）。

<details>
<summary>带站点地址构建</summary>

```bash
SITE_URL=<SITE-URL> npm run build
SITE_URL=<SITE-URL> ASTRO_VERSICARIUM_BASE_PATH=/<SUBDIR>/ npm run build
```

- `<SITE-URL>` 换成站点地址，只写协议与域名，不带路径。
- `<SUBDIR>` 换成子目录名，前后都要有斜杠。

</details>

<details>
<summary>Git Bash 里设置子目录</summary>

```bash
MSYS_NO_PATHCONV=1 ASTRO_VERSICARIUM_BASE_PATH=/blog/ npm run build
```

- Windows 的 Git Bash 会把 `/blog/` 当成磁盘路径改写，构建出的链接会错；加 `MSYS_NO_PATHCONV=1` 阻止改写，只影响当次命令。
- 子目录值里出现 `:` 或空白时，`astro.config.mjs` 会在配置期直接报错，而不是产出错误链接。

</details>

## GitHub Pages

前置：在仓库 Settings → Pages 把 Source 设为 GitHub Actions。不要选 Deploy from a branch，那是 GitHub 自带的构建，产物不是 Astro 的 `dist/`。

仓库自带 `.github/workflows/pages.yml`。模板站的触发分支是 `demo`，自己的站点一般改成 `main`。要改的只有文件开头三处：

- `on.push.branches`：发布分支。
- `env.SITE_URL`：站点地址，只写协议与域名，不带路径。
- `env.ASTRO_VERSICARIUM_BASE_PATH`：部署在子目录写 `/<REPO>/`，根目录写 `/`。

改完推送，或在 Actions 页面手动运行 `pages` 工作流，等运行结束打开 Pages 给出的地址。

站点地址规则：

- 项目页带仓库名：`https://<USERNAME>.github.io/<REPO>/`，对应 `ASTRO_VERSICARIUM_BASE_PATH: /<REPO>/`。
- 仓库名是 `<USERNAME>.github.io`（用户主页仓库）时部署在根路径，对应 `ASTRO_VERSICARIUM_BASE_PATH: /`。
- 绑定自定义域名后，`SITE_URL` 写域名，`ASTRO_VERSICARIUM_BASE_PATH` 写 `/`。

工作流分两段：

- `build`：检出代码、装依赖、构建，再用 `node ./scripts/check-deployment-base.mjs` 检查上一步产物里的重复前缀、不可解析站内地址与缺部署 base 的站内 URL（`href`/`src`/`srcset`、JSON、CSS `url()`），最后把 `dist/` 上传成 Pages 产物。
- `deploy`：只负责把产物发布到 Pages，不重复构建。

注意事项：

- `checkout` 不写 `ref`，部署的就是触发本次运行的分支。
- 构建前必须给 `SITE_URL`，否则站点地图不生成，产物检查会失败。
- 两个变量都放在工作流级 `env`：构建与产物校验都要读它们，只给某一步会让两步看到不同的前缀。
- `github-pages` 环境若设了部署分支限制，要放行自己的发布分支。
- 首次部署或改了 Pages 设置后，等 Actions 运行结束再刷新页面。

常见失败：

- Pages 的 Source 选了 Deploy from a branch：产物不是 Astro 的 `dist/`，改成 GitHub Actions。
- 子目录变量漏设：项目页的站内链接指向站点根目录。
- 权限不足：缺 `pages: write` 或 `id-token: write`，部署步骤失败。
- Pages 未启用：部署步骤直接失败，先在 Settings → Pages 开启再重跑。
- 自定义域名后子目录仍带仓库名：把 `ASTRO_VERSICARIUM_BASE_PATH` 改成 `/`。

GitHub Pages 不读取 `dist/_headers`：CSP、HSTS、X-Frame-Options 等只写在 `_headers` 里的响应头在该宿主上不生效。需要这些响应头的站点，用 Cloudflare 前置或自建服务器按后文「其他静态托管 / 自建服务器」小节单独配置。

`ci.yml` 只负责推送与 PR 的完整校验，不部署；`release-please.yml` 与 `release.yml` 只服务主题发版，自己的站点不需要保留。工作流与分支模型见[开发文档 · 部署](developers/deploy.md)。

## 其他静态托管

- Netlify：仓库自带 `netlify.toml`，构建命令 `npm run build`，发布目录 `dist`。
- Cloudflare Pages：手动填构建命令与输出目录，构建环境里设置 `SITE_URL`，子目录部署时再设 `ASTRO_VERSICARIUM_BASE_PATH`。
- 通用配置：Node.js 22.23.4+，构建命令与输出目录同上。
- `public/_headers` 是安全响应头与长缓存配置，只有 Netlify、Cloudflare Pages 等读取该文件的平台生效；GitHub Pages 与 nginx 不读取。
- CSP 由构建期脚本生成：`npm run build && node ./scripts/check-csp.mjs` 会把 `public/_headers` 的规则与按产物计算的内联脚本/样式 sha256 合并进 `dist/_headers`。已接到 `package.json` 的 `postbuild`：`npm run build` 后自动生成 `dist/_headers`；托管商直接用 `npm run build` 即可，只构建不生成时产物里没有 CSP。
- `public/_headers` 里不再手写 `Content-Security-Policy`：手写（尤其带 `'unsafe-inline'`）会被 `scripts/check-csp.mjs` 判失败。生成策略里 `script-src` 只放行 `'self'` 与内联脚本哈希；`style-src` 因正文内联样式与 Shiki 高亮保留 `'unsafe-inline'`，`<style>` 元素层由 `style-src-elem` 的哈希收紧（取舍见脚本头注释）。
- `node ./scripts/check-csp.mjs --check` 只校验不写盘，适合 CI 拦住「改了内联脚本但没重新生成 `dist/_headers`」的漂移。

## 自建服务器

- 构建：按上面确定站点地址与子目录，运行 `npm run build`。
- 上传：只传 `dist/` 里的内容，源码、`node_modules/` 与本地缓存不要上传。
- Nginx：站点按目录生成页面，文章地址对应目录里的 `index.html`，不需要额外的重写规则。
- HTTPS：证书用托管商提供的或 Let's Encrypt；启用后把 `SITE_URL` 改成 `https://` 开头并重新构建。
- `/_astro/` 与 `/fonts/` 下的文件名带内容哈希，适合在服务端配置长缓存。
- 子目录部署时，站点目录放在域名下的对应路径，或单独加 `location /<SUBDIR>/` 指向该目录。

<details>
<summary>rsync 上传</summary>

```bash
rsync -rlptD --delete --chmod=D755,F644 dist/ <SERVER-USER>@<SERVER-HOST>:<SERVER-DIR>/
```

- `<SERVER-USER>`、`<SERVER-HOST>`、`<SERVER-DIR>` 换成服务器账号、地址与站点目录。
- `--delete` 会删除目标目录里多余的文件，第一次上传前确认目标目录只放站点文件。

</details>

<details>
<summary>Nginx 站点配置</summary>

```nginx
server {
  listen 80;
  server_name <HOST-NAME>;
  root <SERVER-DIR>;
  index index.html;

  location /_astro/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
  }

  location /fonts/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
  }
}
```

- `<HOST-NAME>` 换成域名，`<SERVER-DIR>` 换成站点目录的绝对路径。
- 改完先用 `nginx -t` 检查，再重新加载 Nginx。
- 需要与 `public/_headers` 等价的响应头时，在 Nginx 里单独配置，该文件不会被 nginx 读取。

</details>

## 发布前检查

发布前在本地跑一次完整检查，并带上站点地址：

```bash
SITE_URL=<SITE-URL> npm run verify
```

- `verify` 十步依次跑：`check`（类型检查与源码守卫）、`build`、字体覆盖、页面快照、测试、编辑器岛测试，以及产物、布局、触摸目标与横向溢出四项守卫。
- 缺站点地址会在产物检查一步失败；只跑 `npm run build` 不能代替测试与产物检查。
- 子目录部署时再跑一次 `npm run check:subpath`：它以 `package.json` 的 `homepage` 推导子路径，真实构建一次并扫描重复 base、不可解析 URL 与缺部署 base 的站内 URL。
- 全部通过再发布。`verify` 会改写 `tests/fixtures/` 的页面快照，快照有变化时与改动一起提交。

## 发布后复查

- 打开首页，确认样式、图片与字体都正常加载。
- 打开一篇文章，确认正文与分享图正常；分享图地址来自 `SITE_URL`。
- 抽查站内链接、分页与归档，确认没有指向旧域名或站点根目录。
- 子目录部署时，确认访问地址带子目录前缀。
- 浏览器缓存或 CDN 可能保留旧文件，更新后清缓存再检查。

遇到问题时见[常见问题](faq.md)。
