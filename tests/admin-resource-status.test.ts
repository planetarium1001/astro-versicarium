// @vitest-environment jsdom
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initResources, type InitResourcesDeps } from '../src/scripts/admin-resources';

const read = (relativePath: string): Promise<string> =>
  readFile(path.join(process.cwd(), relativePath), 'utf8');

const PAGE = 'src/pages/admin/resources/index.astro';

/**
 * 资源页 UI 回归：状态槽在 AdminShell 里、不在 root 内；重设计后根节点仍是
 * `data-admin-resources-root`，所有 data-* 钩子保持稳定（U06 重设计不改变行为契约）。
 */
const RESOURCES_ROOT_MARKUP = `
<section data-admin-resources-root
  data-list-endpoint="/api/admin/media/list"
  data-batch-endpoint="/api/admin/media/batch"
  data-image-upload-endpoint="/api/admin/images/upload"
  data-file-upload-endpoint="/api/admin/content/files/upload"
  data-export-endpoint="/api/admin/content/export"
  data-import-endpoint="/api/admin/content/import"
  data-text-endpoint="/api/admin/media/text">
  <div class="admin-toolbar">
    <div class="admin-toolbar__lead">
      <button type="button" class="admin-btn admin-btn--tool admin-btn--compact"
        data-resources-tree-toggle aria-expanded="true" aria-controls="resources-tree-panel">
        <span data-resources-tree-toggle-label>目录</span>
      </button>
      <nav class="resources-breadcrumb" data-resources-breadcrumb aria-label="资源面包屑"></nav>
    </div>
    <label class="admin-toolbar__search">
      <input type="search" data-resources-search aria-label="搜索资源" />
    </label>
    <div class="admin-toolbar__segmented" role="group" aria-label="资源类型">
      <button type="button" data-resources-type="" aria-pressed="true">全部</button>
      <button type="button" data-resources-type="image" aria-pressed="false">图片</button>
      <button type="button" data-resources-type="file" aria-pressed="false">附件</button>
    </div>
    <details class="admin-toolbar__filter">
      <summary class="admin-toolbar__filter-trigger" data-resources-filter-toggle>筛选</summary>
      <form class="resources-filters" data-resources-filters>
        <select name="collection"></select>
        <select name="ref"></select>
        <input name="from" />
        <input name="to" />
        <div data-resources-combobox="versionGroup">
          <input role="combobox" /><input type="hidden" />
          <ul class="resources-combobox__menu"></ul>
          <button type="button" class="resources-combobox__clear"></button>
        </div>
        <div data-resources-combobox="entry">
          <input role="combobox" /><input type="hidden" />
          <ul class="resources-combobox__menu"></ul>
          <button type="button" class="resources-combobox__clear"></button>
        </div>
        <div data-resources-combobox="dir">
          <input role="combobox" /><input type="hidden" />
          <ul class="resources-combobox__menu"></ul>
          <button type="button" class="resources-combobox__clear"></button>
        </div>
        <button type="submit">应用筛选</button>
        <button type="button" data-resources-reset>重置</button>
      </form>
    </details>
    <div class="admin-toolbar__actions">
      <div class="admin-toolbar__view" role="group" aria-label="视图">
        <button type="button" class="admin-btn admin-btn--icon admin-btn--tool"
          data-resources-view="grid" aria-pressed="true" aria-label="网格视图">grid</button>
        <button type="button" class="admin-btn admin-btn--icon admin-btn--tool"
          data-resources-view="list" aria-pressed="false" aria-label="列表视图">list</button>
      </div>
      <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-import-open>导入条目</button>
      <button type="button" class="admin-btn admin-btn--primary admin-btn--compact" data-resources-upload-open>上传资源</button>
    </div>
  </div>

  <div class="resources-layout" data-resources-layout>
    <aside class="admin-tree" id="resources-tree-panel" aria-label="资源目录">
      <div class="admin-tree__head">
        <h2 class="admin-tree__title">内容库</h2>
        <button type="button" class="admin-btn admin-btn--icon admin-btn--tool"
          data-resources-refresh aria-label="刷新资源目录">refresh</button>
      </div>
      <nav class="admin-tree__nav" data-resources-tree aria-label="资源目录树"></nav>
    </aside>
    <div class="admin-tree-resizer" data-resources-resizer role="separator"
      aria-orientation="vertical" aria-label="调整目录宽度"
      aria-valuemin="180" aria-valuemax="560" aria-valuenow="248" tabindex="0"></div>
    <main class="resources-main">
      <div class="resources-scope">
        <p class="resources-scope__label" data-resources-scope-label>全部媒体</p>
        <div class="resources-selection" data-resources-selection hidden>
          <span data-resources-selected-count>已选 0 项</span>
          <div class="resources-selection__actions">
            <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-batch="rename">重命名</button>
            <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-batch="move">移动</button>
            <button type="button" class="admin-btn admin-btn--danger admin-btn--compact" data-resources-batch="delete">删除</button>
          </div>
        </div>
      </div>
      <div class="resources-results" data-resources-results></div>
      <div class="resources-empty admin-empty" data-resources-empty hidden>
        <p class="admin-empty__title">没有找到资源</p>
        <p class="admin-empty__text">试试切换目录、清除筛选，或上传第一张图片或附件。</p>
        <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-reset>清除筛选</button>
      </div>
      <nav class="admin-pagination" aria-label="资源分页">
        <p class="admin-pagination__summary" data-resources-summary></p>
        <div class="admin-pagination__actions">
          <button type="button" class="admin-btn admin-btn--ghost admin-btn--compact" data-resources-prev>上一页</button>
          <span class="admin-pagination__status" data-resources-page>1 / 1</span>
          <button type="button" class="admin-btn admin-btn--ghost admin-btn--compact" data-resources-next>下一页</button>
        </div>
      </nav>
    </main>
  </div>

  <dialog class="admin-modal" data-resources-upload-dialog aria-labelledby="resources-upload-title">
    <form method="dialog" class="admin-modal__panel" data-resources-upload-form>
      <header class="admin-modal__head">
        <h2 class="admin-modal__title" id="resources-upload-title">上传资源</h2>
        <button type="button" class="admin-modal__close" data-resources-close aria-label="关闭">×</button>
      </header>
      <div class="admin-modal__body">
        <p class="admin-modal__hint" data-resources-upload-target></p>
        <select name="kind"><option value="image">image</option><option value="file">file</option></select>
        <input type="file" name="file" />
      </div>
    </form>
  </dialog>

  <dialog class="admin-modal" data-resources-import-dialog aria-labelledby="resources-import-title">
    <form method="dialog" class="admin-modal__panel" data-resources-import-form>
      <header class="admin-modal__head">
        <h2 class="admin-modal__title" id="resources-import-title">导入条目</h2>
        <button type="button" class="admin-modal__close" data-resources-close aria-label="关闭">×</button>
      </header>
      <div class="admin-modal__body">
        <input type="file" name="file" />
      </div>
    </form>
  </dialog>

  <dialog class="admin-modal" data-resources-detail aria-labelledby="resources-detail-title">
    <div class="admin-modal__panel">
      <header class="admin-modal__head">
        <h2 class="admin-modal__title" id="resources-detail-title"></h2>
        <button type="button" class="admin-modal__close" data-resources-detail-close aria-label="关闭详情">×</button>
      </header>
    </div>
  </dialog>
</section>`;

const createListPayload = (totalCount = 0) => ({
  ok: true,
  result: {
    items: [],
    page: 1,
    totalPages: 1,
    totalCount,
    tree: [],
    breadcrumb: []
  }
});

type TestDom = {
  root: HTMLElement;
  shellStatus: HTMLElement;
  shellLive: HTMLElement;
  fetchMock: ReturnType<typeof vi.fn>;
  deps: InitResourcesDeps;
};

const mountResourcesDom = (options: { statusInShell?: boolean; seedStatusInsideRoot?: boolean } = {}): TestDom => {
  const { statusInShell = true, seedStatusInsideRoot = false } = options;
  document.body.innerHTML = '';
  if (statusInShell) {
    const shellStatus = document.createElement('p');
    shellStatus.dataset.adminResourcesStatus = '';
    shellStatus.textContent = '载入中…';
    document.body.append(shellStatus);
  }
  const live = document.createElement('p');
  live.id = 'admin-resources-status-live';
  document.body.append(live);
  const holder = document.createElement('div');
  holder.innerHTML = RESOURCES_ROOT_MARKUP;
  const root = holder.firstElementChild as HTMLElement;
  if (seedStatusInsideRoot) {
    const decoy = document.createElement('p');
    decoy.dataset.adminResourcesStatus = '';
    decoy.textContent = 'root 内的假状态';
    root.append(decoy);
  }
  document.body.append(root);

  const fetchMock = vi.fn(async () => new Response(JSON.stringify(createListPayload(0)), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  }));
  const deps: InitResourcesDeps = {
    document,
    fetch: fetchMock as unknown as typeof fetch,
    prompt: () => null,
    confirm: () => true,
    localStorage: window.localStorage,
    history: window.history
  };

  return {
    root,
    shellStatus: document.querySelector<HTMLElement>('[data-admin-resources-status]') as HTMLElement,
    shellLive: document.querySelector<HTMLElement>('#admin-resources-status-live') as HTMLElement,
    fetchMock,
    deps
  };
};

const flushLoad = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
};

describe('admin resources status', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('renders the loading text in the shell status slot, not inside the resources root', async () => {
    const page = await read(PAGE);

    expect(page).toContain('data-admin-resources-status>载入中…</p>');
    expect(page).not.toContain('准备中');
    expect(page).toContain('id="admin-resources-status-live"');

    const statusIndex = page.indexOf('data-admin-resources-status');
    const rootIndex = page.indexOf('data-admin-resources-root');
    expect(statusIndex).toBeGreaterThan(-1);
    expect(rootIndex).toBeGreaterThan(-1);
    expect(statusIndex).toBeLessThan(rootIndex);
  });

  it('页面结构是重设计后的工具条 + 树 + 结果 + .admin-modal 弹窗', async () => {
    const page = await read(PAGE);

    expect(page).toContain('class="admin-toolbar"');
    expect(page).toContain('class="admin-tree"');
    expect(page).toContain('admin-empty');
    expect(page).toContain('class="admin-pagination"');
    expect((page.match(/admin-modal/g) ?? []).length).toBeGreaterThanOrEqual(3);
    // 旧的说明带与私有弹窗/抽屉类全部下线（弹窗统一走 .admin-modal）。
    expect(page).not.toContain('resources-intro');
    expect(page).not.toContain('resources-dialog__panel');
    expect(page).not.toContain('resources-drawer__panel');
  });

  it('从 document 查询状态槽与 live region，加载完成后写入已载入/空状态文案', async () => {
    const dom = mountResourcesDom({ seedStatusInsideRoot: true });
    const teardown = initResources(dom.root, dom.deps);

    await flushLoad();

    expect(dom.fetchMock).toHaveBeenCalledTimes(1);
    expect(dom.shellStatus.textContent).toBe('当前筛选下没有资源');
    expect(dom.shellStatus.dataset.state).toBe('ok');
    expect(dom.shellLive.textContent).toBe('当前筛选下没有资源');
    const decoy = dom.root.querySelector<HTMLElement>('[data-admin-resources-status]');
    expect(decoy?.textContent).toBe('root 内的假状态');

    teardown();
  });

  it('列表返回非空时写入已载入计数，并把 live region 与状态槽同步', async () => {
    const dom = mountResourcesDom();
    dom.fetchMock.mockImplementation(async () => new Response(JSON.stringify(createListPayload(7)), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    }));

    const teardown = initResources(dom.root, dom.deps);
    await flushLoad();

    expect(dom.shellStatus.textContent).toBe('已载入 7 个资源');
    expect(dom.shellLive.textContent).toBe('已载入 7 个资源');
    expect(dom.shellStatus.dataset.state).toBe('ok');

    teardown();
  });

  it('状态槽缺失时只告警一次，live region 仍然更新', async () => {
    const dom = mountResourcesDom({ statusInShell: false });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const teardown = initResources(dom.root, dom.deps);
    await flushLoad();

    const live = document.getElementById('admin-resources-status-live');
    expect(live?.textContent).toBe('当前筛选下没有资源');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('未找到 [data-admin-resources-status]');

    teardown();
  });

  it('缺少必需元素时抛出可读诊断，而不是在绑定事件时抛 null 错误', () => {
    const root = document.createElement('section');
    root.dataset.adminResourcesRoot = '';
    expect(() => initResources(root, { document })).toThrow(/资源库缺少必需元素/);
  });

  it('teardown 清掉搜索防抖，不再触发新的列表请求', async () => {
    const dom = mountResourcesDom();
    const teardown = initResources(dom.root, dom.deps);
    await flushLoad();
    expect(dom.fetchMock).toHaveBeenCalledTimes(1);

    teardown();

    const search = dom.root.querySelector<HTMLInputElement>('[data-resources-search]');
    search?.dispatchEvent(new Event('input', { bubbles: true }));
    await flushLoad();

    expect(dom.fetchMock).toHaveBeenCalledTimes(1);
  });
});
