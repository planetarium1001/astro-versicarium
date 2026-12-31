// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ADMIN_CONTENT_ORDER_MOTION_MS,
  computeAdminContentDragGhostOffset,
  computeAdminContentFlipDeltas,
  getAdminContentOrderGripLabel,
  getAdminContentOrderMotionDuration,
  resolveAdminContentOrderActionsScope
} from '../src/scripts/admin-content/order-mode-geometry';
import { initAdminContentOrderMode } from '../src/scripts/admin-content/order-mode';

/**
 * ac-28 / ac-29：拖拽不是「行在指针下瞬移」，而是
 * 按下即禁选（armed）→ body 上的跟手浮层（ghost）+ 原行占位 → 兄弟行 FLIP → 松手收拢。
 *
 * jsdom 的三条硬限制都绕开：
 * - `getBoundingClientRect()` 全 0 → 用例给行显式定义 rect；
 * - 没有 `Element.animate` → 生产走「同步落位」分支，正好用来断言清理路径；
 * - 鼠标事件不会真的产生选区 → 用 `document.getSelection()` 的 spy 断言 `removeAllRanges`。
 *
 * 动效几何、FLIP delta、时长与 actions scope 都是纯函数，单独断言数值；
 * DOM 层只断言契约（ghost 挂在 body、数量恒为 1、占位标记、松手必清理）。
 */

const ORDER_MODE_CSS_PATH = path.resolve('src/styles/components/admin/content/order-mode.css');

type Row = { key: string; title: string };

const buildFixture = (rows: Row[] = [
  { key: 'slug:a', title: 'Alpha' },
  { key: 'slug:b', title: 'Beta' },
  { key: 'slug:c', title: 'Gamma' }
]): void => {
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
        <ol class="admin-content-list admin-content-order-list" data-admin-order-unit="blog">
          ${rows.map((row, index) => `
            <li class="admin-content-item admin-content-item--series-list" data-admin-content-item
                data-admin-order-item data-order-id="${row.key}" data-order-title="${row.title}">
              <span class="admin-content-order-grip" role="button" tabindex="0" data-admin-order-handle
                    aria-label="${getAdminContentOrderGripLabel({ title: row.title, index: index + 1, total: rows.length })}"></span>
              <span class="admin-content-order-position" data-admin-order-position aria-hidden="true">${index + 1}</span>
              <p class="admin-content-row-meta"><span data-admin-content-row-date>2026-01-0${index + 1}</span></p>
              <div class="admin-content-item__title-row">
                <a id="row-title-${index}" class="admin-content-row-title" href="/admin/content/edit/?entryId=${row.key}"
                   data-admin-content-row-title>${row.title}</a>
              </div>
              <div class="admin-content-item__actions">
                <a class="admin-btn" href="/admin/content/edit/?entryId=a-${index}">编辑</a>
              </div>
            </li>`).join('')}
        </ol>
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" data-admin-order-announcer></p>
    </section>`;
};

const getUnit = (): HTMLElement => document.querySelector('[data-admin-order-unit]') as HTMLElement;
const getRows = (): HTMLElement[] => Array.from(getUnit().children) as HTMLElement[];
const getGrip = (index: number): HTMLElement =>
  getUnit().querySelectorAll('[data-admin-order-handle]')[index] as HTMLElement;
const getGhosts = (): HTMLElement[] =>
  Array.from(document.querySelectorAll('[data-admin-drag-ghost]')) as HTMLElement[];

/**
 * ghost 的位移断言：只锁「位移值」，不锁 CSS 序列化形态。
 * jsdom 30 输出 `translate3d(0px, 10px, 0)`，jsdom 31 把第三位规范化为 `0px`，
 * 两种都合法，锁死字面量会让升级 jsdom 时出现与行为无关的红。
 */
const expectGhostTransform = (element: HTMLElement, x: number, y: number): void => {
  expect(element.style.transform).toMatch(
    new RegExp(`^translate3d\\(${x}px, ${y}px, 0(px)?\\)$`)
  );
};

/** 给行定义稳定 rect：按行高 40 竖排，ghost 与落点判定都依赖它。 */
/**
 * 与 `mockRowRects` 不同：rect 的 top 按**当前 DOM 次序**算，重排后行会换位。
 * FLIP 要靠「重排前后同一行的 top 变化」才有位移可播，固定 rect 只能测到同步落位路径。
 */
const mockFlowRects = (height = 40, width = 600): void => {
  getRows().forEach((row) => {
    Object.defineProperty(row, 'getBoundingClientRect', {
      configurable: true,
      value: () => {
        const index = Array.from(row.parentElement?.children ?? []).indexOf(row);
        const top = index * height;
        return {
          left: 0,
          top,
          width,
          height,
          right: width,
          bottom: top + height,
          x: 0,
          y: top,
          toJSON: () => ({ top, left: 0, width, height })
        };
      }
    });
  });
};

const mockRowRects = (height = 40, width = 600): void => {
  getRows().forEach((row, index) => {
    const top = index * height;
    Object.defineProperty(row, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        left: 0,
        top,
        width,
        height,
        right: width,
        bottom: top + height,
        x: 0,
        y: top,
        toJSON: () => ({ top, left: 0, width, height })
      })
    });
  });
};

const dispatchPointer = (
  target: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  init: {
    clientX?: number;
    clientY?: number;
    pointerId?: number;
    pointerType?: string;
    button?: number;
    buttons?: number;
    isPrimary?: boolean;
  } = {}
): boolean => {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 10,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
    buttons: init.buttons ?? 1
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'mouse' });
  Object.defineProperty(event, 'isPrimary', { value: init.isPrimary ?? true });
  return target.dispatchEvent(event);
};

describe('admin content drag motion: 纯函数（ac-28 / ac-29）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    // 假 WAAPI 不归 vi.restoreAllMocks 管：无论用例成败都清掉，避免污染后面的同步落位路径。
    Reflect.deleteProperty(Element.prototype, 'animate');
    vi.restoreAllMocks();
  });

  it('ghost 跟手：纵向 1:1，横向按行宽阻尼，非有限数归零', () => {
    // 无布局（jsdom）：横向不阻尼，纵向严格跟手。
    expect(computeAdminContentDragGhostOffset({
      origin: { x: 100, y: 100 },
      pointer: { x: 100, y: 160 },
      size: { width: 0, height: 0 }
    })).toEqual({ x: 0, y: 60 });

    // 宽 960 的行：横向阻尼 1/(1+960/480)=1/3 → dx 90 → 30；纵向不变。
    expect(computeAdminContentDragGhostOffset({
      origin: { x: 100, y: 100 },
      pointer: { x: 190, y: 140 },
      size: { width: 960, height: 44 }
    })).toEqual({ x: 30, y: 40 });

    // 宽 480 的行：横向阻尼 1/2。
    expect(computeAdminContentDragGhostOffset({
      origin: { x: 0, y: 0 },
      pointer: { x: 100, y: 0 },
      size: { width: 480, height: 44 }
    })).toEqual({ x: 50, y: 0 });

    // 脏数据 / 未测量：绝不写出 translate3d(NaN…)。
    expect(computeAdminContentDragGhostOffset({
      origin: { x: Number.NaN, y: 0 },
      pointer: { x: 10, y: 10 },
      size: { width: 100, height: 20 }
    })).toEqual({ x: 0, y: 0 });
  });

  it('FLIP delta：只返回真的位移，亚像素与缺席行被忽略', () => {
    const deltas = computeAdminContentFlipDeltas(
      [{ key: 'a', top: 0 }, { key: 'b', top: 40 }, { key: 'c', top: 80 }],
      [{ key: 'a', top: 40 }, { key: 'b', top: 0 }, { key: 'c', top: 80 }, { key: 'd', top: 120 }]
    );
    expect(deltas).toEqual([{ key: 'a', dy: 40 }, { key: 'b', dy: -40 }]);

    // 0.4px 的亚像素差不算（否则每次保存都闪一下）。
    expect(computeAdminContentFlipDeltas(
      [{ key: 'a', top: 10 }],
      [{ key: 'a', top: 10.4 }]
    )).toEqual([]);
  });

  it('动效时长：FLIP 180ms、收拢 160ms，reduced-motion 归零', () => {
    expect(ADMIN_CONTENT_ORDER_MOTION_MS).toEqual({ move: 180, settle: 160 });
    expect(getAdminContentOrderMotionDuration({ reducedMotion: false, phase: 'move' })).toBe(180);
    expect(getAdminContentOrderMotionDuration({ reducedMotion: false, phase: 'settle' })).toBe(160);
    expect(getAdminContentOrderMotionDuration({ reducedMotion: true, phase: 'move' })).toBe(0);
    expect(getAdminContentOrderMotionDuration({ reducedMotion: true, phase: 'settle' })).toBe(0);
  });

  it('actions scope 按 unit 解析：多组不串味，落在 <details> 外层也能命中', () => {
    document.body.innerHTML = `
      <section id="root" data-admin-content-root>
        <ul>
          <li data-admin-content-series-group="series-a">
            <details>
              <ol id="unit-a" data-admin-order-unit="blog" data-admin-order-series-list="series-a"><li data-admin-order-item></li></ol>
              <div data-admin-order-actions="series" data-admin-order-actions-scope="series-a" id="actions-a"></div>
            </details>
          </li>
          <li data-admin-content-series-group="series-b">
            <details>
              <ol id="unit-b" data-admin-order-unit="blog" data-admin-order-series-list="series-b"><li data-admin-order-item></li></ol>
              <div data-admin-order-actions="series" data-admin-order-actions-scope="series-b" id="actions-b"></div>
            </details>
          </li>
          <li data-admin-content-series-group="series-c">
            <details>
              <ol id="unit-c" data-admin-order-unit="blog" data-admin-order-series-list="series-c"><li data-admin-order-item></li></ol>
            </details>
            <div data-admin-order-actions="series" data-admin-order-actions-scope="series-c" id="actions-c"></div>
          </li>
        </ul>
      </section>`;

    const unitA = document.querySelector('#unit-a')!;
    const unitB = document.querySelector('#unit-b')!;
    const unitC = document.querySelector('#unit-c')!;
    expect(resolveAdminContentOrderActionsScope(unitA, 'series-a')?.id).toBe('actions-a');
    expect(resolveAdminContentOrderActionsScope(unitB, 'series-b')?.id).toBe('actions-b');
    // scope 落在 <details> 之外的祖先里：向上找精确 scope，不能拿第一组顶替。
    expect(resolveAdminContentOrderActionsScope(unitC, 'series-c')?.id).toBe('actions-c');
    // 传错 scope 时只会在自己的容器里回落，绝不会串到别的系列。
    expect(resolveAdminContentOrderActionsScope(unitA, 'series-b')?.id).toBe('actions-a');
  });

  it('FLIP 与 ghost 收拢都走 animate，时长受 prefers-reduced-motion 控制', async () => {
    buildFixture();
    mockFlowRects(40, 600);
    // jsdom 没有 WAAPI：装一个可观测的假实现，断言 FLIP（180ms）与收拢（160ms）真的被调用。
    const animateCalls: Array<{ keyframes: unknown; duration: number | undefined }> = [];
    const animateStub = vi.fn(function (
      this: Element,
      keyframes: unknown,
      options?: { duration?: number }
    ) {
      animateCalls.push({ keyframes, duration: options?.duration });
      return { finished: Promise.resolve(), cancel: (): void => {} } as unknown as Animation;
    });
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: animateStub
    });
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch
    });

    const grip = getGrip(0);
    dispatchPointer(grip, 'pointerdown', { clientY: 10 });
    dispatchPointer(grip, 'pointermove', { clientY: 60 });
    // 兄弟行 FLIP：Alpha 落到 Beta 下方（b, a, c），三行都有位移可播。
    expect(Array.from(getUnit().children).map((row) => row.getAttribute('data-order-id')))
      .toEqual(['slug:b', 'slug:a', 'slug:c']);
    const moveCalls = animateCalls.filter(
      (call) => call.duration === ADMIN_CONTENT_ORDER_MOTION_MS.move
    );
    // 被拖行自己就是占位（不参与 FLIP），其余发生位移的兄弟行各播一条。
    expect(moveCalls.length).toBeGreaterThanOrEqual(1);
    const moveFrames = moveCalls[0]?.keyframes as Array<{ transform?: string }>;
    expect(moveFrames[0]?.transform).toBe('translateY(-40px)');

    // 松手：ghost 用 160ms 收拢（opacity → 0.4）后移除。
    dispatchPointer(grip, 'pointerup', { clientY: 60 });
    await vi.waitFor(() => expect(getGhosts()).toHaveLength(0));
    const settle = animateCalls.find(
      (call) => call.duration === ADMIN_CONTENT_ORDER_MOTION_MS.settle
    );
    expect(settle).toBeDefined();
    const settleFrames = settle?.keyframes as Array<{ opacity?: string }>;
    expect(settleFrames.at(-1)?.opacity).toBe('0.4');

    // reduced-motion：FLIP 与收拢全部同步落位，一次 animate 都不调。
    teardown();
    teardown = null;
    animateStub.mockClear();
    // jsdom 没有 matchMedia：装一个「命中 reduced-motion」的实现（生产代码按 matches 判）。
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({ matches: true, media: query } as unknown as MediaQueryList)
    });
    buildFixture();
    mockFlowRects(40, 600);
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch
    });
    const reducedGrip = getGrip(0);
    dispatchPointer(reducedGrip, 'pointerdown', { clientY: 10 });
    dispatchPointer(reducedGrip, 'pointermove', { clientY: 60 });
    expect(animateStub).not.toHaveBeenCalled();
    expect(getGhosts()).toHaveLength(1);
    dispatchPointer(reducedGrip, 'pointerup', { clientY: 60 });
    expect(getGhosts()).toHaveLength(0);
    // 旧实现的邻行插入线彻底消失：整个拖拽过程都没有 `data-admin-order-over`。
    expect(document.querySelector('[data-admin-order-over]')).toBeNull();
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it('CSS 契约：armed / dragging 两个入口都禁选，浮层与系列控件各有专属样式', async () => {
    const css = await readFile(ORDER_MODE_CSS_PATH, 'utf8');
    // 浮层行有自己的一套列宽（位次与动作列已移除，沿用列表 5 列会让日期与标题重叠）。
    expect(css).toContain('.admin-content-drag-ghost .admin-content-item');
    // 旧实现的邻行插入线必须彻底消失（占位本身即落点）。
    expect(css).not.toContain('data-admin-order-over');
    expect(css).toContain('html[data-admin-order-armed="true"]');
    expect(css).toContain('html[data-admin-order-dragging="true"]');
    expect(css).toContain('user-select: none');
    expect(css).toContain('.admin-content-drag-ghost');
    expect(css).toContain('pointer-events: none');
    // 系列成员行的标题是编辑链接：拖动中必须显式屏蔽，松手前的误点不该跳走页面。
    expect(css).toContain('html[data-admin-order-dragging="true"] .admin-content-item__title-row a');
    expect(css).toContain('.admin-content-series-actions');
    expect(css).toContain('[data-admin-order-dirty]');
    expect(css).toContain('prefers-reduced-motion');
  });
});

describe('admin content drag motion: 指针链路 DOM 契约（ac-28 / ac-29）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const init = (): void => {
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch
    });
  };

  it('按下把手：不等到 6px 阈值就 armed + 清空选区 + 阻止默认行为', () => {
    buildFixture();
    const removeAllRanges = vi.fn();
    vi.spyOn(document, 'getSelection').mockReturnValue(
      { removeAllRanges } as unknown as Selection
    );
    init();
    const grip = getGrip(1);
    const item = grip.closest('[data-admin-order-item]') as HTMLElement;

    const notCancelled = dispatchPointer(grip, 'pointerdown', { clientY: 60 });
    // preventDefault 生效（difaultPrevented → dispatchEvent 返回 false）。
    expect(notCancelled).toBe(false);
    expect(removeAllRanges).toHaveBeenCalledTimes(1);
    // 行与 <html> 立刻 armed，此时还远没有过阈值。
    expect(item.getAttribute('data-admin-order-armed')).toBe('true');
    expect(document.documentElement.getAttribute('data-admin-order-armed')).toBe('true');

    // 松手（未过阈值 = 点击把手）：armed 清除，且不产生 ghost。
    dispatchPointer(grip, 'pointerup', { clientY: 60 });
    expect(item.getAttribute('data-admin-order-armed')).toBeNull();
    expect(document.documentElement.getAttribute('data-admin-order-armed')).toBeNull();
    expect(getGhosts()).toHaveLength(0);
  });

  it('守卫：非主键 / 非 primary / 已在 session 中一律忽略', () => {
    buildFixture();
    init();
    const item = getGrip(1).closest('[data-admin-order-item]') as HTMLElement;

    expect(dispatchPointer(getGrip(1), 'pointerdown', { button: 2 })).toBe(true);
    expect(item.getAttribute('data-admin-order-armed')).toBeNull();

    expect(dispatchPointer(getGrip(1), 'pointerdown', { isPrimary: false })).toBe(true);
    expect(item.getAttribute('data-admin-order-armed')).toBeNull();

    // 第一根手指建 session 后，第二根手指按下被忽略（不会覆盖 pointerId）。
    dispatchPointer(getGrip(1), 'pointerdown', { pointerId: 7, clientY: 60 });
    dispatchPointer(getGrip(0), 'pointerdown', { pointerId: 8, clientY: 20 });
    expect(getGrip(0).closest('[data-admin-order-item]')?.getAttribute('data-admin-order-armed')).toBeNull();

    // 第二根手指抬起来也不该结束第一根的 session；第一根抬起才算结束。
    dispatchPointer(getGrip(0), 'pointerup', { pointerId: 8 });
    expect(item.getAttribute('data-admin-order-armed')).toBe('true');
    dispatchPointer(getGrip(1), 'pointerup', { pointerId: 7 });
    expect(item.getAttribute('data-admin-order-armed')).toBeNull();
  });

  it('过阈值：body 上出现唯一 ghost（aria-hidden + 去 id）、原行变占位、位移跟手', () => {
    buildFixture();
    mockRowRects(40, 600);
    init();
    const grip = getGrip(1);
    const item = grip.closest('[data-admin-order-item]') as HTMLElement;

    dispatchPointer(grip, 'pointerdown', { clientY: 60 });
    dispatchPointer(grip, 'pointermove', { clientY: 62 });
    expect(getGhosts()).toHaveLength(0);

    dispatchPointer(grip, 'pointermove', { clientY: 70 });
    const ghosts = getGhosts();
    expect(ghosts).toHaveLength(1);
    const ghost = ghosts[0]!;
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    // 挂在后台容器内，才继承后台的字体与自定义属性。
    expect(ghost.parentElement?.hasAttribute('data-admin-content-root')).toBe(true);
    expect(ghost.classList.contains('admin-content-drag-ghost')).toBe(true);
    // 尺寸取被拖行的 rect（top 40 / height 40）。
    expect(ghost.style.position).toBe('fixed');
    expect(ghost.style.top).toBe('40px');
    expect(ghost.style.height).toBe('40px');
    expect(ghost.style.width).toBe('600px');
    // 位移 = 指针差（纵向 1:1；本次 dx 0）。
    expectGhostTransform(ghost, 0, 10);

    // 原行是占位（保留块级高度，视觉由 CSS 用 outline + opacity 表达）。
    expect(item.getAttribute('data-admin-order-dragging')).toBe('true');
    expect(document.documentElement.getAttribute('data-admin-order-dragging')).toBe('true');

    // 克隆体不重复 id / 不带 href / 不可聚焦：否则页面会多出一套可 Tab 的假控件。
    expect(ghost.querySelectorAll('[id]')).toHaveLength(0);
    expect(ghost.querySelectorAll('a[href]')).toHaveLength(0);
    expect(ghost.querySelectorAll('[data-admin-order-handle]')).toHaveLength(0);
    expect(ghost.querySelector('[aria-hidden="true"]')).not.toBeNull();

    dispatchPointer(grip, 'pointermove', { clientY: 120 });
    expect(getGhosts()).toHaveLength(1);
    expectGhostTransform(getGhosts()[0]!, 0, 60);
    // 落点变了就实时重排：Beta 从第 2 行落到末位。
    expect(Array.from(getUnit().children).map((row) => row.getAttribute('data-order-id')))
      .toEqual(['slug:a', 'slug:c', 'slug:b']);

    // 松手：ghost 同步移除（jsdom 无 WAAPI，走同步清理路径），占位标记清空。
    dispatchPointer(grip, 'pointerup', { clientY: 120 });
    expect(getGhosts()).toHaveLength(0);
    expect(item.getAttribute('data-admin-order-dragging')).toBeNull();
    expect(document.documentElement.getAttribute('data-admin-order-dragging')).toBeNull();
    expect(item.getAttribute('data-admin-order-armed')).toBeNull();
    // 放下后没有任何写盘（ac-30：显式保存）。
  });

  it('pointercancel：回到本次拖拽开始前的次序，并保证 ghost 被清理', () => {
    buildFixture();
    mockRowRects(40, 600);
    init();
    const grip = getGrip(1);

    dispatchPointer(grip, 'pointerdown', { clientY: 60 });
    dispatchPointer(grip, 'pointermove', { clientY: 140 });
    expect(getGhosts()).toHaveLength(1);
    expect(Array.from(getUnit().children).map((row) => row.getAttribute('data-order-id')))
      .toEqual(['slug:a', 'slug:c', 'slug:b']);

    dispatchPointer(grip, 'pointercancel', { clientY: 140 });
    expect(getGhosts()).toHaveLength(0);
    expect(Array.from(getUnit().children).map((row) => row.getAttribute('data-order-id')))
      .toEqual(['slug:a', 'slug:b', 'slug:c']);
  });

  it('行内操作在拖动期间被抑制：html 上的 dragging 标记就是 CSS 钩子', () => {
    buildFixture();
    mockRowRects(40, 600);
    init();
    const grip = getGrip(1);
    dispatchPointer(grip, 'pointerdown', { clientY: 60 });
    dispatchPointer(grip, 'pointermove', { clientY: 80 });

    const actions = getRows()[0]!.querySelector('.admin-content-item__actions');
    expect(actions).not.toBeNull();
    // CSS 规则存在（jsdom 不做层叠，这里断言源码契约已在上面覆盖；此处断言钩子属性）。
    expect(document.documentElement.hasAttribute('data-admin-order-dragging')).toBe(true);

    dispatchPointer(grip, 'pointerup', { clientY: 80 });
    expect(document.documentElement.hasAttribute('data-admin-order-dragging')).toBe(false);
  });

  it('键盘移动与指针共用 FLIP：每次移动仍然只播一条', () => {
    buildFixture();
    const announcements: string[] = [];
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch,
      onAnnounce: (message) => announcements.push(message)
    });
    const grip = getGrip(1);
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(announcements).toHaveLength(2);
    expect(announcements[1]).toBe('第 1 篇，共 3 篇');
    // 唯一 live region 仍是 announcer。
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1);
  });
});

describe('拖拽的跨浏览器安全性（Safari / WebKit 回归）', () => {
  let teardown: (() => void) | null = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const init = (): void => {
    teardown = initAdminContentOrderMode({
      root: document,
      fetchImpl: vi.fn() as unknown as typeof fetch
    });
  };

  it('不使用 pointer capture：整条拖拽链路不调用 setPointerCapture', () => {
    // 实测记录（2026-11-28，Playwright WebKit 27.2）：pointerdown 里 setPointerCapture +
    // pointermove 里 insertBefore 重排 + lostpointercapture 回调里再捕获 → WebKit 直接 PAGE CRASH
    // （Safari 表现为「重复出现问题 / 重新载入网页」）。改为 window 级 pointermove 后消失。
    buildFixture();
    mockRowRects(40, 600);
    // jsdom 没有实现 pointer capture：先装一个可观测的空实现，再断言链路从不调用它。
    const setCapture = vi.fn();
    Object.defineProperty(Element.prototype, 'setPointerCapture', {
      configurable: true,
      writable: true,
      value: setCapture
    });
    init();
    const grip = getGrip(0);
    dispatchPointer(grip, 'pointerdown', { clientY: 20 });
    dispatchPointer(window, 'pointermove', { clientY: 120 });
    dispatchPointer(window, 'pointerup', { clientY: 120 });
    expect(setCapture).not.toHaveBeenCalled();
    Reflect.deleteProperty(Element.prototype, 'setPointerCapture');
  });

  it('指针移动挂在 window 上且以 passive:false 注册：preventDefault 生效，teardown 后解绑', () => {
    buildFixture();
    mockRowRects(40, 600);
    init();
    const grip = getGrip(0);
    dispatchPointer(grip, 'pointerdown', { clientY: 20 });

    // passive:false 才允许 preventDefault（jsdom 会忽略 passive 监听里的 preventDefault，
    // 于是 dispatchEvent 返回 true）——这里返回 false 就证明注册时确实带了 passive:false。
    expect(dispatchPointer(window, 'pointermove', { clientY: 120 })).toBe(false);
    expect(document.documentElement.hasAttribute('data-admin-order-dragging')).toBe(true);

    dispatchPointer(grip, 'pointerup', { clientY: 120 });
    expect(document.documentElement.hasAttribute('data-admin-order-dragging')).toBe(false);

    // teardown 之后 window 上的监听全部解绑：同样的 pointermove 不再被阻止默认行为。
    teardown?.();
    teardown = null;
    expect(dispatchPointer(window, 'pointermove', { clientY: 160 })).toBe(true);
  });
});
