import {
  ADMIN_CONTENT_COLLECTION_PAGE_SIZE,
  ADMIN_CONTENT_COLLECTIONS,
  ADMIN_CONTENT_SCOPE_OPTIONS,
  isAdminContentScopeKey,
  type AdminContentCollectionKey,
  type AdminContentScopeKey
} from './content-routes';
import {
  getAdminContentSourceCounts,
  loadAdminContentSourceIndex,
  loadAdminContentSourceIndexWithBody,
  loadAdminContentSourceManifest,
  type AdminContentSourceCountMap,
  type AdminContentSourceIndexItem,
  type AdminContentSourceManifest
} from './content-source-index';
import { getBitAnchorId } from '../bits-public-routing';
import { getTagKeys, isRoutableTagKey, toTagKey } from '../tags';
import { tokenizeSearchQuery } from '../../utils/format';
import {
  getAdminContentCollectionCapability,
  isAdminContentManualOrderCollection,
  type AdminContentManualOrderCollection
} from './content-collections';
import {
  getAdminContentOrderUnitChipLabel,
  getAdminContentOrderUnitChipTitle
} from './content-copy';
import { normalizeOptionalText } from './content-entry-utils';
import { compareByNullableDateDesc } from './content-shared';
import {
  buildAdminContentSeriesGroups,
  compareAdminContentVersions,
  type AdminContentSeriesGroup
} from './content-series';
import {
  collectAdminContentSeriesSlugs,
  describeAdminContentSeriesOrderIssues,
  readAdminContentSeriesOrderDocFile,
  resolveAdminContentSeriesOrder
} from './content-series-order';
import {
  buildAdminContentSeriesOptions,
  buildAdminProjectOptions,
  buildAdminVersionGroupOptions,
  type AdminContentDialogOptions
} from './content-series-options';
import { readAdminContentOrderState } from './content-order-api';

export type AdminContentDraftFilter = 'all' | 'draft' | 'published';
/**
 * 列表排序三态（ac-3 的契约）。
 *
 * - `manual`（默认）：消费源索引已经算好的 `pinned → order → date`，**不再二次重排**。
 *   这是「置顶 / 手工次序」在普通列表生效的唯一路径。
 * - `recent`：按发布日期新→旧，只在 URL 显式 `?sort=recent` 时成立。
 * - `title`：按标题。
 *
 * 「默认」与「显式选发布日期」必须是两个不同的值：修复前默认值就是 `recent`、URL 又从不携带
 * `sort=recent`，于是把默认分支改成「不重排」会让排序控件永久变哑且没有测试会红。
 */
export type AdminContentSortKey = 'manual' | 'recent' | 'title';
type AdminContentConsoleMode = 'overview' | 'search' | 'collection' | 'entry';

/**
 * 列表行数据 = 源索引项 + 集合显示名。
 *
 * 版本位置三个字段（`versionIndex` 升序序号 / `isLatestVersion` / `versionGroupSize`）由
 * `resolveAdminContentVersionGroupStates` / `resolveAdminContentProjectVersionStates` 一次算好带出，
 * ContentRow 直接消费，不在组件里二次推断（否则组头计数与行内「第 N/M 版」会各算一套）。
 */
export type AdminContentIndexItem = AdminContentSourceIndexItem & {
  collectionLabel: string;
};

type AdminContentFilterOption = {
  value: string;
  label: string;
  count: number;
};

type AdminContentScopeOption = {
  value: AdminContentScopeKey;
  label: string;
  count: number;
};

type AdminContentCollectionSection = {
  collection: AdminContentCollectionKey;
  collectionLabel: string;
  totalCount: number;
  filteredCount: number;
  items: AdminContentIndexItem[];
};

type AdminContentFilterState = {
  collection: AdminContentScopeKey;
  query: string;
  queryTokens: string[];
  draft: AdminContentDraftFilter;
  tag: string;
  year: number | null;
  sort: AdminContentSortKey;
  entryId: string;
  page: number;
  /**
   * 内容系列筛选（blog）：`?series=<slug>`；空串表示不筛选。
   * 可选是为了让外部（测试、旧快照）手工构造的 filter state 不必补字段；
   * `getAdminContentFilterState` 的返回值一定同时带上这两个字段。
   */
  series?: string;
  /** 排序模式：仅 `?collection=blog|projects&order=manual` 成立，其它参数被忽略。 */
  isManualOrder?: boolean;
};

type AdminContentFilterHrefUpdates = {
  collection?: AdminContentScopeKey;
  draft?: AdminContentDraftFilter;
  sort?: AdminContentSortKey;
  year?: string | number | null;
};

type AdminContentPagination = {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasPrev: boolean;
  hasNext: boolean;
};

type AdminContentConsolePageData = {
  mode: AdminContentConsoleMode;
  collection: AdminContentScopeKey;
  collectionLabel: string;
  totalCount: number;
  filteredCount: number;
  sections: AdminContentCollectionSection[];
  /**
   * 内容系列层（口径 B）：只对 blog 非空，是列表之外**额外**的一层，
   * 不改变「独立文章 / 版本组」两段的语义与计数。
   * 成员与 `?collection=blog&series=<slug>` 系列视图同源同序（seriesOrder → date → id）；
   * 系列与系列之间的次序来自 `content/blog/_series-order.json`（未启用时 = 成员首次出现序）。
   */
  seriesGroups: AdminContentSeriesGroup<AdminContentIndexItem>[];
  /**
   * 系列间次序的 SSR 快照：客户端保存时必须原样带回 `revision`（并发令牌），
   * 冲突时由服务端 409 给出最新值。不暴露系列层（筛选 / 排序模式 / 系列视图）时为 null。
   */
  seriesOrder: AdminContentSeriesOrderSession | null;
  /**
   * `_series-order.json` 的解析 / 自愈提示（ac-16：失效 slug 必须 UI 可见）。
   * 没有问题时是空数组；只有系列层出现的视图才读取该文件。
   */
  seriesOrderIssues: string[];
  collectionOptions: AdminContentScopeOption[];
  yearOptions: AdminContentFilterOption[];
  filterState: AdminContentFilterState;
  pagination: AdminContentPagination | null;
  hasActiveFilters: boolean;
  /** 新建 / 信息弹窗的选择器数据：由当前索引派生，不需要额外请求。 */
  dialogOptions: AdminContentDialogOptions;
};

/** 系列间次序的 SSR 快照：`revision` 是保存 / 409 的并发令牌。 */
export type AdminContentSeriesOrderSession = {
  revision: string;
  /** 权威系列次序（现存系列的全排列）：列表系列条的实际渲染次序。 */
  series: string[];
  /** `_series-order.json` 是否存在（false = 还没保存过，当前是成员首次出现序）。 */
  exists: boolean;
};

export {
  ADMIN_CONTENT_COLLECTION_PAGE_SIZE,
  ADMIN_CONTENT_COLLECTIONS,
  ADMIN_CONTENT_SCOPE_OPTIONS,
  getAdminContentEntryEditHref,
  getAdminContentEntryListHref,
  isAdminContentCollectionKey,
  isAdminContentScopeKey
} from './content-routes';
export {
  getAdminContentCollectionCapability,
  isAdminContentManualOrderCollection
} from './content-collections';
export type {
  AdminContentCollectionKey,
  AdminContentScopeKey
} from './content-routes';

export const ADMIN_CONTENT_SORT_OPTIONS = [
  { value: 'manual', label: '默认顺序' },
  { value: 'recent', label: '发布日期（新→旧）' },
  { value: 'title', label: '标题（A-Z）' }
] as const satisfies readonly { value: AdminContentSortKey; label: string }[];

/** 默认排序态：三处「默认值」必须同源，避免又出现「默认 = 某个显式值」。 */
export const ADMIN_CONTENT_DEFAULT_SORT: AdminContentSortKey = 'manual';

/** 排序模式的 URL 参数值：`?order=manual`；`order` 只认这一个值。 */
export const ADMIN_CONTENT_ORDER_MODE_VALUE = 'manual' as const;

export type { AdminContentManualOrderCollection };

/**
 * 排序模式入口 URL。只允许 `collection` 与 `order=manual` 两个参数：
 * 筛选 / 搜索 / 年份 / 分页 / 标题排序在模式内全部失效，因此不把它们带进 URL。
 */
export const getAdminContentOrderModeHref = (
  collection: AdminContentManualOrderCollection
): string => {
  const params = new URLSearchParams({ collection, order: ADMIN_CONTENT_ORDER_MODE_VALUE });
  return `/admin/content/?${params.toString()}`;
};

/** 系列筛选视图 URL：`?collection=blog&series=<slug>`；该视图常驻把手（不需先进排序模式）。 */
export const getAdminContentSeriesViewHref = (series: string): string => {
  const params = new URLSearchParams({ collection: 'blog', series });
  return `/admin/content/?${params.toString()}`;
};

/** scope 选项文案：范围下拉里的「全部」按 PRD 叫「全部内容区」。 */
const ALL_CONTENT_SCOPE_LABEL = '全部内容区';

export const ADMIN_CONTENT_DRAFT_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'published', label: '已发布' },
  { value: 'draft', label: '仅草稿' }
] as const satisfies readonly { value: AdminContentDraftFilter; label: string }[];

const COLLECTION_ORDER = new Map<AdminContentCollectionKey, number>(
  ADMIN_CONTENT_COLLECTIONS.map((collection, index) => [collection, index])
);

const getCollectionLabel = (collection: AdminContentCollectionKey): string =>
  getAdminContentCollectionCapability(collection).label;

const shouldUseArticleFilters = (collection: AdminContentScopeKey): boolean =>
  collection !== 'all' && getAdminContentCollectionCapability(collection).articleFilters;

const isAdminContentDraftFilter = (value: string): value is AdminContentDraftFilter =>
  ADMIN_CONTENT_DRAFT_OPTIONS.some((option) => option.value === value);

const isAdminContentSortKey = (value: string): value is AdminContentSortKey =>
  ADMIN_CONTENT_SORT_OPTIONS.some((option) => option.value === value);

const normalizePositiveInteger = (value: string | null): number | null => {
  if (!value) return null;
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const normalizePageNumber = (value: string | null): number => {
  const normalized = normalizeOptionalText(value);
  if (!/^[1-9]\d*$/.test(normalized)) return 1;
  return Number.parseInt(normalized, 10);
};

const normalizeAdminContentTagFilter = (value: string | null): string => {
  const key = toTagKey(normalizeOptionalText(value));
  return isRoutableTagKey(key) ? key : '';
};

const buildYearOptions = (items: readonly AdminContentIndexItem[]): AdminContentFilterOption[] => {
  const counts = new Map<number, number>();
  for (const item of items) {
    if (item.year === null) continue;
    counts.set(item.year, (counts.get(item.year) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .sort((left, right) => right[0] - left[0])
    .map(([value, count]) => ({
      value: String(value),
      label: String(value),
      count
    }));
};

const getContentCollectionTotalCount = (collectionCounts: AdminContentSourceCountMap): number =>
  ADMIN_CONTENT_COLLECTIONS.reduce((total, collection) => total + collectionCounts[collection], 0);

const buildCollectionOptions = (collectionCounts: AdminContentSourceCountMap): AdminContentScopeOption[] => {
  const totalCount = getContentCollectionTotalCount(collectionCounts);
  return ADMIN_CONTENT_SCOPE_OPTIONS.map((option) => ({
    value: option.value,
    // 范围下拉只有「全部」需要改口径文案；集合名一律来自 content-collections 的单一来源。
    label: option.value === 'all' ? ALL_CONTENT_SCOPE_LABEL : option.label,
    count: option.value === 'all'
      ? totalCount
      : collectionCounts[option.value]
  }));
};

type LoadContentIndexItemsOptions = {
  includeSearchText: boolean;
};

const withCollectionLabel = (item: AdminContentSourceIndexItem): AdminContentIndexItem => ({
  ...item,
  collectionLabel: getCollectionLabel(item.collection)
});

const loadCollectionItems = async (
  manifest: AdminContentSourceManifest,
  collection: AdminContentCollectionKey,
  includeSearchText: boolean
): Promise<AdminContentIndexItem[]> => {
  const items = includeSearchText
    ? await loadAdminContentSourceIndexWithBody(manifest, collection)
    : await loadAdminContentSourceIndex(manifest, collection);
  return items.map(withCollectionLabel);
};

const loadContentIndexItems = async (
  manifest: AdminContentSourceManifest,
  collections: readonly AdminContentCollectionKey[],
  options: LoadContentIndexItemsOptions
): Promise<AdminContentIndexItem[]> => {
  const collectionItems = await Promise.all(
    collections.map((collection) => loadCollectionItems(manifest, collection, options.includeSearchText))
  );
  return collectionItems.flat();
};

const getAdminContentScopeLabel = (collection: AdminContentScopeKey): string =>
  collection === 'all' ? ALL_CONTENT_SCOPE_LABEL : getCollectionLabel(collection);

const getAdminContentVisibleCollections = (collection: AdminContentScopeKey): readonly AdminContentCollectionKey[] =>
  collection === 'all' ? ADMIN_CONTENT_COLLECTIONS : [collection];

const orderAdminContentItemsByRecent = (items: readonly AdminContentIndexItem[]): AdminContentIndexItem[] =>
  items.slice().sort((left, right) => {
    const dateOrder = compareByNullableDateDesc(left.date, right.date);
    if (dateOrder !== 0) return dateOrder;
    const collectionOrder = (COLLECTION_ORDER.get(left.collection) ?? 0) - (COLLECTION_ORDER.get(right.collection) ?? 0);
    if (collectionOrder !== 0) return collectionOrder;
    return left.id.localeCompare(right.id, 'en');
  });

export const getAdminContentFilterState = (searchParams: URLSearchParams): AdminContentFilterState => {
  const collectionValue = normalizeOptionalText(searchParams.get('collection'));
  const collection: AdminContentScopeKey = isAdminContentScopeKey(collectionValue) ? collectionValue : 'all';
  const query = normalizeOptionalText(searchParams.get('q'));
  const queryTokens = tokenizeSearchQuery(query);
  const entryId = normalizeOptionalText(searchParams.get('entryId'));
  const page = normalizePageNumber(searchParams.get('page'));
  const orderValue = normalizeOptionalText(searchParams.get('order'));
  const seriesValue = normalizeOptionalText(searchParams.get('series'));

  if (collection === 'all') {
    // 全部内容只支持 q 元信息搜索；状态、标签、年份、排序和分页属于具体 collection scope。
    return {
      collection,
      query,
      queryTokens,
      draft: 'all',
      tag: '',
      year: null,
      sort: ADMIN_CONTENT_DEFAULT_SORT,
      entryId: '',
      page: 1,
      series: '',
      isManualOrder: false
    };
  }

  if (entryId) {
    // entryId 是源文件精确定位模式，优先于筛选和搜索，避免公开 slug 与源文件身份混用。
    return {
      collection,
      query: '',
      queryTokens: [],
      draft: 'all',
      tag: '',
      year: null,
      sort: ADMIN_CONTENT_DEFAULT_SORT,
      entryId,
      page: 1,
      series: '',
      isManualOrder: false
    };
  }

  // 排序模式：只有 blog / projects + order=manual 成立；collection=all 与其它集合一律忽略 order。
  if (orderValue === ADMIN_CONTENT_ORDER_MODE_VALUE && isAdminContentManualOrderCollection(collection)) {
    // 模式内筛选 / 搜索 / 年份 / 状态 / 分页 / 标题排序全部强制重置，一屏内就是完整集合。
    return {
      collection,
      query: '',
      queryTokens: [],
      draft: 'all',
      tag: '',
      year: null,
      sort: ADMIN_CONTENT_DEFAULT_SORT,
      entryId: '',
      page: 1,
      series: '',
      isManualOrder: true
    };
  }

  // 系列筛选视图：只对 blog 生效，且只按系列取成员；其余筛选一并重置，避免只重排可见子集。
  const series = collection === 'blog' ? normalizeOptionalText(seriesValue) : '';
  if (series) {
    return {
      collection,
      query: '',
      queryTokens: [],
      draft: 'all',
      tag: '',
      year: null,
      sort: ADMIN_CONTENT_DEFAULT_SORT,
      entryId: '',
      page: 1,
      series,
      isManualOrder: false
    };
  }

  if (!shouldUseArticleFilters(collection)) {
    return {
      collection,
      query,
      queryTokens: tokenizeSearchQuery(query),
      draft: 'all',
      tag: '',
      year: null,
      sort: ADMIN_CONTENT_DEFAULT_SORT,
      entryId: '',
      page: 1,
      series: '',
      isManualOrder: false
    };
  }

  const draftValue = normalizeOptionalText(searchParams.get('draft'));
  const sortValue = normalizeOptionalText(searchParams.get('sort'));
  const year = normalizePositiveInteger(searchParams.get('year'));

  return {
    collection,
    query,
    queryTokens: tokenizeSearchQuery(query),
    draft: isAdminContentDraftFilter(draftValue) ? draftValue : 'all',
    tag: normalizeAdminContentTagFilter(searchParams.get('tag')),
    year,
    sort: isAdminContentSortKey(sortValue) ? sortValue : ADMIN_CONTENT_DEFAULT_SORT,
    entryId: '',
    page,
    series: '',
    isManualOrder: false
  };
};

export const filterAdminContentItems = (
  items: readonly AdminContentIndexItem[],
  filterState: AdminContentFilterState
): AdminContentIndexItem[] => {
  if (filterState.entryId) {
    return items.filter((item) => item.collection === filterState.collection && item.id === filterState.entryId);
  }

  const tagKey = normalizeAdminContentTagFilter(filterState.tag);
  const queryTokens = filterState.queryTokens;

  const filteredItems = items.filter((item) => {
    if (filterState.collection !== 'all' && item.collection !== filterState.collection) return false;
    const articleFilters = getAdminContentCollectionCapability(item.collection).articleFilters;
    if (articleFilters && filterState.draft === 'draft' && !item.isDraft) return false;
    if (articleFilters && filterState.draft === 'published' && item.isDraft) return false;
    if (articleFilters && tagKey && !getTagKeys(item.tags).includes(tagKey)) return false;
    if (articleFilters && filterState.year !== null && item.year !== filterState.year) return false;
    if (queryTokens.length > 0 && !queryTokens.every((token) => item.searchHaystack.includes(token))) return false;
    return true;
  });

  if (filterState.sort === 'title') {
    return filteredItems.slice().sort((left, right) => {
      const titleOrder = left.title.localeCompare(right.title, 'zh-Hans-CN');
      if (titleOrder !== 0) return titleOrder;
      return left.id.localeCompare(right.id, 'en');
    });
  }

  // recent 只在 URL 显式 `?sort=recent` 时成立。
  // manual（默认）直接交出源索引顺序：`content-source-index` 已按 `_order.json` 的
  // pinned → order → date 排好，这里再按日期排一次就等于把置顶 / 手工序整段丢弃（ac-2 的缺陷）。
  if (filterState.sort === 'recent') return orderAdminContentItemsByRecent(filteredItems);
  return filteredItems;
};

export const getAdminContentFilterHref = (
  filterState: Pick<AdminContentFilterState, 'collection' | 'query' | 'draft' | 'sort' | 'year'>,
  updates: AdminContentFilterHrefUpdates = {},
  contentHref = '/admin/content/'
): string => {
  const nextCollection = updates.collection ?? filterState.collection;
  const params = new URLSearchParams();
  if (filterState.query) params.set('q', filterState.query);

  if (nextCollection !== 'all') {
    const nextCapability = getAdminContentCollectionCapability(nextCollection);
    const nextDraft = updates.draft ?? filterState.draft;
    const nextSort = updates.sort ?? filterState.sort;
    const nextYear = updates.year !== undefined ? updates.year : filterState.year;

    params.set('collection', nextCollection);
    if (nextCapability.articleFilters) {
      if (nextDraft !== 'all') params.set('draft', nextDraft);
      // 无条件写 sort：三态（manual / recent / title）在 URL 里一一对应，
      // 「选回默认」才有链接可点；只在非默认时写会让「默认」与「显式选默认」不可区分。
      params.set('sort', nextSort);
      if (nextYear !== null && nextYear !== '') params.set('year', String(nextYear));
    }
  }

  const queryString = params.toString();
  return queryString ? `${contentHref}?${queryString}` : contentHref;
};

/**
 * 版本分组的窗口完整性键：blog 用 versionGroup，projects 用 projectSlug。
 * 内容系列（series）不参与这里：系列成员是并列的独立文章，不是同一个内容的不同版本。
 */
const getAdminContentVersionGroupKey = (item: AdminContentIndexItem): string | null => {
  if (item.versionGroup) return `versionGroup:${item.versionGroup}`;
  if (item.collection === 'projects' && item.projectSlug) return `project:${item.projectSlug}`;
  return null;
};

/**
 * 集合页分页窗口不能拆散版本组：窗口内出现任一版本时，
 * 把同组其余版本也纳入同一批 items，顺序仍保持集合原有排序。
 */
const expandSectionItemsWithVersionGroups = (
  sectionItems: readonly AdminContentIndexItem[],
  startIndex: number,
  endIndex: number
): AdminContentIndexItem[] => {
  const windowEnd = Math.min(Math.max(endIndex, startIndex), sectionItems.length);
  const windowItems = sectionItems.slice(startIndex, windowEnd);
  const windowGroupKeys = new Set<string>();
  const windowItemIds = new Set<string>();

  for (const item of windowItems) {
    windowItemIds.add(item.id);
    const groupKey = getAdminContentVersionGroupKey(item);
    if (groupKey) windowGroupKeys.add(groupKey);
  }

  if (windowGroupKeys.size === 0) return windowItems;

  return sectionItems.filter((item) => {
    if (windowItemIds.has(item.id)) return true;
    const groupKey = getAdminContentVersionGroupKey(item);
    return groupKey !== null && windowGroupKeys.has(groupKey);
  });
};

const buildAdminContentCollectionSections = (
  collectionCounts: AdminContentSourceCountMap,
  filteredItems: readonly AdminContentIndexItem[],
  collection: AdminContentScopeKey,
  options: { startIndex?: number; endIndex?: number } = {}
): AdminContentCollectionSection[] => {
  const visibleCollections = getAdminContentVisibleCollections(collection);

  return visibleCollections.map((sectionCollection) => {
    const sectionItems = filteredItems.filter((item) => item.collection === sectionCollection);
    const { startIndex, endIndex } = options;
    // 总览渲染每个集合的全部条目，只有集合页分页才传窗口；窗口内仍补齐版本组。
    const visibleItems = startIndex !== undefined && endIndex !== undefined
      ? expandSectionItemsWithVersionGroups(sectionItems, startIndex, endIndex)
      : sectionItems;
    const totalCount = collectionCounts[sectionCollection];

    return {
      collection: sectionCollection,
      collectionLabel: getCollectionLabel(sectionCollection),
      totalCount,
      filteredCount: sectionItems.length,
      items: visibleItems
    };
  });
};

const getAdminContentConsoleMode = (filterState: AdminContentFilterState): AdminContentConsoleMode => {
  if (filterState.entryId) return 'entry';
  if (filterState.collection === 'all') {
    return filterState.queryTokens.length > 0 ? 'search' : 'overview';
  }
  return 'collection';
};

const buildAdminContentPagination = (
  totalItems: number,
  requestedPage: number,
  pageSize: number
): { pagination: AdminContentPagination; startIndex: number; endIndex: number } => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.min(Math.max(requestedPage, 1), totalPages);
  const startIndex = (page - 1) * pageSize;

  return {
    pagination: {
      page,
      pageSize,
      totalItems,
      totalPages,
      hasPrev: page > 1,
      hasNext: page < totalPages
    },
    startIndex,
    endIndex: startIndex + pageSize
  };
};

/** 从内容索引导出弹窗选择器数据：系列 / 版本组来自 blog，项目来自 projects，零新增请求。 */
const buildAdminContentDialogOptions = (
  items: readonly AdminContentIndexItem[]
): AdminContentDialogOptions => {
  const blogItems = items.filter((item) => item.collection === 'blog');
  const projectItems = items.filter((item) => item.collection === 'projects');
  return {
    series: buildAdminContentSeriesOptions(blogItems),
    versionGroups: buildAdminVersionGroupOptions(blogItems),
    projects: buildAdminProjectOptions(projectItems)
  };
};

/**
 * 内容系列层只在「没有收窄成员的列表视图」出现。
 *
 * 理由：系列拖拽要对**整组**成员 ×10 重编号（10/20/30…）。搜索、状态 / 标签 / 年份筛选
 * 都会改变成员集合，若只看到子集就保存，会把看不见的成员撞上重复的 `seriesOrder`。
 * 排序模式与 `?series=` 系列视图本身已经是一屏完整的系列 / 集合，不再叠加这一层。
 */
const shouldExposeAdminContentSeriesGroups = (
  mode: AdminContentConsoleMode,
  filterState: AdminContentFilterState
): boolean =>
  (mode === 'overview' || mode === 'collection')
  && !filterState.isManualOrder
  && !(filterState.series ?? '')
  && filterState.queryTokens.length === 0
  && filterState.draft === 'all'
  && filterState.tag === ''
  && filterState.year === null;

/**
 * 内容系列层的 SSR 装配：分组 + 「系列之间」的次序 + 解析 / 自愈提示。
 *
 * 系列层永远给出**完整**成员（不受分页窗口截断），否则拖拽重编号会与看不见的成员撞值；
 * 只从条目派生现存系列集合（不在页面渲染时二次扫描磁盘）：页面加载的 `items` 已经是
 * blog 集合的全部条目，写盘侧的 `listAdminContentSeriesSlugs()` 与这里口径一致（trim 后非空）。
 * 系列层被收窄视图关闭时既不读文件也不产出 issues（零代价）。
 */
const buildAdminContentPageSeriesGroups = async (
  mode: AdminContentConsoleMode,
  filterState: AdminContentFilterState,
  items: readonly AdminContentIndexItem[]
): Promise<{
  groups: AdminContentSeriesGroup<AdminContentIndexItem>[];
  seriesOrder: AdminContentSeriesOrderSession | null;
  seriesOrderIssues: string[];
}> => {
  if (!shouldExposeAdminContentSeriesGroups(mode, filterState)) {
    return { groups: [], seriesOrder: null, seriesOrderIssues: [] };
  }

  const blogItems = items.filter((item) => item.collection === 'blog');
  const existingSlugs = collectAdminContentSeriesSlugs(blogItems.map((item) => item.series));
  if (existingSlugs.length === 0) {
    return { groups: [], seriesOrder: null, seriesOrderIssues: [] };
  }

  const { doc, status, problem } = await readAdminContentSeriesOrderDocFile();
  const resolved = resolveAdminContentSeriesOrder(doc, existingSlugs);

  return {
    groups: buildAdminContentSeriesGroups(blogItems, resolved.series),
    seriesOrder: {
      revision: resolved.revision,
      series: resolved.series,
      exists: status !== 'missing'
    },
    seriesOrderIssues: describeAdminContentSeriesOrderIssues(resolved.issues, problem)
  };
};

export const getAdminContentConsolePageData = async (
  searchParams: URLSearchParams
): Promise<AdminContentConsolePageData> => {
  const filterState = getAdminContentFilterState(searchParams);
  const mode = getAdminContentConsoleMode(filterState);
  const visibleCollections = getAdminContentVisibleCollections(filterState.collection);
  // 正文派生文本成本较高，只在单 collection 搜索时加载；全部内容搜索仅匹配元信息。
  const includeSearchText = mode === 'collection'
    && filterState.queryTokens.length > 0
    && filterState.collection !== 'all'
    && getAdminContentCollectionCapability(filterState.collection).bodySearch;
  const manifest = await loadAdminContentSourceManifest();
  const collectionCounts = getAdminContentSourceCounts(manifest);
  const items = await loadContentIndexItems(manifest, visibleCollections, { includeSearchText });
  const filteredItems = filterAdminContentItems(items, filterState);
  // 分页只属于具体 collection scope；总览不截断任何集合，避免静默隐藏条目。
  // 排序模式与系列视图必须一屏看到完整单元集合，分页一律关闭（否则拖拽写回的顺序不完整）。
  const shouldPaginate = filterState.collection !== 'all'
    && getAdminContentCollectionCapability(filterState.collection).pagination
    && !filterState.isManualOrder
    && !(filterState.series ?? '');
  const pageWindow = mode === 'collection' && shouldPaginate
    ? buildAdminContentPagination(filteredItems.length, filterState.page, ADMIN_CONTENT_COLLECTION_PAGE_SIZE)
    : null;
  const sections = buildAdminContentCollectionSections(
    collectionCounts,
    filteredItems,
    filterState.collection,
    pageWindow
      ? { startIndex: pageWindow.startIndex, endIndex: pageWindow.endIndex }
      : {}
  );
  const seriesLayer = await buildAdminContentPageSeriesGroups(mode, filterState, items);

  return {
    mode,
    collection: filterState.collection,
    collectionLabel: getAdminContentScopeLabel(filterState.collection),
    totalCount: getContentCollectionTotalCount(collectionCounts),
    filteredCount: filteredItems.length,
    sections,
    seriesGroups: seriesLayer.groups,
    seriesOrder: seriesLayer.seriesOrder,
    seriesOrderIssues: seriesLayer.seriesOrderIssues,
    collectionOptions: buildCollectionOptions(collectionCounts),
    yearOptions: buildYearOptions(items),
    filterState,
    pagination: pageWindow?.pagination ?? null,
    dialogOptions: buildAdminContentDialogOptions(items),
    hasActiveFilters:
      mode !== 'overview'
      || filterState.query.length > 0
      || filterState.draft !== 'all'
      || filterState.tag.length > 0
      || filterState.year !== null
      || filterState.sort !== ADMIN_CONTENT_DEFAULT_SORT
      || filterState.entryId.length > 0
      || (filterState.series ?? '').length > 0
      || Boolean(filterState.isManualOrder)
  };
};

export const getAdminContentPublicFallbackLabel = (item: AdminContentIndexItem): string => {
  if (item.isDraft) {
    return 'draft 条目默认不暴露公开页';
  }

  if (item.collection === 'about') {
    return 'about 当前使用固定公开路由 /about/';
  }

  if (item.collection === 'bits') {
    const anchorId = getBitAnchorId(item.slug ?? item.id);
    return `公开定位依赖 /bits/ 分页与锚点（${anchorId}）`;
  }

  return '当前条目未生成公开页链接';
};


export type AdminContentOrderSession = {
  collection: AdminContentManualOrderCollection;
  /** 组指纹：保存 / 置顶请求必须原样带回，冲突时由服务端 409 给出最新值。 */
  revision: string;
  pinned: string[];
  order: string[];
  /** 每个展示单元的排序时间戳（毫秒）：取消置顶时按日期补位要用。 */
  dates: Record<string, number>;
  supportsPinned: boolean;
  /**
   * `_order.json` 里引用了**已删除条目**的失效键（ac-35）。
   *
   * `pinned` 经过 `applyContentOrder` 的自愈过滤后只剩现存键，所以失效键在本页
   * 没有任何其它可见信号；只从 `readAdminContentOrderState().issues.unknownKeys` 透出，
   * 由客户端渲染「N 条失效置顶」提示 + 清理入口。
   */
  issues: string[];
};

/**
 * 排序模式的 SSR 数据：`_order.json` 的权威次序 + 组指纹。
 * 只在 blog / projects 的列表页读取；普通筛选视图不付这份文件读取代价。
 */
export const loadAdminContentOrderSession = async (
  collection: AdminContentManualOrderCollection
): Promise<AdminContentOrderSession> => {
  const state = await readAdminContentOrderState(collection);
  return {
    collection,
    revision: state.revision,
    pinned: state.pinned,
    order: state.order,
    dates: Object.fromEntries(state.units.map((unit) => [unit.key, unit.date])),
    supportsPinned: collection === 'blog',
    issues: [...(state.issues.unknownKeys ?? [])]
  };
};

export type AdminContentOrderRow = {
  /** `_order.json` 的展示单元键（版本组共用同一个键）。 */
  key: string;
  /** 代表条目：版本组 / 项目取组内最新版。 */
  item: AdminContentIndexItem;
  title: string;
  dateLabel: string;
  /** 单元内版本数：blog 版本组 / projects 项目 > 1 时显示。 */
  memberCount: number;
  pinned: boolean;
  /** 1-based 位次（作者看到 1..N）。 */
  position: number;
  /**
   * 展示单元的聚合 chip（替代旧的行前缀「版本组：」与日期列里的「N 个版本」）。
   * blog 版本组 = `2 个版本`；projects = `项目标识：x · 3 个版本`；单版本单元为 null。
   */
  unitChip: { label: string; title: string } | null;
};

/**
 * 排序模式的一行 = 一个展示单元（`_order.json` 的一个键）。
 * 版本组的多个版本收敛成一行，组内版本不再产生可拖行键（ac-16）。
 */
export const buildAdminContentOrderRows = ({
  items,
  session
}: {
  items: readonly AdminContentIndexItem[];
  session: AdminContentOrderSession;
}): AdminContentOrderRow[] => {
  const membersByKey = new Map<string, AdminContentIndexItem[]>();
  for (const item of items) {
    const key = item.orderKey?.trim() ?? '';
    if (!key) continue;
    const members = membersByKey.get(key);
    if (members) {
      members.push(item);
    } else {
      membersByKey.set(key, [item]);
    }
  }

  const pinnedSet = new Set(session.pinned);
  const sequence = [...session.pinned, ...session.order];
  const rows: AdminContentOrderRow[] = [];

  for (const key of sequence) {
    const members = membersByKey.get(key);
    if (!members || members.length === 0) continue;
    const representative = members.slice().sort(compareAdminContentVersions)[0]!;
    const memberCount = members.length;
    const isVersionGroup = session.collection === 'blog' && Boolean(representative.versionGroup);
    const isProject = session.collection === 'projects';
    const projectSlug = representative.projectSlug?.trim() || key;
    // 行内不出现任何类型前缀：聚合信息（几个版本 / 项目标识）走一枚 chip，文案由 content-copy 生成。
    const unitChipLabel = getAdminContentOrderUnitChipLabel({
      memberCount,
      projectSlug: isProject ? projectSlug : null,
      hasVersionGroup: isVersionGroup
    });
    rows.push({
      key,
      item: representative,
      title: representative.title,
      dateLabel: representative.dateLabel,
      memberCount,
      pinned: pinnedSet.has(key),
      position: rows.length + 1,
      unitChip: unitChipLabel
        ? {
            label: unitChipLabel,
            title: getAdminContentOrderUnitChipTitle({
              title: representative.title,
              memberCount,
              hasVersionGroup: isVersionGroup
            })
          }
        : null
    });
  }

  return rows;
};

export type AdminContentSeriesViewRow = {
  /** 展示单元键（版本组共用键；同一篇的不同版本不会重复出现）。 */
  key: string;
  /** 版本组代表条目：`seriesOrder` 只写在代表条目的 frontmatter 上。 */
  entryId: string;
  item: AdminContentIndexItem;
  title: string;
  dateLabel: string;
  /** 当前 frontmatter `seriesOrder`；null 表示未设置（排在末位）。 */
  seriesOrder: number | null;
  position: number;
};

export type AdminContentSeriesView = {
  slug: string;
  name: string;
  rows: AdminContentSeriesViewRow[];
};

/**
 * 系列筛选视图的成员行：与公开端 `buildBlogSeriesIndexFromGroups` 同一套排序
 * （seriesOrder 升序 → date 升序 → id），保证后台看到的第 N 篇就是读者看到的第 N 篇。
 *
 * 实现委托 `buildAdminContentSeriesGroups`：系列视图与列表里的「内容系列」小节
 * 必须是同一套分组 / 排序，不允许各写一遍。
 */
export const buildAdminContentSeriesView = ({
  items,
  slug
}: {
  items: readonly AdminContentIndexItem[];
  slug: string;
}): AdminContentSeriesView | null => {
  const normalizedSlug = normalizeOptionalText(slug);
  if (!normalizedSlug) return null;

  const group = buildAdminContentSeriesGroups(
    items.filter((item) => item.collection === 'blog')
  ).find((candidate) => candidate.slug === normalizedSlug);
  if (!group) return null;

  return {
    slug: group.slug,
    name: group.name,
    rows: group.rows.map((row) => ({
      key: row.key,
      entryId: row.entryId,
      item: row.item,
      title: row.item.title,
      dateLabel: row.item.dateLabel,
      seriesOrder: row.seriesOrder,
      position: row.position
    }))
  };
};
