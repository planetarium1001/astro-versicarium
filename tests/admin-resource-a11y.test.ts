// @vitest-environment jsdom
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderResourceBreadcrumb, renderResourceTree } from '../src/scripts/admin-resources/tree';
import { renderResourceItems } from '../src/scripts/admin-resources/list';
import type { ResourcesRuntime } from '../src/scripts/admin-resources/runtime';
import type { Breadcrumb, ListResult, MediaItem, State, TreeNode } from '../src/scripts/admin-resources/types';

/**
 * RESOURCE-B1/B3（ac-11 / ac-13）的资源页 a11y 与结构契约。
 * 这些断言跑在真实渲染函数上（不是源码文本匹配），并把「视觉门禁抓不到」的语义钉住：
 * - 树用导航语义 + `aria-current`（不是 aria-pressed 冒充当前位置）；
 * - 树的展开/收起按钮有 aria-expanded / aria-label；
 * - 列表/网格的复选框与打开按钮可访问名唯一（含 path，避免两个同名文件无法区分）；
 * - 引用状态用 .admin-badge + data-tone（颜色由状态 token 决定，不再用 --accent 表示已引用）；
 * - 页面三弹窗用 .admin-modal；分隔条有 aria-valuemin/max/now；目录面板有 h2。
 */

const SRC = process.cwd();
const read = (relative: string) => readFile(path.join(SRC, relative), 'utf8');

const RESOURCES_PAGE = 'src/pages/admin/resources/index.astro';
const RESOURCES_CSS = 'src/styles/components/admin/resources.css';
const SHELL_CSS = 'src/styles/components/admin/shell.css';

const createState = (overrides: Partial<State> = {}): State => ({
  collection: '',
  versionGroup: '',
  entry: '',
  dir: '',
  ref: '',
  type: '',
  from: '',
  to: '',
  q: '',
  page: 1,
  view: 'grid',
  ...overrides
});

const createItem = (overrides: Partial<MediaItem> = {}): MediaItem => ({
  path: 'content/blog/demo/images/a.png',
  origin: 'content',
  kind: 'image',
  fileName: 'a.png',
  mimeType: 'image/png',
  size: 1024,
  mtimeMs: 1_700_000_000_000,
  collection: 'blog',
  versionGroup: 'demo',
  versionGroupLabel: 'Demo',
  version: 'demo',
  versionLabel: 'v1',
  entryId: 'demo',
  entryLabel: 'Demo 文章',
  hasVersionGroup: false,
  entryExists: true,
  directory: 'images',
  referenceCount: 1,
  referenced: true,
  referenceStatus: 'referenced',
  previewSrc: '/@fs/tmp/a.png',
  ...overrides
});

const createRuntime = (state: Partial<State> = {}) => {
  const documentRef = document;
  const elements = {
    treeEl: document.createElement('div'),
    breadcrumbEl: document.createElement('nav'),
    resultsEl: document.createElement('div'),
    emptyEl: document.createElement('div'),
    status: null,
    statusLive: null,
    searchEl: document.createElement('input'),
    filterToggle: document.createElement('summary'),
    filtersEl: document.createElement('form'),
    collectionEl: document.createElement('select'),
    referenceEl: document.createElement('select'),
    fromEl: document.createElement('input'),
    toEl: document.createElement('input'),
    selectionEl: document.createElement('div'),
    selectedCountEl: document.createElement('span'),
    summaryEl: document.createElement('p'),
    pageEl: document.createElement('span'),
    prevEl: document.createElement('button'),
    nextEl: document.createElement('button'),
    uploadDialog: document.createElement('dialog'),
    uploadForm: document.createElement('form'),
    uploadTarget: document.createElement('p'),
    importDialog: document.createElement('dialog'),
    importForm: document.createElement('form'),
    detailDialog: document.createElement('dialog'),
    layoutEl: document.createElement('div'),
    treeToggleEl: document.createElement('button'),
    treeToggleLabelEl: document.createElement('span'),
    resizerEl: document.createElement('div'),
    mainEl: document.createElement('main')
  };
  const runtime = {
    deps: { document: documentRef },
    root: document.createElement('section'),
    elements,
    endpoints: {},
    model: { state: createState(state), lastResult: null, selectedPaths: new Set<string>(), requestToken: 0, searchTimer: null },
    setStatus: vi.fn(),
    openDialog: vi.fn(),
    navigate: vi.fn(),
    load: vi.fn(async () => {}),
    updateSelection: vi.fn(),
    openDetail: vi.fn(),
    renderItems: vi.fn(),
    syncControls: vi.fn(),
    syncComboboxes: vi.fn(),
    renderTree: vi.fn(),
    renderBreadcrumb: vi.fn()
  } as unknown as ResourcesRuntime;
  return { runtime, elements };
};

const createTree = (): TreeNode[] => [{
  id: 'blog:::collection:',
  kind: 'collection',
  label: '文章',
  count: 2,
  imageCount: 1,
  fileCount: 1,
  orphanCount: 1,
  collection: 'blog',
  versionGroup: '',
  version: '',
  entryId: '',
  directory: '',
  children: [{
    id: 'blog:::version:demo',
    kind: 'version',
    label: 'Demo 文章',
    count: 2,
    imageCount: 1,
    fileCount: 1,
    orphanCount: 1,
    collection: 'blog',
    versionGroup: '',
    version: 'demo',
    entryId: 'demo',
    directory: '',
    children: [{
      id: 'blog:::directory:images',
      kind: 'directory',
      label: 'images',
      count: 1,
      imageCount: 1,
      fileCount: 0,
      orphanCount: 0,
      collection: 'blog',
      versionGroup: '',
      version: 'demo',
      entryId: 'demo',
      directory: 'images',
      children: []
    }]
  }]
}];

describe('资源页页面结构契约（ac-10 / ac-13）', () => {
  it('资源页用 ?url + stylesHref 加载 DEV-only 样式，不再顶层 import CSS', async () => {
    const page = await read(RESOURCES_PAGE);
    expect(page).toContain('resources.css?url');
    expect(page).toContain('stylesHref=');
    expect(page).not.toMatch(/import\s+['"][^'"]*resources\.css['"]/);
    expect(page).not.toContain('resources-intro');
  });

  it('三个弹窗使用 .admin-modal，目录面板有 h2，分隔条有 aria 值（ac-13）', async () => {
    const page = await read(RESOURCES_PAGE);
    expect((page.match(/class="[^"]*admin-modal[^"]*"/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(page).toMatch(/<h2[^>]*admin-tree__title/);
    expect(page).toMatch(/aria-valuemin=/);
    expect(page).toMatch(/aria-valuemax=/);
    expect(page).toMatch(/aria-valuenow=/);
    expect(page).toMatch(/aria-controls="resources-tree-panel"/);
    // 树标题与工具条分区使用真实标题层级（筛选/搜索/分段控件都有可访问名）。
    expect(page).toMatch(/aria-label="搜索资源"/);
    expect(page).toMatch(/aria-label="资源类型"/);
  });
});

describe('资源页树 / 列表渲染的 a11y（ac-13）', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('树实现 WAI-ARIA tree 语义：role=tree/treeitem、aria-level/expanded/selected、roving tabindex', () => {
    const { runtime, elements } = createRuntime();
    document.body.append(elements.treeEl);
    renderResourceTree(runtime, createTree());

    const tree = elements.treeEl.querySelector('[role="tree"]');
    expect(tree).toBeTruthy();
    expect(tree?.tagName).toBe('UL');

    const items = [...elements.treeEl.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    expect(items.length).toBeGreaterThan(1);
    expect(items[0]?.getAttribute('aria-level')).toBe('1');
    expect(items.some((item) => Number(item.getAttribute('aria-level')) > 1)).toBe(true);
    expect(items.some((item) => item.getAttribute('aria-selected') === 'true')).toBe(true);
    expect(items.some((item) => item.hasAttribute('aria-expanded'))).toBe(true);
    // 嵌套子树是 role=group。
    expect(elements.treeEl.querySelector('[role="group"]')).toBeTruthy();

    expect(tree?.getAttribute('aria-label')).toBe('资源目录');
    expect(items.every((item) => Boolean(item.getAttribute('aria-label')))).toBe(true);

    const buttons = items
      .map((item) => item.querySelector<HTMLButtonElement>(':scope > .admin-tree__row > .admin-tree__node'))
      .filter((button): button is HTMLButtonElement => Boolean(button));
    expect(buttons.filter((button) => button.tabIndex === 0).length).toBe(1);

    // 展开/收起按钮只作视觉/指针入口：移出 Tab 序并 aria-hidden（键盘 ←/→ 由 treeitem 承担）。
    const toggles = [...elements.treeEl.querySelectorAll<HTMLButtonElement>('button.admin-tree__toggle')];
    expect(toggles.length).toBeGreaterThan(0);
    expect(toggles.every((toggle) => toggle.tabIndex === -1)).toBe(true);
    expect(toggles.every((toggle) => toggle.getAttribute('aria-hidden') === 'true')).toBe(true);

    // 整棵树的 Tab 停靠点恰好 1 个（node 按钮 + toggle 全部计内）。
    const tabbable = [...elements.treeEl.querySelectorAll<HTMLElement>('button')]
      .filter((button) => button.tabIndex === 0);
    expect(tabbable.length).toBe(1);
    expect(tabbable[0]?.classList.contains('admin-tree__node')).toBe(true);
  });

  it('方向键在树内移动：ArrowRight 展开 / ArrowDown 移动焦点 / ArrowLeft 收起', () => {
    const { runtime, elements } = createRuntime();
    document.body.append(elements.treeEl);
    renderResourceTree(runtime, createTree());

    const first = elements.treeEl.querySelector<HTMLButtonElement>('.admin-tree__node');
    expect(first).toBeTruthy();
    first?.focus();
    expect(document.activeElement).toBe(first);

    // ArrowRight：展开第一级（默认展开时则进入子级），焦点必须仍在树内。
    first?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const focusedAfterRight = document.activeElement as HTMLElement | null;
    expect(focusedAfterRight?.closest('[role="treeitem"]')).toBeTruthy();

    // ArrowDown：跳到下一个可见 treeitem。
    focusedAfterRight?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const focusedAfterDown = document.activeElement as HTMLElement | null;
    expect(focusedAfterDown).not.toBe(focusedAfterRight);
    expect(focusedAfterDown?.closest('[role="treeitem"]')).toBeTruthy();

    // ArrowLeft：收起当前分组或回到父级，焦点仍在树内。
    focusedAfterDown?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect((document.activeElement as HTMLElement | null)?.closest('[role="treeitem"]')).toBeTruthy();
  });

  it('树节点用 aria-current 表示当前目录，展开按钮有 aria-expanded/label', () => {
    const { runtime, elements } = createRuntime();
    document.body.append(elements.treeEl);
    renderResourceTree(runtime, createTree());

    const active = elements.treeEl.querySelector<HTMLElement>(
      '.admin-tree__node[aria-current="true"]'
    );
    expect(active).toBeTruthy();
    expect(active?.textContent).toContain('全部资源');

    const toggle = elements.treeEl.querySelector<HTMLElement>('.admin-tree__toggle[aria-expanded]');
    expect(toggle).toBeTruthy();
    expect(toggle?.getAttribute('aria-label')).toMatch(/收起|展开/);
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');

    // 行高来自 CSS 契约：目录树行是 40px（不是旧版 30px）。
    expect(elements.treeEl.querySelectorAll('.admin-tree__node').length).toBeGreaterThan(0);
  });

  it('树节点点击把节点身份翻译成筛选项（navigate 参数不变）', () => {
    const { runtime, elements } = createRuntime();
    document.body.append(elements.treeEl);
    renderResourceTree(runtime, createTree());
    const demo = [...elements.treeEl.querySelectorAll<HTMLElement>('.admin-tree__node')]
      .find((node) => node.textContent?.includes('Demo 文章'));
    expect(demo).toBeTruthy();
    demo?.click();
    expect(runtime.navigate).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'blog',
      entry: 'demo',
      page: 1
    }));
  });

  it('面包屑当前项用 aria-current="page"', () => {
    const { runtime, elements } = createRuntime();
    document.body.append(elements.breadcrumbEl);
    const breadcrumb: Breadcrumb[] = [
      { id: 'all', label: '全部媒体', filters: {} },
      { id: 'c', label: '文章', filters: { collection: 'blog' } }
    ];
    renderResourceBreadcrumb(runtime, breadcrumb);
    const current = elements.breadcrumbEl.querySelector('[aria-current="page"]');
    expect(current?.textContent).toBe('文章');
  });

  it('网格/列表用 .admin-badge + data-tone，复选框与打开按钮可访问名含路径（唯一）', () => {
    const { runtime, elements } = createRuntime();
    document.body.append(elements.resultsEl);
    const result: ListResult = {
      items: [
        createItem(),
        createItem({
          path: 'content/blog/demo/files/note.pdf',
          kind: 'file',
          fileName: 'note.pdf',
          mimeType: 'application/pdf',
          previewSrc: null,
          referenceCount: 0,
          referenced: false,
          referenceStatus: 'orphan'
        })
      ],
      page: 1,
      totalPages: 1,
      totalCount: 2,
      tree: [],
      breadcrumb: []
    };
    renderResourceItems(runtime, result);

    const badges = [...elements.resultsEl.querySelectorAll<HTMLElement>('.admin-badge')];
    expect(badges.length).toBe(2);
    expect(badges[0]?.dataset.tone).toBe('success');
    expect(badges[1]?.dataset.tone).toBe('warning');

    const checkboxes = [...elements.resultsEl.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(checkboxes.length).toBe(2);
    const labels = checkboxes.map((checkbox) => checkbox.getAttribute('aria-label'));
    expect(new Set(labels).size).toBe(2);
    expect(labels[0]).toContain('content/blog/demo/images/a.png');
    expect(labels[1]).toContain('content/blog/demo/files/note.pdf');

    const openButtons = [...elements.resultsEl.querySelectorAll<HTMLElement>('.resources-card__open')];
    expect(openButtons[0]?.getAttribute('aria-label')).toContain('a.png');
  });

  it('列表视图行是 40px 行节奏的 .resources-row，并保留 data-path 选择钩子', () => {
    const { runtime, elements } = createRuntime({ view: 'list' });
    document.body.append(elements.resultsEl);
    renderResourceItems(runtime, {
      items: [createItem()],
      page: 1,
      totalPages: 1,
      totalCount: 1,
      tree: [],
      breadcrumb: []
    });
    const row = elements.resultsEl.querySelector<HTMLElement>('.resources-row');
    expect(row).toBeTruthy();
    expect(row?.dataset.path).toBe('content/blog/demo/images/a.png');
    expect(row?.querySelector('.resources-row__open')).toBeTruthy();
  });
});

describe('资源页样式量化契约（ac-11）', () => {
  it('共享原语定义在 shell.css，资源页样式只用 token 值', async () => {
    const [resourcesCss, shellCss] = await Promise.all([read(RESOURCES_CSS), read(SHELL_CSS)]);
    for (const selector of ['.admin-toolbar', '.admin-tree', '.admin-empty', '.admin-pagination']) {
      expect(shellCss).toContain(selector);
    }
    expect(resourcesCss).toMatch(/@media\s*\(pointer:\s*coarse\)/);
    expect(resourcesCss).toMatch(/--admin-focus-(?:ring|shadow)/);
    expect(resourcesCss).not.toContain('--admin-field-invalid-ring');
    expect(resourcesCss).not.toMatch(/\b100(?:d|s)?vh\b/);
    // 40px 行 + 1px 虚线分隔是列表语言的两条硬约束。
    expect(resourcesCss).toMatch(/\.resources-row\s*\{[^}]*min-height:\s*40px/);
    expect(resourcesCss).toMatch(/\.resources-row\s*\{[^}]*border-bottom:\s*1px dashed/);
  });
});
