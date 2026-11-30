import {
  getCollection,
  type CollectionEntry,
  type CollectionKey
} from 'astro:content';
import { existsSync } from 'node:fs';
import { deriveMarkdownText, truncateText } from '../utils/excerpt';
import {
  buildBlogRouting,
  getBlogEntryHrefMap,
  getBlogStableSlug,
  getBlogVersionInfo,
  type BlogRouteInfo,
  type BlogRoutingResult
} from './blog-routing';
import { buildBlogSeriesIndex, type BlogSeriesGroup } from './blog-series';
import { getContentImageSrc } from './content-image';
import {
  applyContentOrder,
  hasContentOrderKeys,
  resolveContentOrderKey,
  type ContentOrderCollection
} from './content-order';
import { readContentOrderDocFile, type ContentOrderDocFileRead } from './content-entry-files';
import { deriveEntryDescription, renderEntryBody } from './entry-body';
import {
  buildProjectGroups,
  buildProjectResolver,
  collectProjectDevlogUpdates,
  type ProjectDevlogUpdate,
  type ProjectGroup,
  type ProjectVersionItem
} from './project-routing';
import type { TrailingLink } from './trailing-links';
export { createWithBase } from '../utils/format';
export { getBlogEntryHrefMap } from './blog-routing';

type OrderBy<K extends CollectionKey> = (a: CollectionEntry<K>, b: CollectionEntry<K>) => number;
type CollectionEntryWithSourcePath = {
  filePath?: unknown;
};
type CollectionEntryDataWithDraft = {
  draft?: unknown;
};

export type GetPublishedOptions<K extends CollectionKey> = {
  orderBy?: OrderBy<K>;
  includeDraft?: boolean;
};

// 列表页 SSR 渲染全部条目，筛选与分页由客户端负责。

const isContentSourceFilePresent = <K extends CollectionKey>(entry: CollectionEntry<K>): boolean => {
  if (!import.meta.env.DEV) return true;

  // DEV-only 同步 existsSync 防御，仅服务公开页 / 公开内容 getter 在 dev preview 下避免显示已删除条目。
  const filePath = (entry as CollectionEntryWithSourcePath).filePath;
  return typeof filePath !== 'string' || filePath.length === 0 || existsSync(filePath);
};

const isDraftContentEntry = <K extends CollectionKey>(entry: CollectionEntry<K>): boolean =>
  (entry.data as CollectionEntryDataWithDraft).draft === true;

export async function getPublished<K extends CollectionKey>(
  name: K,
  opts: GetPublishedOptions<K> = {}
) {
  const prod = import.meta.env.PROD;
  const includeDraft = opts.includeDraft ?? !prod;
  const filter = includeDraft ? undefined : (entry: CollectionEntry<K>) => !isDraftContentEntry(entry);
  const items = (await getCollection(name, filter)).filter(isContentSourceFilePresent);

  if (!opts.orderBy) return items;
  return items.slice().sort(opts.orderBy);
}

export type BlogEntry = CollectionEntry<'blog'>;
type ProjectsEntry = CollectionEntry<'projects'>;
type DevlogEntry = CollectionEntry<'devlog'>;

type AnchorListQueryOptions = { includeDraft?: boolean };

const orderByEntryDateDesc = <Entry extends { data: { date: Date } }>(
  a: Entry,
  b: Entry
): number => b.data.date.valueOf() - a.data.date.valueOf();

const orderByEntryDateDescThenId = <Entry extends { id: string; data: { date: Date } }>(
  a: Entry,
  b: Entry
): number => {
  const dateOrder = orderByEntryDateDesc(a, b);
  if (dateOrder !== 0) return dateOrder;
  // 同日期条目以 entryId 升序为第二键，保证构建可复现
  return a.id.localeCompare(b.id, 'en');
};

const orderBlogVersions = (a: BlogEntry, b: BlogEntry): number => {
  const dateOrder = orderByEntryDateDesc(a, b);
  if (dateOrder !== 0) return dateOrder;
  const versionOrder = (b.data.versionOrder ?? 0) - (a.data.versionOrder ?? 0);
  if (versionOrder !== 0) return versionOrder;
  return a.id.localeCompare(b.id, 'en');
};

/**
 * 手工顺序表（`_order.json`）的读取入口：页面、后台与测试共用。
 *
 * 返回 `doc` 与 `status`：只有 `status === 'ok'` 才能应用顺序。坏 JSON / `schema` 不匹配 /
 * 字段类型错误时 `status` 为 `invalid`，此时 `doc` 里可能还留着解析出来的 `pinned`/`order`，
 * 调用方必须回退日期序（这也正是控制台警告与 `docs/content.md` 的承诺）。
 */
export const getContentOrderDoc = async (
  collection: ContentOrderCollection
): Promise<ContentOrderDocFileRead> => readContentOrderDocFile(collection);

/** blog 列表项的排序单元：一个版本组一个键，组内按日期倒序（即输入次序）。 */
const BLOG_ORDER_ACCESSOR = {
  key: (item: BlogListItem): string => resolveContentOrderKey(item.entry, 'blog'),
  time: (item: BlogListItem): number => item.entry.data.date.valueOf()
};

/** 项目排序单元：一个项目一个键，时间取最新版日期。 */
const PROJECT_ORDER_ACCESSOR = {
  key: (group: ProjectGroup<ProjectsEntry>): string => group.orderKey,
  time: (group: ProjectGroup<ProjectsEntry>): number => group.latest.entry.data.date.valueOf(),
  supportsPinned: false
};

/** projects：列表型集合，无详情路由，公开定位为 `/projects/#<anchor>`（旧调用保留）。 */
export const getVisibleProjects = async (
  options: AnchorListQueryOptions = {}
): Promise<ProjectsEntry[]> => {
  const entries = await getPublished('projects', {
    ...(options.includeDraft === undefined ? {} : { includeDraft: options.includeDraft }),
    orderBy: orderByEntryDateDesc
  });
  return entries;
};

export type ProjectDialogVersion = {
  version: ProjectVersionItem<ProjectsEntry>;
  bodyHtml: string;
  hasBody: boolean;
  links: TrailingLink[];
  description: string | null;
  type: string | null;
  icon: string | null;
  image: string | null;
};

export type ProjectDialogItem = {
  group: ProjectGroup<ProjectsEntry>;
  /** 文档版本按最新优先排序，legacy `versions[]` 元数据追加在末尾（不可打开）。 */
  versions: ProjectDialogVersion[];
  updates: ProjectDevlogUpdate[];
};

export type ProjectDialogQueryOptions = AnchorListQueryOptions & { base?: string };

/**
 * 按共享稳定 slug 分组的项目列表：每个项目只保留最新版卡片。
 * 排序 date DESC → versionOrder DESC → entryId ASC，最新版在首位。
 */
export const getVisibleProjectGroups = async (
  options: AnchorListQueryOptions = {}
): Promise<ProjectGroup<ProjectsEntry>[]> => buildProjectGroups(await getVisibleProjects(options));

/**
 * 按 `content/projects/_order.json` 排好序的项目分组：`/projects/` 与后台项目列表共用。
 * 顺序表缺失、损坏或整份不可用时保持日期倒序（现状）。
 */
export const getOrderedVisibleProjectGroups = async (
  options: AnchorListQueryOptions = {}
): Promise<ProjectGroup<ProjectsEntry>[]> => {
  const groups = await getVisibleProjectGroups(options);
  const { doc, status } = await getContentOrderDoc('projects');
  if (status !== 'ok' || !hasContentOrderKeys(doc)) return groups;
  return applyContentOrder(groups, doc, PROJECT_ORDER_ACCESSOR).ordered;
};

/**
 * 项目弹窗视图模型：每个文档版本一份正文与元信息；legacy `versions[]` 只有元数据，
 * 不生成额外弹窗。devlog 通过稳定 slug / 旧 entry.id / 唯一显示名解析到项目。
 */
export const getVisibleProjectDialogItems = async (
  options: ProjectDialogQueryOptions = {}
): Promise<ProjectDialogItem[]> => {
  const query = options.includeDraft === undefined ? {} : { includeDraft: options.includeDraft };
  const [groups, devlogs] = await Promise.all([
    getOrderedVisibleProjectGroups(query),
    getVisibleDevlogs(query)
  ]);
  const base = options.base ?? (import.meta.env.BASE_URL || '/');
  const resolver = buildProjectResolver(groups);
  const updatesByGroupKey = collectProjectDevlogUpdates(resolver, devlogs);

  return Promise.all(
    groups.map(async (group): Promise<ProjectDialogItem> => {
      const versions = await Promise.all(
        group.versions.map(async (version): Promise<ProjectDialogVersion> => {
          if (!version.hasDocument) {
            return {
              version,
              bodyHtml: '',
              hasBody: false,
              links: [],
              description: null,
              type: null,
              icon: null,
              image: null
            };
          }

          const entry = version.entry;
          const body = entry.body ?? '';
          const hasBody = body.trim().length > 0;
          const { html, links } = hasBody
            ? await renderEntryBody(body, base)
            : { html: '', links: [] as TrailingLink[] };

          return {
            version,
            bodyHtml: html,
            hasBody,
            links,
            description: deriveEntryDescription(entry.data.description, body),
            type: entry.data.type?.trim() || null,
            icon: getContentImageSrc(entry.data.icon),
            image: getContentImageSrc(entry.data.image)
          };
        })
      );

      return { group, versions, updates: updatesByGroupKey.get(group.key) ?? [] };
    })
  );
};

/** devlog：列表型集合，无详情路由，公开定位为 `/devlog/#<entryId>`。 */
export const getVisibleDevlogs = async (
  options: AnchorListQueryOptions = {}
): Promise<DevlogEntry[]> => {
  const entries = await getPublished('devlog', {
    ...(options.includeDraft === undefined ? {} : { includeDraft: options.includeDraft }),
    orderBy: orderByEntryDateDescThenId
  });
  return entries;
};
type BlogQueryOptions = Pick<GetPublishedOptions<'blog'>, 'includeDraft'>;
type BlogDerivedText = {
  plainText: string;
  text: string;
  excerpt: string;
};

export const getBlogSlug = (entry: BlogEntry) => getBlogStableSlug(entry);

export type BlogListItem = {
  entry: BlogEntry;
  href: string;
  isLatest: boolean;
  versionLabel: string;
  latestHref: string;
  /** 版本组稳定键（frontmatter `versionGroup`），与内容系列无关。 */
  versionGroup: string | null;
  versionCount: number;
};

export type BlogRouteEntry = BlogRouteInfo<BlogEntry> & {
  prev: { href: string; title: string } | null;
  next: { href: string; title: string } | null;
};

const shouldMemoizeBlogQueries = import.meta.env.PROD;
const MAX_BLOG_INDEX_TEXT = 600;

let sortedblogsPromise: Promise<BlogEntry[]> | null = null;
let visibleblogsPromise: Promise<BlogEntry[]> | null = null;
const BlogDerivedTextById = new Map<string, BlogDerivedText>();
const warnedMissingPublishedAt = new Set<string>();

const cloneBlogEntries = (entries: readonly BlogEntry[]) => entries.slice();

const shouldUseDefaultBlogCache = (includeDraft?: boolean) =>
  shouldMemoizeBlogQueries && includeDraft !== true;

const warnMissingPublishedAt = (entries: readonly BlogEntry[]) => {
  if (!import.meta.env.PROD) return;
  for (const entry of entries) {
    if (entry.data.draft === true || entry.data.publishedAt) continue;
    if (warnedMissingPublishedAt.has(entry.id)) continue;
    warnedMissingPublishedAt.add(entry.id);
    console.warn(
      `[astro-whono] blog "${entry.id}" has no publishedAt; falling back to date ${entry.data.dateText ?? entry.data.date.toISOString()}.`
    );
  }
};

const loadSortedblogs = async ({ includeDraft }: BlogQueryOptions = {}) => {
  const blogs = await getPublished('blog', {
    ...(includeDraft === undefined ? {} : { includeDraft }),
    orderBy: orderBlogVersions
  });
  warnMissingPublishedAt(blogs);
  // 构建期校验版本组/slug/route 冲突；任何公开查询都会先触发。
  buildBlogRouting(blogs);
  return blogs;
};

const buildBlogDerivedText = (entry: BlogEntry): BlogDerivedText => {
  const { plainText, excerptText } = deriveMarkdownText(entry.body ?? '');

  return {
    plainText,
    text: plainText.length > MAX_BLOG_INDEX_TEXT ? plainText.slice(0, MAX_BLOG_INDEX_TEXT) : plainText,
    excerpt: truncateText(excerptText, 120)
  };
};

export function getBlogDerivedText(entry: BlogEntry): BlogDerivedText {
  if (!shouldMemoizeBlogQueries) {
    return buildBlogDerivedText(entry);
  }

  let derivedText = BlogDerivedTextById.get(entry.id);
  if (!derivedText) {
    derivedText = buildBlogDerivedText(entry);
    BlogDerivedTextById.set(entry.id, derivedText);
  }

  return derivedText;
}

export async function getSortedblogs(options: BlogQueryOptions = {}) {
  if (!shouldUseDefaultBlogCache(options.includeDraft)) {
    return loadSortedblogs(options);
  }

  sortedblogsPromise ??= loadSortedblogs();
  return cloneBlogEntries(await sortedblogsPromise);
}

/** 全部公开版本，用于首页、博客列表与站内搜索。 */
export async function getVisibleblogs(options: BlogQueryOptions = {}) {
  if (!shouldUseDefaultBlogCache(options.includeDraft)) {
    return getSortedblogs(options);
  }

  visibleblogsPromise ??= getSortedblogs();
  return cloneBlogEntries(await visibleblogsPromise);
}

export async function getVisibleBlogRouting(
  options: BlogQueryOptions = {}
): Promise<BlogRoutingResult<BlogEntry>> {
  return buildBlogRouting(await getVisibleblogs(options));
}

/**
 * 同系列文章索引：文章页侧栏、列表卡片与筛选面板共用，同一版本组只占一行。
 * 条目需要的系列名 / 阅读序号 / 成员总数都从这里反查（`buildEntrySeriesLookup`），
 * `BlogListItem` 因此只带版本组信息，同一件事不在两处各存一份。
 */
export async function getVisibleBlogSeriesIndex(
  options: BlogQueryOptions = {}
): Promise<Map<string, BlogSeriesGroup>> {
  const entries = await getVisibleblogs(options);
  return buildBlogSeriesIndex(entries, buildBlogRouting(entries));
}

export async function getVisibleBlogListItems(
  options: BlogQueryOptions = {}
): Promise<BlogListItem[]> {
  const entries = await getVisibleblogs(options);
  const routing = buildBlogRouting(entries);
  const hrefByEntryId = getBlogEntryHrefMap(routing);
  const versionCountByEntryId = new Map<string, number>();
  for (const group of routing.groups) {
    for (const version of group.versions) {
      versionCountByEntryId.set(version.id, group.versions.length);
    }
  }

  const items = entries.map((entry) => {
    const info = getBlogVersionInfo(routing, entry);
    return {
      entry,
      href: hrefByEntryId.get(entry.id) ?? `/blog/${getBlogSlug(entry)}/`,
      isLatest: info.isLatest,
      versionLabel: info.versionLabel,
      latestHref: info.latestHref,
      versionGroup: info.versionGroup,
      versionCount: versionCountByEntryId.get(entry.id) ?? 1
    } satisfies BlogListItem;
  });

  // `/blog/`、首页与 `/blog/index.json` 共享同一份手工顺序；
  // `/archive/`、RSS、sitemap 走 `getVisibleblogs`，仍按日期序（见 docs/content.md）。
  // 空表 / 缺失 = 完全保持现状（含版本组成员按日期散布的原样），不做多余重排；
  // 坏 JSON / 坏 schema / 字段类型错误（status 非 ok）同样回退日期序。
  const { doc, status } = await getContentOrderDoc('blog');
  if (status !== 'ok' || !hasContentOrderKeys(doc)) return items;
  return applyContentOrder(items, doc, BLOG_ORDER_ACCESSOR).ordered;
}

export async function getVisibleBlogRouteEntries(
  options: BlogQueryOptions = {}
): Promise<BlogRouteEntry[]> {
  const entries = await getVisibleblogs(options);
  const routing = buildBlogRouting(entries);
  const hrefByEntryId = getBlogEntryHrefMap(routing);
  const neighborsByEntryId = new Map<string, {
    prev: { href: string; title: string } | null;
    next: { href: string; title: string } | null;
  }>();

  entries.forEach((entry, index) => {
    const prev = entries[index - 1] ?? null;
    const next = entries[index + 1] ?? null;
    neighborsByEntryId.set(entry.id, {
      prev: prev
        ? { href: hrefByEntryId.get(prev.id) ?? `/blog/${getBlogSlug(prev)}/`, title: prev.data.title }
        : null,
      next: next
        ? { href: hrefByEntryId.get(next.id) ?? `/blog/${getBlogSlug(next)}/`, title: next.data.title }
        : null
    });
  });

  return routing.routes.map((route) => ({
    ...route,
    ...(neighborsByEntryId.get(route.entry.id) ?? { prev: null, next: null })
  }));
}
