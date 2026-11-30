import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

vi.mock('astro:content', () => ({
  getCollection: vi.fn()
}));

import { getCollection } from 'astro:content';
import {
  applyContentOrder,
  computeDateInsertOrder,
  hasContentOrderKeys,
  parseContentOrderDoc,
  resolveContentOrderKey,
  type ContentOrderDoc
} from '../src/lib/content-order';
import { GET } from '../src/pages/blog/index.json';
import { getVisibleblogs } from '../src/lib/content';

/**
 * ac-7：`_order.json` 的解析 / 自愈 / pinned / 未知键 / 缺失回退，
 * 以及「谁消费、谁不消费」（`/blog/index.json` 消费，`/archive/` 与 RSS 走的
 * `getVisibleblogs` 不消费）。
 */

const getCollectionMock = vi.mocked(getCollection);

type TestBlogEntry = {
  id: string;
  filePath: string;
  body: string;
  data: {
    title: string;
    date: Date;
    dateText: string;
    draft: boolean;
    tags: string[];
    slug?: string;
    versionGroup?: string;
    versionLabel?: string;
    series?: string;
    seriesName?: string;
    seriesOrder?: number;
  };
};

type TestBlogItem = { entry: TestBlogEntry };

const blogAccessor = {
  key: (item: TestBlogItem) => resolveContentOrderKey(item.entry, 'blog'),
  time: (item: TestBlogItem) => item.entry.data.date.valueOf()
};

const makeEntry = (
  id: string,
  date: string,
  data: Partial<TestBlogEntry['data']> = {}
): TestBlogEntry => ({
  id,
  filePath: `/tmp/${id}/index.md`,
  body: '',
  data: {
    title: id,
    date: new Date(`${date}T00:00:00+08:00`),
    dateText: date,
    draft: false,
    tags: [],
    ...data
  }
});

const makeItem = (entry: TestBlogEntry): TestBlogItem => ({ entry });

const docFrom = (input: unknown): ContentOrderDoc => parseContentOrderDoc(JSON.stringify(input));

describe('ac-7 内容顺序表解析（parseContentOrderDoc）', () => {
  it('解析 pinned / order，缺失字段按空处理', () => {
    const doc = docFrom({
      schema: 1,
      updatedAt: '2026-11-27T17:45:00+08:00',
      pinned: ['slug:pinned-post'],
      order: ['slug:b', 'slug:c']
    });

    expect(doc.pinned).toEqual(['slug:pinned-post']);
    expect(doc.order).toEqual(['slug:b', 'slug:c']);
    expect(doc.updatedAt).toBe('2026-11-27T17:45:00+08:00');
    expect(doc.issues).toMatchObject({
      invalidDocument: false,
      duplicateKeys: [],
      invalidKeys: [],
      unknownFields: []
    });

    expect(parseContentOrderDoc('{"schema":1}').order).toEqual([]);
  });

  it('坏 JSON / 非对象回退空文档且不抛错', () => {
    expect(parseContentOrderDoc('{ not json').issues.invalidDocument).toBe(true);
    expect(parseContentOrderDoc('[]').issues.invalidDocument).toBe(true);
    expect(parseContentOrderDoc('null').issues.invalidDocument).toBe(true);
    expect(parseContentOrderDoc('{ not json').order).toEqual([]);
    // 文件缺失（空文本）不是坏文件：现状 = 日期序。
    expect(parseContentOrderDoc('').issues.invalidDocument).toBe(false);
  });

  it('重复键只保留首次、非法键忽略、未知字段与未知 schema 进 issues', () => {
    const doc = docFrom({
      schema: 2,
      pinned: ['slug:a', 'slug:a', 42, ''],
      order: ['slug:b', 'slug:a', 'slug:b'],
      extra: true
    });

    expect(doc.pinned).toEqual(['slug:a']);
    expect(doc.order).toEqual(['slug:b']);
    expect(doc.issues.duplicateKeys).toEqual(['slug:a', 'slug:b', 'slug:a']);
    expect(doc.issues.invalidKeys).toEqual(['42', '']);
    expect(doc.issues.unknownFields).toEqual(['extra']);
    expect(doc.issues.unsupportedSchema).toBe(2);
  });
});

describe('ac-7 顺序键（resolveContentOrderKey）', () => {
  it('blog 优先级：versionGroup → 稳定 slug → entryId 压平', () => {
    expect(resolveContentOrderKey(
      makeEntry('2026-01-01-v1', '2026-01-01', { versionGroup: 'theme-intro', slug: 'theme-intro' }),
      'blog'
    )).toBe('versionGroup:theme-intro');

    expect(resolveContentOrderKey(
      makeEntry('2026-02-01-standalone', '2026-02-01', { slug: 'standalone' }),
      'blog'
    )).toBe('slug:standalone');

    expect(resolveContentOrderKey(makeEntry('2026-03-01-no-slug', '2026-03-01'), 'blog'))
      .toBe('slug:2026-03-01-no-slug');
  });

  it('同一版本组发新版本不换键（键取 versionGroup 而不是 entryId）', () => {
    const v1 = makeEntry('2026-01-01-theme', '2026-01-01', { versionGroup: 'theme', slug: 'theme' });
    const v2 = makeEntry('2026-05-01-theme', '2026-05-01', { versionGroup: 'theme', slug: 'theme' });

    expect(resolveContentOrderKey(v1, 'blog')).toBe(resolveContentOrderKey(v2, 'blog'));
  });

  it('projects 键与 project-routing 的分组键同源（slug → entryId）', () => {
    expect(resolveContentOrderKey(
      makeEntry('2026-01-01-demo', '2026-01-01', { slug: 'demo-project' }),
      'projects'
    )).toBe('slug:demo-project');

    // 日期形式的 slug 不算稳定键，回退 entryId
    expect(resolveContentOrderKey(
      makeEntry('2026-01-01-demo', '2026-01-01', { slug: '2026-01-01-demo' }),
      'projects'
    )).toBe('single:2026-01-01-demo');
  });
});

describe('ac-7 应用顺序（applyContentOrder）', () => {
  const alpha = makeEntry('2026-01-01-alpha', '2026-01-01');
  const beta = makeEntry('2026-02-01-beta', '2026-02-01');
  const gamma = makeEntry('2026-03-01-gamma', '2026-03-01');

  it('pinned 最前（保持 pinned 内次序）→ order → 未列条目按日期倒序补', () => {
    const doc = docFrom({
      schema: 1,
      pinned: ['slug:2026-02-01-beta'],
      order: ['slug:2026-01-01-alpha']
    });

    const result = applyContentOrder(
      [makeItem(gamma), makeItem(beta), makeItem(alpha)],
      doc,
      blogAccessor
    );

    expect(result.ordered.map((item) => item.entry.id)).toEqual([
      '2026-02-01-beta',
      '2026-01-01-alpha',
      '2026-03-01-gamma'
    ]);
    expect(result.pinned).toEqual(['slug:2026-02-01-beta']);
    expect(result.unlisted).toEqual(['slug:2026-03-01-gamma']);
  });

  it('未知键忽略并记 issues.unknownKeys，条目一个都不丢', () => {
    const doc = docFrom({
      schema: 1,
      pinned: ['slug:deleted-post'],
      order: ['slug:2026-03-01-gamma', 'slug:2026-01-01-alpha']
    });

    const result = applyContentOrder(
      [makeItem(alpha), makeItem(beta), makeItem(gamma)],
      doc,
      blogAccessor
    );

    expect(result.issues.unknownKeys).toEqual(['slug:deleted-post']);
    expect(result.ordered).toHaveLength(3);
    expect(result.ordered.map((item) => item.entry.id)).toEqual([
      '2026-03-01-gamma',
      '2026-01-01-alpha',
      '2026-02-01-beta'
    ]);
  });

  it('缺失顺序表 = 现状（日期倒序）', () => {
    const result = applyContentOrder(
      [makeItem(alpha), makeItem(beta), makeItem(gamma)],
      null,
      blogAccessor
    );

    expect(result.ordered.map((item) => item.entry.id)).toEqual([
      '2026-03-01-gamma',
      '2026-02-01-beta',
      '2026-01-01-alpha'
    ]);
    expect(result.pinned).toEqual([]);
    expect(hasContentOrderKeys(null)).toBe(false);
  });

  it('版本组成员共用一个键：置顶时随组移动，组内保持输入次序', () => {
    const v1 = makeEntry('2026-01-01-theme', '2026-01-01', { versionGroup: 'theme', slug: 'theme' });
    const v2 = makeEntry('2026-05-01-theme', '2026-05-01', { versionGroup: 'theme', slug: 'theme' });
    const doc = docFrom({ schema: 1, pinned: ['versionGroup:theme'] });

    const result = applyContentOrder(
      [makeItem(v2), makeItem(gamma), makeItem(v1)],
      doc,
      blogAccessor
    );

    expect(result.ordered.map((item) => item.entry.id)).toEqual([
      '2026-05-01-theme',
      '2026-01-01-theme',
      '2026-03-01-gamma'
    ]);
    expect(result.issues.unknownKeys).toEqual([]);
  });
});

describe('ac-9 算位函数（computeDateInsertOrder，U3 复用）', () => {
  const units = [
    { key: 'slug:newest', time: new Date('2026-03-01T00:00:00+08:00').valueOf() },
    { key: 'slug:middle', time: new Date('2026-02-01T00:00:00+08:00').valueOf() },
    { key: 'slug:oldest', time: new Date('2026-01-01T00:00:00+08:00').valueOf() }
  ];

  it('按日期插到正确落位，其它键相对次序不变（othersChanged=false）', () => {
    const result = computeDateInsertOrder({
      doc: docFrom({ schema: 1, order: ['slug:newest', 'slug:middle', 'slug:oldest'] }),
      units,
      next: { key: 'slug:inserted', time: new Date('2026-02-15T00:00:00+08:00').valueOf() }
    });

    expect(result.index).toBe(1);
    expect(result.order).toEqual(['slug:newest', 'slug:inserted', 'slug:middle', 'slug:oldest']);
    expect(result.othersChanged).toBe(false);
  });

  it('新条目比所有条目都旧时追加到末尾；比所有条目都新时排最前', () => {
    const emptyDoc = docFrom({ schema: 1, order: ['slug:newest', 'slug:middle', 'slug:oldest'] });

    expect(computeDateInsertOrder({
      doc: emptyDoc,
      units,
      next: { key: 'slug:ancient', time: new Date('2025-01-01T00:00:00+08:00').valueOf() }
    }).order).toEqual(['slug:newest', 'slug:middle', 'slug:oldest', 'slug:ancient']);

    expect(computeDateInsertOrder({
      doc: emptyDoc,
      units,
      next: { key: 'slug:fresh', time: new Date('2026-04-01T00:00:00+08:00').valueOf() }
    }).order).toEqual(['slug:fresh', 'slug:newest', 'slug:middle', 'slug:oldest']);
  });

  it('没有既有顺序表时按日期补位，也不改动既有键次序', () => {
    const result = computeDateInsertOrder({
      doc: null,
      units,
      next: { key: 'slug:inserted', time: new Date('2026-01-15T00:00:00+08:00').valueOf() }
    });

    expect(result.order).toEqual(['slug:newest', 'slug:middle', 'slug:inserted', 'slug:oldest']);
    expect(result.pinned).toEqual([]);
  });
});

describe('ac-7 公开端消费边界', () => {
  let tempRoot = '';

  const writeContentFile = async (entryId: string): Promise<string> => {
    const directory = path.join(tempRoot, 'content', 'blog', ...entryId.split('/'));
    await mkdir(directory, { recursive: true });
    const filePath = path.join(directory, 'index.md');
    await writeFile(filePath, '---\ntitle: test\n---\n', 'utf8');
    return filePath;
  };

  const writeOrderFile = async (content: string): Promise<void> => {
    await mkdir(path.join(tempRoot, 'content', 'blog'), { recursive: true });
    await writeFile(path.join(tempRoot, 'content', 'blog', '_order.json'), content, 'utf8');
  };

  const setupEntries = async (): Promise<TestBlogEntry[]> => {
    const specs: Array<[string, string, Partial<TestBlogEntry['data']>]> = [
      ['2026-01-01-alpha', '2026-01-01', {}],
      ['2026-02-01-beta', '2026-02-01', {}],
      ['2026-03-01-gamma', '2026-03-01', {}]
    ];
    const entries: TestBlogEntry[] = [];
    for (const [entryId, date, data] of specs) {
      const filePath = await writeContentFile(entryId);
      entries.push({ ...makeEntry(entryId, date, data), filePath });
    }
    getCollectionMock.mockResolvedValue(entries as never);
    return entries;
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-blog-order-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    getCollectionMock.mockReset();
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    tempRoot = '';
  });

  it('`/blog/index.json` 消费 `_order.json`：pinned 最前、order 随后', async () => {
    await setupEntries();
    await writeOrderFile(JSON.stringify({
      schema: 1,
      pinned: ['slug:2026-03-01-gamma'],
      order: ['slug:2026-01-01-alpha', 'slug:2026-02-01-beta']
    }));

    const response = await GET({} as never);
    const items = (await response.json()) as Array<{ slug: string }>;

    expect(items.map((item) => item.slug)).toEqual([
      '2026-03-01-gamma',
      '2026-01-01-alpha',
      '2026-02-01-beta'
    ]);
  });

  it('删除 `_order.json` 即回退日期倒序（自愈）', async () => {
    await setupEntries();
    await writeOrderFile(JSON.stringify({ schema: 1, order: ['slug:2026-01-01-alpha'] }));

    await unlink(path.join(tempRoot, 'content', 'blog', '_order.json'));

    const response = await GET({} as never);
    const items = (await response.json()) as Array<{ slug: string }>;
    expect(items.map((item) => item.slug)).toEqual([
      '2026-03-01-gamma',
      '2026-02-01-beta',
      '2026-01-01-alpha'
    ]);
  });

  it('坏 `_order.json` 回退日期序并提示（不抛错）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await setupEntries();
    await writeOrderFile('{ broken json');

    const response = await GET({} as never);
    const items = (await response.json()) as Array<{ slug: string }>;

    expect(items.map((item) => item.slug)).toEqual([
      '2026-03-01-gamma',
      '2026-02-01-beta',
      '2026-01-01-alpha'
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('_order.json'));
    warn.mockRestore();
  });

  it('`/archive/`、RSS、sitemap 走的 getVisibleblogs 不消费顺序表', async () => {
    await setupEntries();
    await writeOrderFile(JSON.stringify({
      schema: 1,
      pinned: ['slug:2026-03-01-gamma'],
      order: ['slug:2026-01-01-alpha', 'slug:2026-02-01-beta']
    }));

    const entries = await getVisibleblogs();
    expect(entries.map((entry) => entry.id)).toEqual([
      '2026-03-01-gamma',
      '2026-02-01-beta',
      '2026-01-01-alpha'
    ]);
  });
});

describe('series / versionGroup 格式校验（顺序键的来源字段）', () => {
  const buildValues = (overrides: Record<string, string>) => ({
    title: '标题',
    description: '',
    date: '2026-01-01',
    publishedAt: '',
    updatedAt: '',
    tagsText: '',
    draft: false,
    slug: '',
    versionGroup: '',
    versionLabel: '',
    versionName: '',
    versionSummary: '',
    versionOrder: '',
    series: '',
    seriesName: '',
    seriesOrder: '',
    ogImage: '',
    ogImageAlt: '',
    badge: '',
    ...overrides
  });

  it('非法 versionGroup / series 产出字段级 issue，不落盘', async () => {
    const { buildBlogFrontmatterFromValues } = await import(
      '../src/lib/admin-console/content-blog-frontmatter'
    );

    const result = buildBlogFrontmatterFromValues(buildValues({
      versionGroup: 'Theme Intro',
      series: 'with space'
    }));

    expect(result.frontmatter).toBeUndefined();
    expect(result.issues.map((issue) => issue.path)).toEqual(['versionGroup', 'series']);
  });

  it('合法 kebab-case（允许 CJK）通过', async () => {
    const { buildBlogFrontmatterFromValues } = await import(
      '../src/lib/admin-console/content-blog-frontmatter'
    );

    const result = buildBlogFrontmatterFromValues(buildValues({
      versionGroup: 'theme-intro',
      series: '主题搭建手记'
    }));

    expect(result.issues).toEqual([]);
    expect(result.frontmatter).toMatchObject({
      versionGroup: 'theme-intro',
      series: '主题搭建手记'
    });
  });
});
