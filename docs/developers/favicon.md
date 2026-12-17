# 站点图标

浏览器与爬虫除读取 `<link rel="icon">` 外，还常直接请求根路径默认图标。仓库通过单一品牌源图自动派生与双路根路径接管保障图标一致性；用户配置见[主题设置](../settings.md)。

## 配置字段与校验

`src/data/settings/site.json` 的 `favicon` 提供三个 `public` 根相对槽位（另保留 `favicon.source` 仅供 CLI 生成器读取）：

```json
{
  "favicon": {
    "svg": "/favicon.svg",
    "png": "/favicon-32x32.png",
    "appleTouchIcon": "/apple-touch-icon.png"
  }
}
```

- `normalizeSiteFaviconPath` 剥离空白与 `./`，拒绝协议头、`//`、`..`、`?`、`#`，统一规范为 `/...` 并校验扩展名。
- 公开层（`src/lib/settings/`）对非法值回退 `DEFAULT_SITE_FAVICON`，并在渲染 `<link>` 时自动跳过缺失文件。
- 后台保存层（`canonicalFaviconSlot` + `validateAdminThemeSettings`）保留非法原值报错并校验磁盘文件存在。

## 关键文件与入口

| 文件或入口 | 职责 |
| --- | --- |
| `src/data/settings/site.json` | `favicon` 配置字段存储文件 |
| `src/utils/favicon-defaults.ts` | 定义 `DEFAULT_SITE_FAVICON` 与 `GENERATED_SITE_FAVICON` 路径常量 |
| `src/utils/format.ts` | 提供 `normalizeSiteFaviconPath`、`getSiteFaviconLocalFilePath`、`getSiteFaviconSizesFromPath` |
| `src/lib/settings/` | 图标配置解析与 `getSiteFaviconLinks` 链接组装 |
| `src/layouts/BaseLayout.astro` | 渲染 `<head>` 图标 `<link>` 并补齐部署 `base` 前缀 |
| `scripts/favicon.mjs` | 图标与默认头像生成器，由 `predev` 与 `prebuild` 自动调用 |
| `scripts/favicon-shared.mjs` | 共享模块：默认路径、源图探测、根 ICO 覆写判定与根路径接管计划 |
| `src/integrations/site-favicon.mjs` | Astro 集成，在生产构建与 Vite 开发服双路接管根路径默认图标 |
| `src/lib/admin-console/site-assets.ts` | 后台 PNG 上传二进制头校验、内容哈希命名与孤儿旧文件清理 |
| `src/pages/api/admin/site-assets/upload.ts` | 图标上传接口，仅开发环境可用，生产构建固定为 404 |
| `src/components/admin/AdminSiteSection.astro` | 后台站点页上传控件与尺寸、体积提示文案 |
| `tools/favicon-generated.json` | 入库跟踪的生成记录文件 |
| `public/images/site/generated/` | `.gitignore` 忽略的派生文件输出目录 |

## 生成器

`scripts/favicon.mjs` 按品牌源图 → `site.json` 的 `favicon.{png,source,svg}` → `public/` 默认图顺序探测首个源图（全缺则保留现状退出）。

| 输出文件 | 规格与用途 |
| --- | --- |
| `public/favicon-32x32.png` | 标签页主入口位图，32×32，保留透明四角 |
| `public/favicon.ico` | 内存拼装的原生 ICO 文件，内含 16、32、48 三帧 |
| `public/apple-touch-icon.png` | iOS 主屏图标，180×180，填充暖白底色，徽标内缩约 10% |
| `public/author/avatar.png` | 默认作者头像，256×256，填充暖白底色，徽标占比约 88% |
| `public/favicon.svg` | 100×100 SVG，内嵌 64px PNG base64（`<= 32KB`），无外部引用 |
| `public/images/site/generated/favicon-{16x16,32x32}.png` | 标签页派生分片（16×16 供 `<head>` 的 `sizes="16x16"` 链接引用） |
| `public/images/site/generated/apple-touch-icon.png` | 与根主屏图标一致的镜像副本，供根路径接管回退使用 |
| `public/images/site/generated/icon-192.png`、`icon-512.png` | Web App Manifest 图标，暖白底色，徽标内缩约 14%（适配 maskable 安全圆） |
| `public/images/site/generated/site.webmanifest` | PWA 清单，`start_url` 与 `scope` 按部署 `base` 规范化，名称取 `site.json` 的 `title` |

- 生成目录不输出 ICO（自动清理历史残留），记录同步写入 `tools/favicon-generated.json` 与生成目录 `.favicon-generated.json`。

## 品牌源图与派生图

`public/images/brand/versicarium-logo.png`（801×801 RGBA）是全站唯一品牌源，统一派生全套图标、头像、默认分享图与首页抬头图：

| 派生资产 | 执行脚本 | 实现说明 |
| --- | --- | --- |
| 站点图标组、ICO、apple-touch、PWA 图标、默认头像、`favicon.svg` | `node scripts/favicon.mjs` | 随 `predev` / `prebuild` 自动执行 |
| `public/og-default.png`（1200×630）、`src/assets/hero.png`（2100×900） | `node scripts/brand-images.mjs` | SVG `<text>` 排版后由 `sharp` 栅格化为 PNG，记录写入 `tools/brand-images.json` |

- 换源图后依次执行 `node scripts/favicon.mjs`、`node scripts/brand-images.mjs` 与 `npm run build`。
- `node scripts/brand-images.mjs --check` 校验尺寸、哈希及 `hero.png` 墨迹是否落在 `4.19:1` 容器可见带内。
- 分享图中文字形须提前栅格化为位图：社交平台不支持 SVG `og:image`，且图内文本不在网页 WOFF2 子集覆盖范围内。

## 根 ICO 与双路接管

`shouldWriteRootIco` 仅在根 ICO 缺失、内容未变、上次自动生成未被手改，或源图为自定义图标时覆写；默认源图下若曾手换根 ICO 则跳过。

当 `favicon.svg` 或 `favicon.png` 指向有效自定义文件时（`resolveFaviconProbePlan`），`site-favicon.mjs` 不改动源码目录，双路接管根路径：

- 构建期与 Vite 前置中间件将根 `/favicon-32x32.png`、`/apple-touch-icon.png` 替换为生成分片。
- 配置了自定义 SVG 时同步替换 `/favicon.svg`；未配置或分片缺失时构建期移除文件、开发期返 `404`，绝不回退默认图标。
- 修改图标路径或替换源图后，需重启 `npm run dev` 使生成器与接管计划重新生效。

## 渲染回退

`getSiteFaviconLinks` 先映射 `public/` 校验文件存在性，再按序组装 `<head>` 链接并由 `BaseLayout` 补齐部署 `base`：

1. 存在有效自定义 `svg`/`png` 时优先输出（`svg` 的 `sizes="any"`，`png` 从文件名提取），并补充生成目录的 `16x16` PNG。
2. 自定义槽位均不可用时输出生成目录的 `16x16`/`32x32` PNG；生成目录亦缺失时回退至 `public/` 默认文件。
3. 根目录 `/favicon.ico`、`192`/`512` 图标与 `site.webmanifest` 存在时追加对应链接。
4. 主屏图标按 `appleTouchIcon` → `png` → 生成目录 → `public/apple-touch-icon.png` 顺序取首个存在项。

## 后台上传与反向代理

后台上传端点为 `POST /api/admin/site-assets/upload`（仅开放 `png` 与 `appleTouchIcon`，生产构建固定 `404`）：

- 体积上限 256 KB；校验魔数与 `IHDR`（`16–512px`，长宽差 `<= max(2px, 2%)`，与 `AdminSiteSection.astro` 同步）。
- 按内容哈希命名落盘，清理旧文件时仅删除同命名格式的未引用孤儿文件。

前置反向代理或鉴权挑战页须在拦截规则前放行图标路径，确保响应 `Content-Type` 为 `image/*`（排查另见[常见问题](../faq.md)）：

```text
^/favicon\.ico$
^/images/site/generated/
^/images/site/
^/apple-touch-icon[^/]*\.png$
```

## 常见改动与验证

| 改动内容 | 需同步修改的位置 |
| --- | --- |
| 新增派生图标尺寸 | `favicon-defaults.ts`、`scripts/favicon.mjs`、`getSiteFaviconLinks`、本页及[主题设置](../settings.md) |
| 修改路径格式校验 | `src/utils/format.ts` 的 `normalizeSiteFaviconPath`、`theme-shared/validate.ts` 错误文案、本页 |
| 修改后台上传限制 | `site-assets.ts`、`AdminSiteSection.astro` 提示文案、`tests/admin-site-assets-api.test.ts` |
| 更换模板默认或品牌源图 | 替换 `public/` 默认图或 `versicarium-logo.png`，跑 `favicon.mjs`、`brand-images.mjs` 与 `npm run build` |
| 调整双路接管或回退顺序 | `favicon-shared.mjs`、`site-favicon.mjs`、`getSiteFaviconLinks` 及 `tests/theme-settings.test.ts` |

```bash
npm run dev
node scripts/brand-images.mjs --check
cat tools/favicon-generated.json
curl -sSI http://localhost:4321/favicon.ico
curl -sSI http://localhost:4321/images/site/generated/favicon-32x32.png
curl -sSI http://localhost:4321/favicon.svg   # 自定义 PNG 且无自定义 SVG 时期望 404
npm test
```

修改生成器或集成后须执行 `npm run build`，确认未配自定义 SVG 时 `dist/favicon.svg` 已移除且派生位图替换生效。
