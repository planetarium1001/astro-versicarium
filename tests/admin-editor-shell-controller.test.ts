// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createEditorShellController,
  type EditorShellControllerGetters
} from '../src/components/admin/editor/blog/editor-shell-controller';
import type { EditorShellState } from '../src/components/admin/editor/blog/editor-shell-state';
import { createFrontmatterPanelState } from '../src/components/admin/editor/shared/frontmatter-panel-state';
import { writeEditorLocalBackup } from '../src/lib/admin-console/editor-local-backup';
import { buildContentWriteConflict } from '../src/lib/admin-console/content-write-conflict';

const createState = (): EditorShellState<Record<string, unknown>> => ({
  busy: false,
  previewBusy: false,
  statusState: 'idle',
  statusText: '',
  errors: [],
  issues: [],
  writeResult: null,
  previewHtml: '',
  previewWarnings: [],
  previewError: '',
  frontmatter: { title: '草稿标题' },
  baselineFrontmatter: { title: '磁盘标题' },
  baselineBody: '磁盘正文',
  body: '内存正文',
  currentRevision: 'rev-1',
  imageInsertOpen: false,
  galleryInsertOpen: false,
  editingImageBlock: null,
  editingGalleryBlock: null,
  publishDialogOpen: false,
  publishIntent: 'publish',
  publishedAtMode: 'keep',
  publishError: '',
  publishReceipt: null,
  lastSavedAtText: '',
  conflict: null,
  conflictDialogOpen: false,
  conflictChoice: 'mine',
  conflictError: '',
  pendingPublishIntent: null,
  conflictTheirs: null,
  backupHint: null
});

const createController = (
  state: EditorShellState<Record<string, unknown>>,
  overrides: Partial<EditorShellControllerGetters> = {},
  publishState = 'draft'
) => createEditorShellController({
  state,
  collection: 'blog',
  publishableCollection: 'blog',
  endpoint: '/api/admin/content/entry',
  deleteEndpoint: '/api/admin/content/delete',
  returnHref: '/admin/content/',
  entryId: '2026-01-01-post',
  relativePath: 'content/blog/2026-01-01-post/index.md',
  writeFeedbackStorageKey: 'feedback-key',
  writeFeedbackStorageTtlMs: 60_000,
  adapter: {
    cloneValues: (values) => structuredClone(values),
    isFrontmatterIssuePath: (path) => path === 'title',
    getWriteFieldLabel: (field) => field,
    getDeleteTitle: (values) => String((values as { title?: string }).title ?? '标题')
  },
  bodyEditingEnabled: true,
  previewEnabled: true,
  getters: {
    isDirty: () => true,
    bodyDirty: () => false,
    frontmatterDirty: () => true,
    publishState: () => publishState,
    resolvedPublicHref: () => '/blog/2026-01-01-post/',
    publishChecklist: () => ({ blockers: [], warnings: [], checks: [] } as never),
    getNowText: () => '2026-01-01 10:00',
    getEditorShellElement: () => null,
    anyDialogOpen: () => false,
    imageInsertEnabled: () => true,
    galleryInsertEnabled: () => true,
    captureReturnFocus: () => {},
    closeActionMenu: () => {},
    replaceText: () => {},
    insertText: () => {},
    getFrontmatterPanel: () => createFrontmatterPanelState(),
    setFrontmatterPanel: () => {},
    ...overrides
  }
});

describe('editor shell controller：状态与弹窗闸门', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('反馈 kind 映射到统一状态栏文案', () => {
    const state = createState();
    const controller = createController(state);

    controller.setStatusFromFeedback('saved');
    expect(state.statusState).toBe('ok');
    expect(state.statusText.length).toBeGreaterThan(0);

    controller.clearStatus();
    expect(state.statusState).toBe('idle');
    expect(state.statusText).toBe('');
  });

  it('dirty 时同步状态栏，但错误/警告态不被覆盖', () => {
    const state = createState();
    state.statusState = 'ok';
    state.statusText = '已保存';
    const controller = createController(state);

    controller.syncDirtyStatus();
    expect(state.statusState).toBe('idle');

    state.statusState = 'warn';
    state.statusText = '检测到外部更新';
    controller.syncDirtyStatus();
    expect(state.statusState).toBe('warn');
  });

  it('冲突未解决时保存直接短路为 conflict，不发任何请求', async () => {
    const state = createState();
    state.conflict = { entries: [] } as never;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const controller = createController(state);

    expect(controller.guardConflict()).toBe(true);
    expect(state.conflictDialogOpen).toBe(true);

    const outcome = await controller.requestContentWrite();
    expect(outcome).toBe('conflict');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('发布弹窗按当前发布态开合：已发布不再打开发布、草稿不再打开撤销', () => {
    const draftState = createState();
    const draftController = createController(draftState, {}, 'draft');
    draftController.openPublishDialog('unpublish');
    expect(draftState.publishDialogOpen).toBe(false);
    draftController.openPublishDialog('publish');
    expect(draftState.publishDialogOpen).toBe(true);
    expect(draftState.publishIntent).toBe('publish');

    const publishedState = createState();
    const publishedController = createController(publishedState, {}, 'published');
    publishedController.openPublishDialog('publish');
    expect(publishedState.publishDialogOpen).toBe(false);
    publishedController.openPublishDialog('unpublish');
    expect(publishedState.publishDialogOpen).toBe(true);
    expect(publishedState.publishIntent).toBe('unpublish');

    publishedController.closePublishDialog();
    expect(publishedState.publishDialogOpen).toBe(false);
    expect(publishedState.publishError).toBe('');
  });

  it('重置把当前值还原为基线并清反馈', () => {
    const state = createState();
    state.errors = ['旧错误'];
    state.issues = [{ path: 'title', message: '旧问题' }];
    const controller = createController(state);

    controller.resetToBaseline();
    expect(state.frontmatter).toEqual({ title: '磁盘标题' });
    expect(state.body).toBe('磁盘正文');
    expect(state.errors).toEqual([]);
    expect(state.issues).toEqual([]);
    expect(state.writeResult).toBeNull();
  });

  it('图片/画廊弹窗状态由能力开关守卫', () => {
    const state = createState();
    const controller = createController(state, {
      imageInsertEnabled: () => false,
      galleryInsertEnabled: () => false
    });

    controller.handleImageToolRequest({ range: [0, 1], draft: {} });
    expect(state.imageInsertOpen).toBe(false);

    controller.openGalleryInsert();
    expect(state.galleryInsertOpen).toBe(false);

    const enabledController = createController(state);
    enabledController.openGalleryInsert();
    expect(state.galleryInsertOpen).toBe(true);
    enabledController.closeGalleryInsert();
    expect(state.galleryInsertOpen).toBe(false);
  });
});

describe('editor shell controller：删除失败面的 HEAD 等价性', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const deleteWith = async (fetchImpl: () => Promise<Response>) => {
    const state = createState();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn(fetchImpl));
    const controller = createController(state);
    await controller.deleteContentEntry(new MouseEvent('click'));
    return state;
  };

  it('业务失败保留服务端完整 errors 列表（不只剩第一条）', async () => {
    const state = await deleteWith(async () => new Response(JSON.stringify({
      ok: false,
      errors: ['检测到内容文件已在外部更新', '请刷新后重试']
    }), { status: 409, headers: { 'content-type': 'application/json' } }));

    expect(state.errors).toEqual(['检测到内容文件已在外部更新', '请刷新后重试']);
    expect(state.statusState).toBe('warn');
    expect(state.statusText).toBe('检测到内容文件已在外部更新');
  });

  it('响应异常清空 errors，状态文案保留完整句子', async () => {
    const state = await deleteWith(async () => new Response(JSON.stringify({
      ok: true,
      result: { deleted: false }
    }), { status: 200, headers: { 'content-type': 'application/json' } }));

    expect(state.errors).toEqual([]);
    expect(state.statusText).toBe('删除响应异常，请检查开发日志');
  });

  it('请求异常清空 errors，状态文案保留「请稍后重试」', async () => {
    const state = await deleteWith(async () => {
      throw new Error('network down');
    });

    expect(state.errors).toEqual([]);
    expect(state.statusText).toBe('删除请求失败，请稍后重试');
  });
});

describe('editor shell controller：冲突/备份正文归一化', () => {
  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('冲突基线重载把 CRLF / 孤立回车归一化为换行', () => {
    const state = createState();
    state.conflictTheirs = { values: { title: '他们' }, body: 'a\r\nb\rc', revision: 'rev-2' };
    const controller = createController(state);

    controller.reloadConflictTheirs();

    expect(state.body).toBe('a\nb\nc');
    // HEAD：冲突基线的正文保持磁盘原文（不归一化），只有编辑态正文归一化。
    expect(state.baselineBody).toBe('a\r\nb\rc');
    expect(state.currentRevision).toBe('rev-2');
  });

  it('冲突合并（applyConflictAndSave）把 CRLF / 孤立回车归一化为换行', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: true, result: { saved: true } }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
    );
    const state = createState();
    state.conflict = buildContentWriteConflict({
      base: { title: 'T0' },
      mine: { title: 'T1' },
      theirs: { title: 'T0' },
      baseBody: 'base',
      mineBody: 'mine',
      theirsBody: 'a\r\nb\rc',
      bodyEnabled: true,
      getLabel: (key) => key,
      revision: 'rev-2'
    });
    state.conflictChoice = 'theirs';
    state.conflictTheirs = { values: { title: 'T0' }, body: 'a\r\nb\rc', revision: 'rev-2' };
    const controller = createController(state);

    await controller.applyConflictAndSave();

    expect(state.body).toBe('a\nb\nc');
  });

  it('本机备份恢复把 CRLF / 孤立回车归一化为换行', () => {
    window.sessionStorage.setItem('astro-whono:admin-editor:backup-tab', 'tab-test');
    writeEditorLocalBackup(window.localStorage, {
      collection: 'blog',
      entryId: '2026-01-01-post',
      tabId: 'tab-test',
      revision: 'rev-1',
      frontmatter: { title: '备份标题' },
      body: '第一行\r\n第二行\r第三行',
      savedAt: Date.now()
    });

    const state = createState();
    const controller = createController(state);
    controller.initializeBackup();
    controller.restoreEditorBackup();

    expect(state.body).toBe('第一行\n第二行\n第三行');
  });
});

/**
 * 「跳到正文」的单一实现契约（任务 20261201-02 / ac-1）。
 *
 * 0.2.3 把这段逻辑内联进 handlePublishChecklistAction 后删掉了组件里的 focusBodyEditor，
 * 但模板 writePanel.onJumpToBody 还在引用它 → 运行时 ReferenceError、整页白屏。
 * 修复后控制器对外暴露 focusBodyEditor，两个入口共用同一份实现。
 */
describe('editor shell controller：跳到正文的单一实现', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const createShellElement = () => {
    const shellEl = document.createElement('section');
    shellEl.className = 'admin-editor-shell';
    const bodyPane = document.createElement('div');
    bodyPane.className = 'admin-editor-shell__pane--body';
    const editorSurface = document.createElement('div');
    editorSurface.className = 'cm-content';
    editorSurface.setAttribute('tabindex', '-1');
    bodyPane.appendChild(editorSurface);
    shellEl.appendChild(bodyPane);
    document.body.appendChild(shellEl);
    const scrollSpy = vi.fn();
    bodyPane.scrollIntoView = scrollSpy;
    return { shellEl, bodyPane, editorSurface, scrollSpy };
  };

  it('focusBodyEditor 聚焦正文编辑面并滚动到正文顶（问题面板「跳到正文」）', () => {
    const { shellEl, bodyPane, editorSurface, scrollSpy } = createShellElement();
    const state = createState();
    const controller = createController(state, { getEditorShellElement: () => shellEl });

    controller.focusBodyEditor();

    expect(document.activeElement).toBe(editorSurface);
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'start' });
    expect(bodyPane.querySelector('textarea, .cm-content')).toBe(editorSurface);
  });

  it('发布检查清单的 focus-body 与 focusBodyEditor 行为一致（共用同一实现）', () => {
    const { shellEl, editorSurface, scrollSpy } = createShellElement();
    const state = createState();
    const controller = createController(state, { getEditorShellElement: () => shellEl });

    controller.handlePublishChecklistAction('focus-body');

    expect(document.activeElement).toBe(editorSurface);
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'start' });
  });

  it('编辑器壳层还没挂上时不抛错（focusBodyEditor 可安全空跑）', () => {
    const state = createState();
    const controller = createController(state, { getEditorShellElement: () => null });

    expect(() => controller.focusBodyEditor()).not.toThrow();
  });
});
