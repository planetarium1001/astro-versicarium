/**
 * 信息弹窗的分组单一数据源：组 id、组头文案、字段归属、默认展开规则与折叠态摘要。
 *
 * 为什么单独一层：弹窗（`ArticleInfoDialog` + `FrontmatterSidebar`）与测试都要知道
 * 「哪个字段属于哪一组、首屏展开哪些组、折叠时显示什么摘要」。散在组件里会出现
 * 模板与断言各写一份、改一处漏一处；这里全部是纯函数，可被 node 测试直接调用。
 *
 * 约束：
 * - 文案只写「分组名」；字段名一律走 `content-copy.ts`（`getAdminContentFieldLabel` /
 *   `getAdminContentOrderLabel`），本文件不重复维护集合名与字段名。
 * - 不 import `node:*`，也不 import 会引入 node 内置模块的运行时模块（只 import type）。
 */

import {
  ADMIN_CONTENT_ACTION_COPY,
  ADMIN_CONTENT_FIELD_COPY,
  ADMIN_CONTENT_ORDER_DIRECTION,
  getAdminContentFieldLabel
} from './content-copy';
import type { AdminContentCollectionKey } from './content-collections';

/** 弹窗里可折叠的组；顺序即 DOM 顺序（默认展开的组排在前面）。 */
export type FrontmatterGroupId = 'time' | 'publish' | 'display' | 'ownership' | 'seo';

export type FrontmatterGroupDefinition = {
  id: FrontmatterGroupId;
  /** 组头中文名（唯一来源，组件不得自写）。 */
  title: string;
  /** 组头英文名，仅用于 `title` 提示。 */
  titleEn: string;
  /** 组内字段（frontmatter 键 / 编辑器字段袋键）。 */
  fields: readonly string[];
  /** 首屏是否展开；带 `revealWhen` 的组由现有值决定。 */
  defaultOpen: boolean;
  /** 值满足条件时强制展开（默认展开之外的加分项）。 */
  revealWhen?: (values: object) => boolean;
};

export type FrontmatterLayout = {
  collection: AdminContentCollectionKey;
  /** 不进分组、恒显示在最上面的字段（标题）。 */
  pinnedFields: readonly string[];
  groups: readonly FrontmatterGroupDefinition[];
};

export type FrontmatterResolvedGroup = FrontmatterGroupDefinition & {
  open: boolean;
  /** 折叠态摘要（已格式化，直接渲染）。 */
  summary: string;
  /** 本组的字段级问题数（弹窗组头徽标）。 */
  issueCount: number;
};

export type FrontmatterIssueLike = {
  path: string;
  message: string;
};

const asRecord = (values: object): Record<string, unknown> => values as Record<string, unknown>;

/** 读取编辑器字段袋里的文本字段；数字（seriesOrder 这类）也能读成文本。 */
export const readFrontmatterText = (values: object, field: string): string => {
  const value = asRecord(values)[field];
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
};

export const readFrontmatterFlag = (values: object, field: string): boolean =>
  asRecord(values)[field] === true;

const hasAnyText = (values: object, fields: readonly string[]): boolean =>
  fields.some((field) => readFrontmatterText(values, field).length > 0);

/** blog 的 18 个字段按「提问顺序」分组：时间 → 发布 → 展示 → 归属 → SEO。 */
const BLOG_LAYOUT: FrontmatterLayout = {
  collection: 'blog',
  pinnedFields: ['title'],
  groups: [
    {
      id: 'time',
      title: '时间',
      titleEn: 'Time',
      fields: ['date', 'publishedAt', 'updatedAt', 'timezone'],
      defaultOpen: true
    },
    {
      id: 'publish',
      title: '发布',
      titleEn: 'Publish',
      fields: ['draft'],
      defaultOpen: true
    },
    {
      id: 'display',
      title: '展示',
      titleEn: 'Display',
      fields: ['description', 'tags', 'badge'],
      defaultOpen: true
    },
    {
      id: 'ownership',
      title: '归属',
      titleEn: 'Ownership',
      fields: [
        'series',
        'seriesName',
        'seriesOrder',
        'versionGroup',
        'versionOrder',
        'versionLabel',
        'versionName',
        'versionSummary'
      ],
      defaultOpen: false,
      // 已有系列或版本组时直接展开：改版 / 换系列是这类文章的高频动作。
      revealWhen: (values) => hasAnyText(values, ['series', 'versionGroup'])
    },
    {
      id: 'seo',
      title: 'SEO 与分享',
      titleEn: 'SEO & Share',
      fields: ['slug', 'ogImage', 'ogImageAlt'],
      defaultOpen: false,
      // 只设了公开地址别名不展开（定稿：33% 文章设了 slug，展开会把默认态顶出预算）。
      revealWhen: (values) => hasAnyText(values, ['ogImage', 'ogImageAlt'])
    }
  ]
};

const PROJECTS_LAYOUT: FrontmatterLayout = {
  collection: 'projects',
  pinnedFields: [],
  groups: [
    {
      id: 'time',
      title: '时间',
      titleEn: 'Time',
      fields: ['date', 'timezone'],
      defaultOpen: true
    },
    {
      id: 'publish',
      title: '发布',
      titleEn: 'Publish',
      fields: ['draft'],
      defaultOpen: true
    },
    {
      id: 'display',
      title: '展示',
      titleEn: 'Display',
      fields: ['title', 'subtitle', 'description', 'type'],
      defaultOpen: true
    },
    {
      id: 'seo',
      title: 'SEO 与分享',
      titleEn: 'SEO & Share',
      fields: ['icon', 'image', 'slug'],
      defaultOpen: false,
      revealWhen: (values) => hasAnyText(values, ['icon', 'image'])
    }
  ]
};

const DEVLOG_LAYOUT: FrontmatterLayout = {
  collection: 'devlog',
  pinnedFields: [],
  groups: [
    {
      id: 'time',
      title: '时间',
      titleEn: 'Time',
      fields: ['date', 'timezone'],
      defaultOpen: true
    },
    {
      id: 'publish',
      title: '发布',
      titleEn: 'Publish',
      fields: ['draft'],
      defaultOpen: true
    },
    {
      id: 'display',
      title: '展示',
      titleEn: 'Display',
      fields: ['title', 'kind', 'description'],
      defaultOpen: true
    },
    {
      id: 'ownership',
      title: '归属',
      titleEn: 'Ownership',
      fields: ['project', 'projectSlug'],
      defaultOpen: false,
      revealWhen: (values) => hasAnyText(values, ['project', 'projectSlug'])
    }
  ]
};

const LAYOUTS: Partial<Record<AdminContentCollectionKey, FrontmatterLayout>> = {
  blog: BLOG_LAYOUT,
  projects: PROJECTS_LAYOUT,
  devlog: DEVLOG_LAYOUT
};

/** 有分组的集合返回布局；bits / about 仍平铺（返回 null）。 */
export const getFrontmatterLayout = (
  collection: AdminContentCollectionKey
): FrontmatterLayout | null => LAYOUTS[collection] ?? null;

export const getFrontmatterGroupDefinition = (
  collection: AdminContentCollectionKey,
  groupId: FrontmatterGroupId
): FrontmatterGroupDefinition | null =>
  getFrontmatterLayout(collection)?.groups.find((group) => group.id === groupId) ?? null;

/** 字段 → 组；返回 null 表示该集合没有分组或字段被置顶。 */
export const getFrontmatterGroupForField = (
  collection: AdminContentCollectionKey,
  field: string
): FrontmatterGroupId | null => {
  const layout = getFrontmatterLayout(collection);
  if (!layout) return null;
  return layout.groups.find((group) => group.fields.includes(field))?.id ?? null;
};

/** issue 路径（`seriesOrder` / `tags[0]` / `images[0].src`）→ 组。 */
export const getFrontmatterGroupForIssuePath = (
  collection: AdminContentCollectionKey,
  issuePath: string
): FrontmatterGroupId | null => {
  const field = issuePath.replace(/\[\d+\]/gu, '').split('.')[0] ?? '';
  return getFrontmatterGroupForField(collection, field);
};

/** 组头徽标：每组字段级 issue 数（未归组的 issue 不计）。 */
export const getFrontmatterGroupIssueCounts = (
  collection: AdminContentCollectionKey,
  issues: readonly FrontmatterIssueLike[]
): Record<FrontmatterGroupId, number> => {
  const counts: Record<FrontmatterGroupId, number> = {
    time: 0,
    publish: 0,
    display: 0,
    ownership: 0,
    seo: 0
  };
  for (const issue of issues) {
    const groupId = getFrontmatterGroupForIssuePath(collection, issue.path);
    if (groupId) counts[groupId] += 1;
  }
  return counts;
};

/** 单个字段的标签：文本与方向短语拆开，方向短语进 `.admin-field__label-direction`。 */
export type FrontmatterFieldLabel = {
  text: string;
  direction: string;
};

export const getFrontmatterFieldLabel = (
  collection: AdminContentCollectionKey,
  field: string
): FrontmatterFieldLabel => {
  const direction = Object.prototype.hasOwnProperty.call(ADMIN_CONTENT_ORDER_DIRECTION, field)
    ? ADMIN_CONTENT_ORDER_DIRECTION[field as keyof typeof ADMIN_CONTENT_ORDER_DIRECTION]
    : '';
  // 次序字段的中文名本身不带方向（`getAdminContentFieldLabel` 会拼上方向），
  // 这里取裸名 + 单独的 direction，组件把方向放进 `.admin-field__label-direction`。
  const name = direction
    ? (ADMIN_CONTENT_FIELD_COPY[field] ?? field)
    : (getAdminContentFieldLabel(field, collection) || field);
  return { text: `${name} ${field}`, direction };
};

const readDigestDateTime = (values: object): string =>
  readFrontmatterText(values, 'publishedAt') || readFrontmatterText(values, 'date');

const summarizeTimeGroup = (collection: AdminContentCollectionKey, values: object): string => {
  const status = readFrontmatterFlag(values, 'draft')
    ? ADMIN_CONTENT_ACTION_COPY.draftBadge
    : ADMIN_CONTENT_ACTION_COPY.publishedBadge;
  const instant = readDigestDateTime(values);
  const updatedAt = readFrontmatterText(values, 'updatedAt');
  const timezone = readFrontmatterText(values, 'timezone');
  const parts = [instant || getAdminContentFieldLabel('date', collection), status];
  if (updatedAt) parts.push(`更新于 ${updatedAt}`);
  // 折叠态也要能看出「这条内容用的是哪个时区」：覆盖才显示，跟随站点不占位。
  if (timezone) parts.push(`${getAdminContentFieldLabel('timezone', collection)} ${timezone}`);
  return parts.join(' · ');
};

const summarizePublishGroup = (values: object): string =>
  readFrontmatterFlag(values, 'draft')
    ? ADMIN_CONTENT_ACTION_COPY.draftBadge
    : ADMIN_CONTENT_ACTION_COPY.publishedBadge;

const summarizeDisplayGroup = (collection: AdminContentCollectionKey, values: object): string => {
  const parts: string[] = [];
  const description = readFrontmatterText(values, 'description');
  parts.push(description ? `${getAdminContentFieldLabel('description', collection)}已填` : `${getAdminContentFieldLabel('description', collection)}未填`);

  if (collection === 'blog') {
    const tags = readFrontmatterText(values, 'tagsText')
      .split(/[,，\n]+/u)
      .map((tag) => tag.trim())
      .filter(Boolean);
    parts.push(`${tags.length} 个标签`);
    const badge = readFrontmatterText(values, 'badge');
    if (badge) parts.push(`${getAdminContentFieldLabel('badge', collection)}「${badge}」`);
  }

  return parts.join(' · ');
};

const summarizeOwnershipGroup = (collection: AdminContentCollectionKey, values: object): string => {
  const parts: string[] = [];
  const series = readFrontmatterText(values, 'series');
  if (series) {
    const seriesName = readFrontmatterText(values, 'seriesName') || series;
    const seriesOrder = readFrontmatterText(values, 'seriesOrder');
    parts.push(`${getAdminContentFieldLabel('series', collection)} ${seriesName}${seriesOrder ? `（系列次序 ${seriesOrder}）` : ''}`);
  }

  const versionGroup = readFrontmatterText(values, 'versionGroup');
  if (versionGroup) {
    const versionOrder = readFrontmatterText(values, 'versionOrder');
    parts.push(`${getAdminContentFieldLabel('versionGroup', collection)} ${versionGroup}${versionOrder ? `（版本顺序 ${versionOrder}）` : ''}`);
  }

  if (collection === 'devlog') {
    const project = readFrontmatterText(values, 'project');
    const projectSlug = readFrontmatterText(values, 'projectSlug');
    const label = getAdminContentFieldLabel('project', collection);
    const slugLabel = getAdminContentFieldLabel('projectSlug', collection);
    if (project || projectSlug) {
      parts.push(`${label} ${project || '未填'}${projectSlug ? ` · ${slugLabel} ${projectSlug}` : ''}`);
    }
  }

  return parts.length > 0 ? parts.join('；') : '未设置';
};

const summarizeSeoGroup = (collection: AdminContentCollectionKey, values: object): string => {
  const parts: string[] = [];
  const slug = readFrontmatterText(values, 'slug');
  const slugLabel = getAdminContentFieldLabel('slug', collection);
  parts.push(slug ? `${slugLabel} ${slug}` : `${slugLabel}默认`);

  if (collection === 'blog') {
    const ogImage = readFrontmatterText(values, 'ogImage') || readFrontmatterText(values, 'ogImageAlt');
    parts.push(ogImage ? `${getAdminContentFieldLabel('ogImage', collection)}已设置` : `未设${getAdminContentFieldLabel('ogImage', collection)}`);
  } else {
    const visual = readFrontmatterText(values, 'image') || readFrontmatterText(values, 'icon');
    parts.push(visual ? '视觉资源已设置' : '未设置视觉资源');
  }

  return parts.join(' · ');
};

/** 折叠态摘要：组头右侧那一行；测试直接断言它，避免只靠 DOM 文本。 */
export const summarizeFrontmatterGroup = ({
  collection,
  groupId,
  values
}: {
  collection: AdminContentCollectionKey;
  groupId: FrontmatterGroupId;
  values: object;
}): string => {
  switch (groupId) {
    case 'time':
      return summarizeTimeGroup(collection, values);
    case 'publish':
      return summarizePublishGroup(values);
    case 'display':
      return summarizeDisplayGroup(collection, values);
    case 'ownership':
      return summarizeOwnershipGroup(collection, values);
    case 'seo':
      return summarizeSeoGroup(collection, values);
    default:
      return '';
  }
};

/** 首屏展开哪些组：默认展开 + `revealWhen` 命中；用户手动开合后不再被程序改回。 */
export const getInitialFrontmatterGroupOpen = (
  collection: AdminContentCollectionKey,
  values: object
): Record<FrontmatterGroupId, boolean> => {
  const layout = getFrontmatterLayout(collection);
  const open: Record<FrontmatterGroupId, boolean> = {
    time: false,
    publish: false,
    display: false,
    ownership: false,
    seo: false
  };
  if (!layout) return open;

  for (const group of layout.groups) {
    open[group.id] = group.defaultOpen || Boolean(group.revealWhen?.(values));
  }
  return open;
};

export type ResolveFrontmatterGroupsInput = {
  collection: AdminContentCollectionKey;
  values: object;
  issues?: readonly FrontmatterIssueLike[];
};

/** 弹窗真正渲染的分组：顺序、默认展开、摘要、组头徽标一次算好。 */
export const resolveFrontmatterGroups = ({
  collection,
  values,
  issues = []
}: ResolveFrontmatterGroupsInput): {
  collection: AdminContentCollectionKey;
  pinnedFields: readonly string[];
  groups: readonly FrontmatterResolvedGroup[];
} => {
  const layout = getFrontmatterLayout(collection);
  if (!layout) {
    return { collection, pinnedFields: [], groups: [] };
  }

  const initialOpen = getInitialFrontmatterGroupOpen(collection, values);
  const issueCounts = getFrontmatterGroupIssueCounts(collection, issues);

  return {
    collection,
    pinnedFields: layout.pinnedFields,
    groups: layout.groups.map((group) => ({
      ...group,
      open: initialOpen[group.id],
      summary: summarizeFrontmatterGroup({ collection, groupId: group.id, values }),
      issueCount: issueCounts[group.id]
    }))
  };
};

/** 默认展开组里的可见字段数（ac-1 的「首屏控件 ≤ 8」口径，测试直接断言）。 */
export const countDefaultVisibleFrontmatterFields = (
  collection: AdminContentCollectionKey,
  values: object
): number => {
  const resolved = resolveFrontmatterGroups({ collection, values });
  return resolved.pinnedFields.length + resolved.groups
    .filter((group) => group.open)
    .reduce((total, group) => total + group.fields.length, 0);
};
