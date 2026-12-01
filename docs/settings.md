# 主题设置

## 范围

本篇覆盖：八组设置的用途、五个设置文件的对应关系、站点时区控件、字体与重建、站点图标、浏览数据的显示与接入。前置：站点能在本地运行，见[安装与运行](install.md)。

## 八组设置

设置分八组，后台主题页按组展示；也可以直接改 `src/data/settings/` 下的文件，刷新页面生效。

| 分组 | 内容 |
| --- | --- |
| 站点设置 | 站点标题、描述、语言、时区、页脚、备案、后台概览、社交链接、站点图标、窄屏标题宽度、页面外缘间隙、浮动按钮右侧距离 |
| 侧栏设置 | 侧栏站点名、窄屏标题、引语、导航标签与顺序、分隔线、RSS 与主题切换按钮、后台入口按钮 |
| 首页设置 | 首页 hero、导语主文案与补充文案、「更多」入口 |
| 内页设置 | 各列表页标题与副标题、归档版本模式、文章元信息、卡片日期、分页、列表订阅源、动态默认作者、浮动操作列、阅读模式、浏览数据 |
| 条目版本 | 版本名称显示在标题后、版本号后，或不显示 |
| 条目系列 | 系列名与阅读序号放在元信息行、标题胶囊、标题前缀，或不显示 |
| 代码显示 | 代码块是否显示行号 |
| 排版字体 | 正文、文案、等宽、品牌四个字体用途，以及字库覆盖范围 |

## 五个设置文件

| 文件 | 内容 |
| --- | --- |
| `src/data/settings/site.json` | 站点设置 |
| `src/data/settings/shell.json` | 侧栏设置 |
| `src/data/settings/home.json` | 首页设置 |
| `src/data/settings/page.json` | 内页设置里的列表页标题、归档版本、分页、订阅源、动态默认作者 |
| `src/data/settings/ui.json` | 条目版本、条目系列、代码显示、排版字体，以及内页设置里的文章元信息、卡片日期、阅读模式、浮动操作列、浏览数据，侧栏设置的分隔线与按钮开关 |

- 后台保存只写有变化的分组；直接改文件则刷新页面生效。
- 换字体是例外：字体在开发服务器启动时读取，改完要重启 `npm run dev`。
- 后台只在开发环境可写，线上站点只读，见[后台使用](admin.md)。

## 站点设置

| 字段 | 作用 |
| --- | --- |
| `title`、`description`、`defaultLocale` | 站点标题、默认描述与语言 |
| `timezone` | 站点时区（IANA），用于解释没有偏移的日期，见本篇「站点时区」 |
| `titleMaxPercent` | 窄屏标题占可用宽度的百分比，10–100 |
| `pageGapPx` | 页面外缘间隙，32–160，默认 32，只在 901px 以上生效 |
| `railOffsetPx` | 窄屏浮动操作列右缘距离，0–32，默认 6，只在 900px 以下生效 |
| `footer` | 页脚起始年份、是否显示当前年份、版权文案 |
| `filings` | ICP 备案、公安备案（号码、链接、图标）与显示范围 |
| `adminOverview` | 概览页是否公开，以及关闭时的提示文字 |
| `favicon` | 站点图标三个槽位，见本篇「站点图标」 |
| `socialLinks` | 预置项（GitHub、X、邮箱）、预置项顺序与自定义项，按顺序显示 |

### 站点时区

- 取值顺序：`SITE_TIMEZONE` 环境变量 > `site.json` 的 `timezone` > `site.config.mjs` 的默认值 `Asia/Shanghai`；只有这一份优先级实现。
- 后台的输入框可搜索 IANA 名称，候选是六个常用项加浏览器支持的完整时区清单；浏览器不支持 `Intl.supportedValuesOf` 时只给常用项，输入框仍可自由填写。
- 输入框下方实时显示站点本地时间与偏移，形如 `当前：2026-12-01 18:12（UTC+8）`。
- 旁边有来源徽标，三种状态：`来源：站点默认`、`来源：自定义`、`来源：环境变量覆盖`。`SITE_TIMEZONE` 覆盖时输入框只读，提示改环境变量后重启 dev server。
- 非法值的提示是「站点时区必须是有效的 IANA 名称（示例：Asia/Shanghai、UTC）」，保存被拒绝。
- 保存写入 `site.json`；编辑器的时区快照在 dev server 启动时注入，改完时区要重启 `npm run dev`，编辑器里的日期控件才按新时区回显。
- 每个条目还能用自己的 `timezone` 覆盖，见[内容与写作 · 条目时区](content.md#条目时区)。

## 侧栏设置

- `brandTitle`：侧栏站点名，可写多行 HTML 片段。
- `titleNarrow`：窄屏标题。
- `quote`：侧栏底部引语。
- `nav`：导航项数组，每项含 `id`、`label`、`ornament`（分隔符号）、`order`、`visible`；可以改名、调顺序、控制是否显示。
- `layout.sidebarDivider`、`sidebarActions`：分隔线样式，以及 RSS、主题切换、后台入口三个按钮的开关，写在 `ui.json`。

## 首页设置

- `introLead`、`introMore`：导语主文案与「更多」入口文案；`introMoreLinks` 决定「更多」指向哪个标签筛选。
- `showIntroLead`、`showIntroMore`：两段文案各自可开关。
- `heroPresetId`：首页 hero 用内置图案；也可以把 `heroImageSrc` 指向自己的图片，`heroImageAlt` 是替代文本。

## 内页设置

- 列表页：`blog`、`projects`、`bits`、`devlog`、`archive`、`about` 各自的 `title` 与 `subtitle`。
- 归档版本：`archive.versionMode` 取 `all` 显示全部版本文档，取 `latest` 只显示每个版本组的最新版；不影响项目弹窗与文章页的版本导航。
- 文章元信息：日期、日期前缀、日期显示（发布 / 更新 / 两者）与精度（日期 / 日期时间）、标签、字数、阅读时长。
- 卡片日期：列表卡片显示发布、更新还是两者。
- 分页：首页、博客、动态、开发日志、归档分别开关，条数 1–100。
- 订阅源：`listRss` 控制三个列表是否输出订阅入口。
- 动态默认作者：`bits.defaultAuthor` 的 `name` 与 `avatar`。
- 浮动操作列：阅读模式入口、回到上次阅读位置、回到顶部。
- 浏览数据：见本篇「浏览数据」。

## 条目版本

- 三个选项：不显示（`hidden`）、标题后（`before-label`，版本名称紧接标题、在版本号之前）、版本号后（`after-label`，放在版本号之后）；影响列表、归档与项目卡片。
- 没有版本字段的条目不受影响。

## 条目系列

- 四种呈现：不显示（`hidden`）、元信息行（`meta`，默认）、标题胶囊（`pill`）、标题前缀（`prefix`）。
- `entrySeriesOrder` 单独控制 `2/5` 这类阅读序号：关掉后序号消失，系列名照旧显示。
- `2/5` 是阅读次序（第 2 篇 / 共 5 篇），不是版本号；系列成员之间没有「最新 / 历史」之分。
- 影响列表、首页与归档，也影响文章页底部元信息行的系列入口；没有 `series` 字段的条目不受影响。

## 代码显示

- `codeBlock.showLineNumbers` 控制代码块是否显示行号，默认显示。

## 排版字体

- 四个用途：`readable` 用于正文与标题，`copy` 用于导语与关于页，`mono` 用于代码，`brand` 用于侧栏站点名与引语。
- `fontCoverage` 决定自托管中文字体包含哪些字：`full` 覆盖完整字符集，`common` 只含常用字，生僻字交给系统字体。
- 后台排版字体区会显示每个用途当前的字体体积。

<details>
<summary>ui.json 的字体与覆盖设置</summary>

```json
{
  "typography": {
    "readable": "<BODY-FONT-ID>",
    "copy": "<COPY-FONT-ID>",
    "mono": "<MONO-FONT-ID>",
    "brand": "<BRAND-FONT-ID>"
  },
  "fontCoverage": "<FULL-OR-COMMON>"
}
```

- 四个用途各填一个字体标识，可选项见后台的字体卡片。
- `<FULL-OR-COMMON>` 换成 `full` 或 `common`。

</details>

## 字体文件与重建

站点自带中文字体，随构建一起发布，页面不向外部字体服务请求。

字体按用途和常用程度切成小片，浏览器只下载页面命中的部分：

| 分片 | 内容 | 何时下载 |
| --- | --- | --- |
| 基础分片 | 常用字、标题字、符号与拉丁字母 | 打开页面就下载命中的分片 |
| 生僻字分片 | 基础分片之外的字 | 页面出现生僻字时才按 `unicode-range` 下载对应分片 |

- 当前内容下基础分片 35 个、合计 2.25 MB，生僻字分片 82 个、合计 20.11 MB，生成物共 117 个 WOFF2、约 22.4 MB，都在 `public/fonts/`。
- 一个页面通常只下载其中几片，不会拉全量；具体字节数与分片数量看 `tools/font-manifest.json` 的 `summary`。
- 覆盖策略选 `common` 时不输出生僻字分片，生僻字交给系统字体。

### 按自己的内容重建

分片按站点自己的内容算出来，不是固定集合：构建时扫描 `content/`、页面模板、设置与基线字符集，统计实际用到的字，再按角色切成基础分片与生僻字分片。

```bash
npm run font:build
```

- 新写了大量内容、换过字体或调整覆盖策略后重建一次，让分片贴合当前内容。
- 重建会改写 `public/fonts/`、两个生成的字体样式表（`src/styles/fonts.generated.css`、`src/styles/fonts.dlc.generated.css`）与 `tools/font-manifest.json`，需要一起提交。
- 内容改了却没重建时，`npm run check:font-charset` 会报字符集过期，`npm run verify` 里的字体覆盖检查也会拦下。

### 重建的代价

- 需要本机装 Python 3 与 `fonttools`、`brotli`：`python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`。解释器按「项目内 `.venv` → `FONT_PYTHON` → PATH 里的 `python3`」顺序探测，全部失败会打印可直接复制的修复命令；`requirements.txt` 已锁定版本，换版本会改变 WOFF2 字节，需要重跑 `font:build` 并提交全部产物。
- 首次运行会下载源字体到 `tools/fonts-src/`，三个文件合计约 54 MB，派生实例也写在这个目录，整个目录不进仓库；命中 SHA-256 缓存后不再联网。
- 生成分片是耗时主体，期间 CPU 占用较高。
- 生成物约 22 MB 进入仓库；内容变化会改变分片哈希，访客需要重新下载字体。

只调整字体用途或覆盖策略、不改内容时，用后台改设置即可，不必重建。

## 站点图标

- 主题自带一套从品牌源图派生的图标：标签页（`/favicon.svg` 与 16、32 像素 PNG）、主屏（180 像素）、安装（192、512 像素）、16/32/48 三帧 ICO 与 `site.webmanifest`。
- 图标由 `node scripts/favicon.mjs` 生成，`predev` 与 `prebuild` 自动运行；源图按 `public/images/brand/versicarium-logo.png` → `favicon.png` → `favicon.source` → `favicon.svg` → 现有根图标的顺序取第一个存在的文件。
- `favicon.svg` 内嵌 64 像素 PNG（base64，不超过 32KB），`<head>` 同时保留 PNG 链接兜底。
- 后台上传 PNG：正方形，宽高偏差不超过 `max(2px, 长边 2%)`，边长 16–512 像素，不超过 256KB；只传标签页图标即可，触摸图标留空时沿用同一张。
- 想用 SVG：把文件放进 `public/`，再在站点设置的图标路径里填写文件名。
- 自定义图标的路径存在且不是模板默认值时，根路径的 `/favicon-32x32.png` 与 `/apple-touch-icon.png` 会换成自定义图标；未配置自定义 SVG 时 `/favicon.svg` 返回 404。
- 上传、替换源图或修改图标路径后重启 `npm run dev` 或重新构建；生成器只在 `predev` 与 `prebuild` 运行。

图标按源图生成这些尺寸：

| 尺寸 | 用途 | 落点 |
| --- | --- | --- |
| 16 与 32 像素 | 浏览器标签页 | 根 `public/favicon-32x32.png`；16 像素在 `public/images/site/generated/favicon-16x16.png` |
| 180 像素 | 手机主屏 | 根 `public/apple-touch-icon.png`，不透明暖白底，logo 内缩约 10% |
| 192 与 512 像素 | 安装到桌面后的图标 | `public/images/site/generated/`，不透明暖白底，内缩约 14%（满足 maskable 安全圆） |
| 16/32/48 三帧 ICO | 老浏览器与直接访问 `/favicon.ico` | 根 `public/favicon.ico` |
| SVG | 支持矢量图标入口的浏览器 | 根 `public/favicon.svg`（内嵌 64 像素 PNG，非矢量重绘） |

作者头像、分享图与首页 hero 也从同一张品牌源图派生，见[开发者文档](developers/favicon.md#品牌源图与派生图)。

<details>
<summary>site.json 的图标路径</summary>

```json
{
  "favicon": {
    "svg": "/<ICON-NAME>.svg",
    "png": "/images/site/<UPLOADED-PNG>",
    "appleTouchIcon": "/images/site/<TOUCH-PNG>"
  }
}
```

- `<ICON-NAME>` 换成放进 `public/` 的 SVG 文件名，不要带 `public/`。
- 上传后后台会自动写入后两项，一般不用手改；清空即回到自带图标。

</details>

## 浏览数据

「内页设置」的浏览数据控制浏览量（PV）与访客数（UV）的显示。字段在 `src/data/settings/ui.json` 的 `viewStats` 中：

| 字段 | 作用 |
| --- | --- |
| `showPv`、`showUv` | 是否显示浏览量、访客数 |
| `pvLabel`、`uvLabel` | 数字前缀，最多 8 个字符 |
| `onArticleMeta` | 显示在文章页的元信息行 |
| `onIndexPages` | 显示在列表页页脚 |

- 主题只渲染槽位与样式，仓库里没有任何统计实现。
- 没有填值的槽位保持隐藏，不占位；数字可以是纯数字或 `1.2万` 这类文本，纯数字按千分位显示，文本原样显示。
- 接入点 `src/scripts/view-stats.ts` 当前是空模块，页面加载时会引入它；写入 API 在 `src/lib/view-stats.ts`。
- 槽位带当前页面的范围、路径与标题，可以按页面取数；槽位渲染完成后，页面在 `document` 上派发就绪事件 `astro-whono:view-stats-ready`。
- 完整的槽位契约、API 与取数提示词见 [Agent 文档 · PV / UV 接入](agents/view-stats.md)。

## 生效方式

- 后台保存或直接改设置文件，刷新页面即可生效。
- 换字体、换图标源图、改站点时区后要重启 `npm run dev`，或重新构建。
- 提交仓库并重新构建后线上才会更新。
