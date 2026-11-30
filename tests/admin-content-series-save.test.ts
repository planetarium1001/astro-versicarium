// @vitest-environment jsdom
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_CONTENT_SERIES_ORDER_COPY } from '../src/lib/admin-console/content-copy';
import {
  getAdminContentOrderGripLabel,
  resolveAdminContentOrderActionsScope
} from '../src/scripts/admin-content/order-mode-geometry';
import {
  buildAdminContentSeriesSavePlan,
  computeAdminContentSeriesDirty
} from '../src/scripts/admin-content/order-mode-requests';
import { initAdminContentOrderMode } from '../src/scripts/admin-content/order-mode';

/**
 * 拆分后的引擎是同目录的一组模块：源码级契约（端点边界 / 负向断言）按目录拼接读取，
 * 覆盖与原单文件等价且更宽（任一子模块出现禁止片段都会让断言失败）。
 */
const readOrderModeSources = async (): Promise<string> => {
  const dir = path.resolve('src/scripts/admin-content');
  const names = (await readdir(dir))
    .filter((name) => /^order-mode.*\.ts$/u.test(name))
    .sort();
  const parts = await Promise.all(names.map((name) => readFile(path.join(dir, name), 'utf8')));
  return parts.join('\n');
};


/**
 * ac-30 / ac-31：内容系列的次序改**显式保存**。
 *
 * 契约（design.md 第 4 节）：
 * - 每个系列 `<ol data-admin-order-series-list>` 之后紧跟一块
 *   `[data-admin-order-actions][data-admin-order-actions-scope="<slug>"]`，控件**按 unit scope 解析**；
 * - 拖动 / 放下只改本地 DOM → 该组 actions 从 disabled 变 enabled、count 显示「待保存 N 行」、组头脏徽标出现；
 * - 点「保存次序」只 PATCH 次序确有变化的成员；成功只重置**本组**基线（旧实现全量 captureBaseline 会串味）；
 * - 失败整组回到**保存前快照**（不是页面初始基线），文案走 `ADMIN_CONTENT_SERIES_ORDER_COPY.failure`；
 * - `applyServerState` 在目标顺序与当前 DOM 一致时零 DOM 写入（保存后不抖动的根因）。
 */

type Row = { entryId: string; seriesOrder: number; title: string };
type Group = { slug: string; name: string; rows: Row[] };

const rowsOf = (prefix: string, count: number): Row[] =>
  Array.from({ length: count }, (_, index) => ({
    entryId: `${prefix}-${index + 1}`,
    seriesOrder: (index + 1) * 10,
    title: `${prefix.toUpperCase()} ${index + 1}`
  }));

const renderActions = (slug: string): string => `
  <div class="admin-content-series-actions" data-admin-order-actions="series" data-admin-order-actions-scope="${slug}">
    <p class="admin-content-series-actions__status" data-admin-order-status data-state="idle" hidden>${ADMIN_CONTENT_SERIES_ORDER_COPY.saving}</p>
    <span class="admin-content-series-actions__count" data-admin-order-count></span>
    <button type="button" class="admin-btn admin-btn--ghost admin-btn--compact" data-admin-order-undo disabled>${ADMIN_CONTENT_SERIES_ORDER_COPY.undo}</button>
    <button type="button" class="admin-btn admin-btn--secondary admin-btn--compact" data-admin-order-save disabled>${ADMIN_CONTENT_SERIES_ORDER_COPY.save}</button>
  </div>`;

const renderRows = (slug: string, rows: Row[]): string =>
  rows.map((row, index) => `
    <li class="admin-content-item admin-content-item--series-list" data-admin-content-item data-admin-order-item
        data-order-id="${slug}/${row.entryId}" data-order-entry-id="${row.entryId}"
        data-order-series-order="${row.seriesOrder}" data-order-title="${row.title}">
      <span class="admin-content-order-grip" role="button" tabindex="0" data-admin-order-handle
            aria-label="${getAdminContentOrderGripLabel({ title: row.title, index: index + 1, total: rows.length })}"></span>
      <span class="admin-content-order-position" data-admin-order-position aria-hidden="true">${index + 1}</span>
      <div class="admin-content-item__title-row">
        <span class="admin-content-row-title" data-admin-content-row-title>${row.title}</span>
      </div>
    </li>`).join('');

const buildListFixture = (groups: Group[]): void => {
  document.body.innerHTML = `
    <section
      id="root"
      data-admin-content-root
      data-admin-content-collection="blog"
      data-admin-order-collection="blog"
      data-admin-order-endpoint="/api/admin/content/order/"
      data-admin-entry-endpoint="/api/admin/content/entry/"
      data-admin-order-state='{"revision":"rev-1","pinned":[],"order":[],"dates":{}}'
    >
      <div class="admin-content-console">
        ${groups.map((group) => `
          <li class="admin-content-series" data-admin-content-series-group="${group.slug}">
            <details class="admin-content-series-details" open>
              <summary class="admin-content-series-head">
                <span class="admin-content-series-head__title">
                  <strong class="admin-content-series-head__name">${group.name}</strong>
                  <code class="admin-content-series-head__series">${group.slug}</code>
                </span>
                <span class="admin-content-series-head__meta">
                  <span class="admin-content-series-head__count">${group.rows.length} 篇</span>
                  <span class="admin-content-series-head__dirty" data-admin-order-dirty hidden>${ADMIN_CONTENT_SERIES_ORDER_COPY.unsavedBadge}</span>
                </span>
              </summary>
              <ol
                class="admin-content-series-versions"
                data-admin-order-unit="blog"
                data-admin-order-series-list="${group.slug}"
                aria-label="${group.name}系列成员"
              >${renderRows(group.slug, group.rows)}</ol>
              ${renderActions(group.slug)}
            </details>
          </li>`).join('')}
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
    </section>`;
};

/** 排序模式夹具（`_order.json`）：验证 applyServerState 的去抖动。 */
const buildManualFixture = (): void => {
  const keys = ['slug:a', 'slug:b', 'slug:c'];
  const titles: Record<string, string> = { 'slug:a': 'Alpha', 'slug:b': 'Beta', 'slug:c': 'Gamma' };
  document.body.innerHTML = `
    <section
      id="root"
      data-admin-content-root
      data-admin-content-collection="blog"
      data-admin-order-collection="blog"
      data-admin-order-endpoint="/api/admin/content/order/"
      data-admin-order-mode="manual"
      data-admin-order-state='{"revision":"rev-1","pinned":[],"order":["slug:a","slug:b","slug:c"],"dates":{}}'
    >
      <ol class="admin-content-list admin-content-order-list" data-admin-order-unit="blog">
        ${keys.map((key, index) => `
          <li class="admin-content-item admin-content-item--order" data-admin-content-item data-admin-order-item
              data-order-id="${key}" data-order-title="${titles[key]}" data-order-pinned="false">
            <span class="admin-content-order-grip" role="button" tabindex="0" data-admin-order-handle
                  aria-label="${getAdminContentOrderGripLabel({ title: titles[key]!, index: index + 1, total: keys.length })}"></span>
            <span class="admin-content-order-position" data-admin-order-position aria-hidden="true">${index + 1}</span>
            <div class="admin-content-item__title-row">
              <span class="admin-content-row-title" data-admin-content-row-title>${titles[key]}</span>
            </div>
          </li>`).join('')}
      </ol>
      <div class="admin-content-order-bar" data-admin-order-bar>
        <p data-admin-order-count>已调整 0 行</p>
        <button type="button" data-admin-order-undo disabled>撤销</button>
        <button type="button" data-admin-order-save disabled>保存排序</button>
        <p data-admin-order-status data-state="idle" hidden></p>
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
    </section>`;
};

const jsonOk = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
const jsonFail = (status: number, body: unknown): Response =>
  ({ ok: false, status, json: async () => body }) as unknown as Response;

type SaveRecorderOptions = {
  /** 第几次 PATCH 失败（1-based）；不传 = 全部成功。 */
  failAtPatch?: number;
};

type SaveRecorder = {
  fetchMock: ReturnType<typeof vi.fn>;
  getEntryIds: string[];
  patches: Array<{ entryId: string; seriesOrder: number }>;
};

const createSaveRecorder = (options: SaveRecorderOptions = {}): SaveRecorder => {
  const getEntryIds: string[] = [];
  const patches: Array<{ entryId: string; seriesOrder: number }> = [];
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (!init || init.method !== 'POST') {
      const entryId = new URL(url, 'http://localhost').searchParams.get('entryId') ?? '';
      getEntryIds.push(entryId);
      return jsonOk({ ok: true, payload: { revision: `rev-${entryId}`, values: { title: entryId } } });
    }
    const body = JSON.parse(String(init.body)) as {
      entryId: string;
      frontmatter: { seriesOrder: string };
    };
    if (options.failAtPatch !== undefined && patches.length + 1 === options.failAtPatch) {
      return jsonFail(500, { ok: false, errors: ['写入失败，请重试'] });
    }
    patches.push({ entryId: body.entryId, seriesOrder: Number(body.frontmatter.seriesOrder) });
    return jsonOk({ ok: true });
  });
  return { fetchMock, getEntryIds, patches };
};

const getGroupContainer = (slug: string): HTMLElement =>
  document.querySelector(`[data-admin-content-series-group="${slug}"]`) as HTMLElement;
const getUnit = (slug: string): HTMLElement =>
  getGroupContainer(slug).querySelector('[data-admin-order-unit]') as HTMLElement;
const getActions = (slug: string): HTMLElement =>
  getGroupContainer(slug).querySelector('[data-admin-order-actions]') as HTMLElement;
const getEntryIds = (slug: string): string[] =>
  (Array.from(getUnit(slug).children) as HTMLElement[])
    .map((row) => row.getAttribute('data-order-entry-id') ?? '');
const getSeriesOrders = (slug: string): string[] =>
  (Array.from(getUnit(slug).children) as HTMLElement[])
    .map((row) => row.getAttribute('data-order-series-order') ?? '');
const getCountText = (slug: string): string =>
  getActions(slug).querySelector('[data-admin-order-count]')?.textContent ?? '';
const getStatusText = (slug: string): string =>
  getActions(slug).querySelector('[data-admin-order-status]')?.textContent ?? '';
const getStatusState = (slug: string): string | null =>
  getActions(slug).querySelector('[data-admin-order-status]')?.getAttribute('data-state') ?? null;
const getBadge = (slug: string): HTMLElement =>
  getGroupContainer(slug).querySelector('[data-admin-order-dirty]') as HTMLElement;
const getSaveButton = (slug: string): HTMLButtonElement =>
  getActions(slug).querySelector('[data-admin-order-save]') as HTMLButtonElement;
const getUndoButton = (slug: string): HTMLButtonElement =>
  getActions(slug).querySelector('[data-admin-order-undo]') as HTMLButtonElement;
const getGrip = (slug: string, index: number): HTMLElement =>
  getUnit(slug).querySelectorAll('[data-admin-order-handle]')[index] as HTMLElement;

const pressKey = (target: Element, key: string): void => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
};

/** 键盘：拾起第 index 行 → End/ArrowDown 移动 → 放下。 */
const moveRow = (slug: string, index: number, key: 'End' | 'ArrowDown' | 'Home'): void => {
  const grip = getGrip(slug, index);
  pressKey(grip, ' ');
  pressKey(grip, key);
  pressKey(grip, ' ');
};

const SERIES_A: Group = { slug: 'series-a', name: '系列甲', rows: rowsOf('a', 3) };
const SERIES_B: Group = { slug: 'series-b', name: '系列乙', rows: rowsOf('b', 2) };

describe('admin content series save: 纯函数（ac-30 / ac-31）', () => {
  it('保存计划：×10 按 DOM 位次赋值，changed 只含值真的变了的成员', () => {
    // DOM 次序 b,a,c：b 当前 20 → 目标 10，a 当前 10 → 目标 20，c 30 不变。
    const plan = buildAdminContentSeriesSavePlan({
      members: [
        { entryId: 'b', seriesOrder: 20 },
        { entryId: 'a', seriesOrder: 10 },
        { entryId: 'c', seriesOrder: 30 }
      ],
      keys: ['b', 'a', 'c'],
      baseline: ['a', 'b', 'c']
    });

    expect(plan.values).toEqual([
      { entryId: 'b', seriesOrder: 10 },
      { entryId: 'a', seriesOrder: 20 },
      { entryId: 'c', seriesOrder: 30 }
    ]);
    expect(plan.changed).toEqual([
      { entryId: 'b', seriesOrder: 10 },
      { entryId: 'a', seriesOrder: 20 }
    ]);
    expect(plan.changedCount).toBe(2);
    expect(plan.total).toBe(3);
    // 与基线相比有 2 行的位次变了。
    expect(plan.dirty).toBe(2);
  });

  it('保存计划：次序没变 → dirty 0 / changed 0（点保存不该发请求）', () => {
    const plan = buildAdminContentSeriesSavePlan({
      members: [
        { entryId: 'a', seriesOrder: 10 },
        { entryId: 'b', seriesOrder: 20 }
      ],
      keys: ['a', 'b'],
      baseline: ['a', 'b']
    });
    expect(plan.dirty).toBe(0);
    expect(plan.changedCount).toBe(0);
  });

  it('保存计划：缺 seriesOrder / 非 10 倍的旧值同样被规范成 10/20/30', () => {
    const plan = buildAdminContentSeriesSavePlan({
      members: [
        { entryId: 'a', seriesOrder: null },
        { entryId: 'b', seriesOrder: 7 },
        { entryId: 'c', seriesOrder: 7 }
      ]
    });
    expect(plan.values).toEqual([
      { entryId: 'a', seriesOrder: 10 },
      { entryId: 'b', seriesOrder: 20 },
      { entryId: 'c', seriesOrder: 30 }
    ]);
    // 没有键序基线时 dirty 退化为「要 patch 的成员数」。
    expect(plan.dirty).toBe(3);
  });

  it('脏行数：逐位比较，成员增删也计入', () => {
    expect(computeAdminContentSeriesDirty({
      baseline: ['a', 'b', 'c'],
      current: ['b', 'a', 'c']
    })).toBe(2);
    expect(computeAdminContentSeriesDirty({
      baseline: ['a', 'b', 'c'],
      current: ['a', 'b', 'c']
    })).toBe(0);
    expect(computeAdminContentSeriesDirty({
      baseline: ['a', 'b', 'c'],
      current: ['a', 'b']
    })).toBe(1);
    expect(computeAdminContentSeriesDirty({
      baseline: [],
      current: ['a']
    })).toBe(1);
  });
});

describe('admin content series save: actions 控件按 unit scope 解析（R6）', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('多组并存时每组解析到自己那一块，绝不复用全局单例', () => {
    buildListFixture([SERIES_A, SERIES_B]);
    const unitA = getUnit('series-a');
    const unitB = getUnit('series-b');

    expect(resolveAdminContentOrderActionsScope(unitA, 'series-a')).toBe(getActions('series-a'));
    expect(resolveAdminContentOrderActionsScope(unitB, 'series-b')).toBe(getActions('series-b'));
    // 传错 scope 也只会回落到自己容器里的那一块（不串到隔壁系列）。
    expect(resolveAdminContentOrderActionsScope(unitA, 'series-b')).toBe(getActions('series-a'));
  });

  it('状态提示不是 live region：全页仍只有一个 [aria-live]（ac-15 回归）', () => {
    buildListFixture([SERIES_A, SERIES_B]);
    const status = getActions('series-a').querySelector('[data-admin-order-status]') as HTMLElement;
    expect(status.hasAttribute('aria-live')).toBe(false);
    expect(status.getAttribute('role')).toBeNull();
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1);
    expect(document.querySelector('[aria-live]')?.hasAttribute('data-admin-order-announcer')).toBe(true);
  });
});

describe('admin content series save: 显式保存 / 撤销 / 失败（ac-30 / ac-31）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const init = (recorder: SaveRecorder, onAnnounce?: (message: string) => void): void => {
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch,
      ...(onAnnounce ? { onAnnounce } : {})
    });
  };

  it('放下后控件转脏但不写盘；点「保存次序」只 PATCH 该组变化成员', () => {
    const recorder = createSaveRecorder();
    buildListFixture([SERIES_A, SERIES_B]);
    init(recorder);

    moveRow('series-a', 0, 'End');
    expect(getEntryIds('series-a')).toEqual(['a-2', 'a-3', 'a-1']);
    expect(recorder.fetchMock).not.toHaveBeenCalled();
    expect(getCountText('series-a')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.dirty(3));
    expect(getSaveButton('series-a').disabled).toBe(false);
    expect(getUndoButton('series-a').disabled).toBe(false);
    expect(getBadge('series-a').hidden).toBe(false);
    // 另一组保持干净：显式保存是**按组**的。
    expect(getCountText('series-b')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
    expect(getSaveButton('series-b').disabled).toBe(true);
    expect(getBadge('series-b').hidden).toBe(true);

    getSaveButton('series-a').click();
    // 保存是异步的：先断言请求已发出，再等状态落地。
    return vi.waitFor(() => {
      expect(getCountText('series-a')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
    }).then(() => {
      expect(recorder.patches.map((patch) => patch.entryId)).toEqual(['a-2', 'a-3', 'a-1']);
      expect(recorder.patches.map((patch) => patch.seriesOrder)).toEqual([10, 20, 30]);
      expect(getSeriesOrders('series-a')).toEqual(['10', '20', '30']);
      // 不碰 B 组成员。
      expect(recorder.getEntryIds.every((entryId) => entryId.startsWith('a-'))).toBe(true);
    });
  });

  it('撤销只回本组基线；保存成功只重置本组基线，B 的未保存调整保留', async () => {
    const recorder = createSaveRecorder();
    buildListFixture([SERIES_A, SERIES_B]);
    init(recorder);

    moveRow('series-b', 0, 'ArrowDown');
    moveRow('series-a', 0, 'ArrowDown');
    expect(getEntryIds('series-a')).toEqual(['a-2', 'a-1', 'a-3']);
    expect(getCountText('series-a')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.dirty(2));
    expect(getCountText('series-b')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.dirty(2));

    // 撤销 A 只回 A 的基线，不动 B（旧实现遍历全部单元）。
    getUndoButton('series-a').click();
    expect(getEntryIds('series-a')).toEqual(['a-1', 'a-2', 'a-3']);
    expect(getCountText('series-a')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
    expect(getSaveButton('series-a').disabled).toBe(true);
    expect(getEntryIds('series-b')).toEqual(['b-2', 'b-1']);
    expect(getCountText('series-b')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.dirty(2));

    // 再拖 A 到末位并保存：成功后只重置 A 的基线。
    moveRow('series-a', 0, 'End');
    expect(getEntryIds('series-a')).toEqual(['a-2', 'a-3', 'a-1']);
    getSaveButton('series-a').click();
    await vi.waitFor(() => expect(getCountText('series-a')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean));

    // B 仍是脏的（旧实现成功后调全量 captureBaseline，会把 B 的基线一起清掉）。
    expect(getCountText('series-b')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.dirty(2));
    expect(getSaveButton('series-b').disabled).toBe(false);
    expect(getBadge('series-b').hidden).toBe(false);
    expect(getEntryIds('series-b')).toEqual(['b-2', 'b-1']);
    // 只写 A 组：3 GET + 3 POST。
    expect(recorder.fetchMock).toHaveBeenCalledTimes(6);
    expect(recorder.getEntryIds.every((entryId) => entryId.startsWith('a-'))).toBe(true);
  });

  it('失败：整组回到保存前快照（不是页面基线），仍可重试，文案来自 content-copy', async () => {
    const announcements: string[] = [];
    const recorder = createSaveRecorder({ failAtPatch: 2 });
    buildListFixture([SERIES_A, SERIES_B]);
    init(recorder, (message) => announcements.push(message));

    moveRow('series-a', 0, 'End');
    const arrangementBeforeSave = getEntryIds('series-a');
    const ordersBeforeSave = getSeriesOrders('series-a');
    expect(arrangementBeforeSave).toEqual(['a-2', 'a-3', 'a-1']);

    getSaveButton('series-a').click();
    await vi.waitFor(() => expect(getStatusState('series-a')).toBe('error'));

    const failure = ADMIN_CONTENT_SERIES_ORDER_COPY.failure('写入失败，请重试');
    expect(getStatusText('series-a')).toBe(failure);
    expect(announcements).toContain(failure);
    // 重试是幂等的：本地排列与 seriesOrder 都停在保存前那一刻，脏标记保留。
    expect(getEntryIds('series-a')).toEqual(arrangementBeforeSave);
    expect(getSeriesOrders('series-a')).toEqual(ordersBeforeSave);
    expect(getCountText('series-a')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.dirty(3));
    expect(getSaveButton('series-a').disabled).toBe(false);
    expect(getBadge('series-a').hidden).toBe(false);
    // 另一组完全没被碰过。
    expect(getEntryIds('series-b')).toEqual(['b-1', 'b-2']);
    expect(getCountText('series-b')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
  });

  it('次序未改动时点保存不发请求（保存按钮本来就是 disabled）', () => {
    const recorder = createSaveRecorder();
    buildListFixture([SERIES_A]);
    init(recorder);

    expect(getSaveButton('series-a').disabled).toBe(true);
    getSaveButton('series-a').click();
    expect(recorder.fetchMock).not.toHaveBeenCalled();
  });
});

describe('admin content series save: applyServerState 去抖动（ac-31）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const getKeys = (): string[] =>
    Array.from(document.querySelector('[data-admin-order-unit]')!.children)
      .map((child) => (child as HTMLElement).getAttribute('data-order-id') ?? '');

  const initManual = (fetchImpl: ReturnType<typeof vi.fn>): void => {
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
  };

  it('服务端顺序与当前 DOM 一致：insertBefore / appendChild 一次都不调', async () => {
    buildManualFixture();
    const serverOrder = ['slug:b', 'slug:a', 'slug:c'];
    const fetchMock = vi.fn(async () => jsonOk({
      ok: true,
      result: { revision: 'rev-2', pinned: [], order: serverOrder, changed: true }
    }));
    initManual(fetchMock);

    // 先把 Beta 移到最前：此时 DOM 顺序 = 服务端将要返回的顺序。
    pressKey(getGripAt(0, 1), ' ');
    pressKey(getGripAt(0, 1), 'ArrowUp');
    pressKey(getGripAt(0, 1), ' ');
    expect(getKeys()).toEqual(serverOrder);

    const insertSpy = vi.spyOn(Node.prototype, 'insertBefore');
    const appendSpy = vi.spyOn(Node.prototype, 'appendChild');
    (document.querySelector('[data-admin-order-save]') as HTMLButtonElement).click();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-admin-order-count]')?.textContent).toBe('已调整 0 行');
    });

    expect(insertSpy).not.toHaveBeenCalled();
    expect(appendSpy).not.toHaveBeenCalled();
    expect(getKeys()).toEqual(serverOrder);
  });

  it('服务端顺序不同：应用 syncing 标记后按最小移动重排', async () => {
    buildManualFixture();
    // 本地拖成 [b, a, c]，服务端权威顺序却是 [c, b, a]：必须真的重排。
    const fetchMock = vi.fn(async () => jsonOk({
      ok: true,
      result: { revision: 'rev-2', pinned: [], order: ['slug:c', 'slug:b', 'slug:a'], changed: true }
    }));
    initManual(fetchMock);

    pressKey(getGripAt(0, 1), ' ');
    pressKey(getGripAt(0, 1), 'ArrowUp');
    pressKey(getGripAt(0, 1), ' ');
    expect(getKeys()).toEqual(['slug:b', 'slug:a', 'slug:c']);

    const setAttributeSpy = vi.spyOn(Element.prototype, 'setAttribute');
    (document.querySelector('[data-admin-order-save]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(getKeys()).toEqual(['slug:c', 'slug:b', 'slug:a']));

    const syncingCalls = setAttributeSpy.mock.calls.filter(
      ([name, value]) => name === 'data-admin-order-syncing' && value === 'true'
    );
    expect(syncingCalls.length).toBeGreaterThan(0);
    // 重排后基线归零（服务端顺序即新基线）。
    expect(document.querySelector('[data-admin-order-count]')?.textContent).toBe('已调整 0 行');
  });
});

describe('admin content series save: beforeunload 在普通列表也拦（ac-30）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('系列小节有未保存次序时离开页面会被拦；干净时放行', () => {
    const recorder = createSaveRecorder();
    buildListFixture([SERIES_A]);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    const cleanEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);

    moveRow('series-a', 0, 'End');

    const dirtyEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);
    expect(recorder.fetchMock).not.toHaveBeenCalled();
  });
});

/** 排序模式夹具里取把手（与上面系列夹具区分开）。 */
const getGripAt = (_: number, index: number): HTMLElement =>
  document.querySelectorAll('[data-admin-order-handle]')[index] as HTMLElement;

/* ---- ac-13 / ac-14：多组同时脏的离开拦截 + 「系列保存永不碰 _order.json」的静态契约 ---- */
describe('admin content series save: 多组同时脏与写盘边界（ac-13 / ac-14）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const SERIES_C: Group = { slug: 'series-c', name: '系列丙', rows: rowsOf('c', 2) };

  it('三组同时脏：保存任一组后仍拦离开（脏态按 unit 分别统计，不因一次保存全清）', async () => {
    const recorder = createSaveRecorder();
    buildListFixture([SERIES_A, SERIES_B, SERIES_C]);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: recorder.fetchMock as unknown as typeof fetch
    });

    moveRow('series-a', 0, 'End');
    moveRow('series-b', 0, 'End');
    moveRow('series-c', 0, 'End');

    const allDirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(allDirty);
    expect(allDirty.defaultPrevented).toBe(true);

    getSaveButton('series-a').click();
    await vi.waitFor(() => expect(getCountText('series-a')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.clean));
    expect(getCountText('series-b')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.dirty(2));
    expect(getCountText('series-c')).toBe(ADMIN_CONTENT_SERIES_ORDER_COPY.dirty(2));

    // A 保存完、B / C 仍脏 → 仍然拦。
    const stillDirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(stillDirty);
    expect(stillDirty.defaultPrevented).toBe(true);

    getUndoButton('series-b').click();
    getUndoButton('series-c').click();
    const cleanAgain = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanAgain);
    expect(cleanAgain.defaultPrevented).toBe(false);
  });

  it('源码契约：saveSeriesOrder 只用 entry 端点写 frontmatter，绝不引用 _order.json 的顺序端点 / 快照', async () => {
    const source = await readOrderModeSources();
    const start = source.indexOf('const saveSeriesOrder = async');
    const end = source.indexOf('/* ---- 点击委派与按钮 ---- */', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = source.slice(start, end);

    // 读 revision + 写 frontmatter 都走 entry 端点（每成员 GET + POST）。
    expect(body).toContain('entryEndpoint');
    expect(body).toContain("collection: 'blog'");
    expect(body).toContain('buildAdminContentSeriesOrderFrontmatter(payload.values, change.seriesOrder)');
    // `_order.json` 的顺序端点与快照一律不出现 → 系列保存前后 `_order.json` 字节不变（ac-14）。
    expect(body).not.toContain('orderEndpoint');
    expect(body).not.toContain('ORDER_STATE_ATTR');
    expect(body).not.toContain('data-admin-order-state');
    expect(body).not.toContain('/api/admin/content/order/');
  });

  it('源码契约：保存成功回写行内 seriesOrder 并只重置本组基线（刷新后 SSR 读同一份 frontmatter）', async () => {
    const source = await readOrderModeSources();
    const start = source.indexOf('const saveSeriesOrder = async');
    const end = source.indexOf('/* ---- 点击委派与按钮 ---- */', start);
    const body = source.slice(start, end);

    expect(body).toContain("item.setAttribute('data-order-series-order', String(assigned.seriesOrder));");
    expect(body).toContain('captureBaseline([unit]);');
    // 失败整组回到保存前快照（不是页面基线），重试幂等。
    expect(body).toContain('applyOrder(unit, snapshot)');
  });
});
