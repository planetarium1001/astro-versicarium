/**
 * 内容展示顺序（`_order.json`）的纯模型。
 *
 * 为什么单独一层：公开页（`/blog/`、首页、`/blog/index.json`、`/projects/`）、后台索引与
 * 写入计划必须共用同一份「解析 + 键 + 应用」实现，否则会出现「后台看到排序、公开端不认」。
 * 本模块是纯计算：不 import `node:*`，可被测试、SSR 页面数据与写入侧共同引用。
 *
 * 契约：
 * - 文件 `content/<collection>/_order.json` 形如
 *   `{ "schema": 1, "updatedAt": "...", "pinned": ["<key>"], "order": ["<key>"] }`（projects 无 `pinned`）；
 * - 次序 `pinned`（保持 pinned 内次序）→ `order` → 未列条目按 `date` 倒序补；
 * - 自愈分两档：键级问题（未知 / 重复 / 非法键）只忽略该键；坏 JSON、`schema` 不是当前版本、
 *   字段类型写错时整份文档不可用，应用顺序时回退日期序（`isContentOrderDocUsable`）；
 * - 文件缺失 = 现状（日期序）；
 * - 键是「展示单元」：blog 的版本组共用一个键（`versionGroup`），发新版本不换键。
 */

import { getBlogStableSlug } from './blog-routing';
import { getProjectOrderKey } from './project-routing';

export const CONTENT_ORDER_SCHEMA_VERSION = 1;

/** 顺序表文件名（放在集合根目录下，`_` 前缀让 loader 忽略它）。 */
export const CONTENT_ORDER_FILE_NAME = '_order.json';

export const CONTENT_ORDER_COLLECTIONS = ['blog', 'projects'] as const;
export type ContentOrderCollection = (typeof CONTENT_ORDER_COLLECTIONS)[number];

export const isContentOrderCollection = (value: unknown): value is ContentOrderCollection =>
  typeof value === 'string'
  && (CONTENT_ORDER_COLLECTIONS as readonly string[]).includes(value);

export type ContentOrderIssues = {
  /** 文档不可解析（坏 JSON / 非对象），已整体丢弃并回退日期序。 */
  invalidDocument: boolean;
  /** 顶层字段类型不对（例如 `order` 不是数组），已忽略该字段。 */
  invalidFields: string[];
  /** 列表里的非字符串或空键，已忽略。 */
  invalidKeys: string[];
  /** 重复出现的键，只保留首次出现。 */
  duplicateKeys: string[];
  /** 未识别的顶层字段，已忽略。 */
  unknownFields: string[];
  /** 引用了当前条目集合里不存在的键（自愈：忽略）。 */
  unknownKeys: string[];
  /** `pinned` 出现在不支持置顶的集合里（projects），已忽略。 */
  unsupportedPinned: boolean;
  /** `schema` 不是当前版本时的原值（保留列表可读，便于手改出错时定位）。 */
  unsupportedSchema: number | null;
};

export type ContentOrderDoc = {
  schema: number;
  /** 文件里最后一次写入的时间戳原文；缺失为 null。 */
  updatedAt: string | null;
  /** 置顶键，按文件里的次序；仅 blog 支持。 */
  pinned: string[];
  /** 手工次序键，按文件里的次序；不含 pinned 里的键。 */
  order: string[];
  issues: ContentOrderIssues;
};

export const createContentOrderIssues = (): ContentOrderIssues => ({
  invalidDocument: false,
  invalidFields: [],
  invalidKeys: [],
  duplicateKeys: [],
  unknownFields: [],
  unknownKeys: [],
  unsupportedPinned: false,
  unsupportedSchema: null
});

export const createEmptyContentOrderDoc = (): ContentOrderDoc => ({
  schema: CONTENT_ORDER_SCHEMA_VERSION,
  updatedAt: null,
  pinned: [],
  order: [],
  issues: createContentOrderIssues()
});

export const hasContentOrderKeys = (doc: ContentOrderDoc | null | undefined): boolean =>
  Boolean(doc && (doc.pinned.length > 0 || doc.order.length > 0));

/**
 * 文档能否用于排序。
 *
 * 只有「整份文档不可信」的问题才算不可用，并与 `docs/content.md` 的承诺一致：
 * 坏 JSON / 非对象（`invalidDocument`）、`schema` 不是当前版本（`unsupportedSchema`）、
 * 顶层字段类型写错（`invalidFields`，例如 `order` 写成字符串）→ 忽略 `pinned`/`order`，回退日期序。
 *
 * 键级问题（`invalidKeys` / `duplicateKeys` / `unknownKeys` / `unknownFields`）只是局部自愈，
 * 文档仍可用：解析期已把坏键剔除，其余键照常生效。
 */
export const isContentOrderDocUsable = (doc: ContentOrderDoc | null | undefined): boolean =>
  Boolean(
    doc
    && !doc.issues.invalidDocument
    && doc.issues.unsupportedSchema === null
    && doc.issues.invalidFields.length === 0
  );

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const CONTENT_ORDER_DOC_FIELDS = ['schema', 'updatedAt', 'pinned', 'order'] as const;

const readKeyList = (
  value: unknown,
  field: 'pinned' | 'order',
  issues: ContentOrderIssues
): string[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    issues.invalidFields.push(field);
    return [];
  }

  const keys: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      issues.invalidKeys.push(typeof item === 'number' ? String(item) : typeof item);
      continue;
    }
    const key = item.trim();
    if (!key) {
      issues.invalidKeys.push('');
      continue;
    }
    keys.push(key);
  }
  return keys;
};

const dedupeKeys = (keys: readonly string[], issues: ContentOrderIssues): string[] => {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const key of keys) {
    if (seen.has(key)) {
      issues.duplicateKeys.push(key);
      continue;
    }
    seen.add(key);
    unique.push(key);
  }
  return unique;
};

/**
 * 解析 `_order.json` 原文；任何异常都不抛，坏文件返回空文档并标记 `issues.invalidDocument`。
 * `text` 为空串 / null 视为文件缺失（现状 = 日期序），不算坏文件。
 */
export const parseContentOrderDoc = (text: string | null | undefined): ContentOrderDoc => {
  const doc = createEmptyContentOrderDoc();
  const raw = typeof text === 'string' ? text.trim() : '';
  if (!raw) return doc;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    doc.issues.invalidDocument = true;
    return doc;
  }

  if (!isPlainObject(parsed)) {
    doc.issues.invalidDocument = true;
    return doc;
  }

  for (const field of Object.keys(parsed)) {
    if (!(CONTENT_ORDER_DOC_FIELDS as readonly string[]).includes(field)) {
      doc.issues.unknownFields.push(field);
    }
  }

  const rawSchema = parsed.schema;
  if (typeof rawSchema === 'number' && Number.isFinite(rawSchema)) {
    doc.schema = Math.trunc(rawSchema);
    if (doc.schema !== CONTENT_ORDER_SCHEMA_VERSION) {
      doc.issues.unsupportedSchema = doc.schema;
    }
  } else if (rawSchema !== undefined) {
    doc.issues.invalidFields.push('schema');
  }

  const rawUpdatedAt = parsed.updatedAt;
  if (typeof rawUpdatedAt === 'string' && rawUpdatedAt.trim()) {
    doc.updatedAt = rawUpdatedAt.trim();
  } else if (rawUpdatedAt !== undefined && rawUpdatedAt !== null) {
    doc.issues.invalidFields.push('updatedAt');
  }

  // pinned 优先：同一键同时出现在 order 里时按重复处理，避免两段都消费。
  doc.pinned = dedupeKeys(readKeyList(parsed.pinned, 'pinned', doc.issues), doc.issues);
  const pinnedSet = new Set(doc.pinned);
  const orderKeys = dedupeKeys(readKeyList(parsed.order, 'order', doc.issues), doc.issues);
  doc.order = orderKeys.filter((key) => {
    if (!pinnedSet.has(key)) return true;
    doc.issues.duplicateKeys.push(key);
    return false;
  });

  return doc;
};

/** 条目 / 展示单元的最小形状：只要求 `entryId` 与可能存在的稳定键字段。 */
export type ContentOrderEntryLike = {
  id: string;
  data: {
    versionGroup?: string | undefined;
    slug?: string | undefined;
  };
};

const normalizeOptionalKeyPart = (value: string | undefined): string => value?.trim() ?? '';

/**
 * 一个条目（或一个版本组成员）在 `_order.json` 里的键。
 *
 * 键必须与「展示单元」一致且稳定，取法与公开端稳定地址共用同一份实现：
 * - blog：`versionGroup` → 稳定 slug（`getBlogStableSlug`：`frontmatter.slug`，缺省回退 `entry.id` 压平）；
 * - projects：稳定 slug（非日期形式的 `frontmatter.slug`）→ `entry.id`（`getProjectOrderKey`）。
 *
 * 前缀（`versionGroup:` / `slug:` / `single:`）让手改文件时一眼看出键的来源，
 * 也避免 slug 与 entryId 恰好同名时撞键。
 */
export const resolveContentOrderKey = (
  entry: ContentOrderEntryLike,
  collection: ContentOrderCollection
): string => {
  if (collection === 'blog') {
    const versionGroup = normalizeOptionalKeyPart(entry.data.versionGroup);
    if (versionGroup) return `versionGroup:${versionGroup}`;
    const slug = getBlogStableSlug(entry);
    return slug ? `slug:${slug}` : `single:${entry.id}`;
  }

  return getProjectOrderKey(entry);
};

export type ContentOrderAccessor<T> = {
  /** 条目 → 展示单元键（同一版本组的成员必须返回同一个键）。 */
  key: (item: T) => string;
  /** 条目 → 排序用时间戳（毫秒）；缺省 0。同一键取成员里的最大值。 */
  time?: (item: T) => number;
  /** 该集合是否支持 `pinned`；projects 为 false。缺省 true。 */
  supportsPinned?: boolean;
};

export type ApplyContentOrderResult<T> = {
  /** 应用顺序后的条目：pinned → order → 未列按键内日期倒序补。 */
  ordered: T[];
  /** 当前全部展示单元键的目标次序。 */
  keys: string[];
  /** 生效的置顶键（只含当前存在的键，保持文件里的次序）。 */
  pinned: string[];
  /** 未出现在文档里的键，按结果次序。 */
  unlisted: string[];
  /** 解析期 + 应用期的自愈信息（`unknownKeys` 在这里补齐）。 */
  issues: ContentOrderIssues;
};

const mergeIssues = (
  base: ContentOrderIssues,
  patch: Partial<ContentOrderIssues>
): ContentOrderIssues => ({
  ...base,
  invalidFields: [...base.invalidFields, ...(patch.invalidFields ?? [])],
  invalidKeys: [...base.invalidKeys, ...(patch.invalidKeys ?? [])],
  duplicateKeys: [...new Set([...base.duplicateKeys, ...(patch.duplicateKeys ?? [])])],
  unknownFields: [...new Set([...base.unknownFields, ...(patch.unknownFields ?? [])])],
  unknownKeys: [...new Set([...(base.unknownKeys ?? []), ...(patch.unknownKeys ?? [])])],
  invalidDocument: base.invalidDocument || Boolean(patch.invalidDocument),
  unsupportedPinned: base.unsupportedPinned || Boolean(patch.unsupportedPinned),
  unsupportedSchema: patch.unsupportedSchema ?? base.unsupportedSchema
});

/**
 * 应用顺序表。
 *
 * - 同一展示单元键的条目保持输入相对次序并聚在一起（版本组在列表里不会被打散）；
 * - `pinned` 最前、保持 pinned 内次序；随后按 `order`；未列单元按组内最新日期倒序；
 * - 文档缺失（`doc` 为 null）或空表 = 现状（日期序）；
 * - 文档不可用（坏 JSON / `schema` 不匹配 / 字段类型错误，见 `isContentOrderDocUsable`）
 *   同样回退日期序，`issues` 原样带出，便于调用方提示；
 * - 未知键忽略并进 `issues.unknownKeys`（自愈）。
 */
export const applyContentOrder = <T>(
  items: readonly T[],
  doc: ContentOrderDoc | null,
  accessor: ContentOrderAccessor<T>
): ApplyContentOrderResult<T> => {
  const baseIssues = doc?.issues ?? createContentOrderIssues();
  // 不可用的文档当作「没有顺序表」：残留的 pinned/order 一律不生效，否则警告与文档承诺相反。
  const usableDoc = isContentOrderDocUsable(doc) ? doc : null;
  const groups = new Map<string, T[]>();
  const firstIndexByKey = new Map<string, number>();
  const timeByKey = new Map<string, number>();
  const timeOf = accessor.time ?? (() => 0);

  items.forEach((item, index) => {
    const key = accessor.key(item);
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(item);
      timeByKey.set(key, Math.max(timeByKey.get(key) ?? 0, timeOf(item)));
      return;
    }
    groups.set(key, [item]);
    firstIndexByKey.set(key, index);
    timeByKey.set(key, timeOf(item));
  });

  const existingKeys = new Set(groups.keys());
  const pinnedAllowed = accessor.supportsPinned !== false && usableDoc !== null && usableDoc.pinned.length > 0;
  const requestedPinned = usableDoc?.pinned ?? [];
  const unsupportedPinned = accessor.supportsPinned === false && requestedPinned.length > 0;

  const pinned = pinnedAllowed ? requestedPinned.filter((key) => existingKeys.has(key)) : [];
  const pinnedSet = new Set(pinned);
  const order = (usableDoc?.order ?? []).filter((key) => existingKeys.has(key) && !pinnedSet.has(key));
  const listedSet = new Set([...pinned, ...order]);

  const unknownKeys = Array.from(new Set(
    [...requestedPinned, ...(usableDoc?.order ?? [])].filter((key) => !existingKeys.has(key))
  ));

  const unlisted = Array.from(existingKeys)
    .filter((key) => !listedSet.has(key))
    .sort((left, right) => {
      const timeOrder = (timeByKey.get(right) ?? 0) - (timeByKey.get(left) ?? 0);
      if (timeOrder !== 0) return timeOrder;
      return (firstIndexByKey.get(left) ?? 0) - (firstIndexByKey.get(right) ?? 0);
    });

  const keys = [...pinned, ...order, ...unlisted];

  return {
    ordered: keys.flatMap((key) => groups.get(key) ?? []),
    keys,
    pinned,
    unlisted,
    issues: mergeIssues(baseIssues, {
      unknownKeys,
      ...(unsupportedPinned ? { unsupportedPinned: true } : {})
    })
  };
};

export type ContentOrderDateUnit = {
  key: string;
  /** 该展示单元的排序时间戳（毫秒）；同键取最新版本。 */
  time: number;
};

export type ComputeDateInsertOrderInput = {
  /** 当前 `_order.json`（可能为空表）。 */
  doc: ContentOrderDoc | null;
  /** 现有展示单元（**不含**新条目）。 */
  units: readonly ContentOrderDateUnit[];
  /** 新条目：键 + 日期。 */
  next: ContentOrderDateUnit;
  /** 该集合是否支持 `pinned`；projects 为 false。缺省 true。 */
  supportsPinned?: boolean;
};

export type ComputeDateInsertOrderResult = {
  /** 新的 `order` 数组：新键按日期插入，其它键相对次序不变。 */
  order: string[];
  /** 新键在非置顶次序里的落位（0-based；新键被置顶时为 -1）。 */
  index: number;
  /** 其它键的次序是否被改动：恒为 false（新建文章只增不改）。 */
  othersChanged: false;
  /** 原样带回的置顶键，便于调用方一次写全文档。 */
  pinned: string[];
};

/**
 * 新建条目「按日期算位」（ac-9 的纯函数，供新建流程复用）。
 *
 * 把新键插到「日期倒序该在的位置」，只往 `order` 里加一个键，其余键相对次序保持不动；
 * 新键恰好被置顶时不动 `order`（`index = -1`）。
 */
export const computeDateInsertOrder = ({
  doc,
  units,
  next,
  supportsPinned = true
}: ComputeDateInsertOrderInput): ComputeDateInsertOrderResult => {
  const resolved = applyContentOrder(
    units,
    doc,
    { key: (unit) => unit.key, time: (unit) => unit.time, supportsPinned }
  );

  if (resolved.pinned.includes(next.key)) {
    return { order: resolved.keys.filter((key) => !resolved.pinned.includes(key)), index: -1, othersChanged: false, pinned: resolved.pinned };
  }

  const nonPinned = resolved.keys.filter((key) => !resolved.pinned.includes(key));
  const unitByKey = new Map(units.map((unit) => [unit.key, unit] as const));
  const index = nonPinned.findIndex((key) => (unitByKey.get(key)?.time ?? 0) < next.time);
  const insertIndex = index === -1 ? nonPinned.length : index;
  const order = [...nonPinned];
  order.splice(insertIndex, 0, next.key);

  return { order, index: insertIndex, othersChanged: false, pinned: resolved.pinned };
};

/** 把文档序列化成写盘文本：2 空格缩进 + 末尾换行，字段次序固定（便于人读与 diff）。 */
export const serializeContentOrderDoc = (doc: {
  pinned?: readonly string[];
  order: readonly string[];
  updatedAt?: string | null;
  schema?: number;
}): string => {
  const payload: Record<string, unknown> = {
    schema: doc.schema ?? CONTENT_ORDER_SCHEMA_VERSION,
    ...(doc.updatedAt ? { updatedAt: doc.updatedAt } : {}),
    ...(doc.pinned && doc.pinned.length > 0 ? { pinned: [...doc.pinned] } : {}),
    order: [...doc.order]
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
};
