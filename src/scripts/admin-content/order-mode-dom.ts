/**
 * 后台手工排序的 DOM 契约常量与最小 DOM 工具。
 *
 * 组件模板（`AdminSeriesBand.astro` / `ContentRow.astro` / `AdminContentOrderBar.astro`）产出的
 * 属性名与脚本读取的常量必须逐字一致：任一方向改名都会让「展开区能拖但保存不可达」静默回归。
 * 这里集中一份单一来源；各子模块按需解构成**同名**局部常量
 * （`const { ORDER_ARMED_ATTR } = ORDER_ATTRS;`），从而与拆分前的代码逐行等价。
 *
 * 本模块只有常量与纯函数，导入时不产生任何副作用。
 */

/** 选择器：排序模式 / 系列带 / 置顶区共用的 DOM 钩子。 */
export const ORDER_SELECTORS = {
  root: '[data-admin-content-root]',
  unit: '[data-admin-order-unit]',
  item: '[data-admin-order-item]',
  handle: '[data-admin-order-handle]',
  position: '[data-admin-order-position]',
  pin: '[data-admin-content-pin]',
  pinBadge: '[data-admin-content-row-pin]',
  announcer: '[data-admin-order-announcer]',
  /** 列表行：普通列表与排序模式行都带这个属性（置顶徽标挂在行内）。 */
  row: '[data-admin-content-item]',
  bar: '[data-admin-order-bar]',
  count: '[data-admin-order-count]',
  status: '[data-admin-order-status]',
  undo: '[data-admin-order-undo]',
  save: '[data-admin-order-save]',
  reset: '[data-admin-order-reset]',
  exit: '[data-admin-order-exit]',
  actions: '[data-admin-order-actions]',
  dirty: '[data-admin-order-dirty]',
  ghost: '[data-admin-drag-ghost]'
} as const;

/**
 * 状态属性：armed / dragging / lifted / syncing 等由脚本读写的 `data-*` 名。
 * 键名保留拆分前的常量名，子模块解构后无需改调用点。
 */
export const ORDER_ATTRS = {
  ORDER_MODE_ATTR: 'data-admin-order-mode',
  ORDER_SERIES_ATTR: 'data-admin-order-series',
  /** 列表里的「内容系列」容器：每个系列一个，值是该系列 slug。 */
  ORDER_SERIES_LIST_ATTR: 'data-admin-order-series-list',
  /** 列表里的「内容系列」小节（`<li>`）：里面包着可折叠的 `<details>`。 */
  ORDER_SERIES_GROUP_ATTR: 'data-admin-content-series-group',
  ORDER_STATE_ATTR: 'data-admin-order-state',
  ORDER_BUSY_ATTR: 'data-admin-order-busy',
  ORDER_LIFTED_ATTR: 'data-admin-order-lifted',
  /** 按下即置（行 + `<html>`）：立刻禁选，不等 6px 阈值。 */
  ORDER_ARMED_ATTR: 'data-admin-order-armed',
  /** 过阈值后置（行 = 占位；`<html>` / root = 全局禁选与行操作抑制）。 */
  ORDER_DRAGGING_ATTR: 'data-admin-order-dragging',
  /** 服务端回写重排期间置：CSS 关掉行的过渡，避免「保存后抖一下」。 */
  ORDER_SYNCING_ATTR: 'data-admin-order-syncing',
  ORDER_ACTIONS_SCOPE_ATTR: 'data-admin-order-actions-scope',
  ORDER_GHOST_ATTR: 'data-admin-drag-ghost',
  ORDER_GHOST_CLASS: 'admin-content-drag-ghost',
  ORDER_ENDPOINT_ATTR: 'data-admin-order-endpoint',
  ORDER_ENTRY_ENDPOINT_ATTR: 'data-admin-entry-endpoint',
  ORDER_COLLECTION_ATTR: 'data-admin-order-collection',
  /**
   * 普通列表上的「内容系列内联展开」根标记（列表模板挂载）。
   *
   * 列表页把每个系列渲染成可展开的折叠带，每带一个 `data-admin-order-series-list` 单元——
   * 于是「页面上存在系列单元」不再等于「这是 `?series=` 单系列视图」。这个根标记把两件事分开：
   * 声明了它，页面就是普通列表（置顶区 / 全部取消置顶 / 行级置顶标记照常工作，ac-10）；
   * 没有它且根上有 `data-admin-order-series`，才是整页只排一个系列的单系列视图。
   */
  ORDER_INLINE_SERIES_ATTR: 'data-admin-content-inline-series',

  /* ---- 置顶区与展示单元控件（ac-30 / ac-31 / ac-32 / ac-34 / ac-35） ---- */
  /** 列表里普通行 / 版本组外壳 `<li>` 的父容器：`<ol class="admin-content-list">`。 */
  ORDER_LIST_SELECTOR: 'ol.admin-content-list',
  /** 版本组外壳 `<li>` 上的属性（值 = versionGroup）：单元定位的锚点。 */
  ORDER_VERSION_GROUP_ATTR: 'data-admin-content-version-group',
  /** 版本组键前缀：与 `content-order.ts` 的 `versionGroup:` 保持同一写法。 */
  ORDER_VERSION_GROUP_KEY_PREFIX: 'versionGroup:',
  /** 置顶区 subhead 自身标记（值随意，存在即可）。 */
  ORDER_PINNED_SECTION_ATTR: 'data-admin-pinned-section',
  /** 列表分区标题的属性（值 = standalone / series / version-group / project / pinned）。 */
  ORDER_SUBHEAD_ATTR: 'data-admin-content-subhead',
  /** 单元「原分区」的一次性记录（取消置顶时据此放回原分区）。 */
  ORDER_PIN_ORIGIN_ATTR: 'data-admin-pin-origin',
  /** 分区计数的 SSR 原始值（置顶单元被搬走时按它重算，避免重复累减）。 */
  ORDER_SUBHEAD_COUNT_BASE_ATTR: 'data-admin-subhead-count-base',
  /** 「置顶」分区值：与 `data-admin-content-subhead` 的现有取值（standalone/series/version-group）并列。 */
  ORDER_PINNED_SECTION_VALUE: 'pinned',
  /** 版本组的整组置顶控件行（组头 `<summary>` 之后、`</details>` 之外的兄弟节点）。 */
  ORDER_SERIES_PIN_ATTR: 'data-admin-content-series-pin',
  /** 行级置顶视觉标记：SSR 也写同一个属性，客户端只负责同步。 */
  ORDER_PINNED_ROW_ATTR: 'data-admin-content-pinned',
  /** 「全部取消置顶」按钮。 */
  ORDER_UNPIN_ALL_ATTR: 'data-admin-unpin-all',
  /** 失效置顶键提示（ac-35）。 */
  ORDER_PIN_ISSUE_ATTR: 'data-admin-order-issue',
  /** 置顶区计数。 */
  ORDER_PINNED_COUNT_ATTR: 'data-admin-pinned-count',
  /** 版本组控件行的可见文字（与 `置顶` / `取消置顶` 同一套措辞）。 */
  ORDER_PIN_LABEL_ATTR: 'data-admin-pin-label',
} as const;

/** 节点判定：所有要写 DOM 的入口都先过这一层（跨窗口 / 测试环境里 `instanceof HTMLElement` 不可靠）。 */
export const isElement = (value: unknown): value is HTMLElement =>
  typeof value === 'object'
  && value !== null
  && (value as { nodeType?: number }).nodeType === 1;

/** 文本最小写：值没变就不写，避免多余重排与 live region 抖动。 */
export const setText = (element: HTMLElement | null, text: string): void => {
  if (!element || element.textContent === text) return;
  element.textContent = text;
};
