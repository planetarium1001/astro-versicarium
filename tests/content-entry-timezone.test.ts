import type { CollectionEntry } from 'astro:content';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * ac-2：条目时区契约。
 *
 * 这里只测内容 schema 的对外行为，不碰实现细节：
 * - blog / projects / bits / devlog 接受可选 frontmatter `timezone`（IANA）；
 * - 先校验 timezone（非法 → `['timezone']` 字段级 issue），再用「条目时区 ?? 站点时区」解析日期；
 * - 无偏移写法按生效时区解释，带 Z / ±HH:mm 的写法仍是绝对时刻；
 * - entry.data 暴露原始 timezone（未写即 undefined）。
 */

vi.mock('astro:content', () => ({
  defineCollection: <T>(config: T): T => config
}));

vi.mock('astro/zod', async () => {
  const actual = await import('zod');
  return { z: actual.z };
});

type RawIssue = { path: (string | number)[]; message: string };

type VersionData = {
  label: string;
  date: Date;
  dateText: string;
  hasTime: boolean;
};

type EntryData = {
  date: Date;
  dateText: string;
  dateHasTime: boolean;
  timezone?: string;
  publishedAt?: Date;
  publishedAtText?: string;
  publishedAtHasTime?: boolean;
  updatedAt?: Date;
  updatedAtText?: string;
  updatedAtHasTime?: boolean;
  title?: string;
  versions?: VersionData[];
};

type ParseOk = { success: true; data: EntryData };
type ParseFail = { success: false; error: { issues: RawIssue[] } };
type ParseResult = ParseOk | ParseFail;

type SchemaLike = { safeParse: (value: unknown) => ParseResult };
type SchemaFactory = (context: { image: () => unknown }) => SchemaLike;

const ENTRY_TIMEZONE_MESSAGE = 'timezone 必须是 IANA 时区（示例：Asia/Shanghai）';

/** 编译期契约：schema 输出把 timezone 暴露成 `string | undefined`，后台回显与展示层可直接消费。 */
const readEntryTimezone = (data: CollectionEntry<'blog'>['data']): string | undefined => data.timezone;

/** 与 site.json / site.config.mjs 的默认站点时区一致；断言里用它说明「缺省按站点时区」。 */
const SITE_TIMEZONE = 'Asia/Shanghai';

const loadSchemas = async (): Promise<{
  blog: SchemaLike;
  projects: SchemaLike;
  bits: SchemaLike;
  devlog: SchemaLike;
}> => {
  const { collections } = await import('../src/content.config');
  const { z } = await import('astro/zod');
  const asFactory = (collection: unknown): SchemaLike =>
    (collection as { schema: SchemaFactory }).schema({ image: () => z.string() });

  return {
    blog: asFactory(collections.blog),
    projects: asFactory(collections.projects),
    bits: asFactory(collections.bits),
    devlog: (collections.devlog as { schema: SchemaLike }).schema
  };
};

const parsedOk = (result: ParseResult): ParseOk => {
  if (!result.success) {
    throw new Error(
      `预期 schema 通过，实际报错：${result.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join(' | ')}`
    );
  }
  return result;
};

const parsedFail = (result: ParseResult): ParseFail => {
  if (result.success) throw new Error('预期 schema 解析失败，实际通过了');
  return result;
};

const timezoneIssues = (result: ParseFail): RawIssue[] =>
  result.error.issues.filter((issue) => issue.path.length === 1 && issue.path[0] === 'timezone');

describe('ac-2 blog：timezone 决定无偏移写法的解释时区', () => {
  it('带 timezone 时按条目时区解析无偏移日期时间', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(
      blog.safeParse({ title: '时区', date: '2026-03-20 14:30', timezone: 'Asia/Tokyo' })
    );

    // 东京 14:30 = 05:30Z；若按站点时区（上海）解释会是 06:30Z。
    expect(parsed.data.date.toISOString()).toBe('2026-03-20T05:30:00.000Z');
    expect(parsed.data.dateText).toBe('2026-03-20');
    expect(parsed.data.dateHasTime).toBe(true);
    expect(parsed.data.timezone).toBe('Asia/Tokyo');
  });

  it('没有 timezone 时仍按站点时区解析无偏移日期时间', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(blog.safeParse({ title: '时区', date: '2026-03-20 14:30' }));

    // 上海 14:30 = 06:30Z
    expect(parsed.data.date.toISOString()).toBe('2026-03-20T06:30:00.000Z');
    expect(parsed.data.dateText).toBe('2026-03-20');
    expect(parsed.data.timezone).toBeUndefined();
  });

  it('带 Z 的写法仍是绝对时刻，dateText 按条目时区换算', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(
      blog.safeParse({
        title: '时区',
        date: '2026-03-01T02:00:00Z',
        timezone: 'America/Los_Angeles'
      })
    );

    // 绝对时刻不变；洛杉矶仍在前一天（PST，UTC-8）。
    expect(parsed.data.date.toISOString()).toBe('2026-03-01T02:00:00.000Z');
    expect(parsed.data.dateText).toBe('2026-02-28');
    expect(parsed.data.dateHasTime).toBe(true);
  });

  it('带 ±HH:mm 的写法解释结果与 timezone 无关', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(
      blog.safeParse({
        title: '时区',
        date: '2026-03-01T10:00:00+08:00',
        timezone: 'America/Los_Angeles'
      })
    );

    expect(parsed.data.date.toISOString()).toBe('2026-03-01T02:00:00.000Z');
    expect(parsed.data.dateText).toBe('2026-02-28');
  });

  it('纯日期按条目时区的当日零点解释，dateText 保留作者写的日历日期', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(
      blog.safeParse({ title: '时区', date: '2026-03-20', timezone: 'Asia/Tokyo' })
    );

    expect(parsed.data.date.toISOString()).toBe('2026-03-19T15:00:00.000Z');
    expect(parsed.data.dateText).toBe('2026-03-20');
    expect(parsed.data.dateHasTime).toBe(false);
  });

  it('publishedAt / updatedAt 与 date 共用条目时区', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(
      blog.safeParse({
        title: '时区',
        date: '2026-03-19',
        publishedAt: '2026-03-20 09:00',
        updatedAt: '2026-03-20 18:00',
        timezone: 'Asia/Tokyo'
      })
    );

    expect(parsed.data.publishedAt?.toISOString()).toBe('2026-03-20T00:00:00.000Z');
    expect(parsed.data.publishedAtText).toBe('2026-03-20');
    expect(parsed.data.publishedAtHasTime).toBe(true);
    expect(parsed.data.updatedAt?.toISOString()).toBe('2026-03-20T09:00:00.000Z');
    expect(parsed.data.updatedAtText).toBe('2026-03-20');
    expect(parsed.data.updatedAtHasTime).toBe(true);
  });

  it('updatedAt 与 date 的先后比较在条目时区解释后的绝对时刻上进行', async () => {
    const { blog } = await loadSchemas();

    // 上海解释：date = 2026-03-19T16:30Z，updatedAt = 16:00Z 更早 → 报错。
    const asSiteTimezone = parsedFail(
      blog.safeParse({ title: '时区', date: '2026-03-20 00:30', updatedAt: '2026-03-19T16:00:00Z' })
    );
    expect(asSiteTimezone.error.issues.map((issue) => issue.path.join('.'))).toEqual(['updatedAt']);
    expect(asSiteTimezone.error.issues[0]?.message).toContain('earlier');

    // 东京解释：date = 2026-03-19T15:30Z，updatedAt 仍然更晚 → 合法。
    const asEntryTimezone = parsedOk(
      blog.safeParse({
        title: '时区',
        date: '2026-03-20 00:30',
        updatedAt: '2026-03-19T16:00:00Z',
        timezone: 'Asia/Tokyo'
      })
    );
    expect(asEntryTimezone.data.date.toISOString()).toBe('2026-03-19T15:30:00.000Z');
    expect(asEntryTimezone.data.updatedAt?.toISOString()).toBe('2026-03-19T16:00:00.000Z');
  });

  it('timezone 前后空白会被 trim，entry.data 暴露原始值', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(
      blog.safeParse({ title: '时区', date: '2026-03-20 00:30', timezone: '  Asia/Tokyo  ' })
    );

    expect(parsed.data.timezone).toBe('Asia/Tokyo');
    expect(parsed.data.date.toISOString()).toBe('2026-03-19T15:30:00.000Z');
  });

  it('空白 timezone 视同未设置，回退站点时区', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(
      blog.safeParse({ title: '时区', date: '2026-03-20 00:30', timezone: '   ' })
    );

    expect(parsed.data.timezone).toBeUndefined();
    expect(parsed.data.date.toISOString()).toBe('2026-03-19T16:30:00.000Z');
  });

  it('YAML 空键（null）也视同未设置，不产生多余 frontmatter diff', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(
      blog.safeParse({ title: '时区', date: '2026-03-20 00:30', timezone: null })
    );

    expect(parsed.data.timezone).toBeUndefined();
    expect(parsed.data.date.toISOString()).toBe('2026-03-19T16:30:00.000Z');
  });

  it('日期写法非法时，报错文案点名条目时区', async () => {
    const { blog } = await loadSchemas();
    const result = parsedFail(
      blog.safeParse({ title: '时区', date: '13/40/2026', timezone: 'Asia/Tokyo' })
    );

    const dateIssue = result.error.issues.find((issue) => issue.path.join('.') === 'date');
    expect(dateIssue?.message).toContain('无时区写法按条目时区 Asia/Tokyo 解释');
  });
});

describe('ac-2 非法 timezone 的字段级报错', () => {
  it('非法 IANA 名只报 timezone 字段，并给出中文提示', async () => {
    const { blog } = await loadSchemas();
    const result = parsedFail(
      blog.safeParse({ title: '时区', date: '2026-03-20', timezone: 'Asia/Shangai' })
    );

    expect(timezoneIssues(result)).toHaveLength(1);
    expect(timezoneIssues(result)[0]?.message).toBe(ENTRY_TIMEZONE_MESSAGE);
    // 先校验时区，非法时不再拿站点时区去猜日期：只留时区这一条 issue。
    expect(result.error.issues).toHaveLength(1);
  });

  it('非字符串 timezone（数字 / 数组）同样走同一条中文字段级提示', async () => {
    const { blog } = await loadSchemas();

    for (const timezone of [8, ['Asia/Tokyo'], true]) {
      const result = parsedFail(blog.safeParse({ title: '时区', date: '2026-03-20', timezone }));
      expect(timezoneIssues(result), JSON.stringify(timezone)).toHaveLength(1);
      expect(timezoneIssues(result)[0]?.message).toBe(ENTRY_TIMEZONE_MESSAGE);
    }
  });
});

describe('ac-2 其余集合同样支持 timezone', () => {
  it('bits 按条目时区解析 date', async () => {
    const { bits } = await loadSchemas();
    const parsed = parsedOk(
      bits.safeParse({ date: '2026-03-20 09:00', timezone: 'Asia/Tokyo' })
    );

    expect(parsed.data.date.toISOString()).toBe('2026-03-20T00:00:00.000Z');
    expect(parsed.data.dateText).toBe('2026-03-20');
    expect(parsed.data.timezone).toBe('Asia/Tokyo');
  });

  it('projects 的 date 与 versions[].date 共用条目时区', async () => {
    const { projects } = await loadSchemas();
    const parsed = parsedOk(
      projects.safeParse({
        title: '项目',
        date: '2026-03-20 09:00',
        timezone: 'Asia/Tokyo',
        versionLabel: 'v2.0',
        versions: [{ label: 'v1.0', date: '2026-03-01 09:00' }]
      })
    );

    expect(parsed.data.date.toISOString()).toBe('2026-03-20T00:00:00.000Z');
    expect(parsed.data.dateText).toBe('2026-03-20');
    expect(parsed.data.versions?.[0]?.date.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(parsed.data.versions?.[0]?.dateText).toBe('2026-03-01');
    expect(parsed.data.timezone).toBe('Asia/Tokyo');
  });

  it('devlog 按条目时区解析 date', async () => {
    const { devlog } = await loadSchemas();
    const parsed = parsedOk(
      devlog.safeParse({
        title: '日志',
        project: '项目',
        date: '2026-03-20 09:00',
        timezone: 'Asia/Tokyo'
      })
    );

    expect(parsed.data.date.toISOString()).toBe('2026-03-20T00:00:00.000Z');
    expect(parsed.data.timezone).toBe('Asia/Tokyo');
  });

  it('四个集合对非法 timezone 都给字段级 issue', async () => {
    const { blog, projects, bits, devlog } = await loadSchemas();
    const payloads: Array<[string, SchemaLike, Record<string, unknown>]> = [
      ['blog', blog, { title: '时区', date: '2026-03-20' }],
      ['projects', projects, { title: '项目', date: '2026-03-20' }],
      ['bits', bits, { date: '2026-03-20' }],
      ['devlog', devlog, { title: '日志', project: '项目', date: '2026-03-20' }]
    ];

    for (const [name, schema, payload] of payloads) {
      const result = parsedFail(schema.safeParse({ ...payload, timezone: 'Not/AZone' }));
      const issues = timezoneIssues(result);
      expect(issues, name).toHaveLength(1);
      expect(issues[0]?.message, name).toBe(ENTRY_TIMEZONE_MESSAGE);
    }
  });
});

describe('ac-2 缺省回退站点时区（SITE_TIMEZONE 仍是唯一优先级）', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('未写 timezone 时按 SITE_TIMEZONE 解释', async () => {
    vi.stubEnv('SITE_TIMEZONE', 'America/New_York');

    const { blog } = await loadSchemas();
    const parsed = parsedOk(blog.safeParse({ title: '时区', date: '2026-01-15 00:30' }));

    // 纽约 1 月是 EST（UTC-5）：00:30 → 05:30Z
    expect(parsed.data.date.toISOString()).toBe('2026-01-15T05:30:00.000Z');
    expect(parsed.data.timezone).toBeUndefined();
  });

  it('条目 timezone 覆盖 SITE_TIMEZONE', async () => {
    vi.stubEnv('SITE_TIMEZONE', 'America/New_York');

    const { blog } = await loadSchemas();
    const parsed = parsedOk(
      blog.safeParse({ title: '时区', date: '2026-01-15 00:30', timezone: 'Asia/Tokyo' })
    );

    // 东京 00:30 = 前一天 15:30Z，与 env 里的纽约无关
    expect(parsed.data.date.toISOString()).toBe('2026-01-14T15:30:00.000Z');
    expect(parsed.data.timezone).toBe('Asia/Tokyo');
  });

  it('站点时区默认值与 site.json / site.config.mjs 一致', async () => {
    const { getSiteTimezone } = await import('../src/utils/site-timezone');
    expect(getSiteTimezone()).toBe(SITE_TIMEZONE);
  });
});

describe('ac-2 entry-timezone helper', () => {
  it('isValidEntryTimezone 只接受非空且可被 Intl 识别的时区名', async () => {
    const { isValidEntryTimezone } = await import('../src/lib/entry-timezone');

    expect(isValidEntryTimezone('Asia/Tokyo')).toBe(true);
    expect(isValidEntryTimezone('UTC')).toBe(true);
    expect(isValidEntryTimezone('  Asia/Tokyo  ')).toBe(true);
    expect(isValidEntryTimezone('Asia/Shangai')).toBe(false);
    expect(isValidEntryTimezone('Not/AZone')).toBe(false);
    expect(isValidEntryTimezone('')).toBe(false);
    expect(isValidEntryTimezone('   ')).toBe(false);
    expect(isValidEntryTimezone(null)).toBe(false);
    expect(isValidEntryTimezone(undefined)).toBe(false);
    expect(isValidEntryTimezone(8)).toBe(false);
  });

  it('normalizeEntryTimezone 返回 trim 后的 IANA 名，非法与缺失返回 null', async () => {
    const { normalizeEntryTimezone } = await import('../src/lib/entry-timezone');

    expect(normalizeEntryTimezone('  Asia/Tokyo  ')).toBe('Asia/Tokyo');
    expect(normalizeEntryTimezone('UTC')).toBe('UTC');
    expect(normalizeEntryTimezone('Asia/Shangai')).toBeNull();
    expect(normalizeEntryTimezone('')).toBeNull();
    expect(normalizeEntryTimezone(undefined)).toBeNull();
  });

  it('schema 输出的 entry.data.timezone 类型是 string | undefined', async () => {
    const { blog } = await loadSchemas();
    const parsed = parsedOk(blog.safeParse({ title: '时区', date: '2026-03-20', timezone: 'Asia/Tokyo' }));

    expect(readEntryTimezone(parsed.data as unknown as CollectionEntry<'blog'>['data'])).toBe('Asia/Tokyo');
  });

  it('getEntryTimezone 条目时区优先，缺失/空白/非法都回退站点时区', async () => {
    const { getEntryTimezone } = await import('../src/lib/entry-timezone');
    const { getSiteTimezone } = await import('../src/utils/site-timezone');
    const siteTimezone = getSiteTimezone();

    expect(getEntryTimezone({ data: { timezone: 'Asia/Tokyo' } })).toBe('Asia/Tokyo');
    expect(getEntryTimezone({ data: { timezone: '  Asia/Tokyo  ' } })).toBe('Asia/Tokyo');
    expect(getEntryTimezone({ data: {} })).toBe(siteTimezone);
    expect(getEntryTimezone({ data: { timezone: undefined } })).toBe(siteTimezone);
    expect(getEntryTimezone({ data: { timezone: '' } })).toBe(siteTimezone);
    // schema 拦下来的非法值不会进 data；这里仍防御性回退，避免展示层炸掉。
    expect(getEntryTimezone({ data: { timezone: 'Not/AZone' } })).toBe(siteTimezone);
  });
});
