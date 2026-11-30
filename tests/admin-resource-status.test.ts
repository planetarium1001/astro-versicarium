// @vitest-environment jsdom
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initResources, type InitResourcesDeps } from '../src/scripts/admin-resources';

const read = (relativePath: string): Promise<string> =>
  readFile(path.join(process.cwd(), relativePath), 'utf8');

const PAGE = 'src/pages/admin/resources/index.astro';

const RESOURCES_ROOT_MARKUP = `
<section data-admin-resources-root
  data-list-endpoint="/api/admin/media/list"
  data-batch-endpoint="/api/admin/media/batch"
  data-image-upload-endpoint="/api/admin/images/upload"
  data-file-upload-endpoint="/api/admin/content/files/upload"
  data-export-endpoint="/api/admin/content/export"
  data-import-endpoint="/api/admin/content/import"
  data-text-endpoint="/api/admin/media/text">
  <div data-resources-layout>
    <aside>
      <button type="button" data-resources-tree-toggle aria-expanded="true"></button>
      <span data-resources-tree-toggle-label>收起目录</span>
      <div data-resources-tree></div>
      <div data-resources-resizer role="separator" tabindex="0"></div>
    </aside>
    <div class="resources-main">
      <nav data-resources-breadcrumb></nav>
      <input data-resources-search />
      <button type="button" data-resources-filter-toggle aria-expanded="true"></button>
      <form data-resources-filters>
        <select name="collection"></select>
        <select name="ref"></select>
        <input name="from" />
        <input name="to" />
      </form>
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
      <div data-resources-selection hidden><span data-resources-selected-count></span></div>
      <div data-resources-results></div>
      <div data-resources-empty hidden></div>
      <div data-resources-summary></div>
      <span data-resources-page></span>
      <button type="button" data-resources-prev></button>
      <button type="button" data-resources-next></button>
      <dialog data-resources-upload-dialog>
        <form data-resources-upload-form>
          <p data-resources-upload-target></p>
          <select name="kind"><option value="image">image</option><option value="file">file</option></select>
          <input type="file" name="file" />
          <button type="button" data-resources-close></button>
        </form>
      </dialog>
      <dialog data-resources-import-dialog>
        <form data-resources-import-form>
          <input type="file" name="file" />
          <button type="button" data-resources-close></button>
        </form>
      </dialog>
      <dialog data-resources-detail></dialog>
    </div>
  </div>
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

  it('从 document 查询状态槽与 live region，加载完成后写入已载入/空状态文案', async () => {
    const dom = mountResourcesDom({ seedStatusInsideRoot: true });
    const teardown = initResources(dom.root, dom.deps);

    await flushLoad();

    expect(dom.fetchMock).toHaveBeenCalledTimes(1);
    expect(dom.shellStatus.textContent).toBe('当前筛选下没有资源');
    expect(dom.shellStatus.dataset.state).toBe('ok');
    expect(dom.shellLive.textContent).toBe('当前筛选下没有资源');
    // root 内的同名元素不是状态槽：没有被写入，证明查询来源是 document 而不是 root。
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
