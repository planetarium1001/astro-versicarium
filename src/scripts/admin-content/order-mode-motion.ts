/**
 * 后台手工排序的动效层：ghost 浮层 / 兄弟行 FLIP / 自动滚动之外的视口保持。
 *
 * 从 `order-mode.ts` 的巨型闭包里拆出「DOM 呈现」这一层：
 * - 动效门禁（`prefers-reduced-motion` / 无 WAAPI 时同步落位）与 FLIP 位移播放；
 * - ghost 浮层的克隆净化、跟手位移与落下收拢（`translate3d` 由调用方写）；
 * - 保存后回写权威顺序时的视口 / 焦点保持。
 *
 * 所有状态（在飞动画表）都封在本模块的闭包里；导入只注册函数，不产生副作用。
 */

import { ORDER_ATTRS, ORDER_SELECTORS } from './order-mode-dom';
import {
  computeAdminContentDragGhostOffset,
  computeAdminContentFlipDeltas,
  getAdminContentOrderMotionDuration
} from './order-mode-geometry';
import type {
  AdminContentOrderMotionPhase,
  AdminContentOrderPoint
} from './order-mode-geometry';
import type { createOrderModeCore } from './order-mode-core';
import type { createOrderModeEnvironment } from './order-mode-session';

type OrderModeEnv = NonNullable<ReturnType<typeof createOrderModeEnvironment>>;
type OrderModeCore = ReturnType<typeof createOrderModeCore>;

const {
  ORDER_ARMED_ATTR,
  ORDER_DRAGGING_ATTR,
  ORDER_GHOST_ATTR,
  ORDER_GHOST_CLASS,
  ORDER_LIFTED_ATTR
} = ORDER_ATTRS;

/** ghost 需要的拖拽 session 视图：只读取指针 / 尺寸，写回 `ghost` 与 `startRect`（结构兼容拖拽模块的完整状态）。 */
type OrderModeGhostSession = {
  item: HTMLElement;
  grabPoint: AdminContentOrderPoint;
  pointer: AdminContentOrderPoint;
  startRect: { left: number; top: number; width: number; height: number };
  ghost: HTMLElement | null;
};

/**
 * 建立动效层。
 *
 * @param env 环境（根 / 文档 / 窗口）。
 * @param core 单元与行选择（FLIP 按行测量）。
 */
export const createOrderModeMotion = (env: OrderModeEnv, core: OrderModeCore) => {
  const { root, doc, win } = env;
  const { itemsOf, keyOf } = core;

  /** 行 → 在飞的 FLIP 动画：下一次测量前必须先 cancel，否则量到的是动画中途的 rect。 */
  const flipAnimations = new WeakMap<HTMLElement, Animation>();

  /* ---- 动效门禁与 FLIP（ac-29） ---- */

  /**
   * 是否要求减弱动效。判据与 `scripts/input-modality.ts` 一致，但不 import 那个模块：
   * 它在导入时就摸 `document`，而本模块会被 node 环境的单测直接 import（只取纯函数）。
   * jsdom / 旧内核没有 matchMedia 时按「不减弱」处理。
   */
  const prefersReducedMotion = (): boolean => {
    const matchMedia = win?.matchMedia?.bind(win);
    return typeof matchMedia === 'function'
      && matchMedia('(prefers-reduced-motion: reduce)').matches;
  };

  /** 动效门禁：无 WAAPI（jsdom / 旧内核）或要求减弱动效时为 false → 同步落位。 */
  const canAnimate = (element: Element | null): boolean =>
    Boolean(element && typeof element.animate === 'function' && !prefersReducedMotion());

  const motionDurationOf = (
    phase: AdminContentOrderMotionPhase,
    element: Element | null
  ): number => getAdminContentOrderMotionDuration({
    reducedMotion: !canAnimate(element),
    phase
  });

  const itemKeyOf = (item: HTMLElement, index: number): string => keyOf(item) || `index:${index}`;

  const rectTopsOf = (unit: HTMLElement, exclude: HTMLElement | null = null): Map<string, number> => {
    const tops = new Map<string, number>();
    itemsOf(unit).forEach((item, index) => {
      if (item === exclude) return;
      tops.set(itemKeyOf(item, index), item.getBoundingClientRect().top);
    });
    return tops;
  };

  const cancelFlipAnimations = (unit: HTMLElement): void => {
    for (const item of itemsOf(unit)) {
      const animation = flipAnimations.get(item);
      if (!animation) continue;
      flipAnimations.delete(item);
      try {
        animation.cancel();
      } catch {
        // 已经结束的动画 cancel 会抛；这里只需要它不再影响测量。
      }
    }
  };

  const playFlip = (
    unit: HTMLElement,
    before: Map<string, number>,
    phase: AdminContentOrderMotionPhase,
    exclude: HTMLElement | null
  ): void => {
    const after = rectTopsOf(unit, exclude);
    if (before.size === 0 || after.size === 0) return;
    const deltas = computeAdminContentFlipDeltas(
      [...before].map(([key, top]) => ({ key, top })),
      [...after].map(([key, top]) => ({ key, top }))
    );
    if (deltas.length === 0) return;
    const byKey = new Map<string, HTMLElement>();
    itemsOf(unit).forEach((item, index) => byKey.set(itemKeyOf(item, index), item));
    for (const { key, dy } of deltas) {
      const element = byKey.get(key);
      if (!element) continue;
      const duration = motionDurationOf(phase, element);
      if (duration <= 0) continue;
      const previous = flipAnimations.get(element);
      if (previous) {
        flipAnimations.delete(element);
        try {
          previous.cancel();
        } catch {
          // 同上。
        }
      }
      const animation = element.animate(
        [{ transform: `translateY(${dy}px)` }, { transform: 'none' }],
        { duration, easing: 'ease-out' }
      );
      flipAnimations.set(element, animation);
      animation.finished.then(
        () => {
          if (flipAnimations.get(element) === animation) flipAnimations.delete(element);
        },
        () => {}
      );
    }
  };

  /** 重排前后各测一次 rect：先 cancel 在飞动画 → 记录 → 改 DOM → 兄弟行 FLIP。 */
  const reorderWithFlip = (
    unit: HTMLElement,
    mutate: () => void,
    options: { phase?: AdminContentOrderMotionPhase; exclude?: HTMLElement | null } = {}
  ): void => {
    const exclude = options.exclude ?? null;
    cancelFlipAnimations(unit);
    const before = rectTopsOf(unit, exclude);
    mutate();
    playFlip(unit, before, options.phase ?? 'move', exclude);
  };

  /* ---- ghost 浮层（ac-28） ---- */

  /** 去掉克隆体里的重复 id 与全部交互钩子：ghost 不进 Tab 序列、不进无障碍树、不可点。 */
  const sanitizeGhostClone = (clone: HTMLElement): void => {
    clone.removeAttribute('id');
    clone.removeAttribute('data-admin-order-item');
    clone.removeAttribute(ORDER_ARMED_ATTR);
    clone.removeAttribute(ORDER_DRAGGING_ATTR);
    clone.removeAttribute(ORDER_LIFTED_ATTR);
    clone.setAttribute('aria-hidden', 'true');
    for (const element of Array.from(clone.querySelectorAll('[id]'))) {
      element.removeAttribute('id');
    }
    for (const element of Array.from(clone.querySelectorAll('a'))) {
      element.removeAttribute('href');
    }
    const focusables = Array.from(
      clone.querySelectorAll('[tabindex], a, button, input, select, textarea, summary')
    );
    for (const element of focusables) {
      element.setAttribute('tabindex', '-1');
      element.setAttribute('aria-hidden', 'true');
      element.setAttribute('aria-disabled', 'true');
    }
    for (const element of Array.from(clone.querySelectorAll(ORDER_SELECTORS.handle))) {
      element.removeAttribute('data-admin-order-handle');
    }
    // 浮层只保留「把手 + 日期 + 标题 + 胶囊」：行操作（编辑 / 更多）在浮层里既点不到，
    // 又会在右缘带出一列文字与隐藏面板，读起来像“菜单散落在页面上”。
    for (const element of Array.from(clone.querySelectorAll('.admin-content-item__actions'))) {
      element.remove();
    }
    // 位次号在拖动中会持续变化（列表实时重排），浮层保留旧值会与落点号自相矛盾。
    for (const element of Array.from(clone.querySelectorAll(ORDER_SELECTORS.position))) {
      element.remove();
    }
    for (const element of Array.from(
      clone.querySelectorAll('[data-admin-content-pin], [data-admin-content-membership-trigger], [data-admin-content-bulk-entry]')
    )) {
      element.removeAttribute('data-admin-content-pin');
      element.removeAttribute('data-admin-content-membership-trigger');
      element.removeAttribute('data-admin-content-bulk-entry');
    }
  };

  const ghostOf = (): HTMLElement | null => doc.querySelector<HTMLElement>(ORDER_SELECTORS.ghost);

  const createGhost = (drag: OrderModeGhostSession): HTMLElement | null => {
    // 浮层必须挂在**后台容器内部**（不是 body）：后台壳层负责字体、字号、颜色与自定义属性，
    // 挂到 body 下会继承前台站点字体，浮层里的行看起来就和列表里不一样。
    // `position: fixed` 让定位仍相对视口，滚动不影响；容器没有 transform，不会改变包含块。
    const host = root ?? doc.body;
    if (!host) return null;
    const rect = drag.item.getBoundingClientRect();
    drag.startRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    const wrapper = doc.createElement('div');
    wrapper.className = ORDER_GHOST_CLASS;
    wrapper.setAttribute(ORDER_GHOST_ATTR, '');
    wrapper.setAttribute('aria-hidden', 'true');
    wrapper.style.position = 'fixed';
    wrapper.style.left = `${Math.round(rect.left)}px`;
    wrapper.style.top = `${Math.round(rect.top)}px`;
    wrapper.style.width = `${Math.round(rect.width)}px`;
    wrapper.style.height = `${Math.round(rect.height)}px`;
    const clone = drag.item.cloneNode(true) as HTMLElement;
    sanitizeGhostClone(clone);
    wrapper.appendChild(clone);
    host.appendChild(wrapper);
    return wrapper;
  };

  /** ghost 严格跟手：位移由纯函数算，DOM 只负责落地（round 后写 translate3d）。 */
  const positionGhost = (drag: OrderModeGhostSession): void => {
    const ghost = drag.ghost;
    if (!ghost) return;
    const offset = computeAdminContentDragGhostOffset({
      origin: drag.grabPoint,
      pointer: drag.pointer,
      size: { width: drag.startRect.width, height: drag.startRect.height }
    });
    ghost.style.transform = `translate3d(${offset.x}px, ${offset.y}px, 0)`;
  };

  /**
   * 放下：ghost 用同一套 FLIP（160ms）收拢到目标 rect 再移除。
   * `finished` 与兜底定时器都指向幂等的 cleanup —— 异常路径（动画被打断 / 页面隐藏）也不会留下浮层。
   */
  const settleGhost = (drag: OrderModeGhostSession, done: () => void): void => {
    const ghost = drag.ghost;
    drag.ghost = null;
    if (!ghost) {
      done();
      return;
    }
    let settled = false;
    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      ghost.remove();
      done();
    };
    const duration = motionDurationOf('settle', ghost);
    if (duration <= 0) {
      cleanup();
      return;
    }
    const target = drag.item.getBoundingClientRect();
    const dx = Math.round(target.left - drag.startRect.left);
    const dy = Math.round(target.top - drag.startRect.top);
    const to = `translate3d(${dx}px, ${dy}px, 0)`;
    const from = ghost.style.transform || 'none';
    try {
      const animation = ghost.animate(
        [{ transform: from, opacity: '1' }, { transform: to, opacity: '0.4' }],
        { duration, easing: 'ease-out', fill: 'forwards' }
      );
      animation.finished.then(cleanup, cleanup);
      win?.setTimeout?.(cleanup, duration + 120);
    } catch {
      cleanup();
    }
  };

  /** 重排前后保持滚动位置与焦点：保存后的「抖动」有一半来自滚动锚点漂移。 */
  const preserveViewport = (scrollY: number, active: HTMLElement | null): void => {
    if (win && typeof win.scrollTo === 'function' && Math.abs(win.scrollY - scrollY) > 1) {
      try {
        win.scrollTo(0, scrollY);
      } catch {
        // jsdom 未实现滚动：忽略。
      }
    }
    if (!active || !active.isConnected) return;
    try {
      active.focus({ preventScroll: true });
    } catch {
      // 不可聚焦的元素（div 等）忽略。
    }
  };

  return {
    reorderWithFlip,
    preserveViewport,
    createGhost,
    positionGhost,
    settleGhost,
    ghostOf
  };
};
