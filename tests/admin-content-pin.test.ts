// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { applyContentOrder, createEmptyContentOrderDoc } from '../src/lib/content-order';
import { ADMIN_CONTENT_ACTION_COPY, ADMIN_CONTENT_ORDER_COPY } from '../src/lib/admin-console/content-copy';
import {
  computeAdminContentPinToggle,
  computeAdminContentUnpinAll
} from '../src/scripts/admin-content/order-mode-geometry';
import {
  buildAdminContentOrderApplyRequest,
  buildAdminContentPinRequest,
  buildAdminContentUnpinAllRequest
} from '../src/scripts/admin-content/order-mode-requests';
import { initAdminContentOrderMode } from '../src/scripts/admin-content/order-mode';

/**
 * ac-10：行内「置顶 / 取消置顶」开关写 `_order.json.pinned`。
 * - 纯函数断言 payload（pinned / order 两段互斥，取消置顶按日期插回 order 段）；
 * - jsdom 断言 DOM 契约（`aria-pressed`、置顶徽标、只调 order 端点一次）；
 * - 组件源码契约断言：开关只给 blog、有中文可判读文案；
 * - 公开端消费：pinned 段在最前（与 `/blog/`、首页同一 `applyContentOrder`）。
 *
 * 口径说明：取消置顶的落位是「按日期插回 order 段」，不是「回到置顶前的 index」。
 * 日期序恰好等于手工顺序时两者看起来相同，但实现语义只保证按日期插回。
 * 三个写 title 的地方（SSR 行、排序模式客户端、归属对话框客户端）必须同一措辞。
 */

const CONTENT_ROW_PATH = path.resolve('src/components/admin/content/ContentRow.astro');
const ORDER_MODE_CSS_PATH = path.resolve('src/styles/components/admin/content/order-mode.css');
const MEMBERSHIP_BIND_PATH = path.resolve('src/scripts/admin-content/membership-bind.ts');
const PIN_TITLE_UNPIN = '取消置顶，按日期插回';
const PIN_TITLE_PIN = '置顶到列表最前';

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

const PIN_STATE = {
  revision: 'rev-pin-1',
  pinned: [] as string[],
  order: ['slug:a', 'slug:b', 'slug:c'],
  dates: { 'slug:a': 300, 'slug:b': 200, 'slug:c': 100 }
};

describe('admin content pin: payload（ac-10）', () => {
  it('置顶：追加到 pinned 段末位并从 order 段移除', () => {
    const next = computeAdminContentPinToggle(PIN_STATE, 'slug:b');
    expect(next).toEqual({ pinned: ['slug:b'], order: ['slug:a', 'slug:c'] });
  });

  it('取消置顶：从 pinned 段移除，按日期插回 order 段', () => {
    const pinnedState = { ...PIN_STATE, pinned: ['slug:b'] };
    const next = computeAdminContentPinToggle(pinnedState, 'slug:b');
    // 日期 300 / 200 / 100 → b 按日期插回 a 之后、c 之前。
    expect(next).toEqual({ pinned: [], order: ['slug:a', 'slug:b', 'slug:c'] });

    const bottomState = {
      revision: 'rev',
      pinned: ['slug:c'],
      order: ['slug:a', 'slug:b'],
      dates: { 'slug:a': 300, 'slug:b': 200, 'slug:c': 100 }
    };
    const bottom = computeAdminContentPinToggle(bottomState, 'slug:c');
    expect(bottom).toEqual({ pinned: [], order: ['slug:a', 'slug:b', 'slug:c'] });
  });

  it('取消置顶按日期插回：手工顺序与日期序不同时，不保证回到置顶前的 index', () => {
    // 手工顺序把最旧的 c 放在最前；置顶 / 取消置顶一圈后 c 按日期落到末位。
    const manualState = {
      revision: 'rev',
      pinned: [] as string[],
      order: ['slug:c', 'slug:a', 'slug:b'],
      dates: { 'slug:a': 300, 'slug:b': 200, 'slug:c': 100 }
    };
    const pinned = computeAdminContentPinToggle(manualState, 'slug:c');
    expect(pinned).toEqual({ pinned: ['slug:c'], order: ['slug:a', 'slug:b'] });

    const unpinned = computeAdminContentPinToggle(
      { ...manualState, pinned: pinned!.pinned, order: pinned!.order },
      'slug:c'
    );
    // 语义是「按日期插回」，不是「回到原位置」：c 日期最旧 → 落到 order 段末位。
    expect(unpinned).toEqual({ pinned: [], order: ['slug:a', 'slug:b', 'slug:c'] });
  });

  it('置顶请求体带 blog 的 pinned+order 与当前 revision；未知键 / projects 返回 null', () => {
    const request = buildAdminContentPinRequest({
      collection: 'blog',
      state: PIN_STATE,
      key: 'slug:b'
    });
    expect(request).toEqual({
      collection: 'blog',
      operation: 'apply',
      revision: 'rev-pin-1',
      pinned: ['slug:b'],
      order: ['slug:a', 'slug:c']
    });

    expect(buildAdminContentPinRequest({
      collection: 'blog',
      state: PIN_STATE,
      key: 'slug:missing'
    })).toBeNull();
    expect(buildAdminContentPinRequest({
      collection: 'projects',
      state: { ...PIN_STATE, pinned: [] },
      key: 'slug:b'
    })).toBeNull();
  });

  it('projects 的 apply 请求体不带 pinned（服务端会 400）', () => {
    const request = buildAdminContentOrderApplyRequest({
      collection: 'projects',
      state: { revision: 'rev' },
      pinned: [],
      order: ['slug:one', 'slug:two']
    });
    expect(request).not.toHaveProperty('pinned');
    expect(request.order).toEqual(['slug:one', 'slug:two']);
  });

  it('公开端消费 pinned 段：置顶条目排在最前，其余顺序不变', () => {
    const items = [
      { id: 'a', key: 'slug:a', time: 300 },
      { id: 'b', key: 'slug:b', time: 200 },
      { id: 'c', key: 'slug:c', time: 100 }
    ];
    const doc = {
      ...createEmptyContentOrderDoc(),
      pinned: ['slug:c'],
      order: ['slug:a', 'slug:b']
    };
    const applied = applyContentOrder(items, doc, {
      key: (item) => item.key,
      time: (item) => item.time
    });
    expect(applied.ordered.map((item) => item.id)).toEqual(['c', 'a', 'b']);
    expect(applied.pinned).toEqual(['slug:c']);
  });
});

describe('admin content pin: DOM 与源码契约（ac-10）', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const jsonResponse = (status: number, body: unknown): Response =>
    ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body
    }) as unknown as Response;

  const buildFixture = (): void => {
    document.body.innerHTML = `
      <section id="root" data-admin-content-root
        data-admin-content-collection="blog"
        data-admin-order-collection="blog"
        data-admin-order-endpoint="/api/admin/content/order/"
        data-admin-entry-endpoint="/api/admin/content/entry/"
        data-admin-order-state='${JSON.stringify(PIN_STATE)}'>
        <ul>
          <li class="admin-content-item" data-admin-content-item data-order-id="slug:b">
            <span class="admin-content-row-mark admin-content-row-mark--pin" data-admin-content-row-pin hidden>置顶</span>
            <button type="button" data-admin-content-pin data-order-key="slug:b" data-order-title="Beta"
              data-pinned="false" aria-pressed="false" aria-label="置顶 Beta">置顶</button>
          </li>
        </ul>
        <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
      </section>`;
  };

  const getPinButton = (): HTMLButtonElement =>
    document.querySelector('[data-admin-content-pin]') as HTMLButtonElement;
  const getPinBadge = (): HTMLElement =>
    document.querySelector('[data-admin-content-row-pin]') as HTMLElement;
  const readState = (): { revision: string; pinned: string[]; order: string[] } =>
    JSON.parse(document.querySelector('#root')?.getAttribute('data-admin-order-state') ?? '{}');

  it('点击置顶：只调一次 order 端点，成功后 aria-pressed 与置顶徽标同步', async () => {
    buildFixture();
    const fetchMock = vi.fn(async () => jsonResponse(200, {
      ok: true,
      result: { revision: 'rev-pin-2', pinned: ['slug:b'], order: ['slug:a', 'slug:c'], changed: true }
    }));
    const announcements: string[] = [];
    initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch,
      onAnnounce: (message) => announcements.push(message)
    });

    expect(getPinButton().getAttribute('aria-pressed')).toBe('false');
    expect(getPinBadge().hidden).toBe(true);

    getPinButton().click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe('/api/admin/content/order/');
    expect(JSON.parse(String(init.body))).toEqual({
      collection: 'blog',
      operation: 'apply',
      revision: 'rev-pin-1',
      pinned: ['slug:b'],
      order: ['slug:a', 'slug:c']
    });

    await vi.waitFor(() => expect(getPinButton().getAttribute('aria-pressed')).toBe('true'));
    expect(getPinBadge().hidden).toBe(false);
    expect(getPinButton().getAttribute('title')).toBe(PIN_TITLE_UNPIN);
    expect(getPinButton().getAttribute('aria-label')).toBe(`取消置顶 ${getPinButton().getAttribute('data-order-title')}`);
    expect(readState().revision).toBe('rev-pin-2');
    expect(announcements.join('|')).toContain('已置顶');
  });

  it('再次点击取消置顶：payload 把键从 pinned 移回 order', async () => {
    buildFixture();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(200, {
        ok: true,
        result: { revision: 'rev-pin-2', pinned: ['slug:b'], order: ['slug:a', 'slug:c'], changed: true }
      }))
      .mockResolvedValueOnce(jsonResponse(200, {
        ok: true,
        result: { revision: 'rev-pin-3', pinned: [], order: ['slug:a', 'slug:b', 'slug:c'], changed: true }
      }));
    initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    getPinButton().click();
    await vi.waitFor(() => expect(getPinButton().getAttribute('aria-pressed')).toBe('true'));

    getPinButton().click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(secondBody).toEqual({
      collection: 'blog',
      operation: 'apply',
      revision: 'rev-pin-2',
      pinned: [],
      order: ['slug:a', 'slug:b', 'slug:c']
    });
    await vi.waitFor(() => expect(getPinButton().getAttribute('aria-pressed')).toBe('false'));
    expect(readState().revision).toBe('rev-pin-3');
  });

  it('409 冲突：采用服务端 pinned 并同步按钮状态', async () => {
    buildFixture();
    const fetchMock = vi.fn(async () => jsonResponse(409, {
      ok: false,
      errors: ['顺序已在其他窗口或文件中改动，已拒绝覆盖，请刷新最新顺序后重试'],
      conflict: { collection: 'blog', revision: 'rev-pin-9', pinned: ['slug:c'], order: ['slug:a', 'slug:b'] }
    }));
    initAdminContentOrderMode({
      root: document,
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    getPinButton().click();
    await vi.waitFor(() => expect(readState().revision).toBe('rev-pin-9'));
    expect(getPinButton().getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('[data-admin-order-status]')).toBeNull();
  });

  it('ContentRow 源码契约：置顶开关有 aria-pressed、中文文案，且只有 blog 渲染', async () => {
    const source = await readFile(CONTENT_ROW_PATH, 'utf8');
    expect(source).toContain('data-admin-content-pin');
    expect(source).toContain('aria-pressed={isPinned ? \'true\' : \'false\'}');
    expect(source).toContain('const showPinToggle = isListMode');
    expect(source).toContain("&& item.collection === 'blog'");
    expect(source).toContain('&& pinned !== undefined');
    expect(source).toContain('取消置顶');
    expect(source).toContain('data-admin-content-row-pin');
    // 单元 05 的归属入口挂点只在 blog / projects 行出现。
    expect(source).toContain('data-admin-content-membership-trigger');
    expect(source).toContain("item.collection === 'blog' || item.collection === 'projects'");
  });

  it('取消置顶 title 与实际行为一致：三个写 title 的地方同一措辞（按日期插回）', async () => {
    const [contentRowSource, orderModeSource, membershipSource] = await Promise.all([
      readFile(CONTENT_ROW_PATH, 'utf8'),
      readOrderModeSources(),
      readFile(MEMBERSHIP_BIND_PATH, 'utf8')
    ]);
    const expected = `isPinned ? '${PIN_TITLE_UNPIN}' : '${PIN_TITLE_PIN}'`;
    // SSR 行、排序模式客户端、归属对话框客户端：不许任何一处继续写「回到原位置」。
    expect(contentRowSource).toContain(expected);
    expect(orderModeSource).toContain(expected);
    expect(membershipSource).toContain(expected);
    for (const source of [contentRowSource, orderModeSource, membershipSource]) {
      expect(source).not.toContain('回到原位置');
    }
  });

  it('置顶文案来自 content-copy 的单一来源（置顶 / 取消置顶 与徽标）', () => {
    expect(ADMIN_CONTENT_ORDER_COPY.unsetBadge).toBe('未设置');
    // 行内「草稿」徽标使用 action copy，不再出现英文 [draft]。
    expect(ADMIN_CONTENT_ACTION_COPY.draftBadge).toBe('草稿');
  });
});

/* ------------------------------------------------------------------ *
 * 阶段 3 置顶改版（ac-28 / ac-29 / ac-30 / ac-31 / ac-32 / ac-33 / ac-34 / ac-35）
 *
 * 口径：置顶的渲染单元 = `_order.json` 的一个键。
 * - `versionGroup:<x>` = 组头 + 成员行，但置顶控件只有 1 枚，且必须在 `<details>` 之外；
 * - 置顶区 = 把单元**移动**到独立分隔标题下（不是再渲染一遍，行数不变）；
 * - 图形与 `aria-pressed` 同源这条完全由 CSS 承担（不写 JS），因此用源码契约断言。
 * ------------------------------------------------------------------ */

describe('admin content pin: 一键取消全部置顶（ac-34）', () => {
  const PINNED_STATE = {
    revision: 'rev-unpin-all',
    pinned: ['slug:c', 'slug:a'],
    order: ['slug:b'],
    dates: { 'slug:a': 300, 'slug:b': 200, 'slug:c': 100 }
  };

  it('pinned 段逐个按日期插回 order 段；手工顺序不丢、不重复', () => {
    const next = computeAdminContentUnpinAll(PINNED_STATE);
    expect(next).not.toBeNull();
    // c（最旧）→ a（最新）：先插 c 落在 b 之后，再插 a 落在最前。
    expect(next!.pinned).toEqual([]);
    expect(next!.order).toEqual(['slug:a', 'slug:b', 'slug:c']);
    // 并集齐备：服务端的「pinned + order 必须是全部键的排列」天然通过。
    expect([...next!.pinned, ...next!.order].sort())
      .toEqual(['slug:a', 'slug:b', 'slug:c']);
  });

  it('请求体走 apply（不是 reset）：reset 会连手工顺序一起清掉', () => {
    const request = buildAdminContentUnpinAllRequest({
      collection: 'blog',
      state: PINNED_STATE
    });
    expect(request).toEqual({
      collection: 'blog',
      operation: 'apply',
      revision: 'rev-unpin-all',
      pinned: [],
      order: ['slug:a', 'slug:b', 'slug:c']
    });
  });

  it('没有置顶 / projects 没有置顶段时返回 null（不发空请求）', () => {
    expect(computeAdminContentUnpinAll({ ...PINNED_STATE, pinned: [] })).toBeNull();
    expect(buildAdminContentUnpinAllRequest({
      collection: 'blog',
      state: { ...PINNED_STATE, pinned: [] }
    })).toBeNull();
    expect(buildAdminContentUnpinAllRequest({
      collection: 'projects',
      state: PINNED_STATE
    })).toBeNull();
  });

  it('脏数据兜底：真出现在 order 段里的置顶键不会被插第二遍', () => {
    const next = computeAdminContentUnpinAll({
      pinned: ['slug:b'],
      order: ['slug:a', 'slug:b'],
      dates: { 'slug:a': 300, 'slug:b': 200 }
    });
    expect(next!.order).toEqual(['slug:a', 'slug:b']);
  });
});

describe('admin content pin: 展示单元控件与置顶区（ac-30 / ac-31 / ac-32）', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const jsonResponse = (status: number, body: unknown): Response =>
    ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

  type ListState = {
    revision: string;
    pinned: string[];
    order: string[];
    dates: Record<string, number>;
    issues?: string[];
  };

  /** 列表页真实结构的缩略版：两个 subhead + 3 行独立文章 + 1 个版本组（2 个成员行）。 */
  const buildListFixture = (
    options: { pinned?: string[]; issues?: string[]; filtered?: boolean } = {}
  ): ListState => {
    const pinned = [...(options.pinned ?? [])];
    const order = ['slug:a', 'slug:b', 'slug:c', 'versionGroup:g1']
      .filter((key) => !pinned.includes(key));
    const state: ListState = {
      revision: 'rev-list-1',
      pinned,
      order,
      dates: { 'slug:a': 300, 'slug:b': 200, 'slug:c': 100, 'versionGroup:g1': 250 },
      ...(options.issues ? { issues: options.issues } : {})
    };
    const pinButton = (key: string, title: string): string => `
      <button type="button" class="admin-content-pin-toggle" data-admin-content-pin
        data-order-key="${key}" data-order-title="${title}" data-pinned="false" aria-pressed="false"
        aria-label="置顶 ${title}">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M0 0h1v1H0z" fill="none" stroke="currentColor" /></svg>
        <span class="admin-sr-only">置顶</span>
      </button>`;
    const row = (key: string, title: string): string => `
      <li class="admin-content-item" data-admin-content-item>
        <p class="admin-content-row-meta">2026-11-2${key.endsWith('a') ? '3' : '2'}</p>
        <div class="admin-content-item__title-row">
          <span class="admin-content-row-title" data-admin-content-row-title>${title}</span>
          <span class="admin-content-chip admin-content-chip--pin" data-admin-content-row-pin
            data-order-key="${key}" hidden>置顶</span>
          ${pinButton(key, title)}
        </div>
      </li>`;
    document.body.innerHTML = `
      <section id="root" data-admin-content-root
        data-admin-content-collection="blog"
        data-admin-order-collection="blog"
        data-admin-order-endpoint="/api/admin/content/order/"
        data-admin-entry-endpoint="/api/admin/content/entry/"
        data-admin-order-state='${JSON.stringify(state)}'>
        <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
        ${options.filtered ? '<span class="admin-content-filter-summary__count">2</span>' : ''}
        <ol class="admin-content-list">
          <li class="admin-content-list-subhead" data-admin-content-subhead="standalone">
            <span class="admin-content-list-subhead__label">独立文章</span>
            <span class="admin-content-list-subhead__count">· 3 篇</span>
          </li>
          ${row('slug:a', 'Alpha')}
          ${row('slug:b', 'Bravo')}
          ${row('slug:c', 'Charlie')}
          <li class="admin-content-list-subhead" data-admin-content-subhead="version-group">
            <span class="admin-content-list-subhead__label">版本组</span>
            <span class="admin-content-list-subhead__count">· 1 个版本组</span>
          </li>
          <li class="admin-content-series" data-admin-content-version-group="g1">
            <details class="admin-content-series-details">
              <summary class="admin-content-series-head">
                <strong class="admin-content-series-head__name">演示修订</strong>
              </summary>
              <ol class="admin-content-series-versions">
                ${row('versionGroup:g1', '演示修订 v2')}
                ${row('versionGroup:g1', '演示修订 v1')}
              </ol>
            </details>
          </li>
        </ol>
      </section>`;
    return state;
  };

  const listOf = (): HTMLElement => document.querySelector('ol.admin-content-list') as HTMLElement;
  const pinButtons = (): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-admin-content-pin]'));
  const pinnedSection = (): HTMLElement | null =>
    document.querySelector('[data-admin-pinned-section]');
  const filteredPinCounts = (): Record<string, number> =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-admin-content-pin]')).reduce<Record<string, number>>(
      (acc, element) => {
        const key = element.getAttribute('data-order-key') ?? '';
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      },
      {}
    );

  it('版本组：1 个键 1 枚控件，且控件在 `</details>` 之外（ac-30 / ac-31）', () => {
    buildListFixture();
    initAdminContentOrderMode({ root: document, fetchImpl: vi.fn() as unknown as typeof fetch });

    const group = document.querySelector('[data-admin-content-version-group]') as HTMLElement;
    const buttons = Array.from(group.querySelectorAll<HTMLElement>('[data-admin-content-pin]'));
    expect(buttons).toHaveLength(1);
    const [button] = buttons;
    // ac-31：折叠壳里的按钮 rect 恒为 0×0（改前 4/14 个按钮点不到）。
    expect(button!.closest('details')).toBeNull();
    const details = group.querySelector('details') as HTMLElement;
    const host = group.querySelector('[data-admin-content-series-pin]') as HTMLElement;
    expect(host.parentElement).toBe(group);
    expect(Array.from(group.children).indexOf(host))
      .toBeGreaterThan(Array.from(group.children).indexOf(details));
    // 整组控件的可访问名是组名，而不是第一个成员的标题。
    expect(button!.getAttribute('aria-label')).toBe('置顶 演示修订');
    expect(button!.getAttribute('data-order-title')).toBe('演示修订');
    expect(button!.getAttribute('data-order-key')).toBe('versionGroup:g1');
    expect(host.textContent).toContain('置顶');
  });

  it('置顶区：单元移动到独立标题下、源分区计数同步、行级有视觉标记（ac-32）', () => {
    buildListFixture({ pinned: ['slug:c'] });
    initAdminContentOrderMode({ root: document, fetchImpl: vi.fn() as unknown as typeof fetch });

    const list = listOf();
    const section = pinnedSection();
    expect(section).not.toBeNull();
    expect(list.firstElementChild).toBe(section);
    expect(section!.getAttribute('data-admin-content-subhead')).toBe('pinned');
    expect(section!.textContent).toContain('置顶');
    expect(section!.textContent).toContain('· 1 篇');

    // 置顶单元紧跟分隔标题，且仍然是同一行实例（不是复制一份）。
    const firstUnit = section!.nextElementSibling as HTMLElement;
    expect(firstUnit.querySelector('[data-order-key="slug:c"]')).not.toBeNull();
    expect(firstUnit.getAttribute('data-admin-content-pinned')).toBe('true');

    // 行数不变：3 行独立文章 + 2 行版本成员 = 5 行（置顶只是搬家）。
    expect(list.querySelectorAll('li.admin-content-item')).toHaveLength(5);
    // 源分区计数跟着减一（否则「· 3 篇」下面只有 2 行）。
    const standaloneHead = list.querySelector('[data-admin-content-subhead="standalone"]') as HTMLElement;
    expect(standaloneHead.querySelector('.admin-content-list-subhead__count')?.textContent).toBe('· 2 篇');
    // 置顶行的 chip 常驻 DOM、只切 hidden。
    const chip = firstUnit.querySelector('[data-admin-content-row-pin]') as HTMLElement;
    expect(chip.hidden).toBe(false);
    // 未置顶行没有行级标记。
    expect(document.querySelector('[data-order-key="slug:a"]')?.closest('li')?.hasAttribute('data-admin-content-pinned'))
      .toBe(false);
    // 承重墙：置顶区 / 组控件**绝不**带 `data-admin-order-unit`（`belongsToUnit` 要求同一祖先内 ≤1，
    // 而 `applyServerState` 会按 `_order.json` 静默重排 unit 并记成基线）。
    expect(document.querySelectorAll('[data-admin-order-unit]')).toHaveLength(0);
  });

  it('版本组单元置顶：整个组外壳（同一个 details 实例）移动，不复制成员行', () => {
    buildListFixture({ pinned: ['versionGroup:g1'] });
    initAdminContentOrderMode({ root: document, fetchImpl: vi.fn() as unknown as typeof fetch });

    const list = listOf();
    const section = pinnedSection()!;
    expect(section.nextElementSibling).toBe(document.querySelector('[data-admin-content-version-group]'));
    const group = document.querySelector('[data-admin-content-version-group]') as HTMLElement;
    expect(group.getAttribute('data-admin-content-pinned')).toBe('true');
    // `_order.json` 只有 1 个键 → 列表里只有 1 个组实例、2 个成员行（没有第 2 份）。
    expect(document.querySelectorAll('[data-admin-content-version-group]')).toHaveLength(1);
    expect(document.querySelectorAll('li.admin-content-item')).toHaveLength(5);
    expect(group.querySelectorAll('[data-admin-content-pin]')).toHaveLength(1);
    expect(list.querySelectorAll('[data-admin-content-pin]')).toHaveLength(4);
  });

  it('取消置顶后单元回到原分区、置顶区消失（ac-32 / ac-34 的落位）', async () => {
    buildListFixture({ pinned: ['slug:c'] });
    const fetchMock = vi.fn(async () => jsonResponse(200, {
      ok: true,
      result: { revision: 'rev-list-2', pinned: [], order: ['slug:a', 'slug:b', 'slug:c', 'versionGroup:g1'], changed: true }
    }));
    initAdminContentOrderMode({ root: document, fetchImpl: fetchMock as unknown as typeof fetch });

    (document.querySelector('[data-admin-unpin-all]') as HTMLElement).click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.operation).toBe('apply');
    expect(body.pinned).toEqual([]);
    // 取消置顶是「按日期插回」，不是「回到原位」：c 日期最旧 → 落到 order 段末位。
    expect(body.order).toEqual(['slug:a', 'slug:b', 'versionGroup:g1', 'slug:c']);

    await vi.waitFor(() => expect(pinnedSection()).toBeNull());
    // 行回到「独立文章」分区里，且不再有行级置顶标记。
    const standaloneHead = listOf().querySelector('[data-admin-content-subhead="standalone"]') as HTMLElement;
    const sectionRows = Array.from(listOf().children).slice(
      Array.from(listOf().children).indexOf(standaloneHead) + 1
    ) as HTMLElement[];
    expect(sectionRows.slice(0, 3).map((row) => row.querySelector('[data-admin-content-row-title]')?.textContent))
      .toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(document.querySelectorAll('[data-admin-content-pinned="true"]')).toHaveLength(0);
    expect(standaloneHead.querySelector('.admin-content-list-subhead__count')?.textContent).toBe('· 3 篇');
  });

  it('置顶键不在本页时不当成失效键（筛选 / 分页不得产生假警报）', () => {
    // 先把 pinned 里放一个本页没有的键：整集合都在本页时算失效键，有筛选时不算。
    const build = (filtered: boolean): void => {
      buildListFixture({ filtered });
      const root = document.querySelector('#root') as HTMLElement;
      const state = JSON.parse(root.getAttribute('data-admin-order-state') ?? '{}');
      root.setAttribute('data-admin-order-state', JSON.stringify({
        ...state,
        pinned: [...state.pinned, 'slug:not-on-this-page']
      }));
    };

    build(false);
    initAdminContentOrderMode({ root: document, fetchImpl: vi.fn() as unknown as typeof fetch });
    expect((document.querySelector('[data-admin-order-issue]') as HTMLElement).hidden).toBe(false);
    expect((document.querySelector('[data-admin-order-issue]') as HTMLElement).textContent)
      .toContain('slug:not-on-this-page');

    document.body.innerHTML = '';
    build(true);
    initAdminContentOrderMode({ root: document, fetchImpl: vi.fn() as unknown as typeof fetch });
    if (pinnedSection()) {
      const issue = document.querySelector('[data-admin-order-issue]') as HTMLElement | null;
      expect(issue === null || issue.hidden).toBe(true);
    }
  });

  it('服务端给了权威 issues（空数组）时不再用 DOM 兜底：不误报失效键', () => {
    // SSR 现在总带 `issues`（content.ts 的 unknownKeys 透出）。字段存在即权威口径：
    // 即便某个 pinned 键在本页找不到单元（筛选 / 分页 / 旧 DOM），也不该报「条目已不存在」。
    buildListFixture({ issues: [] });
    const root = document.querySelector('#root') as HTMLElement;
    const state = JSON.parse(root.getAttribute('data-admin-order-state') ?? '{}');
    root.setAttribute('data-admin-order-state', JSON.stringify({
      ...state,
      pinned: ['slug:not-on-this-page']
    }));
    initAdminContentOrderMode({ root: document, fetchImpl: vi.fn() as unknown as typeof fetch });

    const issue = document.querySelector('[data-admin-order-issue]') as HTMLElement | null;
    expect(issue === null || issue.hidden).toBe(true);
  });

  it('重复初始化幂等：dev HMR 重放后仍是 1 个单元 1 枚控件、1 个置顶区', () => {
    buildListFixture({ pinned: ['slug:c'] });
    const teardown = initAdminContentOrderMode({ root: document, fetchImpl: vi.fn() as unknown as typeof fetch });
    teardown();
    initAdminContentOrderMode({ root: document, fetchImpl: vi.fn() as unknown as typeof fetch });

    expect(document.querySelectorAll('[data-admin-pinned-section]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-admin-content-series-pin]')).toHaveLength(1);
    expect(document.querySelectorAll('li.admin-content-item')).toHaveLength(5);
    const group = document.querySelector('[data-admin-content-version-group]') as HTMLElement;
    expect(group.querySelectorAll('[data-admin-content-pin]')).toHaveLength(1);
    expect(filteredPinCounts()).toEqual({
      'slug:a': 1, 'slug:b': 1, 'slug:c': 1, 'versionGroup:g1': 1
    });
  });

  it('失效置顶键：置顶区给出提示，即使 0 条有效置顶也不会整块消失（ac-35）', () => {
    buildListFixture({ issues: ['slug:deleted-entry'] });
    initAdminContentOrderMode({ root: document, fetchImpl: vi.fn() as unknown as typeof fetch });

    const issue = document.querySelector('[data-admin-order-issue]') as HTMLElement;
    expect(issue).not.toBeNull();
    expect(issue.hidden).toBe(false);
    expect(issue.textContent).toContain('1 条置顶');
    expect(issue.textContent).toContain('slug:deleted-entry');
    // 0 条有效置顶时置顶区仍在（否则提示无处可去）：计数为 0，「全部取消」隐藏。
    expect(pinnedSection()).not.toBeNull();
    expect((pinnedSection() as HTMLElement).textContent).toContain('· 0 篇');
    expect((document.querySelector('[data-admin-unpin-all]') as HTMLElement).hidden).toBe(true);
  });

  it('服务端回传的失效键写回快照后立刻可见（ac-35 的第二条通路）', async () => {
    // 页面加载时没有失效键；一次写盘后服务端把 unknownKeys 回传（content-order-api 的 issues），
    // 客户端把它写回 data-admin-order-state 并渲染提示——不需要刷新。
    buildListFixture({ pinned: ['slug:c'] });
    const fetchMock = vi.fn(async () => jsonResponse(200, {
      ok: true,
      result: {
        revision: 'rev-list-3',
        pinned: [],
        order: ['slug:a', 'slug:b', 'slug:c', 'versionGroup:g1'],
        changed: true,
        issues: ['slug:2026-08-12-publish-check']
      }
    }));
    initAdminContentOrderMode({ root: document, fetchImpl: fetchMock as unknown as typeof fetch });

    expect((document.querySelector('[data-admin-order-issue]') as HTMLElement).hidden).toBe(true);
    (document.querySelector('[data-admin-unpin-all]') as HTMLElement).click();
    await vi.waitFor(() => {
      const issue = document.querySelector('[data-admin-order-issue]') as HTMLElement;
      expect(issue.hidden).toBe(false);
      expect(issue.textContent).toContain('slug:2026-08-12-publish-check');
    });
    const state = JSON.parse(
      (document.querySelector('#root') as HTMLElement).getAttribute('data-admin-order-state') ?? '{}'
    );
    expect(state.issues).toEqual(['slug:2026-08-12-publish-check']);
  });

  it('成功 / 网络失败 / 409 各给一处可见提示（ac-33）', async () => {
    buildListFixture();
    const statuses: { state: string; text: string }[] = [];
    const onStatus = (event: Event): void => {
      const detail = (event as CustomEvent<{ state: string; text: string }>).detail;
      if (detail.text) statuses.push({ state: detail.state, text: detail.text });
    };
    window.addEventListener('admin-content:status', onStatus);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(200, {
        ok: true,
        result: { revision: 'rev-2', pinned: ['slug:a'], order: ['slug:b', 'slug:c', 'versionGroup:g1'], changed: true }
      }))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(jsonResponse(409, {
        ok: false,
        errors: ['顺序已在其他窗口或文件中改动，已拒绝覆盖，请刷新最新顺序后重试'],
        conflict: { collection: 'blog', revision: 'rev-3', pinned: ['slug:b'], order: ['slug:a', 'slug:c', 'versionGroup:g1'] }
      }));
    initAdminContentOrderMode({ root: document, fetchImpl: fetchMock as unknown as typeof fetch });

    const button = (): HTMLElement =>
      document.querySelector('[data-admin-content-pin][data-order-key="slug:a"]') as HTMLElement;

    button().click();
    await vi.waitFor(() => expect(statuses.some((item) => item.state === 'ok')).toBe(true));
    expect(statuses.find((item) => item.state === 'ok')?.text).toContain('已置顶');

    button().click();
    await vi.waitFor(() => expect(statuses.some((item) => item.state === 'error')).toBe(true));
    expect(statuses.find((item) => item.state === 'error')?.text).toContain('置顶失败');

    button().click();
    await vi.waitFor(() => expect(statuses.some((item) => item.state === 'warn')).toBe(true));
    expect(statuses.find((item) => item.state === 'warn')?.text).toContain('顺序已在其他窗口');

    window.removeEventListener('admin-content:status', onStatus);
  });

  it('写盘期间禁用置顶控件（ac-33 的在飞行）：连点不会再被静默丢弃', async () => {
    buildListFixture();
    let release: ((value: Response) => void) | null = null;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));
    initAdminContentOrderMode({ root: document, fetchImpl: fetchMock as unknown as typeof fetch });

    const button = document.querySelector('[data-admin-content-pin][data-order-key="slug:a"]') as HTMLElement;
    button.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(pinButtons().every((item) => item.hasAttribute('disabled'))).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');

    release!(jsonResponse(200, {
      ok: true,
      result: { revision: 'rev-2', pinned: ['slug:a'], order: ['slug:b', 'slug:c', 'versionGroup:g1'], changed: true }
    }));
    await vi.waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('admin content pin: 图标同步与命中区（ac-28 / ac-29）', () => {
  it('图形与 aria-pressed 同源：CSS 双向覆盖 SSR 呈现属性，JS 不碰 fill', async () => {
    const [css, source] = await Promise.all([
      readFile(ORDER_MODE_CSS_PATH, 'utf8'),
      readOrderModeSources()
    ]);
    // ac-28：改前 14 枚图钉全是 svgFill:none，而同屏 4 枚 aria-pressed=true（空心钉 + 已置顶）。
    expect(css).toMatch(/\.admin-content-pin-toggle\[aria-pressed="true"\] path \{\s*fill: currentColor;/u);
    expect(css).toMatch(/\.admin-content-pin-toggle\[aria-pressed="false"\] path \{\s*fill: none;/u);
    // 不写 JS：客户端只改 aria-pressed / data-pinned，图形由 CSS 决定（无竞态）。
    expect(source).not.toContain("setAttribute('fill'");
  });

  it('对比度 ≥3:1：控件用 --muted（亮 7.57:1），不是 2.50:1 的 --faint', async () => {
    const css = await readFile(ORDER_MODE_CSS_PATH, 'utf8');
    const block = /\.admin-content-pin-toggle \{[^}]*\}/u.exec(css)?.[0] ?? '';
    expect(block).toContain('color: var(--muted);');
    expect(block).not.toContain('color: var(--faint);');
  });

  it('命中区 ≥44px：::before 覆盖层 48px 宽、且垂直方向锁在行内（不越界到邻行）', async () => {
    const css = await readFile(ORDER_MODE_CSS_PATH, 'utf8');
    const overlay = /\.admin-content-pin-toggle::before \{[^}]*\}/u.exec(css)?.[0] ?? '';
    // 视觉盒 24px + 左右各 12px = 48px（改前 22px）。
    expect(overlay).toContain('inset-inline: -12px;');
    // 上下各 8px = 40px = 行高：行高 40px 时越界 2px 就会点到邻行的按钮。
    expect(overlay).toContain('inset-block: -8px;');
    // 触摸端已有 44px 盒，不再叠覆盖层。
    expect(css).toContain('.admin-content-pin-toggle::before');
    expect(css).toMatch(/@media \(pointer: coarse\) \{[\s\S]*?\.admin-content-pin-toggle::before \{\s*content: none;/u);
  });

  it('ContentRow 源码契约：行级置顶标记 + chip 携带键（置顶区与行级视觉都依赖它）', async () => {
    const source = await readFile(CONTENT_ROW_PATH, 'utf8');
    expect(source).toContain("data-admin-content-pinned={isListMode && isPinned ? 'true' : undefined}");
    expect(source).toContain('data-order-key={item.orderKey ?? undefined}');
  });
});

/**
 * ac-10 的硬回归：列表里出现「内容系列」折叠带（每个系列一个 order unit）后，
 * 置顶区 / 全部取消置顶 / 行级置顶标记必须照旧工作。
 *
 * 改前 `isListPinMode = !isManualMode && !isSeriesMode` 而 `isSeriesMode` 判「页面上有没有系列 unit」，
 * 于是列表一旦渲染系列带，整套置顶在实测里静默归零（`[data-admin-pinned-section]` 1→0、
 * `[data-admin-unpin-all]` 1→0、`[data-admin-content-pinned]` 3→0）。
 */
describe('admin content pin: 列表里的系列折叠带不关闭置顶区（ac-10 回归）', () => {
  type SeriesBandRow = { key: string; entryId: string; title: string; seriesOrder: number };
  type SeriesBand = { slug: string; name: string; rows: SeriesBandRow[] };

  const SERIES_BANDS: SeriesBand[] = [
    {
      slug: 'admin-ux-demo',
      name: '后台体验演示',
      rows: [
        { key: 'slug:2026-11-22-admin-ux-demo-3', entryId: '2026-11-22-admin-ux-demo-3', title: '加入与移出系列', seriesOrder: 10 },
        { key: 'slug:2026-11-21-admin-ux-demo-2', entryId: '2026-11-21-admin-ux-demo-2', title: '系列视图里的拖拽与顺序', seriesOrder: 20 }
      ]
    },
    {
      slug: 'theme-build-notes',
      name: '主题搭建手记',
      rows: [
        { key: 'slug:2026-10-24-theme-build-notes-structure', entryId: '2026-10-24-theme-build-notes-structure', title: '先把目录定下来', seriesOrder: 10 }
      ]
    }
  ];

  const PINNED_KEY = 'slug:c';

  const listPinState = {
    revision: 'rev-list-series-1',
    pinned: [PINNED_KEY],
    order: ['slug:a', 'slug:b', 'versionGroup:g1'],
    dates: { 'slug:a': 300, 'slug:b': 200, 'slug:c': 100, 'versionGroup:g1': 250 }
  };

  const pinButton = (key: string, title: string): string => `
    <button type="button" class="admin-content-pin-toggle" data-admin-content-pin
      data-order-key="${key}" data-order-title="${title}" data-pinned="false" aria-pressed="false"
      aria-label="置顶 ${title}">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M0 0h1v1H0z" fill="none" stroke="currentColor" /></svg>
      <span class="admin-sr-only">置顶</span>
    </button>`;

  const listRow = (key: string, title: string): string => `
    <li class="admin-content-item" data-admin-content-item>
      <p class="admin-content-row-meta">2026-11-23</p>
      <div class="admin-content-item__title-row">
        <span class="admin-content-row-title" data-admin-content-row-title>${title}</span>
        <span class="admin-content-chip admin-content-chip--pin" data-admin-content-row-pin
          data-order-key="${key}" hidden>置顶</span>
        ${pinButton(key, title)}
      </div>
    </li>`;

  /** 与 AdminSeriesBand.astro 同构的系列带：<li data-admin-content-series-group> > details > summary + 成员 ol + 每组保存条。 */
  const seriesBandMarkup = (band: SeriesBand): string => `
    <li class="admin-content-series admin-content-series--band" data-admin-content-series-group="${band.slug}">
      <details class="admin-content-series-details">
        <summary class="admin-content-series-head admin-content-series-head--band">
          <span class="admin-content-series-head__title">
            <span class="admin-content-series-band__kind">内容系列</span>
            <strong class="admin-content-series-head__name">${band.name}</strong>
            <code class="admin-content-series-band__slug">${band.slug}</code>
          </span>
          <span class="admin-content-series-band__meta">
            <span class="admin-content-series-band__count">${band.rows.length} 篇</span>
            <span class="admin-content-series-head__dirty" data-admin-order-dirty hidden>未保存</span>
            <span class="admin-content-series-head__chevron" aria-hidden="true"></span>
          </span>
        </summary>
        <ol class="admin-content-series-versions admin-content-order-list"
          data-admin-order-unit="series:${band.slug}"
          data-admin-order-series-list="${band.slug}">
          ${band.rows.map((row, index) => `
            <li class="admin-content-item admin-content-item--series-list" data-admin-content-item
              data-admin-order-item data-order-id="${row.key}" data-order-entry-id="${row.entryId}"
              data-order-series-order="${row.seriesOrder}" data-order-title="${row.title}">
              <span class="admin-content-order-grip" role="button" tabindex="0" data-admin-order-handle
                aria-label="拾起 ${row.title}"></span>
              <span class="admin-content-order-position" data-admin-order-position aria-hidden="true">${index + 1}</span>
              <p class="admin-content-row-meta"><span data-admin-content-row-date>2026-11-2${index}</span></p>
              <div class="admin-content-item__title-row">
                <span class="admin-content-row-title" data-admin-content-row-title>${row.title}</span>
              </div>
              <div class="admin-content-item__actions"><a class="admin-btn" href="/admin/content/edit/">编辑</a></div>
            </li>`).join('')}
        </ol>
        <div class="admin-content-series-actions" data-admin-order-actions="series"
          data-admin-order-actions-scope="${band.slug}">
          <p class="admin-content-series-actions__status" data-admin-order-status data-state="idle" hidden></p>
          <span class="admin-content-series-actions__count" data-admin-order-count></span>
          <button type="button" class="admin-btn" data-admin-order-undo disabled>撤销</button>
          <button type="button" class="admin-btn" data-admin-order-save disabled>保存次序</button>
        </div>
      </details>
    </li>`;

  /**
   * 普通列表的缩略版：独立文章 3 行 + 2 个系列折叠带 + 1 个版本组。
   * `inlineSeriesAttr` 控制是否挂 `data-admin-content-inline-series`（04 在列表模板上挂载）。
   */
  const buildSeriesListFixture = (
    options: { inlineSeriesAttr?: boolean; seriesViewSlug?: string | null } = {}
  ): void => {
    const inlineSeriesAttr = options.inlineSeriesAttr === true;
    const seriesViewSlug = options.seriesViewSlug ?? null;
    document.body.innerHTML = `
      <section id="root" data-admin-content-root
        data-admin-content-collection="blog"
        data-admin-order-collection="blog"
        data-admin-order-endpoint="/api/admin/content/order/"
        data-admin-entry-endpoint="/api/admin/content/entry/"
        data-admin-order-state='${JSON.stringify(listPinState)}'
        ${inlineSeriesAttr ? 'data-admin-content-inline-series="true"' : ''}
        ${seriesViewSlug ? `data-admin-order-series="${seriesViewSlug}"` : ''}>
        <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
        <ol class="admin-content-list">
          <li class="admin-content-list-subhead" data-admin-content-subhead="standalone">
            <span class="admin-content-list-subhead__label">独立文章</span>
            <span class="admin-content-list-subhead__count">· 3 篇</span>
          </li>
          ${listRow('slug:a', 'Alpha')}
          ${listRow('slug:b', 'Bravo')}
          ${listRow(PINNED_KEY, 'Charlie')}
          <li class="admin-content-list-subhead" data-admin-content-subhead="series">
            <span class="admin-content-list-subhead__label">内容系列</span>
            <span class="admin-content-list-subhead__count">· ${SERIES_BANDS.length} 个系列</span>
          </li>
          ${SERIES_BANDS.map(seriesBandMarkup).join('')}
          <li class="admin-content-list-subhead" data-admin-content-subhead="version-group">
            <span class="admin-content-list-subhead__label">版本组</span>
            <span class="admin-content-list-subhead__count">· 1 个版本组</span>
          </li>
          <li class="admin-content-series" data-admin-content-version-group="g1">
            <details class="admin-content-series-details">
              <summary class="admin-content-series-head">
                <strong class="admin-content-series-head__name">演示修订</strong>
              </summary>
              <ol class="admin-content-series-versions">
                ${listRow('versionGroup:g1', '演示修订 v2')}
              </ol>
            </details>
          </li>
        </ol>
      </section>`;
  };

  const pinnedSection = (): HTMLElement | null =>
    document.querySelector('[data-admin-pinned-section]');
  const init = (): (() => void) => initAdminContentOrderMode({
    root: document,
    fetchImpl: vi.fn() as unknown as typeof fetch
  });

  it('列表渲染 2 个系列折叠带 + 内联根标记时，置顶区 / 全部取消置顶 / 行级标记照旧（ac-10）', () => {
    buildSeriesListFixture({ inlineSeriesAttr: true });
    init();

    const section = pinnedSection();
    expect(section).not.toBeNull();
    expect(document.querySelectorAll('[data-admin-unpin-all]')).toHaveLength(1);
    // 置顶单元被搬到置顶区之下，仍是同一行实例。
    const firstUnit = section!.nextElementSibling as HTMLElement;
    expect(firstUnit.querySelector(`[data-order-key="${PINNED_KEY}"]`)).not.toBeNull();
    expect(firstUnit.getAttribute('data-admin-content-pinned')).toBe('true');
    // 源分区计数跟着减一。
    const standaloneHead = document.querySelector('[data-admin-content-subhead="standalone"]') as HTMLElement;
    expect(standaloneHead.querySelector('.admin-content-list-subhead__count')?.textContent).toBe('· 2 篇');
    // 列表里两个系列带仍在原位（置顶只搬「展示单元」，不搬系列带，也不复制成员行）。
    const bands = Array.from(document.querySelectorAll('[data-admin-content-series-group]'));
    expect(bands).toHaveLength(SERIES_BANDS.length);
    for (const band of bands) {
      expect(band.parentElement?.classList.contains('admin-content-list')).toBe(true);
    }
    // 系列成员行不参与置顶（父级不是 ol.admin-content-list），不会被误标记。
    for (const row of Array.from(document.querySelectorAll('[data-admin-order-series-list] > li'))) {
      expect(row.hasAttribute('data-admin-content-pinned')).toBe(false);
    }
  });

  it('即使模板漏挂内联根标记，列表也不会因为系列 unit 关掉置顶（判据回到「是否单系列视图」）', () => {
    buildSeriesListFixture({ inlineSeriesAttr: false });
    init();

    expect(pinnedSection()).not.toBeNull();
    expect(document.querySelectorAll('[data-admin-unpin-all]')).toHaveLength(1);
    expect(document.querySelector(`[data-order-key="${PINNED_KEY}"]`)?.closest('li')
      ?.getAttribute('data-admin-content-pinned')).toBe('true');
  });

  it('单系列视图（root 上有 data-admin-order-series）仍不进置顶模式：没有置顶区 / 去掉全部置顶', () => {
    buildSeriesListFixture({ seriesViewSlug: 'admin-ux-demo' });
    init();

    expect(pinnedSection()).toBeNull();
    expect(document.querySelectorAll('[data-admin-unpin-all]')).toHaveLength(0);
  });

  it('源码契约：isListPinMode 的判据是「是否单系列视图」，不是「页面上有没有系列 unit」', async () => {
    const source = await readOrderModeSources();

    // 列表模板挂的根标记 + 单系列视图判据。
    // 属性名常量集中在 `order-mode-dom.ts` 的 ORDER_ATTRS（拆分后不再是一条 const 语句）。
    expect(source).toContain("ORDER_INLINE_SERIES_ATTR: 'data-admin-content-inline-series'");
    expect(source).toContain('const isInlineSeriesList = root.hasAttribute(ORDER_INLINE_SERIES_ATTR)');
    expect(source).toContain('const isSeriesViewMode = !isManualMode && !isInlineSeriesList && Boolean(rootSeriesSlug)');
    expect(source).toContain('const isSeriesMode = isSeriesViewMode && seriesUnits().length > 0');
    expect(source).toContain('const isListPinMode = !isManualMode && !isSeriesMode');
    // `_order.json` 的保存只属于排序模式：列表页现在也有系列 unit，守卫必须显式写 isManualMode。
    expect(source).toContain('if (flags.busy || !isManualMode) return;');
  });
});
