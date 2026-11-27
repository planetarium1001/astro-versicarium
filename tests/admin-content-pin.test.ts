// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { applyContentOrder, createEmptyContentOrderDoc } from '../src/lib/content-order';
import { ADMIN_CONTENT_ACTION_COPY, ADMIN_CONTENT_ORDER_COPY } from '../src/lib/admin-console/content-copy';
import {
  buildAdminContentOrderApplyRequest,
  buildAdminContentPinRequest,
  computeAdminContentPinToggle,
  initAdminContentOrderMode
} from '../src/scripts/admin-content/order-mode';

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
const ORDER_MODE_PATH = path.resolve('src/scripts/admin-content/order-mode.ts');
const MEMBERSHIP_BIND_PATH = path.resolve('src/scripts/admin-content/membership-bind.ts');
const PIN_TITLE_UNPIN = '取消置顶，按日期插回';
const PIN_TITLE_PIN = '置顶到列表最前';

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
      readFile(ORDER_MODE_PATH, 'utf8'),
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
