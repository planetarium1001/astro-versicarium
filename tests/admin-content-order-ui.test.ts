// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_CONTENT_SERIES_ORDER_COPY } from '../src/lib/admin-console/content-copy';
import {
  getAdminContentOrderDragThreshold,
  getAdminContentOrderGripLabel,
  resolveAdminContentOrderDropIndex,
  resolveAdminContentOrderKeyAction
} from '../src/scripts/admin-content/order-mode-geometry';
import {
  ADMIN_CONTENT_ORDER_STATUS_STORAGE_PREFIX,
  ADMIN_CONTENT_ORDER_STATUS_VISIBLE_MS,
  ADMIN_CONTENT_SERIES_OPEN_STORAGE_KEY,
  applyAdminContentSeriesOpenState,
  buildAdminContentOrderStatusStorageKey,
  collectAdminContentSeriesOpenState,
  readAdminContentOrderStatusRecord,
  readAdminContentSeriesOpenState,
  writeAdminContentOrderStatusRecord,
  writeAdminContentSeriesOpenState,
  type AdminContentOrderStorage,
  type AdminContentSeriesOpenGroup
} from '../src/scripts/admin-content/order-mode-status';
import { initAdminContentOrderMode } from '../src/scripts/admin-content/order-mode';

/**
 * ac-15：键盘完成一次排序（Space 拾起 / ↑↓ / Home / End / Space 放下 / Esc 取消），
 * 每次移动只经**一个** live region 播报一条消息；指针阈值 6px（鼠标）/ 10px（触摸）。
 * 同时覆盖 ac-8 的保存合同：一次 POST 提交完整 pinned/order 与当前 revision。
 */

const ORDER_STATE = {
  revision: 'rev-1',
  pinned: [] as string[],
  order: ['slug:a', 'slug:b', 'slug:c'],
  dates: { 'slug:a': 300, 'slug:b': 200, 'slug:c': 100 }
};

type FixtureOptions = {
  keys?: string[];
  state?: typeof ORDER_STATE;
  mode?: 'manual' | null;
  collection?: 'blog' | 'projects';
};

const buildFixture = (options: FixtureOptions = {}): void => {
  const keys = options.keys ?? ORDER_STATE.order;
  const state = options.state ?? ORDER_STATE;
  const mode = options.mode === undefined ? 'manual' : options.mode;
  const collection = options.collection ?? 'blog';
  const titles: Record<string, string> = { 'slug:a': 'Alpha', 'slug:b': 'Beta', 'slug:c': 'Gamma' };
  const rows = keys
    .map((key, index) => `
      <li class="admin-content-item admin-content-item--order" data-admin-content-item data-admin-order-item
          data-order-id="${key}" data-order-title="${titles[key] ?? key}">
        <span class="admin-content-order-grip" role="button" tabindex="0" data-admin-order-handle
              aria-describedby="admin-order-instructions"
              aria-label="${getAdminContentOrderGripLabel({ title: titles[key] ?? key, index: index + 1, total: keys.length })}"></span>
        <span class="admin-content-order-position" data-admin-order-position aria-hidden="true">${index + 1}</span>
        <p class="admin-content-row-meta"><span data-admin-content-row-date>2026-0${index + 1}-01</span></p>
        <div class="admin-content-item__title-row">
          <span class="admin-content-row-title" data-admin-content-row-title>${titles[key] ?? key}</span>
        </div>
      </li>`)
    .join('');

  document.body.innerHTML = `
    <section
      id="root"
      data-admin-content-root
      data-admin-content-collection="${collection}"
      data-admin-order-collection="${collection}"
      data-admin-order-endpoint="/api/admin/content/order/"
      data-admin-entry-endpoint="/api/admin/content/entry/"
      data-admin-order-state='${JSON.stringify(state)}'
      ${mode === 'manual' ? 'data-admin-order-mode="manual"' : ''}
    >
      <div class="admin-content-console ${mode === 'manual' ? 'admin-content-console--manual-order' : ''}">
        <ol class="admin-content-list admin-content-order-list" data-admin-order-unit="${collection}">
          ${rows}
        </ol>
        ${
          mode === 'manual'
            ? `<div class="admin-content-order-bar" data-admin-order-bar>
                 <p data-admin-order-count>已调整 0 行</p>
                 <button type="button" data-admin-order-undo disabled>撤销</button>
                 <button type="button" data-admin-order-save disabled>保存排序</button>
                 <a data-admin-order-exit href="/admin/content/?collection=blog">返回列表</a>
                 <p data-admin-order-status data-state="idle" hidden></p>
                 <p id="admin-order-instructions" class="admin-sr-only">按空格拾起条目。</p>
               </div>`
            : ''
        }
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
    </section>`;
};

const getRoot = (): HTMLElement => document.querySelector('#root') as HTMLElement;
const getUnit = (): HTMLElement => document.querySelector('[data-admin-order-unit]') as HTMLElement;
const getKeys = (): string[] =>
  Array.from(getUnit().children).map((child) => (child as HTMLElement).getAttribute('data-order-id') ?? '');
const getPositions = (): string[] =>
  Array.from(document.querySelectorAll('[data-admin-order-position]')).map((element) => element.textContent ?? '');
const getCountText = (): string =>
  document.querySelector('[data-admin-order-count]')?.textContent ?? '';
const getStatusText = (): string =>
  document.querySelector('[data-admin-order-status]')?.textContent ?? '';
const getGrip = (index: number): HTMLElement =>
  document.querySelectorAll('[data-admin-order-handle]')[index] as HTMLElement;
const getAnnouncer = (): HTMLElement =>
  document.querySelector('[data-admin-order-announcer]') as HTMLElement;

const pressKey = (target: Element, key: string): void => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
};

const dispatchPointer = (
  target: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  init: { clientY?: number; pointerType?: string; pointerId?: number } = {}
): void => {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: 10,
    clientY: init.clientY ?? 0
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'mouse' });
  target.dispatchEvent(event);
};

describe('admin content order mode: 键盘与播报（ac-15）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('Space 拾起 → ↑ 移动 → Space 放下：DOM 位次 / 计数 / 单条播报，且不发请求', () => {
    buildFixture();
    const announcements: string[] = [];
    const fetchMock = vi.fn();
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch,
      onAnnounce: (message) => announcements.push(message)
    });

    const betaGrip = getGrip(1);
    pressKey(betaGrip, ' ');
    expect(betaGrip.getAttribute('data-admin-order-lifted')).toBe('true');

    const beforeMove = announcements.length;
    pressKey(betaGrip, 'ArrowUp');
    // 每次移动只播一条，且落在唯一的 live region 上。
    expect(announcements).toHaveLength(beforeMove + 1);
    expect(announcements[announcements.length - 1]).toBe('第 1 篇，共 3 篇');
    expect(getAnnouncer().textContent).toBe('第 1 篇，共 3 篇');
    expect(getKeys()).toEqual(['slug:b', 'slug:a', 'slug:c']);
    expect(getPositions()).toEqual(['1', '2', '3']);
    expect(getCountText()).toBe('已调整 2 行');

    pressKey(betaGrip, ' ');
    expect(getKeys()).toEqual(['slug:b', 'slug:a', 'slug:c']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Esc 取消：回到拾起时的快照并把计数归零', () => {
    buildFixture();
    const announcements: string[] = [];
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch,
      onAnnounce: (message) => announcements.push(message)
    });

    pressKey(getGrip(1), ' ');
    pressKey(getGrip(1), 'ArrowDown');
    expect(getKeys()).toEqual(['slug:a', 'slug:c', 'slug:b']);

    pressKey(getGrip(1), 'Escape');
    expect(getKeys()).toEqual(['slug:a', 'slug:b', 'slug:c']);
    expect(getPositions()).toEqual(['1', '2', '3']);
    expect(getCountText()).toBe('已调整 0 行');
    expect(announcements[announcements.length - 1]).toBe('已取消移动');
  });

  it('Home / End 到首尾，位次随之重排', () => {
    buildFixture();
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch
    });

    const gammaGrip = getGrip(2);
    pressKey(gammaGrip, ' ');
    pressKey(gammaGrip, 'Home');
    expect(getKeys()).toEqual(['slug:c', 'slug:a', 'slug:b']);
    pressKey(gammaGrip, 'End');
    expect(getKeys()).toEqual(['slug:a', 'slug:b', 'slug:c']);
  });

  it('页面里只有一个 aria-live 区域，把手 aria-label 自带「当前第 N / 共 M」', () => {
    buildFixture();
    teardown = initAdminContentOrderMode({ root: document });

    const liveRegions = document.querySelectorAll('[aria-live]');
    expect(liveRegions).toHaveLength(1);
    expect(liveRegions[0]).toBe(getAnnouncer());

    const grip = getGrip(0);
    expect(grip.getAttribute('role')).toBe('button');
    expect(grip.getAttribute('aria-label')).toContain('当前第 1 篇，共 3 篇');
    expect(grip.getAttribute('aria-describedby')).toBe('admin-order-instructions');
    expect(document.querySelector('[aria-grabbed]')).toBeNull();
    expect(document.querySelector('[aria-dropeffect]')).toBeNull();
  });
});

describe('admin content order mode: 保存 / 撤销 / 409 / 500（ac-8）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const moveBetaToTop = (): void => {
    // 按住同一个把手节点：移动后 DOM 位置变了，但节点本身仍是同一行。
    const betaGrip = getGrip(1);
    pressKey(betaGrip, ' ');
    pressKey(betaGrip, 'ArrowUp');
    pressKey(betaGrip, ' ');
  };

  const jsonResponse = (status: number, body: unknown): Response =>
    ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body
    }) as unknown as Response;

  it('保存排序只发一次 POST，body 带 collection / apply / revision / 完整 pinned+order', async () => {
    buildFixture();
    const fetchMock = vi.fn(async () => jsonResponse(200, {
      ok: true,
      result: { revision: 'rev-2', pinned: [], order: ['slug:b', 'slug:a', 'slug:c'], changed: true }
    }));
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    moveBetaToTop();
    (document.querySelector('[data-admin-order-save]') as HTMLElement).click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe('/api/admin/content/order/');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      collection: 'blog',
      operation: 'apply',
      revision: 'rev-1',
      pinned: [],
      order: ['slug:b', 'slug:a', 'slug:c']
    });

    await vi.waitFor(() => expect(getCountText()).toBe('已调整 0 行'));
    expect(JSON.parse(getRoot().getAttribute('data-admin-order-state') ?? '{}').revision).toBe('rev-2');
    expect(getStatusText()).toContain('已保存');
    // 保存后基线替换，按钮回到不可用态。
    expect((document.querySelector('[data-admin-order-save]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('撤销只重排 DOM，不发请求', () => {
    buildFixture();
    const fetchMock = vi.fn();
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    moveBetaToTop();
    (document.querySelector('[data-admin-order-undo]') as HTMLElement).click();
    expect(getKeys()).toEqual(['slug:a', 'slug:b', 'slug:c']);
    expect(getCountText()).toBe('已调整 0 行');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('409 冲突：用服务端权威顺序重排、revision 替换、计数归零', async () => {
    buildFixture();
    const fetchMock = vi.fn(async () => jsonResponse(409, {
      ok: false,
      errors: ['顺序已在其他窗口或文件中改动，已拒绝覆盖，请刷新最新顺序后重试'],
      conflict: { collection: 'blog', revision: 'rev-9', pinned: [], order: ['slug:c', 'slug:b', 'slug:a'] }
    }));
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    moveBetaToTop();
    (document.querySelector('[data-admin-order-save]') as HTMLElement).click();
    await vi.waitFor(() => expect(getCountText()).toBe('已调整 0 行'));
    expect(getKeys()).toEqual(['slug:c', 'slug:b', 'slug:a']);
    expect(JSON.parse(getRoot().getAttribute('data-admin-order-state') ?? '{}').revision).toBe('rev-9');
    expect(getStatusText()).toContain('顺序已在其他窗口或文件中改动');
  });

  it('500 失败：保留排列、计数不变、状态提示可重试', async () => {
    buildFixture();
    const fetchMock = vi.fn(async () => jsonResponse(500, {
      ok: false,
      errors: ['写入顺序文件失败，请检查本地文件权限或日志']
    }));
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    moveBetaToTop();
    (document.querySelector('[data-admin-order-save]') as HTMLElement).click();
    await vi.waitFor(() => expect(getStatusText()).toContain('可重试'));
    expect(getKeys()).toEqual(['slug:b', 'slug:a', 'slug:c']);
    expect(getCountText()).toBe('已调整 2 行');
    expect(JSON.parse(getRoot().getAttribute('data-admin-order-state') ?? '{}').revision).toBe('rev-1');
  });
});

describe('admin content order mode: 指针阈值与落点（ac-15 / ac-8）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
  });

  it('鼠标 6px / 触摸 10px 阈值，未过阈值不进入拖拽态', () => {
    expect(getAdminContentOrderDragThreshold('mouse')).toBe(6);
    expect(getAdminContentOrderDragThreshold('touch')).toBe(10);
    expect(getAdminContentOrderDragThreshold('pen')).toBe(10);
  });

  it('pointermove 未过阈值不标记拖拽，过阈值后标记，pointerup 清除', () => {
    buildFixture();
    teardown = initAdminContentOrderMode({ root: document });
    const grip = getGrip(1);

    dispatchPointer(grip, 'pointerdown', { clientY: 100 });
    dispatchPointer(grip, 'pointermove', { clientY: 103 });
    const item = grip.closest('[data-admin-order-item]') as HTMLElement;
    expect(item.getAttribute('data-admin-order-dragging')).toBeNull();

    dispatchPointer(grip, 'pointermove', { clientY: 110 });
    expect(item.getAttribute('data-admin-order-dragging')).toBe('true');
    expect(document.documentElement.getAttribute('data-admin-order-dragging')).toBe('true');

    dispatchPointer(grip, 'pointerup', { clientY: 110 });
    expect(item.getAttribute('data-admin-order-dragging')).toBeNull();
    expect(document.documentElement.getAttribute('data-admin-order-dragging')).toBeNull();
  });

  it('落点判定按行中线取插入位置', () => {
    const rows = [
      { top: 0, height: 20 },
      { top: 20, height: 20 },
      { top: 40, height: 20 }
    ];
    expect(resolveAdminContentOrderDropIndex(rows, 5)).toBe(0);
    expect(resolveAdminContentOrderDropIndex(rows, 15)).toBe(1);
    expect(resolveAdminContentOrderDropIndex(rows, 35)).toBe(2);
    expect(resolveAdminContentOrderDropIndex(rows, 100)).toBe(3);
  });

  it('键盘归约：未拾起时只有 Space/Enter/Esc 有效', () => {
    expect(resolveAdminContentOrderKeyAction({ key: ' ', lifted: false })).toBe('lift');
    expect(resolveAdminContentOrderKeyAction({ key: 'Enter', lifted: false })).toBe('lift');
    expect(resolveAdminContentOrderKeyAction({ key: ' ', lifted: true })).toBe('drop');
    expect(resolveAdminContentOrderKeyAction({ key: 'Escape', lifted: false })).toBe('cancel');
    expect(resolveAdminContentOrderKeyAction({ key: 'ArrowUp', lifted: false })).toBeNull();
    expect(resolveAdminContentOrderKeyAction({ key: 'ArrowUp', lifted: true })).toBe('move-up');
    expect(resolveAdminContentOrderKeyAction({ key: 'Home', lifted: true })).toBe('move-start');
    expect(resolveAdminContentOrderKeyAction({ key: 'End', lifted: true })).toBe('move-end');
  });
});

type SeriesDragRow = { key: string; entryId: string; seriesOrder: number; title: string };
type SeriesDragContainer = { slug: string; rows: SeriesDragRow[] };

const jsonOk = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

const renderSeriesDragRows = (rows: SeriesDragRow[]): string =>
  rows.map((row, index) => `
    <li class="admin-content-item admin-content-item--series-list" data-admin-content-item data-admin-order-item
        data-order-id="${row.key}" data-order-entry-id="${row.entryId}"
        data-order-series-order="${row.seriesOrder}" data-order-title="${row.title}">
      <span class="admin-content-order-grip" role="button" tabindex="0" data-admin-order-handle
            aria-label="${getAdminContentOrderGripLabel({ title: row.title, index: index + 1, total: rows.length })}"></span>
      <span class="admin-content-order-position" data-admin-order-position aria-hidden="true">${index + 1}</span>
      <p class="admin-content-row-meta"><span data-admin-content-row-date>2026-01-0${index + 1}</span></p>
      <div class="admin-content-item__title-row">
        <a class="admin-content-row-title" href="/admin/content/edit/?entryId=${row.entryId}"
           data-admin-content-row-title>${row.title}</a>
      </div>
      <div class="admin-content-item__actions">
        <a class="admin-btn" href="/admin/content/edit/?entryId=${row.entryId}">编辑</a>
      </div>
    </li>`).join('');

/**
 * 系列小节的显式保存控件（design.md 第 4 节的 DOM 契约）：
 * 紧跟成员 `<ol>` 之后，带 scope 属性，四个子节点齐全，初始 disabled。
 */
const renderSeriesActions = (slug: string): string => `
  <div class="admin-content-series-actions" data-admin-order-actions="series" data-admin-order-actions-scope="${slug}">
    <p class="admin-content-series-actions__status" data-admin-order-status data-state="idle" hidden></p>
    <span class="admin-content-series-actions__count" data-admin-order-count></span>
    <button type="button" class="admin-btn admin-btn--ghost admin-btn--compact" data-admin-order-undo disabled>撤销</button>
    <button type="button" class="admin-btn admin-btn--secondary admin-btn--compact" data-admin-order-save disabled>保存次序</button>
  </div>`;

const buildSeriesContainersFixture = (
  containers: SeriesDragContainer[],
  rootAttributes = '',
  { registerContainerAttr = true }: { registerContainerAttr?: boolean } = {}
): void => {
  document.body.innerHTML = `
    <section
      id="root"
      data-admin-content-root
      data-admin-content-collection="blog"
      data-admin-order-collection="blog"
      data-admin-entry-endpoint="/api/admin/content/entry/"
      data-admin-order-state='{"revision":"rev-1","pinned":[],"order":[],"dates":{}}'
      ${rootAttributes}
    >
      <div class="admin-content-console">
        ${containers.map(({ slug, rows }) => `
          <li class="admin-content-series" data-admin-content-series-group="${slug}">
            <details class="admin-content-series-details" open>
              <summary class="admin-content-series-head">
                <span class="admin-content-series-head__title">
                  <strong class="admin-content-series-head__name">${slug}</strong>
                  <code class="admin-content-series-head__series">${slug}</code>
                </span>
                <span class="admin-content-series-head__meta">
                  <span class="admin-content-series-head__count">${rows.length} 篇</span>
                  <span class="admin-content-series-head__order-hint">按阅读次序（seriesOrder）</span>
                  <span class="admin-content-series-head__dirty" data-admin-order-dirty hidden>未保存</span>
                </span>
              </summary>
              <ol
                class="admin-content-series-versions"
                data-admin-order-unit="blog"
                ${registerContainerAttr ? `data-admin-order-series-list="${slug}"` : ''}
                aria-label="${slug}系列成员"
              >${renderSeriesDragRows(rows)}</ol>
              ${renderSeriesActions(slug)}
            </details>
          </li>`).join('')}
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
      <p id="admin-order-instructions" class="admin-sr-only">按空格拾起条目。</p>
    </section>`;
};

const getSeriesContainer = (slug: string): HTMLElement =>
  (document.querySelector(`[data-admin-order-series-list="${slug}"]`)
    // 单系列视图没有容器标记，页面上只有一个可拖单元，回退到它。
    ?? document.querySelector('[data-admin-order-unit]')) as HTMLElement;
const getSeriesRows = (slug: string): HTMLElement[] =>
  Array.from(getSeriesContainer(slug).children) as HTMLElement[];
const getSeriesEntryIds = (slug: string): string[] =>
  getSeriesRows(slug).map((row) => row.getAttribute('data-order-entry-id') ?? '');
const getSeriesSeriesOrders = (slug: string): string[] =>
  getSeriesRows(slug).map((row) => row.getAttribute('data-order-series-order') ?? '');
const getSeriesPositions = (slug: string): string[] =>
  getSeriesRows(slug).map((row) => row.querySelector('[data-admin-order-position]')?.textContent ?? '');
const getSeriesGrip = (slug: string, index: number): HTMLElement =>
  getSeriesContainer(slug).querySelectorAll('[data-admin-order-handle]')[index] as HTMLElement;
const getSeriesActions = (slug: string): HTMLElement =>
  document.querySelector(`[data-admin-order-actions-scope="${slug}"]`) as HTMLElement;
const getSeriesCountText = (slug: string): string =>
  getSeriesActions(slug).querySelector('[data-admin-order-count]')?.textContent ?? '';
const getSeriesStatusText = (slug: string): string =>
  getSeriesActions(slug).querySelector('[data-admin-order-status]')?.textContent ?? '';
const getSeriesSaveButton = (slug: string): HTMLButtonElement =>
  getSeriesActions(slug).querySelector('[data-admin-order-save]') as HTMLButtonElement;
const getSeriesUndoButton = (slug: string): HTMLButtonElement =>
  getSeriesActions(slug).querySelector('[data-admin-order-undo]') as HTMLButtonElement;
const getSeriesDirtyBadge = (slug: string): HTMLElement =>
  document.querySelector(`[data-admin-content-series-group="${slug}"] [data-admin-order-dirty]`) as HTMLElement;

/** 记录一次系列保存的写盘调用：GET 读条目 revision + POST 写 frontmatter-only patch。 */
type SeriesSaveRecorder = {
  fetchMock: ReturnType<typeof vi.fn>;
  getUrls: string[];
  patches: Array<{ entryId: string; seriesOrder: number }>;
};

const createSeriesSaveRecorder = (): SeriesSaveRecorder => {
  const getUrls: string[] = [];
  const patches: Array<{ entryId: string; seriesOrder: number }> = [];
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (!init || init.method !== 'POST') {
      getUrls.push(url);
      const entryId = new URL(url, 'http://localhost').searchParams.get('entryId') ?? '';
      return jsonOk({ ok: true, payload: { revision: `rev-${entryId}`, values: { title: entryId } } });
    }
    const body = JSON.parse(String(init.body)) as {
      entryId: string;
      frontmatter: { seriesOrder: string };
    };
    patches.push({ entryId: body.entryId, seriesOrder: Number(body.frontmatter.seriesOrder) });
    return jsonOk({ ok: true });
  });
  return { fetchMock, getUrls, patches };
};

describe('admin content order mode: 列表里的多个内容系列容器（series-list 拖拽 + 显式保存）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const SERIES_A: SeriesDragContainer = {
    slug: 'series-a',
    rows: [
      { key: 'slug:a-one', entryId: 'a-one', seriesOrder: 10, title: 'A One' },
      { key: 'slug:a-two', entryId: 'a-two', seriesOrder: 20, title: 'A Two' },
      { key: 'slug:a-three', entryId: 'a-three', seriesOrder: 30, title: 'A Three' }
    ]
  };
  const SERIES_B: SeriesDragContainer = {
    slug: 'series-b',
    rows: [
      { key: 'slug:b-one', entryId: 'b-one', seriesOrder: 10, title: 'B One' },
      { key: 'slug:b-two', entryId: 'b-two', seriesOrder: 20, title: 'B Two' }
    ]
  };

  it('系列成员行标题是编辑链接时，pointerdown 落在标题上不起拖（起拖只认把手）', () => {
    buildSeriesContainersFixture([SERIES_A]);
    teardown = initAdminContentOrderMode({ root: document });

    const titleLink = getSeriesContainer('series-a')
      .querySelector('[data-admin-content-row-title]') as HTMLElement;
    // 与 ContentRow 的 SSR 一致：标题是可聚焦的编辑链接（不再是纯文本）。
    expect(titleLink.tagName).toBe('A');
    expect(titleLink.getAttribute('href')).toBe('/admin/content/edit/?entryId=a-one');

    // 按在标题上并移动超过 6px 阈值：不得进入 armed / dragging，也不改序。
    dispatchPointer(titleLink, 'pointerdown', { clientY: 100 });
    expect(document.documentElement.hasAttribute('data-admin-order-armed')).toBe(false);
    dispatchPointer(titleLink, 'pointermove', { clientY: 140 });
    expect(document.documentElement.hasAttribute('data-admin-order-dragging')).toBe(false);
    expect(document.querySelector('[data-admin-drag-ghost]')).toBeNull();
    dispatchPointer(titleLink, 'pointerup', { clientY: 140 });
    expect(getSeriesEntryIds('series-a')).toEqual(['a-one', 'a-two', 'a-three']);

    // 对照：同一条链路上把手仍然可起拖（避免用例变成恒真）。
    const grip = getSeriesGrip('series-a', 0);
    dispatchPointer(grip, 'pointerdown', { clientY: 100 });
    expect(document.documentElement.hasAttribute('data-admin-order-armed')).toBe(true);
    dispatchPointer(grip, 'pointerup', { clientY: 100 });
    expect(document.documentElement.hasAttribute('data-admin-order-armed')).toBe(false);
  });

  it('放下零请求：拖 A 系列只改本地 DOM，A 组计数/徽标/按钮转脏，B 组纹丝不动', async () => {
    const recorder = createSeriesSaveRecorder();
    buildSeriesContainersFixture([SERIES_A, SERIES_B]);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    // Space 拾起 → End 到末位 → Space 放下：A One 从第 1 篇移到第 3 篇。
    const firstGrip = getSeriesGrip('series-a', 0);
    pressKey(firstGrip, ' ');
    pressKey(firstGrip, 'End');
    expect(getSeriesEntryIds('series-a')).toEqual(['a-two', 'a-three', 'a-one']);
    pressKey(firstGrip, ' ');

    // ac-30：放下只改内存 DOM，一个请求都不发。
    expect(recorder.fetchMock).not.toHaveBeenCalled();
    expect(recorder.patches).toHaveLength(0);

    // 该组 actions 从 disabled → enabled，count/徽标给出「待保存 3 行」。
    expect(getSeriesCountText('series-a')).toBe('待保存 3 行');
    expect(getSeriesSaveButton('series-a').disabled).toBe(false);
    expect(getSeriesUndoButton('series-a').disabled).toBe(false);
    expect(getSeriesDirtyBadge('series-a').hidden).toBe(false);
    // 另一组完全不受影响（脏状态按 unit scope 计算，不串味）。
    expect(getSeriesCountText('series-b')).toBe('次序未改动');
    expect(getSeriesSaveButton('series-b').disabled).toBe(true);
    expect(getSeriesDirtyBadge('series-b').hidden).toBe(true);

    getSeriesSaveButton('series-a').click();
    await vi.waitFor(() => expect(recorder.patches).toHaveLength(3));

    // 只写 A 系列成员：整组 ×10 重编号（10/20/30），A One 从 10 变成 30。
    expect(recorder.getUrls.every((url) => /entryId=a-(one|two|three)/.test(url))).toBe(true);
    expect([...recorder.patches].sort((left, right) => left.entryId.localeCompare(right.entryId)))
      .toEqual([
        { entryId: 'a-one', seriesOrder: 30 },
        { entryId: 'a-three', seriesOrder: 20 },
        { entryId: 'a-two', seriesOrder: 10 }
      ]);

    // DOM 位次与当前 seriesOrder 一起更新，作者看到的第 N 篇就是写回的 N×10。
    expect(getSeriesPositions('series-a')).toEqual(['1', '2', '3']);
    expect(getSeriesSeriesOrders('series-a')).toEqual(['10', '20', '30']);
    expect(getSeriesGrip('series-a', 0).getAttribute('aria-label')).toContain('当前第 1 篇，共 3 篇');

    // 成功：只重置本组基线 → 该组回到干净态，状态文案来自 content-copy。
    expect(getSeriesCountText('series-a')).toBe('次序未改动');
    expect(getSeriesStatusText('series-a')).toBe('系列次序已保存，公开端顺序已更新');
    expect(getSeriesDirtyBadge('series-a').hidden).toBe(true);

    // 另一个系列完全不受影响：次序、位次、seriesOrder 都没被碰过。
    expect(getSeriesEntryIds('series-b')).toEqual(['b-one', 'b-two']);
    expect(getSeriesPositions('series-b')).toEqual(['1', '2']);
    expect(getSeriesSeriesOrders('series-b')).toEqual(['10', '20']);
  });

  it('保存 payload 只含该系列变化成员：没变的成员不发请求', async () => {
    const recorder = createSeriesSaveRecorder();
    buildSeriesContainersFixture([SERIES_A, SERIES_B]);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    // A One 与 A Two 交换：A One 10→20、A Two 20→10，A Three 仍是 30（不该被 patch）。
    const firstGrip = getSeriesGrip('series-a', 0);
    pressKey(firstGrip, ' ');
    pressKey(firstGrip, 'ArrowDown');
    expect(getSeriesEntryIds('series-a')).toEqual(['a-two', 'a-one', 'a-three']);
    pressKey(firstGrip, ' ');
    expect(recorder.patches).toHaveLength(0);

    getSeriesSaveButton('series-a').click();
    await vi.waitFor(() => expect(recorder.patches).toHaveLength(2));

    expect(recorder.getUrls).toHaveLength(2);
    expect([...recorder.patches].sort((left, right) => left.entryId.localeCompare(right.entryId)))
      .toEqual([
        { entryId: 'a-one', seriesOrder: 20 },
        { entryId: 'a-two', seriesOrder: 10 }
      ]);
    expect(recorder.patches.some((patch) => patch.entryId === 'a-three')).toBe(false);
    expect(getSeriesSeriesOrders('series-a')).toEqual(['10', '20', '30']);
  });

  it('撤销只回本组基线：A 回到基线、B 的未保存调整保留', () => {
    const recorder = createSeriesSaveRecorder();
    buildSeriesContainersFixture([SERIES_A, SERIES_B]);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    const bGrip = getSeriesGrip('series-b', 0);
    pressKey(bGrip, ' ');
    pressKey(bGrip, 'ArrowDown');
    pressKey(bGrip, ' ');
    expect(getSeriesEntryIds('series-b')).toEqual(['b-two', 'b-one']);
    expect(getSeriesCountText('series-b')).toBe('待保存 2 行');

    const aGrip = getSeriesGrip('series-a', 0);
    pressKey(aGrip, ' ');
    pressKey(aGrip, 'End');
    pressKey(aGrip, ' ');
    expect(getSeriesCountText('series-a')).toBe('待保存 3 行');

    getSeriesUndoButton('series-a').click();
    expect(getSeriesEntryIds('series-a')).toEqual(['a-one', 'a-two', 'a-three']);
    expect(getSeriesCountText('series-a')).toBe('次序未改动');
    // B 的未保存调整不能被「撤销 A」连带清掉（旧实现遍历全部单元）。
    expect(getSeriesEntryIds('series-b')).toEqual(['b-two', 'b-one']);
    expect(getSeriesCountText('series-b')).toBe('待保存 2 行');
    expect(recorder.fetchMock).not.toHaveBeenCalled();
  });

  it('回归：单系列视图（?series=，无容器标记）同样走显式保存', async () => {
    const recorder = createSeriesSaveRecorder();
    buildSeriesContainersFixture(
      [{ slug: 'theme-build-notes', rows: SERIES_A.rows }],
      'data-admin-order-series="theme-build-notes"',
      { registerContainerAttr: false }
    );
    // 单系列视图的契约：容器只有 data-admin-order-unit，没有 series-list 标记。
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    const firstGrip = getSeriesGrip('theme-build-notes', 0);
    pressKey(firstGrip, ' ');
    pressKey(firstGrip, 'End');
    pressKey(firstGrip, ' ');
    // 放下不再写盘。
    expect(recorder.patches).toHaveLength(0);

    getSeriesSaveButton('theme-build-notes').click();
    await vi.waitFor(() => expect(recorder.patches).toHaveLength(3));
    expect(recorder.patches.map((patch) => patch.entryId).sort()).toEqual(['a-one', 'a-three', 'a-two']);
  });

  it('播报按被拖容器的成员数计数：B 系列 2 篇时只说「共 2 篇」', () => {
    const announcements: string[] = [];
    buildSeriesContainersFixture([SERIES_A, SERIES_B]);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: createSeriesSaveRecorder().fetchMock as unknown as typeof fetch,
      onAnnounce: (message) => announcements.push(message)
    });

    const bGrip = getSeriesGrip('series-b', 0);
    pressKey(bGrip, ' ');

    expect(announcements[announcements.length - 1]).toContain('当前第 1 篇，共 2 篇');
    expect(getAnnouncer().textContent).toContain('共 2 篇');
  });
});

/* ---- ac-31：保存后 UI 状态跨 dev 整页重载保留（分组展开态 + 保存回执） ---- */

/** 内存版 sessionStorage：纯函数用例注入，不依赖 jsdom 的存储实现。 */
type MemoryStorage = AdminContentOrderStorage & { data: Map<string, string> };

const createMemoryStorage = (initial: Record<string, string> = {}): MemoryStorage => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    }
  };
};

const SERIES_OPEN_KEY = 'admin-content-series-open';
const SERIES_STATUS_KEY = 'admin-order-status:blog:series-a';

describe('admin content order mode: 展开态 sessionStorage 读写（ac-31）', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('合法 JSON 原样返回；坏 JSON / 非数组 / 混入非字符串项一律降级为空列表且不抛', () => {
    expect(readAdminContentSeriesOpenState(
      createMemoryStorage({ [SERIES_OPEN_KEY]: '["series-a","series-b"]' })
    )).toEqual(['series-a', 'series-b']);
    expect(readAdminContentSeriesOpenState(
      createMemoryStorage({ [SERIES_OPEN_KEY]: '{oops' })
    )).toEqual([]);
    expect(readAdminContentSeriesOpenState(
      createMemoryStorage({ [SERIES_OPEN_KEY]: '{"open":["series-a"]}' })
    )).toEqual([]);
    expect(readAdminContentSeriesOpenState(
      createMemoryStorage({ [SERIES_OPEN_KEY]: '["series-a",1,null,{"slug":"series-b"}]' })
    )).toEqual(['series-a']);
    // 没有 storage（隐私模式 / 沙箱）：同样只是空列表，不抛。
    expect(readAdminContentSeriesOpenState(null)).toEqual([]);
  });

  it('存储读写抛异常时静默降级：读返回空、写不抛', () => {
    const broken: AdminContentOrderStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      }
    };
    expect(readAdminContentSeriesOpenState(broken)).toEqual([]);
    expect(() => writeAdminContentSeriesOpenState(broken, ['series-a'])).not.toThrow();
    expect(() => writeAdminContentSeriesOpenState(null, ['series-a'])).not.toThrow();
  });

  it('应用展开态：每个 details.open 与存储一致，回读集合按 DOM 顺序', () => {
    const storage = createMemoryStorage();
    document.body.innerHTML = `
      <li data-admin-content-series-group="series-a"><details data-details="a"><summary>a</summary></details></li>
      <li data-admin-content-series-group="series-b"><details data-details="b"><summary>b</summary></details></li>
      <li data-admin-content-series-group="series-c"><details data-details="c"><summary>c</summary></details></li>`;
    const groups: AdminContentSeriesOpenGroup[] = Array.from(
      document.querySelectorAll('[data-admin-content-series-group]')
    ).map((group) => ({
      slug: group.getAttribute('data-admin-content-series-group') ?? '',
      details: group.querySelector('details')
    }));

    writeAdminContentSeriesOpenState(storage, ['series-b', 'series-c']);
    applyAdminContentSeriesOpenState(groups, readAdminContentSeriesOpenState(storage));

    expect(groups.map((group) => group.details?.open)).toEqual([false, true, true]);
    expect(collectAdminContentSeriesOpenState(groups)).toEqual(['series-b', 'series-c']);
  });
});

const STATUS_NOW = 1_700_000_000_000;

const statusRecordJson = (overrides: Record<string, unknown> = {}): string => JSON.stringify({
  scope: 'series-a',
  kind: 'success',
  message: ADMIN_CONTENT_SERIES_ORDER_COPY.saved,
  at: STATUS_NOW - 1_000,
  ...overrides
});

describe('admin content order mode: 保存回执记录（ac-31）', () => {
  it('20 秒内保留：success / error 都还原成完整记录', () => {
    expect(readAdminContentOrderStatusRecord(statusRecordJson(), STATUS_NOW)).toEqual({
      scope: 'series-a',
      kind: 'success',
      message: ADMIN_CONTENT_SERIES_ORDER_COPY.saved,
      at: STATUS_NOW - 1_000
    });
    expect(readAdminContentOrderStatusRecord(
      statusRecordJson({ kind: 'error', message: ADMIN_CONTENT_SERIES_ORDER_COPY.failure('写入失败') }),
      STATUS_NOW
    )?.kind).toBe('error');
    // TTL 边界：差 1ms 仍算新鲜。
    expect(readAdminContentOrderStatusRecord(
      statusRecordJson({ at: STATUS_NOW - 19_999 }),
      STATUS_NOW
    )).not.toBeNull();
  });

  it('超过 20 秒丢弃，不显示过期回执', () => {
    expect(readAdminContentOrderStatusRecord(
      statusRecordJson({ at: STATUS_NOW - 20_000 }),
      STATUS_NOW
    )).toBeNull();
    expect(readAdminContentOrderStatusRecord(
      statusRecordJson({ at: STATUS_NOW - 60_000 }),
      STATUS_NOW
    )).toBeNull();
  });

  it('kind 非法 / 结构不合法一律丢弃且不抛', () => {
    expect(readAdminContentOrderStatusRecord(statusRecordJson({ kind: 'loading' }), STATUS_NOW)).toBeNull();
    expect(readAdminContentOrderStatusRecord(statusRecordJson({ message: '   ' }), STATUS_NOW)).toBeNull();
    expect(readAdminContentOrderStatusRecord(statusRecordJson({ at: 'yesterday' }), STATUS_NOW)).toBeNull();
    expect(readAdminContentOrderStatusRecord('not-json', STATUS_NOW)).toBeNull();
    expect(readAdminContentOrderStatusRecord('[]', STATUS_NOW)).toBeNull();
    expect(readAdminContentOrderStatusRecord(null, STATUS_NOW)).toBeNull();
  });

  it('键是 admin-order-status:<collection>:<scope>，写入内容与记录逐字段一致', () => {
    const storage = createMemoryStorage();
    const key = buildAdminContentOrderStatusStorageKey('blog', 'series-a');
    expect(key).toBe(SERIES_STATUS_KEY);

    const record = {
      scope: 'series-a',
      kind: 'error' as const,
      message: ADMIN_CONTENT_SERIES_ORDER_COPY.failure('写入失败'),
      at: STATUS_NOW
    };
    writeAdminContentOrderStatusRecord(storage, key, record);

    const raw = storage.getItem(key);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}')).toEqual(record);
    expect(readAdminContentOrderStatusRecord(raw, STATUS_NOW)).toEqual(record);
  });
});

describe('admin content order mode: 重载后 UI 状态不丢（ac-31）', () => {
  let teardown: (() => void) | null = null;

  const RELOAD_A: SeriesDragContainer = {
    slug: 'series-a',
    rows: [
      { key: 'slug:a-one', entryId: 'a-one', seriesOrder: 10, title: 'A One' },
      { key: 'slug:a-two', entryId: 'a-two', seriesOrder: 20, title: 'A Two' },
      { key: 'slug:a-three', entryId: 'a-three', seriesOrder: 30, title: 'A Three' }
    ]
  };
  const RELOAD_B: SeriesDragContainer = {
    slug: 'series-b',
    rows: [
      { key: 'slug:b-one', entryId: 'b-one', seriesOrder: 10, title: 'B One' },
      { key: 'slug:b-two', entryId: 'b-two', seriesOrder: 20, title: 'B Two' }
    ]
  };

  const detailsOf = (slug: string): HTMLDetailsElement =>
    document.querySelector(`[data-admin-content-series-group="${slug}"] details`) as HTMLDetailsElement;
  const statusOf = (slug: string): HTMLElement =>
    getSeriesActions(slug).querySelector('[data-admin-order-status]') as HTMLElement;

  const initSeries = (): SeriesSaveRecorder => {
    const recorder = createSeriesSaveRecorder();
    teardown?.();
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });
    return recorder;
  };

  /** 模拟 Astro dev server 的整页重载：DOM 重建 + 脚本重新 init，sessionStorage 保留。 */
  const simulateReload = (): SeriesSaveRecorder => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    buildSeriesContainersFixture([RELOAD_A, RELOAD_B]);
    return initSeries();
  };

  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    window.sessionStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('展开系列 → 拖动 → 保存 → 重载：组仍展开、回执重现、组头零脏徽标', async () => {
    buildSeriesContainersFixture([RELOAD_A, RELOAD_B]);
    initSeries();

    // 首次加载没有记录：init 先把组收起来；作者手动展开 series-a。
    expect(detailsOf('series-a').open).toBe(false);
    detailsOf('series-a').open = true;
    await vi.waitFor(() => {
      expect(window.sessionStorage.getItem(SERIES_OPEN_KEY)).toContain('series-a');
    });

    const grip = getSeriesGrip('series-a', 0);
    pressKey(grip, ' ');
    pressKey(grip, 'End');
    pressKey(grip, ' ');
    getSeriesSaveButton('series-a').click();
    await vi.waitFor(() => {
      expect(statusOf('series-a').textContent).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.saved);
    });

    // 回执与展开态都进了 sessionStorage（重载后靠它们还原）。
    expect(window.sessionStorage.getItem(SERIES_STATUS_KEY)).toContain('success');
    expect(window.sessionStorage.getItem(SERIES_OPEN_KEY)).toContain('series-a');

    const reloaded = simulateReload();

    expect(detailsOf('series-a').open).toBe(true);
    // 没展开过的组保持折叠：不能因为有记录就把所有组都打开。
    expect(detailsOf('series-b').open).toBe(false);
    expect(statusOf('series-a').textContent).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.saved);
    expect(statusOf('series-a').getAttribute('data-state')).toBe('success');
    expect(statusOf('series-a').hasAttribute('hidden')).toBe(false);
    // 保存成功后的「待保存」计数与组头脏徽标在重载后仍是干净态。
    expect(getSeriesCountText('series-a')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
    expect(getSeriesDirtyBadge('series-a').hidden).toBe(true);
    expect(getSeriesSaveButton('series-a').disabled).toBe(true);
    expect(reloaded.fetchMock).not.toHaveBeenCalled();
  });

  it('组头开合即写回：开两个只记两个，再收起一个只记剩下的', async () => {
    buildSeriesContainersFixture([RELOAD_A, RELOAD_B]);
    initSeries();

    detailsOf('series-a').open = true;
    detailsOf('series-b').open = true;
    await vi.waitFor(() => {
      expect(JSON.parse(window.sessionStorage.getItem(SERIES_OPEN_KEY) ?? '[]')).toEqual([
        'series-a',
        'series-b'
      ]);
    });

    detailsOf('series-a').open = false;
    await vi.waitFor(() => {
      expect(JSON.parse(window.sessionStorage.getItem(SERIES_OPEN_KEY) ?? '[]')).toEqual(['series-b']);
    });
  });

  it('回执回放 8 秒后自动收起并清掉存储（计时器归 teardown）', () => {
    vi.useFakeTimers();
    window.sessionStorage.setItem(SERIES_STATUS_KEY, JSON.stringify({
      scope: 'series-a',
      kind: 'success',
      message: ADMIN_CONTENT_SERIES_ORDER_COPY.saved,
      at: Date.now()
    }));
    buildSeriesContainersFixture([RELOAD_A]);
    initSeries();

    expect(statusOf('series-a').textContent).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.saved);
    vi.advanceTimersByTime(7_999);
    expect(statusOf('series-a').textContent).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.saved);

    vi.advanceTimersByTime(1);
    expect(statusOf('series-a').textContent).toBe('');
    expect(statusOf('series-a').getAttribute('data-state')).toBe('idle');
    expect(statusOf('series-a').hasAttribute('hidden')).toBe(true);
    expect(window.sessionStorage.getItem(SERIES_STATUS_KEY)).toBeNull();
  });

  it('过期或不合法回执：不显示且清理存储', () => {
    window.sessionStorage.setItem(SERIES_STATUS_KEY, JSON.stringify({
      scope: 'series-a',
      kind: 'success',
      message: ADMIN_CONTENT_SERIES_ORDER_COPY.saved,
      at: Date.now() - 21_000
    }));
    window.sessionStorage.setItem('admin-order-status:blog:series-b', JSON.stringify({
      scope: 'series-b',
      kind: 'loading',
      message: '半截回执',
      at: Date.now()
    }));
    buildSeriesContainersFixture([RELOAD_A, RELOAD_B]);
    initSeries();

    expect(statusOf('series-a').textContent).toBe('');
    expect(statusOf('series-a').hasAttribute('hidden')).toBe(true);
    expect(window.sessionStorage.getItem(SERIES_STATUS_KEY)).toBeNull();
    expect(statusOf('series-b').textContent).toBe('');
    expect(window.sessionStorage.getItem('admin-order-status:blog:series-b')).toBeNull();
  });

  it('排序模式的回执按 manual scope 回放（吸底条，不是组内）', () => {
    window.sessionStorage.setItem('admin-order-status:blog:manual', JSON.stringify({
      scope: 'manual',
      kind: 'error',
      message: '顺序已在其他窗口或文件中改动，已拒绝覆盖，请刷新最新顺序后重试',
      at: Date.now()
    }));
    buildFixture();
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch
    });

    const status = document.querySelector('[data-admin-order-status]') as HTMLElement;
    expect(status.textContent).toBe('顺序已在其他窗口或文件中改动，已拒绝覆盖，请刷新最新顺序后重试');
    expect(status.getAttribute('data-state')).toBe('error');
    expect(status.hasAttribute('hidden')).toBe(false);
  });

  it('排序模式没有系列分组：展开态逻辑空转，不写存储也不报错', () => {
    buildFixture();
    expect(() => {
      teardown = initAdminContentOrderMode({
        root: document,
        fetchImpl: vi.fn() as unknown as typeof fetch
      });
    }).not.toThrow();
    expect(window.sessionStorage.getItem(SERIES_OPEN_KEY)).toBeNull();
  });
});

describe('admin content order mode: 跨重载状态的行为契约（ac-31）', () => {
  let teardown: (() => void) | null = null;

  const RELOAD_SERIES: SeriesDragContainer = {
    slug: 'series-a',
    rows: [
      { key: 'slug:a-one', entryId: 'a-one', seriesOrder: 10, title: 'A One' },
      { key: 'slug:a-two', entryId: 'a-two', seriesOrder: 20, title: 'A Two' }
    ]
  };

  const detailsOf = (slug: string): HTMLDetailsElement =>
    document.querySelector(`[data-admin-content-series-group="${slug}"] details`) as HTMLDetailsElement;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    window.sessionStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('展开态与保存回执都落在导出的 sessionStorage 键上（键名即跨重载契约）', async () => {
    // 改前这里是对 order-mode.ts 的源码文本断言；改成「用导出的键常量 + init 后的真实写入」验证行为。
    expect(ADMIN_CONTENT_SERIES_OPEN_STORAGE_KEY).toBe('admin-content-series-open');
    expect(ADMIN_CONTENT_ORDER_STATUS_STORAGE_PREFIX).toBe('admin-order-status:');
    const recorder = createSeriesSaveRecorder();
    buildSeriesContainersFixture([RELOAD_SERIES]);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    // 首次加载没有记录：init 先把组收起来；作者手动展开后立刻写回存储。
    expect(detailsOf('series-a').open).toBe(false);
    detailsOf('series-a').open = true;
    await vi.waitFor(() => {
      expect(JSON.parse(window.sessionStorage.getItem(ADMIN_CONTENT_SERIES_OPEN_STORAGE_KEY) ?? '[]'))
        .toEqual(['series-a']);
    });

    // 保存成功：回执按 admin-order-status:<collection>:<scope> 落盘（重载后回放）。
    const grip = getSeriesGrip('series-a', 0);
    pressKey(grip, ' ');
    pressKey(grip, 'End');
    pressKey(grip, ' ');
    getSeriesSaveButton('series-a').click();
    const statusKey = buildAdminContentOrderStatusStorageKey('blog', 'series-a');
    expect(statusKey).toBe(`${ADMIN_CONTENT_ORDER_STATUS_STORAGE_PREFIX}blog:series-a`);
    await vi.waitFor(() => expect(window.sessionStorage.getItem(statusKey)).not.toBeNull());
    expect(JSON.parse(window.sessionStorage.getItem(statusKey) ?? '{}')).toMatchObject({
      scope: 'series-a',
      kind: 'success',
      message: ADMIN_CONTENT_SERIES_ORDER_COPY.saved
    });
  });

  it('teardown 解绑 toggle 监听并清掉回执计时器', () => {
    vi.useFakeTimers();
    const statusKey = buildAdminContentOrderStatusStorageKey('blog', 'series-a');
    window.sessionStorage.setItem(statusKey, JSON.stringify({
      scope: 'series-a',
      kind: 'success',
      message: ADMIN_CONTENT_SERIES_ORDER_COPY.saved,
      at: Date.now()
    }));
    buildSeriesContainersFixture([RELOAD_SERIES]);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch
    });
    // 回执回放：状态条可见，并排了一个「8 秒后收起 + 清存储」的计时器。
    const status = getSeriesActions('series-a')
      .querySelector('[data-admin-order-status]') as HTMLElement;
    expect(status.textContent).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.saved);
    expect(status.hasAttribute('hidden')).toBe(false);

    const details = detailsOf('series-a');
    teardown();
    teardown = null;

    // toggle 监听已解绑：作者再展开不会写存储。
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    expect(window.sessionStorage.getItem(ADMIN_CONTENT_SERIES_OPEN_STORAGE_KEY)).toBeNull();
    // 回执计时器已清：8 秒过去存储仍留着记录（没有被孤儿计时器清掉）。
    vi.advanceTimersByTime(ADMIN_CONTENT_ORDER_STATUS_VISIBLE_MS + 1_000);
    expect(window.sessionStorage.getItem(statusKey)).not.toBeNull();
  });
});

describe('admin content order mode: 置顶与拖拽基线的隔离（ac-31 回归）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  const PIN_SERIES: SeriesDragContainer = {
    slug: 'series-a',
    rows: [
      { key: 'slug:a-one', entryId: 'a-one', seriesOrder: 10, title: 'A One' },
      { key: 'slug:a-two', entryId: 'a-two', seriesOrder: 20, title: 'A Two' },
      { key: 'slug:a-three', entryId: 'a-three', seriesOrder: 30, title: 'A Three' }
    ]
  };

  /**
   * 列表页最小夹具：`ol.admin-content-list` 里一行带行内置顶开关（`_order.json` 的展示单元），
   * 旁边是一个系列折叠带（独立 order unit）。普通列表点一次置顶会走 `applyServerState`，
   * 改前它会无条件重取全部基线，把系列容器「拖完还没保存」的基线刷成当前 DOM。
   */
  const buildPinListFixture = (): void => {
    document.body.innerHTML = `
      <section
        id="root"
        data-admin-content-root
        data-admin-content-collection="blog"
        data-admin-order-collection="blog"
        data-admin-order-endpoint="/api/admin/content/order/"
        data-admin-entry-endpoint="/api/admin/content/entry/"
        data-admin-order-state='{"revision":"rev-1","pinned":[],"order":["slug:pin"],"dates":{"slug:pin":10}}'
        data-admin-content-inline-series
      >
        <div class="admin-content-console">
          <ol class="admin-content-list">
            <li class="admin-content-item" data-admin-content-item>
              <span class="admin-content-row-title" data-admin-content-row-title>Pin</span>
              <button
                type="button"
                class="admin-content-pin-toggle"
                data-admin-content-pin
                data-order-key="slug:pin"
                data-order-title="Pin"
                aria-pressed="false"
              >置顶</button>
            </li>
          </ol>
          <li class="admin-content-series" data-admin-content-series-group="series-a">
            <details class="admin-content-series-details" open>
              <summary class="admin-content-series-head">
                <strong class="admin-content-series-head__name">series-a</strong>
                <span class="admin-content-series-head__dirty" data-admin-order-dirty hidden>未保存</span>
              </summary>
              <ol
                class="admin-content-series-versions"
                data-admin-order-unit="blog"
                data-admin-order-series-list="series-a"
              >${renderSeriesDragRows(PIN_SERIES.rows)}</ol>
              ${renderSeriesActions('series-a')}
            </details>
          </li>
        </div>
        <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
      </section>`;
  };

  it('置顶回写不覆盖系列容器的未保存基线：拖过的系列仍是「待保存」', async () => {
    buildPinListFixture();
    const fetchMock = vi.fn(async () =>
      jsonOk({
        ok: true,
        result: { revision: 'rev-2', pinned: ['slug:pin'], order: ['slug:pin'], changed: true }
      })
    );
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    // 先拖脏系列带（键盘与指针等价）：A Three → 首位。
    const grip = getSeriesGrip('series-a', 2);
    pressKey(grip, ' ');
    pressKey(grip, 'Home');
    pressKey(grip, ' ');
    expect(getSeriesEntryIds('series-a')).toEqual(['a-three', 'a-one', 'a-two']);
    expect(getSeriesCountText('series-a')).toBe('待保存 3 行');
    expect(getSeriesSaveButton('series-a').disabled).toBe(false);

    // 点行内置顶：走 applyServerState（revision / pinned 回写），只重取 `_order.json` 单元的基线。
    const pinButton = document.querySelector('[data-admin-content-pin]') as HTMLButtonElement;
    pinButton.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(pinButton.getAttribute('aria-pressed')).toBe('true'));

    // 系列容器的脏态与次序不被置顶回写刷掉。
    expect(getSeriesCountText('series-a')).toBe('待保存 3 行');
    expect(getSeriesSaveButton('series-a').disabled).toBe(false);
    expect(getSeriesUndoButton('series-a').disabled).toBe(false);
    expect(getSeriesDirtyBadge('series-a').hidden).toBe(false);
    expect(getSeriesEntryIds('series-a')).toEqual(['a-three', 'a-one', 'a-two']);
  });

  it('回写权威顺序时同步行内「置顶」chip（排序模式没有行内开关按钮）', async () => {
    buildFixture();
    // 行内「置顶」视觉标记：排序模式的 SSR 与客户端都写同一个属性 / 同一枚 chip。
    for (const row of Array.from(document.querySelectorAll('[data-admin-order-item]'))) {
      const chip = document.createElement('span');
      chip.setAttribute('data-admin-content-row-pin', '');
      chip.hidden = true;
      row.appendChild(chip);
    }
    const fetchMock = vi.fn(async () =>
      jsonOk({
        ok: true,
        result: { revision: 'rev-2', pinned: ['slug:b'], order: ['slug:a', 'slug:c'] }
      })
    );
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    const grip = getGrip(1);
    pressKey(grip, ' ');
    pressKey(grip, 'ArrowUp');
    pressKey(grip, ' ');
    const saveButton = document.querySelector('[data-admin-order-save]') as HTMLButtonElement;
    saveButton.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const chipOf = (key: string): HTMLElement => document.querySelector(
      `[data-order-id="${key}"] [data-admin-content-row-pin]`
    ) as HTMLElement;
    await vi.waitFor(() => expect(chipOf('slug:b').hidden).toBe(false));
    expect(document.querySelector('[data-order-id="slug:b"]')?.getAttribute('data-order-pinned')).toBe('true');
    expect(chipOf('slug:a').hidden).toBe(true);
    expect(chipOf('slug:c').hidden).toBe(true);
  });

  it('指针拖拽中按 Esc 可取消，失焦 / 切走标签页有兜底', () => {
    buildFixture();
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch
    });
    const unit = getUnit();
    const isDragging = (): boolean => document.documentElement.hasAttribute('data-admin-order-dragging');
    const ghost = (): Element | null => document.querySelector('[data-admin-drag-ghost]');
    /** 按下把手 + 过 6px 阈值：进入 dragging（ghost 存在、原行占位）。 */
    const startDrag = (): void => {
      dispatchPointer(getGrip(0), 'pointerdown');
      dispatchPointer(window, 'pointermove', { clientY: 80 });
      expect(isDragging()).toBe(true);
      expect(ghost()).not.toBeNull();
    };

    // Esc：拖动中取消（否则 ghost / 占位 / 全局禁选会一直挂到下一次点击）。
    startDrag();
    pressKey(unit, 'Escape');
    expect(isDragging()).toBe(false);
    expect(ghost()).toBeNull();

    // window blur：拖拽中失去焦点时 pointerup 可能永远不回来。
    startDrag();
    window.dispatchEvent(new Event('blur'));
    expect(isDragging()).toBe(false);
    expect(ghost()).toBeNull();

    // visibilitychange：切走标签页同样兜底取消。
    startDrag();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(isDragging()).toBe(false);
    expect(ghost()).toBeNull();
  });
});

/* ---- ac-12 / ac-13：三个系列折叠带同时脏 → 每组各自的保存 / 撤销互不影响 ---- */
describe('admin content order mode: 3 个系列带逐个保存 / 撤销（ac-12 / ac-13）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const SERIES_SET: SeriesDragContainer[] = [
    {
      slug: 'series-a',
      rows: [
        { key: 'slug:a-one', entryId: 'a-one', seriesOrder: 10, title: 'A One' },
        { key: 'slug:a-two', entryId: 'a-two', seriesOrder: 20, title: 'A Two' },
        { key: 'slug:a-three', entryId: 'a-three', seriesOrder: 30, title: 'A Three' }
      ]
    },
    {
      slug: 'series-b',
      rows: [
        { key: 'slug:b-one', entryId: 'b-one', seriesOrder: 10, title: 'B One' },
        { key: 'slug:b-two', entryId: 'b-two', seriesOrder: 20, title: 'B Two' }
      ]
    },
    {
      slug: 'series-c',
      rows: [
        { key: 'slug:c-one', entryId: 'c-one', seriesOrder: 10, title: 'C One' },
        { key: 'slug:c-two', entryId: 'c-two', seriesOrder: 20, title: 'C Two' }
      ]
    }
  ];

  const moveDown = (slug: string): void => {
    const grip = getSeriesGrip(slug, 0);
    pressKey(grip, ' ');
    pressKey(grip, 'ArrowDown');
    pressKey(grip, ' ');
  };

  it('三组同时变脏：逐个保存只 PATCH 本组成员，其它组仍是「待保存」且次序不变', async () => {
    const recorder = createSeriesSaveRecorder();
    buildSeriesContainersFixture(SERIES_SET);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    for (const container of SERIES_SET) moveDown(container.slug);
    for (const container of SERIES_SET) {
      expect(getSeriesCountText(container.slug)).toBe('待保存 2 行');
      expect(getSeriesSaveButton(container.slug).disabled).toBe(false);
      expect(getSeriesUndoButton(container.slug).disabled).toBe(false);
      expect(getSeriesDirtyBadge(container.slug).hidden).toBe(false);
    }
    // 放下只改 DOM：三组共 0 个请求。
    expect(recorder.fetchMock).not.toHaveBeenCalled();

    getSeriesSaveButton('series-a').click();
    await vi.waitFor(() => expect(recorder.patches).toHaveLength(2));
    // 只写 A 组的两个成员，位次按 ×10 重编号。
    expect(recorder.patches.map((patch) => patch.entryId).sort()).toEqual(['a-one', 'a-two']);
    expect(recorder.patches.map((patch) => patch.seriesOrder).sort((left, right) => left - right)).toEqual([10, 20]);
    expect(getSeriesCountText('series-a')).toBe('次序未改动');
    expect(getSeriesSaveButton('series-a').disabled).toBe(true);
    // 其它两组仍是待保存，次序也没被 A 的保存覆盖。
    expect(getSeriesCountText('series-b')).toBe('待保存 2 行');
    expect(getSeriesCountText('series-c')).toBe('待保存 2 行');
    expect(getSeriesEntryIds('series-b')).toEqual(['b-two', 'b-one']);
    expect(getSeriesEntryIds('series-c')).toEqual(['c-two', 'c-one']);

    getSeriesSaveButton('series-b').click();
    await vi.waitFor(() => expect(recorder.patches).toHaveLength(4));
    expect(recorder.patches.slice(2).map((patch) => patch.entryId).sort()).toEqual(['b-one', 'b-two']);
    expect(getSeriesCountText('series-b')).toBe('次序未改动');
    expect(getSeriesCountText('series-c')).toBe('待保存 2 行');

    // 撤销 C 只回自己：零请求、A/B 已保存的状态不受影响。
    getSeriesUndoButton('series-c').click();
    expect(getSeriesEntryIds('series-c')).toEqual(['c-one', 'c-two']);
    expect(getSeriesCountText('series-c')).toBe('次序未改动');
    expect(getSeriesCountText('series-a')).toBe('次序未改动');
    expect(getSeriesCountText('series-b')).toBe('次序未改动');
    expect(recorder.patches).toHaveLength(4);
  });
});

/**
 * 组件 ↔ 引擎的锚点契约：`AdminSeriesBand.astro` 产出的 DOM 必须正好是
 * `order-mode.ts` 读取的那几个属性名。改名（任一方向）都会让「展开区能拖但保存不可达」静默回归。
 *
 * 改前这里逐字读取两个源文件；改成「与 Band 模板同构的行为夹具」：夹具复刻组件模板的
 * 全部锚点（一个系列一个 order unit、actions 在 `</details>` 之外、脏徽标在组头），
 * 再断言引擎只按这些锚点工作（按 scope 命中控件、只保存本组、基线按 unit 分桶）。
 */
describe('admin content order mode: 折叠带 DOM 与引擎锚点（ac-12 / ac-13）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const BAND_SET: SeriesDragContainer[] = [
    {
      slug: 'admin-ux-demo',
      rows: [
        { key: 'slug:demo-3', entryId: 'demo-3', seriesOrder: 10, title: 'Demo 3' },
        { key: 'slug:demo-2', entryId: 'demo-2', seriesOrder: 20, title: 'Demo 2' },
        { key: 'slug:demo-1', entryId: 'demo-1', seriesOrder: 30, title: 'Demo 1' }
      ]
    },
    {
      slug: 'performance',
      rows: [
        { key: 'slug:perf-1', entryId: 'perf-1', seriesOrder: 10, title: 'Perf 1' },
        { key: 'slug:perf-2', entryId: 'perf-2', seriesOrder: 20, title: 'Perf 2' }
      ]
    }
  ];

  /** 与 `AdminSeriesBand.astro` 同构：actions 块是 `</details>` 之后的兄弟节点。 */
  const buildBandFixture = (): void => {
    document.body.innerHTML = `
      <section
        id="root"
        data-admin-content-root
        data-admin-content-collection="blog"
        data-admin-order-collection="blog"
        data-admin-entry-endpoint="/api/admin/content/entry/"
        data-admin-order-state='{"revision":"rev-1","pinned":[],"order":[],"dates":{}}'
        data-admin-content-inline-series
      >
        <div class="admin-content-console">
          ${BAND_SET.map(({ slug, rows }) => `
            <li class="admin-content-series admin-content-series--band" data-admin-content-series-group="${slug}">
              <details class="admin-content-series-details">
                <summary class="admin-content-series-head admin-content-series-head--band">
                  <strong class="admin-content-series-head__name">${slug}</strong>
                  <span class="admin-content-series-head__dirty" data-admin-order-dirty hidden>未保存</span>
                </summary>
                <ol
                  class="admin-content-series-versions admin-content-order-list"
                  data-admin-order-unit="series:${slug}"
                  data-admin-order-series-list="${slug}"
                >${renderSeriesDragRows(rows)}</ol>
              </details>
              <div
                class="admin-content-series-actions"
                hidden
                data-admin-order-actions="series"
                data-admin-order-actions-scope="${slug}"
              >
                <p class="admin-content-series-actions__status" data-admin-order-status data-state="idle" hidden></p>
                <span class="admin-content-series-actions__count" data-admin-order-count></span>
                <button type="button" class="admin-btn" data-admin-order-undo disabled>撤销</button>
                <button type="button" class="admin-btn" data-admin-order-save disabled>保存次序</button>
              </div>
            </li>`).join('')}
        </div>
        <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
      </section>`;
  };

  it('每个系列带恰好一个 order unit，actions 在折叠壳外也按 scope 命中本组', async () => {
    const recorder = createSeriesSaveRecorder();
    buildBandFixture();
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    // 一个系列带 = 一个 order unit；行数就是本组成员数（不多渲染一份）。
    expect(document.querySelectorAll('[data-admin-order-unit]')).toHaveLength(2);
    expect(getSeriesRows('admin-ux-demo')).toHaveLength(3);
    expect(getSeriesRows('performance')).toHaveLength(2);
    // 组头脏徽标在同一组容器里，初始隐藏。
    expect(getSeriesDirtyBadge('admin-ux-demo').hidden).toBe(true);

    // 拖 A 组首行到末位：只改 A 的 DOM 与脏态，B 组纹丝不动。
    const gripA = getSeriesGrip('admin-ux-demo', 0);
    pressKey(gripA, ' ');
    pressKey(gripA, 'End');
    pressKey(gripA, ' ');
    expect(getSeriesEntryIds('admin-ux-demo')).toEqual(['demo-2', 'demo-1', 'demo-3']);
    expect(getSeriesDirtyBadge('admin-ux-demo').hidden).toBe(false);
    expect(getSeriesDirtyBadge('performance').hidden).toBe(true);
    expect(recorder.fetchMock).not.toHaveBeenCalled();

    // actions 在 `<details>` 之外：仍按 scope 命中本组（不会串到隔壁组）。
    getSeriesSaveButton('admin-ux-demo').click();
    await vi.waitFor(() => expect(recorder.patches).toHaveLength(3));
    expect(recorder.patches.map((patch) => patch.entryId).sort()).toEqual(['demo-1', 'demo-2', 'demo-3']);
    expect(getSeriesCountText('admin-ux-demo')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
    expect(getSeriesDirtyBadge('admin-ux-demo').hidden).toBe(true);
  });

  it('基线按 unit key 分桶：保存一组只重取该组基线，另一组的未保存调整保留', async () => {
    const recorder = createSeriesSaveRecorder();
    buildBandFixture();
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    // 两组都拖脏（各拖一步）。
    const gripA = getSeriesGrip('admin-ux-demo', 0);
    pressKey(gripA, ' ');
    pressKey(gripA, 'ArrowDown');
    pressKey(gripA, ' ');
    const gripB = getSeriesGrip('performance', 0);
    pressKey(gripB, ' ');
    pressKey(gripB, 'ArrowDown');
    pressKey(gripB, ' ');
    expect(getSeriesCountText('admin-ux-demo')).toBe('待保存 2 行');
    expect(getSeriesCountText('performance')).toBe('待保存 2 行');

    // 保存 A：只 PATCH A 里目标值真的变了的成员（首行下移一位 = 2 个成员换值），
    // A 归零、B 仍然「待保存」且次序不变。
    getSeriesSaveButton('admin-ux-demo').click();
    await vi.waitFor(() => expect(recorder.patches).toHaveLength(2));
    expect(getSeriesCountText('admin-ux-demo')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
    expect(getSeriesSaveButton('admin-ux-demo').disabled).toBe(true);
    expect(getSeriesCountText('performance')).toBe('待保存 2 行');
    expect(getSeriesSaveButton('performance').disabled).toBe(false);
    expect(getSeriesEntryIds('performance')).toEqual(['perf-2', 'perf-1']);

    // 撤销 B 只回自己的基线（不连带 A 的已保存状态）。
    getSeriesUndoButton('performance').click();
    expect(getSeriesEntryIds('performance')).toEqual(['perf-1', 'perf-2']);
    expect(getSeriesCountText('performance')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
    expect(recorder.patches).toHaveLength(2);
  });
});
