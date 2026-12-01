/**
 * 后台手工排序的单元选择与 UI 状态机（闭包装配）。
 *
 * 从 `order-mode.ts` 的巨型闭包里拆出「与具体交互无关」的那一层：
 * - 单元 / 行 / 键的选择与基线（`units` / `itemsOf` / `captureBaseline` / 脏行数）；
 * - 位次与把手标签的刷新（`renumber`）、播报与吸底条状态（`announce` / `setBarStatus`）；
 * - 按 unit scope 的控件状态机（`refreshControls` / `refreshUnitActions`）；
 * - 跨重载 UI 状态的回执（`rememberOrderStatus` / `restoreAllOrderStatus`）与展开态集合。
 *
 * 拖拽 / 键盘、置顶区、写盘、事件绑定分别在 `order-mode-drag.ts` / `order-mode-pin.ts` /
 * `order-mode-save.ts` / `order-mode-wiring.ts`；本模块只依赖环境与纯函数模块。
 *
 * 本模块只有类型与工厂函数，导入时不产生任何副作用。
 */

import {
  ADMIN_CONTENT_ORDER_COPY,
  ADMIN_CONTENT_SERIES_ORDER_COPY
} from '../../lib/admin-console/content-copy';
import { dispatchAdminContentStatus } from '../../components/admin/editor/list-actions/content-action-status-events';
import { ORDER_ATTRS, ORDER_SELECTORS, isElement, setText } from './order-mode-dom';
import {
  getAdminContentOrderGripLabel,
  getAdminContentOrderPositionAnnouncement,
  resolveAdminContentOrderActionsScope
} from './order-mode-geometry';
import {
  ADMIN_CONTENT_ORDER_MANUAL_SCOPE,
  ADMIN_CONTENT_ORDER_STATUS_VISIBLE_MS,
  applyAdminContentSeriesOpenState,
  buildAdminContentOrderStatusStorageKey,
  clearAdminContentOrderStatusRecord,
  collectAdminContentSeriesOpenState,
  readAdminContentOrderStatusRecord,
  readAdminContentSeriesOpenState,
  writeAdminContentOrderStatusRecord,
  writeAdminContentSeriesOpenState
} from './order-mode-status';
import type {
  AdminContentOrderStatusKind,
  AdminContentSeriesOpenTarget
} from './order-mode-status';
import { computeAdminContentSeriesDirty } from './order-mode-requests';
import type { createOrderModeEnvironment } from './order-mode-session';

type OrderModeEnv = NonNullable<ReturnType<typeof createOrderModeEnvironment>>;

const {
  ORDER_ACTIONS_SCOPE_ATTR,
  ORDER_BUSY_ATTR,
  ORDER_INLINE_SERIES_ATTR,
  ORDER_SERIES_GROUP_ATTR,
  ORDER_SERIES_LIST_ATTR
} = ORDER_ATTRS;

/** 系列小节的控件块（按 unit scope 解析出来的一组节点，可能缺项）。 */
type AdminContentSeriesActions = {
  container: HTMLElement;
  status: HTMLElement | null;
  count: HTMLElement | null;
  undo: HTMLElement | null;
  save: HTMLElement | null;
};

/**
 * 建立单元选择 / UI 状态机。
 *
 * 返回的对象就是拆分前闭包里那批函数的引用集合：拖拽、置顶、写盘与事件绑定都通过它读写状态。
 */
export const createOrderModeCore = (env: OrderModeEnv) => {
  const {
    root,
    win,
    storage,
    collection,
    barControls,
    announcer,
    onAnnounce,
    isManualMode,
    rootSeriesSlug,
    flags
  } = env;

  const elementsOf = (selector: string): HTMLElement[] =>
    Array.from(root.querySelectorAll(selector)).filter(
      (element): element is HTMLElement => isElement(element)
    );

  /** 排序模式的展示单元（`?order=manual`）：整页只有一个，且不带系列容器标记。 */
  const orderUnits = (): HTMLElement[] =>
    elementsOf(ORDER_SELECTORS.unit).filter((element) => !element.hasAttribute(ORDER_SERIES_LIST_ATTR));

  /**
   * 系列容器：列表里每个「内容系列」小节各带 `data-admin-order-series-list="<slug>"`，
   * 每个容器都是一个独立 drag session（保存时只 patch 该系列成员，互不影响）。
   * 单系列视图（`?series=<slug>`）没有容器标记时回退到根上的 `data-admin-order-series`。
   */
  const seriesUnits = (): HTMLElement[] => {
    const explicit = elementsOf(`[${ORDER_SERIES_LIST_ATTR}]`);
    if (explicit.length > 0) return explicit;
    if (isManualMode || !rootSeriesSlug) return [];
    return orderUnits().slice(0, 1);
  };

  /** 当前场景的单元集合：排序模式只有 `_order.json` 单元，其余场景是各系列容器。 */
  const units = (): HTMLElement[] => (isManualMode ? orderUnits() : seriesUnits());

  /** 单元 slug：系列容器取自身属性，单系列视图回退根属性；排序模式没有系列。 */
  const seriesSlugOf = (unit: HTMLElement): string => {
    const explicit = unit.getAttribute(ORDER_SERIES_LIST_ATTR)?.trim();
    if (explicit) return explicit;
    return isManualMode ? '' : rootSeriesSlug;
  };

  /** 基线表的键：系列按 slug、排序模式按展示单元区分，避免多个系列容器互相覆盖。 */
  const unitKeyOf = (unit: HTMLElement): string => {
    const seriesSlug = unit.getAttribute(ORDER_SERIES_LIST_ATTR)?.trim();
    if (seriesSlug) return `series:${seriesSlug}`;
    const orderUnitKey = unit.getAttribute('data-order-unit')?.trim();
    if (orderUnitKey) return `unit:${orderUnitKey}`;
    return `unit:${units().indexOf(unit)}`;
  };

  const itemsOf = (unit: HTMLElement): HTMLElement[] =>
    Array.from(unit.children).filter(
      (child): child is HTMLElement => isElement(child) && child.matches(ORDER_SELECTORS.item)
    );

  const keyOf = (item: HTMLElement): string => item.getAttribute('data-order-id') ?? '';

  const isPinnedItem = (item: HTMLElement): boolean =>
    item.getAttribute('data-order-pinned') === 'true';

  const titleOf = (item: HTMLElement): string =>
    item.querySelector('[data-admin-content-row-title]')?.textContent?.trim()
    ?? item.getAttribute('data-order-title')
    ?? keyOf(item);

  /** 行 → 保存基线（成员键序）：按 unit key 分桶，系列容器之间互不覆盖。 */
  const baseline = new Map<string, string[]>();

  /** 唯一 live region：所有播报都走这里；先清空再写入，保证重复文案也会被读出。 */
  const announce = (message: string): void => {
    if (!message) return;
    if (announcer) {
      announcer.textContent = '';
      announcer.textContent = message;
    }
    onAnnounce?.(message);
  };

  /** 吸底条的状态文案（排序模式唯一）。系列小节各自用 {@link setUnitStatus}。 */
  const setBarStatus = (
    message: string,
    state: 'idle' | 'loading' | 'success' | 'error' = 'idle'
  ): void => {
    const status = barControls.status;
    if (!status) {
      if (message && state === 'error') announce(message);
      return;
    }
    setText(status, message);
    status.setAttribute('data-state', state);
    status.hidden = !message;
  };

  const clearBarStatus = (): void => setBarStatus('', 'idle');

  const positionAnnouncement = (index: number, total: number): string =>
    getAdminContentOrderPositionAnnouncement({ collection, index, total });

  const gripNoun = (): string => (collection === 'projects' ? '个' : '篇');

  /** 重算位次文本与把手 aria-label（作者只看 1..N，落库值不出现）。 */
  const renumber = (unit: HTMLElement): void => {
    const items = itemsOf(unit);
    items.forEach((item, index) => {
      const position = index + 1;
      const positionElement = item.querySelector(ORDER_SELECTORS.position);
      if (positionElement) setText(positionElement as HTMLElement, String(position));
      const grip = item.querySelector(ORDER_SELECTORS.handle);
      if (isElement(grip) && !grip.hasAttribute('data-admin-order-handle-disabled')) {
        const label = getAdminContentOrderGripLabel({
          title: titleOf(item),
          index: position,
          total: items.length,
          noun: gripNoun()
        });
        if (grip.getAttribute('aria-label') !== label) grip.setAttribute('aria-label', label);
      }
    });
  };

  const renumberAll = (): void => units().forEach((unit) => renumber(unit));

  const sequenceOf = (unit: HTMLElement): string[] => itemsOf(unit).map(keyOf);

  const captureBaseline = (targets: readonly HTMLElement[] = units()): void => {
    for (const unit of targets) baseline.set(unitKeyOf(unit), sequenceOf(unit));
  };

  /** 单个单元的脏行数（与**该单元**的基线比，不是全局）。 */
  const unitDirty = (unit: HTMLElement): number => {
    const saved = baseline.get(unitKeyOf(unit));
    if (!saved) return 0;
    return computeAdminContentSeriesDirty({ baseline: saved, current: sequenceOf(unit) });
  };

  const countDirty = (): number =>
    units().reduce((total, unit) => total + unitDirty(unit), 0);

  /**
   * 字幕级最小移动：从尾向前，只有「下一兄弟不是期望的那一行」时才 insertBefore。
   * 顺序已经正确时一次 DOM 写都不做（保存后不抖动的主闸门之一）。
   */
  const applyOrder = (unit: HTMLElement, keys: readonly string[]): void => {
    const items = itemsOf(unit);
    const byKey = new Map(items.map((item) => [keyOf(item), item]));
    const ordered: HTMLElement[] = [];
    for (const key of keys) {
      const item = byKey.get(key);
      if (item) ordered.push(item);
    }
    // 不在目标序列里的行保持末尾原次序，避免自愈时丢行。
    for (const item of items) {
      if (!ordered.includes(item)) ordered.push(item);
    }
    let anchor: HTMLElement | null = null;
    for (let index = ordered.length - 1; index >= 0; index -= 1) {
      const item = ordered[index]!;
      if (item.nextElementSibling !== anchor) unit.insertBefore(item, anchor);
      anchor = item;
    }
  };

  /* ---- 控件的按 unit 解析与状态机（R6 / ac-30） ---- */

  /**
   * 系列小节的控件按 **unit scope** 解析（每个 `[data-admin-order-series-list]` 一块），
   * 绝不复用 init 时的全局单例——否则第一组的按钮会被绑成全局吸底条按钮。
   */
  const seriesActionsOf = (unit: HTMLElement): AdminContentSeriesActions | null => {
    const container = resolveAdminContentOrderActionsScope(unit, seriesSlugOf(unit));
    if (!container) return null;
    return {
      container,
      status: container.querySelector<HTMLElement>(ORDER_SELECTORS.status),
      count: container.querySelector<HTMLElement>(ORDER_SELECTORS.count),
      undo: container.querySelector<HTMLElement>(ORDER_SELECTORS.undo),
      save: container.querySelector<HTMLElement>(ORDER_SELECTORS.save)
    };
  };

  /**
   * 组头脏徽标：与 unit 同一个组容器里的 `[data-admin-order-dirty]`。
   * 列表用 `data-admin-content-series-group`（每系列一个 `<li>`），单系列视图回落到父级 section。
   */
  const dirtyBadgeOf = (unit: HTMLElement): HTMLElement | null => {
    const group = unit.closest('[data-admin-content-series-group]');
    const inGroup = group?.querySelector<HTMLElement>(ORDER_SELECTORS.dirty);
    if (inGroup) return inGroup;
    let container: HTMLElement | null = unit.parentElement;
    for (let depth = 0; container && depth < 3; depth += 1) {
      const badge = container.querySelector<HTMLElement>(ORDER_SELECTORS.dirty);
      if (badge) return badge;
      container = container.parentElement;
    }
    return null;
  };

  const setUnitStatus = (
    unit: HTMLElement,
    message: string,
    state: 'idle' | 'loading' | 'success' | 'error' = 'idle'
  ): void => {
    const status = seriesActionsOf(unit)?.status ?? null;
    if (!status) return;
    setText(status, message);
    status.setAttribute('data-state', state);
    status.hidden = !message;
  };

  /** 该组 actions：便宜时 disabled、脏时 enabled；count 文案与组头脏徽标同一脏行数。 */
  const refreshUnitActions = (unit: HTMLElement): void => {
    const dirty = unitDirty(unit);
    const actions = seriesActionsOf(unit);
    if (actions) {
      // 列表里的系列带默认折叠；未改动时不占一行，拖脏后才把保存条放到 <details> 外，
      // 保证「折叠态也能看到并点到保存」（ac-17 的同类缺陷不再出现）。
      const showActions = dirty > 0 || !root.hasAttribute(ORDER_INLINE_SERIES_ATTR);
      if (actions.container.hidden !== !showActions) actions.container.hidden = !showActions;
      setText(
        actions.count,
        dirty > 0 ? ADMIN_CONTENT_SERIES_ORDER_COPY.dirty(dirty) : ADMIN_CONTENT_SERIES_ORDER_COPY.clean
      );
      const disabled = flags.busy || dirty === 0;
      actions.undo?.toggleAttribute('disabled', disabled);
      actions.save?.toggleAttribute('disabled', disabled);
    }
    const badge = dirtyBadgeOf(unit);
    if (!badge) return;
    const shouldShow = dirty > 0;
    if (shouldShow) setText(badge, ADMIN_CONTENT_SERIES_ORDER_COPY.unsavedBadge);
    if (badge.hidden !== !shouldShow) badge.hidden = !shouldShow;
  };

  const refreshControls = (): void => {
    if (isManualMode) {
      const dirty = countDirty();
      setText(barControls.count, ADMIN_CONTENT_ORDER_COPY.dirtyBar(dirty));
      const disabled = flags.busy || dirty === 0;
      barControls.undo?.toggleAttribute('disabled', disabled);
      barControls.save?.toggleAttribute('disabled', disabled);
      root.setAttribute(ORDER_BUSY_ATTR, flags.busy ? 'true' : 'false');
    } else {
      for (const unit of units()) refreshUnitActions(unit);
    }
    // 写盘期间把手统一 aria-disabled（忙态一致，不区分场景）。
    for (const grip of Array.from(root.querySelectorAll(ORDER_SELECTORS.handle))) {
      if (grip.hasAttribute('data-admin-order-handle-disabled')) continue;
      if (flags.busy) grip.setAttribute('aria-disabled', 'true');
      else grip.removeAttribute('aria-disabled');
    }
    // 置顶写盘期间禁用置顶控件（ac-33 的「在飞行」）：改前连点会被 `if (busy) return` 静默丢弃。
    for (const button of Array.from(root.querySelectorAll<HTMLElement>(ORDER_SELECTORS.pin))) {
      button.toggleAttribute('disabled', flags.busy);
      if (flags.busy) button.setAttribute('aria-busy', 'true');
      else button.removeAttribute('aria-busy');
    }
  };

  /* ---- 跨 dev 重载的 UI 状态（ac-31） ---- */

  /**
   * 列表里「内容系列」小节 = `<li data-admin-content-series-group="<slug>">` 里包一个
   * `<details>`。init 时量一次并记住节点：toggle 监听与 teardown 都用这一份，不重复查询。
   */
  const seriesOpenGroups = (): AdminContentSeriesOpenTarget[] => {
    const targets: AdminContentSeriesOpenTarget[] = [];
    for (const group of Array.from(root.querySelectorAll(`[${ORDER_SERIES_GROUP_ATTR}]`))) {
      const slug = group.getAttribute(ORDER_SERIES_GROUP_ATTR)?.trim() ?? '';
      const details = group.querySelector('details');
      if (!slug || !details) continue;
      targets.push({ slug, details });
    }
    return targets;
  };

  const seriesOpenTargets = seriesOpenGroups();

  /** 用户手动开合（含键盘 / 点组头）后把当前展开集合写回 sessionStorage。 */
  const persistSeriesOpenState = (): void => {
    writeAdminContentSeriesOpenState(storage, collectAdminContentSeriesOpenState(seriesOpenTargets));
  };

  /** 组头 actions 的 scope：优先用解析到的容器属性，回落 unit slug（`?series=` 视图两者一致）。 */
  const statusScopeOf = (unit: HTMLElement): string => {
    const container = resolveAdminContentOrderActionsScope(unit, seriesSlugOf(unit));
    return container?.getAttribute(ORDER_ACTIONS_SCOPE_ATTR)?.trim() || seriesSlugOf(unit);
  };

  /** 回执记进 storage：`{ scope, kind, message, at }`，同一个组覆盖上一份。 */
  const rememberOrderStatus = (
    scope: string,
    kind: AdminContentOrderStatusKind,
    message: string
  ): void => {
    if (!scope || !message) return;
    writeAdminContentOrderStatusRecord(
      storage,
      buildAdminContentOrderStatusStorageKey(collection, scope),
      { scope, kind, message, at: Date.now() }
    );
  };

  /** 回放出来的回执计时器：teardown 时全部清掉（页面重放不该留下孤儿计时器）。 */
  const restoredStatusTimers: number[] = [];

  const scheduleRestoredStatusClear = (status: HTMLElement, storageKey: string): void => {
    if (!win?.setTimeout) return;
    const timer = win.setTimeout(() => {
      if (status.isConnected) {
        setText(status, '');
        status.setAttribute('data-state', 'idle');
        status.hidden = true;
      }
      clearAdminContentOrderStatusRecord(storage, storageKey);
    }, ADMIN_CONTENT_ORDER_STATUS_VISIBLE_MS);
    restoredStatusTimers.push(timer);
  };

  /** 启动时把上一个页面留下的回执放回对应组：20 秒内有效，8 秒后自动收起并清理。 */
  const restoreOrderStatus = (scope: string, status: HTMLElement | null): void => {
    if (!scope || !status || !storage) return;
    const storageKey = buildAdminContentOrderStatusStorageKey(collection, scope);
    let raw: string | null = null;
    try {
      raw = storage.getItem(storageKey);
    } catch {
      return;
    }
    if (!raw) return;
    const record = readAdminContentOrderStatusRecord(raw);
    if (!record) {
      // 过期 / 结构不合法：顺手清掉，免得下一次刷新又撞上。
      clearAdminContentOrderStatusRecord(storage, storageKey);
      return;
    }
    setText(status, record.message);
    status.setAttribute('data-state', record.kind);
    status.hidden = false;
    scheduleRestoredStatusClear(status, storageKey);
  };

  /** 排序模式只有吸底条一份；系列视图按 unit scope 一组一份。 */
  const restoreAllOrderStatus = (): void => {
    if (isManualMode) {
      restoreOrderStatus(ADMIN_CONTENT_ORDER_MANUAL_SCOPE, barControls.status);
      return;
    }
    for (const unit of units()) {
      restoreOrderStatus(statusScopeOf(unit), seriesActionsOf(unit)?.status ?? null);
    }
  };

  /** 某单元当前的保存基线（成员键序）：没有基线时返回 undefined（保存/撤销据此判「有没有意义」）。 */
  const baselineOf = (unit: HTMLElement): readonly string[] | undefined => baseline.get(unitKeyOf(unit));

  /** 可见反馈通道：复用列表页顶部 status 横幅（归属弹窗已在用，不新建 toast 系统）。 */
  const setVisibleStatus = (state: 'ok' | 'error' | 'warn', text: string): void => {
    dispatchAdminContentStatus(state, text, { autoClear: state === 'ok' });
  };

  /** 重载后先还原展开态（在 captureBaseline 之前）：作者看到的第一帧就该是离开时的样子。 */
  const applyStoredSeriesOpenState = (): void => {
    applyAdminContentSeriesOpenState(seriesOpenTargets, readAdminContentSeriesOpenState(storage));
  };

  /** teardown：清掉回执计时器（详情见 `order-mode-wiring.ts` 的 teardown）。 */
  const teardownCore = (): void => {
    for (const timer of restoredStatusTimers) win?.clearTimeout?.(timer);
    restoredStatusTimers.length = 0;
  };

  return {
    itemsOf,
    keyOf,
    isPinnedItem,
    titleOf,
    sequenceOf,
    applyOrder,
    units,
    orderUnits,
    seriesUnits,
    seriesSlugOf,
    unitKeyOf,
    captureBaseline,
    baselineOf,
    unitDirty,
    countDirty,
    renumber,
    renumberAll,
    announce,
    positionAnnouncement,
    refreshUnitActions,
    setBarStatus,
    clearBarStatus,
    setUnitStatus,
    seriesActionsOf,
    refreshControls,
    statusScopeOf,
    rememberOrderStatus,
    restoreAllOrderStatus,
    setVisibleStatus,
    seriesOpenTargets,
    applyStoredSeriesOpenState,
    persistSeriesOpenState,
    teardownCore
  };
};
