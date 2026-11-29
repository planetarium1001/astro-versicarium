/**
 * 后台内容列表的版本组与内容系列纯函数模型。
 * 不依赖 astro:content，也不读文件：只处理已经加载好的列表项，便于测试与复用。
 *
 * 两套语义严格分开，不得混称：
 * - 版本组（frontmatter `versionGroup`）：同一内容的不同版本，列表里折叠成一组，有「最新 / 历史」。
 * - 内容系列（frontmatter `series`）：并列的独立文章构成的有序阅读集合，行内只给「系列名 · 第 N/M 篇」徽标。
 */

import {
  buildBlogSeriesIndexFromGroups,
  type BlogSeriesEntry,
  type BlogSeriesGroupSource
} from '../blog-series';
import { getVersionGroupKey, sortBlogVersions } from '../blog-routing';

export type AdminContentVersionSortable = {
  id: string;
  date: Date | null;
  versionOrder: number | null;
};

export type AdminContentVersionGroupLike = AdminContentVersionSortable & {
  versionGroup: string | null;
};

/** projects 的版本排序只看 date/versionOrder/id，稳定分组键是 projectSlug。 */
export type AdminContentProjectVersionLike = AdminContentVersionSortable & {
  projectSlug: string | null;
};

export type AdminContentVersionGroupListEntry = AdminContentVersionGroupLike & {
  title: string;
  versionName?: string | null;
  isLatestVersion?: boolean;
  versionGroupSize?: number;
  /**
   * 组头折叠摘要用：发布日期展示文案与草稿态。
   * 由源索引直接提供（`dateLabel` / `isDraft`）；缺省视为「无日期 / 非草稿」，
   * 所以手工构造的测试夹具不必为了类型通过而补字段。
   */
  dateLabel?: string | null;
  isDraft?: boolean;
};

/**
 * 组头折叠摘要的原始字段（组里最新版那一份）。
 *
 * 只描述「最新那条能告诉作者什么」：版本号 / 日期 / 草稿态。
 * 文案拼装在 `content-copy`（唯一允许放中文的地方），本类型只承载数据。
 */
export type AdminContentGroupDigest = {
  versionLabel: string | null;
  dateLabel: string | null;
  isDraft: boolean;
};

/**
 * 摘要取自「组里最新那条」。签名用显式可选字段而不是 `Pick<…>`：
 * `exactOptionalPropertyTypes` 下 `Pick` 会把可选字段保留成 `undefined | T`，
 * 泛型 `T` 传入时既可能缺失也可能为 `undefined`，`Pick` 无法表达（astro check 会报 4 条）。
 */
const createAdminContentGroupDigest = (
  latest: {
    versionLabel?: string | null;
    dateLabel?: string | null;
    isDraft?: boolean;
  }
): AdminContentGroupDigest => ({
  versionLabel: typeof latest.versionLabel === 'string' ? latest.versionLabel.trim() || null : null,
  dateLabel: typeof latest.dateLabel === 'string' ? latest.dateLabel.trim() || null : null,
  isDraft: latest.isDraft === true
});

/** 真系列徽标的输入：与版本组字段正交，单独声明避免两套语义挤在一个类型里。 */
export type AdminContentSeriesBadgeSource = AdminContentVersionGroupLike & {
  title: string;
  series: string | null;
  seriesName?: string | null;
  seriesOrder?: number | null;
};

/**
 * 真系列徽标：系列名 + 阅读次序。
 * `index` / `total` 是「第 N 篇 / 共 M 篇」的阅读序号，与版本号无关。
 */
export type AdminContentSeriesBadge = {
  series: string;
  /** `seriesName` 缺省时回退系列 slug。 */
  name: string;
  index: number;
  total: number;
};

export type AdminContentVersionState = {
  isLatestVersion: boolean;
  versionGroupSize: number;
  /**
   * 组内**升序**序号：最早版 = 1，最新版 = `versionGroupSize`（行内「第 N/M 版」的 N）。
   *
   * `compareAdminContentVersions` 是倒序（最新在前），所以 `versionIndex = ordered.length - index`；
   * 没有版本组的条目视为自身唯一版本，恒为 1。
   */
  versionIndex: number;
};

export type AdminContentProjectListEntry = AdminContentProjectVersionLike & {
  title: string;
  versionLabel?: string | null;
  versionName?: string | null;
  isLatestVersion?: boolean;
  versionGroupSize?: number;
};

export type AdminContentListEntryGroup<T extends AdminContentVersionGroupListEntry> = {
  kind: 'entry';
  key: string;
  item: T;
};

export type AdminContentListVersionGroup<T extends AdminContentVersionGroupListEntry> = {
  kind: 'version-group';
  key: string;
  /** 版本组稳定键（frontmatter `versionGroup`）。 */
  versionGroup: string;
  title: string;
  /** 去掉尾部版本名后的组标题；组头只用它，不再直接展示最新版标题。 */
  displayTitle: string;
  versionCount: number;
  /** 折叠摘要：最新版的版本号 / 日期 / 草稿态（折叠态不再「信息黑洞」）。 */
  digest: AdminContentGroupDigest;
  items: T[];
};

export type AdminContentListGroup<T extends AdminContentVersionGroupListEntry> =
  | AdminContentListEntryGroup<T>
  | AdminContentListVersionGroup<T>;

export type AdminContentListStandaloneSection<T extends AdminContentVersionGroupListEntry> = {
  kind: 'standalone';
  key: 'standalone';
  label: '独立文章';
  count: number;
  items: T[];
};

export type AdminContentListVersionGroupSection<T extends AdminContentVersionGroupListEntry> = {
  kind: 'version-group';
  key: 'version-group';
  label: '版本组';
  count: number;
  groups: AdminContentListVersionGroup<T>[];
};

export type AdminContentListSection<T extends AdminContentVersionGroupListEntry> =
  | AdminContentListStandaloneSection<T>
  | AdminContentListVersionGroupSection<T>;

export type AdminContentListProjectGroup<T extends AdminContentProjectListEntry> = {
  kind: 'project';
  key: string;
  /** 项目稳定 slug：frontmatter.slug；缺失或日期形式时由 source index 回退到 publicEntryId。 */
  projectSlug: string;
  title: string;
  /** 去掉尾部版本名后的项目名，与版本组头取值规则一致。 */
  displayTitle: string;
  versionCount: number;
  /** 折叠摘要：与版本组同构（项目组同样是「同一内容的不同版本」这种分区语义）。 */
  digest: AdminContentGroupDigest;
  items: T[];
};

export type AdminContentListProjectSection<T extends AdminContentProjectListEntry> = {
  kind: 'project';
  key: 'project';
  label: '项目';
  count: number;
  groups: AdminContentListProjectGroup<T>[];
};

const compareNullableDateDesc = (left: Date | null, right: Date | null): number => {
  if (left && right) return right.valueOf() - left.valueOf();
  if (left) return -1;
  if (right) return 1;
  return 0;
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 组头显示名：从最新版标题去掉尾部的 `: 版本名` / `：版本名`。
 * 兼容中英文冒号、冒号前后空格；标题本身没有版本后缀时保留原标题，空标题兜底稳定键。
 */
export const getAdminContentGroupDisplayTitle = (
  title: string,
  groupKey: string,
  versionName?: string | null
): string => {
  const trimmedTitle = title.trim();
  const trimmedVersionName = versionName?.trim();

  if (trimmedTitle && trimmedVersionName) {
    const suffix = new RegExp(`\\s*[:：]\\s*${escapeRegExp(trimmedVersionName)}\\s*$`);
    const strippedTitle = trimmedTitle.replace(suffix, '').trim();
    if (strippedTitle) return strippedTitle;
  }

  return trimmedTitle || groupKey;
};

/**
 * 同一版本组的版本排序：date 倒序 → versionOrder 倒序 → entryId。
 * versionOrder 缺失按 0 处理，与公开路由的版本判定保持一致。
 */
export const compareAdminContentVersions = (
  left: AdminContentVersionSortable,
  right: AdminContentVersionSortable
): number => {
  const dateOrder = compareNullableDateDesc(left.date, right.date);
  if (dateOrder !== 0) return dateOrder;

  const versionOrder = (right.versionOrder ?? 0) - (left.versionOrder ?? 0);
  if (versionOrder !== 0) return versionOrder;

  return left.id.localeCompare(right.id, 'en');
};

/**
 * 给每个条目补上最新/历史状态、版本数与升序版本序号：
 * 同版本组内按上面的倒序排序取第一条为最新；无 versionGroup 的条目视为自身唯一版本。
 */
export const resolveAdminContentVersionGroupStates = (
  items: readonly AdminContentVersionGroupLike[]
): Map<string, AdminContentVersionState> => {
  const membersByVersionGroup = new Map<string, AdminContentVersionGroupLike[]>();

  for (const item of items) {
    if (!item.versionGroup) continue;
    const members = membersByVersionGroup.get(item.versionGroup) ?? [];
    members.push(item);
    membersByVersionGroup.set(item.versionGroup, members);
  }

  const states = new Map<string, AdminContentVersionState>();

  for (const item of items) {
    if (!item.versionGroup) {
      states.set(item.id, { isLatestVersion: true, versionGroupSize: 1, versionIndex: 1 });
    }
  }

  for (const members of membersByVersionGroup.values()) {
    const ordered = members.slice().sort(compareAdminContentVersions);
    ordered.forEach((member, index) => {
      states.set(member.id, {
        isLatestVersion: index === 0,
        versionGroupSize: ordered.length,
        // 排序是倒序：索引 0 是最新版，它的升序序号等于组内总数。
        versionIndex: ordered.length - index
      });
    });
  }

  return states;
};

/**
 * `buildBlogSeriesIndexFromGroups` 只需要「每个版本组一行」的投影，
 * 所以这里按版本组收拢后直接交出最小形状，不伪造完整的公开路由结果：
 * 后台列表里可能有 slug 冲突与无效日期，跑 `buildBlogRouting` 会直接抛错。
 */
const buildAdminSeriesGroupSources = (
  entries: readonly BlogSeriesEntry[]
): BlogSeriesGroupSource<BlogSeriesEntry>[] => {
  const membersByVersionGroupKey = new Map<string, BlogSeriesEntry[]>();

  for (const entry of entries) {
    const key = getVersionGroupKey(entry);
    const members = membersByVersionGroupKey.get(key) ?? [];
    members.push(entry);
    membersByVersionGroupKey.set(key, members);
  }

  return Array.from(membersByVersionGroupKey.entries()).map(([versionGroupKey, members]) => ({
    versionGroupKey,
    // 徽标不渲染链接，组的规范地址留空，避免在后台算出可能与公开端不一致的路径。
    canonicalPath: '',
    latest: sortBlogVersions(members)[0]!
  }));
};

/**
 * 真系列徽标：系列名 + 阅读次序，绝不产生「最新 / 历史」语义。
 *
 * 排序与去重规则唯一来源是 `blog-series`：这里把后台条目投影成它的输入模型再取索引，
 * 不在后台另写一套排序，避免列表徽标与公开端系列清单排出不同次序。
 * 同一版本组的多个版本共享同一枚徽标（它们是同一篇文章的不同版本）。
 */
export const buildAdminContentSeriesBadges = (
  items: readonly AdminContentSeriesBadgeSource[]
): Map<string, AdminContentSeriesBadge> => {
  const entries: BlogSeriesEntry[] = items.map((item) => ({
    id: item.id,
    data: {
      title: item.title,
      // 日期缺失的条目在后台是「源文件异常」状态；用纪元时间让它稳定排在系列末尾。
      date: item.date ?? new Date(0),
      ...(item.versionGroup ? { versionGroup: item.versionGroup } : {}),
      ...(item.versionOrder == null ? {} : { versionOrder: item.versionOrder }),
      ...(item.series ? { series: item.series } : {}),
      ...(item.seriesName ? { seriesName: item.seriesName } : {}),
      ...(item.seriesOrder == null ? {} : { seriesOrder: item.seriesOrder })
    }
  }));

  const badgeByVersionGroupKey = new Map<string, AdminContentSeriesBadge>();
  const seriesIndex = buildBlogSeriesIndexFromGroups(entries, buildAdminSeriesGroupSources(entries));
  for (const group of seriesIndex.values()) {
    for (const member of group.members) {
      badgeByVersionGroupKey.set(member.versionGroupKey, {
        series: group.slug,
        name: group.name,
        index: member.index,
        total: group.total
      });
    }
  }

  const badges = new Map<string, AdminContentSeriesBadge>();
  for (const entry of entries) {
    const badge = badgeByVersionGroupKey.get(getVersionGroupKey(entry));
    if (badge) badges.set(entry.id, badge);
  }

  return badges;
};

/**
 * 行内徽标文案：`系列名 · 第 N/M 篇`；两个数字都是阅读序号，不是版本号。
 * 只取文案需要的三个字段，调用方不必为了让类型通过而拼出完整的徽标对象。
 */
export const getAdminContentSeriesBadgeLabel = (
  badge: Pick<AdminContentSeriesBadge, 'name' | 'index' | 'total'>
): string => `${badge.name} · 第 ${badge.index}/${badge.total} 篇`;

/** 系列分组的输入：系列字段 + 版本组字段（后者用来把同一版本组收敛成一行）。 */
export type AdminContentSeriesGroupSource = AdminContentVersionGroupListEntry & {
  series: string | null;
  seriesName?: string | null;
  seriesOrder?: number | null;
  /** `_order.json` 的展示单元键；缺失时按版本组 / 条目 id 兜底。 */
  orderKey?: string | null;
};

/** 系列内的一行 = 一个展示单元（版本组共用同一键），不是「每个源文件一行」。 */
export type AdminContentSeriesGroupRow<T extends AdminContentSeriesGroupSource> = {
  key: string;
  /** `seriesOrder` 的落点：代表条目（版本组取最新版）的 id。 */
  entryId: string;
  item: T;
  seriesOrder: number | null;
  /** 1-based 阅读位次。 */
  position: number;
};

export type AdminContentSeriesGroup<T extends AdminContentSeriesGroupSource> = {
  slug: string;
  name: string;
  total: number;
  /** 代表条目，按阅读次序排列（与 `rows` 同序、同长度）。 */
  members: T[];
  /** 拖拽 / 渲染用的成员行：`key` 是展示单元键，`entryId` 是 `seriesOrder` 的落点。 */
  rows: AdminContentSeriesGroupRow<T>[];
  /**
   * 索引带元信息：系列在列表里不再是折叠容器，而是**一行索引带**，
   * 所以「最新日期 / 草稿数」必须在分组时一次算好，模板不再二次推断。
   */
  latestDate: Date | null;
  latestDateLabel: string | null;
  draftCount: number;
};

/** 系列 slug 的空值口径：缺省、空白、纯空白一律视为「不在任何系列」。 */
const normalizeSeriesSlug = (value: string | null | undefined): string =>
  typeof value === 'string' ? value.trim() : '';

/** 未设置 `seriesOrder` 的成员按「无穷大」排在已排序成员之后（与公开端一致）。 */
const resolveAdminContentSeriesOrderValue = (value: number | null | undefined): number =>
  value === null || value === undefined || !Number.isFinite(value)
    ? Number.POSITIVE_INFINITY
    : value;

/**
 * 系列成员的阅读次序：`seriesOrder` 升序 → date 升序 → id。
 * 这是后台系列视图与公开端 `buildBlogSeriesIndexFromGroups` 共用的唯一排序口径。
 */
export const compareAdminContentSeriesMembers = (
  left: { id: string; date: Date | null; seriesOrder?: number | null },
  right: { id: string; date: Date | null; seriesOrder?: number | null }
): number => {
  const leftOrder = resolveAdminContentSeriesOrderValue(left.seriesOrder);
  const rightOrder = resolveAdminContentSeriesOrderValue(right.seriesOrder);
  if (leftOrder !== rightOrder) return leftOrder < rightOrder ? -1 : 1;

  const leftDate = left.date?.valueOf() ?? Number.POSITIVE_INFINITY;
  const rightDate = right.date?.valueOf() ?? Number.POSITIVE_INFINITY;
  if (leftDate !== rightDate) return leftDate - rightDate;

  return left.id.localeCompare(right.id, 'en');
};

export type AdminContentSeriesOrderApplyIssues = {
  /** 次序里引用了当前不存在的系列（已忽略，不产出组）。 */
  unknownSlugs: string[];
  /** 当前存在但次序未列出的系列（已按入参分组次序稳定追加末尾）。 */
  appendedSlugs: string[];
};

export type AdminContentSeriesOrderApplyResult<T extends AdminContentSeriesGroupSource> = {
  groups: AdminContentSeriesGroup<T>[];
  issues: AdminContentSeriesOrderApplyIssues;
};

/**
 * 把「系列之间」的次序（`_series-order.json` 的 `series`）应用到已分组的系列上。
 *
 * - `order` 缺省（`undefined` / `null`）= 不重排：行为与没有这套功能时完全一致；
 * - 次序未列出的现存系列：保持入参分组次序稳定追加到末尾（新系列自愈，不写盘）；
 * - 次序里的失效 slug：忽略并进 `issues.unknownSlugs`（文件里的脏数据不让列表消失）；
 * - 纯函数：不改入参、不改组内次序，只重排「组与组之间」。
 */
export const applySeriesOrderToGroups = <T extends AdminContentSeriesGroupSource>(
  groups: readonly AdminContentSeriesGroup<T>[],
  order?: readonly string[] | null
): AdminContentSeriesOrderApplyResult<T> => {
  if (order === undefined || order === null) {
    return { groups: groups.slice(), issues: { unknownSlugs: [], appendedSlugs: [] } };
  }

  const groupBySlug = new Map(groups.map((group) => [group.slug, group] as const));
  const used = new Set<string>();
  const ordered: AdminContentSeriesGroup<T>[] = [];
  const unknownSlugs: string[] = [];

  for (const value of order) {
    const slug = normalizeSeriesSlug(value);
    if (!slug || used.has(slug)) continue;
    const group = groupBySlug.get(slug);
    if (!group) {
      unknownSlugs.push(slug);
      continue;
    }
    used.add(slug);
    ordered.push(group);
  }

  const appendedSlugs: string[] = [];
  for (const group of groups) {
    if (used.has(group.slug)) continue;
    appendedSlugs.push(group.slug);
    ordered.push(group);
  }

  return {
    groups: ordered,
    issues: { unknownSlugs: Array.from(new Set(unknownSlugs)), appendedSlugs }
  };
};

/**
 * 内容系列分组：每个非空 `series` 一个组，组内按阅读次序排成员。
 *
 * - 同一版本组的多个版本是同一篇文章：收敛成一行（代表条目取最新版），
 *   与列表折叠 / 排序模式的口径一致，避免系列里出现同一篇文章的两个位置；
 * - `members` 是代表条目，`rows` 带展示单元键与 `seriesOrder` 落点，两者一一对应；
 * - 组顺序默认取该系列在入参列表里首次出现的位置；传入 `order`（`_series-order.json` 的
 *   `series`）时按它重排，未列出的系列稳定追加末尾（即「系列之间」的手工次序）；
 * - 没有 `series` 的条目不产出空组；
 * - 纯函数：不改入参，也不读文件（调用方负责只传 blog 条目）。
 */
export const buildAdminContentSeriesGroups = <T extends AdminContentSeriesGroupSource>(
  items: readonly T[],
  order?: readonly string[] | null
): AdminContentSeriesGroup<T>[] => {
  const itemsBySlug = new Map<string, T[]>();

  for (const item of items) {
    const slug = normalizeSeriesSlug(item.series);
    if (!slug) continue;
    const members = itemsBySlug.get(slug) ?? [];
    members.push(item);
    itemsBySlug.set(slug, members);
  }

  const groups: AdminContentSeriesGroup<T>[] = [];

  for (const [slug, seriesItems] of itemsBySlug) {
    const membersByKey = new Map<string, T[]>();

    for (const item of seriesItems) {
      const key = item.orderKey?.trim()
        || (item.versionGroup ? `versionGroup:${item.versionGroup}` : `single:${item.id}`);
      const members = membersByKey.get(key) ?? [];
      members.push(item);
      membersByKey.set(key, members);
    }

    const units = Array.from(membersByKey.entries()).map(([key, members]) => ({
      key,
      representative: members.slice().sort(compareAdminContentVersions)[0]!
    }));

    units.sort((left, right) => compareAdminContentSeriesMembers(left.representative, right.representative));

    if (units.length === 0) continue;

    const rows: AdminContentSeriesGroupRow<T>[] = units.map((unit, index) => ({
      key: unit.key,
      entryId: unit.representative.id,
      item: unit.representative,
      seriesOrder: unit.representative.seriesOrder ?? null,
      position: index + 1
    }));

    // 索引带的「最新日期」：成员（版本组取代表条目）里发布日期最大的那一条。
    const latestRepresentative = rows.reduce<AdminContentSeriesGroupRow<T> | null>((latest, row) => {
      const rowTime = row.item.date?.valueOf();
      if (rowTime === undefined) return latest;
      if (!latest) return row;
      const latestTime = latest.item.date?.valueOf();
      return latestTime === undefined || rowTime > latestTime ? row : latest;
    }, null);

    groups.push({
      slug,
      // 系列显示名与公开端同一条规则：第一个非空 seriesName，缺省回退 slug。
      name: rows
        .map((row) => row.item.seriesName?.trim() ?? '')
        .find((name) => name.length > 0) ?? slug,
      total: rows.length,
      members: rows.map((row) => row.item),
      rows,
      latestDate: latestRepresentative?.item.date ?? null,
      latestDateLabel: latestRepresentative?.item.dateLabel?.trim() || null,
      draftCount: rows.filter((row) => Boolean(row.item.isDraft)).length
    });
  }

  // 不传 order 时返回原始分组序（= 今天的「成员首次出现序」）；传了才按手工次序重排，
  // 未列出的系列稳定追加末尾（新系列自愈）。
  return applySeriesOrderToGroups(groups, order).groups;
};

/**
 * 项目版本状态：按 projectSlug 归并，组内排序与公开项目路由一致（date → versionOrder → id）。
 * projectSlug 缺失的条目视为自身唯一版本，避免把无稳定键的项目误并成一组。
 */
export const resolveAdminContentProjectVersionStates = (
  items: readonly AdminContentProjectVersionLike[]
): Map<string, AdminContentVersionState> => {
  const membersByProject = new Map<string, AdminContentProjectVersionLike[]>();

  for (const item of items) {
    const key = item.projectSlug ?? `entry:${item.id}`;
    const members = membersByProject.get(key) ?? [];
    members.push(item);
    membersByProject.set(key, members);
  }

  const states = new Map<string, AdminContentVersionState>();

  for (const members of membersByProject.values()) {
    const ordered = members.slice().sort(compareAdminContentVersions);
    ordered.forEach((member, index) => {
      states.set(member.id, {
        isLatestVersion: index === 0,
        versionGroupSize: ordered.length,
        // 与 blog 版本组同一条口径：倒序索引 → 升序序号。
        versionIndex: ordered.length - index
      });
    });
  }

  return states;
};

/**
 * 项目列表分组：同一 projectSlug 的多份版本文档归入一组，单版本项目也成组（版本数 1）。
 * 组位置取该组首条出现的位置，组内版本按公开项目路由排序。
 */
export const buildAdminContentListProjectGroups = <T extends AdminContentProjectListEntry>(
  items: readonly T[]
): AdminContentListProjectGroup<T>[] => {
  const membersByProject = new Map<string, T[]>();

  for (const item of items) {
    const key = item.projectSlug ?? `entry:${item.id}`;
    const members = membersByProject.get(key) ?? [];
    members.push(item);
    membersByProject.set(key, members);
  }

  const emittedProjects = new Set<string>();
  const groups: AdminContentListProjectGroup<T>[] = [];

  for (const item of items) {
    const projectKey = item.projectSlug ?? `entry:${item.id}`;
    if (emittedProjects.has(projectKey)) continue;
    emittedProjects.add(projectKey);

    const members = (membersByProject.get(projectKey) ?? [item])
      .slice()
      .sort(compareAdminContentVersions);
    const latest = members.find((member) => member.isLatestVersion === true) ?? members[0]!;
    const projectSlug = item.projectSlug ?? item.id;

    groups.push({
      kind: 'project',
      key: `project:${projectSlug}`,
      projectSlug,
      title: latest.title,
      displayTitle: getAdminContentGroupDisplayTitle(latest.title, projectSlug, latest.versionName),
      versionCount: Math.max(
        ...members.map((member) => member.versionGroupSize ?? members.length),
        members.length
      ),
      digest: createAdminContentGroupDigest(latest),
      items: members
    });
  }

  return groups;
};

/** 项目 segment：所有项目都成组，空列表不产出 section。 */
export const buildAdminContentListProjectSections = <T extends AdminContentProjectListEntry>(
  items: readonly T[]
): AdminContentListProjectSection<T>[] => {
  const groups = buildAdminContentListProjectGroups(items);
  if (groups.length === 0) return [];

  return [{
    kind: 'project',
    key: 'project',
    label: '项目',
    count: groups.length,
    groups
  }];
};

/**
 * 列表渲染分组：同一 versionGroup 的条目合并成一组（首条出现的位置），无 versionGroup 的条目保持独立一行。
 * 组标题取最新版标题并去掉版本名后缀；versionCount 取完整版本数，分页截断后仍显示总数。
 */
export const buildAdminContentListVersionGroups = <T extends AdminContentVersionGroupListEntry>(
  items: readonly T[]
): AdminContentListGroup<T>[] => {
  const membersByVersionGroup = new Map<string, T[]>();

  for (const item of items) {
    if (!item.versionGroup) continue;
    const members = membersByVersionGroup.get(item.versionGroup) ?? [];
    members.push(item);
    membersByVersionGroup.set(item.versionGroup, members);
  }

  const emittedVersionGroups = new Set<string>();
  const groups: AdminContentListGroup<T>[] = [];

  for (const item of items) {
    if (!item.versionGroup) {
      groups.push({ kind: 'entry', key: `entry:${item.id}`, item });
      continue;
    }

    if (emittedVersionGroups.has(item.versionGroup)) continue;
    emittedVersionGroups.add(item.versionGroup);

    const members = (membersByVersionGroup.get(item.versionGroup) ?? [item])
      .slice()
      .sort(compareAdminContentVersions);
    const latest = members.find((member) => member.isLatestVersion === true) ?? members[0]!;

    groups.push({
      kind: 'version-group',
      key: `versionGroup:${item.versionGroup}`,
      versionGroup: item.versionGroup,
      title: latest.title,
      displayTitle: getAdminContentGroupDisplayTitle(latest.title, item.versionGroup, latest.versionName),
      versionCount: Math.max(
        ...members.map((member) => member.versionGroupSize ?? members.length),
        members.length
      ),
      digest: createAdminContentGroupDigest(latest),
      items: members
    });
  }

  return groups;
};

/**
 * 后台列表的两段式顺序：先「独立文章」（无 versionGroup 的独立行），再「版本组」。
 * 每组内部仍保持列表原有顺序；版本组内版本顺序由 buildAdminContentListVersionGroups 保证。
 */
export const buildAdminContentListSections = <T extends AdminContentVersionGroupListEntry>(
  items: readonly T[]
): AdminContentListSection<T>[] => {
  const standaloneItems: T[] = [];
  const versionGroupGroups: AdminContentListVersionGroup<T>[] = [];

  for (const group of buildAdminContentListVersionGroups(items)) {
    if (group.kind === 'version-group') versionGroupGroups.push(group);
    else standaloneItems.push(group.item);
  }

  const sections: AdminContentListSection<T>[] = [];

  if (standaloneItems.length > 0) {
    sections.push({
      kind: 'standalone',
      key: 'standalone',
      label: '独立文章',
      count: standaloneItems.length,
      items: standaloneItems
    });
  }

  if (versionGroupGroups.length > 0) {
    sections.push({
      kind: 'version-group',
      key: 'version-group',
      label: '版本组',
      count: versionGroupGroups.length,
      groups: versionGroupGroups
    });
  }

  return sections;
};
