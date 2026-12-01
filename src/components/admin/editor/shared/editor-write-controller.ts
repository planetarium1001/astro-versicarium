import type { AdminContentDeletableCollectionKey } from '../../../../lib/admin-console/content-delete-contract';
import {
  deleteContentEntry as requestContentDelete,
  saveContentEntry,
  type AdminContentIssue,
  type AdminContentWriteResult
} from './content-editor-client';
import type { StatusState } from './editor-shell-helpers';

/**
 * 编辑器写盘控制器（纯 `.ts`，无 runes）。
 *
 * 三个工作区的「保存 → issues/errors 落状态 → 冲突基线 → 文案」「删除 → 跳回列表」
 * 是逐字重复的：Bits/About 的保存流程完全同构（差别只在请求体与成功文案），
 * Blog 复用同一套反馈/删除流程、把发布/冲突合并留在自己的控制器里。
 *
 * 状态由调用方用 `$state({...})` 创建后传入，控制器只做属性赋值，Svelte 保持响应式。
 */
export type EditorFeedbackState = {
  busy: boolean;
  statusState: StatusState;
  statusText: string;
  errors: string[];
  issues: AdminContentIssue[];
  writeResult: AdminContentWriteResult | null;
};

export type EditorSaveFeedbackCopy = {
  saving: string;
  saved: string;
  noChange: string;
  saveFallbackError: string;
  conflictHint: string;
  conflictStatusText: string;
  conflictState: StatusState;
  conflictResolvedStatusText: string;
  conflictResolvedState: StatusState;
  saveFailedStatusText: string;
  missingResultError: string;
  writeResponseStatusText: string;
  requestFailedError: string;
  requestFailedStatusText: string;
};

export type EditorSaveOutcome = Awaited<ReturnType<typeof saveContentEntry>>;

export type EditorSaveDriver = {
  state: EditorFeedbackState;
  copy: EditorSaveFeedbackCopy;
  /** 组装并发出保存请求（collection/body/frontmatter 差异留在组件）。 */
  save: () => Promise<EditorSaveOutcome>;
  getRevision: () => string;
  setRevision: (revision: string) => void;
  /** 409 时把响应里的磁盘最新值载入为冲突基线；返回是否成功载入。 */
  applyConflictBaseline: (outcome: EditorSaveOutcome) => boolean;
  /** 成功时提交编辑值/正文与基线。 */
  commitSuccess: (outcome: EditorSaveOutcome) => void;
  /** 成功文案（默认：changed ? saved : noChange）。 */
  getSuccessText?: (result: AdminContentWriteResult) => { state: StatusState; text: string };
};

/** Bits/About 的保存流程：保存 → issues/errors → 冲突基线 → 反馈。 */
export const runEditorSave = async (driver: EditorSaveDriver): Promise<'ok' | 'conflict' | 'error'> => {
  const { state, copy } = driver;
  state.busy = true;
  state.errors = [];
  state.issues = [];
  state.writeResult = null;
  setEditorStatus(state, 'loading', copy.saving);

  try {
    const saveOutcome = await driver.save();

    if (saveOutcome.revision && saveOutcome.responseOk) driver.setRevision(saveOutcome.revision);

    if (!saveOutcome.responseOk || !saveOutcome.payloadOk) {
      state.issues = saveOutcome.issues;
      const nextErrors = saveOutcome.errors.length > 0 ? saveOutcome.errors : [copy.saveFallbackError];
      if (saveOutcome.status === 409 && driver.applyConflictBaseline(saveOutcome)) {
        if (saveOutcome.revision) driver.setRevision(saveOutcome.revision);
        state.errors = [...nextErrors, copy.conflictHint];
        setEditorStatus(state, copy.conflictState, copy.conflictStatusText);
        return 'conflict';
      }

      state.errors = nextErrors;
      setEditorStatus(
        state,
        saveOutcome.status === 409 ? copy.conflictState : 'error',
        saveOutcome.status === 409 ? copy.conflictResolvedStatusText : copy.saveFailedStatusText
      );
      return 'error';
    }

    const result = saveOutcome.result;
    if (!result) {
      state.errors = [copy.missingResultError];
      setEditorStatus(state, 'error', copy.writeResponseStatusText);
      return 'error';
    }

    state.writeResult = result;
    driver.commitSuccess(saveOutcome);
    const success = driver.getSuccessText?.(result) ?? {
      state: result.changed ? 'ok' : 'ready',
      text: result.changed ? copy.saved : copy.noChange
    };
    setEditorStatus(state, success.state, success.text);
    return 'ok';
  } catch {
    state.errors = [copy.requestFailedError];
    setEditorStatus(state, 'error', copy.requestFailedStatusText);
    return 'error';
  } finally {
    state.busy = false;
  }
};

export type EditorDeleteOutcome = Awaited<ReturnType<typeof requestContentDelete>>;

export type EditorDeleteDriver = {
  state: EditorFeedbackState;
  endpoint: string;
  collection: AdminContentDeletableCollectionKey;
  entryId: string;
  relativePath: string;
  returnHref: string;
  getRevision: () => string;
  setRevision: (revision: string) => void;
  /** 删除确认里的标题（各集合字段不同）。 */
  getDeleteTitle: () => string;
  isDirty: () => boolean;
  /** 确认删除前把当前编辑内容记为新基线（删除成功后的跳转前状态）。 */
  commitBaselineBeforeLeave: () => void;
  /** 删除后返回列表的轻提示（写 sessionStorage）。 */
  storeListFeedback: () => void;
  assignLocation: (href: string) => void;
  /** 失败时是否自定义 errors/issues（Blog 用空数组覆盖）。 */
  applyFailure?: (outcome: EditorDeleteOutcome) => void;
  loading: string;
  /**
   * 「响应异常 / 请求异常」两条兜底分支的错误列表与状态文案。
   * Bits/About 默认是纯文本列表；Blog 的 HEAD 行为是清空 errors 只留状态文案。
   */
  errorFeedback?: {
    responseAnomalyErrors?: string[];
    responseAnomalyStatusText?: string;
    requestFailureErrors?: string[];
    requestFailureStatusText?: string;
  };
};

export const runEditorDelete = async (driver: EditorDeleteDriver): Promise<void> => {
  const { state } = driver;
  const confirmMessage = buildEditorDeleteConfirmMessage({
    title: driver.getDeleteTitle(),
    relativePath: driver.relativePath,
    dirty: driver.isDirty()
  });
  if (!window.confirm(confirmMessage)) return;

  state.busy = true;
  clearEditorWriteFeedback(state);
  setEditorStatus(state, 'loading', driver.loading);

  try {
    const deleteOutcome = await requestContentDelete({
      endpoint: driver.endpoint,
      collection: driver.collection,
      entryId: driver.entryId,
      revision: driver.getRevision(),
      expectedRelativePath: driver.relativePath
    });
    if (deleteOutcome.revision) driver.setRevision(deleteOutcome.revision);

    if (!deleteOutcome.responseOk || !deleteOutcome.payloadOk) {
      if (driver.applyFailure) driver.applyFailure(deleteOutcome);
      else {
        state.errors = deleteOutcome.errors;
        state.issues = deleteOutcome.issues;
      }
      setEditorStatus(
        state,
        deleteOutcome.status === 409 ? 'warn' : 'error',
        deleteOutcome.errors[0] ?? '删除失败'
      );
      return;
    }

    const result = deleteOutcome.result;
    if (!result || !result.deleted || !result.trashedPath) {
      state.errors = driver.errorFeedback?.responseAnomalyErrors ?? ['删除响应异常，请检查开发日志'];
      state.issues = [];
      setEditorStatus(
        state,
        'error',
        driver.errorFeedback?.responseAnomalyStatusText ?? '删除响应异常'
      );
      return;
    }

    driver.commitBaselineBeforeLeave();
    driver.storeListFeedback();
    driver.assignLocation(driver.returnHref || '/admin/content/');
  } catch {
    state.errors = driver.errorFeedback?.requestFailureErrors ?? ['删除请求失败，请稍后重试'];
    state.issues = [];
    setEditorStatus(
      state,
      'error',
      driver.errorFeedback?.requestFailureStatusText ?? '删除请求失败'
    );
  } finally {
    state.busy = false;
  }
};

export const setEditorStatus = (
  state: Pick<EditorFeedbackState, 'statusState' | 'statusText'>,
  statusState: StatusState,
  statusText: string
): void => {
  state.statusState = statusState;
  state.statusText = statusText;
};

export const clearEditorWriteFeedback = (
  state: Pick<EditorFeedbackState, 'errors' | 'issues' | 'writeResult'>
): void => {
  state.errors = [];
  state.issues = [];
  state.writeResult = null;
};

/** 输入变更：清掉上一次反馈；错误/警告态不被「继续输入」覆盖。 */
export const markEditorDirty = (state: EditorFeedbackState, isDirty: boolean): void => {
  clearEditorWriteFeedback(state);
  if (state.statusState === 'error' || state.statusState === 'warn') return;
  if (isDirty) setEditorStatus(state, 'idle', '');
};

/** 详情弹窗/操作菜单里通用的「确认删除」文案，三处逐字相同。 */
export const buildEditorDeleteConfirmMessage = (input: {
  title: string;
  relativePath: string;
  dirty: boolean;
}): string => [
  `确认删除《${input.title}》？`,
  '',
  `源文件：${input.relativePath}`,
  ...(input.dirty ? ['', '当前未保存改动不会写入文件，删除会移动当前源文件。'] : []),
  '',
  '文件会移到 .trash/content/，之后可从回收站手动恢复。'
].join('\n');
