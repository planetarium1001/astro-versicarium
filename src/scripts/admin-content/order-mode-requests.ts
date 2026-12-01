/**
 * 后台手工排序的请求构造与响应解析（纯函数）。
 *
 * 从 `order-mode.ts` 拆出：`buildAdminContentOrder*Request` / `readAdminContentOrderResponse`
 * 与系列保存的 PATCH 载荷都只做「内存值 → 请求体 / 响应体 → 内存值」，不碰 DOM 与网络。
 *
 * 本模块只有纯函数与类型，导入时不产生任何副作用。
 */

import {
  computeAdminContentPinToggle,
  computeAdminContentUnpinAll
} from './order-mode-geometry';
import type {
  AdminContentOrderCollection,
  AdminContentOrderState
} from './order-mode-status';

/** apply / reset 请求体里的集合口径（SSR 用同一个 `data-admin-order-collection`）。 */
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

/* ---- 系列保存计划：一次算清「目标值 / 只 patch 谁 / 有没有改动」 ---- */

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
