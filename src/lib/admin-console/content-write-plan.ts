import { normalizeBitsAvatarPath } from '../../utils/format';
import {
  formatContentDateFieldError,
  formatSiteNowDateTimeText,
  resolveDateTimeWriteText
} from './datetime-field';
import { parseContentDateInput } from '../../utils/date-only';
import {
  resolveEntryTimeZone,
  resolveEntryTimeZoneField,
  resolveWrittenEntryTimeZone
} from './date-field';
import { BLOG_PUBLIC_SLUG_RE } from '../../utils/slug-rules';
import { normalizeAdminBitsImageSource } from './image-shared';
import {
  patchMarkdownFrontmatter,
  replaceMarkdownBody,
  type FrontmatterPatch
} from '../frontmatter';
import { findMissingMarkdownBodyLocalImageReferences } from './blog-image-references';
import { buildAdminAboutWritePlan } from './content-about-contract';
import { resolveBitsTimeZoneWrite } from './bits/entry-timezone';
import {
  buildBlogFrontmatterFromValues,
  parseAdminBlogEditorInput,
  parseTagsText,
  validateBlogPublicSlug,
  validateRoutableTags,
  type AdminBlogOptionalInputMode
} from './content-blog-frontmatter';
import type { AdminContentValidationIssue } from './content-entry-contract';
import type { AdminContentSourceState } from './content-entry-source';
import {
  assertAdminContentEntryWritable,
  getRequiredBooleanField,
  getRequiredStringField,
  type AdminBitsEditorValues,
  type AdminBlogEditorValues,
  type AdminDevlogEditorValues,
  type AdminProjectsEditorValues
} from './content-editor-payload';
import {
  createAdminContentValidationIssue as createIssue,
  hasOwn,
  normalizeOptionalText
} from './content-entry-utils';
import { isRecord } from '../is-record';

type AdminBitsImage = {
  src: string;
  width?: number;
  height?: number;
  alt?: string;
};

type AdminBitsFrontmatter = {
  title?: string;
  description?: string;
  date: string;
  /** 条目时区覆盖（IANA）；缺省 / 等于站点时区时都不写该键。 */
  timezone?: string;
  tags: string[];
  draft: boolean;
  author?: {
    name?: string;
    avatar?: string;
  };
  images?: AdminBitsImage[];
};

type AdminWritePlan = {
  issues: AdminContentValidationIssue[];
  changedFields: string[];
  patches: FrontmatterPatch[];
  bodyText?: string;
};

/** 由写入计划自动维护的时间字段：作者可手改，手改即不计数。 */
export const AUTO_TIME_FIELD_NAMES = ['createdAt', 'updatedAt', 'updateCount'] as const;

export type AutoTimeFieldName = (typeof AUTO_TIME_FIELD_NAMES)[number];

const AUTO_TIME_FIELD_SET: ReadonlySet<string> = new Set(AUTO_TIME_FIELD_NAMES);

export type ResolveAutoTimeFieldsInput = {
  /** 磁盘上的 frontmatter；`null` / `undefined` 表示这是一次创建。 */
  disk?: Record<string, unknown> | null;
  /** 本次提交要落盘的 frontmatter（可以已经带作者手改的恢复字段）。 */
  next: Record<string, unknown>;
  /** 站点时区的「此刻」文本，例如 `2026-11-27 18:05`。 */
  now: string;
};

export type ResolveAutoTimeFieldsResult = {
  /** 补好自动字段后的提交值（不修改入参对象）。 */
  next: Record<string, unknown>;
  /** 本次被自动写入的字段（`createdAt` → `updatedAt` → `updateCount` 次序）。 */
  touched: AutoTimeFieldName[];
  /** 作者显式改过、因此既没被覆盖也没计数的字段。 */
  manualEdited: AutoTimeFieldName[];
  /** 是否按「创建」处理（磁盘上还没有这个条目）。 */
  created: boolean;
  /** 除自动字段外是否存在实质 diff。 */
  hasDiff: boolean;
};

const normalizeAutoTimeText = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

/** 磁盘上的 `updateCount`：缺失或非法值按 0（回滚/老文件的共同口径）。 */
const readAutoUpdateCount = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : Number(normalizeAutoTimeText(value));
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
};

/** 去掉自动字段后的可比较快照：`undefined` 与「字段缺失」等价，避免无意义 diff。 */
const buildDiffSnapshot = (frontmatter: Record<string, unknown>): Record<string, unknown> => {
  const snapshot: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(frontmatter)) {
    if (AUTO_TIME_FIELD_SET.has(key)) continue;
    if (value === undefined) continue;
    snapshot[key] = typeof value === 'string' ? value.trim() : value;
  }
  return snapshot;
};

/**
 * 时间字段的自动维护（纯函数，可单独测试）。
 *
 * - 创建（磁盘上没有该条目）：`createdAt = now`、`updateCount = 0`；
 * - 保存且确有 diff：`updatedAt = now`、`updateCount = (旧值 ?? 0) + 1`；
 * - 无 diff：一个字段都不写（避免「打开再保存」产生无意义 diff）；
 * - 提交值显式改了 `updatedAt` / `updateCount`：保留作者的值、不覆盖也不计数；
 * - 缺失值按未知 / 0 处理，`createdAt` 缺失时不会补造历史。
 */
export const resolveAutoTimeFields = ({
  disk = null,
  next,
  now
}: ResolveAutoTimeFieldsInput): ResolveAutoTimeFieldsResult => {
  const current = disk ?? null;
  const created = current === null;
  const result: Record<string, unknown> = { ...next };
  const touched: AutoTimeFieldName[] = [];
  const manualEdited: AutoTimeFieldName[] = [];

  if (created) {
    if (result.createdAt === undefined) {
      result.createdAt = now;
      touched.push('createdAt');
    }
    if (result.updateCount === undefined) {
      result.updateCount = 0;
      touched.push('updateCount');
    } else if (result.updateCount !== 0) {
      manualEdited.push('updateCount');
    }
    return { next: result, touched, manualEdited, created: true, hasDiff: true };
  }

  // 磁盘上已有的 createdAt 原样带回（编辑弹窗的提交值通常不含它，别让一次保存把它抹掉）。
  if (result.createdAt === undefined && current.createdAt !== undefined) {
    result.createdAt = current.createdAt;
  }

  const hasDiff = JSON.stringify(buildDiffSnapshot(current))
    !== JSON.stringify(buildDiffSnapshot(result));

  const manualUpdatedAt = result.updatedAt !== undefined
    && normalizeAutoTimeText(result.updatedAt) !== normalizeAutoTimeText(current.updatedAt);
  const manualUpdateCount = result.updateCount !== undefined
    && JSON.stringify(result.updateCount) !== JSON.stringify(current.updateCount);

  if (manualUpdatedAt) manualEdited.push('updatedAt');
  if (manualUpdateCount) manualEdited.push('updateCount');

  // 作者显式改了时间字段就整块交还作者：不覆盖、不计数（两个键同时改也只记一次手改）。
  if (manualEdited.length > 0) {
    return { next: result, touched, manualEdited, created: false, hasDiff };
  }

  if (!hasDiff) {
    return { next: result, touched, manualEdited, created: false, hasDiff: false };
  }

  result.updatedAt = now;
  result.updateCount = readAutoUpdateCount(current.updateCount) + 1;
  touched.push('updatedAt', 'updateCount');

  return { next: result, touched, manualEdited, created: false, hasDiff: true };
};

/** 把顶层 patch 应用到磁盘 frontmatter，得到「这次要落盘的记录」；含嵌套路径时放弃自动时间字段。 */
const readRecordAfterTopLevelPatches = (
  record: Record<string, unknown>,
  patches: readonly FrontmatterPatch[]
): Record<string, unknown> | null => {
  const next: Record<string, unknown> = { ...record };
  for (const patch of patches) {
    if (patch.path.length !== 1) return null;
    const key = String(patch.path[0]);
    if (patch.action === 'delete') {
      delete next[key];
    } else {
      next[key] = patch.value;
    }
  }
  return next;
};

/**
 * 保存路径的自动时间字段接线：真有 diff 才补 `updatedAt` / `updateCount`。
 *
 * 无 diff（打开再保存）、作者手改时间字段、或 patch 含嵌套路径（无法可靠重放）时原样返回。
 */
const withAutoTimeFields = (
  state: AdminContentSourceState,
  plan: AdminWritePlan
): AdminWritePlan => {
  if (plan.issues.length > 0 || plan.changedFields.length === 0) return plan;
  const nextRecord = readRecordAfterTopLevelPatches(state.rawFrontmatter, plan.patches);
  if (!nextRecord) return plan;
  const auto = resolveAutoTimeFields({
    disk: state.rawFrontmatter,
    next: nextRecord,
    now: formatSiteNowDateTimeText()
  });
  if (auto.touched.length === 0) return plan;
  const changedFields = [...plan.changedFields];
  const patches = [...plan.patches];
  for (const field of auto.touched) {
    changedFields.push(field);
    patches.push({ path: [field], value: auto.next[field], action: 'set' });
  }
  return { ...plan, changedFields, patches };
};

type FrontmatterDiffField = {
  field: string;
  path: readonly string[];
  currentValue: unknown;
  nextValue: unknown;
};

const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;

const parseOptionalPositiveInteger = (value: unknown): number | undefined => {
  if (value == null) {
    return undefined;
  }

  if (typeof value === 'number') {
    return value;
  }

  if (typeof value !== 'string') {
    return Number.NaN;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  return POSITIVE_INTEGER_PATTERN.test(trimmed) ? Number(trimmed) : Number.NaN;
};

const isPositiveInteger = (value: number | undefined): boolean =>
  value === undefined || (Number.isInteger(value) && value > 0);

const parseAdminBitsEditorInput = (
  input: unknown
): { values?: AdminBitsEditorValues; issues: AdminContentValidationIssue[] } => {
  if (!isRecord(input)) {
    return {
      issues: [createIssue('frontmatter', 'frontmatter 必须是对象')]
    };
  }

  const issues: AdminContentValidationIssue[] = [];
  const values: AdminBitsEditorValues = {
    title: getRequiredStringField(input, 'title', issues),
    description: getRequiredStringField(input, 'description', issues),
    date: getRequiredStringField(input, 'date', issues),
    // 旧客户端 / 手工请求可能不带 timezone：缺省按「跟随站点」处理，非法值交给写盘计划报字段级 issue。
    timezone: typeof input.timezone === 'string' ? input.timezone : '',
    tagsText: getRequiredStringField(input, 'tagsText', issues),
    draft: getRequiredBooleanField(input, 'draft', issues),
    authorName: getRequiredStringField(input, 'authorName', issues),
    authorAvatar: getRequiredStringField(input, 'authorAvatar', issues),
    imagesText: getRequiredStringField(input, 'imagesText', issues)
  };

  return issues.length > 0 ? { issues } : { values, issues };
};

const parseBitsImages = (value: string): { images?: AdminBitsImage[]; issues: AdminContentValidationIssue[] } => {
  const trimmed = value.trim();
  if (!trimmed) {
    return { issues: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      issues: [createIssue('imagesText', 'images 必须是合法 JSON 数组')]
    };
  }

  if (!Array.isArray(parsed)) {
    return {
      issues: [createIssue('imagesText', 'images 必须是 JSON 数组')]
    };
  }

  const issues: AdminContentValidationIssue[] = [];
  const images: AdminBitsImage[] = [];

  parsed.forEach((item, index) => {
    if (!isRecord(item)) {
      issues.push(createIssue(`images[${index}]`, `images[${index}] 必须是对象`));
      return;
    }

    const src = normalizeOptionalText(item.src);
    const normalizedSrc = normalizeAdminBitsImageSource(src);
    if (!normalizedSrc) {
      issues.push(createIssue(`images[${index}].src`, `images[${index}].src 只允许 https:// 远程路径或仓库内相对图片路径`));
    }

    const width = parseOptionalPositiveInteger(item.width);
    const height = parseOptionalPositiveInteger(item.height);
    const hasInvalidWidth = !isPositiveInteger(width);
    const hasInvalidHeight = !isPositiveInteger(height);

    if (hasInvalidWidth) {
      issues.push(createIssue(`images[${index}].width`, `images[${index}].width 必须是正整数`));
    }
    if (hasInvalidHeight) {
      issues.push(createIssue(`images[${index}].height`, `images[${index}].height 必须是正整数`));
    }

    if (
      !normalizedSrc ||
      hasInvalidWidth ||
      hasInvalidHeight
    ) {
      return;
    }

    const alt = normalizeOptionalText(item.alt);
    images.push({
      src: normalizedSrc,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      ...(alt ? { alt } : {})
    });
  });

  return issues.length > 0 ? { issues } : { issues, images };
};

export const buildBitsFrontmatterFromValues = (
  values: AdminBitsEditorValues
): { frontmatter?: AdminBitsFrontmatter; issues: AdminContentValidationIssue[] } => {
  const issues: AdminContentValidationIssue[] = [];
  const date = values.date.trim();

  // 条目时区先解析：与站点时区相同的覆盖值不落键，非法值在这里给字段级 issue。
  const timezoneField = resolveBitsTimeZoneWrite(values.timezone);
  if (timezoneField.issue) {
    issues.push(timezoneField.issue);
  }

  if (!date) {
    issues.push(createIssue('date', 'bits.date 不能为空'));
  } else if (Number.isNaN(new Date(date).valueOf())) {
    issues.push(createIssue('date', 'bits.date 不是合法日期时间'));
  }

  const authorName = values.authorName.trim();
  const authorAvatarRaw = values.authorAvatar.trim();
  const authorAvatar = authorAvatarRaw ? normalizeBitsAvatarPath(authorAvatarRaw) : '';
  if (authorAvatarRaw && authorAvatar === undefined) {
    issues.push(
      createIssue(
        'authorAvatar',
        'author.avatar 只允许相对图片路径（例如 author/avatar.png），不要带 public/、不要以 / 开头，也不要使用 URL、..、?、#'
      )
    );
  }

  const imageResult = parseBitsImages(values.imagesText);
  issues.push(...imageResult.issues);

  const tags = parseTagsText(values.tagsText);
  issues.push(...validateRoutableTags(tags));

  if (issues.length > 0) {
    return { issues };
  }

  return {
    issues,
    frontmatter: {
      ...(values.title.trim() ? { title: values.title.trim() } : {}),
      ...(values.description.trim() ? { description: values.description.trim() } : {}),
      date,
      ...(timezoneField.written ? { timezone: timezoneField.written } : {}),
      tags,
      draft: values.draft === true,
      ...((authorName || authorAvatar)
        ? {
            author: {
              ...(authorName ? { name: authorName } : {}),
              ...(authorAvatar ? { avatar: authorAvatar } : {})
            }
          }
        : {}),
      ...(imageResult.images && imageResult.images.length > 0 ? { images: imageResult.images } : {})
    }
  };
};

const getCurrentTextValue = (
  frontmatter: Record<string, unknown>,
  field: string,
  fallback: unknown
): unknown => {
  if (!hasOwn(frontmatter, field)) return fallback;
  const value = frontmatter[field];
  return typeof value === 'string' ? value.trim() : value;
};

const getCurrentOptionalTextValue = (
  frontmatter: Record<string, unknown>,
  field: string
): unknown => {
  const value = getCurrentTextValue(frontmatter, field, undefined);
  return typeof value === 'string' && value.length === 0 ? undefined : value;
};

const getCurrentBooleanValue = (
  frontmatter: Record<string, unknown>,
  field: string,
  fallback: boolean
): unknown => {
  if (!hasOwn(frontmatter, field)) return fallback;
  const value = frontmatter[field];
  return typeof value === 'boolean' ? value : value;
};

const getCurrentStringArrayValue = (
  frontmatter: Record<string, unknown>,
  field: string,
  fallback: string[]
): unknown => {
  if (!hasOwn(frontmatter, field)) return fallback;
  const value = frontmatter[field];
  if (!Array.isArray(value)) return value;
  return value.every((item) => typeof item === 'string')
    ? value.map((item) => item.trim()).filter(Boolean)
    : value;
};

type AdminBlogCurrentFrontmatter = {
  title: unknown;
  description: unknown;
  date: unknown;
  publishedAt: unknown;
  preservedPublishedAt?: string;
  updatedAt: unknown;
  preservedUpdatedAt?: string;
  timezone: unknown;
  tags: unknown;
  draft: unknown;
  slug: unknown;
  versionGroup: unknown;
  versionLabel: unknown;
  versionName: unknown;
  versionSummary: unknown;
  versionOrder: unknown;
  series: unknown;
  seriesName: unknown;
  seriesOrder: unknown;
  ogImage: unknown;
  ogImageAlt: unknown;
  legacyCover: unknown;
  badge: unknown;
};

type AdminBitsCurrentFrontmatter = {
  title: unknown;
  description: unknown;
  date: unknown;
  timezone: unknown;
  tags: unknown;
  draft: unknown;
  author: unknown;
  images: unknown;
};

const buildBlogCurrentFrontmatter = (state: AdminContentSourceState): AdminBlogCurrentFrontmatter => {
  const frontmatter = state.rawFrontmatter;
  const currentDate = getCurrentTextValue(frontmatter, 'date', '');
  // 磁盘上的日期也按磁盘 frontmatter 的条目时区解释（解析合法性不随时区变化，但口径保持一致）。
  const currentTimeZone = resolveEntryTimeZone(
    getCurrentOptionalTextValue(frontmatter, 'timezone') as string | undefined
  );
  const currentPublishedAt = getCurrentOptionalTextValue(frontmatter, 'publishedAt');
  const preservedPublishedAt = typeof currentPublishedAt === 'string'
    ? (parseContentDateInput(currentPublishedAt, { timeZone: currentTimeZone }) ? currentPublishedAt : undefined)
    : undefined;
  const currentUpdatedAt = getCurrentOptionalTextValue(frontmatter, 'updatedAt');
  const currentUpdatedAtText = typeof currentUpdatedAt === 'string' ? currentUpdatedAt : undefined;
  const currentUpdatedAtResult = parseContentDateInput(currentUpdatedAt, { timeZone: currentTimeZone });

  return {
    title: getCurrentTextValue(frontmatter, 'title', ''),
    description: getCurrentOptionalTextValue(frontmatter, 'description'),
    date: currentDate,
    publishedAt: currentPublishedAt,
    ...(preservedPublishedAt ? { preservedPublishedAt } : {}),
    // 当前值保留原文：作者没改时间点时写回的也是原文，字段矩阵比较后不会产生 diff。
    updatedAt: currentUpdatedAt,
    ...(currentUpdatedAtText && currentUpdatedAtResult ? { preservedUpdatedAt: currentUpdatedAtText } : {}),
    timezone: getCurrentOptionalTextValue(frontmatter, 'timezone'),
    tags: getCurrentStringArrayValue(frontmatter, 'tags', []),
    draft: getCurrentBooleanValue(frontmatter, 'draft', false),
    slug: getCurrentOptionalTextValue(frontmatter, 'slug'),
    versionGroup: getCurrentOptionalTextValue(frontmatter, 'versionGroup'),
    versionLabel: getCurrentOptionalTextValue(frontmatter, 'versionLabel'),
    versionName: getCurrentOptionalTextValue(frontmatter, 'versionName'),
    versionSummary: getCurrentOptionalTextValue(frontmatter, 'versionSummary'),
    versionOrder: getCurrentOptionalTextValue(frontmatter, 'versionOrder'),
    series: getCurrentOptionalTextValue(frontmatter, 'series'),
    seriesName: getCurrentOptionalTextValue(frontmatter, 'seriesName'),
    seriesOrder: getCurrentOptionalTextValue(frontmatter, 'seriesOrder'),
    ogImage: getCurrentOptionalTextValue(frontmatter, 'ogImage') ?? getCurrentOptionalTextValue(frontmatter, 'cover'),
    ogImageAlt: getCurrentOptionalTextValue(frontmatter, 'ogImageAlt'),
    legacyCover: getCurrentOptionalTextValue(frontmatter, 'cover'),
    badge: getCurrentOptionalTextValue(frontmatter, 'badge')
  };
};

const getCurrentBitsAuthorValue = (frontmatter: Record<string, unknown>): unknown => {
  if (!hasOwn(frontmatter, 'author')) return undefined;

  const author = frontmatter.author;
  if (!isRecord(author)) return author;

  const name = getCurrentOptionalTextValue(author, 'name');
  const rawAvatar = getCurrentOptionalTextValue(author, 'avatar');
  if ((name !== undefined && typeof name !== 'string') || (rawAvatar !== undefined && typeof rawAvatar !== 'string')) {
    return author;
  }

  const avatar = rawAvatar ? normalizeBitsAvatarPath(rawAvatar) : '';
  if (rawAvatar && avatar === undefined) return author;

  return name || avatar
    ? {
        ...(name ? { name } : {}),
        ...(avatar ? { avatar } : {})
      }
    : undefined;
};

const getCurrentBitsImagesValue = (frontmatter: Record<string, unknown>): unknown => {
  if (!hasOwn(frontmatter, 'images')) return undefined;

  const images = frontmatter.images;
  if (!Array.isArray(images)) return images;

  const parsed = parseBitsImages(JSON.stringify(images));
  if (parsed.issues.length > 0) return images;
  return parsed.images && parsed.images.length > 0 ? parsed.images : undefined;
};

const buildBitsCurrentFrontmatter = (state: AdminContentSourceState): AdminBitsCurrentFrontmatter => {
  const frontmatter = state.rawFrontmatter;
  return {
    title: getCurrentOptionalTextValue(frontmatter, 'title'),
    description: getCurrentOptionalTextValue(frontmatter, 'description'),
    date: getCurrentTextValue(frontmatter, 'date', ''),
    timezone: getCurrentOptionalTextValue(frontmatter, 'timezone'),
    tags: getCurrentStringArrayValue(frontmatter, 'tags', []),
    draft: getCurrentBooleanValue(frontmatter, 'draft', false),
    author: getCurrentBitsAuthorValue(frontmatter),
    images: getCurrentBitsImagesValue(frontmatter)
  };
};

const isEqualJsonValue = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

const buildFrontmatterDiff = (
  fieldMatrix: readonly FrontmatterDiffField[]
): Pick<AdminWritePlan, 'changedFields' | 'patches'> => {
  const changedFields: string[] = [];
  const patches: FrontmatterPatch[] = [];

  for (const field of fieldMatrix) {
    if (isEqualJsonValue(field.currentValue, field.nextValue)) continue;
    changedFields.push(field.field);
    patches.push(
      field.nextValue === undefined
        ? { path: field.path, action: 'delete' }
        : { path: field.path, value: field.nextValue, action: 'set' }
    );
  }

  return { changedFields, patches };
};

const buildBlogWritePlan = async (
  state: AdminContentSourceState,
  values: AdminBlogEditorValues,
  bodyInput?: string,
  options: {
    publishedAtInputMode?: AdminBlogOptionalInputMode;
    updatedAtInputMode?: AdminBlogOptionalInputMode;
  } = {}
): Promise<AdminWritePlan> => {
  const current = buildBlogCurrentFrontmatter(state);
  const shouldPreservePublishedAt = options.publishedAtInputMode === 'missing';
  const shouldPreserveUpdatedAt = options.updatedAtInputMode === 'missing';
  const next = buildBlogFrontmatterFromValues(values, {
    ...(shouldPreservePublishedAt && current.preservedPublishedAt
      ? { preservedPublishedAt: current.preservedPublishedAt }
      : {}),
    ...(shouldPreserveUpdatedAt && current.preservedUpdatedAt
      ? { preservedUpdatedAt: current.preservedUpdatedAt }
      : {}),
    // 原文始终传进去：用在「时间点没变就不重写」的判断上，与 payload 是否带该字段无关。
    ...(current.preservedUpdatedAt ? { originalUpdatedAt: current.preservedUpdatedAt } : {})
  });
  if (!next.frontmatter) {
    return { issues: next.issues, changedFields: [], patches: [] };
  }

  const slugIssues = await validateBlogPublicSlug(state, next.frontmatter);
  if (slugIssues.length > 0) {
    return { issues: slugIssues, changedFields: [], patches: [] };
  }

  if (bodyInput !== undefined) {
    const missingImageReferences = findMissingMarkdownBodyLocalImageReferences({
      bodyText: bodyInput,
      sourcePath: state.sourcePath
    });
    if (missingImageReferences.length > 0) {
      return {
        issues: missingImageReferences.map((reference) =>
          createIssue('body', `正文引用的本地图片不存在：${reference.relativePath}`)
        ),
        changedFields: [],
        patches: []
      };
    }
  }

  const fieldMatrix: FrontmatterDiffField[] = [
    { field: 'title', path: ['title'], currentValue: current.title, nextValue: next.frontmatter.title },
    { field: 'description', path: ['description'], currentValue: current.description, nextValue: next.frontmatter.description },
    { field: 'date', path: ['date'], currentValue: current.date, nextValue: next.frontmatter.date },
    { field: 'publishedAt', path: ['publishedAt'], currentValue: current.publishedAt, nextValue: next.frontmatter.publishedAt },
    { field: 'updatedAt', path: ['updatedAt'], currentValue: current.updatedAt, nextValue: next.frontmatter.updatedAt },
    { field: 'timezone', path: ['timezone'], currentValue: current.timezone, nextValue: next.frontmatter.timezone },
    { field: 'tags', path: ['tags'], currentValue: current.tags, nextValue: next.frontmatter.tags },
    { field: 'draft', path: ['draft'], currentValue: current.draft, nextValue: next.frontmatter.draft },
    { field: 'slug', path: ['slug'], currentValue: current.slug, nextValue: next.frontmatter.slug },
    { field: 'versionGroup', path: ['versionGroup'], currentValue: current.versionGroup, nextValue: next.frontmatter.versionGroup },
    { field: 'versionLabel', path: ['versionLabel'], currentValue: current.versionLabel, nextValue: next.frontmatter.versionLabel },
    { field: 'versionName', path: ['versionName'], currentValue: current.versionName, nextValue: next.frontmatter.versionName },
    { field: 'versionSummary', path: ['versionSummary'], currentValue: current.versionSummary, nextValue: next.frontmatter.versionSummary },
    { field: 'versionOrder', path: ['versionOrder'], currentValue: current.versionOrder, nextValue: next.frontmatter.versionOrder },
    { field: 'series', path: ['series'], currentValue: current.series, nextValue: next.frontmatter.series },
    { field: 'seriesName', path: ['seriesName'], currentValue: current.seriesName, nextValue: next.frontmatter.seriesName },
    { field: 'seriesOrder', path: ['seriesOrder'], currentValue: current.seriesOrder, nextValue: next.frontmatter.seriesOrder },
    { field: 'ogImage', path: ['ogImage'], currentValue: current.ogImage, nextValue: next.frontmatter.ogImage },
    { field: 'ogImageAlt', path: ['ogImageAlt'], currentValue: current.ogImageAlt, nextValue: next.frontmatter.ogImageAlt },
    { field: 'cover', path: ['cover'], currentValue: current.legacyCover, nextValue: undefined },
    { field: 'badge', path: ['badge'], currentValue: current.badge, nextValue: next.frontmatter.badge }
  ];

  const { changedFields, patches } = buildFrontmatterDiff(fieldMatrix);

  if (bodyInput !== undefined && bodyInput !== state.bodyText) {
    changedFields.push('body');
  }

  return withAutoTimeFields(state, {
    issues: [],
    changedFields,
    patches,
    ...(bodyInput !== undefined ? { bodyText: bodyInput } : {})
  });
};

const getCurrentOptionalText = (
  frontmatter: Record<string, unknown>,
  key: string
): string | undefined => {
  if (!hasOwn(frontmatter, key)) return undefined;
  const value = frontmatter[key];
  if (value == null) return undefined;
  return typeof value === 'string' ? value : String(value);
};

/**
 * projects / devlog 的 frontmatter 全部是普通文本字段，共用一个「字段袋 → 字段矩阵」实现。
 * 新字段必须登记进字段矩阵，否则不会被写回且不会报错。
 */
const buildTextFieldWritePlan = (
  state: AdminContentSourceState,
  fieldMatrix: readonly FrontmatterDiffField[],
  bodyInput?: string
): AdminWritePlan => {
  const { changedFields, patches } = buildFrontmatterDiff(fieldMatrix);

  if (bodyInput !== undefined && bodyInput !== state.bodyText) {
    changedFields.push('body');
  }

  return withAutoTimeFields(state, {
    issues: [],
    changedFields,
    patches,
    ...(bodyInput !== undefined ? { bodyText: bodyInput } : {})
  });
};

/**
 * projects / devlog 的 `date` 与 blog 共用同一套写入口径（ROB-05）：
 *
 * - 用 `parseContentDateInput` 严格解析：只接受受支持写法清单，非法的（`2026`、`09/01/2026`）
 *   给出字段级 issue，而不是像 `new Date()` 那样宽松接受后写坏；
 * - 时间点没变（作者只是打开再保存，或控件把写法归一了）→ 原样保留原文，不产生无意义 diff；
 * - 真改了 → 按站点时区写回文本（`YYYY-MM-DD` 或 `YYYY-MM-DD HH:mm`），**不写 UTC ISO**：
 *   写 UTC 零点会让西半球站点时区的日历日前移一天，而日期展示、归档分组与排序都按站点时区算。
 */
const resolveProjectsDateWriteText = (
  value: string,
  currentText: unknown,
  issues: AdminContentValidationIssue[],
  timeZone: string
): string | undefined => {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!parseContentDateInput(trimmed, { timeZone })) {
    issues.push(createIssue('date', formatContentDateFieldError('frontmatter.date', timeZone)));
    return undefined;
  }
  return resolveDateTimeWriteText({
    nextText: trimmed,
    originalText: typeof currentText === 'string' ? currentText : '',
    timeZone
  });
};

const buildProjectsWritePlan = (
  state: AdminContentSourceState,
  values: AdminProjectsEditorValues,
  bodyInput?: string
): AdminWritePlan => {
  const issues: AdminContentValidationIssue[] = [];
  const frontmatter = state.rawFrontmatter;
  const timezoneField = resolveEntryTimeZoneField(values.timezone);
  if (timezoneField.error) issues.push(createIssue('timezone', timezoneField.error));
  const title = values.title.trim();
  if (!title) issues.push(createIssue('title', 'frontmatter.title 不能为空'));

  const date = resolveProjectsDateWriteText(
    values.date,
    getCurrentTextValue(frontmatter, 'date', ''),
    issues,
    timezoneField.timeZone
  );
  const slug = values.slug.trim();
  if (slug && !BLOG_PUBLIC_SLUG_RE.test(slug)) {
    issues.push(createIssue('slug', 'frontmatter.slug 必须是 lowercase kebab-case（允许 CJK）'));
  }
  if (issues.length > 0) {
    return { issues, changedFields: [], patches: [] };
  }

  const fieldMatrix: FrontmatterDiffField[] = [
    { field: 'title', path: ['title'], currentValue: getCurrentOptionalText(frontmatter, 'title'), nextValue: title },
    { field: 'subtitle', path: ['subtitle'], currentValue: getCurrentOptionalText(frontmatter, 'subtitle'), nextValue: values.subtitle.trim() || undefined },
    { field: 'description', path: ['description'], currentValue: getCurrentOptionalText(frontmatter, 'description'), nextValue: values.description.trim() || undefined },
    { field: 'type', path: ['type'], currentValue: getCurrentOptionalText(frontmatter, 'type'), nextValue: values.type.trim() || undefined },
    { field: 'icon', path: ['icon'], currentValue: getCurrentOptionalText(frontmatter, 'icon'), nextValue: values.icon.trim() || undefined },
    { field: 'image', path: ['image'], currentValue: getCurrentOptionalText(frontmatter, 'image'), nextValue: values.image.trim() || undefined },
    { field: 'slug', path: ['slug'], currentValue: getCurrentOptionalText(frontmatter, 'slug'), nextValue: slug || undefined },
    { field: 'date', path: ['date'], currentValue: getCurrentTextValue(frontmatter, 'date', ''), nextValue: date },
    { field: 'timezone', path: ['timezone'], currentValue: getCurrentOptionalText(frontmatter, 'timezone'), nextValue: resolveWrittenEntryTimeZone(values.timezone) },
    { field: 'draft', path: ['draft'], currentValue: getCurrentBooleanValue(frontmatter, 'draft', false), nextValue: values.draft }
  ];

  return buildTextFieldWritePlan(state, fieldMatrix, bodyInput);
};

const buildDevlogWritePlan = (
  state: AdminContentSourceState,
  values: AdminDevlogEditorValues,
  bodyInput?: string
): AdminWritePlan => {
  const issues: AdminContentValidationIssue[] = [];
  const frontmatter = state.rawFrontmatter;
  const timezoneField = resolveEntryTimeZoneField(values.timezone);
  if (timezoneField.error) issues.push(createIssue('timezone', timezoneField.error));

  if (!values.title.trim()) issues.push(createIssue('title', 'frontmatter.title 不能为空'));
  if (!values.project.trim()) issues.push(createIssue('project', 'frontmatter.project 不能为空'));

  const date = resolveProjectsDateWriteText(
    values.date,
    getCurrentTextValue(frontmatter, 'date', ''),
    issues,
    timezoneField.timeZone
  );
  if (date === undefined && !issues.some((issue) => issue.path === 'date')) {
    issues.push(createIssue('date', 'frontmatter.date 不能为空'));
  }
  if (issues.length > 0) {
    return { issues, changedFields: [], patches: [] };
  }

  const fieldMatrix: FrontmatterDiffField[] = [
    { field: 'title', path: ['title'], currentValue: getCurrentOptionalText(frontmatter, 'title'), nextValue: values.title.trim() },
    { field: 'date', path: ['date'], currentValue: getCurrentTextValue(frontmatter, 'date', ''), nextValue: date },
    { field: 'project', path: ['project'], currentValue: getCurrentOptionalText(frontmatter, 'project'), nextValue: values.project.trim() },
    { field: 'projectSlug', path: ['projectSlug'], currentValue: getCurrentOptionalText(frontmatter, 'projectSlug'), nextValue: values.projectSlug.trim() || undefined },
    { field: 'kind', path: ['kind'], currentValue: getCurrentOptionalText(frontmatter, 'kind'), nextValue: values.kind.trim() || undefined },
    { field: 'description', path: ['description'], currentValue: getCurrentOptionalText(frontmatter, 'description'), nextValue: values.description.trim() || undefined },
    { field: 'timezone', path: ['timezone'], currentValue: getCurrentOptionalText(frontmatter, 'timezone'), nextValue: resolveWrittenEntryTimeZone(values.timezone) },
    // 没有 links 字段：外链直接写正文 markdown，不写回 frontmatter
    { field: 'draft', path: ['draft'], currentValue: getCurrentBooleanValue(frontmatter, 'draft', false), nextValue: values.draft }
  ];

  return buildTextFieldWritePlan(state, fieldMatrix, bodyInput);
};

const buildBitsWritePlan = (
  state: AdminContentSourceState,
  values: AdminBitsEditorValues,
  bodyInput?: string
): AdminWritePlan => {
  const next = buildBitsFrontmatterFromValues(values);
  if (!next.frontmatter) {
    return { issues: next.issues, changedFields: [], patches: [] };
  }

  const current = buildBitsCurrentFrontmatter(state);
  const fieldMatrix: FrontmatterDiffField[] = [
    { field: 'title', path: ['title'], currentValue: current.title, nextValue: next.frontmatter.title },
    { field: 'description', path: ['description'], currentValue: current.description, nextValue: next.frontmatter.description },
    { field: 'date', path: ['date'], currentValue: current.date, nextValue: next.frontmatter.date },
    // 只有「合法覆盖且不等于站点时区」才给 next 值；等于站点 / 留空都是 undefined → 删除该键。
    { field: 'timezone', path: ['timezone'], currentValue: current.timezone, nextValue: next.frontmatter.timezone },
    { field: 'tags', path: ['tags'], currentValue: current.tags, nextValue: next.frontmatter.tags },
    { field: 'draft', path: ['draft'], currentValue: current.draft, nextValue: next.frontmatter.draft },
    { field: 'author', path: ['author'], currentValue: current.author, nextValue: next.frontmatter.author },
    { field: 'images', path: ['images'], currentValue: current.images, nextValue: next.frontmatter.images }
  ];

  const { changedFields, patches } = buildFrontmatterDiff(fieldMatrix);

  if (bodyInput !== undefined && bodyInput !== state.bodyText) {
    changedFields.push('body');
  }

  return {
    issues: [],
    changedFields,
    patches,
    ...(bodyInput !== undefined ? { bodyText: bodyInput } : {})
  };
};

export const buildAdminContentWritePlanFromState = async (
  state: AdminContentSourceState,
  frontmatterInput: unknown,
  bodyInput?: string
): Promise<AdminWritePlan & { state: AdminContentSourceState }> => {
  const { collection } = state;
  assertAdminContentEntryWritable(collection);

  if (collection === 'blog') {
    const parsed = parseAdminBlogEditorInput(frontmatterInput);
    if (!parsed.values) {
      return {
        state,
        issues: parsed.issues,
        changedFields: [],
        patches: []
      };
    }

    return {
      state,
      ...(await buildBlogWritePlan(state, parsed.values, bodyInput, {
        publishedAtInputMode: parsed.publishedAtInputMode,
        updatedAtInputMode: parsed.updatedAtInputMode
      }))
    };
  }

  if (collection === 'projects') {
    const parsed = parseAdminProjectsEditorInput(frontmatterInput);
    if (!parsed.values) {
      return { state, issues: parsed.issues, changedFields: [], patches: [] };
    }
    return {
      state,
      ...buildProjectsWritePlan(state, parsed.values, bodyInput)
    };
  }

  if (collection === 'bits') {
    const parsed = parseAdminBitsEditorInput(frontmatterInput);
    if (!parsed.values) {
      return {
        state,
        issues: parsed.issues,
        changedFields: [],
        patches: []
      };
    }

    return {
      state,
      ...buildBitsWritePlan(state, parsed.values, bodyInput)
    };
  }

  if (collection === 'devlog') {
    const parsed = parseAdminDevlogEditorInput(frontmatterInput);
    if (!parsed.values) {
      return { state, issues: parsed.issues, changedFields: [], patches: [] };
    }
    return {
      state,
      ...buildDevlogWritePlan(state, parsed.values, bodyInput)
    };
  }

  return {
    state,
    ...buildAdminAboutWritePlan(state, bodyInput)
  };
};

export const applyAdminContentWritePlan = (
  state: Pick<AdminContentSourceState, 'sourceText'>,
  patches: readonly FrontmatterPatch[],
  bodyText?: string
): string => {
  const nextSourceText = patchMarkdownFrontmatter(state.sourceText, patches);
  return bodyText === undefined ? nextSourceText : replaceMarkdownBody(nextSourceText, bodyText);
};

const createMissingValuesIssue = (field: string, expected: string): AdminContentValidationIssue =>
  createIssue(field, `${expected}`);

/**
 * projects / devlog 的编辑器输入结构一致，只有文本字段集合不同。
 * `textFields` 的顺序即校验顺序，issue 的 path 与文案由字段名推导。
 */
const parseAdminTextEditorInput = <TField extends string>(
  input: unknown,
  textFields: readonly TField[]
): { values?: Record<TField, string> & { draft: boolean }; issues: AdminContentValidationIssue[] } => {
  if (!isRecord(input)) {
    return { issues: [createMissingValuesIssue('frontmatter', 'frontmatter 必须是对象')] };
  }

  const issues: AdminContentValidationIssue[] = [];
  const draft = input.draft;
  if (typeof draft !== 'boolean') {
    return { issues: [createIssue('draft', 'frontmatter.draft 必须是布尔值')] };
  }

  const values: Record<string, string | boolean> = {};
  for (const field of textFields) {
    const value = input[field];
    if (value == null) {
      values[field] = '';
      continue;
    }
    if (typeof value !== 'string') {
      issues.push(createIssue(String(field), `frontmatter.${String(field)} 必须是字符串`));
      values[field] = '';
      continue;
    }
    values[field] = value;
  }
  values.draft = draft;

  return { issues, values: values as unknown as Record<TField, string> & { draft: boolean } };
};

export const parseAdminProjectsEditorInput = (
  input: unknown
): { values?: AdminProjectsEditorValues; issues: AdminContentValidationIssue[] } =>
  parseAdminTextEditorInput(input, [
    'title',
    'subtitle',
    'description',
    'type',
    'icon',
    'image',
    'slug',
    'date',
    'timezone'
  ]);

export const parseAdminDevlogEditorInput = (
  input: unknown
): { values?: AdminDevlogEditorValues; issues: AdminContentValidationIssue[] } =>
  parseAdminTextEditorInput(input, [
    'title',
    'date',
    'project',
    'projectSlug',
    'kind',
    'description',
    'timezone'
  ]);
