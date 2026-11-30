/**
 * /admin/content/ 的手工排序客户端。
 *
 * 三种使用场景共用这一份实现：
 * - `?collection=blog|projects&order=manual`：`_order.json` 排序模式（吸底条 + 保存 / 撤销 / 恢复按日期）；
 * - `?collection=blog&series=<slug>`：系列筛选视图，常驻把手，拖完点「保存次序」才写 `seriesOrder`；
 * - 普通列表里的每个「内容系列」小节：容器带 `data-admin-order-series-list="<slug>"`，
 *   一个容器一个独立 drag session，保存时只 patch 该系列的成员；
 * - 普通列表：行内「置顶 / 取消置顶」开关，写 `_order.json.pinned`。
 *
 * 约束（ac-28 ~ ac-31）：
 * - 按下把手立刻禁选并进入 armed 态（不等 6px 阈值），拖动时用 body 上的 ghost 跟手、原行变占位；
 * - 兄弟行 FLIP（180ms）、ghost 落下收拢（160ms）；`prefers-reduced-motion` 或没有 WAAPI 时全部同步落位；
 * - 拖拽只改内存 DOM，**不写盘**：系列次序由作者点「保存次序」显式提交，失败整组回到保存前快照；
 * - 键盘（Space 拾起 / ↑↓ / Home / End / Space 放下 / Esc 取消）与指针等价；
 * - 所有播报只走页面里**唯一**的 `[data-admin-order-announcer]` live region，每次移动只播一条。
 */

import {
  ADMIN_CONTENT_ORDER_COPY,
  ADMIN_CONTENT_SERIES_ORDER_COPY
} from '../../lib/admin-console/content-copy';
import { dispatchAdminContentStatus } from '../../components/admin/editor/list-actions/content-action-status-events';

export type AdminContentOrderCollection = 'blog' | 'projects';

/** SSR 写进 `data-admin-order-state` 的 `_order.json` 快照。 */
export type AdminContentOrderState = {
  revision: string;
  pinned: string[];
  order: string[];
  /** 展示单元键 → 排序时间戳（毫秒）：取消置顶时按日期补位。 */
  dates: Record<string, number>;
  /**
   * 服务端自愈信息里「引用了已删除条目」的失效键（ac-35）。
   * `pinned` 经过 `applyContentOrder` 会被过滤成只剩现存键，所以失效键只能由服务端带出来；
   * 旧快照没有该字段时按「客户端自己比对 DOM」兜底。
   */
  issues?: string[];
};

export type AdminContentOrderApplyRequest = {
  collection: AdminContentOrderCollection;
  operation: 'apply';
  revision: string;
  /** projects 不支持置顶：请求体不带 pinned，避免服务端 400。 */
  pinned?: string[];
  order: string[];
};

export type AdminContentOrderResetRequest = {
  collection: AdminContentOrderCollection;
  operation: 'reset';
  revision: string;
};

export type AdminContentOrderSaveResult =
  | { kind: 'saved'; revision: string; pinned: string[]; order: string[]; issues?: string[] }
  | { kind: 'conflict'; revision: string; pinned: string[]; order: string[]; message: string }
  | { kind: 'error'; message: string };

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

export const buildAdminContentOrderApplyRequest = (input: {
  collection: AdminContentOrderCollection;
  state: Pick<AdminContentOrderState, 'revision'>;
  pinned: readonly string[];
  order: readonly string[];
}): AdminContentOrderApplyRequest => ({
  collection: input.collection,
  operation: 'apply',
  revision: input.state.revision,
  // blog 才有 pinned；projects 的置顶段恒为空，请求体不带该字段。
  ...(input.collection === 'blog' ? { pinned: [...input.pinned] } : {}),
  order: [...input.order]
});

export const buildAdminContentPinRequest = (input: {
  collection: AdminContentOrderCollection;
  state: AdminContentOrderState;
  key: string;
}): AdminContentOrderApplyRequest | null => {
  if (input.collection !== 'blog') return null;
  const next = computeAdminContentPinToggle(input.state, input.key);
  if (!next) return null;
  return buildAdminContentOrderApplyRequest({
    collection: input.collection,
    state: input.state,
    pinned: next.pinned,
    order: next.order
  });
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

export const buildAdminContentUnpinAllRequest = (input: {
  collection: AdminContentOrderCollection;
  state: AdminContentOrderState;
}): AdminContentOrderApplyRequest | null => {
  if (input.collection !== 'blog') return null;
  const next = computeAdminContentUnpinAll(input.state);
  if (!next) return null;
  return buildAdminContentOrderApplyRequest({
    collection: input.collection,
    state: input.state,
    pinned: next.pinned,
    order: next.order
  });
};

export const buildAdminContentOrderResetRequest = (input: {
  collection: AdminContentOrderCollection;
  state: Pick<AdminContentOrderState, 'revision'>;
}): AdminContentOrderResetRequest => ({
  collection: input.collection,
  operation: 'reset',
  revision: input.state.revision
});

/** 服务端响应 → 统一的保存结果；错误文案优先用 `errors[]`（服务端已给中文可判读文案）。 */
export const readAdminContentOrderResponse = async (response: {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}): Promise<AdminContentOrderSaveResult> => {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const record = (body ?? {}) as Record<string, unknown>;
  const errors = Array.isArray(record.errors)
    ? record.errors.filter((item): item is string => typeof item === 'string')
    : [];
  const message = errors.join('；');

  if (response.ok && record.ok === true) {
    const result = (record.result ?? {}) as Record<string, unknown>;
    const pinned = Array.isArray(result.pinned)
      ? result.pinned.filter((item): item is string => typeof item === 'string')
      : [];
    const order = Array.isArray(result.order)
      ? result.order.filter((item): item is string => typeof item === 'string')
      : [];
    return {
      kind: 'saved',
      revision: typeof result.revision === 'string' ? result.revision : '',
      pinned,
      order,
      // ac-35：写盘后仍然引用已删条目的键（服务端自愈信息，客户端只透传）。
      ...(Array.isArray(result.issues)
        ? { issues: result.issues.filter((item): item is string => typeof item === 'string') }
        : {})
    };
  }

  if (response.status === 409) {
    const conflict = (record.conflict ?? {}) as Record<string, unknown>;
    return {
      kind: 'conflict',
      revision: typeof conflict.revision === 'string' ? conflict.revision : '',
      pinned: Array.isArray(conflict.pinned)
        ? conflict.pinned.filter((item): item is string => typeof item === 'string')
        : [],
      order: Array.isArray(conflict.order)
        ? conflict.order.filter((item): item is string => typeof item === 'string')
        : [],
      message: message || '顺序已在其他窗口或文件中改动，已载入最新顺序，请重新调整'
    };
  }

  return {
    kind: 'error',
    message: message || '保存失败：服务端未返回原因，请检查本地文件权限或日志'
  };
};

export type AdminContentSeriesOrderMember = {
  entryId: string;
  seriesOrder: number | null;
};

/**
 * 系列内重编号：整组按位次 ×10（1-based：10/20/30…）。
 * 返回 `values`（全组目标值）与 `changed`（与当前值不同的成员，只 PATCH 这些条目）。
 */
export const computeAdminContentSeriesOrderAssignments = (
  members: readonly AdminContentSeriesOrderMember[]
): {
  values: Array<{ entryId: string; seriesOrder: number }>;
  changed: Array<{ entryId: string; seriesOrder: number }>;
} => {
  const values = members.map((member, index) => ({
    entryId: member.entryId,
    seriesOrder: (index + 1) * 10
  }));
  const currentByEntryId = new Map(members.map((member) => [member.entryId, member.seriesOrder]));
  return {
    values,
    changed: values.filter((item) => currentByEntryId.get(item.entryId) !== item.seriesOrder)
  };
};

/**
 * entry 端点（frontmatter-only patch）的请求 frontmatter：只改 `seriesOrder`，
 * 其余字段原样带回，写盘计划据此只 patch 一个字段。
 */
export const buildAdminContentSeriesOrderFrontmatter = (
  values: Readonly<Record<string, unknown>>,
  seriesOrder: number
): Record<string, unknown> => ({ ...values, seriesOrder: String(seriesOrder) });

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

/**
 * 成员键序的脏行数：逐位比较，「第 i 位不是同一个成员」即算脏；
 * 长度差也计入（成员增删后必须重算，不能只看交集）。
 */
export const computeAdminContentSeriesDirty = (input: {
  baseline: readonly string[];
  current: readonly string[];
}): number => {
  const { baseline, current } = input;
  const shared = Math.min(baseline.length, current.length);
  let dirty = 0;
  for (let index = 0; index < shared; index += 1) {
    if (baseline[index] !== current[index]) dirty += 1;
  }
  return dirty + Math.abs(baseline.length - current.length);
};

export type AdminContentSeriesSavePlan = {
  /** 全组目标值（位次 ×10，1-based）。 */
  values: Array<{ entryId: string; seriesOrder: number }>;
  /** 只含与当前 `data-order-series-order` 不同的成员：只有这些需要 PATCH。 */
  changed: Array<{ entryId: string; seriesOrder: number }>;
  total: number;
  changedCount: number;
  /** 与保存基线相比位置变化的行数；没有键序基线时退化为 `changedCount`。 */
  dirty: number;
};

/**
 * 系列保存计划：一次算清「目标值 / 只 patch 谁 / 有没有改动」。
 * 取舍：整组 ×10 重编号是既有语义（ac-12），所以 `changed` 仍按「当前值和目标值不同」判定；
 * `dirty` 只看键序，用来判定「点保存到底有没有意义」（次序没变就别发请求）。
 */
export const buildAdminContentSeriesSavePlan = (input: {
  members: readonly AdminContentSeriesOrderMember[];
  /** 当前 DOM 的成员键序（`data-order-id`），与 `baseline` 比脏行数。 */
  keys?: readonly string[] | undefined;
  /** 该组的保存基线（成员键序）。 */
  baseline?: readonly string[] | undefined;
}): AdminContentSeriesSavePlan => {
  const assignments = computeAdminContentSeriesOrderAssignments(input.members);
  const { keys, baseline } = input;
  return {
    values: assignments.values,
    changed: assignments.changed,
    total: input.members.length,
    changedCount: assignments.changed.length,
    dirty: keys && baseline
      ? computeAdminContentSeriesDirty({ baseline, current: keys })
      : assignments.changed.length
  };
};

/* ---- 跨 dev 重载的 UI 状态（ac-31） ---- */

/**
 * `sessionStorage` 的最小接口：测试注入内存实现，生产传 `window.sessionStorage`。
 *
 * Astro dev server 一检测到磁盘上的内容文件变化就整页重载，页面内存里的展开态与
 * 保存回执全部丢失。这两样都只属于「同一个标签页的连续操作」，所以落在 sessionStorage。
 * 隐私模式 / 配额异常时连属性访问都会抛，所有调用点都包 try/catch 静默降级。
 */
export type AdminContentOrderStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

/** 展开的系列 slug 列表（`string[]`）：重载后作者不该再把同一批系列点开一遍。 */
export const ADMIN_CONTENT_SERIES_OPEN_STORAGE_KEY = 'admin-content-series-open';
/** 保存回执：键里带 collection 与 scope，一个组一份，互不覆盖。 */
export const ADMIN_CONTENT_ORDER_STATUS_STORAGE_PREFIX = 'admin-order-status:';
/** 回执有效期：磁盘改动通常 1–2 秒后重载，20 秒后一律按过期丢掉。 */
export const ADMIN_CONTENT_ORDER_STATUS_TTL_MS = 20_000;
/** 回放出来的回执停留 8 秒：够作者看见，又不会一直占着位置。 */
export const ADMIN_CONTENT_ORDER_STATUS_VISIBLE_MS = 8_000;
/** 排序模式（吸底条）没有系列 slug：回执统一记在 `manual` 这个 scope 下。 */
export const ADMIN_CONTENT_ORDER_MANUAL_SCOPE = 'manual';

export type AdminContentOrderStatusKind = 'success' | 'error';

/** 写进 sessionStorage 的回执：`kind` 直接当 `data-state` 用，`at` 用于判过期。 */
export type AdminContentOrderStatusRecord = {
  scope: string;
  kind: AdminContentOrderStatusKind;
  message: string;
  at: number;
};

/** 一个「内容系列」小节的可折叠外壳：slug 与它里面的 `<details>` 一一对应。 */
export type AdminContentSeriesOpenGroup = {
  slug: string;
  details: { open: boolean } | null;
};

/** init 里真正挂 `toggle` 监听的绑定点：details 一定是元素，不是可空的最小形状。 */
export type AdminContentSeriesOpenTarget = {
  slug: string;
  details: HTMLDetailsElement;
};

/** 读展开态：缺键 / 坏 JSON / 非数组 / 混入非字符串项一律降级为空列表，不抛。 */
export const readAdminContentSeriesOpenState = (
  storage: AdminContentOrderStorage | null
): string[] => {
  if (!storage) return [];
  let raw: string | null = null;
  try {
    raw = storage.getItem(ADMIN_CONTENT_SERIES_OPEN_STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
};

/** 写展开态：隐私模式 / 配额满时静默放弃（作者只是丢了展开态，功能不受影响）。 */
export const writeAdminContentSeriesOpenState = (
  storage: AdminContentOrderStorage | null,
  openSlugs: readonly string[]
): void => {
  if (!storage) return;
  try {
    storage.setItem(ADMIN_CONTENT_SERIES_OPEN_STORAGE_KEY, JSON.stringify([...openSlugs]));
  } catch {
    // 见函数说明：存储不可写不是错误路径。
  }
};

/** 按 slug 列表落 `open`：只在真的不同时写，避免多余的 toggle 事件。 */
export const applyAdminContentSeriesOpenState = (
  groups: Iterable<AdminContentSeriesOpenGroup>,
  openSlugs: readonly string[]
): void => {
  const open = new Set(openSlugs);
  for (const group of groups) {
    const details = group.details;
    if (!details) continue;
    const shouldOpen = open.has(group.slug);
    if (details.open !== shouldOpen) details.open = shouldOpen;
  }
};

/** 当前展开集合（按 DOM 顺序）：`toggle` 之后写回 storage 的就是它。 */
export const collectAdminContentSeriesOpenState = (
  groups: Iterable<AdminContentSeriesOpenGroup>
): string[] => {
  const openSlugs: string[] = [];
  for (const group of groups) {
    if (!group.details?.open) continue;
    if (!openSlugs.includes(group.slug)) openSlugs.push(group.slug);
  }
  return openSlugs;
};

export const buildAdminContentOrderStatusStorageKey = (
  collection: AdminContentOrderCollection,
  scope: string
): string => `${ADMIN_CONTENT_ORDER_STATUS_STORAGE_PREFIX}${collection}:${scope}`;

/**
 * 读回执：`at` 超过有效期、`kind` 不是 success/error、message 为空、结构不合法一律返回 null
 * （调用方据此顺手清掉存储，不让过期回执在刷新后再冒出来）。
 */
export const readAdminContentOrderStatusRecord = (
  raw: string | null,
  now: number = Date.now()
): AdminContentOrderStatusRecord | null => {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Partial<Record<keyof AdminContentOrderStatusRecord, unknown>>;
  const kind = record.kind;
  if (kind !== 'success' && kind !== 'error') return null;
  const message = typeof record.message === 'string' ? record.message.trim() : '';
  if (!message) return null;
  const at = typeof record.at === 'number' && Number.isFinite(record.at) ? record.at : null;
  if (at === null) return null;
  if (now - at >= ADMIN_CONTENT_ORDER_STATUS_TTL_MS) return null;
  return {
    scope: typeof record.scope === 'string' ? record.scope : '',
    kind,
    message,
    at
  };
};

/** 写回执：同一个 scope 覆盖上一份，避免刷出多条过期回执。 */
export const writeAdminContentOrderStatusRecord = (
  storage: AdminContentOrderStorage | null,
  storageKey: string,
  record: AdminContentOrderStatusRecord
): void => {
  if (!storage || !storageKey) return;
  try {
    storage.setItem(storageKey, JSON.stringify(record));
  } catch {
    // 同 writeAdminContentSeriesOpenState。
  }
};

/** 清回执：过期 / 结构不合法 / 展示结束时调用。 */
export const clearAdminContentOrderStatusRecord = (
  storage: AdminContentOrderStorage | null,
  storageKey: string
): void => {
  if (!storage || !storageKey) return;
  try {
    storage.removeItem(storageKey);
  } catch {
    // 同 writeAdminContentSeriesOpenState。
  }
};

export type AdminContentOrderModeOptions = {
  root?: ParentNode;
  fetchImpl?: typeof fetch;
  documentImpl?: Document;
  windowImpl?: (Window & typeof globalThis) | null;
  /** 播报旁路：测试用来精确断言「每次移动只有一条播报」，生产不传。 */
  onAnnounce?: (message: string) => void;
};

type AdminContentRect = { left: number; top: number; width: number; height: number };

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

type LiftState = {
  grip: HTMLElement;
  item: HTMLElement;
  unit: HTMLElement;
  snapshot: string[];
};

type AdminContentSeriesActions = {
  container: HTMLElement;
  status: HTMLElement | null;
  count: HTMLElement | null;
  undo: HTMLElement | null;
  save: HTMLElement | null;
};

type AdminContentBarControls = {
  count: HTMLElement | null;
  status: HTMLElement | null;
  undo: HTMLElement | null;
  save: HTMLElement | null;
  reset: HTMLElement | null;
};

const SELECTORS = {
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

const ORDER_MODE_ATTR = 'data-admin-order-mode';
const ORDER_SERIES_ATTR = 'data-admin-order-series';
/** 列表里的「内容系列」容器：每个系列一个，值是该系列 slug。 */
const ORDER_SERIES_LIST_ATTR = 'data-admin-order-series-list';
/** 列表里的「内容系列」小节（`<li>`）：里面包着可折叠的 `<details>`。 */
const ORDER_SERIES_GROUP_ATTR = 'data-admin-content-series-group';
const ORDER_STATE_ATTR = 'data-admin-order-state';
const ORDER_BUSY_ATTR = 'data-admin-order-busy';
const ORDER_LIFTED_ATTR = 'data-admin-order-lifted';
/** 按下即置（行 + `<html>`）：立刻禁选，不等 6px 阈值。 */
const ORDER_ARMED_ATTR = 'data-admin-order-armed';
/** 过阈值后置（行 = 占位；`<html>` / root = 全局禁选与行操作抑制）。 */
const ORDER_DRAGGING_ATTR = 'data-admin-order-dragging';
/** 服务端回写重排期间置：CSS 关掉行的过渡，避免「保存后抖一下」。 */
const ORDER_SYNCING_ATTR = 'data-admin-order-syncing';
const ORDER_ACTIONS_SCOPE_ATTR = 'data-admin-order-actions-scope';
const ORDER_GHOST_ATTR = 'data-admin-drag-ghost';
const ORDER_GHOST_CLASS = 'admin-content-drag-ghost';
const ORDER_ENDPOINT_ATTR = 'data-admin-order-endpoint';
const ORDER_ENTRY_ENDPOINT_ATTR = 'data-admin-entry-endpoint';
const ORDER_COLLECTION_ATTR = 'data-admin-order-collection';
/**
 * 普通列表上的「内容系列内联展开」根标记（列表模板挂载）。
 *
 * 列表页把每个系列渲染成可展开的折叠带，每带一个 `data-admin-order-series-list` 单元——
 * 于是「页面上存在系列单元」不再等于「这是 `?series=` 单系列视图」。这个根标记把两件事分开：
 * 声明了它，页面就是普通列表（置顶区 / 全部取消置顶 / 行级置顶标记照常工作，ac-10）；
 * 没有它且根上有 `data-admin-order-series`，才是整页只排一个系列的单系列视图。
 */
const ORDER_INLINE_SERIES_ATTR = 'data-admin-content-inline-series';

/* ---- 置顶区与展示单元控件（ac-30 / ac-31 / ac-32 / ac-34 / ac-35） ---- */
/** 列表里普通行 / 版本组外壳 `<li>` 的父容器：`<ol class="admin-content-list">`。 */
const ORDER_LIST_SELECTOR = 'ol.admin-content-list';
/** 版本组外壳 `<li>` 上的属性（值 = versionGroup）：单元定位的锚点。 */
const ORDER_VERSION_GROUP_ATTR = 'data-admin-content-version-group';
/** 版本组键前缀：与 `content-order.ts` 的 `versionGroup:` 保持同一写法。 */
const ORDER_VERSION_GROUP_KEY_PREFIX = 'versionGroup:';
/** 置顶区 subhead 自身标记（值随意，存在即可）。 */
const ORDER_PINNED_SECTION_ATTR = 'data-admin-pinned-section';
/** 列表分区标题的属性（值 = standalone / series / version-group / project / pinned）。 */
const ORDER_SUBHEAD_ATTR = 'data-admin-content-subhead';
/** 单元「原分区」的一次性记录（取消置顶时据此放回原分区）。 */
const ORDER_PIN_ORIGIN_ATTR = 'data-admin-pin-origin';
/** 分区计数的 SSR 原始值（置顶单元被搬走时按它重算，避免重复累减）。 */
const ORDER_SUBHEAD_COUNT_BASE_ATTR = 'data-admin-subhead-count-base';
/** 「置顶」分区值：与 `data-admin-content-subhead` 的现有取值（standalone/series/version-group）并列。 */
const ORDER_PINNED_SECTION_VALUE = 'pinned';
/** 版本组的整组置顶控件行（组头 `<summary>` 之后、`</details>` 之外的兄弟节点）。 */
const ORDER_SERIES_PIN_ATTR = 'data-admin-content-series-pin';
/** 行级置顶视觉标记：SSR 也写同一个属性，客户端只负责同步。 */
const ORDER_PINNED_ROW_ATTR = 'data-admin-content-pinned';
/** 「全部取消置顶」按钮。 */
const ORDER_UNPIN_ALL_ATTR = 'data-admin-unpin-all';
/** 失效置顶键提示（ac-35）。 */
const ORDER_PIN_ISSUE_ATTR = 'data-admin-order-issue';
/** 置顶区计数。 */
const ORDER_PINNED_COUNT_ATTR = 'data-admin-pinned-count';
/** 版本组控件行的可见文字（与 `置顶` / `取消置顶` 同一套措辞）。 */
const ORDER_PIN_LABEL_ATTR = 'data-admin-pin-label';

const isElement = (value: unknown): value is HTMLElement =>
  typeof value === 'object'
  && value !== null
  && (value as { nodeType?: number }).nodeType === 1;

const readJsonState = (root: HTMLElement | null): AdminContentOrderState | null => {
  const raw = root?.getAttribute(ORDER_STATE_ATTR);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AdminContentOrderState>;
    if (typeof parsed.revision !== 'string') return null;
    const readList = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    const dates: Record<string, number> = {};
    if (parsed.dates && typeof parsed.dates === 'object') {
      for (const [key, value] of Object.entries(parsed.dates)) {
        if (typeof value === 'number' && Number.isFinite(value)) dates[key] = value;
      }
    }
    return {
      revision: parsed.revision,
      pinned: readList(parsed.pinned),
      order: readList(parsed.order),
      dates,
      ...(Array.isArray(parsed.issues) ? { issues: readList(parsed.issues) } : {})
    };
  } catch {
    return null;
  }
};

const writeJsonState = (root: HTMLElement, state: AdminContentOrderState): void => {
  root.setAttribute(ORDER_STATE_ATTR, JSON.stringify(state));
};

const setText = (element: HTMLElement | null, text: string): void => {
  if (!element || element.textContent === text) return;
  element.textContent = text;
};

/**
 * 绑定排序 / 置顶 / 系列拖拽。返回 teardown 函数（Astro 页面重放时先解绑）。
 * 没有排序根节点时是空操作，普通列表页不付出任何代价。
 */
export const initAdminContentOrderMode = (
  options: AdminContentOrderModeOptions = {}
): (() => void) => {
  const searchRoot = options.root ?? (typeof document === 'undefined' ? null : document);
  const doc = options.documentImpl ?? (typeof document === 'undefined' ? null : document);
  const win = options.windowImpl ?? (typeof window === 'undefined' ? null : window);
  if (!searchRoot || !doc) return () => {};

  const root = (searchRoot === doc
    ? doc.querySelector(SELECTORS.root)
    : isElement(searchRoot) && searchRoot.matches(SELECTORS.root)
      ? searchRoot
      : (searchRoot as ParentNode).querySelector?.(SELECTORS.root) ?? null) as HTMLElement | null;
  if (!root) return () => {};

  const collection = root.getAttribute(ORDER_COLLECTION_ATTR) === 'projects' ? 'projects' : 'blog';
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
  const announcer = query<HTMLElement>(SELECTORS.announcer);
  const barElement = query<HTMLElement>(SELECTORS.bar);
  const barScoped = <T extends Element>(selector: string): T | null =>
    (barElement ? barElement.querySelector<T>(selector) : query<T>(selector));

  /**
   * 吸底条只在排序模式存在（页面只有一个）；普通列表 / 系列视图的控件按 unit scope 解析，
   * 见 {@link seriesActionsOf}——两者绝不共用选择器（R6）。
   */
  const barControls: AdminContentBarControls = isManualMode
    ? {
      count: barScoped<HTMLElement>(SELECTORS.count),
      status: barScoped<HTMLElement>(SELECTORS.status),
      undo: barScoped<HTMLElement>(SELECTORS.undo),
      save: barScoped<HTMLElement>(SELECTORS.save),
      reset: barScoped<HTMLElement>(SELECTORS.reset)
    }
    : { count: null, status: null, undo: null, save: null, reset: null };
  const exitLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>(SELECTORS.exit));

  let busy = false;
  let pointerState: PointerDragState | null = null;
  let lifted: LiftState | null = null;
  let autoScrollFrame: number | null = null;
  let resetConfirmTimer: number | null = null;
  let exitConfirmPending = false;
  const baseline = new Map<string, string[]>();
  /** 行 → 在飞的 FLIP 动画：下一次测量前必须先 cancel，否则量到的是动画中途的 rect。 */
  const flipAnimations = new WeakMap<HTMLElement, Animation>();

  const elementsOf = (selector: string): HTMLElement[] =>
    Array.from(root.querySelectorAll(selector)).filter(
      (element): element is HTMLElement => isElement(element)
    );

  /** 排序模式的展示单元（`?order=manual`）：整页只有一个，且不带系列容器标记。 */
  const orderUnits = (): HTMLElement[] =>
    elementsOf(SELECTORS.unit).filter((element) => !element.hasAttribute(ORDER_SERIES_LIST_ATTR));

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

  /**
   * 单系列视图（`?collection=blog&series=<slug>`）：整页只有一个系列，没有置顶区。
   *
   * 判据是**根标记**而不是「页面上有几个系列单元」：列表页把每个系列渲染成可展开的折叠带，
   * 每带一个 `[data-admin-order-series-list]` 单元——列表页还会带内联根标记（{@link ORDER_INLINE_SERIES_ATTR}），
   * 于是「列表 + N 个系列单元」不再被误判成系列视图（这正是 ac-10 之前置顶区被关掉的根因）。
   */
  const isSeriesViewMode = !isManualMode && !isInlineSeriesList && Boolean(rootSeriesSlug);

  /** 「系列排序场景」：只有单系列视图会把整页交给系列排序。 */
  const isSeriesMode = isSeriesViewMode && seriesUnits().length > 0;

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
      (child): child is HTMLElement => isElement(child) && child.matches(SELECTORS.item)
    );

  const keyOf = (item: HTMLElement): string => item.getAttribute('data-order-id') ?? '';

  const isPinnedItem = (item: HTMLElement): boolean =>
    item.getAttribute('data-order-pinned') === 'true';

  const titleOf = (item: HTMLElement): string =>
    item.querySelector('[data-admin-content-row-title]')?.textContent?.trim()
    ?? item.getAttribute('data-order-title')
    ?? keyOf(item);

  /** 唯一 live region：所有播报都走这里；先清空再写入，保证重复文案也会被读出。 */
  const announce = (message: string): void => {
    if (!message) return;
    if (announcer) {
      announcer.textContent = '';
      announcer.textContent = message;
    }
    options.onAnnounce?.(message);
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
      const positionElement = item.querySelector(SELECTORS.position);
      if (positionElement) setText(positionElement as HTMLElement, String(position));
      const grip = item.querySelector(SELECTORS.handle);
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
      status: container.querySelector<HTMLElement>(SELECTORS.status),
      count: container.querySelector<HTMLElement>(SELECTORS.count),
      undo: container.querySelector<HTMLElement>(SELECTORS.undo),
      save: container.querySelector<HTMLElement>(SELECTORS.save)
    };
  };

  /**
   * 组头脏徽标：与 unit 同一个组容器里的 `[data-admin-order-dirty]`。
   * 列表用 `data-admin-content-series-group`（每系列一个 `<li>`），单系列视图回落到父级 section。
   */
  const dirtyBadgeOf = (unit: HTMLElement): HTMLElement | null => {
    const group = unit.closest('[data-admin-content-series-group]');
    const inGroup = group?.querySelector<HTMLElement>(SELECTORS.dirty);
    if (inGroup) return inGroup;
    let container: HTMLElement | null = unit.parentElement;
    for (let depth = 0; container && depth < 3; depth += 1) {
      const badge = container.querySelector<HTMLElement>(SELECTORS.dirty);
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
      const disabled = busy || dirty === 0;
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
      const disabled = busy || dirty === 0;
      barControls.undo?.toggleAttribute('disabled', disabled);
      barControls.save?.toggleAttribute('disabled', disabled);
      root.setAttribute(ORDER_BUSY_ATTR, busy ? 'true' : 'false');
    } else {
      for (const unit of units()) refreshUnitActions(unit);
    }
    // 写盘期间把手统一 aria-disabled（忙态一致，不区分场景）。
    for (const grip of Array.from(root.querySelectorAll(SELECTORS.handle))) {
      if (grip.hasAttribute('data-admin-order-handle-disabled')) continue;
      if (busy) grip.setAttribute('aria-disabled', 'true');
      else grip.removeAttribute('aria-disabled');
    }
    // 置顶写盘期间禁用置顶控件（ac-33 的「在飞行」）：改前连点会被 `if (busy) return` 静默丢弃。
    for (const button of Array.from(root.querySelectorAll<HTMLElement>(SELECTORS.pin))) {
      button.toggleAttribute('disabled', busy);
      if (busy) button.setAttribute('aria-busy', 'true');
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
    for (const element of Array.from(clone.querySelectorAll(SELECTORS.handle))) {
      element.removeAttribute('data-admin-order-handle');
    }
    // 浮层只保留「把手 + 日期 + 标题 + 胶囊」：行操作（编辑 / 更多）在浮层里既点不到，
    // 又会在右缘带出一列文字与隐藏面板，读起来像“菜单散落在页面上”。
    for (const element of Array.from(clone.querySelectorAll('.admin-content-item__actions'))) {
      element.remove();
    }
    // 位次号在拖动中会持续变化（列表实时重排），浮层保留旧值会与落点号自相矛盾。
    for (const element of Array.from(clone.querySelectorAll(SELECTORS.position))) {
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

  const ghostOf = (): HTMLElement | null => doc.querySelector<HTMLElement>(SELECTORS.ghost);

  const createGhost = (drag: PointerDragState): HTMLElement | null => {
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
  const positionGhost = (drag: PointerDragState): void => {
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
  const settleGhost = (drag: PointerDragState, done: () => void): void => {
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
    if (busy || pointerState || lifted) return;
    // 非主键（右键 / 中键 / 笔侧键）与多指都忽略：否则第二根手指会覆盖 session。
    if (event.button !== 0) return;
    if (event.isPrimary === false) return;
    const target = event.target;
    if (!isElement(target)) return;
    const grip = target.closest(SELECTORS.handle);
    if (!(grip instanceof HTMLElement) || !root.contains(grip)) return;
    if (grip.hasAttribute('data-admin-order-handle-disabled')) return;
    const item = grip.closest(SELECTORS.item);
    const unit = grip.closest(SELECTORS.unit);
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
    if (busy || pointerState) return;
    const target = event.target;
    if (!isElement(target)) return;
    const grip = target.closest(SELECTORS.handle);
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

    const item = grip.closest(SELECTORS.item);
    const unit = grip.closest(SELECTORS.unit);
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

  /* ---- 写盘 ---- */

  const postJson = async (endpoint: string, body: unknown): Promise<Response> =>
    fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });

  /** 重排期间写 `data-admin-order-syncing`（CSS 关掉行的过渡），下一帧移除。 */
  const releaseSyncing = (unit: HTMLElement): void => {
    if (!win?.requestAnimationFrame) {
      unit.removeAttribute(ORDER_SYNCING_ATTR);
      return;
    }
    win.requestAnimationFrame(() => unit.removeAttribute(ORDER_SYNCING_ATTR));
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

  /* ---- 置顶区与展示单元控件（ac-30 / ac-31 / ac-32 / ac-34 / ac-35） ----
     列表页的置顶不是「另一个页面」：`_order.json` 的每个键就是一个展示单元，置顶单元
     被**移动**（不是再渲染一份）到列表顶部的「置顶」分区下——重渲染会让同一行出现第 2 次，
     直接把「21 行 → 14 行」的去重复成果还回去。
     全部动作都只碰 DOM，不加 `data-admin-order-unit`（`applyServerState` 会按 `_order.json`
     静默重排 unit 并记成基线，加错属性会让保存按钮静默失效）。 */

  /**
   * 普通列表（非排序模式、非单系列视图）：行内置顶开关与置顶区只在这里存在。
   *
   * ac-10：判据**不能**是「页面上有没有系列 unit」——列表里的每个系列折叠带都是系列 unit，
   * 用它当门会让「列表里出现系列」直接关掉整套置顶（实测 `[data-admin-pinned-section]` 1→0、
   * `[data-admin-unpin-all]` 1→0、`[data-admin-content-pinned]` 3→0）。见 {@link isSeriesViewMode}。
   */
  const isListPinMode = !isManualMode && !isSeriesMode;

  /** 可见反馈通道：复用列表页顶部 status 横幅（归属弹窗已在用，不新建 toast 系统）。 */
  const setVisibleStatus = (state: 'ok' | 'error' | 'warn', text: string): void => {
    dispatchAdminContentStatus(state, text, { autoClear: state === 'ok' });
  };

  /** 版本组组名（`<summary>` 里的 `__name`）：整组控件的可访问名用它，而不是第一个成员的标题。 */
  const groupHeadingOf = (group: HTMLElement): string =>
    group.querySelector('[class*="admin-content-series-head__name"]')?.textContent?.trim() ?? '';

  /**
   * 展示单元定位：`_order.json` 的键 → 列表顶层的 `<li>`（DOM 移动的对象就是它）。
   * - `versionGroup:<x>`：版本组外壳 `<li>`（整组 + 成员 `<details>` 一起走，仍是同一个实例）；
   * - `slug:<y>`：那一篇文章行（`.admin-content-item`）。
   */
  const listPinUnits = (): Map<string, HTMLElement> => {
    const map = new Map<string, HTMLElement>();
    for (const group of Array.from(root.querySelectorAll<HTMLElement>(`[${ORDER_VERSION_GROUP_ATTR}]`))) {
      const name = group.getAttribute(ORDER_VERSION_GROUP_ATTR)?.trim() ?? '';
      if (!name) continue;
      if (!group.parentElement?.matches(ORDER_LIST_SELECTOR)) continue;
      map.set(`${ORDER_VERSION_GROUP_KEY_PREFIX}${name}`, group);
    }
    for (const button of Array.from(root.querySelectorAll<HTMLElement>(SELECTORS.pin))) {
      const key = button.getAttribute('data-order-key')?.trim() ?? '';
      if (!key || map.has(key)) continue;
      const row = button.closest<HTMLElement>('.admin-content-item');
      if (row?.parentElement?.matches(ORDER_LIST_SELECTOR)) map.set(key, row);
    }
    return map;
  };

  const directChildWithAttr = (parent: Element, attr: string): HTMLElement | null => {
    for (const child of Array.from(parent.children)) {
      if (child.hasAttribute(attr)) return child as HTMLElement;
    }
    return null;
  };

  const unitKeyOfElement = (unit: HTMLElement): string => {
    const group = unit.getAttribute(ORDER_VERSION_GROUP_ATTR)?.trim() ?? '';
    if (group && !unit.matches('.admin-content-item')) return `${ORDER_VERSION_GROUP_KEY_PREFIX}${group}`;
    const button = unit.querySelector(SELECTORS.pin);
    return button?.getAttribute('data-order-key')?.trim() ?? '';
  };

  /**
   * 单元的原分区（`standalone` / `series` / `version-group`…）：只在第一次同步时从 DOM 上读一次并记住。
   * 之后单元可能已经被搬到置顶区（甚至搬回来），从当前兄弟节点反推会得到错的答案。
   */
  const pinOriginOf = (unit: HTMLElement): string => {
    const recorded = unit.getAttribute(ORDER_PIN_ORIGIN_ATTR);
    if (recorded !== null) return recorded;
    let node: Element | null = unit.previousElementSibling;
    while (node) {
      const kind = node.getAttribute(ORDER_SUBHEAD_ATTR)?.trim() ?? '';
      if (kind && kind !== ORDER_PINNED_SECTION_VALUE) {
        unit.setAttribute(ORDER_PIN_ORIGIN_ATTR, kind);
        return kind;
      }
      node = node.previousElementSibling;
    }
    unit.setAttribute(ORDER_PIN_ORIGIN_ATTR, '');
    return '';
  };

  /** 最小移动重排：已就位的节点一个 DOM 写都不做（保存后不抖、焦点不丢）。 */
  const applyMinimalOrder = (container: Element, ordered: readonly Element[]): void => {
    let cursor: Element | null = container.firstElementChild;
    for (const node of ordered) {
      if (node === cursor) {
        cursor = cursor.nextElementSibling;
        continue;
      }
      container.insertBefore(node, cursor);
    }
  };

  /**
   * 分区计数跟着单元移动走：置顶单元被搬到置顶区后，「独立文章 · 10 篇」下面只剩 9 行。
   * 只在 SSR 原始数字上减一次（记在 subhead 上），分页截断的口径不受影响。
   */
  const syncSectionCounts = (
    list: Element,
    units: Map<string, HTMLElement>,
    pinned: ReadonlySet<string>
  ): void => {
    const movedOut = new Map<string, number>();
    for (const [key, unit] of units) {
      if (unit.parentElement !== list || !pinned.has(key)) continue;
      const kind = pinOriginOf(unit);
      if (!kind) continue;
      movedOut.set(kind, (movedOut.get(kind) ?? 0) + 1);
    }
    for (const child of Array.from(list.children) as HTMLElement[]) {
      const kind = child.getAttribute(ORDER_SUBHEAD_ATTR)?.trim() ?? '';
      if (!kind || kind === ORDER_PINNED_SECTION_VALUE) continue;
      const count = child.querySelector('.admin-content-list-subhead__count');
      if (!(count instanceof HTMLElement)) continue;
      if (!child.hasAttribute(ORDER_SUBHEAD_COUNT_BASE_ATTR)) {
        const base = /\d+/u.exec(count.textContent ?? '');
        if (!base) continue;
        child.setAttribute(ORDER_SUBHEAD_COUNT_BASE_ATTR, base[0]);
      }
      const base = Number.parseInt(child.getAttribute(ORDER_SUBHEAD_COUNT_BASE_ATTR) ?? '', 10);
      if (!Number.isFinite(base)) continue;
      const next = Math.max(0, base - (movedOut.get(kind) ?? 0));
      setText(count, (count.textContent ?? '').replace(/\d+/u, String(next)));
    }
  };

  const pinnedSectionOf = (list: Element): HTMLElement | null =>
    directChildWithAttr(list, ORDER_PINNED_SECTION_ATTR);

  const ensureSeriesPinHost = (group: HTMLElement): HTMLElement => {
    const existing = directChildWithAttr(group, ORDER_SERIES_PIN_ATTR);
    if (existing) return existing;
    const host = doc!.createElement('div');
    host.className = 'admin-content-series-pin';
    host.setAttribute(ORDER_SERIES_PIN_ATTR, '');
    const label = doc!.createElement('span');
    label.className = 'admin-content-series-pin__label';
    label.setAttribute(ORDER_PIN_LABEL_ATTR, '');
    label.textContent = '置顶';
    host.appendChild(label);
    // 控件行必须落在 `</details>` 之后：留在折叠壳里时 rect 恒为 0×0（ac-31）。
    group.appendChild(host);
    return host;
  };

  /** 控件的可访问名 / 标题 / 可见文字：整组控件用组名，行内控件用文章标题。 */
  const setPinButtonCopy = (button: HTMLElement, title: string): void => {
    const isPinned = button.getAttribute('aria-pressed') === 'true';
    const action = isPinned ? '取消置顶' : '置顶';
    if (title) button.setAttribute('data-order-title', title);
    const name = title || button.getAttribute('data-order-title') || '';
    button.setAttribute('aria-label', `${action} ${name}`.trim());
    button.setAttribute('title', isPinned ? '取消置顶，按日期插回' : '置顶到列表最前');
    const srOnly = button.querySelector('.admin-sr-only');
    if (srOnly instanceof HTMLElement) setText(srOnly, action);
    const host = button.closest(`[${ORDER_SERIES_PIN_ATTR}]`);
    const label = host?.querySelector(`[${ORDER_PIN_LABEL_ATTR}]`);
    if (label instanceof HTMLElement) label.textContent = action;
  };

  /**
   * 一个展示单元恰好一枚置顶控件（ac-30）+ 控件不在 `<details>` 内（ac-31）。
   * 版本组改前是「1 个键 2 枚按钮、且 2 枚都在折叠壳里（rect 0×0）」：这里把第一枚移到组外壳
   * `<li>` 里、删掉同键的其余几枚，并把可访问名换成组名。
   */
  const syncUnitPinControls = (): void => {
    if (!isListPinMode) return;
    for (const group of Array.from(root.querySelectorAll<HTMLElement>(`[${ORDER_VERSION_GROUP_ATTR}]`))) {
      const details = group.querySelector('details');
      if (!details) continue;
      const buttons = Array.from(details.querySelectorAll<HTMLElement>(SELECTORS.pin));
      const [primary, ...duplicates] = buttons;
      if (!primary) continue;
      for (const duplicate of duplicates) duplicate.remove();
      const host = ensureSeriesPinHost(group);
      // 控件排在文字之前（图标 + 「整组置顶」读起来是一个按钮）。
      if (primary.parentElement !== host) host.insertBefore(primary, host.firstElementChild);
      setPinButtonCopy(primary, groupHeadingOf(group));
    }
  };

  /** 行级置顶视觉标记 + 行内「置顶」chip：按 `_order.json` 的 pinned 段逐行同步（ac-28 / ac-32）。 */
  const syncPinRows = (): void => {
    if (!isListPinMode) return;
    const state = readJsonState(root);
    const pinned = new Set(state?.pinned ?? []);
    const groupKeyOf = (row: HTMLElement): string => {
      const group = row.closest(`[${ORDER_VERSION_GROUP_ATTR}]`);
      const name = group?.getAttribute(ORDER_VERSION_GROUP_ATTR)?.trim() ?? '';
      return name ? `${ORDER_VERSION_GROUP_KEY_PREFIX}${name}` : '';
    };
    const pinKeyOfRow = (row: HTMLElement): string => {
      const button = row.querySelector(SELECTORS.pin)
        ?? row.closest(`[${ORDER_VERSION_GROUP_ATTR}]`)?.querySelector(SELECTORS.pin);
      return button?.getAttribute('data-order-key')?.trim() || groupKeyOf(row);
    };
    for (const row of Array.from(root.querySelectorAll<HTMLElement>(SELECTORS.row))) {
      const key = pinKeyOfRow(row);
      if (!key) continue;
      const isPinned = pinned.has(key);
      if (isPinned) row.setAttribute(ORDER_PINNED_ROW_ATTR, 'true');
      else row.removeAttribute(ORDER_PINNED_ROW_ATTR);
      const chip = row.querySelector(SELECTORS.pinBadge);
      if (chip instanceof HTMLElement) chip.hidden = !isPinned;
    }
    // 版本组外壳也参与行级强调（置顶的是整组，组头必须看得出来）。
    for (const group of Array.from(root.querySelectorAll<HTMLElement>(`[${ORDER_VERSION_GROUP_ATTR}]`))) {
      const name = group.getAttribute(ORDER_VERSION_GROUP_ATTR)?.trim() ?? '';
      if (!name) continue;
      if (pinned.has(`${ORDER_VERSION_GROUP_KEY_PREFIX}${name}`)) {
        group.setAttribute(ORDER_PINNED_ROW_ATTR, 'true');
      } else {
        group.removeAttribute(ORDER_PINNED_ROW_ATTR);
      }
    }
    // 整组控件的可见文字 / 图标状态跟随 pinned（图标填充由 CSS 的 [aria-pressed] 规则负责）。
    for (const button of Array.from(root.querySelectorAll<HTMLElement>(`[${ORDER_SERIES_PIN_ATTR}] ${SELECTORS.pin}`))) {
      const key = button.getAttribute('data-order-key')?.trim() ?? '';
      const isPinned = pinned.has(key);
      button.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
      button.setAttribute('data-pinned', isPinned ? 'true' : 'false');
      const host = button.closest(`[${ORDER_SERIES_PIN_ATTR}]`);
      setPinButtonCopy(button, host?.closest(`[${ORDER_VERSION_GROUP_ATTR}]`)
        ? groupHeadingOf(host!.closest(`[${ORDER_VERSION_GROUP_ATTR}]`) as HTMLElement)
        : '');
    }
  };

  const createPinnedSection = (): HTMLElement => {
    const section = doc!.createElement('li');
    section.className = 'admin-content-list-subhead admin-content-list-subhead--pinned';
    section.setAttribute('data-admin-content-subhead', ORDER_PINNED_SECTION_VALUE);
    section.setAttribute(ORDER_PINNED_SECTION_ATTR, '');

    const label = doc!.createElement('span');
    label.className = 'admin-content-list-subhead__label';
    label.textContent = '置顶';

    const issue = doc!.createElement('span');
    issue.className = 'admin-content-list-subhead__hint admin-content-pinned-issue';
    issue.setAttribute(ORDER_PIN_ISSUE_ATTR, '');
    issue.hidden = true;

    const count = doc!.createElement('span');
    count.className = 'admin-content-list-subhead__count';
    count.setAttribute(ORDER_PINNED_COUNT_ATTR, '');
    count.textContent = '· 0 篇';

    const unpinAll = doc!.createElement('button');
    unpinAll.type = 'button';
    unpinAll.className = 'admin-btn admin-btn--ghost admin-btn--compact admin-content-unpin-all';
    unpinAll.setAttribute(ORDER_UNPIN_ALL_ATTR, '');
    unpinAll.textContent = '全部取消置顶';

    section.append(label, issue, count, unpinAll);
    return section;
  };

  const syncPinnedSectionCopy = (
    section: HTMLElement,
    count: number,
    issues: readonly string[]
  ): void => {
    const countElement = section.querySelector<HTMLElement>(`[${ORDER_PINNED_COUNT_ATTR}]`);
    if (countElement) setText(countElement, `· ${count} 篇`);
    const issueElement = section.querySelector<HTMLElement>(`[${ORDER_PIN_ISSUE_ATTR}]`);
    if (issueElement instanceof HTMLElement) {
      const message = issues.length > 0
        ? `${issues.length} 条置顶指向的条目已不存在（${issues.join('、')}）`
        : '';
      setText(issueElement, message);
      issueElement.hidden = message.length === 0;
      if (message) issueElement.setAttribute('title', issues.join('、'));
      else issueElement.removeAttribute('title');
    }
    const unpinAll = section.querySelector<HTMLElement>(`[${ORDER_UNPIN_ALL_ATTR}]`);
    if (unpinAll instanceof HTMLElement) unpinAll.hidden = count === 0;
  };

  /**
   * 失效置顶键（ac-35）：SSR 写进 `data-admin-order-state.issues` 的是**权威口径**
   * （`readAdminContentOrderState().issues.unknownKeys`，元素是 `_order.json` 的原始键，
   * 如 `versionGroup:gone` / `slug:2026-01-01-deleted`）。
   * `pinned` 本身已被自愈过滤成「只剩现存键」，所以客户端无法反推失效键，只能消费这个字段。
   *
   * 旧快照（没有 `issues` 字段）才兜底「pinned 键在 DOM 里找不到单元」，且只在整个集合都在
   * 这一页上时启用：筛选 / 分页会让「置顶项不在本页」看起来像「已删除」——最典型的假警报。
   * 两个标记都由 SSR 条件渲染：有筛选时筛选器上有 `__count`，多页时才有 `.admin-content-pagination`。
   */
  const pinIssuesOf = (
    state: AdminContentOrderState,
    units: ReadonlyMap<string, HTMLElement>
  ): string[] => {
    if (state.issues !== undefined) return [...state.issues];
    const pagesWholeCollection = !root.querySelector('.admin-content-filter-summary__count')
      && !root.querySelector('.admin-content-pagination');
    return pagesWholeCollection ? state.pinned.filter((key) => !units.has(key)) : [];
  };

  /**
   * 置顶区（ac-32）：pinned 段里的单元移动到列表顶部的新 subhead 之下。
   * 单元 = `_order.json` 的键：`versionGroup:` 走整个组外壳（同一个 `<details>` 实例），
   * `slug:` 走那一行；**只移动、不复制**，所以列表总行数不变。
   *
   * 取消置顶要把单元放回原分区，所以这里不是「只往顶部搬」，而是每次按权威序列整体重建：
   * ① 置顶区（有置顶或失效提示时才存在）；② 原有分区（standalone / series / version-group）
   * 按各自 subhead 的次序，段内单元按 `pinned + order` 的名次排；索引带等静态节点保持原序。
   * 采用最小移动（对已就位的节点一个 DOM 写都不做），并保留滚动位置与焦点。
   */
  const syncPinnedSection = (): void => {
    if (!isListPinMode) return;
    const state = readJsonState(root);
    if (!state) return;
    const units = listPinUnits();
    if (units.size === 0) return;
    const issues = pinIssuesOf(state, units);
    const pinnedSet = new Set(state.pinned);
    const rank = new Map<string, number>();
    for (const key of [...state.pinned, ...state.order]) {
      if (!rank.has(key)) rank.set(key, rank.size);
    }
    const unitElements = new Set(units.values());

    const active = isElement(doc!.activeElement) ? doc!.activeElement : null;
    const scrollY = win?.scrollY ?? 0;
    const lists = new Set<HTMLElement>();
    for (const unit of units.values()) {
      const parent = unit.parentElement;
      if (parent) lists.add(parent);
    }
    let issueAssigned = false;
    for (const list of lists) {
      const listIssues = issueAssigned ? [] : [...issues];
      if (listIssues.length > 0) issueAssigned = true;
      const pinnedUnits = state.pinned
        .map((key) => units.get(key))
        .filter((unit): unit is HTMLElement => Boolean(unit) && unit!.parentElement === list);
      const section = pinnedSectionOf(list);
      const showSection = pinnedUnits.length > 0 || listIssues.length > 0;
      if (section && !showSection) section.remove();
      const target = showSection ? section ?? createPinnedSection() : null;
      if (target) syncPinnedSectionCopy(target, pinnedUnits.length, listIssues);

      // 非置顶单元按「原分区」归拢：分区只在第一次同步时记一次（此后单元可能已不在原位）。
      // 必须在任何 DOM 移动之前把所有单元的原分区都记下来——置顶单元马上就要被搬走。
      for (const unit of units.values()) {
        if (unit.parentElement !== list) continue;
        pinOriginOf(unit);
      }
      const byKind = new Map<string, HTMLElement[]>();
      const loose: HTMLElement[] = [];
      for (const [key, unit] of units) {
        if (unit.parentElement !== list) continue;
        if (pinnedSet.has(key)) continue;
        const kind = pinOriginOf(unit);
        if (!kind) {
          loose.push(unit);
          continue;
        }
        const bucket = byKind.get(kind) ?? [];
        bucket.push(unit);
        byKind.set(kind, bucket);
      }
      for (const bucket of byKind.values()) {
        bucket.sort((left, right) => {
          const leftRank = rank.get(unitKeyOfElement(left)) ?? Number.MAX_SAFE_INTEGER;
          const rightRank = rank.get(unitKeyOfElement(right)) ?? Number.MAX_SAFE_INTEGER;
          return leftRank - rightRank;
        });
      }
      loose.sort((left, right) => {
        const leftRank = rank.get(unitKeyOfElement(left)) ?? Number.MAX_SAFE_INTEGER;
        const rightRank = rank.get(unitKeyOfElement(right)) ?? Number.MAX_SAFE_INTEGER;
        return leftRank - rightRank;
      });

      const ordered: HTMLElement[] = [];
      if (target) {
        ordered.push(target);
        for (const unit of pinnedUnits) ordered.push(unit);
      }
      for (const child of Array.from(list.children) as HTMLElement[]) {
        if (target && child === target) continue;
        if (unitElements.has(child)) continue;
        ordered.push(child);
        const kind = child.getAttribute(ORDER_SUBHEAD_ATTR)?.trim() ?? '';
        // 置顶区自己的单元已经在上面排过，不能重复插入。
        for (const unit of (kind === ORDER_PINNED_SECTION_VALUE ? [] : byKind.get(kind) ?? [])) {
          ordered.push(unit);
        }
      }
      // 没有分区归属的单元（单段列表）落到末尾，仍按权威名次排。
      for (const unit of loose) ordered.push(unit);
      // 索引带等静态节点已经全部在 ordered 里；剩下的单元不可能漏（都归了类或有 loose 兜底）。
      applyMinimalOrder(list, ordered);
      syncSectionCounts(list, units, pinnedSet);
    }
    preserveViewport(scrollY, active);
  };

  /** 列表页的置顶布局一次同步：单元控件合并 → 行级视觉 → 置顶区。 */
  const syncListPinLayout = (): void => {
    if (!isListPinMode) return;
    syncUnitPinControls();
    syncPinRows();
    syncPinnedSection();
  };

  /**
   * 服务端权威顺序回写（保存成功 / 409 / 恢复按日期）：
   * ① 目标序列与当前 DOM 完全一致 → 一个 DOM 写都不做（保存后抖动的直接原因就是旧实现无条件 appendChild）；
   * ② 置顶段只在真的不同时同步行属性（否则下一次保存会提交过期置顶段）；
   * ③ 顺序变了才重排：最小移动 + syncing（禁过渡）+ 保持滚动与焦点。
   */
  const applyServerState = (next: {
    revision: string;
    pinned: readonly string[];
    order: readonly string[];
    /** 服务端回传的自愈信息（ac-35）：写盘后仍然引用已删条目的键。 */
    issues?: readonly string[];
  }): void => {
    const current = readJsonState(root);
    if (!current) return;
    const state: AdminContentOrderState = {
      revision: next.revision || current.revision,
      pinned: [...next.pinned],
      order: [...next.order],
      dates: current.dates,
      // ac-35 的失效键是服务端自愈信息，客户端只透传：写回时丢掉它会让提示在下次保存后消失。
      ...(next.issues
        ? { issues: [...next.issues] }
        : current.issues ? { issues: [...current.issues] } : {})
    };
    writeJsonState(root, state);
    const pinnedSet = new Set(state.pinned);
    const targetKeys = [...state.pinned, ...state.order];
    const active = isElement(doc.activeElement) ? doc.activeElement : null;
    const scrollY = win?.scrollY ?? 0;
    // 只有 `_order.json` 单元按全局顺序重排；系列容器的次序由 seriesOrder 决定，不能被订单键覆盖。
    for (const unit of orderUnits()) {
      const currentKeys = sequenceOf(unit);
      const sameOrder = currentKeys.length === targetKeys.length
        && currentKeys.every((key, index) => key === targetKeys[index]);
      for (const item of itemsOf(unit)) {
        const shouldPin = pinnedSet.has(keyOf(item));
        // 行内「置顶」chip 与行属性必须一起同步：排序模式没有行内开关按钮，
        // 只靠 updatePinButtons 的话，「恢复按日期」/409 之后 chip 会一直停在旧状态。
        const chip = item.querySelector(SELECTORS.pinBadge);
        if (chip instanceof HTMLElement) chip.hidden = !shouldPin;
        if (isPinnedItem(item) === shouldPin) continue;
        if (shouldPin) item.setAttribute('data-order-pinned', 'true');
        else item.removeAttribute('data-order-pinned');
      }
      if (sameOrder) continue;
      unit.setAttribute(ORDER_SYNCING_ATTR, 'true');
      applyOrder(unit, targetKeys);
      renumber(unit);
      releaseSyncing(unit);
    }
    preserveViewport(scrollY, active);
    // 只重取 `_order.json` 单元的基线：普通列表里点一次置顶也会走到这里，
    // 若无条件 captureBaseline() 会把各系列容器**未保存**的拖拽结果误判成已保存。
    captureBaseline(orderUnits());
    refreshControls();
    // 置顶区 / 行级强调 / 单元控件都依赖权威 pinned 段：回写之后统一重排一次（普通列表）。
    syncListPinLayout();
  };

  const saveOrder = async (): Promise<void> => {
    // `_order.json` 的保存只属于排序模式（吸底条上的「保存」）。
    // 守卫必须显式写 `isManualMode`：列表页现在也有系列 unit（折叠带），
    // 若靠「非系列模式」放行，一个没解析到 unit 的保存按钮就会把系列成员当成全局序写盘。
    if (busy || !isManualMode) return;
    const state = readJsonState(root);
    if (!state || !orderEndpoint) return;
    const [unit] = units();
    if (!unit) return;
    const items = itemsOf(unit);
    const pinned = items.filter(isPinnedItem).map(keyOf);
    const order = items.filter((item) => !isPinnedItem(item)).map(keyOf);

    busy = true;
    setBarStatus('正在保存…', 'loading');
    refreshControls();
    try {
      const response = await postJson(
        orderEndpoint,
        buildAdminContentOrderApplyRequest({ collection, state, pinned, order })
      );
      const result = await readAdminContentOrderResponse(response);
      if (result.kind === 'saved') {
        applyServerState(result);
        setBarStatus(ADMIN_CONTENT_ORDER_COPY.saved, 'success');
        rememberOrderStatus(ADMIN_CONTENT_ORDER_MANUAL_SCOPE, 'success', ADMIN_CONTENT_ORDER_COPY.saved);
        announce(ADMIN_CONTENT_ORDER_COPY.saved);
      } else if (result.kind === 'conflict') {
        applyServerState(result);
        setBarStatus(result.message, 'error');
        rememberOrderStatus(ADMIN_CONTENT_ORDER_MANUAL_SCOPE, 'error', result.message);
        announce(result.message);
      } else {
        // 失败不回滚 DOM：回滚会丢掉作者的排列，保留可重试。
        const message = `${result.message}。顺序尚未写入，可重试。`;
        setBarStatus(message, 'error');
        rememberOrderStatus(ADMIN_CONTENT_ORDER_MANUAL_SCOPE, 'error', message);
        announce(message);
      }
    } catch (error) {
      const message = `保存失败：${error instanceof Error ? error.message : String(error)}。顺序尚未写入，可重试。`;
      setBarStatus(message, 'error');
      rememberOrderStatus(ADMIN_CONTENT_ORDER_MANUAL_SCOPE, 'error', message);
      announce(message);
    } finally {
      busy = false;
      refreshControls();
    }
  };

  const resetOrder = async (): Promise<void> => {
    if (busy || !barControls.reset) return;
    const resetButton = barControls.reset;
    const state = readJsonState(root);
    if (!state || !orderEndpoint) return;
    if (resetButton.getAttribute('data-order-confirm') !== 'pending') {
      const unitCount = itemsOf(units()[0] ?? root).length;
      resetButton.setAttribute('data-order-confirm', 'pending');
      setBarStatus(ADMIN_CONTENT_ORDER_COPY.resetConfirm(unitCount), 'idle');
      announce(ADMIN_CONTENT_ORDER_COPY.resetConfirm(unitCount));
      resetConfirmTimer = win?.setTimeout
        ? win.setTimeout(() => {
          resetButton.removeAttribute('data-order-confirm');
          clearBarStatus();
          resetConfirmTimer = null;
        }, 10_000)
        : null;
      return;
    }
    resetButton.removeAttribute('data-order-confirm');
    if (resetConfirmTimer !== null && win) win.clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
    busy = true;
    setBarStatus('正在恢复…', 'loading');
    refreshControls();
    try {
      const response = await postJson(
        orderEndpoint,
        buildAdminContentOrderResetRequest({ collection, state })
      );
      const result = await readAdminContentOrderResponse(response);
      if (result.kind === 'saved') {
        applyServerState(result);
        setBarStatus('已恢复按日期排序', 'success');
        announce('已恢复按日期排序');
      } else if (result.kind === 'conflict') {
        applyServerState(result);
        setBarStatus(result.message, 'error');
        announce(result.message);
      } else {
        setBarStatus(`${result.message}。可重试。`, 'error');
        announce(`${result.message}。可重试。`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setBarStatus(`恢复失败：${message}。可重试。`, 'error');
      announce(`恢复失败：${message}。可重试。`);
    } finally {
      busy = false;
      refreshControls();
    }
  };

  const savePinToggle = async (button: HTMLElement): Promise<void> => {
    if (busy) return;
    const state = readJsonState(root);
    if (!state || !orderEndpoint) return;
    const key = button.getAttribute('data-order-key') ?? '';
    const request = buildAdminContentPinRequest({ collection, state, key });
    if (!request) return;
    const willPin = !state.pinned.includes(key);
    const title = button.getAttribute('data-order-title') ?? key;
    busy = true;
    refreshControls();
    try {
      const response = await postJson(orderEndpoint, request);
      const result = await readAdminContentOrderResponse(response);
      if (result.kind === 'saved') {
        applyServerState(result);
        updatePinButtons();
        const message = willPin ? `已置顶「${title}」` : `已取消置顶「${title}」`;
        // ac-33：成功也要有一处**可见**提示（改前只有 1×1px 的 sr-only 播报）。
        setVisibleStatus('ok', message);
        announce(message);
      } else if (result.kind === 'conflict') {
        applyServerState(result);
        updatePinButtons();
        setBarStatus(result.message, 'error');
        // 409 同时给可见横幅：吸底条只在排序模式存在，普通列表没有它。
        setVisibleStatus('warn', result.message);
        announce(result.message);
      } else {
        setBarStatus(`${result.message}。可重试。`, 'error');
        setVisibleStatus('error', `置顶失败：${result.message}。可重试。`);
        announce(`${result.message}。可重试。`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setBarStatus(`置顶失败：${message}。可重试。`, 'error');
      // 网络失败：改前页面视觉零变化，作者只能以为「点了没用」。
      setVisibleStatus('error', `置顶失败：${message}。可重试。`);
      announce(`置顶失败：${message}。可重试。`);
    } finally {
      busy = false;
      refreshControls();
    }
  };

  /** 一键取消全部置顶（ac-34）：pinned 全部按日期插回 order 段，手工顺序保留。 */
  const unpinAll = async (): Promise<void> => {
    if (busy) return;
    const state = readJsonState(root);
    if (!state || !orderEndpoint) return;
    const request = buildAdminContentUnpinAllRequest({ collection, state });
    if (!request) return;
    const count = state.pinned.length;
    busy = true;
    refreshControls();
    try {
      const response = await postJson(orderEndpoint, request);
      const result = await readAdminContentOrderResponse(response);
      if (result.kind === 'saved') {
        applyServerState(result);
        updatePinButtons();
        const message = `已取消 ${count} 篇置顶（手工顺序保留）`;
        setVisibleStatus('ok', message);
        announce(message);
      } else if (result.kind === 'conflict') {
        applyServerState(result);
        updatePinButtons();
        setVisibleStatus('warn', result.message);
        announce(result.message);
      } else {
        setVisibleStatus('error', `取消置顶失败：${result.message}。可重试。`);
        announce(`取消置顶失败：${result.message}。可重试。`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setVisibleStatus('error', `取消置顶失败：${message}。可重试。`);
      announce(`取消置顶失败：${message}。可重试。`);
    } finally {
      busy = false;
      refreshControls();
    }
  };

  const updatePinButtons = (): void => {
    const state = readJsonState(root);
    const pinned = new Set(state?.pinned ?? []);
    root.querySelectorAll(SELECTORS.pin).forEach((element) => {
      if (!isElement(element)) return;
      const key = element.getAttribute('data-order-key') ?? '';
      const isPinned = pinned.has(key);
      element.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
      element.setAttribute('data-pinned', isPinned ? 'true' : 'false');
      element.setAttribute('title', isPinned ? '取消置顶，按日期插回' : '置顶到列表最前');
      element.setAttribute('aria-label', `${isPinned ? '取消置顶' : '置顶'} ${element.getAttribute('data-order-title') ?? key}`);
      const badge = element.closest(SELECTORS.row)?.querySelector(SELECTORS.pinBadge);
      if (badge instanceof HTMLElement) badge.hidden = !isPinned;
    });
  };

  /**
   * 系列容器：把 DOM 位次写成 seriesOrder（1-based ×10），只 patch **确有变化** 的成员。
   *
   * 显式保存（ac-30 / ac-31）：
   * - 不在放下时调用，只由「保存次序」按钮触发；
   * - 失败**不回滚到页面基线**：回到点保存那一刻的顺序（本地排列保留、脏标记保留、可重试）；
   * - 成功只重置**本组**基线（旧实现调全量 captureBaseline，会把别的系列的未保存基线一起清掉）。
   */
  const saveSeriesOrder = async (unit: HTMLElement): Promise<void> => {
    const seriesSlug = seriesSlugOf(unit);
    if (busy || isManualMode || !seriesSlug) return;
    const statusScope = statusScopeOf(unit);
    if (!entryEndpoint) {
      const message = ADMIN_CONTENT_SERIES_ORDER_COPY.failure('系列保存端点未就绪，请刷新页面后重试');
      setUnitStatus(unit, message, 'error');
      rememberOrderStatus(statusScope, 'error', message);
      announce(message);
      return;
    }
    const items = itemsOf(unit);
    const members = items.map((item) => ({
      entryId: item.getAttribute('data-order-entry-id') ?? '',
      seriesOrder: Number.parseInt(item.getAttribute('data-order-series-order') ?? '', 10) || null
    })).filter((member) => member.entryId.length > 0);
    const plan = buildAdminContentSeriesSavePlan({
      members,
      keys: sequenceOf(unit),
      baseline: baseline.get(unitKeyOf(unit))
    });
    if (plan.changedCount === 0 || plan.dirty === 0) {
      // 次序没变（或目标值与磁盘值已经一致）：一个请求都不发。
      setUnitStatus(unit, '', 'idle');
      refreshUnitActions(unit);
      announce(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
      return;
    }

    // 保存前快照：失败时整组回到这一份（不是页面初始 baseline）。
    const snapshot = sequenceOf(unit);
    const orderSnapshot = new Map(
      items.map((item) => [item, item.getAttribute('data-order-series-order')] as const)
    );
    const copy = ADMIN_CONTENT_SERIES_ORDER_COPY;
    busy = true;
    setUnitStatus(unit, copy.saving, 'loading');
    refreshControls();
    try {
      let written = 0;
      for (const change of plan.changed) {
        const getResponse = await fetchImpl(
          `${entryEndpoint}?collection=blog&entryId=${encodeURIComponent(change.entryId)}`
        );
        const getBody = await getResponse.json().catch(() => null) as
          | { ok?: boolean; payload?: { revision?: string; values?: Record<string, unknown> } }
          | null;
        const payload = getBody?.payload;
        if (!getResponse.ok || !payload?.revision || !payload.values) {
          throw new Error('读取条目失败，请刷新后重试');
        }
        const postResponse = await postJson(entryEndpoint, {
          collection: 'blog',
          entryId: change.entryId,
          revision: payload.revision,
          frontmatter: buildAdminContentSeriesOrderFrontmatter(payload.values, change.seriesOrder)
        });
        const postBody = await postResponse.json().catch(() => null) as { ok?: boolean; errors?: unknown } | null;
        if (!postResponse.ok || postBody?.ok !== true) {
          const errors = Array.isArray(postBody?.errors)
            ? postBody.errors.filter((item): item is string => typeof item === 'string')
            : [];
          throw new Error(errors.join('；') || '保存系列次序失败');
        }
        written += 1;
        setUnitStatus(unit, `${copy.saving}（${written}/${plan.changedCount}）`, 'loading');
      }

      for (const item of items) {
        if (!item.isConnected) continue;
        const entryId = item.getAttribute('data-order-entry-id') ?? '';
        const assigned = plan.values.find((value) => value.entryId === entryId);
        if (assigned) item.setAttribute('data-order-series-order', String(assigned.seriesOrder));
      }
      captureBaseline([unit]);
      setUnitStatus(unit, copy.saved, 'success');
      rememberOrderStatus(statusScope, 'success', copy.saved);
      announce(copy.saved);
    } catch (error) {
      // 整组回到保存前快照：部分写入时也不能把作者的排列改掉（重试是幂等的）。
      reorderWithFlip(unit, () => applyOrder(unit, snapshot));
      for (const [item, value] of orderSnapshot) {
        if (!item.isConnected) continue;
        if (value === null) item.removeAttribute('data-order-series-order');
        else item.setAttribute('data-order-series-order', value);
      }
      renumber(unit);
      const message = copy.failure(error instanceof Error ? error.message : String(error));
      setUnitStatus(unit, message, 'error');
      rememberOrderStatus(statusScope, 'error', message);
      announce(message);
    } finally {
      busy = false;
      refreshControls();
    }
  };

  /* ---- 点击委派与按钮 ---- */

  /** actions 块 → 所属 unit（按 scope 属性优先，其次按解析结果同一节点）。 */
  const unitOfActions = (actions: HTMLElement): HTMLElement | null => {
    const scope = actions.getAttribute(ORDER_ACTIONS_SCOPE_ATTR)?.trim() ?? '';
    const candidates = units();
    if (scope) {
      const byScope = candidates.find((unit) => seriesSlugOf(unit) === scope);
      if (byScope) return byScope;
    }
    const byResolve = candidates.find((unit) => seriesActionsOf(unit)?.container === actions);
    if (byResolve) return byResolve;
    // `?series=` 视图只有一个可拖单元，scope 可能为空：唯一候选即答案。
    return !isManualMode && candidates.length === 1 ? candidates[0] ?? null : null;
  };

  /** 撤销只回**本组**基线（旧实现遍历全部单元 + 全量 captureBaseline，会串味其它系列）。 */
  const undoSeriesUnit = (unit: HTMLElement): void => {
    if (busy) return;
    const saved = baseline.get(unitKeyOf(unit));
    if (!saved) return;
    reorderWithFlip(unit, () => applyOrder(unit, saved));
    renumber(unit);
    refreshControls();
    setUnitStatus(unit, '', 'idle');
    announce(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
  };

  const undoAllUnits = (): void => {
    if (busy) return;
    const targets = units();
    for (const unit of targets) {
      const saved = baseline.get(unitKeyOf(unit));
      if (!saved) continue;
      reorderWithFlip(unit, () => applyOrder(unit, saved));
    }
    for (const unit of targets) renumber(unit);
    refreshControls();
    clearBarStatus();
    announce('已撤销全部调整');
  };

  const onClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!isElement(target)) return;
    const unpinAllButton = target.closest(`[${ORDER_UNPIN_ALL_ATTR}]`);
    if (unpinAllButton instanceof HTMLElement && root.contains(unpinAllButton)) {
      void unpinAll();
      return;
    }
    const pinButton = target.closest(SELECTORS.pin);
    if (pinButton instanceof HTMLElement && root.contains(pinButton)) {
      void savePinToggle(pinButton);
      return;
    }
    // 系列小节的控件按 unit scope 解析；吸底条按钮落空后走排序模式分支。
    const actions = target.closest<HTMLElement>(SELECTORS.actions);
    const unit = actions && root.contains(actions) ? unitOfActions(actions) : null;
    if (unit) {
      if (target.closest(SELECTORS.save)) {
        void saveSeriesOrder(unit);
        return;
      }
      if (target.closest(SELECTORS.undo)) {
        undoSeriesUnit(unit);
        return;
      }
      return;
    }
    if (target.closest(SELECTORS.save)) {
      void saveOrder();
      return;
    }
    if (target.closest(SELECTORS.undo)) {
      undoAllUnits();
      return;
    }
    if (target.closest(SELECTORS.reset)) {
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
    if (pointerState) endPointerDrag('cancel');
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
        if (pointerState) endPointerDrag('cancel');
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

  root.addEventListener('keydown', onKeyDown as EventListener);
  const pointerHandlers = {
    down: guardPointer(onPointerDown) as EventListener,
    move: guardPointer(onPointerMove) as EventListener,
    up: guardPointer(onPointerUp) as EventListener,
    cancel: guardPointer(onPointerCancel) as EventListener
  };
  root.addEventListener('pointerdown', pointerHandlers.down);
  root.addEventListener('pointerup', pointerHandlers.up);
  root.addEventListener('pointercancel', pointerHandlers.cancel);
  root.addEventListener('dragstart', onDragStart as EventListener);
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
  applyAdminContentSeriesOpenState(seriesOpenTargets, readAdminContentSeriesOpenState(storage));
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

  return () => {
    for (const target of seriesOpenTargets) {
      target.details.removeEventListener('toggle', persistSeriesOpenState);
    }
    for (const timer of restoredStatusTimers) win?.clearTimeout?.(timer);
    restoredStatusTimers.length = 0;
    root.removeEventListener('keydown', onKeyDown as EventListener);
    root.removeEventListener('pointerdown', pointerHandlers.down);
    root.removeEventListener('pointerup', pointerHandlers.up);
    root.removeEventListener('pointercancel', pointerHandlers.cancel);
    root.removeEventListener('dragstart', onDragStart as EventListener);
    root.removeEventListener('click', onClick as EventListener);
    win?.removeEventListener('pointermove', pointerHandlers.move);
    win?.removeEventListener('pointerup', pointerHandlers.up);
    win?.removeEventListener('pointercancel', pointerHandlers.cancel);
    exitLinks.forEach((link) => link.removeEventListener('click', onExitClick as EventListener));
    win?.removeEventListener('beforeunload', onBeforeUnload);
    win?.removeEventListener('blur', onDragContextLost);
    doc.removeEventListener('visibilitychange', onDragContextLost);
    stopAutoScroll();
    if (resetConfirmTimer !== null && win) win.clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
    if (lifted) clearLifted();
    if (pointerState) {
      clearDragAttributes(pointerState);
      pointerState.ghost?.remove();
      pointerState.ghost = null;
      pointerState = null;
    }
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
};

const CLEANUP_KEY = '__astroWhonoAdminContentOrderModeCleanup';
type WindowWithOrderModeCleanup = Window & { [CLEANUP_KEY]?: () => void };

const bootstrap = (): void => {
  const win = window as WindowWithOrderModeCleanup;
  win[CLEANUP_KEY]?.();
  win[CLEANUP_KEY] = initAdminContentOrderMode();
};

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
}
