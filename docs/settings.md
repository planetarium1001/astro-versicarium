# 主题设置

站点的全局标识、导航布局、阅读控件与排版字体均由 `src/data/settings/` 下的五个 JSON 文件管理，无需修改组件源码。

本地启动后（见[安装与运行](install.md)），可在 `/admin/theme/` 可视化校验并保存，或直接编辑 JSON 文件后刷新页面。

## 八组设置与五个文件

后台主题页将全站可配置项划分为八个功能组，按职责映射至五个 JSON 文件：

| 文件 | 承载的设置分组与范围 |
| --- | --- |
| `site.json` | **站点设置**：标题、描述、语言、时区、窄屏标题与边距、页脚版权、备案、后台概览公开开关、图标、社交链接 |
| `shell.json` | **侧栏设置**（文本与导航）：侧栏站点名、窄屏标题、引语、导航项标签与排序 |
| `home.json` | **首页设置**：首屏 Hero 图案或自定义图片、主导语与补充导语、「更多」筛选跳转链接 |
| `page.json` | **内页设置**（栏目级）：六个列表页标题与副标题、归档版本模式、分页开关与条数、列表订阅源、动态默认作者 |
| `ui.json` | **条目版本**、**条目系列**、**代码显示**、**排版字体**，侧栏分隔线与底部按钮，以及内页元信息、阅读模式、浮动列与**浏览数据** |

读写与安全边界：

- **按组增量写入**：后台保存时仅改写发生变更的 JSON 文件，未改动文件保持原样。
- **生产只读隔离**：写入接口仅在本地开发环境开放，生产构建为纯静态只读站点（见[后台使用](admin.md)）。

## 站点设置

`site.json` 管理全局标识、视口几何参数、页脚备案与社交外链：

| 字段 | 说明 |
| --- | --- |
| `title`、`description`、`defaultLocale` | 站点标题、默认描述与默认语言标识 |
| `timezone` | 站点默认 IANA 时区，用于解析无偏移日期 |
| `titleMaxPercent` | 窄屏顶栏标题最大宽度百分比，范围 `10`–`100`（代码默认 `35`，模板默认 `50`） |
| `pageGapPx` | 桌面端（`≥901px`）页面外缘间隙（像素），范围 `32`–`160`，默认 `32` |
| `railOffsetPx` | 窄屏（`≤900px`）浮动操作列距右缘距离（像素），范围 `0`–`32`，默认 `6` |
| `footer`、`filings` | 页脚起始年份、版权文案，以及 ICP / 公安备案号、链接、图标与展示页面范围 |
| `adminOverview` | 生产构建是否公开 `/admin/` 概览页，以及关闭时的提示语 |
| `favicon`、`socialLinks` | 三个站点图标路径槽位；预置社交项（GitHub、X、邮箱）排序及自定义外链列表 |

### 站点时区

无显式偏移的日期统一按「`SITE_TIMEZONE` 环境变量 > `site.json` 的 `timezone` > 默认值 `Asia/Shanghai`」解析：

- **检索与来源徽标**：后台支持检索 IANA 名称并实时预览偏移，徽标指示 `站点默认`、`自定义` 或 `环境变量覆盖`。
- **环境变量锁定**：当 `SITE_TIMEZONE` 生效时，后台输入框自动只读，需修改环境变量并重启开发服务器。
- **编辑器快照同步**：修改站点时区后需重启 `npm run dev` 刷新编辑器快照；单篇覆盖见[内容与写作](content.md#条目时区)。

## 侧栏设置

侧栏在桌面端固定于左侧，窄屏收起为顶栏与抽屉（跨 `shell.json` 与 `ui.json` 存储）：

- **品牌与引语**：`brandTitle` 支持多行 HTML 站点名，`titleNarrow` 设窄屏顶栏标题，`quote` 设底部引语。
- **导航菜单**：`nav` 数组配置各栏目的 `label`、`ornament`、`order` 与 `visible`，支持重命名与排序。
- **分隔线与操作项**：`layout.sidebarDivider` 设分隔线样式，`sidebarActions` 控制 RSS、主题切换与后台入口按钮显隐。

## 首页设置

`home.json` 控制首页首屏视觉与引导区：

- **首屏图像**：通过 `heroPresetId` 选择内置图案，或配置 `heroImageSrc` 与 `heroImageAlt` 使用自定义图片。
- **导语与跳转**：`introLead`、`introMore` 及对应开关控制两段导语；`introMoreLinks` 配置最多两个栏目或标签跳转入口。

## 内页设置

内页设置涵盖各栏目页头、时间元信息与阅读辅助功能：

- **栏目页头**：分别配置 `blog`、`projects`、`bits`、`devlog`、`archive`、`about` 六个页面的 `title` 与 `subtitle`。
- **归档版本模式**：`archive.versionMode` 设为 `all` 展示全部历史版本，设为 `latest` 时每组仅展示最新版。
- **元信息与分页**：可控制文章页与卡片的日期类型、精度、标签、字数与阅读时长；列表支持 `1`–`100` 条分页及 `listRss` 开关。
- **动态署名与浮动列**：`bits.defaultAuthor` 配置动态默认署名与头像；右侧浮动列可开关阅读模式、回到阅读位置与回到顶部按钮。

## 条目版本

当文章或项目配置了多版本字段并填写了版本名称（`versionName`）时，本组决定其在列表、归档与项目卡片中的展示位置：

- 提供三个选项：不显示（`hidden`）、标题后（`before-label`，位于标题之后、版本号之前）、版本号后（`after-label`，置于版本号之后）。
- 未配置版本字段的普通条目不受此设置影响。

## 条目系列

对于填写了 `series` 的系列文章，本组通过两项配置控制系列名与阅读序号的呈现：

- **展示位置**：支持不显示（`hidden`）、元信息行（`meta`，默认）、标题胶囊（`pill`）与标题前缀（`prefix`），作用于列表、归档与文章页。
- **阅读序号开关**：`entrySeriesOrder` 控制 `2/5`（第 2 篇 / 共 5 篇）序号的显隐；关闭后仅显示系列名称。

## 代码显示

`ui.json` 中的 `codeBlock.showLineNumbers` 控制围栏代码块是否显示行号，默认开启。

## 排版字体

主题采用全本地自托管中文字体，按 CSS `unicode-range` 切分为基础分片与生僻字分片，加载时不请求外部字体服务：

- **四个字体用途**：`readable`（正文）、`copy`（导语与关于页）、`mono`（代码）、`brand`（侧栏品牌），后台卡片实时显示字体体积。
- **覆盖策略**：`full` 含完整分片；`common` 模式下不加载 `fonts.dlc.generated.css` 生僻字样式表，生僻字回退系统字体。
- **分片统计台账**：精确的字库面数与字节统计以 `tools/font-manifest.json` 及 [Agent 文档 · 事实台账](agents/facts.md) 为准。
- **按内容重建字库**：新增生僻字后需运行 `npm run font:build` 并提交产物，否则 `npm run check:font-charset` 会报错阻断。
- **免重切场景**：仅在后台调整现有字体用途分配或切换覆盖策略、未新增正文字符时，无需重新切片。
- **Python 环境**：重建前运行 `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`。
- **源字体缓存**：首次重建会自动下载源字体并缓存至本地 `tools/fonts-src/` 目录（不纳入 Git）。

## 站点图标

`node scripts/favicon.mjs` 会在启动与构建前自动生成多尺寸图标及 `site.webmanifest`（见[开发文档](developers/favicon.md#品牌源图与派生图)）。

源图按 `versicarium-logo.png` → `favicon.png` → `favicon.source` → `favicon.svg` → 现有根图标的优先级选取：

| 规格 | 输出路径与细节 |
| --- | --- |
| `16` / `32` 像素 PNG | `public/images/site/generated/favicon-16x16.png` 与 `public/favicon-32x32.png` |
| `180` 像素 PNG | `public/apple-touch-icon.png`（不透明暖白底色，主体内缩约 10%） |
| `192` / `512` 像素 PNG | `public/images/site/generated/`（PWA 图标，暖白底色，内缩约 14% 适配 maskable） |
| 三帧 ICO 与位图 SVG | `public/favicon.ico`（16/32/48）与 `public/favicon.svg`（内嵌 64px PNG，`≤32KB`） |

- **后台上传 PNG**：须为近似正方形，边长 `16`–`512` 像素、体积 `≤256KB`；触摸图标留空时自动复用标签页图标。
- **配置自定义 SVG**：放入 `public/` 并填入 `/文件名.svg`；仅配自定义 PNG 时 `/favicon.svg` 返回 404 防冲突，修改后需重启或重构建。

<details>
<summary>site.json 图标配置与 ui.json 字体配置示例</summary>

```json
{
  "favicon": {
    "svg": "/<ICON-NAME>.svg",
    "png": "/images/site/<UPLOADED-PNG>",
    "appleTouchIcon": "/images/site/<TOUCH-PNG>"
  },
  "typography": {
    "readable": "<BODY-FONT-ID>",
    "copy": "<COPY-FONT-ID>",
    "mono": "<MONO-FONT-ID>",
    "brand": "<BRAND-FONT-ID>"
  },
  "fontCoverage": "full"
}
```

</details>

## 浏览数据

`ui.json` 的 `viewStats` 控制页面浏览量（PV）与访客数（UV）展示，主题仅渲染 DOM 槽位，不内置任何统计上报逻辑：

| 字段 | 作用 |
| --- | --- |
| `showPv`、`showUv` | 是否开启浏览量、访客数显示 |
| `pvLabel`、`uvLabel` | 数值前方的文本前缀，最长 8 个字符 |
| `onArticleMeta`、`onIndexPages` | 是否分别在文章页元信息行、列表页页脚渲染槽位 |

- **显示规则**：未写入数据的槽位默认隐藏；写入纯数字自动格式化千分位，格式化文本（如 `1.2万`）原样输出。
- **事件通知**：槽位渲染就绪后，页面会在 `document` 上派发 `astro-whono:view-stats-ready` 事件。
- **客户端接入**：通过 `src/scripts/view-stats.ts` 写入数据，契约详见 [PV / UV 接入](agents/view-stats.md)。

## 生效方式

- **刷新即生效**：常规文本、导航排序、列表分页与元信息开关保存后，刷新浏览器即可查看。
- **重启或构建生效**：更换排版字体、上传或修改图标、更改站点时区后需重启 `npm run dev`；线上生效需提交 Git 并重新构建部署。
