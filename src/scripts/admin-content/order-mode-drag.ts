/**
 * 后台手工排序的指针 / 键盘拖拽链路。
 *
 * 从 `order-mode.ts` 的巨型闭包里拆出「一次拖拽 session」的全部状态与事件处理：
 * 按下把手（armed）→ 过阈值（dragging + ghost）→ 每帧跟手与落点重排 → 自动滚动 →
 * 松手落位 / 取消回快照；键盘（Space 拾起 / ↑↓ / Home / End / Space 放下 / Esc 取消）等价。
 *
 * 状态（`pointerState` / `lifted` / `autoScrollFrame`）都封在本模块闭包里；
 * 事件注册与解绑在 `order-mode-wiring.ts`。导入只注册函数，不产生副作用。
 */

import {
  ADMIN_CONTENT_SERIES_ORDER_COPY
} from '../../lib/admin-console/content-copy';
import { ORDER_ATTRS, ORDER_SELECTORS, isElement } from './order-mode-dom';
import {
  getAdminContentOrderDragThreshold,
  resolveAdminContentOrderDropIndex,
  resolveAdminContentOrderKeyAction
} from './order-mode-geometry';
import type { AdminContentOrderPoint } from './order-mode-geometry';
import type { createOrderModeCore } from './order-mode-core';
import type { createOrderModeMotion } from './order-mode-motion';
import type { createOrderModeEnvironment } from './order-mode-session';

type OrderModeEnv = NonNullable<ReturnType<typeof createOrderModeEnvironment>>;
type OrderModeCore = ReturnType<typeof createOrderModeCore>;
type OrderModeMotion = ReturnType<typeof createOrderModeMotion>;

const {
  ORDER_ARMED_ATTR,
  ORDER_DRAGGING_ATTR,
  ORDER_LIFTED_ATTR
} = ORDER_ATTRS;

type AdminContentRect = { left: number; top: number; width: number; height: number };

/** 一次指针拖拽的完整状态：按下那一刻的快照 + 当前指针 + ghost。 */
type PointerDragState = {
  grip: HTMLElement;
  item: HTMLElement;
  unit: HTMLElement;
  pointerId: number;
  pointerType: string;
  /** 按下时的指针坐标：ghost 跟手位移的基准。 */
  grabPoint: AdminContentOrderPoint;
  /** 最近一次指针坐标（ghost 跟手与自动滚动重排都用它）。 */
  pointer: AdminContentOrderPoint;
  /** 按下那一刻的行 rect：ghost 的布局位置与尺寸。 */
  startRect: AdminContentRect;
  /** 本次拖拽开始前的单元次序：`pointercancel` 回到这里（不是页面基线）。 */
  snapshot: string[];
  dragging: boolean;
  ghost: HTMLElement | null;
};

/** 键盘拾起后的状态：快照用于 Esc 取消。 */
type LiftState = {
  grip: HTMLElement;
  item: HTMLElement;
  unit: HTMLElement;
  snapshot: string[];
};

/**
 * 建立拖拽链路。
 *
 * @param env 环境（根 / 文档 / 窗口 / 场景标记 / 写盘互斥）。
 * @param core 单元与行选择、位次与播报。
 * @param motion ghost 浮层与 FLIP。
 */
export const createOrderModeDrag = (
  env: OrderModeEnv,
  core: OrderModeCore,
  motion: OrderModeMotion
) => {
  const { root, doc, win, collection, isManualMode, flags } = env;
  const {
    itemsOf,
    isPinnedItem,
    titleOf,
    sequenceOf,
    applyOrder,
    renumber,
    announce,
    refreshControls,
    positionAnnouncement
  } = core;
  const { reorderWithFlip, createGhost, positionGhost, settleGhost } = motion;

  let pointerState: PointerDragState | null = null;
  let lifted: LiftState | null = null;
  let autoScrollFrame: number | null = null;

  /* ---- 指针 session ---- */

  const stopAutoScroll = (): void => {
    if (autoScrollFrame === null) return;
    win?.cancelAnimationFrame?.(autoScrollFrame);
    autoScrollFrame = null;
  };

  const scrollViewportBy = (delta: number): void => {
    if (!win || typeof win.scrollBy !== 'function') return;
    try {
      win.scrollBy(0, delta);
    } catch {
      // jsdom 未实现滚动：忽略，测试里不依赖自动滚动。
    }
  };

  /** 排序模式的落点夹取：置顶区与普通区之间不允许跨段拖动（跨段请用置顶开关）。 */
  const clampIndex = (unit: HTMLElement, item: HTMLElement, targetIndex: number): number => {
    if (!isManualMode || collection !== 'blog') return targetIndex;
    const items = itemsOf(unit);
    const pinnedCount = items.filter(isPinnedItem).length;
    if (isPinnedItem(item)) return Math.max(0, Math.min(targetIndex, pinnedCount - 1));
    return Math.max(pinnedCount, Math.min(targetIndex, items.length - 1));
  };

  const moveItemTo = (unit: HTMLElement, item: HTMLElement, targetIndex: number): number => {
    const others = itemsOf(unit).filter((candidate) => candidate !== item);
    const clamped = clampIndex(unit, item, targetIndex);
    const reference = others[clamped] ?? null;
    unit.insertBefore(item, reference);
    return clamped;
  };

  /** 每帧最多一次：ghost 跟手 + 落点重排（目标位次没变就一个 DOM 写都不做）。 */
  const applyDragFrame = (drag: PointerDragState): void => {
    positionGhost(drag);
    const items = itemsOf(drag.unit);
    const currentIndex = items.indexOf(drag.item);
    const others = items.filter((candidate) => candidate !== drag.item);
    const rects = others.map((candidate) => {
      const rect = candidate.getBoundingClientRect();
      return { top: rect.top, height: rect.height };
    });
    const targetIndex = resolveAdminContentOrderDropIndex(rects, drag.pointer.y);
    if (clampIndex(drag.unit, drag.item, targetIndex) === currentIndex) return;
    reorderWithFlip(drag.unit, () => {
      moveItemTo(drag.unit, drag.item, targetIndex);
    }, { exclude: drag.item });
    renumber(drag.unit);
    // 拖动中途就把「待保存 N 行」/ 组头脏徽标刷新出来：作者不用松手才知道这次移动算数。
    refreshControls();
  };

  /** 边缘自动滚动：每一步都重算落点并移动行（只滚不排会让落点滞后一帧）。 */
  const updateAutoScroll = (drag: PointerDragState): void => {
    if (!win) return;
    const edge = 40;
    const viewport = typeof win.innerHeight === 'number' ? win.innerHeight : 0;
    const atTop = drag.pointer.y < edge;
    const atBottom = viewport > 0 && drag.pointer.y > viewport - edge;
    if (!atTop && !atBottom) {
      stopAutoScroll();
      return;
    }
    if (autoScrollFrame !== null) return;
    const step = (): void => {
      autoScrollFrame = null;
      if (pointerState !== drag || !drag.dragging) return;
      const stillAtTop = drag.pointer.y < edge;
      const stillAtBottom = viewport > 0 && drag.pointer.y > viewport - edge;
      if (!stillAtTop && !stillAtBottom) return;
      scrollViewportBy(stillAtTop ? -12 : 12);
      applyDragFrame(drag);
      autoScrollFrame = win.requestAnimationFrame?.(step) ?? null;
    };
    autoScrollFrame = win.requestAnimationFrame?.(step) ?? null;
  };

  const beginDrag = (drag: PointerDragState): void => {
    drag.dragging = true;
    // 占位 = 被拖行自己：保留块级高度（不新增 border，用 outline + opacity），它就是落点槽位。
    drag.item.setAttribute(ORDER_DRAGGING_ATTR, 'true');
    doc.documentElement.setAttribute(ORDER_DRAGGING_ATTR, 'true');
    root.setAttribute(ORDER_DRAGGING_ATTR, 'true');
    drag.ghost = createGhost(drag);
    positionGhost(drag);
  };

  const clearDragAttributes = (drag: PointerDragState): void => {
    drag.item.removeAttribute(ORDER_ARMED_ATTR);
    drag.item.removeAttribute(ORDER_DRAGGING_ATTR);
    doc?.documentElement.removeAttribute(ORDER_ARMED_ATTR);
    doc?.documentElement.removeAttribute(ORDER_DRAGGING_ATTR);
    root.removeAttribute(ORDER_DRAGGING_ATTR);
  };

  const endPointerDrag = (mode: 'drop' | 'cancel'): void => {
    const drag = pointerState;
    if (!drag) return;
    pointerState = null;
    stopAutoScroll();
    const wasDragging = drag.dragging;
    clearDragAttributes(drag);
    if (!wasDragging) {
      // 未过阈值 = 点了一下把手：不移动、不播报、不留 ghost。
      settleGhost(drag, () => {});
      return;
    }
    if (mode === 'cancel') {
      // 取消回到**本次拖拽开始前**的次序（不是页面基线：不能连带丢掉此前的未保存调整）。
      reorderWithFlip(drag.unit, () => applyOrder(drag.unit, drag.snapshot), { exclude: drag.item });
    }
    settleGhost(drag, () => {
      renumber(drag.unit);
      refreshControls();
      drag.grip.focus?.({ preventScroll: true });
      if (mode === 'cancel') {
        announce('已取消移动');
        return;
      }
      const index = itemsOf(drag.unit).indexOf(drag.item) + 1;
      const total = itemsOf(drag.unit).length;
      announce(dropAnnouncement(index, total));
    });
  };

  /**
   * 放下播报（每次放下恒定**一条**）：
   * 系列场景放下只改本地次序，写盘要点「保存次序」——同一条里说清，不再追加第二条。
   */
  const dropAnnouncement = (index: number, total: number): string => {
    const position = positionAnnouncement(index, total);
    if (isManualMode) return position;
    return `${position}；点「${ADMIN_CONTENT_SERIES_ORDER_COPY.save}」写入`;
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (flags.busy || pointerState || lifted) return;
    // 非主键（右键 / 中键 / 笔侧键）与多指都忽略：否则第二根手指会覆盖 session。
    if (event.button !== 0) return;
    if (event.isPrimary === false) return;
    const target = event.target;
    if (!isElement(target)) return;
    const grip = target.closest(ORDER_SELECTORS.handle);
    if (!(grip instanceof HTMLElement) || !root.contains(grip)) return;
    if (grip.hasAttribute('data-admin-order-handle-disabled')) return;
    const item = grip.closest(ORDER_SELECTORS.item);
    const unit = grip.closest(ORDER_SELECTORS.unit);
    if (!(item instanceof HTMLElement) || !(unit instanceof HTMLElement)) return;

    // 按下即禁选：不等 6px 阈值——阈值之前那段位移已经会选中文本（D1）。
    event.preventDefault();
    try {
      doc.getSelection?.()?.removeAllRanges();
    } catch {
      /* 选区 API 不可用时忽略：CSS 的 user-select:none 仍然生效 */
    }
    const rect = item.getBoundingClientRect();
    pointerState = {
      grip,
      item,
      unit,
      pointerId: event.pointerId,
      pointerType: event.pointerType || 'mouse',
      grabPoint: { x: event.clientX, y: event.clientY },
      pointer: { x: event.clientX, y: event.clientY },
      startRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      snapshot: sequenceOf(unit),
      dragging: false,
      ghost: null
    };
    // 先建 session 再写 armed 属性：反过来的话，万一中途抛错会留下「armed 有、session 无」的残窗，
    // 全页 user-select:none 与 grabbing 光标就再也回不来了。
    item.setAttribute(ORDER_ARMED_ATTR, 'true');
    doc.documentElement.setAttribute(ORDER_ARMED_ATTR, 'true');
    grip.focus({ preventScroll: true });
  };

  const onPointerMove = (event: PointerEvent): void => {
    const drag = pointerState;
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.pointerType === 'mouse' && event.buttons === 0 && drag.dragging) {
      // 窗口失焦 / OS 手势吞掉 pointerup：宁可当作取消，也不能让行粘在指针上。
      endPointerDrag('cancel');
      return;
    }
    drag.pointer = { x: event.clientX, y: event.clientY };
    if (!drag.dragging) {
      const threshold = getAdminContentOrderDragThreshold(drag.pointerType);
      const dx = Math.abs(drag.pointer.x - drag.grabPoint.x);
      const dy = Math.abs(drag.pointer.y - drag.grabPoint.y);
      if (dx < threshold && dy < threshold) return;
      beginDrag(drag);
    }
    event.preventDefault();
    applyDragFrame(drag);
    updateAutoScroll(drag);
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (!pointerState || event.pointerId !== pointerState.pointerId) return;
    endPointerDrag('drop');
  };

  const onPointerCancel = (event: PointerEvent): void => {
    if (!pointerState || event.pointerId !== pointerState.pointerId) return;
    endPointerDrag('cancel');
  };

  /** 指针 session 存在时禁止原生拖拽（行内有链接，否则会拖出一张 ghost image）。 */
  const onDragStart = (event: Event): void => {
    if (!pointerState) return;
    event.preventDefault();
  };

  /* ---- 键盘链路（ac-15 回归） ---- */

  const clearLifted = (): void => {
    if (!lifted) return;
    lifted.grip.removeAttribute(ORDER_LIFTED_ATTR);
    lifted.item.removeAttribute(ORDER_LIFTED_ATTR);
    lifted = null;
  };

  const finishMove = (unit: HTMLElement, item: HTMLElement, message?: string): void => {
    renumber(unit);
    refreshControls();
    const items = itemsOf(unit);
    const index = items.indexOf(item) + 1;
    const total = items.length;
    announce(message ?? dropAnnouncement(index, total));
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    // 指针拖拽中按 Esc 也要能取消：否则 ghost / 占位 / 全局禁选会一直挂到下一次点击。
    if (pointerState?.dragging && event.key === 'Escape') {
      event.preventDefault();
      endPointerDrag('cancel');
      return;
    }
    if (flags.busy || pointerState) return;
    const target = event.target;
    if (!isElement(target)) return;
    const grip = target.closest(ORDER_SELECTORS.handle);
    if (!(grip instanceof HTMLElement) || !root.contains(grip)) {
      // 拾起后焦点可能移走：Esc 仍然可以取消。
      if (event.key === 'Escape' && lifted) {
        const pending = lifted;
        clearLifted();
        reorderWithFlip(pending.unit, () => applyOrder(pending.unit, pending.snapshot), {
          exclude: pending.item
        });
        renumber(pending.unit);
        refreshControls();
        announce('已取消移动');
        event.preventDefault();
      }
      return;
    }
    if (grip.hasAttribute('data-admin-order-handle-disabled')) return;

    const item = grip.closest(ORDER_SELECTORS.item);
    const unit = grip.closest(ORDER_SELECTORS.unit);
    if (!(item instanceof HTMLElement) || !(unit instanceof HTMLElement)) return;

    const action = resolveAdminContentOrderKeyAction({
      key: event.key,
      lifted: lifted?.grip === grip
    });
    if (!action) return;
    event.preventDefault();

    if (action === 'lift') {
      if (lifted) return;
      lifted = { grip, item, unit, snapshot: sequenceOf(unit) };
      grip.setAttribute(ORDER_LIFTED_ATTR, 'true');
      item.setAttribute(ORDER_LIFTED_ATTR, 'true');
      const index = itemsOf(unit).indexOf(item) + 1;
      const total = itemsOf(unit).length;
      announce(
        `已拾起「${titleOf(item)}」，当前${positionAnnouncement(index, total)}。`
        + '用上下方向键移动，Home 与 End 到首尾，空格放下，Esc 取消。'
      );
      return;
    }

    if (action === 'cancel') {
      if (!lifted) return;
      const pending = lifted;
      clearLifted();
      reorderWithFlip(pending.unit, () => applyOrder(pending.unit, pending.snapshot), {
        exclude: pending.item
      });
      renumber(pending.unit);
      refreshControls();
      pending.grip.focus({ preventScroll: true });
      announce('已取消移动');
      return;
    }

    if (!lifted) return;
    const currentItems = itemsOf(unit);
    const currentIndex = currentItems.indexOf(item);
    const lastIndex = currentItems.length - 1;
    const targetIndex = action === 'move-up'
      ? currentIndex - 1
      : action === 'move-down'
        ? currentIndex + 1
        : action === 'move-start'
          ? 0
          : lastIndex;

    if (action === 'drop') {
      clearLifted();
      // 放下只改本地 DOM：系列次序由作者点「保存次序」显式提交（ac-30）。
      finishMove(unit, item);
      return;
    }

    if (targetIndex === currentIndex) {
      announce(positionAnnouncement(currentIndex + 1, currentItems.length));
      return;
    }
    // 键盘移动与指针共用同一套 FLIP，焦点留在原把手上（行换了位置，把手跟着走）。
    reorderWithFlip(unit, () => {
      moveItemTo(unit, item, targetIndex);
    }, { exclude: item });
    renumber(unit);
    refreshControls();
    grip.focus({ preventScroll: true });
    announce(positionAnnouncement(itemsOf(unit).indexOf(item) + 1, itemsOf(unit).length));
  };

  /** 拖拽中失去焦点 / 切走标签页：pointerup 可能永远不回来，兜底取消。 */
  const cancelActiveDrag = (): void => {
    if (pointerState) endPointerDrag('cancel');
  };

  /** teardown：停自动滚动、清占位属性、移除 ghost（页面重放时不留孤儿状态）。 */
  const teardownDrag = (): void => {
    stopAutoScroll();
    if (lifted) clearLifted();
    if (pointerState) {
      clearDragAttributes(pointerState);
      pointerState.ghost?.remove();
      pointerState.ghost = null;
      pointerState = null;
    }
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onDragStart,
    onKeyDown,
    cancelActiveDrag,
    teardownDrag
  };
};
