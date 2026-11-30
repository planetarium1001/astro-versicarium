import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

vi.mock('astro:content', () => ({
  defineCollection: <T>(config: T): T => config,
  getCollection: vi.fn()
}));

vi.mock('astro/zod', async () => {
  const actual = await import('zod');
  return { z: actual.z };
});

import { getCollection } from 'astro:content';
import {
  applyContentOrder,
  parseContentOrderDoc,
  resolveContentOrderKey,
  type ContentOrderDoc
} from '../src/lib/content-order';
import { readContentOrderDocFile } from '../src/lib/content-entry-files';
import { getContentOrderDoc, getVisibleBlogListItems } from '../src/lib/content';
import { contentAssets, collectContentAttachmentPaths } from '../src/integrations/content-assets.mjs';

/**
 * CONTENT-PIPELINE 的三个 P2：
 * - CP-01：`_order.json` 坏 schema / 字段类型错误时真正回退日期序（与警告、docs/content.md 一致）；
 * - CP-02：`updatedAt` 与 `max(date, publishedAt)` 比较，禁止「更新于」早于「发布于」；
 * - CP-03：构建期附件复制跳过 `draft: true` 条目的附件（草稿附件不进 dist）。
 */

const ROOT_ENV = 'ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT';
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
  };
};

const makeEntry = (
  id: string,
  date: string,
  data: Partial<TestBlogEntry['data']> = {}
): TestBlogEntry => ({
  id,
  filePath: '',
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

const blogAccessor = {
  key: (entry: TestBlogEntry) => resolveContentOrderKey(entry, 'blog'),
  time: (entry: TestBlogEntry) => entry.data.date.valueOf()
};

const docFrom = (value: unknown): ContentOrderDoc => parseContentOrderDoc(JSON.stringify(value));

/** 日期倒序（`getVisibleblogs` 的默认次序）。 */
const dateDesc = (...ids: string[]) => ids;

let tempRoot = '';

const setTempRoot = (root: string): void => {
  tempRoot = root;
  process.env[ROOT_ENV] = root;
};

const createTempRoot = async (prefix: string): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  setTempRoot(root);
  return root;
};

const writeTextFile = async (relativePath: string, content: string): Promise<string> => {
  const filePath = path.join(tempRoot, ...relativePath.split('/'));
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, 'utf8');
  return filePath;
};

const writeOrderFile = async (
  collection: 'blog' | 'projects',
  content: string
): Promise<void> => {
  await writeTextFile(`content/${collection}/_order.json`, content);
};

afterEach(async () => {
  delete process.env[ROOT_ENV];
  getCollectionMock.mockReset();
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = '';
});

describe('CP-01 坏 schema / 字段类型错误回退日期序（applyContentOrder）', () => {
  const alpha = makeEntry('2026-01-01-alpha', '2026-01-01');
  const beta = makeEntry('2026-02-01-beta', '2026-02-01');
  const gamma = makeEntry('2026-03-01-gamma', '2026-03-01');
  const entries = [gamma, beta, alpha];

  it('schema 不匹配：残留的 pinned / order 不生效，按日期倒序', () => {
    const doc = docFrom({
      schema: 2,
      pinned: ['slug:2026-01-01-alpha'],
      order: ['slug:2026-02-01-beta']
    });

    const result = applyContentOrder(entries, doc, blogAccessor);

    expect(result.ordered.map((entry) => entry.id)).toEqual(
      dateDesc('2026-03-01-gamma', '2026-02-01-beta', '2026-01-01-alpha')
    );
    expect(result.pinned).toEqual([]);
    // 诊断信息不丢：调用方/警告仍能说明是哪份文件、哪一条 issue。
    expect(result.issues.unsupportedSchema).toBe(2);
  });

  it('顶层字段类型错误（order 不是数组）：整份不可用，pinned 也不生效', () => {
    const doc = docFrom({
      schema: 1,
      pinned: ['slug:2026-01-01-alpha'],
      order: 'slug:2026-02-01-beta'
    });

    const result = applyContentOrder(entries, doc, blogAccessor);

    expect(result.ordered.map((entry) => entry.id)).toEqual(
      dateDesc('2026-03-01-gamma', '2026-02-01-beta', '2026-01-01-alpha')
    );
    expect(result.pinned).toEqual([]);
    expect(result.issues.invalidFields).toEqual(['order']);
  });

  it('坏 JSON 同样回退日期序，issues.invalidDocument 保留', () => {
    const doc = parseContentOrderDoc('{ broken json');

    const result = applyContentOrder(entries, doc, blogAccessor);

    expect(result.ordered.map((entry) => entry.id)).toEqual(
      dateDesc('2026-03-01-gamma', '2026-02-01-beta', '2026-01-01-alpha')
    );
    expect(result.issues.invalidDocument).toBe(true);
  });

  it('键级问题只自愈该键，不触发整体回退（与文档「非字符串键一律忽略」一致）', () => {
    const doc = docFrom({
      schema: 1,
      order: ['slug:2026-01-01-alpha', 42, 'slug:2026-02-01-beta']
    });

    const result = applyContentOrder(entries, doc, blogAccessor);

    expect(result.ordered.map((entry) => entry.id)).toEqual(
      dateDesc('2026-01-01-alpha', '2026-02-01-beta', '2026-03-01-gamma')
    );
    expect(result.issues.invalidKeys).toEqual(['42']);
  });

  it('版本组键在坏 schema 下也不会因为残留 pinned 被打散', () => {
    const v1 = makeEntry('2026-01-01-theme', '2026-01-01', { versionGroup: 'theme', slug: 'theme' });
    const v2 = makeEntry('2026-05-01-theme', '2026-05-01', { versionGroup: 'theme', slug: 'theme' });
    const doc = docFrom({ schema: 2, pinned: ['versionGroup:theme'] });

    const ordered = applyContentOrder([v2, gamma, v1], doc, blogAccessor).ordered;

    // 版本组共用一个键：坏 schema 下 pinned 不生效，但组内成员仍聚在一起（不被日期拆散）。
    expect(ordered.map((entry) => entry.id)).toEqual([
      '2026-05-01-theme',
      '2026-01-01-theme',
      '2026-03-01-gamma'
    ]);
  });
});

describe('CP-01 读取状态：整体回退 vs 键级自愈的警告口径', () => {
  const warn = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  it('schema 不匹配 → status=invalid，提示「已回退按日期排序」', async () => {
    const root = await createTempRoot('astro-whono-cp01-schema-');
    await writeOrderFile('blog', JSON.stringify({ schema: 2, order: ['slug:x'] }));
    const spy = warn();

    const read = await readContentOrderDocFile('blog');

    expect(root).toBe(tempRoot);
    expect(read.status).toBe('invalid');
    expect(read.problem).toContain('schema 2');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toContain('已回退按日期排序');
    spy.mockRestore();
  });

  it('字段类型错误 → status=invalid，提示「已回退按日期排序」', async () => {
    await createTempRoot('astro-whono-cp01-fields-');
    await writeOrderFile('blog', JSON.stringify({ schema: 1, order: 'not-an-array' }));
    const spy = warn();

    const read = await readContentOrderDocFile('blog');

    expect(read.status).toBe('invalid');
    expect(read.problem).toContain('order');
    expect(spy.mock.calls[0]?.[0]).toContain('已回退按日期排序');
    spy.mockRestore();
  });

  it('只有非字符串键 → status=ok（局部自愈），提示不再宣称整体回退', async () => {
    await createTempRoot('astro-whono-cp01-keys-');
    await writeOrderFile('blog', JSON.stringify({ schema: 1, order: ['slug:a', 7] }));
    const spy = warn();

    const read = await readContentOrderDocFile('blog');

    expect(read.status).toBe('ok');
    expect(read.doc.order).toEqual(['slug:a']);
    const message = String(spy.mock.calls[0]?.[0] ?? '');
    expect(message).toContain('可自愈');
    expect(message).not.toContain('已回退按日期排序');
    spy.mockRestore();
  });

  it('getContentOrderDoc 带出 status；坏 schema 时公开列表回退日期序', async () => {
    await createTempRoot('astro-whono-cp01-public-');
    const entries: TestBlogEntry[] = [];
    for (const [id, date] of [
      ['2026-01-01-alpha', '2026-01-01'],
      ['2026-02-01-beta', '2026-02-01'],
      ['2026-03-01-gamma', '2026-03-01']
    ] as const) {
      const filePath = await writeTextFile(`content/blog/${id}/index.md`, '---\ntitle: test\n---\n');
      entries.push({ ...makeEntry(id, date), filePath });
    }
    getCollectionMock.mockResolvedValue(entries as never);
    await writeOrderFile('blog', JSON.stringify({
      schema: 2,
      pinned: ['slug:2026-01-01-alpha'],
      order: ['slug:2026-02-01-beta']
    }));
    const spy = warn();

    const state = await getContentOrderDoc('blog');
    const items = await getVisibleBlogListItems();

    expect(state.status).toBe('invalid');
    expect(items.map((item) => item.entry.id)).toEqual(
      dateDesc('2026-03-01-gamma', '2026-02-01-beta', '2026-01-01-alpha')
    );
    spy.mockRestore();
  });
});

type ContentCollectionSchema = {
  safeParse: (value: unknown) => {
    success: boolean;
    data?: unknown;
    error?: { issues: Array<{ path: Array<string | number>; message: string }> };
  };
};

const loadBlogSchema = async (): Promise<ContentCollectionSchema> => {
  const { collections } = await import('../src/content.config');
  const z = (await import('astro/zod')).z;
  const imageStub = () => z.string();
  return (collections.blog as unknown as {
    schema: (context: { image: () => unknown }) => ContentCollectionSchema;
  }).schema({ image: imageStub });
};

const shapeIssue = (issue: { path: Array<string | number>; message: string }): string =>
  `${issue.path.join('.')}: ${issue.message}`;

describe('CP-02 updatedAt 与 max(date, publishedAt) 比较', () => {
  afterEach(() => {
    vi.resetModules();
  });

  it('updatedAt 早于 publishedAt（但晚于 date）被拒，文案指向 publishedAt', async () => {
    const schema = await loadBlogSchema();

    const parsed = schema.safeParse({
      title: '文章',
      date: '2026-11-01',
      publishedAt: '2026-11-20',
      updatedAt: '2026-11-10'
    });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map(shapeIssue)).toContain(
      'updatedAt: updatedAt must not be earlier than publishedAt'
    );
  });

  it('updatedAt 早于 date 时仍被拒（原有约束不放松）', async () => {
    const schema = await loadBlogSchema();

    const parsed = schema.safeParse({
      title: '文章',
      date: '2026-11-01',
      updatedAt: '2026-10-15'
    });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map(shapeIssue)).toContain(
      'updatedAt: updatedAt must not be earlier than date'
    );
  });

  it('updatedAt 与 publishedAt 同日（时间点相等）合法', async () => {
    const schema = await loadBlogSchema();

    const parsed = schema.safeParse({
      title: '文章',
      date: '2026-11-01',
      publishedAt: '2026-11-20',
      updatedAt: '2026-11-20'
    });

    expect(parsed.success).toBe(true);
  });

  it('updatedAt 晚于 date 与 publishedAt 时合法', async () => {
    const schema = await loadBlogSchema();

    const parsed = schema.safeParse({
      title: '文章',
      date: '2026-11-01',
      publishedAt: '2026-11-20',
      updatedAt: '2026-11-25'
    });

    expect(parsed.success).toBe(true);
  });
});

describe('CP-03 构建期附件复制跳过草稿条目', () => {
  const writeEntry = async (
    collection: 'blog' | 'projects',
    entryId: string,
    frontmatter: Record<string, string>,
    body: string
  ): Promise<void> => {
    const lines = Object.entries(frontmatter).map(([key, value]) => `${key}: ${value}`);
    await writeTextFile(
      `content/${collection}/${entryId}/index.md`,
      ['---', ...lines, '---', '', body, ''].join('\n')
    );
  };

  const writeAttachment = async (relativePath: string): Promise<void> => {
    await writeTextFile(relativePath, 'fake attachment');
  };

  beforeEach(async () => {
    await createTempRoot('astro-whono-cp03-');
    await writeEntry(
      'blog',
      '2026-01-01-published',
      { title: '已发布', date: '2026-01-01', draft: 'false' },
      '[清单](files/report.pdf)'
    );
    await writeAttachment('content/blog/2026-01-01-published/files/report.pdf');
    await writeEntry(
      'blog',
      '2026-02-01-draft',
      { title: '草稿', date: '2026-02-01', draft: 'true' },
      '[未发布清单](files/secret.pdf)'
    );
    await writeAttachment('content/blog/2026-02-01-draft/files/secret.pdf');
    await writeEntry(
      'projects',
      '2026-03-01-draft-project',
      { title: '草稿项目', date: '2026-03-01', draft: 'true' },
      '<a href="files/secret.zip">下载</a>'
    );
    await writeAttachment('content/projects/2026-03-01-draft-project/files/secret.zip');
  });

  it('收集器默认（构建期口径）只收已发布条目的附件', () => {
    const collected = Array.from(collectContentAttachmentPaths())
      .map((absolutePath) => path.relative(tempRoot, absolutePath).replace(/\\/g, '/'))
      .sort();

    expect(collected).toEqual(['content/blog/2026-01-01-published/files/report.pdf']);
  });

  it('includeDraft: true 保留开发期口径（草稿附件可收集）', () => {
    const collected = Array.from(collectContentAttachmentPaths({ includeDraft: true }))
      .map((absolutePath) => path.relative(tempRoot, absolutePath).replace(/\\/g, '/'))
      .sort();

    expect(collected).toEqual([
      'content/blog/2026-01-01-published/files/report.pdf',
      'content/blog/2026-02-01-draft/files/secret.pdf',
      'content/projects/2026-03-01-draft-project/files/secret.zip'
    ]);
  });

  it('astro:build:done 后草稿附件不在 dist/content-assets，已发布附件在', async () => {
    const distDirectory = path.join(tempRoot, 'dist');
    const logger = { info: vi.fn(), warn: vi.fn() };
    const integration = contentAssets();

    integration.hooks['astro:build:done']({
      dir: pathToFileURL(distDirectory),
      logger
    } as never);

    expect(existsSync(path.join(
      distDirectory,
      'content-assets',
      'blog',
      '2026-01-01-published',
      'files',
      'report.pdf'
    ))).toBe(true);
    expect(existsSync(path.join(
      distDirectory,
      'content-assets',
      'blog',
      '2026-02-01-draft',
      'files',
      'secret.pdf'
    ))).toBe(false);
    expect(existsSync(path.join(
      distDirectory,
      'content-assets',
      'projects',
      '2026-03-01-draft-project',
      'files',
      'secret.zip'
    ))).toBe(false);
  });
});
