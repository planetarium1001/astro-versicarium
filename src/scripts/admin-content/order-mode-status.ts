/**
 * 后台手工排序的「跨重载 UI 状态」：`_order.json` 快照 + sessionStorage 回执 / 展开态。
 *
 * 从 `order-mode.ts` 拆出：键常量、记录类型、读写与校验都在这里；读写一律包 try/catch 静默降级
 * （隐私模式 / 配额异常时存储连属性访问都会抛），调用方据此把持久化当作可选增强。
 *
 * 本模块只有常量与纯函数，导入时不产生任何副作用。
 */

import { ORDER_ATTRS } from './order-mode-dom';

const { ORDER_STATE_ATTR } = ORDER_ATTRS;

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

/* ---- `_order.json` 快照：SSR 写进 `data-admin-order-state`，客户端回写权威顺序 ---- */

export const readAdminContentOrderState = (root: HTMLElement | null): AdminContentOrderState | null => {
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

export const writeAdminContentOrderState = (root: HTMLElement, state: AdminContentOrderState): void => {
  root.setAttribute(ORDER_STATE_ATTR, JSON.stringify(state));
};
