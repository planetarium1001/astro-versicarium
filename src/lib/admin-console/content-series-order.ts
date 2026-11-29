/**
 * 内容系列「系列之间」次序的独立模型（`content/blog/_series-order.json`）。
 *
 * 为什么单独一个文件（不扩 `_order.json`）：
 * - `_order.json` 的键是「展示单元」（`versionGroup:` / `slug:` / `single:`），序列化器只写
 *   `schema` / `updatedAt` / `pinned` / `order` 四个字段，任何「加字段」方案都会在下一次
 *   apply / reset / 置顶 / 新建文章时被静默抹掉；
 * - 两套排序的读者也不同：`_order.json` 决定公开端与列表的文章次序，系列次序只决定后台
 *   「内容系列」段的系列条先后（公开端今天没有跨系列清单页）；
 * - 独立文件 = 零迁移、可整体回滚（删文件即回到「成员首次出现序」）、不改变既有并发令牌。
 *
 * 契约：
 * - 文件形如 `{ "schema": 1, "updatedAt": "<iso>", "series": ["slug-a", "slug-b"] }`；
 * - 缺失 / 空 / 损坏 = 现状（成员首次出现序）：不算错误，但把原因放进 `issues`，页面可见提示；
 * - 自愈：文件里引用已删除系列 → 过滤并进 `issues.unknownSlugs`；现存但未列出的系列稳定追加末尾
 *   （进 `issues.appendedSlugs`）；**读取永不写盘**，只有作者显式保存才写；
 * - 保存提交的必须是「现存系列的全排列」：缺 / 多 / 重复一律 400，绝不写坏文件；
 * - 并发令牌 `revision` = 现存系列集合 + 磁盘文件里的原始系列次序的指纹：
 *   任何会让读者看到的系列次序改变的外部编辑都会让它变化，从而把「静默覆盖」变成可恢复的 409。
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { CONTENT_ROOT } from '../../../site.config.mjs';
import { getProjectRoot } from '../project-root';
import { persistAdminFileTransaction } from './admin-api';
import {
  formatAdminContentOrderTimestamp
} from './content-order-api';
import {
  listAdminCollectionSourceFiles,
  readAdminSourceFrontmatterRecord
} from './content-entry-source';
import { normalizeOptionalText } from './content-entry-utils';

/**
 * 系列次序的纯函数（`applySeriesOrderToGroups`）刻意定义在 `content-series.ts`：
 * 那个文件是客户端安全模块（`browser bundle` 会经 `content-membership.ts` 引入它），而本文件
 * 依赖 `node:crypto` / `node:fs` / `node:path`。这里只做 re-export，让「系列次序」的契约函数名
 * 仍然可以只从本模块取到，同时不把 Node 内置模块带进客户端。
 */
export { applySeriesOrderToGroups } from './content-series';
export type {
  AdminContentSeriesGroup,
  AdminContentSeriesGroupSource,
  AdminContentSeriesOrderApplyIssues,
  AdminContentSeriesOrderApplyResult
} from './content-series';

export const SERIES_ORDER_SCHEMA_VERSION = 1;

/** 顺序表文件名：`_` 前缀让内容 loader 忽略它（与 `_order.json` 同一约定）。 */
export const SERIES_ORDER_FILE_NAME = '_series-order.json';

/** 系列次序只属于 blog 集合：projects / bits / devlog 没有「内容系列」。 */
export const ADMIN_CONTENT_SERIES_ORDER_COLLECTION = 'blog' as const;
export type AdminContentSeriesOrderCollection = typeof ADMIN_CONTENT_SERIES_ORDER_COLLECTION;

const SERIES_ORDER_DOC_FIELDS = ['schema', 'updatedAt', 'series'] as const;

export type AdminContentSeriesOrderIssues = {
  /** 文档不可解析（坏 JSON / 非对象），已整体丢弃并回退「成员首次出现序」。 */
  invalidDocument: boolean;
  /** 顶层字段类型不对（例如 `series` 不是数组），已忽略该字段。 */
  invalidFields: string[];
  /** 列表里的非字符串或空系列标识，已忽略。 */
  invalidSlugs: string[];
  /** 重复出现的系列标识，只保留首次出现。 */
  duplicateSlugs: string[];
  /** 未识别的顶层字段，已忽略。 */
  unknownFields: string[];
  /** `schema` 不是当前版本时的原值（保留可读，便于手改出错时定位）。 */
  unsupportedSchema: number | null;
  /** 引用了当前没有任何条目使用的系列（自愈：过滤，不进权威次序）。 */
  unknownSlugs: string[];
  /** 当前存在但文件未列出的系列（自愈：稳定追加到权威次序末尾，不自动写盘）。 */
  appendedSlugs: string[];
};

export type AdminContentSeriesOrderDoc = {
  schema: number;
  /** 文件里最后一次写入的时间戳原文；缺失为 null。 */
  updatedAt: string | null;
  /** 文件里的系列次序原文（已去重、去空，但未与现存系列比对）。 */
  series: string[];
  issues: AdminContentSeriesOrderIssues;
};

export const createAdminContentSeriesOrderIssues = (): AdminContentSeriesOrderIssues => ({
  invalidDocument: false,
  invalidFields: [],
  invalidSlugs: [],
  duplicateSlugs: [],
  unknownFields: [],
  unsupportedSchema: null,
  unknownSlugs: [],
  appendedSlugs: []
});

export const createEmptyAdminContentSeriesOrderDoc = (): AdminContentSeriesOrderDoc => ({
  schema: SERIES_ORDER_SCHEMA_VERSION,
  updatedAt: null,
  series: [],
  issues: createAdminContentSeriesOrderIssues()
});

/** 系列 slug 的唯一空值口径：缺省、空白、纯空白一律视为「不在任何系列」。 */
export const normalizeAdminSeriesSlug = (value: string | null | undefined): string =>
  typeof value === 'string' ? value.trim() : '';

/**
 * 现存系列集合的规范化：去空、去重、保持入参次序。
 * 页面（由条目派生）与写入侧（由 frontmatter 扫描派生）都走这一步，避免两处口径分叉。
 */
export const collectAdminContentSeriesSlugs = (
  values: Iterable<string | null | undefined>
): string[] => {
  const seen = new Set<string>();
  const slugs: string[] = [];
  for (const value of values) {
    const slug = normalizeAdminSeriesSlug(value);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    slugs.push(slug);
  }
  return slugs;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readSeriesSlugList = (
  value: unknown,
  issues: AdminContentSeriesOrderIssues
): string[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    issues.invalidFields.push('series');
    return [];
  }

  const seen = new Set<string>();
  const slugs: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      issues.invalidSlugs.push(typeof item === 'number' ? String(item) : typeof item);
      continue;
    }
    const slug = item.trim();
    if (!slug) {
      issues.invalidSlugs.push('');
      continue;
    }
    if (seen.has(slug)) {
      issues.duplicateSlugs.push(slug);
      continue;
    }
    seen.add(slug);
    slugs.push(slug);
  }
  return slugs;
};

/**
 * 解析 `_series-order.json` 原文；任何异常都不抛，坏文件返回空文档并标记 `issues.invalidDocument`。
 * `text` 为空串 / null 视为文件缺失（现状 = 成员首次出现序），不算坏文件。
 */
export const normalizeSeriesOrderDoc = (text: string | null | undefined): AdminContentSeriesOrderDoc => {
  const doc = createEmptyAdminContentSeriesOrderDoc();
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
    if (!(SERIES_ORDER_DOC_FIELDS as readonly string[]).includes(field)) {
      doc.issues.unknownFields.push(field);
    }
  }

  const rawSchema = parsed.schema;
  if (typeof rawSchema === 'number' && Number.isFinite(rawSchema)) {
    doc.schema = Math.trunc(rawSchema);
    if (doc.schema !== SERIES_ORDER_SCHEMA_VERSION) {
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

  doc.series = readSeriesSlugList(parsed.series, doc.issues);
  return doc;
};

/** 把文档序列化成写盘文本：2 空格缩进 + 末尾换行，字段次序固定（便于人读与 diff）。 */
export const serializeSeriesOrderDoc = (doc: {
  series: readonly string[];
  updatedAt?: string | null;
  schema?: number;
}): string => {
  const payload: Record<string, unknown> = {
    schema: doc.schema ?? SERIES_ORDER_SCHEMA_VERSION,
    ...(doc.updatedAt ? { updatedAt: doc.updatedAt } : {}),
    series: [...doc.series]
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
};

/** 现存系列集合的稳定指纹：排序后参与 revision，页面与写入侧的扫描次序差异不会造成假冲突。 */
const canonicalExistingSlugs = (existingSlugs: readonly string[]): string[] =>
  collectAdminContentSeriesSlugs(existingSlugs).sort((left, right) => left.localeCompare(right, 'en'));

/**
 * 组指纹：现存系列集合 + **磁盘文件里的原始次序**。
 *
 * 刻意不用「自愈后的权威次序」：未列出的系列按什么次序追加是调用方的扫描次序（页面条目序 /
 * 写入侧文件序），两者不保证一致；用文件原始值才能让 SSR 与写入侧算出同一个令牌。
 * 而任何会让读者看到的次序改变（文件编辑、系列增删）都会改变它。
 */
export const buildAdminContentSeriesOrderRevision = ({
  existingSlugs,
  fileSeries
}: {
  existingSlugs: readonly string[];
  fileSeries: readonly string[];
}): string => {
  const canonical = JSON.stringify({
    v: 1,
    collection: ADMIN_CONTENT_SERIES_ORDER_COLLECTION,
    existing: canonicalExistingSlugs(existingSlugs),
    file: collectAdminContentSeriesSlugs(fileSeries)
  });
  return createHash('sha256').update(canonical).digest('hex');
};

export type AdminContentSeriesOrderResolution = {
  /** 权威系列次序：文件次序过滤失效 slug 之后，按 `existingSlugs` 次序稳定追加未列出的系列。 */
  series: string[];
  /** 解析期 + 应用期的自愈信息（`unknownSlugs` / `appendedSlugs` 在这里补齐）。 */
  issues: AdminContentSeriesOrderIssues;
  revision: string;
};

/**
 * 把文档解析结果应用到「当前现存系列集合」上（纯函数，不读文件）。
 *
 * - 文件次序里只保留现存系列，失效 slug 进 `issues.unknownSlugs`；
 * - 现存但未列出的系列按 `existingSlugs` 的次序追加到末尾（进 `issues.appendedSlugs`）；
 * - `revision` 与文档原文、现存集合严格对应，SSR 与写入侧对同一份磁盘状态算出同一个值。
 */
export const resolveAdminContentSeriesOrder = (
  doc: AdminContentSeriesOrderDoc,
  existingSlugs: readonly string[]
): AdminContentSeriesOrderResolution => {
  const existing = collectAdminContentSeriesSlugs(existingSlugs);
  const existingSet = new Set(existing);
  const used = new Set<string>();
  const series: string[] = [];
  const unknownSlugs: string[] = [];

  for (const slug of doc.series) {
    if (!existingSet.has(slug)) {
      unknownSlugs.push(slug);
      continue;
    }
    if (used.has(slug)) continue;
    used.add(slug);
    series.push(slug);
  }

  const appendedSlugs = existing.filter((slug) => !used.has(slug));
  series.push(...appendedSlugs);

  return {
    series,
    issues: {
      ...doc.issues,
      duplicateSlugs: [...doc.issues.duplicateSlugs],
      unknownSlugs: Array.from(new Set(unknownSlugs)),
      appendedSlugs
    },
    revision: buildAdminContentSeriesOrderRevision({
      existingSlugs: existing,
      fileSeries: doc.series
    })
  };
};

export type AdminContentSeriesOrderDocFileRead = {
  doc: AdminContentSeriesOrderDoc;
  /** `missing` = 文件不存在（现状 = 成员首次出现序）；`invalid` = 文件存在但不可用（回退现状）。 */
  status: 'ok' | 'missing' | 'invalid';
  relativePath: string;
  /** 坏文件的可读提示；`ok` / `missing` 为 null。 */
  problem: string | null;
};

/** 同一个坏文件只在进程内提示一次，避免每次列表渲染刷屏。 */
const warnedSeriesOrderDocPaths = new Set<string>();

const getSeriesOrderCollectionRoot = (projectRoot: string): string =>
  path.join(projectRoot, CONTENT_ROOT, ADMIN_CONTENT_SERIES_ORDER_COLLECTION);

export const getAdminContentSeriesOrderFilePath = (
  projectRoot: string = getProjectRoot()
): string => path.join(getSeriesOrderCollectionRoot(projectRoot), SERIES_ORDER_FILE_NAME);

const describeSeriesOrderDocProblem = (doc: AdminContentSeriesOrderDoc): string | null => {
  if (doc.issues.invalidDocument) return '内容不是合法 JSON 对象';
  if (doc.issues.unsupportedSchema !== null) {
    return `schema ${doc.issues.unsupportedSchema} 不是当前版本 ${SERIES_ORDER_SCHEMA_VERSION}`;
  }
  if (doc.issues.invalidFields.length > 0) {
    return `字段类型无效：${doc.issues.invalidFields.join('、')}`;
  }
  if (doc.issues.invalidSlugs.length > 0) {
    return '存在非字符串或空系列标识';
  }
  return null;
};

const toProjectRelativePath = (projectRoot: string, filePath: string): string =>
  path.relative(projectRoot, filePath).replace(/\\/g, '/');

/**
 * 读取系列次序表 `content/blog/_series-order.json`。
 *
 * 缺失 = 现状（成员首次出现序），坏文件也回退现状，但会给出 `problem` 并在控制台提示一次；
 * 页面数据、写入侧与测试都走这里，不各自拼路径。
 */
export const readAdminContentSeriesOrderDocFile = async (
  projectRoot: string = getProjectRoot()
): Promise<AdminContentSeriesOrderDocFileRead> => {
  const filePath = getAdminContentSeriesOrderFilePath(projectRoot);
  const relativePath = toProjectRelativePath(projectRoot, filePath);

  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch {
    return {
      doc: createEmptyAdminContentSeriesOrderDoc(),
      status: 'missing',
      relativePath,
      problem: null
    };
  }

  const doc = normalizeSeriesOrderDoc(text);
  const problem = describeSeriesOrderDocProblem(doc);
  if (!problem) return { doc, status: 'ok', relativePath, problem: null };

  if (!warnedSeriesOrderDocPaths.has(filePath)) {
    warnedSeriesOrderDocPaths.add(filePath);
    console.warn(
      `[astro-whono] ${relativePath} 无法解析（${problem}）；已回退为内容系列首次出现的次序。修好或删除该文件即可。`
    );
  }
  return { doc, status: 'invalid', relativePath, problem };
};

/**
 * 现存系列集合（写入侧口径）：扫描 `content/blog` 源文件的 frontmatter.series。
 *
 * 与页面数据（`getAdminContentConsolePageData` 的条目）同一条口径：trim 后非空即为该系列成员；
 * 版本组的多个版本共享同一系列，去重后只算一个系列。
 */
export const listAdminContentSeriesSlugs = async (): Promise<string[]> => {
  const files = await listAdminCollectionSourceFiles(ADMIN_CONTENT_SERIES_ORDER_COLLECTION);
  const records = await Promise.all(files.map(async (filePath) => {
    const frontmatter = await readAdminSourceFrontmatterRecord(filePath);
    return normalizeOptionalText(frontmatter.series);
  }));
  return collectAdminContentSeriesSlugs(records);
};

export type AdminContentSeriesOrderState = {
  revision: string;
  /** 权威系列次序（现存系列的全排列）：文件次序过滤失效后 + 未列出的现存系列按扫描次序追加。 */
  series: string[];
  /** 现存系列 slug（去重，按内容源扫描次序）。 */
  existingSlugs: string[];
  doc: AdminContentSeriesOrderDoc;
  status: AdminContentSeriesOrderDocFileRead['status'];
  relativePath: string;
  problem: string | null;
  issues: AdminContentSeriesOrderIssues;
};

/** 读取「磁盘状态 + 现存系列」的完整快照：写入侧校验、409 冲突载荷与测试都消费它。 */
export const readAdminContentSeriesOrderState = async (): Promise<AdminContentSeriesOrderState> => {
  const [{ doc, status, relativePath, problem }, existingSlugs] = await Promise.all([
    readAdminContentSeriesOrderDocFile(),
    listAdminContentSeriesSlugs()
  ]);
  const resolved = resolveAdminContentSeriesOrder(doc, existingSlugs);

  return {
    revision: resolved.revision,
    series: resolved.series,
    existingSlugs,
    doc,
    status,
    relativePath,
    problem,
    issues: resolved.issues
  };
};

/**
 * 把结构化 issues 翻译成页面可见的中文提示（数据层唯一允许拼文案的地方，见 handoff 说明）。
 *
 * 只输出「作者需要知道且能行动」的条目：坏文件 / 版本不符 / 失效系列；
 * `appendedSlugs` 是正常自愈（新系列追加末尾），不当作错误提示。
 */
export const describeAdminContentSeriesOrderIssues = (
  issues: AdminContentSeriesOrderIssues,
  problem: string | null = null
): string[] => {
  const messages: string[] = [];
  if (problem) {
    messages.push(`系列次序文件无法解析（${problem}），已回退为系列首次出现的次序；修好或删除该文件即可。`);
  } else if (issues.invalidDocument) {
    messages.push('系列次序文件不是合法 JSON，已回退为系列首次出现的次序；修好或删除该文件即可。');
  }
  if (!problem && issues.invalidFields.length > 0) {
    messages.push(`系列次序文件的字段类型无效：${issues.invalidFields.join('、')}，已忽略这些字段。`);
  }
  if (!problem && issues.invalidSlugs.length > 0) {
    messages.push('系列次序文件里有非字符串或空的系列标识，已忽略。');
  }
  if (issues.duplicateSlugs.length > 0) {
    messages.push(`系列次序文件里有重复系列标识：${issues.duplicateSlugs.join('、')}，只保留首次出现。`);
  }
  if (issues.unknownFields.length > 0) {
    messages.push(`系列次序文件里未识别的字段：${issues.unknownFields.join('、')}，已忽略。`);
  }
  if (issues.unsupportedSchema !== null && !problem) {
    messages.push(
      `系列次序文件的 schema ${issues.unsupportedSchema} 不是当前版本 ${SERIES_ORDER_SCHEMA_VERSION}，已按当前版本读取。`
    );
  }
  if (issues.unknownSlugs.length > 0) {
    messages.push(
      `系列次序文件引用了不存在的系列：${issues.unknownSlugs.join('、')}，已忽略；下次保存会从文件里清除。`
    );
  }
  return messages;
};

export class AdminContentSeriesOrderConflictError extends Error {
  state: AdminContentSeriesOrderState;

  constructor(state: AdminContentSeriesOrderState) {
    super('Admin content series order revision conflict');
    this.name = 'AdminContentSeriesOrderConflictError';
    this.state = state;
  }
}

export class AdminContentSeriesOrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdminContentSeriesOrderValidationError';
  }
}

export type AdminContentSeriesOrderRequest = {
  collection: AdminContentSeriesOrderCollection;
  revision: string;
  /** 提交的完整系列次序（现存系列的全排列）。 */
  series: string[];
};

const readSubmittedSlugList = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null;
  const slugs: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) return null;
    slugs.push(item.trim());
  }
  return slugs;
};

/** 请求体结构校验（HTTP 层用 400；业务校验在 `applyAdminContentSeriesOrderChange` 里）。 */
export const parseAdminContentSeriesOrderRequest = (
  body: unknown
): { request?: AdminContentSeriesOrderRequest; errors: string[] } => {
  if (!isPlainObject(body)) return { errors: ['请求体必须是 JSON 对象'] };

  const errors: string[] = [];
  const rawCollection = body.collection;
  if (rawCollection === undefined) {
    errors.push('请求体缺少 collection');
  } else if (rawCollection !== ADMIN_CONTENT_SERIES_ORDER_COLLECTION) {
    errors.push(`系列间排序只支持 blog 集合，收到：${String(rawCollection)}`);
  }

  const rawRevision = body.revision;
  if (typeof rawRevision !== 'string' || !rawRevision.trim()) {
    errors.push('请求体缺少 revision');
  }

  const series = readSubmittedSlugList(body.series);
  if (body.series === undefined) {
    errors.push('请求体缺少 series');
  } else if (series === null) {
    errors.push('请求体 series 必须是非空字符串数组');
  }

  if (errors.length > 0 || series === null) return { errors };

  return {
    request: {
      collection: ADMIN_CONTENT_SERIES_ORDER_COLLECTION,
      revision: (rawRevision as string).trim(),
      series
    },
    errors
  };
};

const countSlugs = (slugs: readonly string[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const slug of slugs) counts.set(slug, (counts.get(slug) ?? 0) + 1);
  return counts;
};

const describeSlugDiff = (current: readonly string[], submitted: readonly string[]): string => {
  const currentCounts = countSlugs(current);
  const submittedCounts = countSlugs(submitted);
  const missing = current.filter((slug) => {
    const remaining = submittedCounts.get(slug) ?? 0;
    if (remaining <= 0) return true;
    submittedCounts.set(slug, remaining - 1);
    return false;
  });
  const extra = submitted.filter((slug) => {
    const remaining = currentCounts.get(slug) ?? 0;
    if (remaining <= 0) return true;
    currentCounts.set(slug, remaining - 1);
    return false;
  });

  const parts: string[] = [];
  if (missing.length > 0) parts.push(`缺少 ${missing.join('、')}`);
  if (extra.length > 0) parts.push(`多出 ${extra.join('、')}`);
  return parts.join('、');
};

/**
 * 提交的系列次序必须恰好是现存系列的全排列：缺 / 多 / 重复一律拒绝。
 * 这样「系列次序文件」永远不会出现坏 slug 或漏掉现存系列（自愈只在读取侧发生）。
 */
const assertSubmittedSeriesOrder = (
  existingSlugs: readonly string[],
  submitted: readonly string[]
): string[] => {
  const duplicated = submitted.filter((slug, index) => submitted.indexOf(slug) !== index);
  if (duplicated.length > 0) {
    throw new AdminContentSeriesOrderValidationError(
      `系列次序里有重复标识：${Array.from(new Set(duplicated)).join('、')}`
    );
  }

  const diff = describeSlugDiff(existingSlugs, submitted);
  if (diff) {
    throw new AdminContentSeriesOrderValidationError(
      `提交的系列次序与当前系列不一致：${diff}，请刷新后重试`
    );
  }

  return [...submitted];
};

const sameSlugList = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((slug, index) => slug === right[index]);

export type AdminContentSeriesOrderChangeResult = {
  collection: AdminContentSeriesOrderCollection;
  /** 写盘后的新 revision（无变化时原样带回旧 revision）。 */
  revision: string;
  series: string[];
  changed: boolean;
  written: string[];
  /** 写盘之后仍然存在的自愈提示（失效系列已被过滤，通常为空）。 */
  issues: string[];
};

export type AdminContentSeriesOrderChangeOptions = {
  /** 只算不写（`?dryRun=1`）。 */
  dryRun?: boolean;
  /** 「此刻」（站点时区时间戳来源），测试注入固定值。 */
  now?: Date;
};

/**
 * 保存系列间次序：校验 revision → 校验全排列 → 单文件事务写盘（`persistAdminFileTransaction`）。
 * 冲突（revision 不匹配）抛 `AdminContentSeriesOrderConflictError`，不写任何文件。
 */
export const applyAdminContentSeriesOrderChange = async (
  request: AdminContentSeriesOrderRequest,
  options: AdminContentSeriesOrderChangeOptions = {}
): Promise<AdminContentSeriesOrderChangeResult> => {
  const state = await readAdminContentSeriesOrderState();
  if (state.revision !== request.revision) {
    throw new AdminContentSeriesOrderConflictError(state);
  }

  const nextSeries = assertSubmittedSeriesOrder(state.existingSlugs, request.series);
  // 只在「磁盘文件与提交次序不同」时写盘：重复保存同一份次序不产生无意义的 diff。
  const changed = !sameSlugList(state.doc.series, nextSeries);
  const nextRevision = buildAdminContentSeriesOrderRevision({
    existingSlugs: state.existingSlugs,
    fileSeries: nextSeries
  });

  /** 最终写盘之后（或无需写盘时）的自愈提示：按目标文档重新解析，不把旧文件的失效 slug 带回来。 */
  const resultIssues = describeAdminContentSeriesOrderIssues(
    resolveAdminContentSeriesOrder({ ...state.doc, series: nextSeries }, state.existingSlugs).issues
  );

  const resolveResult = (revision: string, written: string[]): AdminContentSeriesOrderChangeResult => ({
    collection: ADMIN_CONTENT_SERIES_ORDER_COLLECTION,
    revision,
    series: nextSeries,
    changed,
    written,
    issues: resultIssues
  });

  if (!changed) return resolveResult(state.revision, []);

  const filePath = getAdminContentSeriesOrderFilePath();
  if (options.dryRun) {
    return resolveResult(nextRevision, [toProjectRelativePath(getProjectRoot(), filePath)]);
  }

  const content = serializeSeriesOrderDoc({
    schema: SERIES_ORDER_SCHEMA_VERSION,
    updatedAt: formatAdminContentOrderTimestamp(options.now ?? new Date()),
    series: nextSeries
  });

  await persistAdminFileTransaction([
    {
      id: 'series-order',
      filePath,
      content
    }
  ], {
    beforeWrite: async () => {
      const latest = await readAdminContentSeriesOrderState();
      if (latest.revision !== request.revision) {
        throw new AdminContentSeriesOrderConflictError(latest);
      }
    }
  });

  return resolveResult(nextRevision, [toProjectRelativePath(getProjectRoot(), filePath)]);
};
