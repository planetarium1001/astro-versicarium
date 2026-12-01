import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * ac-5：归档分组与行排序的时区边界。
 *
 * 契约（design.md §2）：
 * - 归档行的年份/月份与列表日期文本继续用 frontmatter 原文（schema 暴露的 dateText），
 *   条目时区只影响日期「怎么解释成绝对时刻」，不挪动归档月份；
 * - 行排序、版本最新判定仍按 Date 绝对时刻，跨时区条目因此可能出现
 *   「绝对时刻在 3 月、归档却落在 2 月」的情况，这是刻意的取舍。
 *
 * 这里不手搓 date/dateText：先过真实内容 schema 解析 frontmatter，再把解析结果喂给归档，
 * 保证测的是 schema → archive 的真实链路。
 */

vi.mock('astro:content', () => ({
  defineCollection: <T>(config: T): T => config,
  getCollection: vi.fn()
}));

vi.mock('astro/zod', async () => {
  const actual = await import('zod');
  return { z: actual.z };
});

import { getCollection } from 'astro:content';
import { getArchiveRows, groupArchiveRows } from '../src/lib/archive';

type RawIssue = { path: (string | number)[]; message: string };
type SchemaLike = {
  safeParse: (value: unknown) => { success: true; data: Record<string, unknown> } | { success: false; error: { issues: RawIssue[] } };
};
type SchemaFactory = (context: { image: () => unknown }) => SchemaLike;
type CollectionName = 'blog' | 'projects' | 'bits' | 'devlog';

type ParsedEntry = {
  id: string;
  collection: CollectionName;
  data: Record<string, unknown>;
  body: string;
};

const getCollectionMock = vi.mocked(getCollection);

const parseEntry = async (
  collection: CollectionName,
  id: string,
  frontmatter: Record<string, unknown>,
  body = ''
): Promise<ParsedEntry> => {
  const { collections } = await import('../src/content.config');
  const { z } = await import('astro/zod');
  const target = collections[collection] as unknown;
  const schema = typeof (target as { schema?: unknown }).schema === 'function'
    ? (target as { schema: SchemaFactory }).schema({ image: () => z.string() })
    : (target as { schema: SchemaLike }).schema;
  const parsed = schema.safeParse(frontmatter);
  if (!parsed.success) {
    throw new Error(`${collection}/${id} schema 解析失败：${parsed.error.issues.map((issue) => issue.message).join(' | ')}`);
  }
  return { id, collection, data: parsed.data, body };
};

const mockCollections = (entries: { blog?: ParsedEntry[]; projects?: ParsedEntry[]; devlog?: ParsedEntry[] }) => {
  getCollectionMock.mockImplementation(async (collection: string) => {
    if (collection === 'blog') return (entries.blog ?? []) as never;
    if (collection === 'projects') return (entries.projects ?? []) as never;
    if (collection === 'devlog') return (entries.devlog ?? []) as never;
    return [] as never;
  });
};

/**
 * 固定形态的跨时区样本：
 * - A 的绝对时刻在上海已是 3 月 1 日，但洛杉矶日期文本是 2 月 28 日 → 归档落在 2 月；
 * - C（洛杉矶深夜）绝对时刻比 B（东京零点）更晚，但日期文本 02-25 < 02-26 → 排序必须按绝对时刻。
 */
const buildFixture = async () => {
  const blogA = await parseEntry('blog', '2026-03-01-la-from-march', {
    title: '洛杉矶二月',
    date: '2026-03-01T02:00:00Z',
    timezone: 'America/Los_Angeles'
  });
  const blogB = await parseEntry('blog', '2026-02-26-tokyo-midnight', {
    title: '东京零点',
    date: '2026-02-26 00:30',
    timezone: 'Asia/Tokyo'
  });
  const blogC = await parseEntry('blog', '2026-02-25-la-late', {
    title: '洛杉矶深夜',
    date: '2026-02-25 23:30',
    timezone: 'America/Los_Angeles'
  });
  const blogD = await parseEntry('blog', '2026-02-25-shanghai-feb', {
    title: '上海二月',
    date: '2026-02-25T02:00:00Z'
  });
  const blogE = await parseEntry('blog', '2026-01-30-january', {
    title: '一月',
    date: '2026-01-30T02:00:00Z'
  });
  const project = await parseEntry('projects', '2026-03-01-la-project', {
    title: '洛杉矶项目',
    slug: 'la-project',
    date: '2026-03-01T02:00:00Z',
    timezone: 'America/Los_Angeles',
    versionLabel: 'v1.0'
  });
  const devlog = await parseEntry('devlog', 'la-project/2026-02-10-note', {
    title: '洛杉矶日志',
    project: '洛杉矶项目',
    date: '2026-02-10T02:00:00Z',
    timezone: 'America/Los_Angeles'
  });

  return { blogA, blogB, blogC, blogD, blogE, project, devlog };
};

describe('ac-5 归档行的年份 / 月份来自 frontmatter 日期文本', () => {
  beforeEach(() => {
    getCollectionMock.mockReset();
  });

  it('条目时区不挪动归档月份：洛杉矶 2 月 28 日的行仍归到 2026-02', async () => {
    const { blogA, project, devlog } = await buildFixture();
    mockCollections({ blog: [blogA], projects: [project], devlog: [devlog] });

    const rows = await getArchiveRows();
    const blogRow = rows.find((row) => row.kind === 'blog');
    const projectRow = rows.find((row) => row.kind === 'projects');
    const devlogRow = rows.find((row) => row.kind === 'devlog');

    // 同一份 frontmatter 不写 timezone 时按站点时区解释，日期文本会变成 3 月 1 日。
    const asSiteTimezone = await parseEntry('blog', '2026-03-01-la-from-march', {
      title: '洛杉矶二月',
      date: '2026-03-01T02:00:00Z'
    });
    expect(asSiteTimezone.data.dateText).toBe('2026-03-01');

    // 写了条目时区：绝对时刻不变，日期文本是条目时区的 2 月 28 日。
    expect(blogRow?.date.toISOString()).toBe('2026-03-01T02:00:00.000Z');
    expect(blogRow?.dateText).toBe('2026-02-28');
    expect(blogRow?.year).toBe(2026);
    expect(blogRow?.month).toBe(2);

    expect(projectRow?.dateText).toBe('2026-02-28');
    expect(projectRow?.month).toBe(2);
    // 项目版本历史同样用行日期文本，不另算站点日期。
    expect(projectRow?.projectVersions?.[0]?.dateText).toBe('2026-02-28');

    expect(devlogRow?.dateText).toBe('2026-02-09');
    expect(devlogRow?.month).toBe(2);
  });

  it('分组键取行日期文本的年份 / 月份；跨时区条目按行序成组', async () => {
    const fixture = await buildFixture();
    mockCollections({
      blog: [fixture.blogA, fixture.blogB, fixture.blogC, fixture.blogD, fixture.blogE],
      projects: [fixture.project],
      devlog: [fixture.devlog]
    });

    const groups = groupArchiveRows(await getArchiveRows());

    expect(groups.map((group) => group.key)).toEqual(['2026-02', '2026-01']);
    expect(groups.map((group) => group.label)).toEqual(['2026 年 2 月', '2026 年 1 月']);
    for (const group of groups) {
      for (const row of group.rows) {
        expect(`${row.year}-${String(row.month).padStart(2, '0')}`, row.id).toBe(group.key);
      }
    }
  });
});

describe('ac-5 归档行排序仍按绝对时刻（不是日期文本）', () => {
  beforeEach(() => {
    getCollectionMock.mockReset();
  });

  it('blog 行按 Date 倒序，即使日期文本的先后与绝对时刻相反', async () => {
    const { blogA, blogB, blogC, blogD, blogE } = await buildFixture();
    mockCollections({ blog: [blogA, blogB, blogC, blogD, blogE] });

    const rows = (await getArchiveRows()).filter((row) => row.kind === 'blog');

    // A 的绝对时刻最新；C（02-25 文本 / 02-26T07:30Z）比 B（02-26 文本 / 02-25T15:30Z）更晚。
    expect(rows.map((row) => row.title)).toEqual([
      '洛杉矶二月',
      '洛杉矶深夜',
      '东京零点',
      '上海二月',
      '一月'
    ]);
    // 若按日期文本排序，B 会排在 C 前面：这里显式守住「排序不看文本」。
    expect(rows.map((row) => row.dateText)).toEqual([
      '2026-02-28',
      '2026-02-25',
      '2026-02-26',
      '2026-02-25',
      '2026-01-30'
    ]);
  });

  it('全部行（blog / projects / devlog）按绝对时刻单调不增', async () => {
    const fixture = await buildFixture();
    mockCollections({
      blog: [fixture.blogA, fixture.blogB, fixture.blogC, fixture.blogD, fixture.blogE],
      projects: [fixture.project],
      devlog: [fixture.devlog]
    });

    const rows = await getArchiveRows();
    expect(rows).toHaveLength(7);
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1];
      const current = rows[index];
      expect(previous && current ? previous.date.valueOf() >= current.date.valueOf() : false).toBe(true);
    }
  });

  it('版本组最新版按绝对时刻判定，日期文本更晚也不算最新', async () => {
    // 旧版：绝对时刻 2026-02-28T20:00Z，但上海日期文本是 3 月 1 日（看起来更晚）。
    const older = await parseEntry('blog', '2026-02-28-tz-version-v1', {
      title: '旧版',
      date: '2026-02-28T20:00:00Z',
      timezone: 'Asia/Shanghai',
      versionGroup: 'tz-version',
      versionLabel: 'v1',
      versionOrder: 1,
      slug: 'tz-version'
    });
    // 新版：绝对时刻 2026-03-01T01:00Z，但洛杉矶日期文本是 2 月 28 日（看起来更早）。
    const newer = await parseEntry('blog', '2026-03-01-tz-version-v2', {
      title: '新版',
      date: '2026-03-01T01:00:00Z',
      timezone: 'America/Los_Angeles',
      versionGroup: 'tz-version',
      versionLabel: 'v2',
      versionOrder: 2,
      slug: 'tz-version'
    });
    mockCollections({ blog: [older, newer] });

    const rows = await getArchiveRows();

    expect(older.data.dateText).toBe('2026-03-01');
    expect(newer.data.dateText).toBe('2026-02-28');
    expect(rows.map((row) => row.title)).toEqual(['新版', '旧版']);
    expect(rows.map((row) => row.isLatest)).toEqual([true, false]);
  });
});
