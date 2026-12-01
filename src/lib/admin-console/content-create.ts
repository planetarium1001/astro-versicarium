import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  contentSourceEntryIdToPublicEntryId,
  flattenEntryIdToSlug,
  slugifyEntryTitle
} from '../../utils/slug-rules';
import { buildAdminContentEntryEditorPayloadFromState } from './content-editor-payload';
import type { AdminBitsEditorValues, AdminBlogEditorValues } from './content-editor-payload';
import {
  buildBlogFrontmatterFromValues,
  loadBlogPublicSlugIndex,
  type AdminBlogFrontmatter,
  type AdminBlogPublicSlugIndex,
  parseAdminBlogEditorInput,
  validateBlogPublicSlug
} from './content-blog-frontmatter';
import { suggestAvailableBlogSlug } from '../blog-routing';
import { formatSiteNowDateTimeText } from './datetime-field';
import { resolveAutoTimeFields } from './content-write-plan';
import {
  applyAdminContentOrderChange,
  readAdminContentOrderState
} from './content-order-api';
import { isContentOrderCollection } from '../content-order';
import { parseBlogDateInput } from '../../utils/date-only';
import { isValidIanaTimeZone } from '../../utils/timezone';
import { getSiteTimezone } from '../../utils/site-timezone';
import { getEntryTimezoneError } from './date-field';
import type { AdminContentValidationIssue } from './content-entry-contract';
import {
  type AdminContentCreatableCollectionKey
} from './content-collections';
import {
  AdminContentEntryResolutionError,
  getAdminContentEntrySourcePathCandidates,
  loadAdminContentSourceState,
  toAdminContentRelativeProjectPath
} from './content-entry-source';
import {
  createAdminContentValidationIssue as createIssue
} from './content-entry-utils';
import { getAdminContentEntryEditHref } from './content-routes';
import {
  buildBitsFrontmatterFromValues,
  parseAdminDevlogEditorInput,
  parseAdminProjectsEditorInput
} from './content-write-plan';
import {
  computeDateInsertOrder,
  serializeContentOrderDoc,
  type ContentOrderDateUnit,
  type ContentOrderDoc
} from '../content-order';
import { patchMarkdownFrontmatter } from '../frontmatter';
import { isRecord } from '../is-record';

type AdminContentCreateBaseInput = {
  frontmatter: unknown;
};

type AdminBlogContentCreateInput = AdminContentCreateBaseInput & {
  collection: 'blog';
  entryId: string;
};

type AdminBitsContentCreateInput = AdminContentCreateBaseInput & {
  collection: 'bits';
};

type AdminTitleListContentCreateInput = AdminContentCreateBaseInput & {
  collection: 'projects' | 'devlog';
  entryId: string;
};

type AdminContentCreateInput =
  | AdminBlogContentCreateInput
  | AdminTitleListContentCreateInput
  | AdminBitsContentCreateInput;

type AdminContentCreatePlan = {
  collection: AdminContentCreatableCollectionKey;
  entryId: string;
  publicEntryId: string;
  defaultPublicSlug: string;
  sourcePath: string;
  relativePath: string;
  sourceText: string;
  editHref: string;
  issues: AdminContentValidationIssue[];
};

const EMPTY_MARKDOWN_SOURCE = '---\n---\n\n';
const BITS_CREATE_DATETIME_RE = /^(\d{4})-(0[1-9]|1[0-2])-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::00)?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/;

/**
 * 规范化创建用的 entryId：去 `.md` / 去 `/index` / 拒绝 `.` 与 `..`，并对每个路径段做一次 slug 化。
 * 客户端用 `buildContentEntryId` 生成 `YYYY-MM-DD-title`，但接口也可能被手工调用，
 * 带空格或特殊字符的文件名会破坏目录结构。`slugifyEntryTitle` 对已合规的 id 幂等。
 */
const normalizeCreateEntryId = (entryId: string): string => {
  const withoutExtension = entryId.trim().replace(/\\/g, '/').replace(/\.md$/i, '');
  const normalized = withoutExtension.endsWith('/index')
    ? withoutExtension.slice(0, -'/index'.length)
    : withoutExtension;
  if (!normalized || normalized.startsWith('/') || normalized.includes('//')) {
    throw new AdminContentEntryResolutionError('invalid-entry-id', `源文件路径不合法：${entryId}`);
  }

  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new AdminContentEntryResolutionError('invalid-entry-id', `源文件路径不合法：${entryId}`);
  }

  const slugified = segments.map((segment) => slugifyEntryTitle(segment));
  if (slugified.some((segment) => !segment)) {
    throw new AdminContentEntryResolutionError('invalid-entry-id', `源文件名不能为空（去掉标点后没有可用字符）：${entryId}`);
  }

  return slugified.join('/');
};

/** 新建时从编辑器字段袋搬进 frontmatter 的白名单（空串跳过，避免写空键）。 */
export const ADMIN_CONTENT_CREATE_FRONTMATTER_FIELDS = [
  'series',
  'seriesName',
  'seriesOrder',
  'versionGroup',
  'description',
  'tags',
  'badge',
  'slug',
  'project',
  'projectSlug',
  'subtitle',
  'type',
  'icon',
  'image',
  'kind'
] as const;

const readCreateText = (values: object, field: string): string => {
  const value = (values as Record<string, unknown>)[field];
  return typeof value === 'string' ? value.trim() : '';
};

/**
 * projects / devlog 新建时除标题与日期外的字段：从 parsed values 按白名单组装。
 * 修 D11（除 title/date 外的字段全丢）与 D13（devlog 不写 project 时条目落在集合根）。
 */
export const buildCreateFrontmatterWhitelist = (values: object): Record<string, string> => {
  const frontmatter: Record<string, string> = {};
  for (const field of ADMIN_CONTENT_CREATE_FRONTMATTER_FIELDS) {
    const text = readCreateText(values, field);
    if (text) frontmatter[field] = text;
  }
  return frontmatter;
};

const buildBlogCreateValues = (values: AdminBlogEditorValues): AdminBlogEditorValues => ({
  ...values,
  draft: true
});

const buildBitsCreateValues = (date: string): AdminBitsEditorValues => ({
  title: '',
  description: '',
  date,
  tagsText: '',
  draft: true,
  authorName: '',
  authorAvatar: '',
  imagesText: ''
});

const resolveBlogCreateFrontmatterSlug = ({
  publicEntryId,
  frontmatter,
  slugIndex
}: {
  publicEntryId: string;
  frontmatter: AdminBlogFrontmatter;
  slugIndex: AdminBlogPublicSlugIndex;
}): AdminBlogFrontmatter => {
  const explicitSlug = frontmatter.slug?.trim() || '';
  const defaultSlug = flattenEntryIdToSlug(contentSourceEntryIdToPublicEntryId(publicEntryId));
  const usedSlugs = new Set(slugIndex.usage.keys());
  if (explicitSlug && !usedSlugs.has(explicitSlug)) return frontmatter;
  if (!explicitSlug && !usedSlugs.has(defaultSlug)) return frontmatter;

  const timezoneText = typeof (frontmatter as { timezone?: unknown }).timezone === 'string'
    ? ((frontmatter as { timezone?: string }).timezone ?? '').trim()
    : '';
  const dateText = parseBlogDateInput(frontmatter.date, {
    timeZone: timezoneText || getSiteTimezone()
  })?.dateText ?? '';
  const baseSlug = explicitSlug || defaultSlug;
  return {
    ...frontmatter,
    slug: suggestAvailableBlogSlug({ slug: baseSlug, dateText, usedSlugs })
  };
};

const fileExists = async (filePath: string): Promise<boolean> => {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
};

const findExistingFile = async (filePaths: readonly string[]): Promise<string | null> => {
  for (const filePath of filePaths) {
    if (await fileExists(filePath)) return filePath;
  }
  return null;
};

const isValidCalendarDate = (year: string, month: string, day: string): boolean => {
  const normalized = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return normalized.getUTCFullYear() === Number(year)
    && normalized.getUTCMonth() + 1 === Number(month)
    && normalized.getUTCDate() === Number(day);
};

const normalizeBitsCreateOffset = (offset: string): string =>
  offset === 'Z' || offset.includes(':') ? offset : `${offset.slice(0, 3)}:${offset.slice(3)}`;

const parseBitsCreateDate = (
  frontmatter: unknown
): { entryId?: string; date?: string; issues: AdminContentValidationIssue[] } => {
  if (!isRecord(frontmatter)) {
    return { issues: [createIssue('frontmatter', 'frontmatter 必须是对象')] };
  }

  const input = typeof frontmatter.date === 'string' ? frontmatter.date.trim() : '';
  if (!input) {
    return { issues: [createIssue('date', 'bits.date 不能为空')] };
  }

  const match = BITS_CREATE_DATETIME_RE.exec(input);
  if (!match) {
    return { issues: [createIssue('date', 'bits.date 必须是带时区的 YYYY-MM-DDTHH:mm:ss±HH:mm 格式')] };
  }

  const [, year, month, day, hour, minute, offset] = match;
  if (!year || !month || !day || !hour || !minute || !offset || !isValidCalendarDate(year, month, day)) {
    return { issues: [createIssue('date', 'bits.date 不是合法日期时间')] };
  }

  return {
    entryId: `bits-${year}-${month}-${day}-${hour}${minute}`,
    date: `${year}-${month}-${day}T${hour}:${minute}:00${normalizeBitsCreateOffset(offset)}`,
    issues: []
  };
};

const assertUnsupportedCreateCollection = (collection: never): never => {
  throw new AdminContentEntryResolutionError('invalid-entry-id', `当前 collection 暂未实现新增：${String(collection)}`);
};

/**
 * 创建时写入 `createdAt` / `updateCount`（ac-17）：磁盘上还没有这个条目，按「创建」处理。
 * 作者已在提交值里显式写了这两个键时保留作者的值。
 */
const withCreatedTimeFields = (
  frontmatter: Record<string, unknown>
): Record<string, unknown> =>
  resolveAutoTimeFields({
    disk: null,
    next: { ...frontmatter },
    now: formatSiteNowDateTimeText()
  }).next;

const buildBlogContentCreatePlan = async (
  input: AdminBlogContentCreateInput
): Promise<AdminContentCreatePlan> => {
  const collection = input.collection;
  const entryId = normalizeCreateEntryId(input.entryId);
  const sourcePathCandidates = getAdminContentEntrySourcePathCandidates(collection, entryId);
  const [sourcePath] = sourcePathCandidates;
  if (!sourcePath) {
    throw new AdminContentEntryResolutionError('source-not-found', `未找到 content 源文件候选：${collection}/${entryId}`);
  }
  const relativePath = toAdminContentRelativeProjectPath(sourcePath);
  const publicEntryId = contentSourceEntryIdToPublicEntryId(entryId) || entryId;
  const defaultPublicSlug = flattenEntryIdToSlug(publicEntryId);

  const parsed = parseAdminBlogEditorInput(input.frontmatter);
  if (!parsed.values) {
    return {
      collection,
      entryId,
      publicEntryId,
      defaultPublicSlug,
      sourcePath,
      relativePath,
      sourceText: '',
      editHref: getAdminContentEntryEditHref(collection, entryId),
      issues: parsed.issues
    };
  }

  const next = buildBlogFrontmatterFromValues(buildBlogCreateValues(parsed.values));
  if (!next.frontmatter) {
    return {
      collection,
      entryId,
      publicEntryId,
      defaultPublicSlug,
      sourcePath,
      relativePath,
      sourceText: '',
      editHref: getAdminContentEntryEditHref(collection, entryId),
      issues: next.issues
    };
  }

  const existingSourcePath = await findExistingFile(sourcePathCandidates);
  if (existingSourcePath) {
    return {
      collection,
      entryId,
      publicEntryId,
      defaultPublicSlug,
      sourcePath,
      relativePath,
      sourceText: '',
      editHref: getAdminContentEntryEditHref(collection, entryId),
      issues: [createIssue(
        'entryId',
        `这个源文件已存在：${toAdminContentRelativeProjectPath(existingSourcePath)}（换一个标题，或改「源文件名」）`
      )]
    };
  }

  const slugIndex = await loadBlogPublicSlugIndex();
  const frontmatter = resolveBlogCreateFrontmatterSlug({
    publicEntryId,
    frontmatter: next.frontmatter,
    slugIndex
  });

  const slugIssues = await validateBlogPublicSlug({ publicEntryId }, frontmatter, {
    slugUsage: slugIndex.usage,
    versionGroupByEntryId: slugIndex.versionGroupByEntryId
  });
  if (slugIssues.length > 0) {
    return {
      collection,
      entryId,
      publicEntryId,
      defaultPublicSlug,
      sourcePath,
      relativePath,
      sourceText: '',
      editHref: getAdminContentEntryEditHref(collection, entryId),
      issues: slugIssues
    };
  }

  return {
    collection,
    entryId,
    publicEntryId,
    defaultPublicSlug,
    sourcePath,
    relativePath,
    sourceText: patchMarkdownFrontmatter(
      EMPTY_MARKDOWN_SOURCE,
      Object.entries(withCreatedTimeFields(frontmatter)).map(([key, value]) => ({
        path: [key],
        value,
        action: 'set' as const
      }))
    ),
    editHref: getAdminContentEntryEditHref(collection, entryId),
    issues: []
  };
};

const buildBitsContentCreatePlan = async (
  input: AdminBitsContentCreateInput
): Promise<AdminContentCreatePlan> => {
  const collection = input.collection;
  const parsedDate = parseBitsCreateDate(input.frontmatter);
  if (!parsedDate.entryId || !parsedDate.date) {
    return {
      collection,
      entryId: '',
      publicEntryId: '',
      defaultPublicSlug: '',
      sourcePath: '',
      relativePath: '',
      sourceText: '',
      editHref: '',
      issues: parsedDate.issues
    };
  }

  const entryId = parsedDate.entryId;
  const sourcePathCandidates = getAdminContentEntrySourcePathCandidates(collection, entryId);
  const [sourcePath] = sourcePathCandidates;
  if (!sourcePath) {
    throw new AdminContentEntryResolutionError('source-not-found', `未找到 content 源文件候选：${collection}/${entryId}`);
  }
  const relativePath = toAdminContentRelativeProjectPath(sourcePath);
  const publicEntryId = contentSourceEntryIdToPublicEntryId(entryId) || entryId;
  const defaultPublicSlug = flattenEntryIdToSlug(publicEntryId);
  const editHref = getAdminContentEntryEditHref(collection, entryId);

  const existingSourcePath = await findExistingFile(sourcePathCandidates);
  if (existingSourcePath) {
    return {
      collection,
      entryId,
      publicEntryId,
      defaultPublicSlug,
      sourcePath,
      relativePath,
      sourceText: '',
      editHref,
      issues: [createIssue(
        'entryId',
        `这个源文件已存在：${toAdminContentRelativeProjectPath(existingSourcePath)}（换一个标题，或改「源文件名」）`
      )]
    };
  }

  const next = buildBitsFrontmatterFromValues(buildBitsCreateValues(parsedDate.date));
  if (!next.frontmatter) {
    return {
      collection,
      entryId,
      publicEntryId,
      defaultPublicSlug,
      sourcePath,
      relativePath,
      sourceText: '',
      editHref,
      issues: next.issues
    };
  }

  return {
    collection,
    entryId,
    publicEntryId,
    defaultPublicSlug,
    sourcePath,
    relativePath,
    sourceText: patchMarkdownFrontmatter(
      EMPTY_MARKDOWN_SOURCE,
      Object.entries(withCreatedTimeFields(next.frontmatter)).map(([key, value]) => ({
        path: [key],
        value,
        action: 'set' as const
      }))
    ),
    editHref,
    issues: []
  };
};

/**
 * projects / devlog 都是列表型集合，创建计划结构一致，共用一份实现。
 *
 * 与 blog 的差别：这两类字段全部是普通文本，没有「按值推导」的规则，因此
 * 逐键白名单组装（空串跳过）即可；devlog 额外要求「必须选项目」，并把
 * `entryId` 收敛到 `<projectSlug>/` 目录下（否则条目会落在集合根）。
 */
const buildTitleListContentCreatePlan = async (
  input: AdminTitleListContentCreateInput
): Promise<AdminContentCreatePlan> => {
  const collection = input.collection;
  const parsed = collection === 'projects'
    ? parseAdminProjectsEditorInput(input.frontmatter)
    : parseAdminDevlogEditorInput(input.frontmatter);
  if (!parsed.values) {
    return {
      collection,
      entryId: '',
      publicEntryId: '',
      defaultPublicSlug: '',
      sourcePath: '',
      relativePath: '',
      sourceText: '',
      editHref: '',
      issues: parsed.issues
    };
  }

  const title = parsed.values.title.trim();
  if (!title) {
    return {
      collection,
      entryId: '',
      publicEntryId: '',
      defaultPublicSlug: '',
      sourcePath: '',
      relativePath: '',
      sourceText: '',
      editHref: '',
      issues: [createIssue('title', '标题不能为空')]
    };
  }

  const dateText = parsed.values.date.trim();

  // 新建也可以带条目时区覆盖；等于站点时区（或留空）时不写该键，与保存路径同一规则。
  // 先定生效时区再解析日期：带偏移的写法要按它回显，跨零点时才不会写出与输入不符的日期。
  const timezoneText = readCreateText(parsed.values, 'timezone');
  if (timezoneText && !isValidIanaTimeZone(timezoneText)) {
    return {
      collection,
      entryId: '',
      publicEntryId: '',
      defaultPublicSlug: '',
      sourcePath: '',
      relativePath: '',
      sourceText: '',
      editHref: '',
      issues: [createIssue('timezone', getEntryTimezoneError())]
    };
  }
  const timezone = timezoneText && timezoneText !== getSiteTimezone() ? timezoneText : '';
  const dateResult = parseBlogDateInput(dateText, { timeZone: timezone || getSiteTimezone() });
  if (!dateResult) {
    return {
      collection,
      entryId: '',
      publicEntryId: '',
      defaultPublicSlug: '',
      sourcePath: '',
      relativePath: '',
      sourceText: '',
      editHref: '',
      issues: [createIssue('date', '发布日期格式不对：可写 2026-11-09 或 2026-11-09 14:30')]
    };
  }

  const extraFrontmatter = buildCreateFrontmatterWhitelist(parsed.values);
  const projectSlug = collection === 'devlog'
    ? slugifyEntryTitle(readCreateText(parsed.values, 'projectSlug'))
    : '';

  if (collection === 'devlog' && !projectSlug) {
    // devlog 的目录与归属都由项目决定，没有项目就没有合法落点。
    return {
      collection,
      entryId: '',
      publicEntryId: '',
      defaultPublicSlug: '',
      sourcePath: '',
      relativePath: '',
      sourceText: '',
      editHref: '',
      issues: [createIssue('projectSlug', '开发日志必须选择所属项目')]
    };
  }

  let entryId = normalizeCreateEntryId(input.entryId);
  if (collection === 'devlog') {
    const [firstSegment] = entryId.split('/');
    if (firstSegment !== projectSlug) {
      entryId = `${projectSlug}/${entryId}`;
    }
  }

  const sourcePathCandidates = getAdminContentEntrySourcePathCandidates(collection, entryId);
  const [sourcePath] = sourcePathCandidates;
  if (!sourcePath) {
    throw new AdminContentEntryResolutionError('source-not-found', `未找到 content 源文件候选：${collection}/${entryId}`);
  }
  const relativePath = toAdminContentRelativeProjectPath(sourcePath);
  const publicEntryId = contentSourceEntryIdToPublicEntryId(entryId) || entryId;
  const defaultPublicSlug = flattenEntryIdToSlug(publicEntryId);
  const editHref = getAdminContentEntryEditHref(collection, entryId);

  const existingSourcePath = await findExistingFile(sourcePathCandidates);
  if (existingSourcePath) {
    return {
      collection,
      entryId,
      publicEntryId,
      defaultPublicSlug,
      sourcePath,
      relativePath,
      sourceText: '',
      editHref,
      issues: [createIssue(
        'entryId',
        `这个源文件已存在：${toAdminContentRelativeProjectPath(existingSourcePath)}（换一个标题，或改「源文件名」）`
      )]
    };
  }

  const frontmatter: Record<string, unknown> = {
    title,
    date: dateResult.dateText,
    draft: true,
    ...(timezone ? { timezone } : {}),
    ...extraFrontmatter
  };

  return {
    collection,
    entryId,
    publicEntryId,
    defaultPublicSlug,
    sourcePath,
    relativePath,
    sourceText: patchMarkdownFrontmatter(
      EMPTY_MARKDOWN_SOURCE,
      Object.entries(withCreatedTimeFields(frontmatter)).map(([key, value]) => ({
        path: [key],
        value,
        action: 'set' as const
      }))
    ),
    editHref,
    issues: []
  };
};

export const buildAdminContentCreatePlan = async (
  input: AdminContentCreateInput
): Promise<AdminContentCreatePlan> => {
  switch (input.collection) {
    case 'blog':
      return buildBlogContentCreatePlan(input);
    case 'projects':
    case 'devlog':
      return buildTitleListContentCreatePlan(input);
    case 'bits':
      return buildBitsContentCreatePlan(input);
    default:
      return assertUnsupportedCreateCollection(input);
  }
};

export const ensureAdminContentCreateParentDirectory = async (
  plan: Pick<AdminContentCreatePlan, 'sourcePath'>
): Promise<void> => {
  await mkdir(path.dirname(plan.sourcePath), { recursive: true });
};

export const readAdminContentCreatedEditorPayload = async (
  plan: Pick<AdminContentCreatePlan, 'collection' | 'entryId' | 'editHref'>
) => ({
  editHref: plan.editHref,
  payload: buildAdminContentEntryEditorPayloadFromState(
    await loadAdminContentSourceState(plan.collection, plan.entryId)
  )
});

/**
 * 新建条目后把新键「按日期算位」写进 `_order.json`（ac-9 的运行时接线）。
 *
 * 行为：
 * - 只在 blog / projects 生效；新条目已经落在现有表里（例如新版本进入已有版本组）时不写；
 * - 读当前顺序快照 → 找到新条目所在的展示单元键 → 按日期算出落位 → 走 order 端点的同一套校验与单文件事务；
 * - 顺序写失败**不影响**新建本身（调用方吞掉错误并记日志），下次保存排序时会自愈。
 */
export const applyAdminContentCreateOrderPosition = async ({
  collection,
  entryId,
  now
}: {
  collection: string;
  entryId: string;
  now?: Date;
}): Promise<{ key: string; index: number } | null> => {
  if (!isContentOrderCollection(collection)) return null;
  const state = await readAdminContentOrderState(collection);
  const unit = state.units.find((item) => item.entryIds.includes(entryId));
  if (!unit) return null;
  // 只认磁盘文档里显式写过的键：`state.order` 会把未列条目按日期补进来，
  // 但新条目本来就还没进表，必须按「文档里有没有这个键」判断，否则永远跳过。
  const listedKeys = [...(state.doc?.pinned ?? []), ...(state.doc?.order ?? [])];
  if (listedKeys.includes(unit.key)) return null;
  const others = state.units
    .filter((item) => item.key !== unit.key)
    .map((item) => ({ key: item.key, time: item.date }));
  const position = computeDateInsertOrder({
    doc: state.doc,
    units: others,
    next: { key: unit.key, time: unit.date },
    supportsPinned: collection === 'blog'
  });
  await applyAdminContentOrderChange({
    collection,
    operation: 'apply',
    revision: state.revision,
    pinned: position.pinned,
    pinnedProvided: true,
    order: position.order
  }, now ? { now } : {});
  return { key: unit.key, index: position.index };
};

export type CreateOrderPositionInput = {
  collection: 'blog' | 'projects';
  /** 新条目（或版本组）在 `_order.json` 里的展示单元键（`resolveContentOrderKey` 的结果）。 */
  entryKey: string;
  /** 新条目的发布日期（`YYYY-MM-DD`）；只用于「按日期算位」。 */
  dateText: string;
  /** 当前 `_order.json`（缺失传 null）。 */
  doc: ContentOrderDoc | null;
  /** 现有展示单元（**不含**新条目）。 */
  units: readonly ContentOrderDateUnit[];
  /** 写入时间戳；测试可传固定值。 */
  now?: Date;
  /** 该集合是否支持 `pinned`；缺省按集合决定（blog true / projects false）。 */
  supportsPinned?: boolean;
};

export type CreateOrderPosition = {
  collection: 'blog' | 'projects';
  key: string;
  order: string[];
  pinned: string[];
  /** 新键在非置顶次序里的落位（0-based；被置顶时为 -1）。 */
  index: number;
  /** 恒为 false：新建只往 `order` 里加一个键，不动其它键。 */
  othersChanged: false;
  /** 可直接写盘的 `_order.json` 文本。 */
  payload: string;
};

/** 日期文本 → 排序时间戳（UTC 零点；只用于相对比较，不参与展示）。 */
export const getCreateOrderTimestamp = (dateText: string): number => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(dateText.trim());
  if (!match) return Number.NaN;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

/**
 * 新建条目「按日期算位」（ac-9）：
 * 把新键插到日期倒序该在的位置，只往 `order` 里加一个键，其它键相对次序不变；
 * 新键恰好被置顶时不动 `order`。返回可直接写盘的文本，调用方只负责一次单文件事务。
 */
export const planCreateOrderPosition = ({
  collection,
  entryKey,
  dateText,
  doc,
  units,
  now = new Date(),
  supportsPinned
}: CreateOrderPositionInput): CreateOrderPosition => {
  const result = computeDateInsertOrder({
    doc,
    units,
    next: { key: entryKey, time: getCreateOrderTimestamp(dateText) },
    supportsPinned: supportsPinned ?? collection === 'blog'
  });

  return {
    collection,
    key: entryKey,
    order: result.order,
    pinned: result.pinned,
    index: result.index,
    othersChanged: false,
    payload: serializeContentOrderDoc({
      pinned: result.pinned,
      order: result.order,
      updatedAt: now.toISOString()
    })
  };
};
