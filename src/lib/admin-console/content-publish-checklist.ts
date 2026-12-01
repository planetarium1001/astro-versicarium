/**
 * 发布是一等动作：发布状态派生、发布写入值、发布前检查清单、前台地址与回执文案。
 *
 * 纯函数 + 常量，不碰 DOM、不读站点设置：调用方把「现在 / 今天」当参数传进来，
 * 于是 node 环境可直接单测（`tests/admin-content-publish-checklist.test.ts`）。
 *
 * 写入语法（唯一）：发布 = 只把 `draft` 改成 `false`（可选记录 `publishedAt`）；
 * 转草稿 = 只把 `draft` 改成 `true`。除此之外一个字都不动。
 */

import { flattenEntryIdToSlug } from '../../utils/slug-rules';
import { parseBlogDateInput } from '../../utils/date-only';
import { ADMIN_CONTENT_ACTION_COPY } from './content-copy';
import type { AdminContentCollectionKey } from './content-collections';

export type PublishIntent = 'publish' | 'unpublish';

export type PublishedAtMode = 'keep' | 'now';

export type PublishState = 'draft' | 'published';

/** 可发布的集合：blog / projects / devlog（bits 有独立 workspace 与发布条，不在本模块）。 */
export type PublishableCollectionKey = Extract<AdminContentCollectionKey, 'blog' | 'projects' | 'devlog'>;

type PublishValues = Record<string, unknown> & {
  draft?: boolean;
  publishedAt?: unknown;
  title?: unknown;
  date?: unknown;
  description?: unknown;
  ogImage?: unknown;
  slug?: unknown;
  series?: unknown;
  seriesName?: unknown;
  seriesOrder?: unknown;
  versionGroup?: unknown;
  versionLabel?: unknown;
  versionOrder?: unknown;
};

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** `draft === true` 是唯一状态位；缺失按已发布（与写入矩阵的默认值一致）。 */
export const derivePublishState = (values: { draft?: boolean } | null | undefined): PublishState =>
  values?.draft === true ? 'draft' : 'published';

export const getPublishStateBadgeLabel = (state: PublishState): string =>
  state === 'draft' ? ADMIN_CONTENT_ACTION_COPY.draftBadge : ADMIN_CONTENT_ACTION_COPY.publishedBadge;

/** 发布/转草稿后的提交值：只有 `draft`（发布时可选 `publishedAt`）变化。 */
export const buildPublishValues = <Values extends PublishValues>(
  values: Values,
  input: { intent: PublishIntent; publishedAtMode: PublishedAtMode; nowText: string }
): Values => {
  if (input.intent === 'unpublish') {
    return { ...values, draft: true };
  }

  const existingPublishedAt = asText(values.publishedAt);
  const shouldStampNow = input.publishedAtMode === 'now' && !existingPublishedAt;
  return {
    ...values,
    draft: false,
    publishedAt: shouldStampNow ? input.nowText : values.publishedAt
  };
};

/** 提交前后的字段差异键（发布用例断言「只改一个字段」）。 */
export const diffValueKeys = (
  before: Record<string, unknown>,
  after: Record<string, unknown>
): string[] => {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changed.push(key);
  }
  return changed.sort();
};

export type PublishChecklistLevel = 'blocker' | 'warning' | 'info';

export type PublishChecklistActionId = 'open-info' | 'focus-body';

export type PublishChecklistItem = {
  id:
    | 'title-empty'
    | 'date-invalid'
    | 'description-empty'
    | 'series-order-missing'
    | 'series-name-missing'
    | 'version-orphan'
    | 'future-date'
    | 'og-image-missing'
    | 'slug-empty';
  level: PublishChecklistLevel;
  text: string;
  action?: { id: PublishChecklistActionId; label: string };
};

export type EvaluatePublishChecklistInput = {
  collection: PublishableCollectionKey;
  values: PublishValues;
  /** 站点时区的今天 `YYYY-MM-DD`；判断「发布日期在未来」。 */
  today: string;
};

const isDateParseable = (value: unknown): boolean => parseBlogDateInput(asText(value)) !== null;

/** 只有两个 blocker：标题为空、日期非法。其余全是提醒，不阻断发布。 */
export const evaluatePublishChecklist = ({
  collection,
  values,
  today
}: EvaluatePublishChecklistInput): PublishChecklistItem[] => {
  const items: PublishChecklistItem[] = [];
  if (!asText(values.title)) {
    items.push({
      id: 'title-empty',
      level: 'blocker',
      text: '标题还没有填，填好才能发布。',
      action: { id: 'open-info', label: '去填写' }
    });
  }

  const dateText = asText(values.date);
  if (!isDateParseable(dateText)) {
    items.push({
      id: 'date-invalid',
      level: 'blocker',
      text: '发布日期无法识别：可以写 2026-12-01，也可以写 2026-12-01 14:30 或带时区的 ISO 8601。',
      action: { id: 'open-info', label: '去修改' }
    });
  } else if (today && dateText > today) {
    items.push({
      id: 'future-date',
      level: 'warning',
      text: '发布日期在未来：前台仍会立即显示，要定时发布请先保持草稿。'
    });
  }

  // projects / devlog 没有摘要/系列/版本/分享图这些字段，清单只有上面 1–3 条。
  if (collection !== 'blog') return items;

  if (!asText(values.description)) {
    items.push({
      id: 'description-empty',
      level: 'warning',
      text: '没有摘要：列表卡片、搜索结果与分享卡只会显示标题。',
      action: { id: 'open-info', label: '去补充' }
    });
  }

  const series = asText(values.series);
  if (series && !asText(values.seriesOrder)) {
    items.push({
      id: 'series-order-missing',
      level: 'warning',
      text: '内容系列没有次序：会排在系列末尾（数字越小越靠前）。',
      action: { id: 'open-info', label: '去设置' }
    });
  }
  if (series && !asText(values.seriesName)) {
    items.push({
      id: 'series-name-missing',
      level: 'warning',
      text: '系列名称为空：前台会用系列标识代替显示名。',
      action: { id: 'open-info', label: '去设置' }
    });
  }

  const hasVersionGroup = Boolean(asText(values.versionGroup));
  if (!hasVersionGroup && (asText(values.versionLabel) || asText(values.versionOrder))) {
    items.push({
      id: 'version-orphan',
      level: 'warning',
      text: '填了版本号 / 版本顺序却没填版本组：版本信息不会生效。',
      action: { id: 'open-info', label: '去设置' }
    });
  }

  if (!asText(values.ogImage)) {
    items.push({
      id: 'og-image-missing',
      level: 'info',
      text: '未设置分享图，分享卡不会输出 og:image。',
      action: { id: 'open-info', label: '去设置' }
    });
  }

  if (!asText(values.slug)) {
    items.push({
      id: 'slug-empty',
      level: 'info',
      text: '公开地址别名留空，将使用默认地址。'
    });
  }

  return items;
};

export const hasPublishBlocker = (items: readonly PublishChecklistItem[]): boolean =>
  items.some((item) => item.level === 'blocker');

export const getPublishBlockerCount = (items: readonly PublishChecklistItem[]): number =>
  items.filter((item) => item.level === 'blocker').length;

/** 发布对话框 / 回执条的文案（标题随内容区变；动作词全取 content-copy 常量）。 */
export const getPublishDialogCopy = (
  collection: PublishableCollectionKey,
  intent: PublishIntent
): {
  title: string;
  confirmLabel: string;
  cancelLabel: string;
  checklistTitle: string;
  emptyChecklistText: string;
  publishedAtLegend: string;
  publishedAtKeepLabel: (dateText: string) => string;
  publishedAtNowLabel: (nowText: string) => string;
  unpublishNotice: (path: string) => string;
  footnote: string[];
} => ({
  title: intent === 'publish'
    ? collection === 'blog'
      ? '发布文章'
      : collection === 'projects'
        ? '发布项目'
        : '发布开发日志'
    : '转为草稿',
  confirmLabel: intent === 'publish' ? ADMIN_CONTENT_ACTION_COPY.publish : ADMIN_CONTENT_ACTION_COPY.unpublish,
  cancelLabel: '取消',
  checklistTitle: '发布前检查（不阻断发布）',
  emptyChecklistText: '未发现问题。',
  publishedAtLegend: '公开时间',
  publishedAtKeepLabel: (dateText: string) => `使用发布日期 ${dateText}（不写详细时间）`,
  publishedAtNowLabel: (nowText: string) => `记录当前时刻 ${nowText}`,
  unpublishNotice: (path: string) =>
    `转为草稿后，重新构建网站时前台地址 ${path} 会消失（生产不再构建该页）。草稿只在本机 DEV 可见。`,
  footnote: ['发布会先保存当前全部改动（含正文）。', '重新构建网站后线上才会生效。']
});

/**
 * 条目在前台的公开地址（不含 base 前缀；base 由调用方 `withBase`）。
 *
 * `content-routes.ts` 归单元 03，不提供这个函数；页面头「前台查看」与发布回执
 * 必须**共用本函数**，否则两处地址会漂移（ac-20）。
 *
 * - blog 版本组：用日期路径（每个版本都有自己的 dated route），永远精确到这一版。
 * - blog 独立文章：稳定 slug（`frontmatter.slug` 缺省回退 entryId 压平）。
 * - projects / devlog：公开列表是锚点地址。
 */
export const getAdminContentEntryPublicPath = (input: {
  collection: AdminContentCollectionKey;
  entryId: string;
  slug?: string;
  versionGroup?: string;
}): string => {
  const entrySlug = flattenEntryIdToSlug(input.entryId);
  switch (input.collection) {
    case 'blog':
      return asText(input.versionGroup)
        ? `/blog/${entrySlug}/`
        : `/blog/${asText(input.slug) || entrySlug}/`;
    case 'projects':
      return `/projects/#${input.entryId}`;
    case 'devlog':
      return `/devlog/#${input.entryId}`;
    case 'about':
      return '/about/';
    default:
      return '/bits/';
  }
};

export type PublishReceipt = {
  kind: 'published' | 'unpublished';
  /** 与页面头「前台查看」逐字一致的地址（含 base 前缀时由调用方传入同一字符串）。 */
  href: string;
  /** `href` 的 pathname 部分，用于回执条展示。 */
  path: string;
};

const toPathname = (href: string): string => {
  const withoutBase = href.replace(/^[a-z]+:\/\/[^/]+/iu, '');
  const hashIndex = withoutBase.indexOf('#');
  return hashIndex >= 0 ? withoutBase.slice(0, hashIndex) : withoutBase;
};

export const buildPublishReceipt = (input: {
  kind: PublishReceipt['kind'];
  href: string;
}): PublishReceipt => ({
  kind: input.kind,
  href: input.href,
  path: toPathname(input.href)
});

export const getPublishReceiptText = (receipt: PublishReceipt): string =>
  receipt.kind === 'published'
    ? `已发布：${receipt.path}`
    : `已转为草稿：${receipt.path}（重新构建后下线）`;

export const getPublishReceiptHint = (receipt: PublishReceipt): string =>
  receipt.kind === 'published' ? '重新构建网站后线上生效。' : '前台地址会在下一次构建后消失。';
