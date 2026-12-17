# 浏览统计接入规范（PV / UV）

主题不内置第三方统计 SDK，默认零统计请求。布局仅渲染标准化 DOM 槽位与隐藏规则，取数与回填逻辑统一写在 `src/scripts/view-stats.ts`：

- **解耦统计后端**：切换 Umami、Plausible 或自建接口无需改动 `.astro` 组件。
- **零占位降级**：未配置、超时或被拦截时，未填值槽位与分隔符保持隐藏，无空白偏移。
- **兼容严格 CSP**：不混入第三方内联脚本，保持构建期 sha256 哈希稳定。

后台开关说明见[主题设置](../settings.md#浏览数据)，全局事实见 [facts.md](facts.md)。

## 一、DOM 槽位契约

开启 `ui.json` 的 `showPv` 或 `showUv` 后，`ViewStats.astro` 在两处公开位置输出槽位（`/admin/*` 不渲染也不加载脚本）：

- **文章详情页**（`onArticleMeta: true`）：标题下方元信息行末尾（`src/layouts/ArticleLayout.astro`）。
- **首页与列表页**（`onIndexPages: true`）：页脚版权上方居中独占一行（`src/layouts/BaseLayout.astro`）。

```html
<span
  class="meta-line__item view-stats"
  data-view-stats
  data-view-scope="article"
  data-view-path="/blog/2026-12-01-theme-introduction/"
  data-view-route="/blog/2026-12-01-theme-introduction/"
  data-view-title="初见垄录：把文字种回文件夹"
>
  <span class="view-stats__item" data-view-stat="pv" hidden>
    <span class="view-stats__label">浏览</span>
    <span class="view-stats__value" data-view-stat-value></span>
  </span>
  <span class="view-stats__item" data-view-stat="uv" hidden>
    <span class="view-stats__label">访客</span>
    <span class="view-stats__value" data-view-stat-value></span>
  </span>
</span>
```

| 容器属性 | 含义与取值规则 |
| --- | --- |
| `data-view-scope` | 文章页为 `article`，首页为 `home`，其余页取剥离部署 base 后的路径首段（如 `blog`、`archive`） |
| `data-view-path` | `Astro.url.pathname`（子路径部署时含 base 前缀） |
| `data-view-route` | 规范路由：文章页为 `route.canonicalPath`，其余页为剥离部署 base 后的 `routePath` |
| `data-view-title` | 条目或页面标题；无值时不输出 |

`view-stats.css` 用 `:has(.view-stats__item:not([hidden]))` 控制显隐：子项全 `hidden` 时整组隐藏，`·` 仅在相邻可见子项间显示。

## 二、写入 API 与设置字段

`src/lib/view-stats.ts` 导出以下常量与工具函数（单测见 `tests/view-stats.test.ts`）：

| 导出项 | 说明 |
| --- | --- |
| `VIEW_STATS_READY_EVENT` | `'astro-whono:view-stats-ready'`，`BaseLayout.astro` 加载统计模块后在 `document` 上同步派发 |
| `VIEW_STATS_ITEM_SELECTOR` / `VALUE_SELECTOR` | 选择器常量 `'[data-view-stat]'` 与 `'[data-view-stat-value]'` |
| `resolveViewStats(stat?, root?)` | 查询当前页 `'pv'`、`'uv'` 或全部槽位元素；无槽位时返回 `[]` |
| `setViewStatValue(item, value)` | 格式化并写入文本，同时移除 `hidden`；失败或空值时禁止调用 |
| `formatViewStatValue(value)` | 数字与纯数字串按 `zh-CN` 千分位格式化，非数字文本原样返回，空值或 `NaN` 返回 `""` |

设置项位于 `src/data/settings/ui.json` 的 `viewStats`（代码默认值在 `src/lib/settings/defaults.ts`）：

| 字段 | 作用 | 代码默认值 |
| --- | --- | --- |
| `showPv`、`showUv` | 是否渲染 PV / UV 槽位并加载统计脚本（示例 `ui.json` 已开启） | `false` |
| `pvLabel`、`uvLabel` | 数字前缀标签（最多 8 字符） | `"浏览"`、`"访客"` |
| `onArticleMeta` / `onIndexPages` | 是否在文章元信息行 / 首页与列表页页脚显示 | `true` / `true` |

## 三、接入实现示例

直接在 `src/scripts/view-stats.ts` 编写取数与回填逻辑，无需修改组件与样式。

### 方式 A：自建计数接口或 Serverless 端点

优先读取 `data-view-route`（不受子目录 base 影响）单次请求获取当前页 `pv` 与 `uv`：

```ts
import { VIEW_STATS_READY_EVENT, resolveViewStats, setViewStatValue } from '../lib/view-stats';

const hydrateViewStats = async () => {
  const items = resolveViewStats();
  if (items.length === 0) return;
  const route = items[0]?.closest<HTMLElement>('[data-view-stats]')?.dataset.viewRoute || location.pathname;

  try {
    const res = await fetch(`/api/stats?route=${encodeURIComponent(route)}`, {
      headers: { accept: 'application/json' }
    });
    if (!res.ok) return;
    const { pv, uv } = (await res.json()) as { pv?: number | string; uv?: number | string };
    if (pv !== undefined && pv !== null && pv !== '') {
      for (const el of resolveViewStats('pv')) setViewStatValue(el, pv);
    }
    if (uv !== undefined && uv !== null && uv !== '') {
      for (const el of resolveViewStats('uv')) setViewStatValue(el, uv);
    }
  } catch {
    // 异常或被拦截时静默跳过，保持 hidden
  }
};

document.addEventListener(VIEW_STATS_READY_EVENT, () => void hydrateViewStats());
```

### 方式 B：对接 Umami

- **只读代理隐藏 Token**：Umami 统计查询接口需鉴权，建议用同域反代或边缘函数持有凭据并返回 `pageviews` 与 `visitors`，前端仅调只读接口填槽。
- **访问上报**：可在 `view-stats.ts` 调 Umami `/api/send` 并回填，或加载采集脚本；跨域或外链脚本须同步调整下方 CSP。

## 四、CSP 与隐私边界

- **同源反代优先**：`postbuild` 默认写入 `connect-src 'self'`；将统计接口反代至同源路径（如 `/api/stats`）无需改 CSP。
- **跨域 CSP 配置**：跨域直连或外链脚本须在 `scripts/check-csp.mjs` 的 `buildContentSecurityPolicy()` 扩展白名单。
- **禁手写 `_headers`**：严禁在 `public/_headers` 手写 CSP，否则构建报错（平台支持见[部署文档](../deploy.md)）。
- **拦截静默降级**：请求须用 `try / catch` 兜底，无有效值时不调 `setViewStatValue()`，不在控制台抛未捕获错误。
- **数据最小化**：优先上报脱敏的 `data-view-route`，不上报含查询串的 `location.href`，不构造前端持久化指纹，且排除 `/admin/*`。

## 五、代码 Agent 接入提示词

<details>
<summary>浏览统计接入提示词模板</summary>

```text
请修改 src/scripts/view-stats.ts，接入页面浏览统计（PV / UV）取数与槽位回填。

边界：仅改 src/scripts/view-stats.ts（跨域时同步更新 scripts/check-csp.mjs 的 connect-src，禁在 public/_headers 手写 CSP）；不改 ViewStats.astro、src/lib/view-stats.ts 与 view-stats.css。
接口（../lib/view-stats）：VIEW_STATS_READY_EVENT、resolveViewStats(stat?, root?)、setViewStatValue(item, value)。
要求：监听 document 的 VIEW_STATS_READY_EVENT；无槽位时直接返回；按 [data-view-stats] 的 data-view-route 请求 <填入接口地址、方法与响应字段>；仅在返回有效值时调 setViewStatValue，失败或空值静默跳过以保持 hidden。
验证：npm run check && npx vitest run tests/view-stats.test.ts
```

</details>
