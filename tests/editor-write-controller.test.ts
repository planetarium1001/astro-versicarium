// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildEditorDeleteConfirmMessage,
  runEditorDelete,
  runEditorSave,
  type EditorDeleteDriver,
  type EditorFeedbackState,
  type EditorSaveFeedbackCopy,
  type EditorSaveOutcome
} from '../src/components/admin/editor/shared/editor-write-controller';

const createState = (overrides: Partial<EditorFeedbackState> = {}): EditorFeedbackState => ({
  busy: false,
  statusState: 'idle',
  statusText: '',
  errors: [],
  issues: [],
  writeResult: null,
  ...overrides
});

const COPY: EditorSaveFeedbackCopy = {
  saving: '正在保存内容',
  saved: '内容已保存',
  noChange: '当前没有变更',
  saveFallbackError: '保存失败，请检查当前内容与磁盘状态',
  conflictHint: '已载入磁盘最新版本作为冲突基线',
  conflictStatusText: '检测到外部更新，草稿已保留',
  conflictState: 'warn',
  conflictResolvedStatusText: '检测到外部更新',
  conflictResolvedState: 'warn',
  saveFailedStatusText: '写入失败',
  missingResultError: '响应体缺少 result 字段，请检查开发日志',
  writeResponseStatusText: '写入响应异常',
  requestFailedError: '保存请求失败，请稍后重试',
  requestFailedStatusText: '保存请求失败'
};

const createSaveOutcome = (overrides: Partial<EditorSaveOutcome>): EditorSaveOutcome => ({
  responseOk: true,
  payloadOk: true,
  status: 200,
  revision: 'rev-2',
  errors: [],
  issues: [],
  result: { changed: true, written: true, changedFields: ['title'], relativePath: 'content/blog/a/index.md', orderWarning: '' },
  latestValues: null,
  latestBody: null,
  ...overrides
});

describe('editor write controller：保存流程', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('成功后提交基线、更新 revision 并写入保存文案', async () => {
    const state = createState();
    let revision = 'rev-1';
    const commitSuccess = vi.fn();

    const outcome = await runEditorSave({
      state,
      copy: COPY,
      save: async () => createSaveOutcome({}),
      getRevision: () => revision,
      setRevision: (next) => {
        revision = next;
      },
      applyConflictBaseline: () => false,
      commitSuccess
    });

    expect(outcome).toBe('ok');
    expect(revision).toBe('rev-2');
    expect(commitSuccess).toHaveBeenCalledTimes(1);
    expect(state.busy).toBe(false);
    expect(state.statusState).toBe('ok');
    expect(state.statusText).toBe('内容已保存');
    expect(state.writeResult?.changedFields).toEqual(['title']);
  });

  it('409 且能载入磁盘基线时保留草稿并给出 warn 文案', async () => {
    const state = createState();
    const applyConflictBaseline = vi.fn(() => true);

    const outcome = await runEditorSave({
      state,
      copy: COPY,
      save: async () => createSaveOutcome({
        responseOk: false,
        payloadOk: false,
        status: 409,
        revision: 'server-rev',
        latestBody: '磁盘正文'
      }),
      getRevision: () => 'rev-1',
      setRevision: () => {},
      applyConflictBaseline,
      commitSuccess: () => {}
    });

    expect(outcome).toBe('conflict');
    expect(applyConflictBaseline).toHaveBeenCalledTimes(1);
    expect(state.errors).toContain(COPY.conflictHint);
    expect(state.statusState).toBe('warn');
    expect(state.statusText).toBe(COPY.conflictStatusText);
  });

  it('payload 失败但非 409 时使用服务端错误并落到 error 态', async () => {
    const state = createState();

    const outcome = await runEditorSave({
      state,
      copy: COPY,
      save: async () => createSaveOutcome({
        responseOk: true,
        payloadOk: false,
        errors: ['标题不能为空']
      }),
      getRevision: () => 'rev-1',
      setRevision: () => {},
      applyConflictBaseline: () => false,
      commitSuccess: () => {}
    });

    expect(outcome).toBe('error');
    expect(state.errors).toEqual(['标题不能为空']);
    expect(state.statusState).toBe('error');
    expect(state.statusText).toBe(COPY.saveFailedStatusText);
  });

  it('响应缺少 result 时给出可诊断错误，抛异常走网络失败文案', async () => {
    const missingResultState = createState();
    await runEditorSave({
      state: missingResultState,
      copy: COPY,
      save: async () => createSaveOutcome({ result: null }),
      getRevision: () => 'rev-1',
      setRevision: () => {},
      applyConflictBaseline: () => false,
      commitSuccess: () => {}
    });
    expect(missingResultState.errors).toEqual([COPY.missingResultError]);

    const throwingState = createState();
    const outcome = await runEditorSave({
      state: throwingState,
      copy: COPY,
      save: async () => {
        throw new Error('network down');
      },
      getRevision: () => 'rev-1',
      setRevision: () => {},
      applyConflictBaseline: () => false,
      commitSuccess: () => {}
    });
    expect(outcome).toBe('error');
    expect(throwingState.errors).toEqual([COPY.requestFailedError]);
    expect(throwingState.busy).toBe(false);
  });
});

describe('editor write controller：删除流程', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const createDeleteDriver = (overrides: Partial<EditorDeleteDriver> = {}): {
    driver: EditorDeleteDriver;
    state: EditorFeedbackState;
    commitBaseline: ReturnType<typeof vi.fn>;
    assignLocation: ReturnType<typeof vi.fn>;
    storeFeedback: ReturnType<typeof vi.fn>;
  } => {
    const state = createState();
    const commitBaseline = vi.fn();
    const assignLocation = vi.fn();
    const storeFeedback = vi.fn();
    const driver: EditorDeleteDriver = {
      state,
      endpoint: '/api/admin/content/delete',
      collection: 'bits',
      entryId: 'bits-1',
      relativePath: 'content/bits/bits-1/index.md',
      returnHref: '/admin/content/',
      getRevision: () => 'rev-1',
      setRevision: () => {},
      getDeleteTitle: () => '标题',
      isDirty: () => false,
      commitBaselineBeforeLeave: commitBaseline,
      storeListFeedback: storeFeedback,
      assignLocation,
      loading: '正在移动到回收站',
      ...overrides
    };
    return { driver, state, commitBaseline, assignLocation, storeFeedback };
  };

  it('成功后提交基线、写列表反馈并跳回列表', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      result: { deleted: true, trashedPath: '.trash/content/bits/bits-1' }
    }), { status: 200, headers: { 'content-type': 'application/json' } })));

    const { driver, state, commitBaseline, assignLocation, storeFeedback } = createDeleteDriver();
    await runEditorDelete(driver);

    expect(commitBaseline).toHaveBeenCalledTimes(1);
    expect(storeFeedback).toHaveBeenCalledTimes(1);
    expect(assignLocation).toHaveBeenCalledWith('/admin/content/');
    expect(state.busy).toBe(false);
  });

  it('用户取消确认时不发请求', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { driver } = createDeleteDriver();
    await runEditorDelete(driver);

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('删除失败时把服务端错误写进状态，且不跳转', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      ok: false,
      errors: ['检测到内容文件已在外部更新']
    }), { status: 409, headers: { 'content-type': 'application/json' } })));

    const { driver, state, assignLocation } = createDeleteDriver();
    await runEditorDelete(driver);

    expect(assignLocation).not.toHaveBeenCalled();
    expect(state.errors).toEqual(['检测到内容文件已在外部更新']);
    expect(state.statusState).toBe('warn');
  });

  it('删除确认文案在有未保存改动时多一行提示', () => {
    const clean = buildEditorDeleteConfirmMessage({ title: '标题', relativePath: 'a.md', dirty: false });
    const dirty = buildEditorDeleteConfirmMessage({ title: '标题', relativePath: 'a.md', dirty: true });

    expect(clean).toContain('确认删除《标题》？');
    expect(clean).toContain('文件会移到 .trash/content/');
    expect(clean).not.toContain('当前未保存改动不会写入文件');
    expect(dirty).toContain('当前未保存改动不会写入文件');
  });
});
