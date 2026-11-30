import type { AdminContentIssue, AdminContentPreviewResult } from '../shared/content-editor-client';
import {
  createEditorPreviewController,
  type EditorPreviewUiState
} from '../shared/editor-preview-controller';

export type AboutPreviewState = EditorPreviewUiState & {
  issues: AdminContentIssue[];
};

export type AboutPreviewControllerOptions = {
  state: AboutPreviewState;
  endpoint: string;
  entryId: string;
  getSource: () => string;
  /** 成功时把完整预览结果交给组件存 `previewResult`（正文 HTML 从它派生）。 */
  onPreviewResult: (result: AdminContentPreviewResult) => void;
};

/**
 * About（固定页）编辑器的预览接线：
 *
 * HEAD 行为 —— 预览失败把服务端校验 issues 写回状态（错误面板/信息弹窗红框可见），
 * 预览成功则清空上一次的 issues；否则会残留旧 issue 或丢失预览校验结果。
 */
export const createAboutEditorPreviewController = (options: AboutPreviewControllerOptions) =>
  createEditorPreviewController({
    state: options.state,
    endpoint: options.endpoint,
    collection: 'about',
    entryId: options.entryId,
    getSource: options.getSource,
    onSuccess: (result) => {
      options.onPreviewResult(result);
      options.state.issues = [];
    },
    onFailure: (outcome) => {
      options.state.issues = outcome.issues;
    }
  });
