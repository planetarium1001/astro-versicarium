import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { BLOG_PUBLIC_SLUG_RE } from './utils/slug-rules';
import { normalizeBitsAvatarPath } from './utils/format';
import { formatContentDateError, parseContentDateInput } from './utils/date-only';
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

const baseFields = {
  date: z.unknown(),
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

const parseDateOrReport = (
  value: unknown,
  field: string,
  ctx: z.RefinementCtx
): NormalizedDate | null => {
  const parsed = parseContentDateInput(value);
  if (!parsed) {
    ctx.addIssue({
      code: 'custom',
      path: [field],
      message: formatContentDateError(field)
    });
    return null;
  }
  return parsed;
};

const hasOwnValue = (value: unknown): boolean =>
  value != null && !(typeof value === 'string' && value.trim() === '');

const normalizeDateFields = (
  data: {
    date: unknown;
    publishedAt?: unknown;
    updatedAt?: unknown;
  },
  ctx: z.RefinementCtx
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
  const date = parseDateOrReport(data.date, 'date', ctx);
  if (!date) return null;

  let publishedAt: NormalizedDate | null = null;
  if (hasOwnValue(data.publishedAt)) {
    publishedAt = parseDateOrReport(data.publishedAt, 'publishedAt', ctx);
    if (!publishedAt) return null;
  }

  let updatedAt: NormalizedDate | null = null;
  if (hasOwnValue(data.updatedAt)) {
    updatedAt = parseDateOrReport(data.updatedAt, 'updatedAt', ctx);
    if (!updatedAt) return null;
  }

  if (updatedAt) {
    // 「更新于」不能早于读者可见的任何一个时间点：锚点取 `date` 与 `publishedAt` 中较晚者。
    // 只与 `date` 比较会放过「发布于 2026-11-20 / 更新于 2026-11-10」这类逆序，
    // 页面（articleDateDisplay: both）与 RSS pubDate 会同时自相矛盾。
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
        const dates = normalizeDateFields(data, ctx);
        if (!dates) return z.NEVER;
        const { ogImage, ...rest } = stripRawDateFields(data);
        return {
          ...rest,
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
        const date = parseDateOrReport(data.date, 'date', ctx);
        if (!date) return z.NEVER;
        return {
          ...data,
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
        const date = parseDateOrReport(data.date, 'date', ctx);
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
          const parsed = parseDateOrReport(version.date, `versions.${index}.date`, ctx);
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
          ...data,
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
      const date = parseDateOrReport(data.date, 'date', ctx);
      if (!date) return z.NEVER;
      return {
        ...data,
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
