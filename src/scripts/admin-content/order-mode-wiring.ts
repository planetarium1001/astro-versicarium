/**
 * 后台手工排序的事件绑定与启动 / 解绑（装配层）。
 *
 * 从 `order-mode.ts` 的巨型闭包尾部拆出：
 * - 事件注册（keydown / pointer* / click / dragstart / 退出确认 / beforeunload / blur / visibilitychange）；
 * - 启动序列（还原展开态 → 取基线 → 刷位次与控件 → 置顶布局 → 回放保存回执）；
 * - teardown（解绑全部监听、清计时器、清 ghost 与 armed/dragging/lifted/syncing 属性）。
 *
 * 指针链路统一包 `guardPointer`：任何一步抛异常都必须取消本次拖拽，避免 ghost / 占位 / 全局禁选滞留。
 * 导入只注册函数，不产生副作用。
 */

import { ORDER_ATTRS, ORDER_SELECTORS, isElement } from './order-mode-dom';
import type { createOrderModeCore } from './order-mode-core';
import type { createOrderModeDrag } from './order-mode-drag';
import type { createOrderModeEnvironment } from './order-mode-session';
import type { createOrderModeMotion } from './order-mode-motion';
import type { createOrderModePin } from './order-mode-pin';
import type { createOrderModeSave } from './order-mode-save';

type OrderModeEnv = NonNullable<ReturnType<typeof createOrderModeEnvironment>>;
type OrderModeCore = ReturnType<typeof createOrderModeCore>;
type OrderModeDrag = ReturnType<typeof createOrderModeDrag>;
type OrderModeMotion = ReturnType<typeof createOrderModeMotion>;
type OrderModePin = ReturnType<typeof createOrderModePin>;
type OrderModeSave = ReturnType<typeof createOrderModeSave>;

const {
  ORDER_ARMED_ATTR,
  ORDER_DRAGGING_ATTR,
  ORDER_LIFTED_ATTR,
  ORDER_SYNCING_ATTR,
  ORDER_UNPIN_ALL_ATTR
} = ORDER_ATTRS;

/**
 * 绑定事件并跑启动序列。
 *
 * @returns `{ teardown }`：页面重放（Astro 客户端路由）时先解绑再重新绑定。
 */
export const createOrderModeWiring = (deps: {
  env: OrderModeEnv;
  core: OrderModeCore;
  motion: OrderModeMotion;
  pin: OrderModePin;
  save: OrderModeSave;
  drag: OrderModeDrag;
}) => {
  const { env, core, motion, pin, save, drag } = deps;
  const { root, doc, win, exitLinks } = env;
  const {
    announce,
    captureBaseline,
    countDirty,
    renumberAll,
    refreshControls,
    restoreAllOrderStatus,
    setBarStatus,
    applyStoredSeriesOpenState,
    persistSeriesOpenState,
    seriesOpenTargets
  } = core;
  const { syncListPinLayout, updatePinButtons } = pin;
  const {
    saveOrder,
    resetOrder,
    savePinToggle,
    unpinAll,
    saveSeriesOrder,
    undoSeriesUnit,
    undoAllUnits,
    unitOfActions
  } = save;
  const { ghostOf } = motion;

  let exitConfirmPending = false;

  const onClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!isElement(target)) return;
    const unpinAllButton = target.closest(`[${ORDER_UNPIN_ALL_ATTR}]`);
    if (unpinAllButton instanceof HTMLElement && root.contains(unpinAllButton)) {
      void unpinAll();
      return;
    }
    const pinButton = target.closest(ORDER_SELECTORS.pin);
    if (pinButton instanceof HTMLElement && root.contains(pinButton)) {
      void savePinToggle(pinButton);
      return;
    }
    // 系列小节的控件按 unit scope 解析；吸底条按钮落空后走排序模式分支。
    const actions = target.closest<HTMLElement>(ORDER_SELECTORS.actions);
    const unit = actions && root.contains(actions) ? unitOfActions(actions) : null;
    if (unit) {
      if (target.closest(ORDER_SELECTORS.save)) {
        void saveSeriesOrder(unit);
        return;
      }
      if (target.closest(ORDER_SELECTORS.undo)) {
        undoSeriesUnit(unit);
        return;
      }
      return;
    }
    if (target.closest(ORDER_SELECTORS.save)) {
      void saveOrder();
      return;
    }
    if (target.closest(ORDER_SELECTORS.undo)) {
      undoAllUnits();
      return;
    }
    if (target.closest(ORDER_SELECTORS.reset)) {
      void resetOrder();
      return;
    }
  };

  const onExitClick = (event: MouseEvent): void => {
    const dirty = countDirty();
    if (dirty === 0 || exitConfirmPending) {
      exitConfirmPending = false;
      return;
    }
    event.preventDefault();
    exitConfirmPending = true;
    const message = `有 ${dirty} 行未保存，再点一次将丢弃这些调整并返回列表。`;
    setBarStatus(message, 'error');
    announce(message);
    win?.setTimeout?.(() => {
      exitConfirmPending = false;
    }, 5_000);
  };

  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    // 排序模式与普通列表的系列小节都可能是「拖了但没保存」：有脏行就一律拦。
    if (countDirty() === 0) return;
    event.preventDefault();
    // 兼容旧浏览器：返回值非空才会弹确认。
    event.returnValue = '';
  };

  /** 拖拽中失去焦点或切走标签页时 pointerup 可能永远不回来：兜底取消，避免 ghost 滞留。 */
  const onDragContextLost = (): void => {
    drag.cancelActiveDrag();
  };

  /**
   * 指针链路兜底：任何一步抛异常都不能把会话留在半途（否则 ghost / 占位 / 全局禁选会滞留，
   * 作者看到的正是「拖不动、页面像卡住」）。异常一律取消本次拖拽并记录到控制台，不静默吞掉。
   */
  const guardPointer = <E extends Event>(handler: (event: E) => void) => (event: Event): void => {
    try {
      handler(event as E);
    } catch (error) {
      console.error('[admin-content-order] 拖拽处理出错，已取消本次移动', error);
      try {
        drag.cancelActiveDrag();
      } catch {
        /* 取消失败时不再继续抛：保证后续交互仍可用 */
      }
      // 收尾阶段抛错时 DOM 顺序可能已经变了：把编号、位次胶囊与控件状态重新对齐一次。
      try {
        renumberAll();
        refreshControls();
      } catch {
        /* 复位也失败就到此为止，至少不要连带把页面卡住 */
      }
    }
  };

  root.addEventListener('keydown', drag.onKeyDown as EventListener);
  const pointerHandlers = {
    down: guardPointer(drag.onPointerDown) as EventListener,
    move: guardPointer(drag.onPointerMove) as EventListener,
    up: guardPointer(drag.onPointerUp) as EventListener,
    cancel: guardPointer(drag.onPointerCancel) as EventListener
  };
  root.addEventListener('pointerdown', pointerHandlers.down);
  root.addEventListener('pointerup', pointerHandlers.up);
  root.addEventListener('pointercancel', pointerHandlers.cancel);
  root.addEventListener('dragstart', drag.onDragStart as EventListener);
  root.addEventListener('click', onClick as EventListener);
  // 指针移动挂 window：不依赖 pointer capture 也能持续收到，且能把 preventDefault 生效。
  win?.addEventListener('pointermove', pointerHandlers.move, { passive: false });
  win?.addEventListener('pointerup', pointerHandlers.up);
  win?.addEventListener('pointercancel', pointerHandlers.cancel);
  exitLinks.forEach((link) => link.addEventListener('click', onExitClick as EventListener));
  win?.addEventListener('beforeunload', onBeforeUnload);
  win?.addEventListener('blur', onDragContextLost);
  doc.addEventListener('visibilitychange', onDragContextLost);

  // 重载后先还原展开态（在 captureBaseline 之前）：作者看到的第一帧就该是离开时的样子。
  applyStoredSeriesOpenState();
  for (const target of seriesOpenTargets) {
    target.details.addEventListener('toggle', persistSeriesOpenState);
  }

  captureBaseline();
  renumberAll();
  updatePinButtons();
  // 普通列表：先合并单元控件、再按 pinned 段把置顶单元移到「置顶」分区（ac-30 / 31 / 32）。
  syncListPinLayout();
  refreshControls();
  // 保存回执晚于控件状态落地：脏徽标 / 待保存计数先归零，再把「已保存」回放出来。
  restoreAllOrderStatus();

  const teardown = (): void => {
    for (const target of seriesOpenTargets) {
      target.details.removeEventListener('toggle', persistSeriesOpenState);
    }
    core.teardownCore();
    root.removeEventListener('keydown', drag.onKeyDown as EventListener);
    root.removeEventListener('pointerdown', pointerHandlers.down);
    root.removeEventListener('pointerup', pointerHandlers.up);
    root.removeEventListener('pointercancel', pointerHandlers.cancel);
    root.removeEventListener('dragstart', drag.onDragStart as EventListener);
    root.removeEventListener('click', onClick as EventListener);
    win?.removeEventListener('pointermove', pointerHandlers.move);
    win?.removeEventListener('pointerup', pointerHandlers.up);
    win?.removeEventListener('pointercancel', pointerHandlers.cancel);
    exitLinks.forEach((link) => link.removeEventListener('click', onExitClick as EventListener));
    win?.removeEventListener('beforeunload', onBeforeUnload);
    win?.removeEventListener('blur', onDragContextLost);
    doc.removeEventListener('visibilitychange', onDragContextLost);
    drag.teardownDrag();
    save.teardownSave();
    ghostOf()?.remove();
    for (const element of Array.from(
      root.querySelectorAll(
        `[${ORDER_ARMED_ATTR}], [${ORDER_DRAGGING_ATTR}], [${ORDER_LIFTED_ATTR}], [${ORDER_SYNCING_ATTR}]`
      )
    )) {
      element.removeAttribute(ORDER_ARMED_ATTR);
      element.removeAttribute(ORDER_DRAGGING_ATTR);
      element.removeAttribute(ORDER_LIFTED_ATTR);
      element.removeAttribute(ORDER_SYNCING_ATTR);
    }
    root.removeAttribute(ORDER_DRAGGING_ATTR);
    root.removeAttribute(ORDER_SYNCING_ATTR);
    doc?.documentElement.removeAttribute(ORDER_ARMED_ATTR);
    doc?.documentElement.removeAttribute(ORDER_DRAGGING_ATTR);
  };

  return { teardown };
};
