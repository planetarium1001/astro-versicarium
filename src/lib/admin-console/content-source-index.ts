import { readFile, stat } from 'node:fs/promises';
import { deriveMarkdownText, truncateText } from '../../utils/excerpt';
import {
  buildSearchHaystack,
  formatDateTimeInTimeZone,
  formatISODateInTimeZone
} from '../../utils/format';
import { parseContentDateInput, type ParsedContentDate } from '../../utils/date-only';
import { getSiteTimezone } from '../../utils/site-timezone';
import {
  contentSourceEntryIdToPublicEntryId,
  flattenEntryIdToSlug
} from '../../utils/slug-rules';
import {
  buildPublishedBitsHrefMap,
  type BitPublicOrderItem
} from '../bits-public-routing';
import { stripTrailingLinks } from '../trailing-links';
import {
  ADMIN_CONTENT_COLLECTIONS,
  type AdminContentCollectionKey
} from './content-routes';
import {
  getAdminContentReadOnlyReason,
  listAdminCollectionSourceFiles,
  readAdminSourceFrontmatterRecord,
  resolveAdminContentEntryIdFromSourcePath,
  toAdminContentRelativeProjectPath
} from './content-entry-source';
import {
  parseMarkdownFrontmatterDocument,
  splitMarkdownFrontmatter
} from '../frontmatter';
import { getStringArray } from './content-editor-payload';
import { resolveEntryTimeZone } from './date-field';
import { normalizeOptionalText } from './content-entry-utils';
import { compareByNullableDateDesc } from './content-shared';
import {
  buildAdminContentSeriesBadges,
  compareAdminContentVersions,
  resolveAdminContentProjectVersionStates,
  resolveAdminContentVersionGroupStates
} from './content-series';
import { isDateFormProjectSlug } from '../project-routing';
import { isRecord } from '../is-record';
import {
  applyContentOrder,
  hasContentOrderKeys,
  resolveContentOrderKey,
  type ContentOrderAccessor
} from '../content-order';
import { readContentOrderDocFile } from '../content-entry-files';

// Admin Content 列表跟随 src/content.config.ts 当前 glob 边界：仅索引 .md。
const ADMIN_CONTENT_SOURCE_INDEX_EXT_RE = /\.md$/i;
// 故意不与公开模块共享：Admin 与公开搜索语义未来可能分化。
const MAX_SEARCH_INDEX_TEXT = 600;
const BLOG_EXCERPT_LIMIT = 120;
const BITS_EXCERPT_LIMIT = 180;
const UNTITLED_VALUE = '(未设置)';
const SOURCE_ERROR_DATE_LABEL = '源文件异常';

export type AdminContentSourceManifest = Record<AdminContentCollectionKey, string[]>;
export type AdminContentSourceCountMap = Record<AdminContentCollectionKey, number>;

type AdminContentSourceBodyDerived = {
  plainText: string;
  excerpt: string;
  text: string;
};

export type AdminContentSourceIndexItem = {
  collection: AdminContentCollectionKey;
  id: string;
  publicEntryId: string;
  title: string;
  slug: string | null;
  relativePath: string;
  publicHref: string | null;
  isDraft: boolean;
  archive: boolean | null;
  date: Date | null;
  dateLabel: string;
  year: number | null;
  tags: string[];
  // devlog 项目展示名：仅 devlog 从 frontmatter 读取，列表行用它生成 `项目名: 标题`。
  project: string | null;
  // projects 的版本分组稳定键：frontmatter.slug（非日期形式）；缺失时回退 publicEntryId。
  projectSlug: string | null;
  // 版本组元数据：frontmatter.versionGroup 等，仅 blog 从 frontmatter 读取，其余 collection 保持空值。
  versionGroup: string | null;
  versionLabel: string | null;
  versionName: string | null;
  versionOrder: number | null;
  versionGroupSize: number;
  isLatestVersion: boolean;
  // 组内升序版本序号（最早 = 1，最新 = versionGroupSize）：行内「第 N/M 版」的唯一来源。
  // 与 isLatestVersion / versionGroupSize 由同一个 resolve*VersionStates 一起算出。
  versionIndex: number;
  // `_order.json` 的展示单元键：blog 为 versionGroup → 稳定 slug，projects 为稳定 slug → entryId。
  // 其余 collection 为 null；后台排序与公开端因此不会各算一套键。
  // 可选是为了让手工构造的列表项（测试、旧快照）不必补字段；真实索引一定填。
  orderKey?: string | null;
  // 内容系列元数据：frontmatter.series / seriesName / seriesOrder，与版本组正交。
  series: string | null;
  seriesName: string | null;
  seriesOrder: number | null;
  // 系列徽标：1-based 阅读次序与系列总篇数，由 buildAdminContentSeriesBadges 算出。
  seriesIndex: number | null;
  seriesTotal: number | null;
  searchHaystack: string;
  readonlyReason: string | null;
  sourceError: string | null;
};

export type AdminContentSourceIndexItemWithBody = AdminContentSourceIndexItem & {
  bodyText: string;
  bodyDerived: AdminContentSourceBodyDerived;
};

type SourceRecord = {
  collection: AdminContentCollectionKey;
  sourcePath: string;
  relativePath: string;
  entryId: string;
  publicEntryId: string;
  frontmatter: Record<string, unknown>;
  sourceModifiedAt: Date | null;
  sourceError: string | null;
  bodyText?: string;
  bodyDerived?: AdminContentSourceBodyDerived;
};

type FrontmatterAdapterContext = {
  publicHrefByBitsId: ReadonlyMap<string, string>;
};

type FrontmatterAdapter = (
  record: SourceRecord,
  context: FrontmatterAdapterContext
) => AdminContentSourceIndexItem;

type SourceDateMeta = {
  label: string;
  year: number | null;
};

const normalizeFieldValue = (value: unknown, fallback = UNTITLED_VALUE): string => {
  const normalized = normalizeOptionalText(value);
  return normalized || fallback;
};

const parseDateTimeInput = (value: unknown, timeZone?: string): ParsedContentDate | null =>
  timeZone ? parseContentDateInput(value, { timeZone }) : parseContentDateInput(value);

/** 条目时区（缺省站点时区）：列表日期标签与「带时刻」文案都按它解释。 */
const resolveSourceTimeZone = (frontmatter: Record<string, unknown>): string =>
  resolveEntryTimeZone(normalizeOptionalText(frontmatter.timezone));

/** versionOrder 允许 number 或数字字符串；无效值不参与排序，按缺失处理。 */
const parseVersionOrder = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }
  const text = normalizeOptionalText(value);
  if (!text) return null;
  const parsed = Number(text);
  return Number.isInteger(parsed) ? parsed : null;
};

const getUnsetSourceDateMeta = (): SourceDateMeta => ({
  label: '未设置日期',
  year: null
});

const getBlogSourceDateMeta = (date: ParsedContentDate | null): SourceDateMeta => {
  if (!date) return getUnsetSourceDateMeta();
  const year = Number.parseInt(date.dateText.slice(0, 4), 10);
  return {
    label: date.dateText,
    year: Number.isFinite(year) ? year : null
  };
};

const getBitsSourceDateMeta = (date: ParsedContentDate | null, timeZone: string): SourceDateMeta => {
  if (!date) return getUnsetSourceDateMeta();
  const year = Number.parseInt(date.dateText.slice(0, 4), 10);
  return {
    label: date.hasTime
      ? formatDateTimeInTimeZone(date.date, timeZone)
      : date.dateText,
    year: Number.isFinite(year) ? year : null
  };
};

const getFileSourceDateMeta = (date: Date | null, timeZone: string): SourceDateMeta => {
  if (!date) return getUnsetSourceDateMeta();
  const dateText = formatISODateInTimeZone(date, timeZone);
  const year = Number.parseInt(dateText.slice(0, 4), 10);
  return {
    label: dateText,
    year: Number.isFinite(year) ? year : null
  };
};

const resolvePublicEntryId = (entryId: string): string =>
  contentSourceEntryIdToPublicEntryId(entryId) || entryId;

const resolveSourceRecordIdentity = (
  collection: AdminContentCollectionKey,
  sourcePath: string
) => {
  const relativePath = toAdminContentRelativeProjectPath(sourcePath);
  const entryId = resolveAdminContentEntryIdFromSourcePath(collection, relativePath);
  const publicEntryId = resolvePublicEntryId(entryId);
  return {
    relativePath,
    entryId,
    publicEntryId
  };
};

const getSearchIndexText = (plainText: string): string =>
  plainText.length > MAX_SEARCH_INDEX_TEXT ? plainText.slice(0, MAX_SEARCH_INDEX_TEXT) : plainText;

const buildBodyDerived = (bodyText: string, excerptLimit: number): AdminContentSourceBodyDerived => {
  const { plainText, excerptText } = deriveMarkdownText(bodyText);
  return {
    plainText,
    excerpt: truncateText(excerptText, excerptLimit),
    text: getSearchIndexText(plainText)
  };
};

/** projects / devlog 的末尾链接组属于链接行，不进入摘要派生与列表检索文本。 */
const getBodyDerivedSource = (collection: AdminContentCollectionKey, bodyText: string): string =>
  collection === 'projects' || collection === 'devlog' ? stripTrailingLinks(bodyText) : bodyText;

const getBodyExcerptLimit = (collection: AdminContentCollectionKey): number =>
  collection === 'bits' ? BITS_EXCERPT_LIMIT : BLOG_EXCERPT_LIMIT;

const mergeSourceError = (...messages: Array<string | null | undefined>): string | null => {
  const normalized = messages
    .map((message) => normalizeOptionalText(message))
    .filter(Boolean);
  return normalized.length > 0 ? normalized.join('；') : null;
};

const getSourceRecordErrorMessage = (error: unknown): string => {
  const message = error instanceof Error ? error.message : 'unknown error';
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : '';

  return ['ENOENT', 'EACCES', 'EPERM'].includes(code)
    ? `源文件读取失败：${message}`
    : `frontmatter 解析失败：${message}`;
};

const getBodyDerived = (record: SourceRecord): AdminContentSourceBodyDerived | null =>
  record.bodyDerived ?? null;

type AdminContentMetadataFields = Pick<
  AdminContentSourceIndexItem,
  | 'projectSlug'
  | 'orderKey'
  | 'versionGroup'
  | 'versionLabel'
  | 'versionName'
  | 'versionOrder'
  | 'series'
  | 'seriesName'
  | 'seriesOrder'
>;

/** 版本组/系列元数据与徽标默认值：只有 blog 会填，其余 collection 保持空值。 */
const EMPTY_METADATA_FIELDS = {
  projectSlug: null,
  orderKey: null,
  versionGroup: null,
  versionLabel: null,
  versionName: null,
  versionOrder: null,
  series: null,
  seriesName: null,
  seriesOrder: null,
  seriesIndex: null,
  seriesTotal: null,
  versionGroupSize: 1,
  isLatestVersion: true,
  versionIndex: 1
} satisfies Pick<
  AdminContentSourceIndexItem,
  | keyof AdminContentMetadataFields
  | 'seriesIndex'
  | 'seriesTotal'
  | 'versionGroupSize'
  | 'isLatestVersion'
  | 'versionIndex'
>;

const createBaseItem = (
  record: SourceRecord,
  values: Omit<
    AdminContentSourceIndexItem,
    | 'collection'
    | 'id'
    | 'publicEntryId'
    | 'relativePath'
    | 'readonlyReason'
    | keyof typeof EMPTY_METADATA_FIELDS
  >,
  metadataFields: Partial<AdminContentMetadataFields> = {}
): AdminContentSourceIndexItem => ({
  collection: record.collection,
  id: record.entryId,
  publicEntryId: record.publicEntryId,
  relativePath: record.relativePath,
  readonlyReason: getAdminContentReadOnlyReason(record.collection),
  ...EMPTY_METADATA_FIELDS,
  ...metadataFields,
  ...values
});

const createBlogSourceIndexItem: FrontmatterAdapter = (record) => {
  const frontmatter = record.frontmatter;
  const hasSourceError = record.sourceError !== null;
  const title = normalizeFieldValue(frontmatter.title, record.entryId);
  const timeZone = resolveSourceTimeZone(frontmatter);
  const dateResult = parseDateTimeInput(frontmatter.date, timeZone);
  const date = dateResult?.date ?? null;
  const { label, year } = getBlogSourceDateMeta(dateResult);
  const tags = getStringArray(frontmatter.tags);
  const explicitSlug = normalizeOptionalText(frontmatter.slug);
  const slug = explicitSlug || flattenEntryIdToSlug(record.publicEntryId);
  const versionGroup = normalizeOptionalText(frontmatter.versionGroup) || null;
  const versionLabel = normalizeOptionalText(frontmatter.versionLabel);
  const versionName = normalizeOptionalText(frontmatter.versionName);
  const versionOrder = parseVersionOrder(frontmatter.versionOrder);
  const series = normalizeOptionalText(frontmatter.series) || null;
  const seriesName = normalizeOptionalText(frontmatter.seriesName) || null;
  const seriesOrder = parseVersionOrder(frontmatter.seriesOrder);
  const bodyDerived = getBodyDerived(record);
  const sourceError = mergeSourceError(
    record.sourceError,
    !hasSourceError && !normalizeOptionalText(frontmatter.title) ? 'blog.title 缺失或不是字符串' : null,
    !hasSourceError && !dateResult ? 'blog.date 缺失或格式无效' : null
  );

  return createBaseItem(record, {
    title,
    slug,
    publicHref: frontmatter.draft === true ? null : `/blog/${slug}/`,
    isDraft: frontmatter.draft === true,
    archive: null,
    date,
    dateLabel: hasSourceError ? SOURCE_ERROR_DATE_LABEL : label,
    year,
    tags,
    project: null,
    searchHaystack: buildSearchHaystack([
      title,
      record.entryId,
      record.publicEntryId,
      slug,
      versionGroup,
      versionLabel,
      versionName,
      series,
      seriesName,
      normalizeOptionalText(frontmatter.description),
      tags,
      bodyDerived?.text,
      sourceError
    ]),
    sourceError
  }, {
    orderKey: resolveContentOrderKey({
      id: record.entryId,
      data: { versionGroup: versionGroup ?? undefined, slug: explicitSlug || undefined }
    }, 'blog'),
    versionGroup,
    versionLabel: versionLabel || null,
    versionName: versionName || null,
    versionOrder,
    series,
    seriesName,
    seriesOrder
  });
};

const createBitsSourceIndexItem: FrontmatterAdapter = (record, context) => {
  const frontmatter = record.frontmatter;
  const hasSourceError = record.sourceError !== null;
  const bodyDerived = getBodyDerived(record);
  const fallbackTitle = bodyDerived
    ? truncateText(bodyDerived.excerpt || bodyDerived.plainText, 48) || record.entryId
    : record.entryId;
  const title = normalizeFieldValue(frontmatter.title, fallbackTitle);
  const timeZone = resolveSourceTimeZone(frontmatter);
  const dateResult = parseDateTimeInput(frontmatter.date, timeZone);
  const date = dateResult?.date ?? null;
  const { label, year } = getBitsSourceDateMeta(dateResult, timeZone);
  const tags = getStringArray(frontmatter.tags);
  const slug = normalizeOptionalText(frontmatter.slug) || record.publicEntryId;
  const author = isRecord(frontmatter.author) ? frontmatter.author : null;
  const authorName = normalizeOptionalText(author?.name);
  const authorAvatar = normalizeOptionalText(author?.avatar);
  const sourceError = mergeSourceError(
    record.sourceError,
    !hasSourceError && !date ? 'bits.date 缺失或格式无效' : null
  );

  return createBaseItem(record, {
    title,
    slug,
    publicHref: frontmatter.draft === true ? null : context.publicHrefByBitsId.get(record.publicEntryId) ?? null,
    isDraft: frontmatter.draft === true,
    archive: null,
    date,
    dateLabel: hasSourceError ? SOURCE_ERROR_DATE_LABEL : label,
    year,
    tags,
    project: null,
    searchHaystack: buildSearchHaystack([
      title,
      record.entryId,
      record.publicEntryId,
      slug,
      normalizeOptionalText(frontmatter.description),
      tags,
      authorName,
      authorAvatar,
      bodyDerived?.text,
      sourceError
    ]),
    sourceError
  });
};

const createAboutSourceIndexItem: FrontmatterAdapter = (record) => {
  const bodyDerived = getBodyDerived(record);
  const sourceError = record.sourceError;
  const { label } = getFileSourceDateMeta(record.sourceModifiedAt, getSiteTimezone());
  const hasSourceError = record.sourceError !== null;

  return createBaseItem(record, {
    title: '关于',
    slug: 'about',
    publicHref: '/about/',
    isDraft: false,
    archive: null,
    date: null,
    dateLabel: hasSourceError ? SOURCE_ERROR_DATE_LABEL : label,
    year: null,
    tags: [],
    project: null,
    searchHaystack: buildSearchHaystack([
      '关于',
      record.entryId,
      record.publicEntryId,
      'about',
      bodyDerived?.text,
      sourceError
    ]),
    sourceError
  });
};

/** projects：锚点式公开路由 `/projects/#<entryId>`，没有详情页。 */
const createProjectsSourceIndexItem: FrontmatterAdapter = (record) => {
  const frontmatter = record.frontmatter;
  const hasSourceError = record.sourceError !== null;
  const title = normalizeFieldValue(frontmatter.title, record.entryId);
  const timeZone = resolveSourceTimeZone(frontmatter);
  const dateResult = parseDateTimeInput(frontmatter.date, timeZone);
  const date = dateResult?.date ?? null;
  const { label, year } = getFileSourceDateMeta(date, timeZone);
  const type = normalizeOptionalText(frontmatter.type);
  const description = normalizeOptionalText(frontmatter.description);
  const subtitle = normalizeOptionalText(frontmatter.subtitle);
  // projects 无 tags 字段：列表检索与标签筛选都不暴露项目标签。
  const tags: string[] = [];
  const bodyDerived = getBodyDerived(record);
  // 同一项目的多个版本文档共享非日期形式的 frontmatter.slug；缺失或日期形式时按单版本处理。
  const explicitProjectSlug = normalizeOptionalText(frontmatter.slug);
  const projectSlug = explicitProjectSlug && !isDateFormProjectSlug(explicitProjectSlug)
    ? explicitProjectSlug
    : record.publicEntryId;
  const versionLabel = normalizeOptionalText(frontmatter.versionLabel);
  const versionName = normalizeOptionalText(frontmatter.versionName);
  const versionOrder = parseVersionOrder(frontmatter.versionOrder);
  const sourceError = mergeSourceError(
    record.sourceError,
    !hasSourceError && !normalizeOptionalText(frontmatter.title) ? 'projects.title 缺失或不是字符串' : null,
    !hasSourceError && !date ? 'projects.date 缺失或格式无效' : null
  );

  return createBaseItem(record, {
    title,
    slug: record.publicEntryId,
    publicHref: frontmatter.draft === true ? null : `/projects/#${record.entryId}`,
    isDraft: frontmatter.draft === true,
    archive: null,
    date,
    dateLabel: hasSourceError ? SOURCE_ERROR_DATE_LABEL : label,
    year,
    tags,
    project: null,
    searchHaystack: buildSearchHaystack([
      title,
      subtitle,
      description,
      type,
      projectSlug,
      versionLabel,
      versionName,
      record.entryId,
      record.publicEntryId,
      tags,
      bodyDerived?.text,
      sourceError
    ]),
    sourceError
  }, {
    projectSlug,
    orderKey: resolveContentOrderKey({
      id: record.entryId,
      data: { slug: explicitProjectSlug || undefined }
    }, 'projects'),
    versionLabel: versionLabel || null,
    versionName: versionName || null,
    versionOrder
  });
};

/** devlog：锚点式公开路由 `/devlog/#<entryId>`，没有详情页。 */
const createDevlogSourceIndexItem: FrontmatterAdapter = (record) => {
  const frontmatter = record.frontmatter;
  const hasSourceError = record.sourceError !== null;
  const title = normalizeFieldValue(frontmatter.title, record.entryId);
  const timeZone = resolveSourceTimeZone(frontmatter);
  const dateResult = parseDateTimeInput(frontmatter.date, timeZone);
  const date = dateResult?.date ?? null;
  const { label, year } = getFileSourceDateMeta(date, timeZone);
  const project = normalizeOptionalText(frontmatter.project);
  const kind = normalizeOptionalText(frontmatter.kind);
  const description = normalizeOptionalText(frontmatter.description);
  const tags = [project, kind].filter((value): value is string => Boolean(value));
  const bodyDerived = getBodyDerived(record);
  const sourceError = mergeSourceError(
    record.sourceError,
    !hasSourceError && !normalizeOptionalText(frontmatter.title) ? 'devlog.title 缺失或不是字符串' : null,
    !hasSourceError && !date ? 'devlog.date 缺失或格式无效' : null,
    !hasSourceError && !project ? 'devlog.project 缺失或不是字符串' : null
  );

  return createBaseItem(record, {
    title,
    slug: record.publicEntryId,
    publicHref: frontmatter.draft === true ? null : `/devlog/#${record.entryId}`,
    isDraft: frontmatter.draft === true,
    archive: null,
    date,
    dateLabel: hasSourceError ? SOURCE_ERROR_DATE_LABEL : label,
    year,
    tags,
    project: project || null,
    searchHaystack: buildSearchHaystack([
      title,
      project,
      kind,
      description,
      record.entryId,
      record.publicEntryId,
      bodyDerived?.text,
      sourceError
    ]),
    sourceError
  });
};

const FRONTMATTER_ADAPTERS: Record<AdminContentCollectionKey, FrontmatterAdapter> = {
  blog: createBlogSourceIndexItem,
  projects: createProjectsSourceIndexItem,
  bits: createBitsSourceIndexItem,
  devlog: createDevlogSourceIndexItem,
  about: createAboutSourceIndexItem
};

// Manifest 排序不决定最终列表顺序，仅保证不同系统上的请求快照顺序稳定。
const orderSourceFiles = (files: readonly string[]): string[] =>
  files.slice().sort((left, right) =>
    toAdminContentRelativeProjectPath(left).localeCompare(toAdminContentRelativeProjectPath(right), 'en')
  );

const readSourceRecord = async (
  collection: AdminContentCollectionKey,
  sourcePath: string,
  includeBody: boolean
): Promise<SourceRecord> => {
  const identity = resolveSourceRecordIdentity(collection, sourcePath);
  let sourceModifiedAt: Date | null = null;

  try {
    if (collection === 'about') {
      const sourceStats = await stat(sourcePath);
      sourceModifiedAt = sourceStats.mtime;
    }

    if (!includeBody) {
      return {
        collection,
        sourcePath,
        ...identity,
        frontmatter: await readAdminSourceFrontmatterRecord(sourcePath),
        sourceModifiedAt,
        sourceError: null
      };
    }

    const sourceText = await readFile(sourcePath, 'utf8');
    const section = splitMarkdownFrontmatter(sourceText);
    const document = parseMarkdownFrontmatterDocument(section.frontmatterText);
    const rawFrontmatter = document.toJS();
    const bodyText = section.bodyText;

    return {
      collection,
      sourcePath,
      ...identity,
      frontmatter: isRecord(rawFrontmatter) ? rawFrontmatter : {},
      sourceModifiedAt,
      sourceError: null,
      bodyText,
      bodyDerived: buildBodyDerived(getBodyDerivedSource(collection, bodyText), getBodyExcerptLimit(collection))
    };
  } catch (error) {
    const bodyText = '';
    return {
      collection,
      sourcePath,
      ...identity,
      frontmatter: {},
      sourceModifiedAt,
      sourceError: getSourceRecordErrorMessage(error),
      ...(includeBody
        ? {
          bodyText,
          bodyDerived: buildBodyDerived(getBodyDerivedSource(collection, bodyText), getBodyExcerptLimit(collection))
        }
        : {})
    };
  }
};

const getManifestFiles = (
  manifest: AdminContentSourceManifest,
  collection: AdminContentCollectionKey
): string[] => manifest[collection] ?? [];

const buildBitsHrefMap = (records: readonly SourceRecord[]): Map<string, string> => {
  const routingItems: BitPublicOrderItem[] = [];

  for (const record of records) {
    const date = parseDateTimeInput(
      record.frontmatter.date,
      resolveSourceTimeZone(record.frontmatter)
    )?.date;
    if (!date) continue;

    routingItems.push({
      id: record.publicEntryId,
      date,
      draft: record.frontmatter.draft === true
    });
  }

  return buildPublishedBitsHrefMap(routingItems);
};

const orderSourceIndexItemsByRecent = <T extends AdminContentSourceIndexItem>(items: readonly T[]): T[] =>
  items.slice().sort((left, right) => {
    const dateOrder = compareByNullableDateDesc(left.date, right.date);
    if (dateOrder !== 0) return dateOrder;
    return left.id.localeCompare(right.id, 'en');
  });

const loadSourceRecords = async (
  manifest: AdminContentSourceManifest,
  collection: AdminContentCollectionKey,
  includeBody: boolean
): Promise<SourceRecord[]> =>
  Promise.all(
    getManifestFiles(manifest, collection).map((sourcePath) =>
      readSourceRecord(collection, sourcePath, includeBody)
    )
  );

/** 最新版判定基于 collection 全量记录，不受列表筛选与分页影响。 */
const applyVersionGroupVersionStates = (
  items: readonly AdminContentSourceIndexItem[]
): AdminContentSourceIndexItem[] => {
  const states = resolveAdminContentVersionGroupStates(items);
  return items.map((item) => {
    const state = states.get(item.id);
    return state ? { ...item, ...state } : item;
  });
};

/**
 * 真系列徽标：只给有 `series` 的条目补「第 N/M 篇」。
 * 与版本组的「最新 / 历史」互不影响，两套字段在 UI 上分开渲染。
 */
const applySeriesBadges = (
  items: readonly AdminContentSourceIndexItem[]
): AdminContentSourceIndexItem[] => {
  const badges = buildAdminContentSeriesBadges(items);
  return items.map((item) => {
    const badge = badges.get(item.id);
    return badge ? { ...item, seriesIndex: badge.index, seriesTotal: badge.total } : item;
  });
};

/** projects 按 projectSlug 归并计算最新/历史，单版本项目仍是自身最新版。 */
const applyProjectVersionStates = (
  items: readonly AdminContentSourceIndexItem[]
): AdminContentSourceIndexItem[] => {
  const states = resolveAdminContentProjectVersionStates(items);
  return items.map((item) => {
    const state = states.get(item.id);
    return state ? { ...item, ...state } : item;
  });
};

/** 项目列表排序与公开项目路由一致：date 倒序 → versionOrder 倒序 → entryId。 */
const orderProjectSourceIndexItems = (
  items: readonly AdminContentSourceIndexItem[]
): AdminContentSourceIndexItem[] =>
  items.slice().sort(compareAdminContentVersions);

const SOURCE_INDEX_ORDER_ACCESSOR: ContentOrderAccessor<AdminContentSourceIndexItem> = {
  key: (item) => item.orderKey ?? '',
  time: (item) => item.date?.valueOf() ?? 0
};

/**
 * 后台列表顺序跟随 `_order.json`：pinned → order → 未列按日期倒序。
 * 只对 blog / projects 生效（其余集合没有顺序表）；顺序表缺失或空表时保持原有排序，
 * 因此「删掉 _order.json」= 回到改动前的样子。
 */
const applyManualOrderToSourceIndexItems = async (
  collection: AdminContentCollectionKey,
  items: readonly AdminContentSourceIndexItem[]
): Promise<AdminContentSourceIndexItem[]> => {
  if (collection !== 'blog' && collection !== 'projects') return items.slice();
  const { doc } = await readContentOrderDocFile(collection);
  if (!hasContentOrderKeys(doc)) return items.slice();

  return applyContentOrder(items, doc, {
    ...SOURCE_INDEX_ORDER_ACCESSOR,
    supportsPinned: collection === 'blog'
  }).ordered;
};

const createSourceIndexItems = (
  collection: AdminContentCollectionKey,
  records: readonly SourceRecord[]
): AdminContentSourceIndexItem[] => {
  const publicHrefByBitsId = collection === 'bits' ? buildBitsHrefMap(records) : new Map<string, string>();
  const items = records.map((record) =>
    FRONTMATTER_ADAPTERS[collection](record, {
      publicHrefByBitsId
    })
  );

  if (collection === 'projects') {
    return orderProjectSourceIndexItems(applyProjectVersionStates(items));
  }

  return orderSourceIndexItemsByRecent(applySeriesBadges(applyVersionGroupVersionStates(items)));
};

export const loadAdminContentSourceManifest = async (): Promise<AdminContentSourceManifest> => {
  const entries = await Promise.all(
    ADMIN_CONTENT_COLLECTIONS.map(async (collection) => {
      const files = (await listAdminCollectionSourceFiles(collection))
        .filter((filePath) => ADMIN_CONTENT_SOURCE_INDEX_EXT_RE.test(filePath));
      return [collection, orderSourceFiles(files)] as const;
    })
  );

  return Object.fromEntries(entries) as AdminContentSourceManifest;
};

export const getAdminContentSourceCounts = (
  manifest: AdminContentSourceManifest
): AdminContentSourceCountMap =>
  Object.fromEntries(
    ADMIN_CONTENT_COLLECTIONS.map((collection) => [
      collection,
      getManifestFiles(manifest, collection).length
    ])
  ) as AdminContentSourceCountMap;

export const loadAdminContentSourceIndex = async (
  manifest: AdminContentSourceManifest,
  collection: AdminContentCollectionKey
): Promise<AdminContentSourceIndexItem[]> => {
  const records = await loadSourceRecords(manifest, collection, false);
  return applyManualOrderToSourceIndexItems(collection, createSourceIndexItems(collection, records));
};

export const loadAdminContentSourceIndexWithBody = async (
  manifest: AdminContentSourceManifest,
  collection: AdminContentCollectionKey
): Promise<AdminContentSourceIndexItemWithBody[]> => {
  const records = await loadSourceRecords(manifest, collection, true);
  const items = await applyManualOrderToSourceIndexItems(
    collection,
    createSourceIndexItems(collection, records)
  );
  const recordByEntryId = new Map(records.map((record) => [record.entryId, record]));

  return items.map((item) => {
    const record = recordByEntryId.get(item.id);
    if (record?.bodyText === undefined || !record.bodyDerived) {
      throw new Error(`Missing body-augmented source record: ${item.collection}/${item.id}`);
    }

    return {
      ...item,
      bodyText: record.bodyText,
      bodyDerived: record.bodyDerived
    };
  });
};
