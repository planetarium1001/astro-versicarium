import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { BLOG_PUBLIC_SLUG_RE } from './utils/slug-rules';
import { normalizeBitsAvatarPath } from './utils/format';
import { formatContentDateError, parseContentDateInput } from './utils/date-only';
import { getSiteTimezone } from './utils/site-timezone';
import { formatEntryTimezoneError, normalizeEntryTimezone } from './lib/entry-timezone';
import { entryDirLoader } from './lib/content-loader';

const createSlugRule = (field: string) =>
  z
    .string()
    .trim()
    .regex(BLOG_PUBLIC_SLUG_RE, `${field} must be lowercase kebab-case（允许 CJK）`);

const slugRule = createSlugRule('slug');

const versionGroupRule = createSlugRule('versionGroup');

const seriesRule = createSlugRule('series');

const orderRule = z.number().int().min(0);

/**
 * 条目时区（IANA）：缺省跟随站点时区；写了就按它解释无偏移的日期写法。
 * 类型放宽到 unknown，非法值统一在 transform 里给中文字段级提示（非字符串也一样）。
 */
const timezoneRule = z.unknown().optional();

const baseFields = {
  date: z.unknown(),
  timezone: timezoneRule,
  draft: z.boolean().default(false),
  entry: z.boolean().optional(),
  /** 创建时间：新建条目时由写入计划自动写一次，之后作者可手改；缺失按「未知」处理。 */
  createdAt: z.unknown().optional(),
  /** 保存次数：只在确有 diff 的保存里 +1，作者手改则不计数；缺失按 0 处理。 */
  updateCount: orderRule.optional()
};

const blogVersionFields = {
  versionGroup: versionGroupRule.optional(),
  versionLabel: z.string().trim().optional(),
  versionName: z.string().trim().optional(),
  versionSummary: z.string().trim().optional(),
  versionOrder: orderRule.optional()
};

/**
 * 真实的内容系列：同 `series` 的条目构成有序阅读集合，成员是并列的独立文章，
 * 不参与版本判定、不改变公开 URL。与 `blogVersionFields` 正交，两者可同时出现。
 */
const blogSeriesFields = {
  series: seriesRule.optional(),
  seriesName: z.string().trim().optional(),
  seriesOrder: orderRule.optional()
};

/**
 * 项目大版本：当前版本字段写在项目 frontmatter 顶层，`versions` 只放历史版本
 * （不含当前版本；当前版本的日期沿用项目 date）。旧项目不写这些字段时完全不受影响。
 */
const projectVersionFields = {
  versionLabel: z.string().trim().optional(),
  versionName: z.string().trim().optional(),
  versionSummary: z.string().trim().optional(),
  versionOrder: orderRule.optional(),
  versions: z
    .array(
      z.object({
        label: z.string().trim().min(1),
        name: z.string().trim().optional(),
        date: z.unknown(),
        summary: z.string().trim().optional(),
        order: orderRule.optional()
      })
    )
    .optional()
};

type NormalizedDate = {
  date: Date;
  dateText: string;
  hasTime: boolean;
};

type ResolvedEntryTimezone = {
  /** frontmatter 原样（trim 后）的条目时区；未写 / 空白为 undefined。 */
  timezone: string | undefined;
  /** 解析日期用的生效时区：条目时区优先，缺省站点时区。 */
  effectiveTimeZone: string;
};

const hasOwnValue = (value: unknown): boolean =>
  value != null && !(typeof value === 'string' && value.trim() === '');

/**
 * 先校验时区，再决定解析日期用的时区。
 *
 * 非法时区只报 `timezone` 字段并终止解析：时区不可用时拿站点时区去猜日期，
 * 只会把「时区写错了」伪装成日期错位，作者很难查。
 */
const resolveEntryTimezone = (
  value: unknown,
  ctx: z.RefinementCtx
): ResolvedEntryTimezone | null => {
  if (!hasOwnValue(value)) {
    return { timezone: undefined, effectiveTimeZone: getSiteTimezone() };
  }

  const timezone = normalizeEntryTimezone(value);
  if (!timezone) {
    ctx.addIssue({
      code: 'custom',
      path: ['timezone'],
      message: formatEntryTimezoneError()
    });
    return null;
  }

  return { timezone, effectiveTimeZone: timezone };
};

const parseDateOrReport = (
  value: unknown,
  field: string,
  ctx: z.RefinementCtx,
  entryTimezone: ResolvedEntryTimezone
): NormalizedDate | null => {
  const parsed = parseContentDateInput(value, { timeZone: entryTimezone.effectiveTimeZone });
  if (!parsed) {
    ctx.addIssue({
      code: 'custom',
      path: [field],
      message: formatContentDateError(field, {
        timeZone: entryTimezone.effectiveTimeZone,
        timeZoneLabel: entryTimezone.timezone ? '条目时区' : '站点时区'
      })
    });
    return null;
  }
  return parsed;
};

const normalizeDateFields = (
  data: {
    date: unknown;
    publishedAt?: unknown;
    updatedAt?: unknown;
  },
  ctx: z.RefinementCtx,
  entryTimezone: ResolvedEntryTimezone
): {
  date: Date;
  dateText: string;
  dateHasTime: boolean;
  publishedAt?: Date;
  publishedAtText?: string;
  publishedAtHasTime?: boolean;
  updatedAt?: Date;
  updatedAtText?: string;
  updatedAtHasTime?: boolean;
} | null => {
  const date = parseDateOrReport(data.date, 'date', ctx, entryTimezone);
  if (!date) return null;

  let publishedAt: NormalizedDate | null = null;
  if (hasOwnValue(data.publishedAt)) {
    publishedAt = parseDateOrReport(data.publishedAt, 'publishedAt', ctx, entryTimezone);
    if (!publishedAt) return null;
  }

  let updatedAt: NormalizedDate | null = null;
  if (hasOwnValue(data.updatedAt)) {
    updatedAt = parseDateOrReport(data.updatedAt, 'updatedAt', ctx, entryTimezone);
    if (!updatedAt) return null;
  }

  if (updatedAt) {
    // 「更新于」不能早于读者可见的任何一个时间点：锚点取 `date` 与 `publishedAt` 中较晚者。
    // 比较用解析后的绝对时刻（已按条目时区解释），不比较日期文本。
    const anchor = publishedAt && publishedAt.date.valueOf() > date.date.valueOf()
      ? { field: 'publishedAt', value: publishedAt.date.valueOf() }
      : { field: 'date', value: date.date.valueOf() };
    if (updatedAt.date.valueOf() < anchor.value) {
      ctx.addIssue({
        code: 'custom',
        path: ['updatedAt'],
        message: `updatedAt must not be earlier than ${anchor.field}`
      });
      return null;
    }
  }

  return {
    date: date.date,
    dateText: date.dateText,
    dateHasTime: date.hasTime,
    ...(publishedAt
      ? {
          publishedAt: publishedAt.date,
          publishedAtText: publishedAt.dateText,
          publishedAtHasTime: publishedAt.hasTime
        }
      : {}),
    ...(updatedAt
      ? {
          updatedAt: updatedAt.date,
          updatedAtText: updatedAt.dateText,
          updatedAtHasTime: updatedAt.hasTime
        }
      : {})
  };
};

/** 输出条目时区：只写合法值；未写 / 空白不回写空字符串，避免产生多余 frontmatter diff。 */
const spreadEntryTimezone = (timezone: string | undefined): { timezone?: string } =>
  timezone ? { timezone } : {};

/** 剥掉原始 `timezone`：归一化后的值由 `spreadEntryTimezone` 统一回填，未写时不留下空键。 */
const stripTimezoneField = <T extends { timezone?: unknown }>(
  data: T
): Omit<T, 'timezone'> => {
  const { timezone: _timezone, ...rest } = data;
  return rest;
};

/** 剥掉原始日期字段：`date` / `publishedAt` / `updatedAt` 由 transform 归一化后统一输出。 */
const stripRawDateFields = <T extends Record<string, unknown>>(
  data: T
): Omit<T, 'date' | 'publishedAt' | 'updatedAt'> => {
  const { date: _date, publishedAt: _publishedAt, updatedAt: _updatedAt, ...rest } = data;
  return rest;
};

type ContentImageMetadata = {
  src: string;
  width: number;
  height: number;
  format: string;
};

type EntryImageFunction = () => z.ZodType<ContentImageMetadata>;

const httpsUrlRule = z
  .string()
  .trim()
  .url('image URL must be a valid URL')
  .refine((value) => value.startsWith('https://'), 'image URL must use https://');

const createEntryImage = (
  image: EntryImageFunction
): z.ZodType<ContentImageMetadata | string> => z.union([image(), httpsUrlRule]);

const createOptionalEntryImage = (
  image: EntryImageFunction
): z.ZodType<ContentImageMetadata | string | null | undefined> =>
  createEntryImage(image).nullable().optional();

const createOptionalOgImage = (
  image: EntryImageFunction
): z.ZodType<ContentImageMetadata | string | null | undefined> =>
  z
    .union([z.literal('none'), createEntryImage(image)])
    .optional()
    .transform((value) => (value === 'none' ? null : value));

const bitsImage = (image: EntryImageFunction) =>
  z.object({
    src: createEntryImage(image),
    alt: z.string().trim().optional()
  });

const bitsAuthorAvatar = z
  .string()
  .superRefine((value, ctx) => {
    const normalized = normalizeBitsAvatarPath(value);
    if (normalized === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'author.avatar 只允许相对图片路径（例如 author/avatar.png），不要带 public/、不要以 / 开头，也不要使用 URL、..、?、#'
      });
    }
  })
  .transform((value) => normalizeBitsAvatarPath(value) ?? value);

const bitsAuthor = z.object({
  name: z.string().trim().optional(),
  avatar: bitsAuthorAvatar.optional()
});

const blog = defineCollection({
  loader: entryDirLoader({ collection: 'blog' }),
  schema: ({ image }) =>
    z
      .object({
        ...baseFields,
        ...blogVersionFields,
        ...blogSeriesFields,
        title: z.string().trim(),
        description: z.string().trim().optional(),
        publishedAt: z.unknown().optional(),
        updatedAt: z.unknown().optional(),
        tags: z.array(z.string()).default([]),
        slug: slugRule.optional(),
        ogImage: createOptionalOgImage(image),
        ogImageAlt: z.string().trim().optional(),
        articleDateDisplay: z.enum(['published', 'updated', 'both']).optional(),
        cardDateDisplay: z.enum(['published', 'updated', 'both']).optional(),
        dateGranularity: z.enum(['date', 'datetime']).optional(),
        badge: z.string().trim().optional()
      })
      .transform((data, ctx) => {
        const entryTimezone = resolveEntryTimezone(data.timezone, ctx);
        if (!entryTimezone) return z.NEVER;
        const dates = normalizeDateFields(data, ctx, entryTimezone);
        if (!dates) return z.NEVER;
        const { ogImage, ...rest } = stripTimezoneField(stripRawDateFields(data));
        return {
          ...rest,
          ...spreadEntryTimezone(entryTimezone.timezone),
          ...dates,
          ogImage
        };
      })
});

const bits = defineCollection({
  loader: entryDirLoader({ collection: 'bits' }),
  schema: ({ image }) =>
    z
      .object({
        date: z.unknown(),
        timezone: timezoneRule,
        title: z.string().trim().optional(),
        description: z.string().trim().optional(),
        tags: z.array(z.string()).default([]),
        draft: z.boolean().default(false),
        entry: z.boolean().optional(),
        slug: slugRule.optional(),
        images: z.array(bitsImage(image)).optional(),
        author: bitsAuthor.optional()
      })
      .transform((data, ctx) => {
        const entryTimezone = resolveEntryTimezone(data.timezone, ctx);
        if (!entryTimezone) return z.NEVER;
        const date = parseDateOrReport(data.date, 'date', ctx, entryTimezone);
        if (!date) return z.NEVER;
        return {
          ...stripTimezoneField(data),
          ...spreadEntryTimezone(entryTimezone.timezone),
          date: date.date,
          dateText: date.dateText,
          dateHasTime: date.hasTime
        };
      })
});

const projects = defineCollection({
  loader: entryDirLoader({ collection: 'projects' }),
  schema: ({ image }) =>
    z
      .object({
        title: z.string().trim(),
        subtitle: z.string().trim().optional(),
        description: z.string().trim().optional(),
        type: z.string().trim().optional(),
        icon: createOptionalEntryImage(image),
        image: createOptionalEntryImage(image),
        // 同一项目的多个版本文档共享这个稳定键；留空或写成日期形式时按单版本处理，
        // 最新版锚点直接回退到 entry.id 压平后的 `YYYY-MM-DD-title`。
        slug: slugRule.optional(),
        ...projectVersionFields,
        ...baseFields
      })
      .transform((data, ctx) => {
        const entryTimezone = resolveEntryTimezone(data.timezone, ctx);
        if (!entryTimezone) return z.NEVER;
        const date = parseDateOrReport(data.date, 'date', ctx, entryTimezone);
        if (!date) return z.NEVER;

        const rawVersions = data.versions ?? [];
        if (rawVersions.length > 0 && !data.versionLabel) {
          ctx.addIssue({
            code: 'custom',
            path: ['versionLabel'],
            message: 'versions requires versionLabel（历史版本必须有一个当前版本号）'
          });
        }

        const versions = rawVersions.flatMap((version, index) => {
          const parsed = parseDateOrReport(version.date, `versions.${index}.date`, ctx, entryTimezone);
          if (!parsed) return [];
          if (parsed.date.valueOf() > date.date.valueOf()) {
            ctx.addIssue({
              code: 'custom',
              path: [`versions.${index}.date`],
              message: 'versions date must not be later than project date'
            });
          }
          return [
            {
              label: version.label,
              ...(version.name ? { name: version.name } : {}),
              ...(version.summary ? { summary: version.summary } : {}),
              ...(version.order === undefined ? {} : { order: version.order }),
              date: parsed.date,
              dateText: parsed.dateText,
              hasTime: parsed.hasTime
            }
          ];
        });

        return {
          ...stripTimezoneField(data),
          ...spreadEntryTimezone(entryTimezone.timezone),
          ...(data.versions === undefined ? {} : { versions }),
          date: date.date,
          dateText: date.dateText,
          dateHasTime: date.hasTime
        };
      })
});

const devlog = defineCollection({
  loader: entryDirLoader({ collection: 'devlog' }),
  schema: z
    .object({
      title: z.string().trim(),
      project: z.string().trim(),
      projectSlug: createSlugRule('projectSlug').optional(),
      kind: z.string().trim().optional(),
      description: z.string().trim().optional(),
      ...baseFields
    })
    .transform((data, ctx) => {
      const entryTimezone = resolveEntryTimezone(data.timezone, ctx);
      if (!entryTimezone) return z.NEVER;
      const date = parseDateOrReport(data.date, 'date', ctx, entryTimezone);
      if (!date) return z.NEVER;
      return {
        ...stripTimezoneField(data),
        ...spreadEntryTimezone(entryTimezone.timezone),
        date: date.date,
        dateText: date.dateText,
        dateHasTime: date.hasTime
      };
    })
});

const about = defineCollection({
  loader: entryDirLoader({
    collection: 'about',
    fixedPage: { entryId: 'index', sourcePath: 'content/about/index.md' }
  }),
  schema: z.looseObject({})
});

export const collections = { blog, projects, bits, devlog, about };
