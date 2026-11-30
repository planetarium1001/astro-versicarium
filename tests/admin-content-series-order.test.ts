// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ADMIN_CONTENT_SERIES_ORDER_COLLECTION,
  AdminContentSeriesOrderConflictError,
  AdminContentSeriesOrderValidationError,
  applyAdminContentSeriesOrderChange,
  buildAdminContentSeriesOrderRevision,
  collectAdminContentSeriesSlugs,
  createEmptyAdminContentSeriesOrderDoc,
  describeAdminContentSeriesOrderIssues,
  normalizeSeriesOrderDoc,
  parseAdminContentSeriesOrderRequest,
  readAdminContentSeriesOrderDocFile,
  readAdminContentSeriesOrderState,
  resolveAdminContentSeriesOrder,
  serializeSeriesOrderDoc,
  type AdminContentSeriesOrderDoc
} from '../src/lib/admin-console/content-series-order';
import {
  ADMIN_CONTENT_SERIES_ORDER_API_PATH,
  ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY,
  buildAdminContentSeriesOrderSaveRequest as buildClientSaveRequest,
  computeAdminContentSeriesOrderDirty,
  getAdminContentSeriesOrderGripLabel,
  initAdminContentSeriesOrder,
  moveAdminContentSeriesOrderItem,
  resolveAdminContentSeriesOrderKeyAction
} from '../src/scripts/admin-content/series-order';

/**
 * 单元 03（ac-15 / ac-16 / ac-17 / ac-18）：
 *
 * 1. 数据层：`content/blog/_series-order.json` 的解析 / 自愈 / revision / 单文件事务写入；
 * 2. HTTP：`POST /api/admin/content/series-order/` 的 200 / 400 / 409 / 500 / dryRun；
 * 3. 页面数据：`getAdminContentConsolePageData` 把 order 挂到 seriesGroups、把 issues / revision 放进 pageData；
 * 4. 控件脚本：开关 / 把手注入 / 键盘重排 / 指针拖拽 / 脏态 / 保存 / 撤销 / 409 / 失败重试；
 * 5. 组件源码契约：SSR 钩子齐全、中文只来自 `.ts` 文案（`.astro` 会被字体子集门禁扫描）。
 *
 * jsdom 环境同时允许 node:fs（临时工程根）与 DOM（控件夹具）：API 用例走真实路由模块与真实文件。
 */

const { persistMock, persistActual } = vi.hoisted(() => ({
  persistMock: vi.fn(),
  persistActual: {
    fn: null as null | typeof import('../src/lib/admin-console/admin-api')['persistAdminFileTransaction']
  }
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

vi.mock('../src/lib/admin-console/content-source-index', () => ({
  getAdminContentSourceCounts: vi.fn(),
  loadAdminContentSourceIndex: vi.fn(),
  loadAdminContentSourceIndexWithBody: vi.fn(),
  loadAdminContentSourceManifest: vi.fn()
}));

const SERIES_ORDER_API_URL = 'http://127.0.0.1:4321/api/admin/content/series-order';
const SERIES_ORDER_API_ROUTE_PATH = path.resolve('src/pages/api/admin/content/series-order.ts');
const CONTROLS_COMPONENT_PATH = path.resolve(
  'src/components/admin/content/AdminSeriesOrderControls.astro'
);
const SERIES_ORDER_SCRIPT_PATH = path.resolve('src/scripts/admin-content/series-order.ts');

const CONTROLS_COPY = ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY;

const createJsonRequest = (url: string, payload: unknown): Request => ({
  headers: new Headers({
    origin: new URL(url).origin,
    'content-type': 'application/json; charset=utf-8'
  }),
  text: async () => JSON.stringify(payload)
}) as unknown as Request;

const callSeriesOrderApi = async (
  payload: unknown,
  options: { query?: string } = {}
): Promise<Response> => {
  const { POST } = await import('../src/pages/api/admin/content/series-order');
  const url = `${SERIES_ORDER_API_URL}${options.query ?? ''}`;
  return POST({
    request: createJsonRequest(url, payload),
    url: new URL(url)
  } as never);
};

const readJson = async (response: Response): Promise<any> => JSON.parse(await response.text());

/* ------------------------------------------------------------------ *
 * 数据层：文档模型（纯函数）
 * ------------------------------------------------------------------ */

describe('admin content series order doc：normalizeSeriesOrderDoc / serializeSeriesOrderDoc', () => {
  it('缺失 / 空串 = 空文档（现状 = 成员首次出现序），不算坏文件', () => {
    for (const text of [null, undefined, '', '   \n']) {
      const doc = normalizeSeriesOrderDoc(text);
      expect(doc).toEqual(createEmptyAdminContentSeriesOrderDoc());
      expect(doc.issues.invalidDocument).toBe(false);
    }
  });

  it('合法文档：schema / updatedAt / series 原样解析，issues 全空', () => {
    const doc = normalizeSeriesOrderDoc(JSON.stringify({
      schema: 1,
      updatedAt: '2026-11-29T20:00:00+08:00',
      series: [' admin-ux-demo ', 'theme-build-notes']
    }, null, 2));

    expect(doc.schema).toBe(1);
    expect(doc.updatedAt).toBe('2026-11-29T20:00:00+08:00');
    expect(doc.series).toEqual(['admin-ux-demo', 'theme-build-notes']);
    expect(doc.issues).toEqual({
      invalidDocument: false,
      invalidFields: [],
      invalidSlugs: [],
      duplicateSlugs: [],
      unknownFields: [],
      unsupportedSchema: null,
      unknownSlugs: [],
      appendedSlugs: []
    });
  });

  it('坏 JSON / 非对象：invalidDocument，series 视为空（读取侧回退现状，不抛错）', () => {
    expect(normalizeSeriesOrderDoc('{oops').issues.invalidDocument).toBe(true);
    expect(normalizeSeriesOrderDoc('"a string"').issues.invalidDocument).toBe(true);
    expect(normalizeSeriesOrderDoc('[1,2]').issues.invalidDocument).toBe(true);
    expect(normalizeSeriesOrderDoc('{oops').series).toEqual([]);
  });

  it('自愈明细：series 非数组 / 非字符串项 / 空项 / 重复 / 未知字段 / 版本不符', () => {
    const doc = normalizeSeriesOrderDoc(JSON.stringify({
      schema: 2,
      updatedAt: 42,
      series: ['alpha', 'alpha', '  ', 7, 'beta', null],
      note: 'ignored'
    }));

    expect(doc.schema).toBe(2);
    expect(doc.issues.unsupportedSchema).toBe(2);
    expect(doc.issues.invalidFields).toEqual(['updatedAt']);
    // 数字项按仓库既有口径转成字符串（与 `_order.json` 的 invalidKeys 一致）。
    expect(doc.issues.invalidSlugs).toEqual(['', '7', 'object']);
    expect(doc.issues.duplicateSlugs).toEqual(['alpha']);
    expect(doc.issues.unknownFields).toEqual(['note']);
    expect(doc.series).toEqual(['alpha', 'beta']);
  });

  it('series 不是数组：invalidFields=["series"]，不当作坏文件', () => {
    const doc = normalizeSeriesOrderDoc(JSON.stringify({ schema: 1, series: 'alpha' }));

    expect(doc.series).toEqual([]);
    expect(doc.issues.invalidFields).toEqual(['series']);
    expect(doc.issues.invalidDocument).toBe(false);
  });

  it('序列化：固定字段次序 / 2 空格缩进 / 末尾换行，可往返解析', () => {
    const text = serializeSeriesOrderDoc({
      schema: 1,
      updatedAt: '2026-11-29T20:00:00+08:00',
      series: ['theme-build-notes', 'admin-ux-demo']
    });

    expect(text).toBe(
      '{\n'
      + '  "schema": 1,\n'
      + '  "updatedAt": "2026-11-29T20:00:00+08:00",\n'
      + '  "series": [\n'
      + '    "theme-build-notes",\n'
      + '    "admin-ux-demo"\n'
      + '  ]\n'
      + '}\n'
    );
    expect(normalizeSeriesOrderDoc(text).series).toEqual(['theme-build-notes', 'admin-ux-demo']);
    // 空表也写 `series: []`，不写 `updatedAt`（避免无意义字段）。
    expect(serializeSeriesOrderDoc({ series: [] })).toBe('{\n  "schema": 1,\n  "series": []\n}\n');
  });
});

/* ------------------------------------------------------------------ *
 * 数据层：接现存系列（自愈）+ revision
 * ------------------------------------------------------------------ */

describe('admin content series order：resolveAdminContentSeriesOrder 自愈与 revision', () => {
  const docOf = (series: readonly string[]): AdminContentSeriesOrderDoc => ({
    ...createEmptyAdminContentSeriesOrderDoc(),
    series: [...series]
  });

  it('文件次序过滤失效 slug；现存但未列出的系列按入参次序稳定追加末尾（ac-16）', () => {
    const resolved = resolveAdminContentSeriesOrder(
      docOf(['theme-build-notes', 'deleted-series', 'admin-ux-demo']),
      ['admin-ux-demo', 'theme-build-notes', 'new-series']
    );

    expect(resolved.series).toEqual(['theme-build-notes', 'admin-ux-demo', 'new-series']);
    expect(resolved.issues.unknownSlugs).toEqual(['deleted-series']);
    expect(resolved.issues.appendedSlugs).toEqual(['new-series']);
  });

  it('文件缺失（空文档）+ 现存系列 = 成员首次出现序，不产出任何提示', () => {
    const resolved = resolveAdminContentSeriesOrder(
      createEmptyAdminContentSeriesOrderDoc(),
      ['admin-ux-demo', 'theme-build-notes']
    );

    expect(resolved.series).toEqual(['admin-ux-demo', 'theme-build-notes']);
    expect(describeAdminContentSeriesOrderIssues(resolved.issues)).toEqual([]);
  });

  it('revision：同一份磁盘状态稳定；文件次序 / 现存集合变化即变化；现存集合的扫描次序无关', () => {
    const base = {
      existingSlugs: ['beta', 'alpha'],
      fileSeries: ['beta', 'alpha']
    };
    const revision = buildAdminContentSeriesOrderRevision(base);

    expect(buildAdminContentSeriesOrderRevision({ ...base, existingSlugs: ['alpha', 'beta'] }))
      .toBe(revision);
    expect(buildAdminContentSeriesOrderRevision({ ...base, fileSeries: ['alpha', 'beta'] }))
      .not.toBe(revision);
    expect(buildAdminContentSeriesOrderRevision({ ...base, existingSlugs: ['beta', 'alpha', 'gamma'] }))
      .not.toBe(revision);
  });

  it('issues 格式化：失效系列 / 坏文件 / 版本不符都能翻译成可行动的中文提示', () => {
    const invalid = normalizeSeriesOrderDoc('{oops');
    const messages = describeAdminContentSeriesOrderIssues(
      resolveAdminContentSeriesOrder(invalid, ['alpha']).issues
    );
    expect(messages.join('\n')).toContain('不是合法 JSON');

    const withUnknown = resolveAdminContentSeriesOrder(docOf(['alpha', 'gone']), ['alpha']);
    expect(describeAdminContentSeriesOrderIssues(withUnknown.issues).join('\n'))
      .toContain('引用了不存在的系列：gone');

    const problemMessages = describeAdminContentSeriesOrderIssues(
      { ...createEmptyAdminContentSeriesOrderDoc().issues, unsupportedSchema: 2 },
      'schema 2 不是当前版本 1'
    );
    expect(problemMessages.join('\n')).toContain('无法解析（schema 2 不是当前版本 1）');
  });
});

/* ------------------------------------------------------------------ *
 * 数据层：文件读取 + 现存系列扫描（临时工程根）
 * ------------------------------------------------------------------ */

describe('admin content series order：文件层与现存系列扫描', () => {
  let tempRoot = '';
  let warnSpy: ReturnType<typeof vi.spyOn>;

  const writeEntry = async (
    entryId: string,
    frontmatter: Record<string, string>
  ): Promise<string> => {
    const directory = path.join(tempRoot, 'content', 'blog', entryId);
    await mkdir(directory, { recursive: true });
    const filePath = path.join(directory, 'index.md');
    const lines = Object.entries(frontmatter).map(([key, value]) => `${key}: ${value}`);
    await writeFile(filePath, ['---', ...lines, '---', '', '正文保持不变。', ''].join('\n'), 'utf8');
    return filePath;
  };

  const writeSeriesOrderFile = async (payload: unknown): Promise<string> => {
    const directory = path.join(tempRoot, 'content', 'blog');
    await mkdir(directory, { recursive: true });
    const filePath = path.join(directory, '_series-order.json');
    await writeFile(
      filePath,
      typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
      'utf8'
    );
    return filePath;
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-series-order-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    warnSpy.mockRestore();
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    tempRoot = '';
  });

  it('文件缺失：status=missing、series=现存系列、无提示（ac-16 / ac-17 的现状分支）', async () => {
    await writeEntry('b1', { title: 'Beta 1', date: '2026-01-01', series: 'beta' });
    await writeEntry('a1', { title: 'Alpha 1', date: '2026-01-02', series: 'alpha' });

    const read = await readAdminContentSeriesOrderDocFile();
    expect(read.status).toBe('missing');
    expect(read.relativePath).toBe('content/blog/_series-order.json');
    expect(read.problem).toBeNull();

    const state = await readAdminContentSeriesOrderState();
    expect(state.series.slice().sort()).toEqual(['alpha', 'beta']);
    expect(state.issues.unknownSlugs).toEqual([]);
    expect(state.issues.appendedSlugs).toEqual(state.series);
    expect(describeAdminContentSeriesOrderIssues(state.issues, state.problem)).toEqual([]);
  });

  it('现存系列扫描：trim / 去重 / 空值忽略；版本组多版本只算一个系列', async () => {
    await writeEntry('b1', { title: 'Beta 1', date: '2026-01-01', series: 'beta' });
    await writeEntry('b2', { title: 'Beta 2', date: '2026-01-02', series: 'beta' });
    await writeEntry('a1', { title: 'Alpha 1', date: '2026-01-03', series: '  alpha  ' });
    await writeEntry('plain', { title: 'Plain', date: '2026-01-04' });

    expect((await readAdminContentSeriesOrderState()).existingSlugs.slice().sort())
      .toEqual(['alpha', 'beta']);
  });

  it('坏文件：status=invalid + problem，读取回退现存系列（不抛错、不写盘）', async () => {
    await writeEntry('a1', { title: 'Alpha 1', date: '2026-01-01', series: 'alpha' });
    const filePath = await writeSeriesOrderFile('{oops');

    const read = await readAdminContentSeriesOrderDocFile();
    expect(read.status).toBe('invalid');
    expect(read.problem).toBe('内容不是合法 JSON 对象');

    const state = await readAdminContentSeriesOrderState();
    expect(state.series).toEqual(['alpha']);
    expect(describeAdminContentSeriesOrderIssues(state.issues, state.problem).join('\n'))
      .toContain('无法解析（内容不是合法 JSON 对象）');
    // 读取永不写盘：坏文件原样保留。
    expect(await readFile(filePath, 'utf8')).toBe('{oops');
  });

  it('失效 slug：过滤并进 issues，权威次序只含现存系列', async () => {
    await writeEntry('a1', { title: 'Alpha 1', date: '2026-01-01', series: 'alpha' });
    await writeEntry('b1', { title: 'Beta 1', date: '2026-01-02', series: 'beta' });
    await writeSeriesOrderFile({
      schema: 1,
      updatedAt: '2026-11-29T20:00:00+08:00',
      series: ['beta', 'deleted-series']
    });

    const state = await readAdminContentSeriesOrderState();
    expect(state.series).toEqual(['beta', 'alpha']);
    expect(state.issues.unknownSlugs).toEqual(['deleted-series']);
    expect(describeAdminContentSeriesOrderIssues(state.issues).join('\n'))
      .toContain('引用了不存在的系列：deleted-series');
  });
});

/* ------------------------------------------------------------------ *
 * 写入侧：applyAdminContentSeriesOrderChange（校验 / 409 / 事务）
 * ------------------------------------------------------------------ */

describe('admin content series order：applyAdminContentSeriesOrderChange', () => {
  let tempRoot = '';

  const writeEntry = async (entryId: string, series: string | null): Promise<string> => {
    const directory = path.join(tempRoot, 'content', 'blog', entryId);
    await mkdir(directory, { recursive: true });
    const lines = ['---', `title: ${entryId}`, 'date: 2026-01-01'];
    if (series) lines.push(`series: ${series}`);
    lines.push('---', '', '正文。', '');
    const filePath = path.join(directory, 'index.md');
    await writeFile(filePath, lines.join('\n'), 'utf8');
    return filePath;
  };

  const readSeriesOrderFile = async (): Promise<any | null> => {
    try {
      return JSON.parse(
        await readFile(path.join(tempRoot, 'content', 'blog', '_series-order.json'), 'utf8')
      );
    } catch {
      return null;
    }
  };

  const readAllEntryFiles = async (): Promise<Record<string, string>> => {
    const result: Record<string, string> = {};
    const root = path.join(tempRoot, 'content', 'blog');
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      result[entry.name] = await readFile(path.join(root, entry.name, 'index.md'), 'utf8');
    }
    return result;
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-series-order-apply-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    persistMock.mockReset();
    if (persistActual.fn) persistMock.mockImplementation(persistActual.fn);
    await Promise.all([
      writeEntry('a1', 'alpha'),
      writeEntry('b1', 'beta'),
      writeEntry('c1', 'gamma')
    ]);
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    tempRoot = '';
  });

  it('200：写单个 `_series-order.json`，其它内容文件逐字节不变，返回新 revision（ac-15）', async () => {
    const state = await readAdminContentSeriesOrderState();
    expect(state.series.slice().sort()).toEqual(['alpha', 'beta', 'gamma']);
    expect(await readSeriesOrderFile()).toBeNull();

    const entriesBefore = await readAllEntryFiles();
    const result = await applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: state.revision,
      series: ['gamma', 'alpha', 'beta']
    });

    expect(result).toMatchObject({
      collection: 'blog',
      series: ['gamma', 'alpha', 'beta'],
      changed: true,
      written: ['content/blog/_series-order.json']
    });
    expect(result.revision).not.toBe(state.revision);

    const file = await readSeriesOrderFile();
    expect(file).toMatchObject({ schema: 1, series: ['gamma', 'alpha', 'beta'] });
    expect(file.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);

    // 只动系列次序文件：所有条目的 frontmatter / 正文逐字节不变（公开端阅读次序不受影响）。
    expect(await readAllEntryFiles()).toEqual(entriesBefore);

    const latest = await readAdminContentSeriesOrderState();
    expect(latest.revision).toBe(result.revision);
    expect(latest.series).toEqual(['gamma', 'alpha', 'beta']);
  });

  it('只写系列次序文件、不写 `_order.json`（ac-15 / ac-18 的隔离契约）', async () => {
    const orderPath = path.join(tempRoot, 'content', 'blog', '_order.json');
    await writeFile(
      orderPath,
      JSON.stringify({ schema: 1, updatedAt: '2026-01-01T00:00:00+08:00', pinned: [], order: [] }, null, 2),
      'utf8'
    );
    const orderBefore = await readFile(orderPath, 'utf8');
    const state = await readAdminContentSeriesOrderState();

    await applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: state.revision,
      series: ['alpha', 'gamma', 'beta']
    });

    expect(await readFile(orderPath, 'utf8')).toBe(orderBefore);
    expect(persistMock).toHaveBeenCalledTimes(1);
    const entries = persistMock.mock.calls[0]?.[0] as Array<{ filePath: string; content: string }>;
    expect(entries).toHaveLength(1);
    expect(path.basename(entries[0]!.filePath)).toBe('_series-order.json');
  });

  it('重复保存同一份次序：changed=false、零写盘（不留无意义 diff）', async () => {
    const state = await readAdminContentSeriesOrderState();
    const first = await applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: state.revision,
      series: ['alpha', 'beta', 'gamma']
    });
    expect(first.changed).toBe(true);
    const fileBefore = await readFile(path.join(tempRoot, 'content', 'blog', '_series-order.json'), 'utf8');

    persistMock.mockClear();
    const second = await applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: first.revision,
      series: ['alpha', 'beta', 'gamma']
    });

    expect(second.changed).toBe(false);
    expect(second.written).toEqual([]);
    expect(second.revision).toBe(first.revision);
    expect(persistMock).not.toHaveBeenCalled();
    expect(await readFile(path.join(tempRoot, 'content', 'blog', '_series-order.json'), 'utf8'))
      .toBe(fileBefore);
  });

  it('409：revision 不匹配时拒绝覆盖，磁盘文件不变', async () => {
    const state = await readAdminContentSeriesOrderState();

    await expect(applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: 'stale-revision',
      series: ['alpha', 'beta', 'gamma']
    })).rejects.toBeInstanceOf(AdminContentSeriesOrderConflictError);

    expect(await readSeriesOrderFile()).toBeNull();
    expect(persistMock).not.toHaveBeenCalled();
    // 冲突对象带最新权威次序，客户端不需要额外 GET。
    const error = await applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: 'stale-revision',
      series: ['alpha', 'beta', 'gamma']
    }).catch((caught: unknown) => caught) as AdminContentSeriesOrderConflictError;
    expect(error.state.revision).toBe(state.revision);
    expect(error.state.series.slice().sort()).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('409：文件被外部编辑（次序变化）后，旧 revision 的保存被拒绝', async () => {
    const state = await readAdminContentSeriesOrderState();
    await mkdir(path.join(tempRoot, 'content', 'blog'), { recursive: true });
    await writeFile(
      path.join(tempRoot, 'content', 'blog', '_series-order.json'),
      serializeSeriesOrderDoc({ series: ['gamma', 'beta', 'alpha'] }),
      'utf8'
    );

    await expect(applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: state.revision,
      series: ['alpha', 'beta', 'gamma']
    })).rejects.toBeInstanceOf(AdminContentSeriesOrderConflictError);
  });

  it('400 语义：缺 / 多 / 重复的系列一律 ValidationError，不写盘（不写坏文件）', async () => {
    const state = await readAdminContentSeriesOrderState();

    const cases: Array<{ series: string[]; message: string }> = [
      { series: ['alpha', 'beta'], message: '缺少 gamma' },
      { series: ['alpha', 'beta', 'gamma', 'deleted'], message: '多出 deleted' },
      { series: ['alpha', 'alpha', 'beta', 'gamma'], message: '重复标识：alpha' }
    ];

    for (const testCase of cases) {
      const caught = await applyAdminContentSeriesOrderChange({
        collection: 'blog',
        revision: state.revision,
        series: testCase.series
      }).catch((error: unknown) => error);

      expect(caught).toBeInstanceOf(AdminContentSeriesOrderValidationError);
      expect((caught as Error).message).toContain(testCase.message);
    }
    expect(await readSeriesOrderFile()).toBeNull();
  });

  it('自愈：失效 slug + 新系列同时存在时，保存后文件被清洗成现存系列的全排列', async () => {
    await writeEntry('d1', 'delta');
    await mkdir(path.join(tempRoot, 'content', 'blog'), { recursive: true });
    await writeFile(
      path.join(tempRoot, 'content', 'blog', '_series-order.json'),
      JSON.stringify({ schema: 1, series: ['delta', 'deleted-series', 'alpha'] }, null, 2),
      'utf8'
    );

    const state = await readAdminContentSeriesOrderState();
    expect(state.series).toEqual(['delta', 'alpha', 'beta', 'gamma']);
    expect(state.issues.unknownSlugs).toEqual(['deleted-series']);

    const result = await applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: state.revision,
      series: state.series
    });

    expect(result.issues).toEqual([]);
    expect(await readSeriesOrderFile()).toMatchObject({
      schema: 1,
      series: ['delta', 'alpha', 'beta', 'gamma']
    });
  });

  it('dryRun：只算不写，返回将要写的相对路径', async () => {
    const state = await readAdminContentSeriesOrderState();
    const result = await applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: state.revision,
      series: ['gamma', 'beta', 'alpha']
    }, { dryRun: true, now: new Date('2026-11-29T20:00:00+08:00') });

    expect(result.changed).toBe(true);
    expect(result.written).toEqual(['content/blog/_series-order.json']);
    expect(await readSeriesOrderFile()).toBeNull();
    expect(persistMock).not.toHaveBeenCalled();
  });

  it('事务失败（500 语义）：抛错且磁盘次序不变，同 revision 可重试', async () => {
    const state = await readAdminContentSeriesOrderState();
    persistMock.mockRejectedValueOnce(new Error('disk full'));

    await expect(applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: state.revision,
      series: ['gamma', 'beta', 'alpha']
    })).rejects.toThrow('disk full');

    expect(await readSeriesOrderFile()).toBeNull();

    const retry = await applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: state.revision,
      series: ['gamma', 'beta', 'alpha']
    });
    expect(retry.changed).toBe(true);
    expect(await readSeriesOrderFile()).toMatchObject({ series: ['gamma', 'beta', 'alpha'] });
  });

  it('写前 TOCTOU：beforeWrite 复查 revision，第二次读到的 revision 变化则中止写入', async () => {
    const state = await readAdminContentSeriesOrderState();
    persistMock.mockImplementationOnce(async (...args: any[]) => {
      // 模拟「读到 revision 之后、写盘之前」另一处改了系列集合。
      await writeEntry('d1', 'delta');
      await args[1]?.beforeWrite?.();
      return persistActual.fn!(args[0], args[1]);
    });

    await expect(applyAdminContentSeriesOrderChange({
      collection: 'blog',
      revision: state.revision,
      series: ['gamma', 'beta', 'alpha']
    })).rejects.toBeInstanceOf(AdminContentSeriesOrderConflictError);

    expect(await readSeriesOrderFile()).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * HTTP：POST /api/admin/content/series-order/
 * ------------------------------------------------------------------ */

describe('admin content series order API', () => {
  let tempRoot = '';

  const writeEntry = async (entryId: string, series: string | null): Promise<void> => {
    const directory = path.join(tempRoot, 'content', 'blog', entryId);
    await mkdir(directory, { recursive: true });
    const lines = ['---', `title: ${entryId}`, 'date: 2026-01-01'];
    if (series) lines.push(`series: ${series}`);
    lines.push('---', '', '正文。', '');
    await writeFile(path.join(directory, 'index.md'), lines.join('\n'), 'utf8');
  };

  const getState = async () => readAdminContentSeriesOrderState();

  const readSeriesOrderFile = async (): Promise<any | null> => {
    try {
      return JSON.parse(
        await readFile(path.join(tempRoot, 'content', 'blog', '_series-order.json'), 'utf8')
      );
    } catch {
      return null;
    }
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-series-order-api-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    persistMock.mockReset();
    if (persistActual.fn) persistMock.mockImplementation(persistActual.fn);
    await Promise.all([
      writeEntry('a1', 'alpha'),
      writeEntry('b1', 'beta'),
      writeEntry('c1', 'gamma')
    ]);
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    tempRoot = '';
  });

  it('200：写盘并返回权威次序 + 新 revision', async () => {
    const state = await getState();

    const response = await callSeriesOrderApi({
      collection: 'blog',
      revision: state.revision,
      series: ['beta', 'gamma', 'alpha']
    });

    expect(response.status).toBe(200);
    const payload = await readJson(response);
    expect(payload.ok).toBe(true);
    expect(payload.result).toMatchObject({
      collection: 'blog',
      series: ['beta', 'gamma', 'alpha'],
      changed: true,
      written: ['content/blog/_series-order.json'],
      issues: []
    });
    expect(payload.result.revision).not.toBe(state.revision);
    expect(await readSeriesOrderFile()).toMatchObject({
      schema: 1,
      series: ['beta', 'gamma', 'alpha']
    });
  });

  it('409：revision 不匹配 → 返回最新权威次序且不写盘', async () => {
    const state = await getState();

    const response = await callSeriesOrderApi({
      collection: 'blog',
      revision: 'stale-revision',
      series: ['alpha', 'beta', 'gamma']
    });

    expect(response.status).toBe(409);
    const payload = await readJson(response);
    expect(payload.ok).toBe(false);
    expect(payload.errors[0]).toContain('系列次序已在其他窗口或文件中改动');
    expect(payload.conflict).toMatchObject({
      collection: 'blog',
      revision: state.revision,
      series: state.series,
      issues: []
    });
    expect(await readSeriesOrderFile()).toBeNull();
  });

  it('400：请求体结构校验（collection / revision / series）', async () => {
    const state = await getState();

    const cases: Array<[unknown, string]> = [
      [{ revision: state.revision, series: ['alpha'] }, '请求体缺少 collection'],
      [{ collection: 'projects', revision: state.revision, series: ['alpha'] }, '系列间排序只支持 blog 集合'],
      [{ collection: 'blog', series: ['alpha'] }, '请求体缺少 revision'],
      [{ collection: 'blog', revision: state.revision }, '请求体缺少 series'],
      [{ collection: 'blog', revision: state.revision, series: 'alpha' }, 'series 必须是非空字符串数组'],
      [{ collection: 'blog', revision: state.revision, series: ['alpha', ''] }, 'series 必须是非空字符串数组'],
      [{ collection: 'blog', revision: state.revision, series: [1, 2] }, 'series 必须是非空字符串数组']
    ];

    for (const [payload, expected] of cases) {
      const response = await callSeriesOrderApi(payload);
      expect(response.status).toBe(400);
      const body = await readJson(response);
      expect(body.errors.join('\n')).toContain(expected);
    }
    expect(await readSeriesOrderFile()).toBeNull();
  });

  it('400：缺 / 多 / 重复的系列不写盘（服务端兜底，不信任客户端）', async () => {
    const state = await getState();

    const missing = await callSeriesOrderApi({
      collection: 'blog',
      revision: state.revision,
      series: ['alpha', 'beta']
    });
    expect(missing.status).toBe(400);
    expect((await readJson(missing)).errors[0]).toContain('缺少 gamma');

    const extra = await callSeriesOrderApi({
      collection: 'blog',
      revision: state.revision,
      series: ['alpha', 'beta', 'gamma', 'deleted-series']
    });
    expect(extra.status).toBe(400);
    expect((await readJson(extra)).errors[0]).toContain('多出 deleted-series');

    const duplicated = await callSeriesOrderApi({
      collection: 'blog',
      revision: state.revision,
      series: ['alpha', 'alpha', 'beta', 'gamma']
    });
    expect(duplicated.status).toBe(400);
    expect((await readJson(duplicated)).errors[0]).toContain('重复标识：alpha');

    expect(await readSeriesOrderFile()).toBeNull();
  });

  it('dryRun：只算不写，返回 dryRun 标记', async () => {
    const state = await getState();

    const response = await callSeriesOrderApi({
      collection: 'blog',
      revision: state.revision,
      series: ['gamma', 'beta', 'alpha']
    }, { query: '?dryRun=1' });

    expect(response.status).toBe(200);
    const payload = await readJson(response);
    expect(payload).toMatchObject({ ok: true, dryRun: true });
    expect(payload.result.written).toEqual(['content/blog/_series-order.json']);
    expect(await readSeriesOrderFile()).toBeNull();
  });

  it('500：事务失败返回可重试错误，磁盘不变', async () => {
    const state = await getState();
    persistMock.mockRejectedValueOnce(new Error('disk full'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await callSeriesOrderApi({
      collection: 'blog',
      revision: state.revision,
      series: ['gamma', 'beta', 'alpha']
    });
    errorSpy.mockRestore();

    expect(response.status).toBe(500);
    const payload = await readJson(response);
    expect(payload.ok).toBe(false);
    expect(payload.errors[0]).toContain('写入系列次序文件失败');
    expect(await readSeriesOrderFile()).toBeNull();

    const retry = await callSeriesOrderApi({
      collection: 'blog',
      revision: state.revision,
      series: ['gamma', 'beta', 'alpha']
    });
    expect(retry.status).toBe(200);
  });

  it('同源 / JSON 门禁：跨源与错误 content-type 被拒绝（与其它 admin 写接口一致）', async () => {
    const state = await getState();
    const { POST } = await import('../src/pages/api/admin/content/series-order');
    const url = new URL(SERIES_ORDER_API_URL);

    const crossOrigin = await POST({
      request: {
        headers: new Headers({
          origin: 'http://evil.example.com',
          'content-type': 'application/json'
        }),
        text: async () => '{}'
      } as unknown as Request,
      url
    } as never);
    expect(crossOrigin.status).toBe(403);

    const wrongContentType = await POST({
      request: {
        headers: new Headers({ origin: url.origin, 'content-type': 'text/plain' }),
        text: async () => JSON.stringify({
          collection: 'blog',
          revision: state.revision,
          series: ['alpha', 'beta', 'gamma']
        })
      } as unknown as Request,
      url
    } as never);
    expect(wrongContentType.status).toBe(415);
  });

  it('GET：DEV 静态壳恒 404（与兄弟 POST-only 路由一致）', async () => {
    const { GET } = await import('../src/pages/api/admin/content/series-order');
    const response = await GET({} as never);
    expect(response.status).toBe(404);
  });

  it('请求体解析纯函数：只接受 collection=blog / revision / 非空字符串 series', () => {
    expect(parseAdminContentSeriesOrderRequest({
      collection: 'blog',
      revision: ' r1 ',
      series: [' alpha ', 'beta']
    })).toEqual({
      request: { collection: 'blog', revision: 'r1', series: ['alpha', 'beta'] },
      errors: []
    });

    expect(parseAdminContentSeriesOrderRequest('nope').errors).toEqual(['请求体必须是 JSON 对象']);
    expect(parseAdminContentSeriesOrderRequest({ collection: 'blog' }).errors.join('\n'))
      .toContain('请求体缺少 revision');
    expect(parseAdminContentSeriesOrderRequest({ collection: 'blog', revision: 'r', series: [] }))
      .toEqual({ request: { collection: 'blog', revision: 'r', series: [] }, errors: [] });
  });
});

/* ------------------------------------------------------------------ *
 * 页面数据：content.ts 装配 seriesGroups 时读文件并挂 issues / revision
 * ------------------------------------------------------------------ */

type SourceIndexItemLike = {
  collection?: string;
  [key: string]: unknown;
};

describe('admin content series order：pageData 装配（seriesGroups 顺序 + seriesOrder + issues）', () => {
  let tempRoot = '';
  let mockedSourceIndex: Record<string, ReturnType<typeof vi.fn>>;
  let sourceItemsByCollection: Record<string, any[]>;
  let sourceCounts: Record<string, number>;

  const collectionLabels: Record<string, string> = {
    blog: '博客',
    projects: '项目',
    bits: '动态',
    devlog: '更新',
    about: '关于'
  };

  const createItem = (overrides: Record<string, unknown> = {}): any => {
    const collection = (overrides.collection as string) ?? 'blog';
    return {
      collection,
      collectionLabel: collectionLabels[collection],
      id: 'base-entry',
      publicEntryId: 'base-entry',
      title: 'Base',
      slug: 'base-entry',
      relativePath: `content/${collection}/base-entry/index.md`,
      publicHref: `/blog/base-entry/`,
      isDraft: false,
      archive: null,
      date: new Date('2026-04-01T00:00:00.000Z'),
      dateLabel: '2026-04-01',
      year: 2026,
      tags: ['admin'],
      project: null,
      projectSlug: null,
      versionGroup: null,
      versionLabel: null,
      versionName: null,
      versionOrder: null,
      versionGroupSize: 1,
      isLatestVersion: true,
      versionIndex: 1,
      series: null,
      seriesName: null,
      seriesOrder: null,
      seriesIndex: null,
      seriesTotal: null,
      orderKey: null,
      searchHaystack: 'base entry',
      readonlyReason: null,
      sourceError: null,
      ...overrides
    };
  };

  const toSourceItem = (item: Record<string, any>): SourceIndexItemLike => {
    const { collectionLabel: _collectionLabel, tags, ...rest } = item;
    return { ...rest, tags: (tags as string[]).slice() };
  };

  const seriesItem = (order: number, series: string, overrides: Record<string, unknown> = {}): any =>
    createItem({
      id: `${series}-${order}`,
      publicEntryId: `${series}-${order}`,
      title: `${series} ${order}`,
      slug: `${series}-${order}`,
      relativePath: `content/blog/${series}-${order}/index.md`,
      series,
      seriesName: series === 'alpha' ? '阿尔法' : '贝塔',
      seriesOrder: order,
      orderKey: `slug:${series}-${order}`,
      date: new Date(`2026-11-${String(10 + order)}T00:00:00.000Z`),
      dateLabel: `2026-11-${String(10 + order)}`,
      ...overrides
    });

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-series-order-page-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    const sourceIndexModule = await import('../src/lib/admin-console/content-source-index');
    mockedSourceIndex = vi.mocked(sourceIndexModule) as unknown as Record<string, ReturnType<typeof vi.fn>>;
    mockedSourceIndex.loadAdminContentSourceManifest!.mockResolvedValue({});
    mockedSourceIndex.getAdminContentSourceCounts!.mockImplementation(() => sourceCounts as never);
    mockedSourceIndex.loadAdminContentSourceIndex!.mockImplementation(async (_manifest, collection: string) =>
      (sourceItemsByCollection[collection] ?? []).map(toSourceItem) as never
    );
    mockedSourceIndex.loadAdminContentSourceIndexWithBody!.mockImplementation(async (_manifest, collection: string) =>
      (sourceItemsByCollection[collection] ?? []).map((item) => ({ ...toSourceItem(item), bodyText: '', bodyDerived: { plainText: '', expectTokens: [] } })) as never
    );
    sourceItemsByCollection = {};
    sourceCounts = {};
    /** 页面数据的现存系列来自条目；写盘侧来自磁盘扫描，两边要保持同一批系列。 */
    sourceItemsByCollection.blog = [
      seriesItem(1, 'alpha'),
      seriesItem(1, 'beta')
    ];
    sourceCounts = { blog: 2 };
    await mkdir(path.join(tempRoot, 'content', 'blog'), { recursive: true });
    for (const series of ['alpha', 'beta']) {
      const directory = path.join(tempRoot, 'content', 'blog', `${series}-1`);
      await mkdir(directory, { recursive: true });
      await writeFile(
        path.join(directory, 'index.md'),
        ['---', `title: ${series} 1`, 'date: 2026-11-11', `series: ${series}`, '---', '', '正文。', ''].join('\n'),
        'utf8'
      );
    }
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    tempRoot = '';
    vi.clearAllMocks();
  });

  const writeSeriesOrderFile = async (payload: unknown): Promise<void> => {
    await writeFile(
      path.join(tempRoot, 'content', 'blog', '_series-order.json'),
      typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
      'utf8'
    );
  };

  it('没有 `_series-order.json`：顺序 = 成员首次出现序，revision 可用、issues 为空（ac-17）', async () => {
    const { getAdminContentConsolePageData } = await import('../src/lib/admin-console/content');
    const pageData = await getAdminContentConsolePageData(
      new URLSearchParams([['collection', 'blog']])
    );

    expect(pageData.seriesGroups.map((group: any) => group.slug)).toEqual(['alpha', 'beta']);
    const seriesOrder = pageData.seriesOrder;
    expect(seriesOrder).toMatchObject({
      series: ['alpha', 'beta'],
      exists: false
    });
    expect(seriesOrder?.revision).toMatch(/^[0-9a-f]{64}$/);
    expect(pageData.seriesOrderIssues).toEqual([]);
  });

  it('有文件：seriesGroups 按文件次序渲染，revision 与写入侧一致（ac-15）', async () => {
    await writeSeriesOrderFile({ schema: 1, series: ['beta', 'alpha'] });
    const { getAdminContentConsolePageData } = await import('../src/lib/admin-console/content');
    const pageData = await getAdminContentConsolePageData(
      new URLSearchParams([['collection', 'blog']])
    );
    const apiState = await readAdminContentSeriesOrderState();

    expect(pageData.seriesGroups.map((group: any) => group.slug)).toEqual(['beta', 'alpha']);
    expect(pageData.seriesOrder).toEqual({
      revision: apiState.revision,
      series: ['beta', 'alpha'],
      exists: true
    });
    expect(pageData.seriesOrderIssues).toEqual([]);
  });

  it('失效 slug：仍渲染现存系列，issues 让作者在 UI 看到（ac-16）', async () => {
    await writeSeriesOrderFile({ schema: 1, series: ['beta', 'deleted-series'] });
    const { getAdminContentConsolePageData } = await import('../src/lib/admin-console/content');
    const pageData = await getAdminContentConsolePageData(
      new URLSearchParams([['collection', 'blog']])
    );

    expect(pageData.seriesGroups.map((group: any) => group.slug)).toEqual(['beta', 'alpha']);
    expect(pageData.seriesOrder?.series).toEqual(['beta', 'alpha']);
    expect(pageData.seriesOrderIssues.join('\n')).toContain('引用了不存在的系列：deleted-series');
  });

  it('坏文件：回退首次出现序，issues 解释原因（不写坏文件、不抛错）', async () => {
    await writeSeriesOrderFile('{oops');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { getAdminContentConsolePageData } = await import('../src/lib/admin-console/content');
    const pageData = await getAdminContentConsolePageData(
      new URLSearchParams([['collection', 'blog']])
    );
    warnSpy.mockRestore();

    expect(pageData.seriesGroups.map((group: any) => group.slug)).toEqual(['alpha', 'beta']);
    expect(pageData.seriesOrderIssues.join('\n')).toContain('无法解析（内容不是合法 JSON 对象）');
  });

  it('收窄视图 / 排序模式 / 系列视图：不暴露系列层，也不读文件（seriesOrder=null）', async () => {
    await writeSeriesOrderFile({ schema: 1, series: ['beta', 'deleted-series'] });
    const { getAdminContentConsolePageData } = await import('../src/lib/admin-console/content');

    for (const params of [
      [['collection', 'blog'], ['q', 'alpha']],
      [['collection', 'blog'], ['draft', 'draft']],
      [['collection', 'blog'], ['order', 'manual']],
      [['collection', 'blog'], ['series', 'alpha']]
    ] as Array<Array<[string, string]>>) {
      const pageData = await getAdminContentConsolePageData(new URLSearchParams(params));
      expect(pageData.seriesGroups).toEqual([]);
      expect(pageData.seriesOrder).toBeNull();
      expect(pageData.seriesOrderIssues).toEqual([]);
    }
  });

  it('总览（collection=all）同样应用系列次序（与 blog 单集合一致）', async () => {
    await writeSeriesOrderFile({ schema: 1, series: ['beta', 'alpha'] });
    const { getAdminContentConsolePageData } = await import('../src/lib/admin-console/content');
    const pageData = await getAdminContentConsolePageData(new URLSearchParams());

    expect(pageData.seriesGroups.map((group: any) => group.slug)).toEqual(['beta', 'alpha']);
    expect(pageData.seriesOrder?.series).toEqual(['beta', 'alpha']);
  });
});

/* ------------------------------------------------------------------ *
 * 客户端脚本（jsdom 夹具）
 * ------------------------------------------------------------------ */

type ClientFixtureOptions = {
  slugs?: Array<{ slug: string; name: string }>;
  revision?: string;
  ready?: boolean;
  issues?: string[];
  storageMode?: '0' | '1' | null;
  fetchImpl?: typeof fetch;
};

const buildControlsMarkup = (options: ClientFixtureOptions): string => {
  const {
    revision = 'rev-1',
    ready = true,
    issues = []
  } = options;
  const issuesMarkup = issues
    .map((message) => `<li class="admin-series-order-controls__issue">${message}</li>`)
    .join('');
  return `
    <div
      class="admin-series-order-controls"
      data-admin-series-order-controls
      data-admin-series-order-revision="${revision}"
      data-admin-series-order-endpoint="${ADMIN_CONTENT_SERIES_ORDER_API_PATH}"
      data-admin-series-order-ready="${ready ? 'true' : 'false'}"
      data-admin-series-order-count-total="${(options.slugs ?? []).length}"
    >
      <div class="admin-series-order-controls__bar">
        <button type="button" data-admin-series-order-toggle aria-pressed="false"${ready ? '' : ' disabled'}>${CONTROLS_COPY.toggle}</button>
        <span data-admin-series-order-count></span>
        <button type="button" data-admin-series-order-undo disabled>${CONTROLS_COPY.undo}</button>
        <button type="button" data-admin-series-order-save disabled>${CONTROLS_COPY.save}</button>
        <p data-admin-series-order-status data-state="idle" hidden></p>
      </div>
      <p data-admin-series-order-hint hidden>${CONTROLS_COPY.hint}</p>
      <ul data-admin-series-order-issues${issues.length > 0 ? '' : ' hidden'}>${issuesMarkup}</ul>
      <template data-admin-series-order-grip-template>
        <span class="admin-series-order-grip" role="button" tabindex="0" draggable="false"
          data-admin-series-order-handle aria-describedby="admin-series-order-instructions"
          title="${CONTROLS_COPY.gripTitle}"><svg class="admin-series-order-grip__icon"></svg></span>
      </template>
      <p id="admin-series-order-instructions" class="admin-sr-only">${CONTROLS_COPY.instructions}</p>
    </div>`;
};

const buildBandMarkup = (slug: string, name: string): string => `
  <li class="admin-content-series admin-content-series--band" data-admin-content-series-group="${slug}">
    <details class="admin-content-series-details">
      <summary class="admin-content-series-head admin-content-series-head--band">
        <span class="admin-content-series-head__title">
          <strong class="admin-content-series-head__name">${name}</strong>
          <code class="admin-content-series-head__slug">${slug}</code>
        </span>
        <span class="admin-content-series-head__meta">3 篇</span>
      </summary>
      <ol class="admin-content-series-versions" data-admin-order-unit="series:${slug}"
        data-admin-order-series-list="${slug}"></ol>
    </details>
  </li>`;

const buildClientFixture = (options: ClientFixtureOptions = {}): void => {
  const slugs = options.slugs ?? [
    { slug: 'alpha', name: '阿尔法' },
    { slug: 'beta', name: '贝塔' },
    { slug: 'gamma', name: '伽马' }
  ];
  document.body.innerHTML = `
    <section id="root" data-admin-content-root>
      <ol class="admin-content-list">
        ${slugs.map(({ slug, name }) => buildBandMarkup(slug, name)).join('')}
      </ol>
      ${buildControlsMarkup({ ...options, slugs })}
      <p class="admin-sr-only" role="status" aria-live="polite" data-admin-order-announcer></p>
    </section>`;
};

const getGrips = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-admin-series-order-handle]'));

const getBands = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-admin-content-series-group]'));

const getOrder = (): string[] =>
  getBands().map((band) => band.getAttribute('data-admin-content-series-group') ?? '');

const getControls = (): HTMLElement =>
  document.querySelector<HTMLElement>('[data-admin-series-order-controls]')!;

const getStatus = (): HTMLElement =>
  document.querySelector<HTMLElement>('[data-admin-series-order-status]')!;

const getCount = (): HTMLElement =>
  document.querySelector<HTMLElement>('[data-admin-series-order-count]')!;

const getToggle = (): HTMLButtonElement =>
  document.querySelector<HTMLButtonElement>('[data-admin-series-order-toggle]')!;

const getSave = (): HTMLButtonElement =>
  document.querySelector<HTMLButtonElement>('[data-admin-series-order-save]')!;

const getUndo = (): HTMLButtonElement =>
  document.querySelector<HTMLButtonElement>('[data-admin-series-order-undo]')!;

const setupClient = (
  options: ClientFixtureOptions & { root?: ParentNode } = {}
): {
  teardown: () => void;
  fetchMock: ReturnType<typeof vi.fn>;
  announcements: string[];
  storage: { getItem: () => '0' | '1' | null; setItem: ReturnType<typeof vi.fn> };
} => {
  buildClientFixture(options);
  const announcements: string[] = [];
  const fetchMock = options.fetchImpl
    ? vi.fn(options.fetchImpl)
    : vi.fn(async () => new Response(JSON.stringify({ ok: true, result: {} }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    }));
  const setItem = vi.fn();
  const storage = {
    getItem: () => options.storageMode ?? null,
    setItem
  };
  const teardown = initAdminContentSeriesOrder({
    fetchImpl: fetchMock as unknown as typeof fetch,
    storage,
    onAnnounce: (message: string) => announcements.push(message)
  });
  return { teardown, fetchMock, announcements, storage };
};

const pressKey = (target: Element, key: string): void => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
};

const dispatchPointer = (
  target: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  init: { clientX?: number; clientY?: number; pointerId?: number; pointerType?: string; button?: number; isPrimary?: boolean } = {}
): void => {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
    buttons: 1
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'mouse' });
  Object.defineProperty(event, 'isPrimary', { value: init.isPrimary ?? true });
  target.dispatchEvent(event);
};

const setBandRect = (band: HTMLElement, top: number, height = 40): void => {
  Object.defineProperty(band, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 600,
      width: 600,
      x: 0,
      y: top,
      toJSON: () => ({})
    })
  });
};

describe('admin content series order 控件：开关与把手注入', () => {
  let teardown: () => void = () => {};

  beforeEach(() => {
    teardown = () => {};
  });

  afterEach(() => {
    teardown();
    document.body.innerHTML = '';
  });

  it('默认关闭：无把手、提示隐藏、计数「共 N 个系列」、保存/撤销禁用', () => {
    ({ teardown } = setupClient());

    expect(getGrips()).toEqual([]);
    expect(getToggle().getAttribute('aria-pressed')).toBe('false');
    expect((document.querySelector('[data-admin-series-order-hint]') as HTMLElement).hidden).toBe(true);
    expect(getCount().textContent).toBe(CONTROLS_COPY.counting(3));
    expect(getSave().disabled).toBe(true);
    expect(getUndo().disabled).toBe(true);
  });

  it('开启：每个系列一条把手（含可访问名与位次），空计数「系列次序未改动」，开关可再次关闭', () => {
    const client = setupClient();
    teardown = client.teardown;

    getToggle().click();

    const grips = getGrips();
    expect(grips).toHaveLength(3);
    expect(grips.map((grip) => grip.getAttribute('aria-label'))).toEqual([
      getAdminContentSeriesOrderGripLabel({ name: '阿尔法', index: 1, total: 3 }),
      getAdminContentSeriesOrderGripLabel({ name: '贝塔', index: 2, total: 3 }),
      getAdminContentSeriesOrderGripLabel({ name: '伽马', index: 3, total: 3 })
    ]);
    expect(getToggle().getAttribute('aria-pressed')).toBe('true');
    expect(getToggle().textContent).toBe(CONTROLS_COPY.toggleActive);
    expect(getCount().textContent).toBe(CONTROLS_COPY.clean);
    expect(client.storage.setItem).toHaveBeenCalledWith('admin-series-order-mode:blog', '1');
    expect(client.announcements.join('\n')).toContain('已进入系列顺序调整：共 3 个系列');

    getToggle().click();
    expect(getGrips()).toEqual([]);
    expect(client.storage.setItem).toHaveBeenLastCalledWith('admin-series-order-mode:blog', '0');
  });

  it('只有一个系列 / 数据未就绪：开关禁用并给出可读状态，不注入把手', async () => {
    let client = setupClient({ slugs: [{ slug: 'only', name: '唯一' }] });
    expect(getToggle().disabled).toBe(true);
    expect(getStatus().textContent).toBe(CONTROLS_COPY.singleSeries);
    client.teardown();

    client = setupClient({ revision: '', ready: false });
    expect(getToggle().disabled).toBe(true);
    expect(getStatus().hidden).toBe(false);
    expect(getStatus().textContent).toBe(CONTROLS_COPY.notReady);
    client.teardown();
    await Promise.resolve();
  });

  it('sessionStorage 记录开启态：重新初始化后自动进入调整模式', () => {
    const { teardown: stop } = setupClient({ storageMode: '1' });
    teardown = stop;

    expect(getGrips()).toHaveLength(3);
    expect(getToggle().getAttribute('aria-pressed')).toBe('true');
  });

  it('teardown：移除把手并解绑事件（再点开关不再进入调整模式）', () => {
    const { teardown: stop } = setupClient();
    getToggle().click();
    expect(getGrips()).toHaveLength(3);

    stop();
    expect(getGrips()).toEqual([]);
    getToggle().click();
    expect(getGrips()).toEqual([]);
  });
});

describe('admin content series order 控件：键盘重排与撤销（ac-15）', () => {
  let teardown: () => void = () => {};

  afterEach(() => {
    teardown();
    document.body.innerHTML = '';
  });

  it('空格拾起 → ↓ 移动 → 空格放下：次序改变、只标脏本页、播报恰好四条', () => {
    const client = setupClient();
    teardown = client.teardown;
    getToggle().click();
    client.announcements.length = 0;

    const grip = getGrips()[0]!;
    pressKey(grip, ' ');
    expect(client.announcements).toHaveLength(1);
    expect(client.announcements[0]).toContain('已拾起「阿尔法」');

    pressKey(grip, 'ArrowDown');
    expect(getOrder()).toEqual(['beta', 'alpha', 'gamma']);
    expect(client.announcements[1]).toContain('第 2 个，共 3 个');

    pressKey(grip, 'End');
    expect(getOrder()).toEqual(['beta', 'gamma', 'alpha']);
    expect(client.announcements[2]).toContain('第 3 个，共 3 个');

    pressKey(grip, ' ');
    expect(client.announcements).toHaveLength(4);
    expect(client.announcements[3]).toContain('点「保存系列顺序」写入');
    // 三个位次全部变化：逐位比较的位移数是 3（不是编辑距离 2）。
    expect(getCount().textContent).toBe(CONTROLS_COPY.dirty(3));
    expect(getSave().disabled).toBe(false);
    expect(getUndo().disabled).toBe(false);
    // 只改内存 DOM：键盘操作不写盘。
    expect(client.fetchMock).not.toHaveBeenCalled();
  });

  it('Home / End 到首尾；Esc 取消回到拾起前快照', () => {
    const client = setupClient();
    teardown = client.teardown;
    getToggle().click();

    const grip = getGrips()[1]!;
    pressKey(grip, 'Enter');
    pressKey(grip, 'Home');
    expect(getOrder()).toEqual(['beta', 'alpha', 'gamma']);
    pressKey(grip, 'Escape');
    expect(getOrder()).toEqual(['alpha', 'beta', 'gamma']);
    expect(getCount().textContent).toBe(CONTROLS_COPY.clean);
    expect(client.announcements.at(-1)).toBe(CONTROLS_COPY.cancel);
  });

  it('撤销按钮只回基线、不写盘；退出调整模式也会丢弃未保存改动', () => {
    const client = setupClient();
    teardown = client.teardown;
    getToggle().click();

    const grip = getGrips()[0]!;
    pressKey(grip, ' ');
    pressKey(grip, 'ArrowDown');
    pressKey(grip, ' ');
    expect(getOrder()).toEqual(['beta', 'alpha', 'gamma']);

    getUndo().click();
    expect(getOrder()).toEqual(['alpha', 'beta', 'gamma']);
    expect(getCount().textContent).toBe(CONTROLS_COPY.clean);
    expect(client.fetchMock).not.toHaveBeenCalled();

    const secondGrip = getGrips()[0]!;
    pressKey(secondGrip, ' ');
    pressKey(secondGrip, 'ArrowDown');
    pressKey(secondGrip, ' ');
    expect(getOrder()).toEqual(['beta', 'alpha', 'gamma']);
    getToggle().click();
    expect(getOrder()).toEqual(['alpha', 'beta', 'gamma']);
    expect(client.announcements.at(-1)).toBe(CONTROLS_COPY.exitDirty);
  });
});

describe('admin content series order 控件：指针拖拽', () => {
  let teardown: () => void = () => {};

  afterEach(() => {
    teardown();
    document.body.innerHTML = '';
  });

  it('拖过另一条的中线才换位；未过阈值不换位；松手播报落位并标脏', () => {
    const client = setupClient();
    teardown = client.teardown;
    getToggle().click();
    const bands = getBands();
    bands.forEach((band, index) => setBandRect(band, index * 60));
    client.announcements.length = 0;

    const grip = getGrips()[0]!;
    dispatchPointer(grip, 'pointerdown', { clientY: 10 });
    dispatchPointer(document, 'pointermove', { clientY: 14 });
    expect(getOrder()).toEqual(['alpha', 'beta', 'gamma']);

    dispatchPointer(document, 'pointermove', { clientY: 95 });
    expect(getOrder()).toEqual(['beta', 'alpha', 'gamma']);

    dispatchPointer(document, 'pointermove', { clientY: 155 });
    expect(getOrder()).toEqual(['beta', 'gamma', 'alpha']);

    dispatchPointer(document, 'pointerup', { clientY: 155 });
    expect(getCount().textContent).toBe(CONTROLS_COPY.dirty(3));
    expect(client.announcements.at(-1)).toContain('第 3 个，共 3 个；点「保存系列顺序」写入');
    expect(client.fetchMock).not.toHaveBeenCalled();
  });

  it('pointercancel 回到拖拽前快照；非主键 / 非左键按下不进入拖拽', () => {
    const client = setupClient();
    teardown = client.teardown;
    getToggle().click();
    getBands().forEach((band, index) => setBandRect(band, index * 60));
    client.announcements.length = 0;

    const grip = getGrips()[0]!;
    dispatchPointer(grip, 'pointerdown', { clientY: 10, button: 2 });
    dispatchPointer(document, 'pointermove', { clientY: 155 });
    expect(getOrder()).toEqual(['alpha', 'beta', 'gamma']);

    dispatchPointer(grip, 'pointerdown', { clientY: 10 });
    dispatchPointer(document, 'pointermove', { clientY: 155 });
    expect(getOrder()).toEqual(['beta', 'gamma', 'alpha']);
    dispatchPointer(document, 'pointercancel');
    expect(getOrder()).toEqual(['alpha', 'beta', 'gamma']);
    expect(client.announcements.at(-1)).toBe(CONTROLS_COPY.cancel);
  });
});

describe('admin content series order 控件：保存 / 409 / 失败（ac-15 / ac-16）', () => {
  let teardown: () => void = () => {};

  afterEach(() => {
    teardown();
    document.body.innerHTML = '';
  });

  /** 打开调整模式并用键盘把第一条移到末尾，返回 fetch mock 与播报数组。 */
  const reorderFirstToEnd = (): void => {
    getToggle().click();
    const grip = getGrips()[0]!;
    pressKey(grip, ' ');
    pressKey(grip, 'End');
    pressKey(grip, ' ');
  };

  it('保存 200：一次 POST 带全排列 + revision，成功后 revision 更新、计数归零、播报已保存', async () => {
    const client = setupClient({
      fetchImpl: async () => new Response(JSON.stringify({
        ok: true,
        result: {
          collection: 'blog',
          revision: 'rev-2',
          series: ['beta', 'gamma', 'alpha'],
          changed: true,
          written: ['content/blog/_series-order.json'],
          issues: []
        }
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    });
    teardown = client.teardown;
    reorderFirstToEnd();

    getSave().click();
    await vi.waitFor(() => expect(client.fetchMock).toHaveBeenCalledTimes(1));

    const [endpoint, init] = client.fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(endpoint).toBe(ADMIN_CONTENT_SERIES_ORDER_API_PATH);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      collection: 'blog',
      revision: 'rev-1',
      series: ['beta', 'gamma', 'alpha']
    });

    await vi.waitFor(() => expect(getControls().getAttribute('data-admin-series-order-revision')).toBe('rev-2'));
    expect(getCount().textContent).toBe(CONTROLS_COPY.clean);
    expect(getStatus().textContent).toBe(CONTROLS_COPY.saved);
    expect(getStatus().dataset.state).toBe('success');
    expect(client.announcements.at(-1)).toBe(CONTROLS_COPY.saved);
    expect(getSave().disabled).toBe(true);
  });

  it('保存 409（同一批系列、仅次序不同）：载入权威次序、重标基线、提示冲突', async () => {
    const client = setupClient({
      fetchImpl: async () => new Response(JSON.stringify({
        ok: false,
        errors: ['系列次序已在其他窗口或文件中改动，已拒绝覆盖，请刷新最新次序后重试'],
        conflict: {
          collection: 'blog',
          revision: 'rev-conflict',
          series: ['gamma', 'beta', 'alpha'],
          issues: []
        }
      }), { status: 409, headers: { 'content-type': 'application/json' } })
    });
    teardown = client.teardown;
    reorderFirstToEnd();
    getSave().click();

    await vi.waitFor(() => expect(getOrder()).toEqual(['gamma', 'beta', 'alpha']));
    expect(getControls().getAttribute('data-admin-series-order-revision')).toBe('rev-conflict');
    expect(getStatus().textContent).toBe(CONTROLS_COPY.conflict);
    expect(getCount().textContent).toBe(CONTROLS_COPY.clean);
    expect(client.announcements.at(-1)).toBe(CONTROLS_COPY.conflict);
  });

  it('保存 409（系列有增删）：不伪造基线，提示刷新，revision 仍更新', async () => {
    const client = setupClient({
      fetchImpl: async () => new Response(JSON.stringify({
        ok: false,
        conflict: {
          revision: 'rev-conflict',
          series: ['alpha', 'beta', 'gamma', 'delta'],
          issues: []
        }
      }), { status: 409, headers: { 'content-type': 'application/json' } })
    });
    teardown = client.teardown;
    reorderFirstToEnd();
    getSave().click();

    await vi.waitFor(() => expect(getStatus().textContent).toBe(CONTROLS_COPY.conflictStale));
    expect(getControls().getAttribute('data-admin-series-order-revision')).toBe('rev-conflict');
    expect(getOrder()).toEqual(['beta', 'gamma', 'alpha']);
    expect(client.announcements.at(-1)).toBe(CONTROLS_COPY.conflictStale);
  });

  it('保存 400 / 500：保留本地次序、给出可重试错误，不误报成功', async () => {
    const client = setupClient({
      fetchImpl: async () => new Response(JSON.stringify({
        ok: false,
        errors: ['提交的系列次序与当前系列不一致：缺少 delta，请刷新后重试']
      }), { status: 400, headers: { 'content-type': 'application/json' } })
    });
    teardown = client.teardown;
    reorderFirstToEnd();
    getSave().click();

    await vi.waitFor(() => expect(getStatus().dataset.state).toBe('error'));
    expect(getStatus().textContent).toContain('保存系列顺序失败');
    expect(getStatus().textContent).toContain('缺少 delta');
    expect(getOrder()).toEqual(['beta', 'gamma', 'alpha']);
    expect(getSave().disabled).toBe(false);
    expect(client.announcements.at(-1)).toContain('保存系列顺序失败');
  });

  it('网络异常：状态为 error 且可以重试（第二次成功）', async () => {
    let attempts = 0;
    const client = setupClient({
      fetchImpl: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('offline');
        return new Response(JSON.stringify({
          ok: true,
          result: { revision: 'rev-2', series: ['beta', 'gamma', 'alpha'], changed: true, written: [], issues: [] }
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
    });
    teardown = client.teardown;
    reorderFirstToEnd();

    getSave().click();
    await vi.waitFor(() => expect(getStatus().textContent).toContain('offline'));
    getSave().click();
    await vi.waitFor(() => expect(getStatus().textContent).toBe(CONTROLS_COPY.saved));
    expect(attempts).toBe(2);
  });

  it('初始化时已有 issues：UI 可见（失效 slug 自愈提示，ac-16）', () => {
    const { teardown: stop } = setupClient({
      issues: ['系列次序文件引用了不存在的系列：deleted，已忽略；下次保存会从文件里清除。']
    });
    teardown = stop;

    const issuesElement = document.querySelector('[data-admin-series-order-issues]') as HTMLElement;
    expect(issuesElement.hidden).toBe(false);
    expect(issuesElement.textContent).toContain('deleted');
    expect(issuesElement.getAttribute('aria-label')).toBe(CONTROLS_COPY.issuesTitle);
  });
});

/* ------------------------------------------------------------------ *
 * 纯函数 + 组件契约
 * ------------------------------------------------------------------ */

describe('admin content series order 纯函数', () => {
  it('脏态：逐位比较，长度差计入位移', () => {
    expect(computeAdminContentSeriesOrderDirty({ baseline: ['a', 'b'], current: ['a', 'b'] }))
      .toEqual({ dirty: false, movedCount: 0, total: 2 });
    expect(computeAdminContentSeriesOrderDirty({ baseline: ['a', 'b'], current: ['b', 'a'] }))
      .toEqual({ dirty: true, movedCount: 2, total: 2 });
    expect(computeAdminContentSeriesOrderDirty({ baseline: ['a'], current: ['a', 'b'] }))
      .toEqual({ dirty: true, movedCount: 1, total: 2 });
  });

  it('移动：越界收进首尾、from 非法返回副本、不修改入参', () => {
    const order = ['a', 'b', 'c'];
    expect(moveAdminContentSeriesOrderItem(order, 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveAdminContentSeriesOrderItem(order, 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveAdminContentSeriesOrderItem(order, 1, 99)).toEqual(['a', 'c', 'b']);
    expect(moveAdminContentSeriesOrderItem(order, -1, 0)).toEqual(['a', 'b', 'c']);
    expect(moveAdminContentSeriesOrderItem(order, 1, 1)).toEqual(['a', 'b', 'c']);
    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('键盘归约：空格 / 回车拾起放下，方向键与 Home/End，Esc 取消', () => {
    expect(resolveAdminContentSeriesOrderKeyAction({ key: ' ', isLifted: false, atStart: true, atEnd: false })).toBe('lift');
    expect(resolveAdminContentSeriesOrderKeyAction({ key: 'Enter', isLifted: true, atStart: true, atEnd: false })).toBe('drop');
    expect(resolveAdminContentSeriesOrderKeyAction({ key: 'ArrowUp', isLifted: true, atStart: false, atEnd: false })).toBe('move-up');
    expect(resolveAdminContentSeriesOrderKeyAction({ key: 'ArrowDown', isLifted: true, atStart: false, atEnd: true })).toBeNull();
    expect(resolveAdminContentSeriesOrderKeyAction({ key: 'Home', isLifted: true, atStart: false, atEnd: false })).toBe('move-first');
    expect(resolveAdminContentSeriesOrderKeyAction({ key: 'End', isLifted: true, atStart: false, atEnd: false })).toBe('move-last');
    expect(resolveAdminContentSeriesOrderKeyAction({ key: 'Escape', isLifted: true, atStart: false, atEnd: false })).toBe('cancel');
    expect(resolveAdminContentSeriesOrderKeyAction({ key: 'Escape', isLifted: false, atStart: false, atEnd: false })).toBeNull();
    expect(resolveAdminContentSeriesOrderKeyAction({ key: 'ArrowDown', isLifted: false, atStart: false, atEnd: false })).toBeNull();
  });

  it('保存请求体：客户端与服务端契约同一份（collection / revision / series）', () => {
    const payload = buildClientSaveRequest({ revision: 'rev-1', series: ['b', 'a'] });
    expect(payload).toEqual({ collection: 'blog', revision: 'rev-1', series: ['b', 'a'] });
    expect(ADMIN_CONTENT_SERIES_ORDER_COLLECTION).toBe('blog');
    expect(payload.collection).toBe(ADMIN_CONTENT_SERIES_ORDER_COLLECTION);
  });

  it('现存系列集合规范化：trim / 去重 / 丢空，保持首次出现次序', () => {
    expect(collectAdminContentSeriesSlugs([' b ', null, 'a', 'b', '', undefined]))
      .toEqual(['b', 'a']);
  });
});

describe('admin content series order 组件 / 脚本源码契约', () => {
  it('AdminSeriesOrderControls.astro：SSR 钩子齐全、把手的初始属性来自模板、脚本自举', async () => {
    const source = await readFile(path.resolve(CONTROLS_COMPONENT_PATH), 'utf8');

    for (const needle of [
      'data-admin-series-order-controls',
      'data-admin-series-order-revision',
      'data-admin-series-order-endpoint',
      'data-admin-series-order-ready',
      'data-admin-series-order-count-total',
      'data-admin-series-order-toggle',
      'data-admin-series-order-count',
      'data-admin-series-order-status',
      'data-admin-series-order-hint',
      'data-admin-series-order-issues',
      'data-admin-series-order-undo',
      'data-admin-series-order-save',
      'data-admin-series-order-grip-template',
      'data-admin-series-order-handle',
      'admin-series-order-controls',
      'admin-series-order-grip'
    ]) {
      expect(source).toContain(needle);
    }
    expect(source).toContain('bootstrapAdminSeriesOrder');
    expect(source).toContain('aria-pressed="false"');
    expect(source).toContain('aria-describedby="admin-series-order-instructions"');
    // 文案全部来自 .ts（.astro 会被字体子集门禁扫描）：组件里不应出现中文可见文案。
    const withoutComments = source
      .replace(/\/\*[\s\S]*?\*\//gu, '')
      .replace(/<!--[\s\S]*?-->/gu, '');
    expect(withoutComments).not.toMatch(/[\u4e00-\u9fff]/u);
  });

  it('series-order.ts：中文文案齐全、端点与 API 路由一致、请求体只含三个字段', async () => {
    const scriptSource = await readFile(SERIES_ORDER_SCRIPT_PATH, 'utf8');
    const routeSource = await readFile(SERIES_ORDER_API_ROUTE_PATH, 'utf8');

    expect(scriptSource).toContain("'/api/admin/content/series-order/'");
    expect(routeSource).toContain('applyAdminContentSeriesOrderChange');
    expect(routeSource).toContain('withAdminContentWriteLock');
    expect(routeSource).toContain('AdminContentSeriesOrderConflictError');
    expect(CONTROLS_COPY.save).toBe('保存系列顺序');
    expect(CONTROLS_COPY.toggle).toBe('调整系列顺序');
    expect(CONTROLS_COPY.conflict).toContain('系列次序');
    // 组件与脚本共用同一份文案对象（不存在第二套中文）。
    expect(CONTROLS_COPY.instructions).toContain('空格');
  });
});
