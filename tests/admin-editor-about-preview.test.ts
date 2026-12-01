import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAboutEditorPreviewController } from '../src/components/admin/editor/fixed-page/about-editor-preview';

type PreviewState = ReturnType<typeof createState>;

const createState = () => ({
  previewHtml: '',
  previewBusy: false,
  previewError: '',
  previewWarnings: [] as string[],
  issues: [] as Array<{ path: string; message: string }>
});

const createResponse = (payload: unknown): Response =>
  new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

const createController = (state: PreviewState) => {
  const onPreviewResult = vi.fn();
  const controller = createAboutEditorPreviewController({
    state,
    endpoint: '/api/admin/preview',
    entryId: 'index',
    getSource: () => '正文',
    onPreviewResult
  });
  return { controller, onPreviewResult };
};

describe('About 编辑器预览：issues 同步', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('预览失败把服务端校验 issues 写回状态（错误面板/信息弹窗可见）', async () => {
    const state = createState();
    state.issues = [{ path: '旧字段', message: '旧问题' }];
    vi.stubGlobal('fetch', vi.fn(async () => createResponse({
      ok: false,
      errors: ['预览失败：缺少标题'],
      issues: [{ path: 'title', message: '标题不能为空' }]
    })));

    const { controller } = createController(state);
    await controller.request();

    expect(state.previewError).toBe('预览失败：缺少标题');
    expect(state.issues).toEqual([{ path: 'title', message: '标题不能为空' }]);
  });

  it('预览成功清空上一次 issues，并把结果交给组件派生 previewResult', async () => {
    const state = createState();
    state.issues = [{ path: 'title', message: '残留问题' }];
    const previewResult = { html: '<p>ok</p>', warnings: ['提示'], codeHighlight: 'none', elapsedMs: 1 };
    vi.stubGlobal('fetch', vi.fn(async () => createResponse({ ok: true, result: previewResult })));

    const { controller, onPreviewResult } = createController(state);
    await controller.request();

    expect(state.issues).toEqual([]);
    expect(onPreviewResult).toHaveBeenCalledWith(previewResult);
    expect(state.previewWarnings).toEqual(['提示']);
  });
});
