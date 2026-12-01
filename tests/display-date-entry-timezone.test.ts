import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

/**
 * ac-5：公开端展示按条目时区。
 *
 * 展示层（`resolveArticleDateItems`）本身只接受 `timeZone` 入参；「条目时区从哪来」的契约在
 * `getEntryTimezone(entry)` 与 ArticleLayout 的接线里。这里把两段合起来测：
 * 用真实内容 schema 解析 frontmatter，再取生效时区交给展示层，断言最终输出的日期文案。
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
import { getEntryTimezone } from '../src/lib/entry-timezone';
import { getBitsSearchIndex } from '../src/lib/bits';
import {
  getTimeZoneOffsetLabel,
  getTimeZoneShortName,
  resolveArticleDateItems,
  type DisplayDateItem
} from '../src/lib/display-date';

type RawIssue = { path: (string | number)[]; message: string };
type BlogData = {
  date: Date;
  dateText: string;
  dateHasTime: boolean;
  publishedAt?: Date;
  publishedAtText?: string;
  publishedAtHasTime?: boolean;
  updatedAt?: Date;
  updatedAtText?: string;
  updatedAtHasTime?: boolean;
  timezone?: string;
};
type ParseResult =
  | { success: true; data: BlogData }
  | { success: false; error: { issues: RawIssue[] } };
type SchemaLike = { safeParse: (value: unknown) => ParseResult };
type SchemaFactory = (context: { image: () => unknown }) => SchemaLike;

const read = (relative: string) => readFile(path.join(process.cwd(), relative), 'utf8');

const parseBlogFrontmatter = async (frontmatter: Record<string, unknown>): Promise<BlogData> => {
  const { collections } = await import('../src/content.config');
  const { z } = await import('astro/zod');
  const schema = (collections.blog as unknown as { schema: SchemaFactory }).schema({
    image: () => z.string()
  });
  const parsed = schema.safeParse(frontmatter);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => issue.message).join(' | '));
  }
  return parsed.data;
};

const firstItem = (items: readonly DisplayDateItem[]): DisplayDateItem => {
  const [item] = items;
  if (!item) throw new Error('预期至少一个日期项');
  return item;
};

const toDateValue = (data: BlogData) => ({
  date: data.date,
  text: data.dateText,
  hasTime: data.dateHasTime
});

describe('ac-5 文章页日期按条目时区展示', () => {
  it('datetime 粒度展示条目时区的墙上时间，而不是站点时区', async () => {
    const data = await parseBlogFrontmatter({
      title: '时区',
      date: '2026-03-20 14:30',
      timezone: 'Asia/Tokyo'
    });
    const entry = { id: '2026-03-20-timezone', data };
    const timeZone = getEntryTimezone(entry);

    expect(timeZone).toBe('Asia/Tokyo');
    const item = firstItem(
      resolveArticleDateItems({
        mode: 'updated',
        timeZone,
        granularity: 'datetime',
        date: toDateValue(data)
      })
    );

    // 作者写的 14:30 是东京时间，展示必须还是 14:30。
    expect(item.text).toBe('2026-03-20 14:30');
    expect(item.iso).toBe('2026-03-20T05:30:00.000Z');
    expect(item.timeZone).toBe('Asia/Tokyo');
    expect(item.timeZoneLabel).toBe('UTC+9');
    expect(item.text).not.toContain('CST');
    expect(item.text).not.toContain('UTC');

    // 反向对照：同一个时刻按站点时区（上海）渲染会早一小时，证明断言能区分两个时区。
    const siteItem = firstItem(
      resolveArticleDateItems({
        mode: 'updated',
        timeZone: 'Asia/Shanghai',
        granularity: 'datetime',
        date: toDateValue(data)
      })
    );
    expect(siteItem.text).toBe('2026-03-20 13:30');
  });

  it('纯日期条目沿用 dateText，不因时区换算挪动日历日', async () => {
    const data = await parseBlogFrontmatter({
      title: '时区',
      date: '2026-03-20',
      timezone: 'Asia/Tokyo'
    });
    const entry = { id: '2026-03-20-timezone', data };

    // 东京 2026-03-20 00:00 = 2026-03-19T15:00Z；按站点时区格式化成日期会变成 3 月 19 日。
    expect(data.date.toISOString()).toBe('2026-03-19T15:00:00.000Z');
    const item = firstItem(
      resolveArticleDateItems({
        mode: 'updated',
        timeZone: getEntryTimezone(entry),
        granularity: 'datetime',
        date: toDateValue(data)
      })
    );

    expect(item.text).toBe('2026-03-20');
    expect(item.iso).toBe('2026-03-20');
    expect(item.hasTime).toBe(false);
    expect(item.timeZone).toBe('Asia/Tokyo');
  });

  it('both 模式下发布与更新都按条目时区展示', async () => {
    const data = await parseBlogFrontmatter({
      title: '时区',
      date: '2026-03-19',
      publishedAt: '2026-03-20 09:00',
      updatedAt: '2026-03-21 18:30',
      timezone: 'Asia/Tokyo'
    });
    const entry = { id: '2026-03-20-timezone', data };
    const items = resolveArticleDateItems({
      mode: 'both',
      timeZone: getEntryTimezone(entry),
      granularity: 'datetime',
      date: toDateValue(data),
      publishedAt: data.publishedAt
        ? { date: data.publishedAt, text: data.publishedAtText, hasTime: data.publishedAtHasTime }
        : undefined,
      updatedAt: data.updatedAt
        ? { date: data.updatedAt, text: data.updatedAtText, hasTime: data.updatedAtHasTime }
        : undefined
    });

    expect(items.map((item) => item.kind)).toEqual(['published', 'updated']);
    expect(items.map((item) => item.text)).toEqual(['2026-03-20 09:00', '2026-03-21 18:30']);
    expect(items.map((item) => item.timeZoneLabel)).toEqual(['UTC+9', 'UTC+9']);
  });

  it('绝对时刻写法按条目时区换算 dateText，展示日期以 dateText 为准', async () => {
    const data = await parseBlogFrontmatter({
      title: '时区',
      date: '2026-03-01T02:00:00Z',
      timezone: 'America/Los_Angeles'
    });
    const entry = { id: '2026-03-01-timezone', data };

    expect(data.dateText).toBe('2026-02-28');
    const item = firstItem(
      resolveArticleDateItems({
        mode: 'updated',
        timeZone: getEntryTimezone(entry),
        date: toDateValue(data)
      })
    );

    expect(item.text).toBe('2026-02-28');
    expect(item.iso).toBe('2026-02-28');
    expect(item.timeZone).toBe('America/Los_Angeles');
    expect(item.timeZoneLabel).toBe('UTC-8');
  });

  it('条目时区短名与偏移给客户端后缀使用（含夏令时）', async () => {
    const winter = new Date('2026-03-01T02:00:00.000Z');
    const summer = new Date('2026-07-01T02:00:00.000Z');

    expect(getTimeZoneShortName('Asia/Tokyo', winter)).toBe('UTC+9');
    expect(getTimeZoneOffsetLabel('Asia/Tokyo', winter)).toBe('UTC+9');
    // 洛杉矶 3 月 1 日仍是 PST，7 月 1 日是 PDT：同一个条目时区按时刻给不同偏移。
    expect(getTimeZoneOffsetLabel('America/Los_Angeles', winter)).toBe('UTC-8');
    expect(getTimeZoneOffsetLabel('America/Los_Angeles', summer)).toBe('UTC-7');
  });
});

describe('ac-5 接线：ArticleLayout 从条目取时区', () => {
  it('ArticleLayout 用 getEntryTimezone(entry) 喂 resolveArticleDateItems', async () => {
    const source = await read('src/layouts/ArticleLayout.astro');

    expect(source).toContain("from '../lib/entry-timezone'");
    expect(source).toMatch(/timeZone:\s*getEntryTimezone\(entry\)/);
    // 文章页不再自己读站点时区：条目时区缺省时才回退站点时区（helper 内完成）。
    expect(source).not.toContain('getSiteTimezone');
    // 生效时区写进 <time> 的 data 属性，客户端 article-dates.ts 用它补后缀。
    expect(source).toContain('data-site-timezone={item.timeZone}');
  });

  it('display-date 不自己读站点时区，时区一律由调用方传入', async () => {
    const source = await read('src/lib/display-date.ts');

    expect(source).not.toContain('site-timezone');
    expect(source).toMatch(/timeZone: string/);
  });
});

describe('ac-5 bits 的时刻标签按条目时区', () => {
  it('同一时刻的 bit 按各自条目时区展示墙上时间', async () => {
    const getCollectionMock = vi.mocked(getCollection);
    // 2026-03-20T05:30Z = 东京 14:30 / 上海 13:30
    const instant = new Date('2026-03-20T05:30:00.000Z');
    getCollectionMock.mockResolvedValue([
      {
        id: 'tokyo-bit',
        collection: 'bits',
        body: '',
        data: {
          title: '东京动态',
          description: '',
          date: instant,
          dateText: '2026-03-20',
          dateHasTime: true,
          timezone: 'Asia/Tokyo',
          tags: [],
          draft: false
        }
      },
      {
        id: 'site-bit',
        collection: 'bits',
        body: '',
        data: {
          title: '站点动态',
          description: '',
          date: instant,
          dateText: '2026-03-20',
          dateHasTime: true,
          tags: [],
          draft: false
        }
      }
    ] as never);

    const index = await getBitsSearchIndex();
    const byKey = new Map(index.map((item) => [item.key, item]));

    expect(byKey.get('tokyo-bit')?.dateLabel).toBe('2026-03-20 14:30');
    expect(byKey.get('site-bit')?.dateLabel).toBe('2026-03-20 13:30');
  });

  it('BitCard / BitDialog / bits.ts 都从条目取生效时区', async () => {
    for (const file of ['src/components/BitCard.astro', 'src/components/BitDialog.astro']) {
      const source = await read(file);
      expect(source, file).toContain('getEntryTimezone(bitEntry)');
      expect(source, file).not.toContain('getSiteTimezone');
    }

    const bitsSource = await read('src/lib/bits.ts');
    expect(bitsSource).toContain('getEntryTimezone');
    expect(bitsSource).not.toContain('getSiteTimezone');
  });
});
