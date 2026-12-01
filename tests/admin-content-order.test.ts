import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createJsonRequest, readJson } from './admin-content-write-fixture';
import {
  buildAdminContentOrderRows,
  getAdminContentCollectionCapability,
  getAdminContentConsolePageData,
  getAdminContentFilterState,
  getAdminContentOrderModeHref,
  loadAdminContentOrderSession
} from '../src/lib/admin-console/content';
import {
  CONTENT_ORDER_FILE_NAME,
  CONTENT_ORDER_SCHEMA_VERSION,
  parseContentOrderDoc,
  serializeContentOrderDoc
} from '../src/lib/content-order';
import { moveAdminContentOrderKey } from '../src/scripts/admin-content/order-mode-geometry';

/**
 * ac-13：`?collection=blog|projects&order=manual` 的 URL 归约与分页互斥；
 * ac-16：版本组只产生一个可拖行键（组内版本不再单独排序）；
 * ac-8：拖动一行只重排内存键序，保存只写 `content/<collection>/_order.json`，
 *       条目文件逐字节不变，且其它键的相对次序不动。
 *       ac-8 的 dry-run / 单文件写盘口径由真实路由用例覆盖（不走 `serializeContentOrderDoc` 模拟）。
 */

const ROOT_ENV = 'ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT';

const CONTENT_ROW_PATH = path.resolve('src/components/admin/content/ContentRow.astro');
const GRIP_PATH = path.resolve('src/components/admin/content/AdminContentOrderGrip.astro');
const INDEX_PAGE_PATH = path.resolve('src/pages/admin/content/index.astro');
const ORDER_URL = 'http://127.0.0.1:4321/api/admin/content/order';

type BlogFixtureEntry = {
  dir: string;
  frontmatter: Record<string, string>;
};

const writeBlogEntry = async (
  root: string,
  entry: BlogFixtureEntry
): Promise<string> => {
  const directory = path.join(root, 'content', 'blog', entry.dir);
  await mkdir(directory, { recursive: true });
  const filePath = path.join(directory, 'index.md');
  const lines = Object.entries(entry.frontmatter).map(([key, value]) => `${key}: ${value}`);
  await writeFile(filePath, ['---', ...lines, '---', '', '正文保持不变。', ''].join('\n'), 'utf8');
  return filePath;
};

const BLOG_FIXTURE: BlogFixtureEntry[] = [
  {
    dir: 'alpha',
    frontmatter: { title: 'Alpha 独立文章', date: '2026-01-01', slug: 'alpha' }
  },
  {
    dir: 'beta-old',
    frontmatter: {
      title: 'Beta 第一版',
      date: '2026-02-01',
      slug: 'beta',
      versionGroup: 'beta',
      versionLabel: 'V1',
      versionOrder: '0'
    }
  },
  {
    dir: 'beta-new',
    frontmatter: {
      title: 'Beta 第二版',
      date: '2026-02-10',
      slug: 'beta',
      versionGroup: 'beta',
      versionLabel: 'V2',
      versionOrder: '1'
    }
  },
  {
    dir: 'gamma',
    frontmatter: { title: 'Gamma 独立文章', date: '2026-03-01', slug: 'gamma' }
  }
];

/** 手工顺序：gamma → alpha → beta 版本组（版本组只占一个键）。 */
const BLOG_ORDER = ['slug:gamma', 'slug:alpha', 'versionGroup:beta'];

const readAllMarkdownBytes = async (root: string): Promise<Record<string, string>> => {
  const result: Record<string, string> = {};
  const collectionRoot = path.join(root, 'content', 'blog');
  const entries = await readdir(collectionRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const filePath = path.join(collectionRoot, entry.name, 'index.md');
    result[entry.name] = await readFile(filePath, 'utf8');
  }
  return result;
};

/** `content/blog/**` 的全量快照：键为相对工程根的 POSIX 路径，值为文件逐字节内容。 */
const readContentBlogTree = async (root: string): Promise<Record<string, string>> => {
  const result: Record<string, string> = {};
  const walk = async (relativeDirectory: string): Promise<void> => {
    const entries = await readdir(path.join(root, ...relativeDirectory.split('/')), {
      withFileTypes: true
    });
    for (const entry of entries) {
      const relativePath = `${relativeDirectory}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(relativePath);
      } else if (entry.isFile()) {
        result[relativePath] = await readFile(path.join(root, ...relativePath.split('/')), 'utf8');
      }
    }
  };
  await walk('content/blog');
  return result;
};

const callOrderApi = async (payload: unknown, query = ''): Promise<Response> => {
  const { POST } = await import('../src/pages/api/admin/content/order');
  const url = `${ORDER_URL}${query}`;
  return POST({ request: createJsonRequest(url, payload), url: new URL(url) } as never);
};

const parseManual = (query: string) =>
  getAdminContentFilterState(new URLSearchParams(query));

describe('admin content manual order: URL 归约（ac-13）', () => {
  it('collection=blog|projects + order=manual 才进入排序模式，其它参数全部被忽略', () => {
    const state = parseManual(
      'collection=blog&order=manual&q=x&year=2026&draft=draft&tag=astro&page=3&sort=title&series=s'
    );
    expect(state.isManualOrder).toBe(true);
    expect(state.collection).toBe('blog');
    expect(state.query).toBe('');
    expect(state.queryTokens).toEqual([]);
    expect(state.draft).toBe('all');
    expect(state.tag).toBe('');
    expect(state.year).toBeNull();
    // 排序模式里列表顺序由 `_order.json` 决定，sort 落在「默认（manual）」而不是某个显式排序值。
    expect(state.sort).toBe('manual');
    expect(state.series).toBe('');
    expect(state.page).toBe(1);

    expect(parseManual('collection=projects&order=manual').isManualOrder).toBe(true);
  });

  it('collection=all / bits / devlog / about 与 entryId 定位模式都忽略 order=manual', () => {
    expect(parseManual('order=manual').isManualOrder).toBe(false);
    expect(parseManual('collection=all&order=manual').isManualOrder).toBe(false);
    expect(parseManual('collection=bits&order=manual').isManualOrder).toBe(false);
    expect(parseManual('collection=devlog&order=manual').isManualOrder).toBe(false);
    expect(parseManual('collection=about&order=manual').isManualOrder).toBe(false);
    const entryState = parseManual('collection=blog&entryId=alpha&order=manual');
    expect(entryState.isManualOrder).toBe(false);
    expect(entryState.entryId).toBe('alpha');
  });

  it('order 只认 manual 字面量；入口 URL 只带 collection 与 order 两个参数', () => {
    expect(parseManual('collection=blog&order=manual').isManualOrder).toBe(true);
    expect(parseManual('collection=blog&order=bogus').isManualOrder).toBe(false);
    expect(getAdminContentOrderModeHref('blog')).toBe('/admin/content/?collection=blog&order=manual');
    expect(getAdminContentOrderModeHref('projects')).toBe('/admin/content/?collection=projects&order=manual');
  });
});

describe('admin content manual order: 页面数据（ac-13 / ac-16）', () => {
  let tempRoot = '';
  let previousRoot: string | undefined;

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'admin-content-order-ui-'));
    previousRoot = process.env[ROOT_ENV];
    process.env[ROOT_ENV] = tempRoot;
    for (const entry of BLOG_FIXTURE) await writeBlogEntry(tempRoot, entry);
    await writeFile(
      path.join(tempRoot, 'content', 'blog', CONTENT_ORDER_FILE_NAME),
      serializeContentOrderDoc({ order: BLOG_ORDER, pinned: [] }),
      'utf8'
    );
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env[ROOT_ENV];
    else process.env[ROOT_ENV] = previousRoot;
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('排序模式不分页，且一屏包含完整集合（版本组成员也在）', async () => {
    const pageData = await getAdminContentConsolePageData(
      new URLSearchParams('collection=blog&order=manual')
    );
    expect(pageData.filterState.isManualOrder).toBe(true);
    expect(pageData.pagination).toBeNull();
    expect(pageData.sections).toHaveLength(1);
    expect(pageData.filteredCount).toBe(4);
  });

  it('排序模式的一行 = 一个展示单元：版本组只产生一个可拖行键', async () => {
    const pageData = await getAdminContentConsolePageData(
      new URLSearchParams('collection=blog&order=manual')
    );
    const session = await loadAdminContentOrderSession('blog');
    const items = pageData.sections.flatMap((section) => section.items);
    const rows = buildAdminContentOrderRows({ items, session });

    // 4 个条目文件 → 3 个展示单元（alpha / beta 版本组 / gamma）。
    expect(items).toHaveLength(4);
    expect(rows.map((row) => row.key)).toEqual(session.order);
    expect(rows.map((row) => row.key)).toEqual(BLOG_ORDER);
    expect(rows.map((row) => row.position)).toEqual([1, 2, 3]);

    const versionGroupRow = rows.find((row) => row.key === 'versionGroup:beta');
    expect(versionGroupRow).toBeDefined();
    expect(versionGroupRow!.memberCount).toBe(2);
    // 代表条目取组内最新版；行内不出现任何类型前缀，组身份只由聚合 chip 表达，组内版本不再单独占行。
    expect(versionGroupRow!.item.id).toBe('beta-new');
    expect(versionGroupRow!.unitChip).toEqual({
      label: '2 个版本',
      title: '版本组Beta 第二版：2 个版本，整组按一个单元排序'
    });

    expect(rows.find((row) => row.key === 'slug:alpha')!.unitChip).toBeNull();
    expect(rows.find((row) => row.key === 'slug:alpha')!.memberCount).toBe(1);
    // 可拖行键唯一：组内版本不会产生第二个键。
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it('排序模式行渲染契约：整组一个可拖键、成员行没有把手；列表组头明示按版本顺序（ac-16）', async () => {
    // 验收口径（本实现的定案，不留给读者自行解释）：
    // 1) 排序模式的一行 = 一个展示单元。版本组作为整体占一行、只有「一个」可拖键
    //    （data-order-id = versionGroup:beta，代表条目取组内最新版 beta-new），
    //    拖动这一行 = 移动整组——这是 design「版本组按展示单元排序」允许的整组把手。
    // 2) 组内成员（beta-old / beta-new）不各自成行，因此不存在「成员行的把手」；
    //    这一行的组身份由标题后的聚合 chip（「2 个版本」+ sr-only 全句）表达，行内没有「版本组：」前缀。
    // 3) 普通列表里的版本组成员行走 list 模式（不传 mode），渲染复选框而不是
    //    [data-admin-order-handle]；把手只在 order / series 模式的 ContentRow 里出现。
    // 4) 「按版本顺序」明示在版本组组头（date → versionOrder），与组内不拖的口径配套。
    const pageData = await getAdminContentConsolePageData(
      new URLSearchParams('collection=blog&order=manual')
    );
    const session = await loadAdminContentOrderSession('blog');
    const items = pageData.sections.flatMap((section) => section.items);
    const rows = buildAdminContentOrderRows({ items, session });

    // 4 个条目文件里 beta 组占 2 个，但排序行只有 3 行：成员不占行 → 不会出现成员把手。
    expect(items.map((item) => item.id).sort()).toEqual(['alpha', 'beta-new', 'beta-old', 'gamma']);
    expect(rows).toHaveLength(3);
    expect(rows.filter((row) => row.key === 'versionGroup:beta')).toHaveLength(1);
    expect(rows.some((row) => row.key === 'slug:beta-old' || row.key === 'slug:beta-new')).toBe(false);
    expect(rows.find((row) => row.key === 'versionGroup:beta')!.item.id).toBe('beta-new');
    expect(rows.find((row) => row.key === 'versionGroup:beta')!.memberCount).toBe(2);

    const [contentRowSource, gripSource, indexPageSource] = await Promise.all([
      readFile(CONTENT_ROW_PATH, 'utf8'),
      readFile(GRIP_PATH, 'utf8'),
      readFile(INDEX_PAGE_PATH, 'utf8')
    ]);

    // 把手标记只在 AdminContentOrderGrip 里，而 ContentRow 唯一渲染它，
    // 且由 `showsOrderControls = !isListMode` 把关：
    // 普通列表行（版本组成员行）永远不渲染 [data-admin-order-handle]。
    expect(gripSource).toContain('data-admin-order-handle');
    expect((contentRowSource.match(/<AdminContentOrderGrip/g) ?? []).length).toBe(1);
    expect(contentRowSource).toContain('const showsOrderControls = !isListMode');
    expect(contentRowSource).toContain('showsOrderControls ? (');
    expect(contentRowSource).toContain(
      '<AdminContentOrderGrip label={gripLabel} disabled={gripDisabled} />'
    );

    // 排序模式：一行一个 ContentRow，行键 = 展示单元键 → 把手数 = 展示单元数，而非条目数。
    const orderRowsBlockStart = indexPageSource.indexOf('orderRows.map((row) => (');
    expect(orderRowsBlockStart).toBeGreaterThan(-1);
    const orderRowsBlock = indexPageSource.slice(orderRowsBlockStart, orderRowsBlockStart + 900);
    expect((orderRowsBlock.match(/<ContentRow/g) ?? []).length).toBe(1);
    expect(orderRowsBlock).toContain('mode="order"');
    expect(orderRowsBlock).toContain('orderKey={row.key}');
    expect(orderRowsBlock).toContain('unitChip={row.unitChip}');
    expect(orderRowsBlock).not.toContain('prefixLabel');
    expect(orderRowsBlock).not.toContain('metaLabel');

    // 普通列表的版本组组头：明示组内按版本顺序；成员行是 list 模式 ContentRow（无 mode）。
    const versionGroupBlockStart = indexPageSource.indexOf(
      'data-admin-content-version-group={group.versionGroup}'
    );
    expect(versionGroupBlockStart).toBeGreaterThan(-1);
    const versionGroupBlockEnd = indexPageSource.indexOf('</details>', versionGroupBlockStart);
    expect(versionGroupBlockEnd).toBeGreaterThan(versionGroupBlockStart);
    const versionGroupBlock = indexPageSource.slice(
      versionGroupBlockStart,
      versionGroupBlockEnd + '</details>'.length
    );
    // ac-15：排序依据上提到段头一次，组头不再逐组重复（字段名只在 content-copy 的 title 里）。
    expect(versionGroupBlock).not.toContain('versionOrder');
    expect(versionGroupBlock).not.toContain('admin-content-series-head__order-hint');
    expect(versionGroupBlock).toContain('class="admin-content-series-head__digest"');
    expect(versionGroupBlock).toContain('<ContentRow item={item} pinned={getRowPinned(item)} />');
    expect(versionGroupBlock).not.toContain('mode="order"');
    expect(versionGroupBlock).not.toContain('mode="series"');
  });
});

describe('admin content manual order: 真实路由 dryRun 与单文件写盘（ac-8）', () => {
  let tempRoot = '';
  let previousRoot: string | undefined;

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'admin-content-order-route-'));
    previousRoot = process.env[ROOT_ENV];
    process.env[ROOT_ENV] = tempRoot;
    for (const entry of BLOG_FIXTURE) await writeBlogEntry(tempRoot, entry);
    // 刻意不预置 `_order.json`：dry-run 若写盘就会新增这个文件，快照对比能直接抓到。
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env[ROOT_ENV];
    else process.env[ROOT_ENV] = previousRoot;
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('?dryRun=1：只算不写，content/blog/** 逐字节不变且不新增 _order.json', async () => {
    const beforeTree = await readContentBlogTree(tempRoot);
    expect(Object.keys(beforeTree).sort()).toEqual([
      'content/blog/alpha/index.md',
      'content/blog/beta-new/index.md',
      'content/blog/beta-old/index.md',
      'content/blog/gamma/index.md'
    ]);
    expect(beforeTree['content/blog/_order.json']).toBeUndefined();

    const session = await loadAdminContentOrderSession('blog');
    expect(session.order).toEqual(['slug:gamma', 'versionGroup:beta', 'slug:alpha']);

    const response = await callOrderApi(
      {
        collection: 'blog',
        operation: 'apply',
        revision: session.revision,
        pinned: [],
        order: ['versionGroup:beta', 'slug:gamma', 'slug:alpha']
      },
      '?dryRun=1'
    );

    expect(response.status).toBe(200);
    const payload = await readJson(response);
    expect(payload).toMatchObject({ ok: true, dryRun: true });
    expect(payload.result).toMatchObject({
      collection: 'blog',
      operation: 'apply',
      changed: true,
      written: ['content/blog/_order.json'],
      order: ['versionGroup:beta', 'slug:gamma', 'slug:alpha']
    });

    // dry-run 不落盘：目录里连 `_order.json` 都没有，所有文件逐字节不变。
    expect(await readContentBlogTree(tempRoot)).toEqual(beforeTree);
  });

  it('真实 apply：content/blog 下只有 _order.json 变化，其它文件逐字节不变', async () => {
    const beforeTree = await readContentBlogTree(tempRoot);
    const session = await loadAdminContentOrderSession('blog');

    const response = await callOrderApi({
      collection: 'blog',
      operation: 'apply',
      revision: session.revision,
      pinned: [],
      order: ['versionGroup:beta', 'slug:gamma', 'slug:alpha']
    });

    expect(response.status).toBe(200);
    const payload = await readJson(response);
    expect(payload).toMatchObject({ ok: true });
    expect(payload.dryRun).toBeUndefined();
    expect(payload.result).toMatchObject({
      changed: true,
      written: ['content/blog/_order.json'],
      order: ['versionGroup:beta', 'slug:gamma', 'slug:alpha']
    });

    const afterTree = await readContentBlogTree(tempRoot);
    // 文件集合只多出 `_order.json`：没有条目文件被删除，也没有新建其它文件。
    expect(Object.keys(afterTree).sort()).toEqual(
      [...Object.keys(beforeTree), 'content/blog/_order.json'].sort()
    );
    // 变化集合精确等于 [_order.json]：其它 content/blog/** 文件逐字节不变。
    const changedPaths = Object.keys(afterTree)
      .filter((filePath) => beforeTree[filePath] !== afterTree[filePath])
      .sort();
    expect(changedPaths).toEqual(['content/blog/_order.json']);
    // 逐个文件再对照一次「逐字节不变」（含版本组成员的 index.md，没有被顺手改写）。
    for (const filePath of Object.keys(beforeTree)) {
      expect(afterTree[filePath]).toBe(beforeTree[filePath]);
    }

    const saved = JSON.parse(afterTree['content/blog/_order.json']!);
    expect(saved.schema).toBe(CONTENT_ORDER_SCHEMA_VERSION);
    // 空 pinned 段按 `content-order.ts` 的序列化规则省略，不写空数组。
    expect(saved.pinned).toBeUndefined();
    expect(saved.order).toEqual(['versionGroup:beta', 'slug:gamma', 'slug:alpha']);
  });
});

describe('admin content manual order: 拖动只改键序、保存只写 _order.json（ac-8 纯函数补充）', () => {
  let tempRoot = '';
  let previousRoot: string | undefined;

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'admin-content-order-save-'));
    previousRoot = process.env[ROOT_ENV];
    process.env[ROOT_ENV] = tempRoot;
    for (const entry of BLOG_FIXTURE) await writeBlogEntry(tempRoot, entry);
    await writeFile(
      path.join(tempRoot, 'content', 'blog', CONTENT_ORDER_FILE_NAME),
      serializeContentOrderDoc({ order: BLOG_ORDER, pinned: [] }),
      'utf8'
    );
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env[ROOT_ENV];
    else process.env[ROOT_ENV] = previousRoot;
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('移动一行 → 生成新 order 表：其它键相对次序不变，内容文件逐字节不变', async () => {
    const orderPath = path.join(tempRoot, 'content', 'blog', CONTENT_ORDER_FILE_NAME);
    const beforeOrderText = await readFile(orderPath, 'utf8');
    const beforeMarkdown = await readAllMarkdownBytes(tempRoot);

    const doc = parseContentOrderDoc(beforeOrderText);
    expect(doc.issues.invalidDocument).toBe(false);
    expect(doc.order).toEqual(BLOG_ORDER);

    // 把末尾的版本组行拖到最前（排序模式的典型一次移动）。
    const movedKey = 'versionGroup:beta';
    const nextOrder = moveAdminContentOrderKey(doc.order, movedKey, 0);
    expect(nextOrder).toEqual(['versionGroup:beta', 'slug:gamma', 'slug:alpha']);

    // 只移动一个键：去掉被移动键后，其余键相对次序与保存前一致。
    expect(nextOrder.filter((key) => key !== movedKey))
      .toEqual(doc.order.filter((key) => key !== movedKey));

    // 保存路径只序列化 _order.json（客户端一次 POST，服务端单文件事务）。
    const nextText = serializeContentOrderDoc({
      schema: CONTENT_ORDER_SCHEMA_VERSION,
      pinned: doc.pinned,
      order: nextOrder
    });
    await writeFile(orderPath, nextText, 'utf8');

    const afterMarkdown = await readAllMarkdownBytes(tempRoot);
    expect(afterMarkdown).toEqual(beforeMarkdown);
    expect(await readFile(orderPath, 'utf8')).not.toBe(beforeOrderText);

    const saved = parseContentOrderDoc(await readFile(orderPath, 'utf8'));
    expect(saved.order).toEqual(['versionGroup:beta', 'slug:gamma', 'slug:alpha']);
    expect(saved.pinned).toEqual([]);
    expect(saved.updatedAt).toBeNull();
  });

  it('连续两次移动只改变被移动键的位置，其它键保持相对次序', () => {
    const first = moveAdminContentOrderKey(BLOG_ORDER, 'slug:alpha', 2);
    expect(first).toEqual(['slug:gamma', 'versionGroup:beta', 'slug:alpha']);
    const second = moveAdminContentOrderKey(first, 'versionGroup:beta', 0);
    expect(second).toEqual(['versionGroup:beta', 'slug:gamma', 'slug:alpha']);
    expect(second.filter((key) => key !== 'versionGroup:beta'))
      .toEqual(first.filter((key) => key !== 'versionGroup:beta'));
  });
});

describe('admin content manual order: 列表 / 总览的「调整顺序」入口（可发现性）', () => {
  const MANUAL_ORDER_COLLECTIONS = ['blog', 'projects'] as const;
  const NON_ORDER_COLLECTIONS = ['bits', 'devlog', 'about'] as const;

  /**
   * 用户实测：`/admin/content/` 总览页的文章段、项目段找不到排序入口，
   * 只有 `?collection=blog` 的模块头有。根因是入口门禁写死 `pageData?.mode === 'collection'`，
   * 把 overview 分段渲染整个排除了；入口本身只该由集合能力（manualOrder）决定。
   */

  it('入口 href 复用 getAdminContentOrderModeHref：blog / projects 各一条，只带 collection 与 order=manual', () => {
    for (const collection of MANUAL_ORDER_COLLECTIONS) {
      const href = getAdminContentOrderModeHref(collection);
      expect(href).toBe(`/admin/content/?collection=${collection}&order=manual`);

      const params = new URL(href, 'http://localhost:4321').searchParams;
      expect(params.get('collection')).toBe(collection);
      expect(params.get('order')).toBe('manual');
      // 排序模式内筛选 / 搜索 / 年份 / 分页全部失效，入口 URL 不得夹带列表状态。
      expect([...params.keys()].sort()).toEqual(['collection', 'order']);
    }
  });

  it('入口可见性由集合能力决定：只有 blog / projects 有手工排序载体', () => {
    for (const collection of MANUAL_ORDER_COLLECTIONS) {
      expect(getAdminContentCollectionCapability(collection).manualOrder).toBe(collection);
    }
    // bits / devlog / about 没有 `_order.json`：段头不渲染入口。
    for (const collection of NON_ORDER_COLLECTIONS) {
      expect(getAdminContentCollectionCapability(collection).manualOrder).toBeNull();
    }
  });

  it('源码契约：总览段与单集合段共用同一个段头，段头渲染「调整顺序」且覆盖 overview / collection 两种模式', async () => {
    const source = await readFile(INDEX_PAGE_PATH, 'utf8');

    // 1) 入口只有一个渲染点：总览（文章段 / 项目段）与单集合模块头都走同一个
    //    `pageData.sections.map`，所以同一个锚点必须同时服务两种视图。
    const sectionsMapStart = source.indexOf('pageData.sections.map((section) => {');
    expect(sectionsMapStart).toBeGreaterThan(-1);
    expect(source.indexOf('pageData.sections.map((section) => {', sectionsMapStart + 1)).toBe(-1);

    const orderEntryIndex = source.indexOf('data-admin-content-order-entry');
    expect(orderEntryIndex).toBeGreaterThan(sectionsMapStart);
    // 入口不重复写第二份（否则总览段与单集合段容易各自漂移）。
    expect((source.match(/data-admin-content-order-entry/g) ?? [])).toHaveLength(1);

    // 2) 入口落在段头的操作区里（标题 h3 之后、条目列表之前），不是行内或分页区。
    const moduleHeadIndex = source.lastIndexOf('class="admin-content-module__head"', orderEntryIndex);
    expect(moduleHeadIndex).toBeGreaterThan(-1);
    const moduleBodyIndex = source.indexOf('section.items.length > 0 ?', orderEntryIndex);
    expect(moduleBodyIndex).toBeGreaterThan(orderEntryIndex);
    const moduleHeadBlock = source.slice(moduleHeadIndex, moduleBodyIndex);
    expect(moduleHeadBlock).toContain('data-admin-content-order-entry');
    // 3) 文案单一来源：按钮文本与 title 都取 ADMIN_CONTENT_ORDER_COPY，不手写「调整顺序」。
    expect(moduleHeadBlock).toContain('{ADMIN_CONTENT_ORDER_COPY.entryButton}');
    expect(moduleHeadBlock).toContain('title={ADMIN_CONTENT_ORDER_COPY.entryTitle}');
    expect(moduleHeadBlock).not.toContain('>调整顺序<');

    // 4) 入口锚点：href 由段内 collection 派生（base 前缀在外层 helper 里拼），不硬编码集合。
    const anchorStart = source.lastIndexOf('<a', orderEntryIndex);
    const anchorEnd = source.indexOf('</a>', anchorStart);
    expect(anchorStart).toBeGreaterThan(moduleHeadIndex);
    expect(anchorEnd).toBeGreaterThan(orderEntryIndex);
    const entryAnchor = source.slice(anchorStart, anchorEnd + '</a>'.length);
    expect(entryAnchor).toContain('class="admin-btn admin-btn--ghost admin-btn--compact admin-content-order-entry"');
    expect(entryAnchor).toContain('href={getContentOrderEntryHref(section.collection)}');
    expect(entryAnchor).toContain('title={ADMIN_CONTENT_ORDER_COPY.entryTitle}');
    expect(entryAnchor).toContain('{ADMIN_CONTENT_ORDER_COPY.entryButton}');

    const helperStart = source.indexOf('const getContentOrderEntryHref');
    expect(helperStart).toBeGreaterThan(-1);
    const helperEnd = source.indexOf(';', helperStart);
    expect(helperEnd).toBeGreaterThan(helperStart);
    expect(source.slice(helperStart, helperEnd)).toContain('withBase(getAdminContentOrderModeHref(');

    // 5) 门禁：manualOrder 能力 + 非排序态 + overview / collection 两种分段视图。
    const gateStart = source.indexOf('const canEnterOrderMode');
    expect(gateStart).toBeGreaterThan(-1);
    const frontmatterEnd = source.indexOf('\n---\n', gateStart);
    expect(frontmatterEnd).toBeGreaterThan(gateStart);
    const gate = source.slice(gateStart, frontmatterEnd);
    expect(gate).toContain('getAdminContentCollectionCapability(collection).manualOrder');
    expect(gate).toContain('!isOrderLikeMode');
    expect(gate).toMatch(/pageData\?\.mode === 'overview'/);
    expect(gate).toMatch(/pageData\?\.mode === 'collection'/);
    // 不靠硬编码集合名单：bits / devlog / about 由能力（manualOrder: null）排除。
    for (const collection of NON_ORDER_COLLECTIONS) {
      expect(gate).not.toContain(`'${collection}'`);
    }
    expect(source).toContain('const shouldShowOrderEntry = canEnterOrderMode(section.collection);');
    // 总览与单集合共用同一段循环：总览分支只多一个标题外链，不影响入口。
    const sectionsBlockEnd = source.indexOf('pageData.pagination && pageData.pagination.totalPages');
    expect(sectionsBlockEnd).toBeGreaterThan(orderEntryIndex);
    const sectionsBlock = source.slice(sectionsMapStart, sectionsBlockEnd);
    expect(sectionsBlock).toContain("const isSectionTitleLinked = pageData.mode === 'overview';");
    expect(sectionsBlock).toContain('const shouldShowOrderEntry = canEnterOrderMode(section.collection);');

    // 6) DEV 门禁：入口只在 shouldShowContentConsole（= isDev）的 console 分支里；
    //    只读态（生产 pageData 为 null）走 AdminReadonlyNotice，不渲染任何入口。
    expect(source).toMatch(/const shouldShowContentConsole = isDev;/);
    const consoleBranchIndex = source.indexOf('shouldShowContentConsole && pageData ?');
    expect(consoleBranchIndex).toBeGreaterThan(-1);
    expect(consoleBranchIndex).toBeLessThan(orderEntryIndex);
    const readonlyNoticeIndex = source.indexOf('若需查看或编辑内容索引，请在本地运行');
    expect(readonlyNoticeIndex).toBeGreaterThan(orderEntryIndex);
  });
});
