/**
 * 系列 / 版本组 / 项目选择器的选项数据与选中补丁（纯函数，可 node 测）。
 *
 * 数据来源是后台已有的 `AdminContentSourceIndexItem`：不新增接口、不落 JSON 缓存，
 * 列表页 SSR 时把索引投影成选项，弹窗与新建弹窗共用同一份实现。
 * 成员计数字段（`seriesTotal` / `versionGroupSize`）已经由 `content-source-index` 算好，
 * 本模块只做「分组、排序、取最近日期、算下一个次序」。
 */

import { BLOG_PUBLIC_SLUG_RE } from '../../utils/slug-rules';

export type AdminContentSeriesOption = {
  /** frontmatter `series`。 */
  slug: string;
  /** 排序后第一个非空 `seriesName`，缺省回退 slug。 */
  name: string;
  /** 系列成员数（版本组去重后）。 */
  memberCount: number;
  /** 最近一篇的日期文本（YYYY-MM-DD 或空串）。 */
  latestDateText: string;
  /** 新成员默认次序 = max(seriesOrder) + 1；全缺省为 1。 */
  nextOrder: number;
  /**
   * 成员真实 `seriesOrder`（按阅读次序升序，缺失排末位）。
   * 位次提示只能用它算「第 N/M 篇」；手工构造的旧选项可省略，省略时不给位次。
   */
  memberOrders?: readonly (number | null)[];
};

export type AdminVersionGroupOption = {
  slug: string;
  latestDateText: string;
  versionCount: number;
  nextOrder: number;
  /** 成员真实 `versionOrder`（升序，缺失排末位）；拿不到成员时省略，不猜位次。 */
  memberOrders?: readonly (number | null)[];
};

export type AdminProjectOption = {
  slug: string;
  title: string;
  versionCount: number;
  latestDateText: string;
};

/**
 * 选项源：`AdminContentSourceIndexItem` 的结构子集。
 * 用结构子集而不是直接 import 索引类型，测试可以只构造关心的字段。
 */
export type AdminSeriesOptionSource = {
  id?: string | null;
  series?: string | null;
  seriesName?: string | null;
  seriesOrder?: number | null;
  seriesTotal?: number | null;
  date?: Date | null;
  dateLabel?: string | null;
  versionGroup?: string | null;
  versionOrder?: number | null;
  versionGroupSize?: number | null;
  isLatestVersion?: boolean | null;
  projectSlug?: string | null;
  project?: string | null;
  title?: string | null;
};

export type AdminProjectOptionSource = AdminSeriesOptionSource;

type SeriesOptionSource = AdminSeriesOptionSource;

const normalizeText = (value: string | null | undefined): string => value?.trim() ?? '';

const readOrder = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** 日期键：优先真实 Date，其次日期文本（ISO 文本可直接按字典序比较）。 */
const readDateKey = (item: SeriesOptionSource): string => {
  if (item.date instanceof Date && !Number.isNaN(item.date.valueOf())) {
    return item.date.toISOString().slice(0, 10);
  }
  const label = normalizeText(item.dateLabel);
  return /^\d{4}-\d{2}-\d{2}$/u.test(label) ? label : '';
};

/** 版本组去重键：同一版本组的多个版本文档只算一个成员。 */
const readMemberKey = (item: SeriesOptionSource): string =>
  normalizeText(item.versionGroup ?? undefined) || normalizeText(item.id ?? undefined) || readDateKey(item);

const maxOrder = (orders: readonly (number | null | undefined)[]): number => {
  let max = 0;
  for (const order of orders) {
    const value = readOrder(order);
    if (value !== null && value > max) max = value;
  }
  return max;
};

/** 成员次序升序、缺失排末位（与公开端系列阅读次序一致）。 */
const sortMemberOrders = (orders: readonly (number | null)[]): (number | null)[] =>
  [...orders].sort((left, right) => {
    const leftOrder = left ?? Number.POSITIVE_INFINITY;
    const rightOrder = right ?? Number.POSITIVE_INFINITY;
    if (leftOrder === rightOrder) return 0;
    return leftOrder < rightOrder ? -1 : 1;
  });

const compareByDateDesc = (left: string, right: string): number => (left < right ? 1 : left > right ? -1 : 0);

type SeriesCandidate = {
  order: number | null;
  dateKey: string;
  id: string;
  name: string;
  memberKey: string;
};

const compareSeriesCandidates = (left: SeriesCandidate, right: SeriesCandidate): number => {
  const leftOrder = left.order ?? Number.POSITIVE_INFINITY;
  const rightOrder = right.order ?? Number.POSITIVE_INFINITY;
  if (leftOrder !== rightOrder) return leftOrder < rightOrder ? -1 : 1;
  const dateOrder = left.dateKey < right.dateKey ? -1 : left.dateKey > right.dateKey ? 1 : 0;
  if (dateOrder !== 0) return dateOrder;
  return left.id.localeCompare(right.id, 'en');
};

/** 系列选项：按最近更新排在前面，方便「刚写的系列」直接可选。 */
export const buildAdminContentSeriesOptions = (
  items: readonly SeriesOptionSource[]
): AdminContentSeriesOption[] => {
  const buckets = new Map<string, SeriesCandidate[]>();
  const totals = new Map<string, number>();
  // 日期在去重之前收集：同一版本组的最新版日期必须参与「最近一篇」。
  const latestDates = new Map<string, string>();

  for (const item of items) {
    const slug = normalizeText(item.series);
    if (!slug) continue;
    const dateKey = readDateKey(item);
    if (dateKey && dateKey > (latestDates.get(slug) ?? '')) latestDates.set(slug, dateKey);
    const memberKey = readMemberKey(item);
    const candidate: SeriesCandidate = {
      order: readOrder(item.seriesOrder),
      dateKey,
      id: normalizeText(item.id),
      name: normalizeText(item.seriesName),
      memberKey
    };
    const bucket = buckets.get(slug);
    if (bucket) {
      if (!bucket.some((entry) => entry.memberKey === memberKey)) bucket.push(candidate);
    } else {
      buckets.set(slug, [candidate]);
    }
    const total = readOrder(item.seriesTotal);
    if (total !== null) totals.set(slug, Math.max(totals.get(slug) ?? 0, total));
  }

  const options: AdminContentSeriesOption[] = [];
  for (const [slug, candidates] of buckets) {
    candidates.sort(compareSeriesCandidates);
    const name = candidates.find((candidate) => candidate.name)?.name ?? slug;
    const latestDateText = latestDates.get(slug) ?? '';
    const memberCount = Math.max(totals.get(slug) ?? 0, candidates.length);
    options.push({
      slug,
      name,
      memberCount,
      latestDateText,
      nextOrder: maxOrder(candidates.map((candidate) => candidate.order)) + 1,
      memberOrders: candidates.map((candidate) => candidate.order)
    });
  }

  return options.sort((left, right) =>
    compareByDateDesc(left.latestDateText, right.latestDateText) || left.name.localeCompare(right.name, 'zh-Hans'));
};

/** 版本组选项：`slug · 最新 date · N 个版本`。 */
export const buildAdminVersionGroupOptions = (
  items: readonly SeriesOptionSource[]
): AdminVersionGroupOption[] => {
  const buckets = new Map<string, SeriesOptionSource[]>();
  for (const item of items) {
    const slug = normalizeText(item.versionGroup);
    if (!slug) continue;
    const bucket = buckets.get(slug);
    if (bucket) bucket.push(item);
    else buckets.set(slug, [item]);
  }

  const options: AdminVersionGroupOption[] = [];
  for (const [slug, members] of buckets) {
    const latestDateText = members
      .map((member) => readDateKey(member))
      .filter(Boolean)
      .sort(compareByDateDesc)[0] ?? '';
    const declaredSize = members
      .map((member) => readOrder(member.versionGroupSize))
      .reduce<number>((max, value) => (value !== null && value > max ? value : max), 0);
    options.push({
      slug,
      latestDateText,
      // 成员数按组内条目数兜底：`versionGroupSize` 由索引算好，两者应一致。
      versionCount: Math.max(declaredSize, members.length),
      nextOrder: maxOrder(members.map((member) => member.versionOrder)) + 1,
      memberOrders: sortMemberOrders(members.map((member) => readOrder(member.versionOrder)))
    });
  }

  return options.sort((left, right) =>
    compareByDateDesc(left.latestDateText, right.latestDateText) || left.slug.localeCompare(right.slug, 'en'));
};

const compareProjectCandidates = (left: SeriesOptionSource, right: SeriesOptionSource): number =>
  compareByDateDesc(readDateKey(left), readDateKey(right))
  || Number(Boolean(right.isLatestVersion)) - Number(Boolean(left.isLatestVersion));

/** 项目选项：devlog / 项目新建的归属选择器。 */
export const buildAdminProjectOptions = (
  items: readonly AdminProjectOptionSource[]
): AdminProjectOption[] => {
  const buckets = new Map<string, SeriesOptionSource[]>();
  for (const item of items) {
    const slug = normalizeText(item.projectSlug) || normalizeText(item.project);
    if (!slug) continue;
    const bucket = buckets.get(slug);
    if (bucket) bucket.push(item);
    else buckets.set(slug, [item]);
  }

  const options: AdminProjectOption[] = [];
  for (const [slug, members] of buckets) {
    const sorted = [...members].sort(compareProjectCandidates);
    const memberKeys = new Set(members.map((member) => readMemberKey(member)));
    const latestDateText = sorted.map((member) => readDateKey(member)).filter(Boolean)[0] ?? '';
    const declaredSize = members
      .map((member) => readOrder(member.versionGroupSize))
      .reduce<number>((max, value) => (value !== null && value > max ? value : max), 0);
    options.push({
      slug,
      title: sorted.map((member) => normalizeText(member.title)).find(Boolean) ?? slug,
      versionCount: Math.max(declaredSize, memberKeys.size),
      latestDateText
    });
  }

  return options.sort((left, right) =>
    compareByDateDesc(left.latestDateText, right.latestDateText) || left.title.localeCompare(right.title, 'zh-Hans'));
};

export type AdminSeriesSelection = { series: string; seriesName: string; seriesOrder: string };

export type AdminSeriesSelectionChange =
  | { kind: 'option'; option: AdminContentSeriesOption }
  | { kind: 'clear' }
  | { kind: 'create'; draft: { slug: string; name: string } };

/**
 * 选中补丁（r2-a 3.3 节的表）：
 * - 选中已有选项：换了系列就改名与次序；同一个系列保持现值（避免无意义 diff）。
 * - 选「不加入系列」：三键清空。
 * - 新建系列：`seriesOrder = 1`（新系列的第一篇）。
 */
export const buildSeriesSelectionPatch = ({
  current,
  change
}: {
  current: AdminSeriesSelection;
  change: AdminSeriesSelectionChange;
}): AdminSeriesSelection => {
  if (change.kind === 'clear') {
    return { series: '', seriesName: '', seriesOrder: '' };
  }

  if (change.kind === 'create') {
    return {
      series: change.draft.slug.trim(),
      seriesName: change.draft.name.trim(),
      seriesOrder: '1'
    };
  }

  const { option } = change;
  const sameSeries = current.series.trim() === option.slug;
  return {
    series: option.slug,
    seriesName: sameSeries && current.seriesName.trim() ? current.seriesName : option.name,
    seriesOrder: sameSeries && current.seriesOrder.trim() ? current.seriesOrder : String(option.nextOrder)
  };
};

export type AdminContentMemberPosition = { index: number; total: number };

/** 位次解析：只认正整数字符串（`seriesOrder` / `versionOrder` 都「从 1 开始」）。 */
const readOrderText = (value: string): number | null => {
  const trimmed = value.trim();
  if (!/^\d+$/u.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return parsed > 0 ? parsed : null;
};

const readSeriesMemberOrders = (
  option: Pick<AdminContentSeriesOption, 'memberCount' | 'memberOrders'>
): { orders: number[]; total: number } | null => {
  const memberOrders = option.memberOrders;
  if (!memberOrders?.length) return null;
  const total = Math.max(option.memberCount, memberOrders.length);
  // 成员次序少于声明的成员数时算不出唯一位次：宁可少显示，不要算错。
  if (memberOrders.length < total) return null;
  return {
    orders: memberOrders
      .map((value) => readOrder(value))
      .filter((value): value is number => value !== null),
    total
  };
};

/** 位次 = 排在前面的成员数 + 1；同一个次序被多个成员占用时无法给出唯一位次。 */
const buildMemberPosition = (
  orders: readonly number[],
  order: number,
  total: number
): AdminContentMemberPosition | null => {
  if (orders.filter((candidate) => candidate === order).length > 1) return null;
  const index = orders.filter((candidate) => candidate < order).length + 1;
  return index <= total ? { index, total } : null;
};

/**
 * 系列位次：按成员真实 `seriesOrder` 升序（缺失排末位）求 `index`/`total`。
 *
 * 不能拿 `seriesOrder` 原文当序号（10/20/30 编码会把第 1 篇显示成「第 10 篇」）；
 * 选项没带成员次序、次序重复或不落在成员集合里时返回 null（宁可少显示，不要算错）。
 */
export const resolveAdminContentSeriesPosition = (
  option: Pick<AdminContentSeriesOption, 'memberCount' | 'memberOrders'>,
  seriesOrder: string
): AdminContentMemberPosition | null => {
  const order = readOrderText(seriesOrder);
  if (order === null) return null;
  const members = readSeriesMemberOrders(option);
  if (!members) return null;
  return buildMemberPosition(members.orders, order, members.total);
};

/**
 * 版本组位次：按成员真实 `versionOrder` 升序求 `index`/`total`（`第 N/M 版`）。
 * 成员次序缺失（排位不确定）或重复时返回 null，不显示位次。
 */
export const resolveAdminContentVersionGroupPosition = (
  option: Pick<AdminVersionGroupOption, 'versionCount' | 'memberOrders'>,
  versionOrder: string
): AdminContentMemberPosition | null => {
  const order = readOrderText(versionOrder);
  const memberOrders = option.memberOrders;
  if (order === null || !memberOrders?.length) return null;
  const total = Math.max(option.versionCount, memberOrders.length);
  if (memberOrders.length < total) return null;
  const orders: number[] = [];
  for (const value of memberOrders) {
    const parsed = readOrder(value);
    if (parsed === null) return null;
    orders.push(parsed);
  }
  return buildMemberPosition(orders, order, total);
};

/** 位次文案：`第 2/3 篇` / `第 1/2 版`。 */
export const formatAdminContentMemberPosition = (
  position: AdminContentMemberPosition,
  unit: '篇' | '版'
): string => `第 ${position.index}/${position.total} ${unit}`;

/** 侧栏提示：拿不到真实位次时返回空串（不显示位次，也不猜）。 */
export const getAdminSeriesMemberPositionText = (
  option: Pick<AdminContentSeriesOption, 'memberCount' | 'memberOrders'>,
  seriesOrder: string
): string => {
  const position = resolveAdminContentSeriesPosition(option, seriesOrder);
  return position ? formatAdminContentMemberPosition(position, '篇') : '';
};

export const getAdminVersionGroupMemberPositionText = (
  option: Pick<AdminVersionGroupOption, 'versionCount' | 'memberOrders'>,
  versionOrder: string
): string => {
  const position = resolveAdminContentVersionGroupPosition(option, versionOrder);
  return position ? formatAdminContentMemberPosition(position, '版') : '';
};

/** 选中后的一行提示：`第 3/3 篇`；拿不到真实位次时只报总数。 */
export const getSeriesSelectionHint = (
  option: Pick<AdminContentSeriesOption, 'memberCount' | 'memberOrders'>,
  seriesOrder: string
): string => {
  const trimmed = seriesOrder.trim();
  if (!trimmed || readOrderText(trimmed) === null) {
    return `共 ${option.memberCount} 篇；次序留空排在该系列最后`;
  }
  return getAdminSeriesMemberPositionText(option, trimmed) || `共 ${option.memberCount} 篇`;
};

/** 「新建系列」里的 slug 合法性（与写入端 `BLOG_PUBLIC_SLUG_RE` 同一规则）。 */
export const isAdminSeriesSlugValid = (slug: string): boolean => {
  const trimmed = slug.trim();
  return trimmed.length > 0 && BLOG_PUBLIC_SLUG_RE.test(trimmed);
};

/** 选项副文本：`slug · 5 篇 · 最近 2026-11-05`。 */
export const getAdminSeriesOptionMeta = (option: AdminContentSeriesOption): string =>
  [
    option.slug,
    `${option.memberCount} 篇`,
    option.latestDateText ? `最近 ${option.latestDateText}` : ''
  ].filter(Boolean).join(' · ');

export const getAdminVersionGroupOptionMeta = (option: AdminVersionGroupOption): string =>
  [
    option.slug,
    option.latestDateText ? `最新 ${option.latestDateText}` : '',
    `${option.versionCount} 个版本`
  ].filter(Boolean).join(' · ');

export const getAdminProjectOptionMeta = (option: AdminProjectOption): string =>
  [
    option.slug,
    option.latestDateText ? `最近 ${option.latestDateText}` : '',
    `${option.versionCount} 个版本`
  ].filter(Boolean).join(' · ');

/** 列表页 SSR 一次算好的弹窗选项（零新增 fetch）。 */
export type AdminContentDialogOptions = {
  series: readonly AdminContentSeriesOption[];
  versionGroups: readonly AdminVersionGroupOption[];
  projects: readonly AdminProjectOption[];
};

export const EMPTY_ADMIN_CONTENT_DIALOG_OPTIONS: AdminContentDialogOptions = {
  series: [],
  versionGroups: [],
  projects: []
};
