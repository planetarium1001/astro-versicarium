// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { initResources, type InitResourcesDeps } from '../src/scripts/admin-resources';
import type { MediaItem } from '../src/scripts/admin-resources/types';

/**
 * U07：资源页弹窗交互与批量确认迁移。
 *
 * 覆盖：不再触发 window.prompt/confirm、非法文件名前端拦截（不发请求）、
 * 确认后的请求体、三条关闭路径解锁滚动、孤儿禁用导出、0.2.3 stale-state 回归。
 */

interface MediaOverrides extends Partial<MediaItem> {}

const makeItem = (overrides: MediaOverrides = {}): MediaItem => ({
  path: 'content/blog/demo/images/a.png',
  origin: 'content',
  kind: 'image',
  fileName: 'a.png',
  mimeType: 'image/png',
  size: 1024,
  mtimeMs: 1760000000000,
  collection: 'blog',
  versionGroup: '',
  versionGroupLabel: '',
  version: '',
  versionLabel: '',
  entryId: 'demo',
  entryLabel: 'Demo',
  hasVersionGroup: false,
  entryExists: true,
  directory: 'images',
  referenceCount: 1,
  referenced: true,
  referenceStatus: 'referenced',
  previewSrc: null,
  ...overrides
});

const TREE = [
  {
    id: 'collection:blog',
    kind: 'collection',
    label: '文章',
    count: 3,
    imageCount: 3,
    fileCount: 0,
    orphanCount: 1,
    collection: 'blog',
    versionGroup: '',
    version: '',
    entryId: '',
    directory: '',
    children: [{
      id: 'version:demo',
      kind: 'version',
      label: 'Demo',
      count: 3,
      imageCount: 3,
      fileCount: 0,
      orphanCount: 1,
      collection: 'blog',
      versionGroup: '',
      version: '',
      entryId: 'demo',
      directory: '',
      children: []
    }]
  }
];

const ITEMS = [
  makeItem({ path: 'content/blog/demo/images/a.png', fileName: 'a.png' }),
  makeItem({ path: 'content/blog/demo/images/b.png', fileName: 'b.png', referenceCount: 0, referenced: false, referenceStatus: 'unreferenced' }),
  makeItem({
    path: 'content/blog/orphan.png',
    fileName: 'orphan.png',
    entryId: '',
    entryLabel: '',
    entryExists: false,
    directory: '',
    referenceCount: 0,
    referenced: false,
    referenceStatus: 'orphan'
  })
];

const listPayload = (items: MediaItem[] = ITEMS) => ({
  ok: true,
  result: {
    items,
    page: 1,
    totalPages: 1,
    totalCount: items.length,
    tree: TREE,
    breadcrumb: [{ id: 'all', label: '全部媒体', filters: {} }]
  }
});


const MARKUP = `
<section data-admin-resources-root
  data-list-endpoint="/api/admin/media/list"
  data-batch-endpoint="/api/admin/media/batch"
  data-image-upload-endpoint="/api/admin/media/upload/image"
  data-file-upload-endpoint="/api/admin/media/upload/file"
  data-export-endpoint="/api/admin/media/export"
  data-import-endpoint="/api/admin/media/import"
  data-text-endpoint="/api/admin/media/text">

  <div class="admin-toolbar" role="group" aria-label="资源工具栏">
    <div class="admin-toolbar__lead">
      <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-tree-toggle aria-expanded="true">
        <span data-resources-tree-toggle-label>目录</span>
      </button>
      <nav class="resources-breadcrumb" data-resources-breadcrumb aria-label="资源位置"></nav>
    </div>
    <label class="admin-toolbar__search">
      <input type="search" data-resources-search aria-label="搜索资源" />
    </label>
    <div class="admin-toolbar__segmented" role="group" aria-label="资源类型">
      <button type="button" class="admin-toolbar__segmented-item" data-resources-type="" aria-pressed="true">全部</button>
      <button type="button" class="admin-toolbar__segmented-item" data-resources-type="image" aria-pressed="false">图片</button>
      <button type="button" class="admin-toolbar__segmented-item" data-resources-type="file" aria-pressed="false">附件</button>
    </div>
    <details class="admin-toolbar__filter">
      <summary class="admin-toolbar__filter-trigger" data-resources-filter-toggle>筛选</summary>
      <form class="resources-filters" data-resources-filters>
        <select name="collection" class="admin-field__control"><option value="">全部内容区</option><option value="blog">文章</option></select>
        <select name="ref" class="admin-field__control"><option value="">全部引用状态</option><option value="referenced">已引用</option></select>
        <input name="from" type="date" class="admin-field__control" />
        <input name="to" type="date" class="admin-field__control" />
        <div class="admin-field" data-resources-combobox="versionGroup">
          <input type="text" role="combobox" class="admin-field__control" aria-expanded="false" />
          <input type="hidden" name="versionGroup" />
          <ul class="resources-combobox__menu" role="listbox" hidden></ul>
          <button type="button" class="resources-combobox__clear" hidden>清除</button>
        </div>
        <div class="admin-field" data-resources-combobox="entry">
          <input type="text" role="combobox" class="admin-field__control" aria-expanded="false" />
          <input type="hidden" name="entry" />
          <ul class="resources-combobox__menu" role="listbox" hidden></ul>
          <button type="button" class="resources-combobox__clear" hidden>清除</button>
        </div>
        <div class="admin-field" data-resources-combobox="dir">
          <input type="text" role="combobox" class="admin-field__control" aria-expanded="false" />
          <input type="hidden" name="dir" />
          <ul class="resources-combobox__menu" role="listbox" hidden></ul>
          <button type="button" class="resources-combobox__clear" hidden>清除</button>
        </div>
        <div class="admin-toolbar__actions">
          <button type="submit" class="admin-btn admin-btn--primary admin-btn--compact">应用</button>
          <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-reset>重置</button>
        </div>
      </form>
    </details>
    <div class="admin-toolbar__actions">
      <button type="button" class="admin-btn admin-btn--icon admin-btn--compact" data-resources-view="grid" aria-pressed="true" aria-label="网格视图"></button>
      <button type="button" class="admin-btn admin-btn--icon admin-btn--compact" data-resources-view="list" aria-pressed="false" aria-label="列表视图"></button>
      <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-import-open>导入条目</button>
      <button type="button" class="admin-btn admin-btn--primary admin-btn--compact" data-resources-upload-open>上传资源</button>
    </div>
  </div>

  <div class="resources-layout" data-resources-layout data-tree-collapsed="false">
    <aside class="admin-tree">
      <div class="admin-tree__head">
        <h2 class="admin-tree__title">内容库</h2>
        <button type="button" class="admin-btn admin-btn--icon admin-btn--compact" data-resources-refresh aria-label="刷新资源"></button>
      </div>
      <nav class="admin-tree__nav" data-resources-tree aria-label="资源目录"></nav>
    </aside>
    <div class="resources-tree-resizer" data-resources-resizer role="separator" aria-label="调整目录宽度"
      aria-orientation="vertical" aria-valuemin="180" aria-valuemax="560" aria-valuenow="248" tabindex="0"></div>
    <div class="resources-main" data-resources-main>
      <div class="resources-selection" data-resources-selection hidden>
        <span class="resources-selection__count" data-resources-selected-count>已选 0 项</span>
        <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-batch="rename">重命名</button>
        <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-batch="move">移动</button>
        <button type="button" class="admin-btn admin-btn--danger admin-btn--compact" data-resources-batch="delete">删除</button>
      </div>
      <div class="resources-results" data-resources-results data-view="grid"></div>
      <div class="resources-empty admin-empty" data-resources-empty hidden>没有找到资源</div>
      <nav class="admin-pagination" aria-label="分页">
        <span class="admin-pagination__summary" data-resources-summary></span>
        <div class="admin-pagination__actions">
          <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-prev disabled>上一页</button>
          <span class="admin-pagination__status" data-resources-page>1 / 1</span>
          <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-next disabled>下一页</button>
        </div>
      </nav>
    </div>
  </div>

  <dialog class="admin-modal resources-modal" data-resources-upload-dialog aria-labelledby="upload-dialog-title">
    <form class="admin-modal__panel" data-resources-upload-form method="dialog">
      <header class="admin-modal__head">
        <div>
          <p class="admin-modal__eyebrow">新增</p>
          <h2 class="admin-modal__title" id="upload-dialog-title">上传资源</h2>
        </div>
        <button type="button" class="admin-modal__close" data-resources-close aria-label="关闭">×</button>
      </header>
      <div class="admin-modal__body">
        <p class="resources-modal__hint" data-resources-upload-target>上传到</p>
        <label class="admin-field">
          <span class="admin-field__label">类型</span>
          <select name="kind" class="admin-field__control"><option value="image">图片</option><option value="file">附件</option></select>
        </label>
        <label class="admin-field">
          <span class="admin-field__label">文件</span>
          <input type="file" name="file" class="admin-field__control" />
        </label>
      </div>
      <footer class="admin-modal__actions">
        <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-close>取消</button>
        <button type="submit" class="admin-btn admin-btn--primary admin-btn--compact">上传</button>
      </footer>
    </form>
  </dialog>

  <dialog class="admin-modal resources-modal" data-resources-import-dialog aria-labelledby="import-dialog-title">
    <form class="admin-modal__panel" data-resources-import-form method="dialog">
      <header class="admin-modal__head">
        <div>
          <p class="admin-modal__eyebrow">批量</p>
          <h2 class="admin-modal__title" id="import-dialog-title">导入条目</h2>
        </div>
        <button type="button" class="admin-modal__close" data-resources-close aria-label="关闭">×</button>
      </header>
      <div class="admin-modal__body">
        <label class="admin-field">
          <span class="admin-field__label">ZIP 文件</span>
          <input type="file" name="file" class="admin-field__control" accept=".zip" />
        </label>
      </div>
      <footer class="admin-modal__actions">
        <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-close>取消</button>
        <button type="submit" class="admin-btn admin-btn--primary admin-btn--compact">导入</button>
      </footer>
    </form>
  </dialog>

  <dialog class="admin-modal resources-modal resources-modal--detail" data-resources-detail aria-labelledby="detail-dialog-title">
    <div class="admin-modal__panel">
      <header class="admin-modal__head">
        <div>
          <p class="admin-modal__eyebrow" data-resources-detail-kind></p>
          <h2 class="admin-modal__title" id="detail-dialog-title" data-resources-detail-title></h2>
        </div>
        <button type="button" class="admin-modal__close" data-resources-detail-close aria-label="关闭">×</button>
      </header>
      <div class="admin-modal__body resources-detail__body">
        <div class="resources-detail__preview" data-resources-detail-preview></div>
        <dl class="resources-drawer__meta" data-resources-detail-meta></dl>
      </div>
      <footer class="admin-modal__actions">
        <div class="resources-drawer__actions">
          <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-detail-copy-path>复制路径</button>
          <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-detail-copy-md>复制引用</button>
          <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-detail-export>导出条目</button>
          <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-detail-rename>重命名</button>
          <button type="button" class="admin-btn admin-btn--tool admin-btn--compact" data-resources-detail-move>移动</button>
          <button type="button" class="admin-btn admin-btn--danger admin-btn--compact" data-resources-detail-delete>删除</button>
        </div>
      </footer>
    </div>
  </dialog>
</section>
`;

beforeAll(() => {
  const prototype = window.HTMLDialogElement.prototype as HTMLDialogElement & {
    showModal?: () => void;
    close?: () => void;
  };
  if (typeof prototype.showModal !== 'function') {
    prototype.showModal = function showModal(this: HTMLDialogElement): void {
      this.setAttribute('open', '');
    };
  }
  if (typeof prototype.close !== 'function') {
    prototype.close = function close(this: HTMLDialogElement): void {
      if (!this.hasAttribute('open')) return;
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
  // jsdom 的 scrollTo 只会打印 "Not implemented"，替身避免噪音；滚动位置本就没有布局。
  window.scrollTo = () => {};
});

type MountResult = {
  root: HTMLElement;
  status: HTMLElement;
  fetchMock: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
  confirm: ReturnType<typeof vi.fn>;
  teardown: () => void;
};

const mount = (options: {
  url?: string;
  items?: MediaItem[];
  fetchImpl?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
} = {}): MountResult => {
  document.body.innerHTML = `
    <div class="admin-status-slot">
      <p class="admin-status" data-admin-resources-status data-state="loading">载入中…</p>
      <p id="admin-resources-status-live" aria-live="polite"></p>
    </div>
    ${MARKUP}
  `;
  const root = document.querySelector<HTMLElement>('[data-admin-resources-root]');
  if (!root) throw new Error('fixture root missing');
  window.localStorage.clear();
  window.history.replaceState({}, '', options.url ?? '/admin/resources/');

  const items = options.items ?? ITEMS;
  const fetchMock = vi.fn(options.fetchImpl ?? (async () => new Response(
    JSON.stringify(listPayload(items)),
    { status: 200, headers: { 'content-type': 'application/json' } }
  )));
  const prompt = vi.fn(() => { throw new Error('window.prompt 不应再被调用'); });
  const confirm = vi.fn(() => { throw new Error('window.confirm 不应再被调用'); });
  const deps: InitResourcesDeps = {
    window,
    document,
    fetch: fetchMock as unknown as typeof fetch,
    prompt: prompt as unknown as (message?: string, defaultValue?: string) => string | null,
    confirm: confirm as unknown as (message: string) => boolean,
    localStorage: window.localStorage,
    history: window.history
  };
  const teardown = initResources(root, deps);
  return {
    root,
    status: document.querySelector<HTMLElement>('[data-admin-resources-status]') as HTMLElement,
    fetchMock,
    prompt,
    confirm,
    teardown
  };
};

const waitForCards = async (root: HTMLElement): Promise<void> => {
  await vi.waitFor(() => {
    expect(root.querySelectorAll('.resources-card, .resources-row').length).toBeGreaterThan(0);
  });
};

const submitModal = (dialog: HTMLDialogElement): void => {
  const form = dialog.querySelector('form');
  if (!form) throw new Error('modal form missing');
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
};

const lastJsonBody = (fetchMock: ReturnType<typeof vi.fn>, urlPart: string): Record<string, unknown> => {
  const call = [...fetchMock.mock.calls].reverse().find(([input]) => String(input).includes(urlPart));
  if (!call) throw new Error(`no fetch call for ${urlPart}`);
  const init = call[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
};

let active: MountResult | null = null;

afterEach(() => {
  // 用例可能在弹窗仍打开时结束：先走 close() 释放 scroll-lock 计数，再拆 DOM。
  for (const dialog of [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')]) {
    dialog.close();
  }
  active?.teardown();
  active = null;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  document.body.removeAttribute('style');
});

beforeEach(() => {
  window.localStorage.clear();
});

describe('资源页弹窗：不再使用原生 prompt/confirm', () => {
  it('详情删除走 .admin-modal 确认，文案含文件名，请求体正确', async () => {
    active = mount({ url: '/admin/resources/?collection=blog&entry=demo' });
    await waitForCards(active.root);

    active.root.querySelector<HTMLElement>('.resources-card__open')?.click();
    const detail = document.querySelector<HTMLDialogElement>('[data-resources-detail]');
    expect(detail?.open).toBe(true);

    active.root.querySelector<HTMLElement>('[data-resources-detail-delete]')?.click();
    const dialog = document.querySelector<HTMLDialogElement>('.admin-modal[aria-labelledby^="resources-modal-title"]');
    expect(dialog).not.toBeNull();
    const text = dialog?.textContent ?? '';
    expect(text).toContain('确定删除 a.png？此操作不可撤销。');
    expect(active.confirm).not.toHaveBeenCalled();
    expect(active.prompt).not.toHaveBeenCalled();

    submitModal(dialog as HTMLDialogElement);
    await vi.waitFor(() => {
      expect(lastJsonBody(active!.fetchMock, '/batch')).toEqual({ action: 'delete', items: [{ path: 'content/blog/demo/images/a.png' }] });
    });
    expect(active.confirm).not.toHaveBeenCalled();
  });

  it('批量删除确认列出文件名，确认后一次提交全部选中项', async () => {
    active = mount({ url: '/admin/resources/?collection=blog&entry=demo' });
    await waitForCards(active.root);

    const checkboxes = active.root.querySelectorAll<HTMLInputElement>('.resources-card__select');
    checkboxes[0]?.click();
    checkboxes[1]?.click();
    await vi.waitFor(() => {
      expect(active!.root.querySelector<HTMLElement>('[data-resources-selection]')?.hidden).toBe(false);
    });

    active.root.querySelector<HTMLElement>('[data-resources-batch="delete"]')?.click();
    const dialog = document.querySelector<HTMLDialogElement>('.admin-modal[aria-labelledby^="resources-modal-title"]');
    expect(dialog).not.toBeNull();
    const text = dialog?.textContent ?? '';
    expect(text).toContain('确定删除 2 个文件？此操作不可撤销。');
    expect(text).toContain('a.png');
    expect(text).toContain('b.png');
    expect(active.confirm).not.toHaveBeenCalled();

    submitModal(dialog as HTMLDialogElement);
    await vi.waitFor(() => {
      expect(lastJsonBody(active!.fetchMock, '/batch')).toEqual({
        action: 'delete',
        items: [{ path: 'content/blog/demo/images/a.png' }, { path: 'content/blog/demo/images/b.png' }]
      });
    });
  });
});

describe('资源页弹窗：非法名前端拦截', () => {
  it('重命名拦截 .. / 路径分隔符 / 改扩展名，且不发请求', async () => {
    active = mount({ url: '/admin/resources/?collection=blog&entry=demo' });
    await waitForCards(active.root);
    active.root.querySelector<HTMLElement>('.resources-card__open')?.click();
    active.root.querySelector<HTMLElement>('[data-resources-detail-rename]')?.click();

    const dialog = document.querySelector<HTMLDialogElement>('.admin-modal[aria-labelledby^="resources-modal-title"]');
    const input = dialog?.querySelector<HTMLInputElement>('input');
    expect(input?.value).toBe('a.png');
    const fetchCallsBefore = active.fetchMock.mock.calls.length;

    input!.value = '../evil.png';
    submitModal(dialog as HTMLDialogElement);
    expect(dialog?.querySelector<HTMLElement>('[data-modal-error]')?.textContent).toContain('路径分隔符');

    input!.value = 'changed.jpg';
    submitModal(dialog as HTMLDialogElement);
    expect(dialog?.querySelector<HTMLElement>('[data-modal-error]')?.textContent).toContain('扩展名必须保持不变');

    expect(active.fetchMock.mock.calls.length).toBe(fetchCallsBefore);
    expect(dialog?.open).toBe(true);
  });

  it('批量重命名逐个校验，扩展名不变且提交完整文件名', async () => {
    active = mount({ url: '/admin/resources/?collection=blog&entry=demo' });
    await waitForCards(active.root);
    const checkboxes = active.root.querySelectorAll<HTMLInputElement>('.resources-card__select');
    checkboxes[0]?.click();
    checkboxes[1]?.click();
    await vi.waitFor(() => {
      expect(active!.root.querySelector<HTMLElement>('[data-resources-selection]')?.hidden).toBe(false);
    });

    active.root.querySelector<HTMLElement>('[data-resources-batch="rename"]')?.click();
    const dialog = document.querySelector<HTMLDialogElement>('.admin-modal[aria-labelledby^="resources-modal-title"]');
    const inputs = [...(dialog?.querySelectorAll<HTMLInputElement>('.admin-field__control') ?? [])];
    expect(inputs.map((input) => input.value)).toEqual(['a.png', 'b.png']);

    inputs[0]!.value = 'a-changed.md';
    submitModal(dialog as HTMLDialogElement);
    expect(dialog?.querySelector<HTMLElement>('[data-modal-error]')?.textContent).toContain('扩展名必须保持不变');

    inputs[0]!.value = 'renamed.png';
    inputs[1]!.value = 'b.pdf';
    submitModal(dialog as HTMLDialogElement);
    expect(dialog?.querySelector<HTMLElement>('[data-modal-error]')?.textContent).toContain('扩展名必须保持不变');

    inputs[0]!.value = 'renamed.png';
    inputs[1]!.value = 'b2.png';
    submitModal(dialog as HTMLDialogElement);
    await vi.waitFor(() => {
      expect(lastJsonBody(active!.fetchMock, '/batch')).toEqual({
        action: 'rename',
        items: [
          { path: 'content/blog/demo/images/a.png', name: 'renamed.png' },
          { path: 'content/blog/demo/images/b.png', name: 'b2.png' }
        ]
      });
    });
    expect(active.prompt).not.toHaveBeenCalled();
    expect(active.confirm).not.toHaveBeenCalled();
  });

  it('移动目标目录非法时拦截', async () => {
    active = mount({ url: '/admin/resources/?collection=blog&entry=demo' });
    await waitForCards(active.root);
    active.root.querySelector<HTMLElement>('.resources-card__open')?.click();
    active.root.querySelector<HTMLElement>('[data-resources-detail-move]')?.click();

    const dialog = document.querySelector<HTMLDialogElement>('.admin-modal[aria-labelledby^="resources-modal-title"]');
    const input = dialog?.querySelector<HTMLInputElement>('input');
    input!.value = 'public/elsewhere';
    submitModal(dialog as HTMLDialogElement);
    expect(dialog?.querySelector<HTMLElement>('[data-modal-error]')?.textContent).toContain('content/ 或 public/images/');

    const before = active.fetchMock.mock.calls.length;
    input!.value = 'content/blog/demo/files';
    submitModal(dialog as HTMLDialogElement);
    await vi.waitFor(() => {
      expect(active!.fetchMock.mock.calls.length).toBe(before + 2);
    });
    expect(lastJsonBody(active.fetchMock, '/batch')).toEqual({
      action: 'move',
      items: [{ path: 'content/blog/demo/images/a.png', to: 'content/blog/demo/files' }]
    });
  });
});

describe('资源页弹窗：关闭路径与滚动锁', () => {
  it('关闭按钮 / 遮罩 / close() 三条路径都移除弹窗并解锁滚动', async () => {
    active = mount({ url: '/admin/resources/?collection=blog&entry=demo' });
    await waitForCards(active.root);

    const closeDetail = (): void => {
      document.querySelector<HTMLElement>('[data-resources-detail-close]')?.click();
    };
    const openRename = async (): Promise<HTMLDialogElement> => {
      active!.root.querySelector<HTMLElement>('.resources-card__open')?.click();
      active!.root.querySelector<HTMLElement>('[data-resources-detail-rename]')?.click();
      const dialog = document.querySelector<HTMLDialogElement>('.admin-modal[aria-labelledby^="resources-modal-title"]');
      expect(dialog?.open).toBe(true);
      // 详情 + 确认弹窗两层锁：html 处于 hidden。
      expect(document.documentElement.style.overflow).toBe('hidden');
      return dialog as HTMLDialogElement;
    };

    // 1) 关闭按钮
    let dialog = await openRename();
    dialog.querySelector<HTMLElement>('[data-modal-close]')?.click();
    await vi.waitFor(() => { expect(document.querySelector('.admin-modal[aria-labelledby^="resources-modal-title"]')).toBeNull(); });
    closeDetail();
    await vi.waitFor(() => { expect(document.documentElement.style.overflow).toBe(''); });

    // 2) 遮罩
    dialog = await openRename();
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await vi.waitFor(() => { expect(document.querySelector('.admin-modal[aria-labelledby^="resources-modal-title"]')).toBeNull(); });
    closeDetail();
    await vi.waitFor(() => { expect(document.documentElement.style.overflow).toBe(''); });

    // 3) dialog.close()（模拟 Esc：原生 close 会触发 close 事件）
    dialog = await openRename();
    dialog.close();
    await vi.waitFor(() => { expect(document.querySelector('.admin-modal[aria-labelledby^="resources-modal-title"]')).toBeNull(); });
    closeDetail();
    await vi.waitFor(() => { expect(document.documentElement.style.overflow).toBe(''); });
  });

  it('上传弹窗：无文件时弹窗内报错且不发请求；关闭后解锁', async () => {
    active = mount({ url: '/admin/resources/?collection=blog&entry=demo' });
    await waitForCards(active.root);

    active.root.querySelector<HTMLElement>('[data-resources-upload-open]')?.click();
    const upload = active.root.querySelector<HTMLDialogElement>('[data-resources-upload-dialog]');
    expect(upload?.open).toBe(true);

    const form = upload?.querySelector('form');
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(upload?.querySelector<HTMLElement>('[data-modal-error]')?.textContent).toContain('请选择要上传的文件');
    });
    expect(active.fetchMock.mock.calls.some(([input]) => String(input).includes('/upload/image'))).toBe(false);

    upload?.querySelector<HTMLElement>('[data-resources-close]')?.click();
    await vi.waitFor(() => { expect(upload?.open).toBe(false); });
    expect(document.documentElement.style.overflow).toBe('');
  });
});

describe('资源页弹窗：孤儿/未归属禁用导出 + stale state 回归', () => {
  it('孤儿条目导出按钮禁用；正常条目可用', async () => {
    active = mount({ url: '/admin/resources/' });
    await waitForCards(active.root);

    const cards = [...active.root.querySelectorAll<HTMLElement>('.resources-card')];
    const orphanCard = cards.find((card) => card.dataset.path === 'content/blog/orphan.png');
    orphanCard?.querySelector<HTMLElement>('.resources-card__open')?.click();
    let detail = document.querySelector<HTMLDialogElement>('[data-resources-detail]');
    let exportButton = detail?.querySelector<HTMLButtonElement>('[data-resources-detail-export]');
    expect(exportButton?.disabled).toBe(true);
    expect(exportButton?.getAttribute('aria-disabled')).toBe('true');
    expect(exportButton?.title).toContain('未归属条目');
    detail?.querySelector<HTMLElement>('[data-resources-detail-close]')?.click();

    const normalCard = cards.find((card) => card.dataset.path === 'content/blog/demo/images/a.png');
    normalCard?.querySelector<HTMLElement>('.resources-card__open')?.click();
    detail = document.querySelector<HTMLDialogElement>('[data-resources-detail]');
    exportButton = detail?.querySelector<HTMLButtonElement>('[data-resources-detail-export]');
    expect(exportButton?.disabled).toBe(false);
    expect(exportButton?.getAttribute('aria-disabled')).toBe('false');
  });

  it('导航后上传弹窗按最新 model.state 打开（0.2.3 stale state 回归）', async () => {
    active = mount({ url: '/admin/resources/' });
    await waitForCards(active.root);
    expect(window.location.search).toBe('');

    // 点击目录树里的「Demo」版本节点 → navigate 更新 model.state。
    const versionNode = active.root.querySelector<HTMLElement>('.admin-tree__node[data-kind="version"]');
    expect(versionNode).not.toBeNull();
    versionNode?.click();
    await vi.waitFor(() => {
      expect(window.location.search).toContain('entry=demo');
    });

    active.root.querySelector<HTMLElement>('[data-resources-upload-open]')?.click();
    const upload = active.root.querySelector<HTMLDialogElement>('[data-resources-upload-dialog]');
    expect(upload?.open).toBe(true);
    expect(upload?.querySelector<HTMLElement>('[data-resources-upload-target]')?.textContent).toContain('文章');
    expect(upload?.querySelector<HTMLElement>('[data-resources-upload-target]')?.textContent).toContain('demo');
    expect(active.status.textContent).not.toContain('请先从左侧选择');
  });
});
