import type { AdminContentCollectionKey } from '../../../../lib/admin-console/content-collections';
import {
  renderContentPreview,
  type AdminContentIssue,
  type AdminContentPreviewResult
} from './content-editor-client';
import { createEditorPreviewRequestGuard } from './editor-preview-request-guard';
import { getPreviewDebounceMs } from './editor-shell-helpers';

/**
 * 编辑器预览控制器（纯 `.ts`，无 runes）：
 *
 * 三个编辑器工作区（Bits / About / Blog）的「请求守卫 → 预览渲染 → 错误/警告 → 防抖调度」
 * 逐字重复。这里把它收敛成一份实现，组件只提供状态对象与少量钩子。
 *
 * 状态放调用方传入的 `$state` 对象：控制器只做属性赋值，Svelte 仍按深层响应式更新模板。
 */
export type EditorPreviewUiState = {
  previewHtml: string;
  previewBusy: boolean;
  previewError: string;
  previewWarnings: string[];
  previewIssues?: AdminContentIssue[];
};

export type EditorPreviewControllerOptions = {
  state: EditorPreviewUiState;
  endpoint: string;
  collection: AdminContentCollectionKey;
  entryId: string;
  /** 当前正文快照（预览按正文生成）。 */
  getSource: () => string;
  /** 预览在页面上的可用性（如 blog 的 `previewEnabled`）。 */
  isEnabled?: () => boolean;
  /** 渲染成功后的额外提交（例如 scrollBinding.refreshPreviewHtml / 保存 previewResult）。 */
  onSuccess?: (result: AdminContentPreviewResult) => void | Promise<void>;
  /** 失败时是否需要把 issues 交给调用方（About 用它同步 issue 列表）。 */
  onFailure?: (outcome: { issues: AdminContentIssue[]; errors: string[] }) => void;
  /** 失败时是否要写状态栏（Blog 用）。 */
  onStatusError?: (text: string) => void;
};

export type EditorPreviewController = {
  request: () => Promise<void>;
  abort: (invalidate?: boolean) => void;
  /** `$effect` 主体：返回调度清理函数（或 undefined）。 */
  sync: () => void | (() => void);
  destroy: () => void;
  getLatestSource: () => string;
};

export const createEditorPreviewController = (
  options: EditorPreviewControllerOptions
): EditorPreviewController => {
  const { state } = options;
  const guard = createEditorPreviewRequestGuard();

  const abort = (invalidate = false): void => {
    guard.abortActiveRequest({ invalidate });
    if (invalidate) state.previewBusy = false;
  };

  const request = async (): Promise<void> => {
    if (options.isEnabled && !options.isEnabled()) return;
    const source = options.getSource();
    const previewRequest = guard.beginRequest(source);

    state.previewBusy = true;
    state.previewError = '';
    state.previewWarnings = [];

    try {
      const previewOutcome = await renderContentPreview({
        endpoint: options.endpoint,
        collection: options.collection,
        entryId: options.entryId,
        source,
        signal: previewRequest.signal
      });

      if (!previewRequest.isCurrentForSource(options.getSource())) return;

      const previewResult = previewOutcome.result;
      if (!previewOutcome.responseOk || !previewOutcome.payloadOk || !previewResult) {
        state.previewError = previewOutcome.errors[0] ?? '预览生成失败，请检查响应与控制台日志';
        options.onFailure?.(previewOutcome);
        options.onStatusError?.('预览生成失败');
        return;
      }

      if (options.onSuccess) await options.onSuccess(previewResult);
      else state.previewHtml = previewResult.html;
      state.previewWarnings = previewResult.warnings;
    } catch {
      if (previewRequest.signal.aborted || !previewRequest.isCurrent()) return;
      state.previewError = '预览请求失败，请稍后重试';
      options.onStatusError?.('预览请求失败');
    } finally {
      if (previewRequest.isCurrent()) {
        state.previewBusy = false;
        guard.finishRequest(previewRequest);
      }
    }
  };

  const sync = (): void | (() => void) => {
    if (options.isEnabled && !options.isEnabled()) return undefined;

    const source = options.getSource();
    if (guard.consumeInitialRequest()) {
      void request();
      return undefined;
    }

    if (source === guard.getLatestSource()) {
      guard.clearScheduledRequest();
      return undefined;
    }

    abort(true);
    return guard.scheduleRequest(source, Math.max(320, getPreviewDebounceMs(source)), () => {
      void request();
    });
  };

  return {
    request,
    abort,
    sync,
    destroy: () => guard.destroy(),
    getLatestSource: () => guard.getLatestSource()
  };
};
