import { describe, expect, it, vi } from 'vitest';

import { createEditorPreviewController } from '../src/components/admin/editor/shared/editor-preview-controller';

const createPreviewState = () => ({
  previewHtml: '',
  previewBusy: false,
  previewError: '',
  previewWarnings: [] as string[]
});

const createPreviewResponse = (payload: unknown): Response =>
  new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

describe('bits editor preview warnings', () => {
  it('keeps API preview warnings wired into the preview status bar state', async () => {
    const state = createPreviewState();
    const fetchMock = vi.fn(async () => createPreviewResponse({
      ok: true,
      result: { html: '<p>hi</p>', warnings: ['第一段过长', '图片缺失'], codeHighlight: 'none', elapsedMs: 3 }
    }));
    vi.stubGlobal('fetch', fetchMock);

    const controller = createEditorPreviewController({
      state,
      endpoint: '/api/admin/preview',
      collection: 'bits',
      entryId: 'bits-2026-06-01',
      getSource: () => '正文'
    });

    await controller.request();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(state.previewWarnings).toEqual(['第一段过长', '图片缺失']);
    expect(state.previewHtml).toContain('<p>hi</p>');
    expect(state.previewBusy).toBe(false);
    expect(state.previewError).toBe('');

    vi.unstubAllGlobals();
    controller.destroy();
  });

  it('starts each request by clearing busy/error/warnings, and failures leave a readable error', async () => {
    const state = createPreviewState();
    state.previewWarnings = ['旧警告'];
    state.previewHtml = '<p>旧预览</p>';

    const fetchMock = vi.fn(async () => createPreviewResponse({
      ok: false,
      errors: ['预览失败：内容为空']
    }));
    vi.stubGlobal('fetch', fetchMock);

    const controller = createEditorPreviewController({
      state,
      endpoint: '/api/admin/preview',
      collection: 'bits',
      entryId: 'bits-2026-06-01',
      getSource: () => '正文'
    });

    await controller.request();

    expect(state.previewWarnings).toEqual([]);
    expect(state.previewError).toBe('预览失败：内容为空');
    expect(state.previewBusy).toBe(false);

    vi.unstubAllGlobals();
    controller.destroy();
  });

  it('abort(true) 清掉忙碌态，abort(false) 保留（与旧实现一致）', () => {
    const state = createPreviewState();
    const controller = createEditorPreviewController({
      state,
      endpoint: '/api/admin/preview',
      collection: 'bits',
      entryId: 'bits-2026-06-01',
      getSource: () => '正文'
    });

    state.previewBusy = true;
    controller.abort(false);
    expect(state.previewBusy).toBe(true);

    controller.abort(true);
    expect(state.previewBusy).toBe(false);
    controller.destroy();
  });
});
