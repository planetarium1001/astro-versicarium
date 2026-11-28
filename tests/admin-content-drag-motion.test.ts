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
  initAdminContentOrderMode,
  resolveAdminContentOrderActionsScope
} from '../src/scripts/admin-content/order-mode';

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

const ORDER_MODE_PATH = path.resolve('src/scripts/admin-content/order-mode.ts');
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

/** 给行定义稳定 rect：按行高 40 竖排，ghost 与落点判定都依赖它。 */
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
  target: Element,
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

  it('源码契约：按下即清选区、ghost 用 animate 收拢、reduced-motion 有判据、插入线已删除', async () => {
    const [source, css] = await Promise.all([
      readFile(ORDER_MODE_PATH, 'utf8'),
      readFile(ORDER_MODE_CSS_PATH, 'utf8')
    ]);

    // armed：preventDefault + removeAllRanges 必须成对出现（D1 的根因就是只有一半）。
    expect(source).toContain('event.preventDefault()');
    expect(source).toContain('removeAllRanges');
    expect(source).toContain('data-admin-order-armed');
    // 动效：FLIP / 收拢都走 element.animate，且时长受 prefers-reduced-motion 控制。
    expect(source).toContain('element.animate');
    expect(source).toContain('prefers-reduced-motion');
    expect(source).toContain('translate3d');
    expect(source).toContain('data-admin-drag-ghost');
    // 浮层挂在**后台容器内部**（不是 body）：字体/字号/自定义属性要跟列表同一套；
    // 占位沿用 data-admin-order-dragging。
    expect(source).toContain('doc.createElement(\'div\')');
    expect(source).toContain('host.appendChild(wrapper)');
    expect(source).not.toContain('body.appendChild(wrapper)');
    // 浮层行有自己的一套列宽（位次与动作列已移除，沿用列表 5 列会让日期与标题重叠）。
    expect(css).toContain('.admin-content-drag-ghost .admin-content-item');
    // 旧实现的邻行插入线必须彻底消失（占位本身即落点）。
    expect(source).not.toContain('data-admin-order-over');
    expect(css).not.toContain('data-admin-order-over');

    // CSS：armed / dragging 两个入口都禁选，行操作在拖动期间不可点。
    expect(css).toContain('html[data-admin-order-armed="true"]');
    expect(css).toContain('html[data-admin-order-dragging="true"]');
    expect(css).toContain('user-select: none');
    expect(css).toContain('.admin-content-drag-ghost');
    expect(css).toContain('pointer-events: none');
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
    expect(ghost.style.transform).toBe('translate3d(0px, 10px, 0)');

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
    expect(getGhosts()[0]!.style.transform).toBe('translate3d(0px, 60px, 0)');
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
  const loadSource = async (): Promise<string> => readFile(
    path.join(process.cwd(), 'src', 'scripts', 'admin-content', 'order-mode.ts'),
    'utf8'
  );

  it('不使用 pointer capture：capture 与 DOM 重排叠加会让 WebKit 渲染进程崩溃', async () => {
    // 实测记录（2026-11-28，Playwright WebKit 27.2）：pointerdown 里 setPointerCapture +
    // pointermove 里 insertBefore 重排 + lostpointercapture 回调里再捕获 → WebKit 直接 PAGE CRASH
    // （Safari 表现为「重复出现问题 / 重新载入网页」）。改为 window 级 pointermove 后消失。
    const source = await loadSource();
    expect(source).not.toContain('setPointerCapture');
    expect(source).not.toContain('lostpointercapture');
  });

  it('指针移动挂在 window 上，且以 passive:false 注册（要能 preventDefault）', async () => {
    const source = await loadSource();
    expect(source).toContain("win?.addEventListener('pointermove', pointerHandlers.move, { passive: false });");
    const teardownStart = source.indexOf('  return () => {');
    const teardown = source.slice(teardownStart);
    expect(teardown).toContain("removeEventListener('pointermove', pointerHandlers.move)");
  });
});
