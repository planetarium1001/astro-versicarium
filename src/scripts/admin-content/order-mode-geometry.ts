/**
 * 后台手工排序的纯几何 / 键位 / 落点计算。
 *
 * 从 `order-mode.ts` 拆出：这些函数没有任何 DOM 状态，输入输出都是值，
 * 因此既是拖拽与键盘链路的共同判据，也可以被单测直接覆盖。
 *
 * 本模块只有纯函数与常量，导入时不产生任何副作用。
 */

import { ADMIN_CONTENT_ORDER_COPY } from '../../lib/admin-console/content-copy';
import type {
  AdminContentOrderCollection,
  AdminContentOrderState
} from './order-mode-status';

/** 指针移动阈值：鼠标 6px、触摸与笔 10px（避免轻触就进入拖拽）。 */
export const getAdminContentOrderDragThreshold = (pointerType: string): number =>
  pointerType === 'mouse' ? 6 : 10;

/**
 * 落点判定：返回「插入到其余行中的第几个位置」（0..rows.length）。
 * `rows` 是排除被拖行之后的视觉顺序 rect；jsdom 没有布局时由调用方传假 rect。
 */
export const resolveAdminContentOrderDropIndex = (
  rows: readonly { top: number; height: number }[],
  clientY: number
): number => {
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    if (clientY < row.top + row.height / 2) return index;
  }
  return rows.length;
};

export type AdminContentOrderKeyAction =
  | 'lift'
  | 'drop'
  | 'cancel'
  | 'move-up'
  | 'move-down'
  | 'move-start'
  | 'move-end';

/** 键盘归约：把 keydown 变成排序模式的动作，未拾起时只有 Space/Enter/Esc 有效。 */
export const resolveAdminContentOrderKeyAction = (input: {
  key: string;
  lifted: boolean;
}): AdminContentOrderKeyAction | null => {
  const { key, lifted } = input;
  if (key === ' ' || key === 'Spacebar' || key === 'Enter') {
    return lifted ? 'drop' : 'lift';
  }
  if (key === 'Escape') return 'cancel';
  if (!lifted) return null;
  if (key === 'ArrowUp') return 'move-up';
  if (key === 'ArrowDown') return 'move-down';
  if (key === 'Home') return 'move-start';
  if (key === 'End') return 'move-end';
  return null;
};

/** 把 key 移到目标位置（其它键相对次序不变：这正是「只移动一行」的判据）。 */
export const moveAdminContentOrderKey = (
  keys: readonly string[],
  key: string,
  targetIndex: number
): string[] => {
  const from = keys.indexOf(key);
  if (from === -1) return [...keys];
  const rest = keys.filter((item) => item !== key);
  const clamped = Math.max(0, Math.min(targetIndex, rest.length));
  const next = [...rest.slice(0, clamped), key, ...rest.slice(clamped)];
  return next;
};

/** 取消置顶的落位：按日期倒序插回非置顶段（`_order.json` 语义：未列条目按日期补）。 */
export const insertAdminContentOrderKeyByDate = (input: {
  order: readonly string[];
  key: string;
  dates: Record<string, number>;
}): string[] => {
  const { order, key, dates } = input;
  const rest = order.filter((item) => item !== key);
  const keyDate = dates[key] ?? 0;
  const index = rest.findIndex((item) => (dates[item] ?? 0) < keyDate);
  const insertIndex = index === -1 ? rest.length : index;
  return [...rest.slice(0, insertIndex), key, ...rest.slice(insertIndex)];
};

export type AdminContentPinNextState = { pinned: string[]; order: string[] };

/**
 * 置顶开关的目标状态：置顶 = 追加到 pinned 段末位并从 order 段移除；
 * 取消置顶 = 从 pinned 段移除并按日期插回 order 段（不能同时出现在两段，服务端会 400）。
 */
export const computeAdminContentPinToggle = (
  state: Pick<AdminContentOrderState, 'pinned' | 'order' | 'dates'>,
  key: string
): AdminContentPinNextState | null => {
  const trimmed = key.trim();
  if (!trimmed) return null;
  const pinned = [...state.pinned];
  const order = [...state.order];

  if (pinned.includes(trimmed)) {
    return {
      pinned: pinned.filter((item) => item !== trimmed),
      order: insertAdminContentOrderKeyByDate({ order, key: trimmed, dates: state.dates })
    };
  }

  if (!order.includes(trimmed)) return null;
  return {
    pinned: [...pinned, trimmed],
    order: order.filter((item) => item !== trimmed)
  };
};

/**
 * 一键取消全部置顶（ac-34）：pinned 段逐个按日期插回 order 段，**不动手工顺序**。
 * 不用 `reset`：reset 的语义是「恢复按日期排序」，会把作者的 `order` 一起清掉（对 blog 是危险操作）。
 * 返回值与 {@link computeAdminContentPinToggle} 同形，服务端校验（互斥 + 并集齐备）天然通过。
 */
export const computeAdminContentUnpinAll = (
  state: Pick<AdminContentOrderState, 'pinned' | 'order' | 'dates'>
): AdminContentPinNextState | null => {
  const pinned = state.pinned.map((key) => key.trim()).filter(Boolean);
  if (pinned.length === 0) return null;
  let order = [...state.order];
  for (const key of pinned) {
    // 已在 order 段里的键不重复插（脏数据兜底：服务端会拒重复键）。
    order = order.includes(key)
      ? order
      : insertAdminContentOrderKeyByDate({ order, key, dates: state.dates });
  }
  return { pinned: [], order };
};

/** 位次播报：blog / 系列用「第 N 篇」，项目用 `项目次序第 i，共 n 个项目`。 */
export const getAdminContentOrderPositionAnnouncement = (input: {
  collection: AdminContentOrderCollection;
  index: number;
  total: number;
}): string =>
  input.collection === 'projects'
    ? ADMIN_CONTENT_ORDER_COPY.projectAnnounce(input.index, input.total)
    : `第 ${input.index} 篇，共 ${input.total} 篇`;

export const getAdminContentOrderGripLabel = (input: {
  title: string;
  index: number;
  total: number;
  noun?: string;
}): string => {
  const noun = input.noun ?? '篇';
  return `调整「${input.title}」的顺序，当前第 ${input.index} ${noun}，共 ${input.total} ${noun}`;
};

/* ------------------------------------------------------------------------- *
 * 拖拽浮层 / FLIP / 显式保存：可测纯函数
 * ------------------------------------------------------------------------- */

export type AdminContentOrderPoint = { x: number; y: number };
export type AdminContentOrderSize = { width: number; height: number };

/**
 * ghost 的跟手位移（写进 `transform: translate3d(x, y, 0)`）。
 *
 * ghost 的布局位置固定在源行 rect（`left / top / width / height` 全取自按下时的
 * `getBoundingClientRect()`），这里算的是叠加在其上的位移：
 * - 纵向 1:1 跟手——列表竖排，落点只由 clientY 决定，浮层必须严格贴着指针；
 * - 横向按行宽阻尼 `1 / (1 + width / 480)`：宽行几乎不横漂、窄行接近跟手，
 *   否则整行会在指针下横向甩动，看起来像脱离了列表；
 * - 非有限数（未测量 / 脏数据）归零，避免写出 `translate3d(NaNpx …)` 让 ghost 消失。
 */
export const computeAdminContentDragGhostOffset = (input: {
  /** 按下时的指针坐标。 */
  origin: AdminContentOrderPoint;
  /** 当前指针坐标。 */
  pointer: AdminContentOrderPoint;
  /** 被拖行的 rect 尺寸。 */
  size: AdminContentOrderSize;
}): AdminContentOrderPoint => {
  const dx = input.pointer.x - input.origin.x;
  const dy = input.pointer.y - input.origin.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return { x: 0, y: 0 };
  const width = Number.isFinite(input.size.width) ? Math.max(input.size.width, 0) : 0;
  const horizontalRatio = width > 0 ? 1 / (1 + width / 480) : 1;
  return { x: Math.round(dx * horizontalRatio), y: Math.round(dy) };
};

export type AdminContentFlipRect = { key: string; top: number };
export type AdminContentFlipDelta = { key: string; dy: number };

/**
 * FLIP：比较重排前后的行 top，返回需要补动画的位移。
 *
 * 亚像素（< 0.5px）与未出现在两次测量里的行都被忽略：前者会闪，后者说明行被增删。
 */
export const computeAdminContentFlipDeltas = (
  prevRects: readonly AdminContentFlipRect[],
  nextRects: readonly AdminContentFlipRect[]
): AdminContentFlipDelta[] => {
  const prevTops = new Map(prevRects.map((rect) => [rect.key, rect.top]));
  const deltas: AdminContentFlipDelta[] = [];
  for (const rect of nextRects) {
    const previous = prevTops.get(rect.key);
    if (previous === undefined) continue;
    const dy = rect.top - previous;
    if (!Number.isFinite(dy) || Math.abs(dy) < 0.5) continue;
    deltas.push({ key: rect.key, dy });
  }
  return deltas;
};

export type AdminContentOrderMotionPhase = 'move' | 'settle';

/** 动效时长（毫秒）：兄弟行 FLIP 180ms、ghost 落下收拢 160ms。 */
export const ADMIN_CONTENT_ORDER_MOTION_MS = { move: 180, settle: 160 } as const;

/**
 * 动效时长：`prefers-reduced-motion` 命中时归零（调用方据此跳过 `element.animate`，
 * 直接同步落 DOM——行为不变，只是没有过渡）。
 */
export const getAdminContentOrderMotionDuration = (input: {
  reducedMotion: boolean;
  phase: AdminContentOrderMotionPhase;
}): number => (input.reducedMotion ? 0 : ADMIN_CONTENT_ORDER_MOTION_MS[input.phase]);

/**
 * 系列小节的 actions 控件解析（**按 unit scope**）。
 *
 * R6 陷阱：`initAdminContentOrderMode` 早期版本在 root 下取 count/status/undo/save 的
 * **全局单例**，一旦普通列表里有多个系列小节，第一组的按钮会被当成全局按钮绑上监听。
 * 这里从 unit 的容器出发解析，顺序为：
 * 1. 父容器里 `data-admin-order-actions-scope` 与本单元 slug 相同的块（多系列不串）；
 * 2. 向上最多 3 层祖先里的**精确 scope**（actions 块落在 `<details>` 外层时也能命中）；
 * 3. 父容器里任意一块（`?series=` 视图 / 老标记 scope 为空时）。
 */
export const resolveAdminContentOrderActionsScope = (
  unit: Element,
  scope = ''
): HTMLElement | null => {
  const actionsIn = (container: Element, requireScope: boolean): HTMLElement | null => {
    const candidates = Array.from(
      container.querySelectorAll<HTMLElement>('[data-admin-order-actions]')
    );
    if (candidates.length === 0) return null;
    if (scope) {
      const exact = candidates.find(
        (candidate) => candidate.getAttribute('data-admin-order-actions-scope') === scope
      );
      if (exact) return exact;
    }
    return requireScope ? null : candidates[0] ?? null;
  };

  /**
   * 祖先只有在「只装得下这一个 unit」时才是本组的容器：一旦向上跨到装着多个系列的
   * 列表容器，继续找就会拿到隔壁组的 actions（正是要杜绝的串味）。
   */
  const belongsToUnit = (container: Element): boolean =>
    container.querySelectorAll('[data-admin-order-unit]').length <= 1;

  const parent = unit.parentElement;
  if (!parent) return null;
  if (scope) {
    const exactNear = actionsIn(parent, true);
    if (exactNear) return exactNear;
    let ancestor = parent.parentElement;
    for (let depth = 0; ancestor && depth < 3; depth += 1) {
      if (!belongsToUnit(ancestor)) break;
      const exact = actionsIn(ancestor, true);
      if (exact) return exact;
      ancestor = ancestor.parentElement;
    }
  }
  return actionsIn(parent, false);
};
