// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { initAdminContentOrderMode } from '../src/scripts/admin-content/order-mode';

/**
 * U10 / ac-21：`?sort=title|recent` 时，普通列表的置顶布局不得把服务端排序改回手工顺序。
 *
 * 回归背景：`syncPinnedSection()` 在普通列表恒按 `_order.json` 的 `pinned + order` 名次整体
 * 重排展示单元；`sort=title` 的列表在浏览器里因此被还原成 `sort=manual` 的顺序，排序控件
 * 看起来「点了没反应」。本用例把三条约束固定下来：
 * 1. 非 manual 排序：DOM 顺序保持服务端输出（不动），不建置顶区；
 * 2. 非 manual 排序：行内置顶控件禁用，并给出「切回默认顺序」的可见提示；
 * 3. manual 排序：置顶区 / 单元搬移 / 排序行为保持原样（回归保护）。
 *
 * 测试数据刻意让「标题序（c,a,b）」与「手工序（a,b,c）」不同，否则顺序相同无法区分。
 */

const PIN_SORT_HINT_ATTR = 'data-admin-pin-sort-hint';
const SORT_ATTR = 'data-admin-content-sort';

const DEFAULT_TITLES: Record<string, string> = {
  'slug:a': 'Bravo',
  'slug:b': 'Charlie',
  'slug:c': 'Alpha'
};
/** 服务端 `sort=title` 的输出顺序（Alpha / Bravo / Charlie）。 */
const TITLE_ORDER_ROWS = ['slug:c', 'slug:a', 'slug:b'];
const MANUAL_ORDER = ['slug:a', 'slug:b', 'slug:c'];

const buildFixture = (options: {
  sort?: string;
  pinned?: string[];
  order?: string[];
  rows?: string[];
} = {}): void => {
  const pinned = options.pinned ?? [];
  const order = options.order ?? MANUAL_ORDER;
  const rows = options.rows ?? TITLE_ORDER_ROWS;
  const state = {
    revision: 'rev-sort-pin-1',
    pinned,
    order,
    dates: { 'slug:a': 300, 'slug:b': 200, 'slug:c': 100 }
  };
  const sortAttr = options.sort === undefined ? '' : ` ${SORT_ATTR}="${options.sort}"`;
  document.body.innerHTML = `
    <section id="root" data-admin-content-root
      data-admin-content-collection="blog"
      data-admin-order-collection="blog"
      data-admin-order-endpoint="/api/admin/content/order/"
      data-admin-order-state='${JSON.stringify(state)}'
      data-admin-content-inline-series${sortAttr}>
      <ol class="admin-content-list">
        <li class="admin-content-list-subhead" data-admin-content-subhead="standalone">
          <span class="admin-content-list-subhead__label">独立文章</span>
          <span class="admin-content-list-subhead__count">· 3 篇</span>
        </li>
        ${rows.map((key) => `
        <li class="admin-content-item" data-admin-content-item data-order-id="${key}">
          <span class="admin-content-row-mark admin-content-row-mark--pin" data-admin-content-row-pin hidden>置顶</span>
          <button type="button" class="admin-content-pin-toggle" data-admin-content-pin
            data-order-key="${key}" data-order-title="${DEFAULT_TITLES[key]}"
            data-pinned="false" aria-pressed="false"
            aria-label="置顶 ${DEFAULT_TITLES[key]}" title="置顶到列表最前">置顶</button>
        </li>`).join('')}
      </ol>
      <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
    </section>`;
};

const startOrderMode = (): (() => void) =>
  initAdminContentOrderMode({
    root: document,
    fetchImpl: (async () => {
      throw new Error('U10 用例不应发起写请求');
    }) as unknown as typeof fetch
  });

const rowOrder = (): string[] =>
  Array.from(document.querySelectorAll('[data-admin-content-item]')).map(
    (row) => row.getAttribute('data-order-id') ?? ''
  );

const pinButtons = (): HTMLButtonElement[] =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('[data-admin-content-pin]'));

afterEach(() => {
  document.body.innerHTML = '';
});

describe('U10 非 manual 排序：置顶布局不覆盖服务端顺序（ac-21）', () => {
  it('sort=title：初始化后行顺序保持服务端标题序，且不创建置顶区', () => {
    buildFixture({ sort: 'title' });
    startOrderMode();

    expect(rowOrder()).toEqual(TITLE_ORDER_ROWS);
    expect(document.querySelector('[data-admin-pinned-section]')).toBeNull();
  });

  it('sort=recent：行顺序同样不被置顶快照改写', () => {
    buildFixture({ sort: 'recent' });
    startOrderMode();

    expect(rowOrder()).toEqual(TITLE_ORDER_ROWS);
  });

  it('sort=title + 已有置顶键：不搬动置顶行，也不建置顶区', () => {
    buildFixture({ sort: 'title', pinned: ['slug:c'], order: ['slug:a', 'slug:b'] });
    startOrderMode();

    expect(rowOrder()).toEqual(TITLE_ORDER_ROWS);
    expect(document.querySelector('[data-admin-pinned-section]')).toBeNull();
    expect(document.querySelectorAll('[data-admin-content-pinned]').length).toBe(0);
  });

  it('sort=title：置顶控件禁用并给出「切回默认顺序」的可见提示', () => {
    buildFixture({ sort: 'title' });
    startOrderMode();

    const hint = document.querySelector(`[${PIN_SORT_HINT_ATTR}]`);
    expect(hint).not.toBeNull();
    expect(hint?.textContent ?? '').toContain('默认顺序');

    const buttons = pinButtons();
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      // 置顶控件在非 manual 排序下隐藏且不可交互（hidden + aria-disabled）；
      // 不再依赖原生 disabled：core.refreshControls 会在非 busy 时清掉它。
      expect(button.hidden).toBe(true);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.getAttribute('title') ?? '').toContain('默认顺序');
      expect(button.getAttribute('aria-label') ?? '').toContain('默认顺序');
    }
  });

  it('sort=title：置顶行内徽标不再显示（避免与标题排序冲突）', () => {
    buildFixture({ sort: 'title', pinned: ['slug:b'] });
    startOrderMode();

    for (const badge of Array.from(document.querySelectorAll<HTMLElement>('[data-admin-content-row-pin]'))) {
      expect(badge.hidden).toBe(true);
    }
  });
});

describe('U10 manual 排序：置顶与排序行为保持不变（回归保护）', () => {
  it('manual：按 pinned + order 名次重排，且不出现排序锁定提示', () => {
    buildFixture({ sort: 'manual' });
    startOrderMode();

    expect(rowOrder()).toEqual(MANUAL_ORDER);
    expect(document.querySelector(`[${PIN_SORT_HINT_ATTR}]`)).toBeNull();
    for (const button of pinButtons()) {
      expect(button.disabled).toBe(false);
    }
  });

  it('缺省排序属性（旧 SSR / HMR 快照）按 manual 处理', () => {
    buildFixture();
    startOrderMode();

    expect(rowOrder()).toEqual(MANUAL_ORDER);
  });

  it('manual + 置顶键：置顶单元被搬到列表顶部的新分区，控件可用', () => {
    buildFixture({ sort: 'manual', pinned: ['slug:c'], order: ['slug:a', 'slug:b'] });
    startOrderMode();

    const pinnedSection = document.querySelector('[data-admin-pinned-section]');
    expect(pinnedSection).not.toBeNull();
    expect(rowOrder()[0]).toBe('slug:c');
    for (const button of pinButtons()) {
      expect(button.disabled).toBe(false);
    }
  });

  it('先以 title 初始化、再以 manual 重放（HMR）时解除锁定并恢复排序', () => {
    buildFixture({ sort: 'title' });
    const teardown = startOrderMode();
    expect(rowOrder()).toEqual(TITLE_ORDER_ROWS);

    teardown();
    document.querySelector('#root')?.setAttribute(SORT_ATTR, 'manual');
    startOrderMode();

    expect(rowOrder()).toEqual(MANUAL_ORDER);
    expect(document.querySelector(`[${PIN_SORT_HINT_ATTR}]`)).toBeNull();
    for (const button of pinButtons()) {
      expect(button.hidden).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBeNull();
    }
  });
});

describe('U10 源码契约：排序态由 SSR 暴露给客户端', () => {
  it('列表根节点渲染 data-admin-content-sort（来源 = filterState.sort）', async () => {
    const source = await readFile(path.resolve('src/pages/admin/content/index.astro'), 'utf8');
    expect(source).toContain('data-admin-content-sort={pageData.filterState.sort}');
    expect(source).toContain('data-admin-content-root');
  });

  it('pin 模块读取该属性，并在非 manual 时跳过置顶布局', async () => {
    const source = await readFile(path.resolve('src/scripts/admin-content/order-mode-pin.ts'), 'utf8');
    expect(source).toContain('data-admin-content-sort');
    expect(source).toContain('contentSort !== CONTENT_SORT_MANUAL');
    expect(source).toContain('syncPinnedSection');
  });
});
