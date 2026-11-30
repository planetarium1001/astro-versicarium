import { createHash } from 'node:crypto';
import path from 'node:path';
import { CONTENT_ROOT } from '../../../site.config.mjs';
import {
  CONTENT_ORDER_FILE_NAME,
  CONTENT_ORDER_SCHEMA_VERSION,
  applyContentOrder,
  isContentOrderCollection,
  resolveContentOrderKey,
  serializeContentOrderDoc,
  type ContentOrderCollection,
  type ContentOrderDoc,
  type ContentOrderIssues
} from '../content-order';
import { readContentOrderDocFile } from '../content-entry-files';
import { getSiteDateTimeParts, parseContentDateInput } from '../../utils/date-only';
import { getProjectRoot } from '../project-root';
import {
  listAdminCollectionSourceFiles,
  readAdminSourceFrontmatterRecord,
  resolveAdminContentEntryIdFromSourcePath,
  toAdminContentRelativeProjectPath
} from './content-entry-source';
import { normalizeOptionalText } from './content-entry-utils';
import { persistAdminFileTransaction } from './admin-api';

/**
 * `POST /api/admin/content/order/` 的服务端实现：读当前顺序 → 校验/算目标 → 单文件事务写盘。
 *
 * 只写一个文件（`content/<collection>/_order.json`），并发令牌是「组指纹」`revision`
 * （集合条目键 + 上与下的权威次序 + 每单元日期），任何会让读者顺序改变的外部编辑都会让它变化，
 * 从而把「作者的排列被静默覆盖」变成可恢复的 409。
 */

export type AdminContentOrderOperation = 'apply' | 'reset';

export const ADMIN_CONTENT_ORDER_OPERATIONS = ['apply', 'reset'] as const;

export const isAdminContentOrderOperation = (
  value: unknown
): value is AdminContentOrderOperation =>
  typeof value === 'string' && (ADMIN_CONTENT_ORDER_OPERATIONS as readonly string[]).includes(value);

export type AdminContentOrderUnit = {
  /** `_order.json` 里的键（`versionGroup:` / `slug:` / `single:` 前缀）。 */
  key: string;
  /** 组内全部条目 id（blog 版本组可能多个）。 */
  entryIds: string[];
  /** 组内最新日期（毫秒）；缺失为 0。 */
  date: number;
  /** 组内最新日期的原文（`YYYY-MM-DD` 或带时间）；缺失为空串。 */
  dateText: string;
};

export type AdminContentOrderState = {
  collection: ContentOrderCollection;
  /** 组指纹：`sha256(规范化后的键 + pinned + order + 各单元日期)`。 */
  revision: string;
  /** 权威置顶键（只含当前存在的键；projects 恒为空）。 */
  pinned: string[];
  /** 权威非置顶次序（全量，未列条目已按日期补位）。 */
  order: string[];
  units: AdminContentOrderUnit[];
  /** 磁盘上的原始文档（含 issues），写盘比较与自愈诊断用。 */
  doc: ContentOrderDoc;
  issues: ContentOrderIssues;
  /** 顺序表相对仓库根的路径，例如 `content/blog/_order.json`。 */
  relativePath: string;
  /** 文件是否存在（reset 之后可能仍留着空表）。 */
  exists: boolean;
};

export type AdminContentOrderDiff = {
  added: string[];
  removed: string[];
  moved: string[];
};

export type AdminContentOrderChangeResult = {
  collection: ContentOrderCollection;
  operation: AdminContentOrderOperation;
  revision: string;
  pinned: string[];
  order: string[];
  changed: boolean;
  written: string[];
  diff: AdminContentOrderDiff;
  /**
   * 自愈信息：`_order.json` 里引用了已删除条目的键（ac-35）。
   * 顺序表是「键」而不是「条目」的集合，所以条目被删后这些键会**静默漂移失效**；
   * 客户端据此在置顶区给出可见提示（`pinned` 本身已被自愈过滤，只剩现存键，客户端无从反推）。
   */
  issues: string[];
};

export class AdminContentOrderConflictError extends Error {
  state: AdminContentOrderState;

  constructor(state: AdminContentOrderState) {
    super('Admin content order revision conflict');
    this.name = 'AdminContentOrderConflictError';
    this.state = state;
  }
}

export class AdminContentOrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdminContentOrderValidationError';
  }
}

export type AdminContentOrderRequest = {
  collection: ContentOrderCollection;
  operation: AdminContentOrderOperation;
  revision: string;
  pinned: string[];
  /** 请求体是否显式带了 `pinned`：没带时 apply 沿用磁盘上的置顶段（只调顺序不影响置顶）。 */
  pinnedProvided: boolean;
  order: string[] | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readStringList = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null;
  return value.every((item): item is string => typeof item === 'string')
    ? value.map((item) => item.trim()).filter(Boolean)
    : null;
};

/** 请求体结构校验（HTTP 层用 400；业务校验在 `applyAdminContentOrderChange` 里）。 */
export const parseAdminContentOrderRequest = (
  body: unknown
): { request?: AdminContentOrderRequest; errors: string[] } => {
  if (!isRecord(body)) return { errors: ['请求体必须是 JSON 对象'] };

  const errors: string[] = [];
  const rawCollection = body.collection;
  if (rawCollection === undefined) {
    errors.push('请求体缺少 collection');
  } else if (!isContentOrderCollection(rawCollection)) {
    errors.push(`不支持的 content collection：${String(rawCollection)}；仅支持 blog / projects`);
  }

  const rawOperation = body.operation;
  if (rawOperation === undefined) {
    errors.push('请求体缺少 operation');
  } else if (!isAdminContentOrderOperation(rawOperation)) {
    errors.push('operation 仅支持 apply / reset');
  }

  const rawRevision = body.revision;
  if (typeof rawRevision !== 'string' || !rawRevision.trim()) {
    errors.push('请求体缺少 revision');
  }

  const pinned = body.pinned === undefined ? [] : readStringList(body.pinned);
  if (pinned === null) errors.push('请求体 pinned 必须是字符串数组');

  const order = body.order === undefined ? null : readStringList(body.order);
  if (body.order !== undefined && order === null) errors.push('请求体 order 必须是字符串数组');
  if (rawOperation === 'apply' && body.order === undefined) {
    errors.push('operation=apply 时请求体缺少 order');
  }

  if (errors.length > 0) return { errors };

  const collection = rawCollection as ContentOrderCollection;
  const operation = rawOperation as AdminContentOrderOperation;
  if (collection === 'projects' && pinned !== null && pinned.length > 0) {
    return { errors: ['projects 不支持置顶（pinned）；只有 blog 可以置顶'] };
  }

  return {
    request: {
      collection,
      operation,
      revision: (rawRevision as string).trim(),
      pinned: pinned ?? [],
      pinnedProvided: body.pinned !== undefined,
      order
    },
    errors
  };
};

/** 站点时区的 ISO 时间戳：`2026-11-27T18:05:32+08:00`（与仓库既有 JSON 的 ISO 写法一致）。 */
export const formatAdminContentOrderTimestamp = (instant: Date = new Date()): string => {
  const { dateText, timeText, offsetText } = getSiteDateTimeParts(instant);
  return `${dateText}T${timeText}${offsetText}`;
};

export const getAdminContentOrderFilePath = (collection: ContentOrderCollection): string =>
  path.join(getProjectRoot(), CONTENT_ROOT, collection, CONTENT_ORDER_FILE_NAME);

const buildContentOrderUnits = async (
  collection: ContentOrderCollection
): Promise<AdminContentOrderUnit[]> => {
  const files = await listAdminCollectionSourceFiles(collection);
  const records = await Promise.all(files.map(async (filePath) => {
    const entryId = resolveAdminContentEntryIdFromSourcePath(collection, filePath);
    const frontmatter = await readAdminSourceFrontmatterRecord(filePath);
    const date = parseContentDateInput(frontmatter.date);
    return {
      entryId,
      key: resolveContentOrderKey({
        id: entryId,
        data: {
          versionGroup: normalizeOptionalText(frontmatter.versionGroup) || undefined,
          slug: normalizeOptionalText(frontmatter.slug) || undefined
        }
      }, collection),
      date: date?.date.valueOf() ?? 0,
      dateText: date?.dateText ?? ''
    };
  }));

  const units = new Map<string, AdminContentOrderUnit>();
  for (const record of records) {
    const current = units.get(record.key);
    if (!current) {
      units.set(record.key, {
        key: record.key,
        entryIds: [record.entryId],
        date: record.date,
        dateText: record.dateText
      });
      continue;
    }

    current.entryIds.push(record.entryId);
    if (record.date > current.date) {
      current.date = record.date;
      current.dateText = record.dateText;
    }
  }

  return Array.from(units.values()).sort((left, right) => left.key.localeCompare(right.key, 'en'));
};

/** 组指纹：任何一次会让读者顺序变化的编辑都会改变它。 */
export const buildAdminContentOrderRevision = ({
  collection,
  pinned,
  order,
  units
}: {
  collection: ContentOrderCollection;
  pinned: readonly string[];
  order: readonly string[];
  units: readonly AdminContentOrderUnit[];
}): string => {
  const canonical = JSON.stringify({
    v: 1,
    collection,
    pinned: [...pinned],
    order: [...order],
    units: units.map((unit) => ({ key: unit.key, dateText: unit.dateText }))
  });
  return createHash('sha256').update(canonical).digest('hex');
};

const resolveAuthoritativeLists = (
  collection: ContentOrderCollection,
  units: readonly AdminContentOrderUnit[],
  doc: ContentOrderDoc
): { pinned: string[]; order: string[]; issues: ContentOrderIssues } => {
  const applied = applyContentOrder(units, doc, {
    key: (unit) => unit.key,
    time: (unit) => unit.date,
    supportsPinned: collection === 'blog'
  });
  const pinnedSet = new Set(applied.pinned);
  return {
    pinned: applied.pinned,
    order: applied.keys.filter((key) => !pinnedSet.has(key)),
    issues: applied.issues
  };
};

/** 读取顺序表现状：权威次序 + 组指纹 + 原始文档。 */
export const readAdminContentOrderState = async (
  collection: ContentOrderCollection
): Promise<AdminContentOrderState> => {
  const [{ doc, status, relativePath }, units] = await Promise.all([
    readContentOrderDocFile(collection),
    buildContentOrderUnits(collection)
  ]);
  const { pinned, order, issues } = resolveAuthoritativeLists(collection, units, doc);

  return {
    collection,
    revision: buildAdminContentOrderRevision({ collection, pinned, order, units }),
    pinned,
    order,
    units,
    doc,
    // 解析期 + 应用期的自愈信息：未知键（引用了已删除条目）也在这里。
    issues,
    relativePath,
    exists: status !== 'missing'
  };
};

const sameKeyList = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((key, index) => key === right[index]);

const countKeys = (keys: readonly string[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
};

const describeKeyDiff = (current: readonly string[], submitted: readonly string[]): string => {
  const currentCounts = countKeys(current);
  const submittedCounts = countKeys(submitted);
  const missing = current.filter((key) => {
    const remaining = submittedCounts.get(key) ?? 0;
    if (remaining <= 0) return true;
    submittedCounts.set(key, remaining - 1);
    return false;
  });
  const extra = submitted.filter((key) => {
    const remaining = currentCounts.get(key) ?? 0;
    if (remaining <= 0) return true;
    currentCounts.set(key, remaining - 1);
    return false;
  });

  const parts: string[] = [];
  if (missing.length > 0) parts.push(`缺少 ${missing.join('、')}`);
  if (extra.length > 0) parts.push(`多出 ${extra.join('、')}`);
  return parts.join('、');
};

const assertSubmittedLists = (
  collection: ContentOrderCollection,
  state: AdminContentOrderState,
  pinnedInput: readonly string[],
  orderInput: readonly string[]
): { pinned: string[]; order: string[] } => {
  const allKeys = state.units.map((unit) => unit.key);
  const submittedOrder = [...orderInput];

  if (collection === 'projects') {
    const diff = describeKeyDiff(allKeys, submittedOrder);
    if (diff) {
      throw new AdminContentOrderValidationError(
        `提交的顺序与当前条目不一致：${diff}，请刷新后重试`
      );
    }
    return { pinned: [], order: submittedOrder };
  }

  const pinned = pinnedInput.filter(Boolean);
  const pinnedSet = new Set(pinned);
  const duplicated = pinned.filter((key, index) => pinned.indexOf(key) !== index);
  if (duplicated.length > 0) {
    throw new AdminContentOrderValidationError(`pinned 里有重复键：${duplicated.join('、')}`);
  }
  const unknownPinned = pinned.filter((key) => !allKeys.includes(key));
  if (unknownPinned.length > 0) {
    throw new AdminContentOrderValidationError(
      `pinned 里有不存在的键：${unknownPinned.join('、')}，请刷新后重试`
    );
  }
  const overlap = submittedOrder.filter((key) => pinnedSet.has(key));
  if (overlap.length > 0) {
    throw new AdminContentOrderValidationError(
      `同一个键不能同时出现在 pinned 与 order：${overlap.join('、')}`
    );
  }

  const expectedNonPinned = allKeys.filter((key) => !pinnedSet.has(key));
  const diff = describeKeyDiff(expectedNonPinned, submittedOrder);
  if (diff) {
    throw new AdminContentOrderValidationError(
      `提交的顺序与当前条目不一致：${diff}，请刷新后重试`
    );
  }

  return { pinned, order: submittedOrder };
};

const buildOrderDiff = (
  previous: { pinned: readonly string[]; order: readonly string[] },
  next: { pinned: readonly string[]; order: readonly string[] }
): AdminContentOrderDiff => {
  const previousKeys = [...previous.pinned, ...previous.order];
  const nextKeys = [...next.pinned, ...next.order];
  const previousSet = new Set(previousKeys);
  const nextSet = new Set(nextKeys);

  return {
    added: nextKeys.filter((key) => !previousSet.has(key)),
    removed: previousKeys.filter((key) => !nextSet.has(key)),
    moved: nextKeys.filter((key) => {
      if (!previousSet.has(key)) return false;
      return previousKeys.indexOf(key) !== nextKeys.indexOf(key);
    })
  };
};

export type AdminContentOrderChangeOptions = {
  /** 只算不写（`?dryRun=1`）。 */
  dryRun?: boolean;
  /** 「此刻」（站点时区时间戳来源），测试注入固定值。 */
  now?: Date;
};

/**
 * 应用 / 重置顺序：校验 → 算目标文档 → 单文件事务写盘（`persistAdminFileTransaction`）。
 * 冲突（revision 不匹配）抛 `AdminContentOrderConflictError`，不写任何文件。
 */
export const applyAdminContentOrderChange = async (
  request: AdminContentOrderRequest,
  options: AdminContentOrderChangeOptions = {}
): Promise<AdminContentOrderChangeResult> => {
  const state = await readAdminContentOrderState(request.collection);
  if (state.revision !== request.revision) {
    throw new AdminContentOrderConflictError(state);
  }

  const next = request.operation === 'reset'
    ? { pinned: [], order: [] }
    : assertSubmittedLists(
      request.collection,
      state,
      request.pinnedProvided ? request.pinned : state.pinned,
      request.order ?? []
    );

  const changed = !sameKeyList(state.doc.pinned, next.pinned)
    || !sameKeyList(state.doc.order, next.order);
  const diff = buildOrderDiff(
    { pinned: state.doc.pinned, order: state.doc.order },
    next
  );

  const resolveResult = (revision: string, written: string[]): AdminContentOrderChangeResult => ({
    collection: request.collection,
    operation: request.operation,
    revision,
    pinned: nextResolved.pinned,
    order: nextResolved.order,
    changed,
    written,
    diff,
    // 写盘之后顺序表里仍然引用了已删条目的键：客户端据此提示「N 条置顶指向的条目已不存在」。
    issues: [...nextResolved.issues.unknownKeys]
  });

  const nextResolved = resolveAuthoritativeLists(request.collection, state.units, {
    ...state.doc,
    pinned: next.pinned,
    order: next.order
  });
  const nextRevision = buildAdminContentOrderRevision({
    collection: request.collection,
    pinned: nextResolved.pinned,
    order: nextResolved.order,
    units: state.units
  });

  if (!changed) {
    return resolveResult(state.revision, []);
  }

  const filePath = getAdminContentOrderFilePath(request.collection);
  if (options.dryRun) {
    return resolveResult(nextRevision, [toAdminContentRelativeProjectPath(filePath)]);
  }

  const content = serializeContentOrderDoc({
    schema: CONTENT_ORDER_SCHEMA_VERSION,
    updatedAt: formatAdminContentOrderTimestamp(options.now ?? new Date()),
    pinned: next.pinned,
    order: next.order
  });

  await persistAdminFileTransaction([
    {
      id: request.collection,
      filePath,
      content
    }
  ], {
    beforeWrite: async () => {
      const latest = await readAdminContentOrderState(request.collection);
      if (latest.revision !== request.revision) {
        throw new AdminContentOrderConflictError(latest);
      }
    }
  });

  const written = [toAdminContentRelativeProjectPath(filePath)];
  return resolveResult(nextRevision, written);
};
