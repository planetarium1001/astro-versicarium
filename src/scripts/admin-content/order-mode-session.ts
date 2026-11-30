/**
 * 后台手工排序的装配入口：把页面上的根节点 / 注入依赖解析成一份「环境」。
 *
 * 从 `order-mode.ts` 的 `initAdminContentOrderMode` 前导段拆出：
 * - 根节点解析、集合 / 端点 / 场景标记（排序模式 / 单系列视图 / 普通列表）；
 * - 注入的 `fetchImpl` / `documentImpl` / `windowImpl` 与 sessionStorage 降级；
 * - 吸底条控件、播报 live region、退出链接等一次性查询；
 * - 跨模块共享的写盘互斥标记 `flags`。
 *
 * 没有排序根节点时返回 `null`（普通列表页不付出任何代价）。
 * 本模块只有类型与工厂函数，导入时不产生任何副作用。
 */

import { ORDER_ATTRS, ORDER_SELECTORS, isElement } from './order-mode-dom';
import type {
  AdminContentOrderCollection,
  AdminContentOrderStorage
} from './order-mode-status';

export type AdminContentOrderModeOptions = {
  root?: ParentNode;
  fetchImpl?: typeof fetch;
  documentImpl?: Document;
  windowImpl?: (Window & typeof globalThis) | null;
  /** 播报旁路：测试用来精确断言「每次移动只有一条播报」，生产不传。 */
  onAnnounce?: (message: string) => void;
};

type AdminContentBarControls = {
  count: HTMLElement | null;
  status: HTMLElement | null;
  undo: HTMLElement | null;
  save: HTMLElement | null;
  reset: HTMLElement | null;
};

/**
 * 解析排序根节点与全部一次性依赖。
 *
 * @returns 环境对象；页面没有排序根节点时返回 `null`（调用方退化成空操作）。
 */
export const createOrderModeEnvironment = (
  options: AdminContentOrderModeOptions = {}
) => {
  const {
    ORDER_COLLECTION_ATTR,
    ORDER_ENDPOINT_ATTR,
    ORDER_ENTRY_ENDPOINT_ATTR,
    ORDER_INLINE_SERIES_ATTR,
    ORDER_MODE_ATTR,
    ORDER_SERIES_ATTR,
    ORDER_SERIES_LIST_ATTR
  } = ORDER_ATTRS;

  const searchRoot = options.root ?? (typeof document === 'undefined' ? null : document);
  const doc = options.documentImpl ?? (typeof document === 'undefined' ? null : document);
  const win = options.windowImpl ?? (typeof window === 'undefined' ? null : window);
  if (!searchRoot || !doc) return null;

  const root = (searchRoot === doc
    ? doc.querySelector(ORDER_SELECTORS.root)
    : isElement(searchRoot) && searchRoot.matches(ORDER_SELECTORS.root)
      ? searchRoot
      : (searchRoot as ParentNode).querySelector?.(ORDER_SELECTORS.root) ?? null) as HTMLElement | null;
  if (!root) return null;

  const collection: AdminContentOrderCollection =
    root.getAttribute(ORDER_COLLECTION_ATTR) === 'projects' ? 'projects' : 'blog';
  const orderEndpoint = root.getAttribute(ORDER_ENDPOINT_ATTR) ?? '';
  const entryEndpoint = root.getAttribute(ORDER_ENTRY_ENDPOINT_ATTR) ?? '';
  const isManualMode = root.getAttribute(ORDER_MODE_ATTR) === 'manual';
  /** 单系列视图的根标记（`?series=<slug>`）；列表里的系列容器改由每个容器自己的属性携带。 */
  const rootSeriesSlug = root.getAttribute(ORDER_SERIES_ATTR)?.trim() ?? '';
  /** 列表页的「系列内联展开」根标记：出现即声明本页是普通列表（见 {@link ORDER_INLINE_SERIES_ATTR}）。 */
  const isInlineSeriesList = root.hasAttribute(ORDER_INLINE_SERIES_ATTR);
  const fetchImpl: typeof fetch = options.fetchImpl
    ?? (win?.fetch?.bind(win) as typeof fetch | undefined)
    ?? (globalThis.fetch as typeof fetch);
  /**
   * 跨重载状态的存储：隐私模式 / 沙箱里 `sessionStorage` 连读都可能抛，
   * 拿不到就整套降级为「不持久化」，绝不阻断排序本身。
   */
  const storage: AdminContentOrderStorage | null = (() => {
    try {
      return (win?.sessionStorage as AdminContentOrderStorage | undefined) ?? null;
    } catch {
      return null;
    }
  })();

  const query = <T extends Element>(selector: string): T | null =>
    root.querySelector<T>(selector);
  const announcer = query<HTMLElement>(ORDER_SELECTORS.announcer);
  const barElement = query<HTMLElement>(ORDER_SELECTORS.bar);
  const barScoped = <T extends Element>(selector: string): T | null =>
    (barElement ? barElement.querySelector<T>(selector) : query<T>(selector));

  /**
   * 吸底条只在排序模式存在（页面只有一个）；普通列表 / 系列视图的控件按 unit scope 解析，
   * 见 {@link seriesActionsOf}——两者绝不共用选择器（R6）。
   */
  const barControls: AdminContentBarControls = isManualMode
    ? {
      count: barScoped<HTMLElement>(ORDER_SELECTORS.count),
      status: barScoped<HTMLElement>(ORDER_SELECTORS.status),
      undo: barScoped<HTMLElement>(ORDER_SELECTORS.undo),
      save: barScoped<HTMLElement>(ORDER_SELECTORS.save),
      reset: barScoped<HTMLElement>(ORDER_SELECTORS.reset)
    }
    : { count: null, status: null, undo: null, save: null, reset: null };
  const exitLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>(ORDER_SELECTORS.exit));

  /**
   * 单元集合：排序模式只有 `_order.json` 单元，系列场景是各系列容器。
   * 这里的三个 helper 与 core 里的同名函数判据一致，只用于在装配阶段判定场景。
   */
  const elementsOf = (selector: string): HTMLElement[] =>
    Array.from(root.querySelectorAll(selector)).filter(
      (element): element is HTMLElement => isElement(element)
    );
  const orderUnits = (): HTMLElement[] =>
    elementsOf(ORDER_SELECTORS.unit).filter(
      (element) => !element.hasAttribute(ORDER_SERIES_LIST_ATTR)
    );
  const seriesUnits = (): HTMLElement[] => {
    const explicit = elementsOf(`[${ORDER_SERIES_LIST_ATTR}]`);
    if (explicit.length > 0) return explicit;
    if (isManualMode || !rootSeriesSlug) return [];
    return orderUnits().slice(0, 1);
  };

  /**
   * 单系列视图（`?collection=blog&series=<slug>`）：整页只有一个系列，没有置顶区。
   *
   * 判据是**根标记**而不是「页面上有几个系列单元」：列表页把每个系列渲染成可展开的折叠带，
   * 每带一个 `[data-admin-order-series-list]` 单元——列表页还会带内联根标记
   * （{@link ORDER_INLINE_SERIES_ATTR}），于是「列表 + N 个系列单元」不再被误判成系列视图
   * （这正是 ac-10 之前置顶区被关掉的根因）。
   */
  const isSeriesViewMode = !isManualMode && !isInlineSeriesList && Boolean(rootSeriesSlug);

  /** 「系列排序场景」：只有单系列视图会把整页交给系列排序。 */
  const isSeriesMode = isSeriesViewMode && seriesUnits().length > 0;

  /**
   * 普通列表（非排序模式、非单系列视图）：行内置顶开关与置顶区只在这里存在。
   *
   * ac-10：判据**不能**是「页面上有没有系列 unit」——列表里的每个系列折叠带都是系列 unit，
   * 用它当门会让「列表里出现系列」直接关掉整套置顶。
   */
  const isListPinMode = !isManualMode && !isSeriesMode;

  /**
   * 写盘互斥：所有「在飞行」分支（保存 / 恢复 / 置顶 / 系列保存 / 拖拽）读同一个布尔。
   * 拆模块后仍只有一份，保证「一次只写一件事」的不变量。
   */
  const flags = { busy: false };

  return {
    root,
    doc,
    win,
    collection,
    orderEndpoint,
    entryEndpoint,
    isManualMode,
    rootSeriesSlug,
    isInlineSeriesList,
    isSeriesViewMode,
    isSeriesMode,
    isListPinMode,
    fetchImpl,
    storage,
    announcer,
    barControls,
    exitLinks,
    flags,
    onAnnounce: options.onAnnounce
  };
};
