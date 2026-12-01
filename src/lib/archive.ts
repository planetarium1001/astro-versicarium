import { formatISODateInTimeZone } from '../utils/format';
import { getSiteTimezone } from '../utils/site-timezone';
import {
  getBlogDerivedText,
  getVisibleBlogRouting,
  getVisibleBlogSeriesIndex,
  getVisibleDevlogs,
  getVisibleProjectGroups
} from './content';
import { getBlogEntryHrefMap } from './blog-routing';
import { stripTrailingLinks } from './trailing-links';
import { deriveEntryDescription } from './entry-body';
import { buildEntrySeriesLookup } from './entry-display';
import { getSeriesTagKey } from './blog-series';
import { flattenEntryIdToSlug } from '../utils/slug-rules';

export type ArchiveRowKind = 'blog' | 'projects' | 'devlog';

export type ProjectVersionRecord = {
  label: string;
  name: string | null;
  dateText: string;
  summary: string | null;
  order: number;
  isCurrent: boolean;
};

type ProjectVersionSource = {
  versionLabel?: string | null | undefined;
  versionName?: string | null | undefined;
  versionSummary?: string | null | undefined;
  versionOrder?: number | null | undefined;
  versions?:
    | ReadonlyArray<{
        label: string;
        name?: string | null | undefined;
        dateText?: string | null | undefined;
        summary?: string | null | undefined;
        order?: number | null | undefined;
      }>
    | undefined;
};

/**
 * 项目大版本文档：当前版本来自项目顶层的 version* 字段，历史版本来自 versions。
 * 只返回给界面消费的展示字段；当前版本永远排第一，历史版本按日期倒序。
 */
export const getProjectVersionHistory = (
  data: ProjectVersionSource,
  currentDateText: string
): ProjectVersionRecord[] => {
  const currentLabel = data.versionLabel?.trim();
  if (!currentLabel) return [];

  const current: ProjectVersionRecord = {
    label: currentLabel,
    name: data.versionName?.trim() || null,
    dateText: currentDateText,
    summary: data.versionSummary?.trim() || null,
    order: data.versionOrder ?? 0,
    isCurrent: true
  };

  const history = (data.versions ?? [])
    .map((version): ProjectVersionRecord => ({
      label: version.label.trim(),
      name: version.name?.trim() || null,
      dateText: version.dateText?.trim() || '',
      summary: version.summary?.trim() || null,
      order: version.order ?? 0,
      isCurrent: false
    }))
    .filter((version) => version.label.length > 0)
    .sort(
      (left, right) =>
        right.dateText.localeCompare(left.dateText, 'en') ||
        right.order - left.order ||
        left.label.localeCompare(right.label, 'en')
    );

  return [current, ...history];
};

export type ArchiveRow = {
  kind: ArchiveRowKind;
  key: string;
  id: string;
  title: string;
  href: string;
  date: Date;
  dateText: string;
  year: number;
  month: number;
  versionOrder: number;
  versionLabel?: string;
  versionName?: string;
  versionSummary?: string;
  isLatest?: boolean;
  versionGroup?: string | null;
  /** 真系列（frontmatter `series`）：显示名 + 阅读序号；不属于任何系列时三个字段都缺省。 */
  seriesSlug?: string;
  seriesName?: string;
  seriesIndex?: number;
  seriesTotal?: number;
  project?: string;
  description: string;
  tags: string[];
  text: string;
  /** legacy `versions[]` 元数据历史（可选）；只有项目最新版行携带。 */
  projectVersions?: ProjectVersionRecord[];
};

export type ArchiveGroup = {
  key: string;
  label: string;
  rows: ArchiveRow[];
};

/**
 * 归档行的年份 / 月份与列表日期文本都取 frontmatter 原文（`dateText`），不做时区换算：
 * 条目时区只决定「无偏移写法解释成什么绝对时刻」，不会把条目挪到相邻月份。
 * 只有缺 `dateText` 的历史/测试数据才落到站点时区格式化兜底，正常内容链路不会走到。
 */
const toDateMeta = (date: Date, dateText?: string): { dateText: string; year: number; month: number } => {
  const effectiveText = dateText ?? formatISODateInTimeZone(date, getSiteTimezone());
  const [yearText = '0', monthText = '0'] = effectiveText.split('-');
  return {
    dateText: effectiveText,
    year: Number.parseInt(yearText, 10) || 0,
    month: Number.parseInt(monthText, 10) || 0
  };
};

const orderRows = (left: ArchiveRow, right: ArchiveRow): number => {
  const dateOrder = right.date.valueOf() - left.date.valueOf();
  if (dateOrder !== 0) return dateOrder;
  const versionOrder = right.versionOrder - left.versionOrder;
  if (versionOrder !== 0) return versionOrder;
  return left.id.localeCompare(right.id, 'en');
};

export const getArchiveRows = async (
  options: { versionMode?: 'all' | 'latest' } = {}
): Promise<ArchiveRow[]> => {
  const [routing, projectGroups, devlogs, seriesIndex] = await Promise.all([
    getVisibleBlogRouting(),
    getVisibleProjectGroups(),
    getVisibleDevlogs(),
    getVisibleBlogSeriesIndex()
  ]);
  const hrefByEntryId = getBlogEntryHrefMap(routing);

  /**
   * 系列索引按版本组去重（每个组只留最新版那一行），归档也按同一口径挂系列信息：
   * 同一内容的旧版本行不重复展示序号，避免读者把版本当成系列里的另一篇。
   */
  const seriesByEntryId = buildEntrySeriesLookup(seriesIndex);

  const versionMode = options.versionMode ?? 'all';
  const blogRows: ArchiveRow[] = routing.groups.flatMap((group) => {
    const versions = versionMode === 'latest' ? [group.latest] : group.versions;
    return versions.map((entry) => {
      const isLatest = entry.id === group.latest.id;
      const meta = toDateMeta(entry.data.date, entry.data.dateText);
      const series = seriesByEntryId.get(entry.id);
      return {
        kind: 'blog',
        key: `blog:${entry.id}`,
        id: entry.id,
        title: entry.data.title,
        href: hrefByEntryId.get(entry.id) ?? group.latestDatedPath,
        date: entry.data.date,
        ...meta,
        versionOrder: entry.data.versionOrder ?? 0,
        versionLabel: entry.data.versionLabel?.trim() || '',
        ...(entry.data.versionName?.trim() ? { versionName: entry.data.versionName.trim() } : {}),
        isLatest,
        versionGroup: group.versionGroup,
        ...(series
          ? {
              seriesSlug: series.slug,
              seriesName: series.name,
              seriesIndex: series.index,
              seriesTotal: series.total
            }
          : {}),
        description: entry.data.description ?? '',
        tags: entry.data.tags ?? [],
        text: getBlogDerivedText(entry).text
      } satisfies ArchiveRow;
    });
  });

  /**
   * 项目按文档版本成行：同一项目的各版本文档共享 `tags: [group.title]`，
   * 以便 `#项目` 过滤能一次选中该项目的所有版本。
   * legacy `versions[]` 只有元数据，不再单独成行，仅附在最新版行的 `projectVersions`。
   */
  const projectRows: ArchiveRow[] = projectGroups.flatMap((group) => {
    const versions =
      versionMode === 'latest'
        ? [group.latest]
        : group.versions.filter((version) => version.hasDocument);

    return versions.map((version) => {
      const entry = version.entry;
      const meta = toDateMeta(entry.data.date, entry.data.dateText);
      const versionLabel = entry.data.versionLabel?.trim();
      const versionName = entry.data.versionName?.trim();
      const versionSummary = entry.data.versionSummary?.trim();
      const projectVersions = version.isLatest
        ? getProjectVersionHistory(entry.data, meta.dateText)
        : [];

      return {
        kind: 'projects',
        key: `projects:${version.anchor}`,
        id: version.entryId,
        title: entry.data.title,
        href: version.href,
        date: entry.data.date,
        ...meta,
        versionOrder: entry.data.versionOrder ?? 0,
        ...(versionLabel ? { versionLabel } : {}),
        ...(versionName ? { versionName } : {}),
        ...(versionSummary ? { versionSummary } : {}),
        isLatest: version.isLatest,
        ...(projectVersions.length > 0 ? { projectVersions } : {}),
        description: entry.data.description ?? '',
        tags: [group.title],
        text: [entry.data.subtitle, entry.data.description, versionName, versionSummary]
          .filter(Boolean)
          .join(' ')
      } satisfies ArchiveRow;
    });
  });

  const devlogRows: ArchiveRow[] = devlogs.map((entry) => {
    const meta = toDateMeta(entry.data.date, entry.data.dateText);
    // 与 /devlog/ 页共用同一套摘要派生：frontmatter 缺 description 时从正文截取。
    const description = deriveEntryDescription(entry.data.description, entry.body) ?? '';
    return {
      kind: 'devlog',
      key: `devlog:${entry.id}`,
      id: entry.id,
      title: entry.data.title,
      href: `/devlog/#${flattenEntryIdToSlug(entry.id)}`,
      date: entry.data.date,
      ...meta,
      versionOrder: 0,
      project: entry.data.project,
      description,
      tags: [entry.data.project],
      text: [
        entry.data.project,
        entry.data.kind,
        description,
        stripTrailingLinks(entry.body ?? '').replace(/\s+/g, ' ').trim()
      ].filter(Boolean).join(' ')
    };
  });

  return [...blogRows, ...projectRows, ...devlogRows].sort(orderRows);
};

export type ArchiveSeriesOption = {
  key: string;
  label: string;
  count: number;
};

/**
 * 归档筛选面板的系列选项：系列是博客内容的概念，项目版本与开发日志没有系列。
 * 只有版本组的代表行（最新版）带系列字段，所以每个版本组只计一次，
 * 计数因此与 `/blog` 的「系列共 N 篇」同口径，而不是归档里的行数。
 */
export const collectArchiveSeriesOptions = (
  rows: readonly ArchiveRow[]
): ArchiveSeriesOption[] => {
  const bySlug = new Map<string, ArchiveSeriesOption>();
  for (const row of rows) {
    if (row.kind !== 'blog' || !row.seriesSlug) continue;
    const existing = bySlug.get(row.seriesSlug);
    if (existing) {
      existing.count += 1;
      continue;
    }
    bySlug.set(row.seriesSlug, {
      key: getSeriesTagKey(row.seriesSlug),
      label: row.seriesName ?? row.seriesSlug,
      count: 1
    });
  }
  return Array.from(bySlug.values());
};

export const groupArchiveRows = (rows: readonly ArchiveRow[]): ArchiveGroup[] => {
  const groups: ArchiveGroup[] = [];
  for (const row of rows) {
    const groupKey = `${row.year}-${String(row.month).padStart(2, '0')}`;
    const last = groups.at(-1);
    if (last && last.key === groupKey) {
      last.rows.push(row);
      continue;
    }
    groups.push({
      key: groupKey,
      label: `${row.year} 年 ${row.month} 月`,
      rows: [row]
    });
  }
  return groups;
};
