import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createJsonRequest } from './admin-content-write-fixture';

/**
 * ac-14：`POST /api/admin/content/order/` 的 200 / 400 / 409 / 500、dryRun、reset 与并发自愈。
 * 写盘只允许动 `content/<collection>/_order.json`（其它内容文件逐字节不变）。
 */

const { persistMock, persistActual } = vi.hoisted(() => ({
  persistMock: vi.fn(),
  persistActual: { fn: null as null | typeof import('../src/lib/admin-console/admin-api')['persistAdminFileTransaction'] }
}));

vi.mock('../src/lib/admin-console/admin-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/admin-console/admin-api')>();
  persistActual.fn = actual.persistAdminFileTransaction;
  persistMock.mockImplementation(actual.persistAdminFileTransaction);
  return {
    ...actual,
    persistAdminFileTransaction: persistMock
  };
});

const ORDER_URL = 'http://127.0.0.1:4321/api/admin/content/order';

const orderUrl = (query = ''): string => `${ORDER_URL}${query}`;

const callOrderApi = async (
  payload: unknown,
  options: { query?: string; url?: string } = {}
): Promise<Response> => {
  const { POST } = await import('../src/pages/api/admin/content/order');
  const url = options.url ?? orderUrl(options.query ?? '');
  return POST({
    request: createJsonRequest(url, payload),
    url: new URL(url)
  } as never);
};

const readJson = async (response: Response): Promise<any> => JSON.parse(await response.text());

describe('admin content order API', () => {
  let tempRoot = '';

  const writeEntry = async (
    collection: 'blog' | 'projects',
    entryId: string,
    frontmatter: Record<string, string>
  ): Promise<string> => {
    const directory = path.join(tempRoot, 'content', collection, ...entryId.split('/'));
    await mkdir(directory, { recursive: true });
    const filePath = path.join(directory, 'index.md');
    const lines = Object.entries(frontmatter).map(([key, value]) => `${key}: ${value}`);
    await writeFile(filePath, ['---', ...lines, '---', '', '正文保持不变。', ''].join('\n'), 'utf8');
    return filePath;
  };

  const readOrderFile = async (collection: 'blog' | 'projects'): Promise<any | null> => {
    try {
      return JSON.parse(
        await readFile(path.join(tempRoot, 'content', collection, '_order.json'), 'utf8')
      );
    } catch {
      return null;
    }
  };

  const readAllEntryFiles = async (): Promise<Record<string, string>> => {
    const result: Record<string, string> = {};
    for (const collection of ['blog', 'projects'] as const) {
      const root = path.join(tempRoot, 'content', collection);
      const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const filePath = path.join(root, entry.name, 'index.md');
        result[`${collection}/${entry.name}`] = await readFile(filePath, 'utf8');
      }
    }
    return result;
  };

  const getState = async (collection: 'blog' | 'projects' = 'blog') => {
    const { readAdminContentOrderState } = await import(
      '../src/lib/admin-console/content-order-api'
    );
    return readAdminContentOrderState(collection);
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-order-api-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    persistMock.mockReset();
    if (persistActual.fn) persistMock.mockImplementation(persistActual.fn);

    // 日期序：gamma(03-01) → beta(02-01) → alpha(01-01)
    await Promise.all([
      writeEntry('blog', 'alpha', { title: 'Alpha', date: '2026-01-01' }),
      writeEntry('blog', 'beta', { title: 'Beta', date: '2026-02-01' }),
      writeEntry('blog', 'gamma', { title: 'Gamma', date: '2026-03-01' })
    ]);
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    tempRoot = '';
  });

  it('200：写 `_order.json`，只动这一个文件，返回新 revision 与权威顺序', async () => {
    const state = await getState('blog');
    expect(state.order).toEqual([
      'slug:gamma',
      'slug:beta',
      'slug:alpha'
    ]);
    expect(await readOrderFile('blog')).toBeNull();

    const entriesBefore = await readAllEntryFiles();
    const response = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: ['slug:alpha'],
      order: ['slug:gamma', 'slug:beta']
    });

    expect(response.status).toBe(200);
    const payload = await readJson(response);
    expect(payload.ok).toBe(true);
    expect(payload.result).toMatchObject({
      collection: 'blog',
      operation: 'apply',
      pinned: ['slug:alpha'],
      order: ['slug:gamma', 'slug:beta'],
      changed: true,
      written: ['content/blog/_order.json']
    });
    // 之前没有顺序表：所有键都是「新增」，没有被移动或删除的键。
    expect(payload.result.diff.added).toEqual(['slug:alpha', 'slug:gamma', 'slug:beta']);
    expect(payload.result.diff.removed).toEqual([]);
    expect(payload.result.diff.moved).toEqual([]);
    expect(payload.result.revision).not.toBe(state.revision);

    const file = await readOrderFile('blog');
    expect(file).toMatchObject({
      schema: 1,
      pinned: ['slug:alpha'],
      order: ['slug:gamma', 'slug:beta']
    });
    expect(file.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);

    // 其它内容文件逐字节不变
    expect(await readAllEntryFiles()).toEqual(entriesBefore);

    // 再读一次：新 revision 与权威顺序（pinned 最前）
    const latest = await getState('blog');
    expect(latest.revision).toBe(payload.result.revision);
    expect(latest.pinned).toEqual(['slug:alpha']);
    expect(latest.order).toEqual(['slug:gamma', 'slug:beta']);
  });

  it('409：revision 不匹配时返回最新权威顺序且不写盘', async () => {
    const state = await getState('blog');

    const response = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: 'stale-revision',
      pinned: [],
      order: ['slug:alpha', 'slug:beta', 'slug:gamma']
    });

    expect(response.status).toBe(409);
    const payload = await readJson(response);
    expect(payload.ok).toBe(false);
    expect(payload.errors[0]).toContain('顺序已在其他窗口或文件中改动');
    expect(payload.conflict).toEqual({
      collection: 'blog',
      revision: state.revision,
      pinned: [],
      order: ['slug:gamma', 'slug:beta', 'slug:alpha']
    });
    expect(await readOrderFile('blog')).toBeNull();
  });

  it('409：外部编辑改变了条目日期（组指纹变化）也拒绝覆盖', async () => {
    const state = await getState('blog');

    // 另一处改了 gamma 的日期：顺序表没变，但读者顺序的输入变了。
    await writeEntry('blog', 'gamma', { title: 'Gamma', date: '2026-01-15' });

    const response = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: [],
      order: ['slug:alpha', 'slug:beta', 'slug:gamma']
    });

    expect(response.status).toBe(409);
    const payload = await readJson(response);
    expect(payload.conflict.revision).not.toBe(state.revision);
    expect(await readOrderFile('blog')).toBeNull();
  });

  it('dryRun：只算不写，返回将要写的文件与 diff', async () => {
    const state = await getState('blog');

    const response = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: [],
      order: ['slug:alpha', 'slug:beta', 'slug:gamma']
    }, { query: '?dryRun=1' });

    expect(response.status).toBe(200);
    const payload = await readJson(response);
    expect(payload).toMatchObject({ ok: true, dryRun: true });
    expect(payload.result.changed).toBe(true);
    expect(payload.result.written).toEqual(['content/blog/_order.json']);
    expect(await readOrderFile('blog')).toBeNull();
  });

  it('reset：清空为日期序，公开端回到日期倒序', async () => {
    const state = await getState('blog');
    const applied = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: ['slug:alpha'],
      order: ['slug:gamma', 'slug:beta']
    });
    expect(applied.status).toBe(200);
    const appliedPayload = await readJson(applied);

    const reset = await callOrderApi({
      collection: 'blog',
      operation: 'reset',
      revision: appliedPayload.result.revision
    });

    expect(reset.status).toBe(200);
    const resetPayload = await readJson(reset);
    expect(resetPayload.result).toMatchObject({
      operation: 'reset',
      pinned: [],
      order: [
        'slug:gamma',
        'slug:beta',
        'slug:alpha'
      ],
      changed: true
    });
    expect(await readOrderFile('blog')).toMatchObject({ schema: 1, order: [] });
    expect((await readOrderFile('blog')).pinned).toBeUndefined();
  });

  it('projects：写 `content/projects/_order.json`，组键与公开端一致', async () => {
    await Promise.all([
      writeEntry('projects', 'theme', { title: '主题站', date: '2026-03-01', slug: 'theme' }),
      writeEntry('projects', 'font-tool', { title: '字体工具', date: '2026-02-01', slug: 'font-tool' })
    ]);
    const state = await getState('projects');
    expect(state.order).toEqual(['slug:theme', 'slug:font-tool']);

    const response = await callOrderApi({
      collection: 'projects',
      operation: 'apply',
      revision: state.revision,
      order: ['slug:font-tool', 'slug:theme']
    });

    expect(response.status).toBe(200);
    const payload = await readJson(response);
    expect(payload.result).toMatchObject({
      collection: 'projects',
      order: ['slug:font-tool', 'slug:theme'],
      written: ['content/projects/_order.json']
    });
    expect(await readOrderFile('projects')).toMatchObject({
      schema: 1,
      order: ['slug:font-tool', 'slug:theme']
    });
    expect((await readOrderFile('projects')).pinned).toBeUndefined();
  });

  it('400：collection / operation / revision / order 结构校验', async () => {
    const state = await getState('blog');

    const cases: Array<[unknown, string]> = [
      [{ operation: 'apply', revision: state.revision, order: [] }, '请求体缺少 collection'],
      [{ collection: 'bits', operation: 'apply', revision: state.revision, order: [] }, '不支持的 content collection：bits'],
      [{ collection: 'blog', revision: state.revision, order: [] }, '请求体缺少 operation'],
      [{ collection: 'blog', operation: 'shuffle', revision: state.revision }, 'operation 仅支持 apply / reset'],
      [{ collection: 'blog', operation: 'apply', order: [] }, '请求体缺少 revision'],
      [{ collection: 'blog', operation: 'apply', revision: state.revision }, 'operation=apply 时请求体缺少 order'],
      [{ collection: 'blog', operation: 'apply', revision: state.revision, order: 'slug:a' }, '请求体 order 必须是字符串数组']
    ];

    for (const [payload, expected] of cases) {
      const response = await callOrderApi(payload);
      expect(response.status).toBe(400);
      const body = await readJson(response);
      expect(body.errors.join('\n')).toContain(expected);
    }
  });

  it('400：提交的顺序不是当前成员的全排列时给出缺少/多出，不写盘', async () => {
    const state = await getState('blog');

    const missing = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      order: ['slug:gamma', 'slug:beta']
    });
    expect(missing.status).toBe(400);
    expect((await readJson(missing)).errors[0]).toContain('缺少 slug:alpha');

    const extra = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      order: [
        'slug:gamma',
        'slug:beta',
        'slug:alpha',
        'slug:deleted'
      ]
    });
    expect(extra.status).toBe(400);
    expect((await readJson(extra)).errors[0]).toContain('多出 slug:deleted');

    const overlap = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: ['slug:alpha'],
      order: ['slug:alpha', 'slug:beta']
    });
    expect(overlap.status).toBe(400);
    expect((await readJson(overlap)).errors[0]).toContain('同一个键不能同时出现在 pinned 与 order');

    const projectsPinned = await callOrderApi({
      collection: 'projects',
      operation: 'apply',
      revision: state.revision,
      pinned: ['slug:theme'],
      order: []
    });
    expect(projectsPinned.status).toBe(400);
    expect(await readOrderFile('blog')).toBeNull();
  });

  it('500：事务失败返回可重试错误，磁盘顺序不变', async () => {
    const state = await getState('blog');
    persistMock.mockRejectedValueOnce(new Error('disk full'));

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: [],
      order: ['slug:alpha', 'slug:beta', 'slug:gamma']
    });
    errorSpy.mockRestore();

    expect(response.status).toBe(500);
    const payload = await readJson(response);
    expect(payload.ok).toBe(false);
    expect(payload.errors[0]).toContain('写入顺序文件失败');
    expect(await readOrderFile('blog')).toBeNull();

    // 可重试：同 revision 再发一次成功
    const retry = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: [],
      order: ['slug:alpha', 'slug:beta', 'slug:gamma']
    });
    expect(retry.status).toBe(200);
  });

  it('apply 不带 pinned 时沿用磁盘置顶段（只调顺序不会静默取消置顶）', async () => {
    const state = await getState('blog');
    const pinnedResult = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: ['slug:alpha'],
      order: ['slug:gamma', 'slug:beta']
    });
    expect(pinnedResult.status).toBe(200);
    const pinnedPayload = await readJson(pinnedResult);

    // U2 的重排请求只带 order：pinned 必须保持磁盘上的值。
    const reorder = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: pinnedPayload.result.revision,
      order: ['slug:beta', 'slug:gamma']
    });

    expect(reorder.status).toBe(200);
    const reorderPayload = await readJson(reorder);
    expect(reorderPayload.result).toMatchObject({
      pinned: ['slug:alpha'],
      order: ['slug:beta', 'slug:gamma']
    });
    expect(await readOrderFile('blog')).toMatchObject({
      pinned: ['slug:alpha'],
      order: ['slug:beta', 'slug:gamma']
    });
  });

  it('400：pinned 里出现不存在的键时拒绝写入', async () => {
    const state = await getState('blog');
    const response = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: ['slug:deleted-entry'],
      order: ['slug:gamma', 'slug:beta', 'slug:alpha']
    });

    expect(response.status).toBe(400);
    expect((await readJson(response)).errors[0]).toContain('pinned 里有不存在的键：slug:deleted-entry');
    expect(await readOrderFile('blog')).toBeNull();
  });

  it('自愈：文件里的未知键被忽略并进 issues，下一次保存把它清掉', async () => {
    await mkdir(path.join(tempRoot, 'content', 'blog'), { recursive: true });
    await writeFile(
      path.join(tempRoot, 'content', 'blog', '_order.json'),
      JSON.stringify({
        schema: 1,
        pinned: ['slug:deleted-entry'],
        order: ['slug:alpha']
      }),
      'utf8'
    );

    const state = await getState('blog');
    expect(state.issues.unknownKeys).toEqual(['slug:deleted-entry']);
    expect(state.order).toEqual([
      'slug:alpha',
      'slug:gamma',
      'slug:beta'
    ]);

    const response = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: state.revision,
      pinned: [],
      order: ['slug:alpha', 'slug:gamma', 'slug:beta']
    });
    expect(response.status).toBe(200);
    expect(await readOrderFile('blog')).toEqual({
      schema: 1,
      updatedAt: expect.any(String),
      order: ['slug:alpha', 'slug:gamma', 'slug:beta']
    });
  });
});
