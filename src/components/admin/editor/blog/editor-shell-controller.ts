import {
  applyContentWriteConflict,
  buildContentWriteConflict,
  shouldBlockContentWrite
} from '../../../../lib/admin-console/content-write-conflict';
import {
  buildPublishReceipt,
  buildPublishValues,
  evaluatePublishChecklist,
  hasPublishBlocker,
  type PublishIntent,
  type PublishableCollectionKey
} from '../../../../lib/admin-console/content-publish-checklist';
import {
  getSaveSuccessKind,
  getWriteFeedback,
  WRITE_FEEDBACK
} from '../../../../lib/admin-console/content-write-feedback';
import {
  buildEditorRestoredValues,
  clearEditorLocalBackup,
  createEditorBackupScheduler,
  formatEditorBackupSavedAt,
  isEditorLocalBackupWorthRestoring,
  readEditorLocalBackup,
  writeEditorLocalBackup,
  type EditorBackupScheduler
} from '../../../../lib/admin-console/editor-local-backup';
import { getFrontmatterGroupForIssuePath } from '../../../../lib/admin-console/frontmatter-layout';
import {
  saveContentEntry,
  type AdminContentIssue
} from '../shared/content-editor-client';
import {
  buildScopedContentWriteInput,
  mergeWriteResultIntoEditorState,
  type ContentWriteScope
} from '../shared/content-write-commit';
import { isBlogEditorValues } from '../shared/content-editor-adapters';
import {
  clearStoredWriteFeedback,
  formatEditorSavedAt,
  normalizeEditorBodyValue,
  readStoredWriteFeedback,
  storeWriteFeedback,
  type StatusState
} from '../shared/editor-shell-helpers';
import { bindEditorShortcuts, resolveEditorShortcut } from '../shared/editor-save-shortcut';
import {
  clearEditorWriteFeedback,
  runEditorDelete,
  setEditorStatus
} from '../shared/editor-write-controller';
import {
  reduceFrontmatterPanel,
  type FrontmatterPanelAction,
  type FrontmatterPanelState
} from '../shared/frontmatter-panel-state';
import type { EditorShellState } from './editor-shell-state';

type EditorShellAdapter<TValues> = {
  cloneValues: (values: TValues) => TValues;
  isFrontmatterIssuePath: (path: string) => boolean;
  getWriteFieldLabel: (field: string) => string;
  getDeleteTitle: (values: TValues, entryId: string) => string;
};

export type EditorShellControllerGetters = {
  isDirty: () => boolean;
  bodyDirty: () => boolean;
  frontmatterDirty: () => boolean;
  publishState: () => string;
  resolvedPublicHref: () => string;
  publishChecklist: () => ReturnType<typeof evaluatePublishChecklist>;
  getNowText: () => string;
  getEditorShellElement: () => HTMLElement | null;
  anyDialogOpen: () => boolean;
  imageInsertEnabled: () => boolean;
  galleryInsertEnabled: () => boolean;
  captureReturnFocus: (trigger?: HTMLElement | null) => void;
  closeActionMenu: (target: EventTarget | null) => void;
  replaceText: (range: unknown, text: string, placement?: unknown) => void;
  insertText: (text: string, placement?: unknown) => void;
  getFrontmatterPanel: () => FrontmatterPanelState;
  setFrontmatterPanel: (panel: FrontmatterPanelState) => void;
};

export type EditorShellControllerOptions<TValues extends object> = {
  state: EditorShellState<TValues>;
  collection: 'blog' | 'projects' | 'devlog';
  publishableCollection: PublishableCollectionKey;
  endpoint: string;
  deleteEndpoint: string;
  returnHref: string;
  entryId: string;
  relativePath: string;
  writeFeedbackStorageKey: string;
  writeFeedbackStorageTtlMs: number;
  adapter: EditorShellAdapter<TValues>;
  bodyEditingEnabled: boolean;
  previewEnabled: boolean;
  getters: EditorShellControllerGetters;
};

export type EditorShellController = {
  setStatus: (state: StatusState, text: string) => void;
  clearStatus: () => void;
  clearWriteFeedback: () => void;
  setStatusFromFeedback: (kind: Parameters<typeof getWriteFeedback>[0]) => void;
  syncDirtyStatus: () => void;
  guardConflict: () => boolean;
  openConflictDialog: (options?: { error?: string }) => void;
  closeConflictDialog: () => void;
  applyConflictAndSave: () => Promise<void>;
  reloadConflictTheirs: () => void;
  openPublishDialog: (intent: PublishIntent) => void;
  closePublishDialog: () => void;
  confirmPublish: () => Promise<void>;
  requestPublishFromShortcut: () => void;
  requestUnpublish: (event: MouseEvent) => void;
  handleShortcutAction: (action: 'save' | 'publish') => void;
  handlePublishChecklistAction: (actionId: 'open-info' | 'focus-body') => void;
  focusBodyEditor: () => void;
  requestContentWrite: (scope?: ContentWriteScope, intent?: PublishIntent | 'save') => Promise<'ok' | 'conflict' | 'error'>;
  deleteContentEntry: (event: MouseEvent) => Promise<void>;
  resetToBaseline: () => void;
  resetFrontmatterToBaseline: () => void;
  handleActionMenuReset: (event: MouseEvent) => void;
  handleActionMenuDownload: (event: MouseEvent) => void;
  dispatchFrontmatterPanel: (action: FrontmatterPanelAction) => void;
  closeFrontmatterPanel: () => void;
  openFrontmatterPanel: (trigger?: HTMLElement | null) => void;
  toggleFrontmatterPanel: (trigger?: HTMLElement | null) => void;
  handleImageToolRequest: (block: unknown) => void;
  openGalleryInsert: () => void;
  closeImageInsert: () => void;
  closeGalleryInsert: () => void;
  handleGalleryEditRequest: (block: unknown) => void;
  removeEditingGallery: () => void;
  onImageInsert: (text: string, placement?: unknown) => void;
  onGalleryInsert: (text: string, placement?: unknown) => void;
  initializeBackup: () => void;
  disposeBackup: () => () => void;
  restoreEditorBackup: () => void;
  discardEditorBackup: () => void;
  flushEditorBackup: () => void;
  touchEditorBackup: () => void;
  restoreStoredWriteFeedback: () => void;
  bindShortcuts: () => (() => void);
  getFrontmatterIssueGroupIds: (issues: readonly AdminContentIssue[]) => string[];
};

const BACKUP_TAB_STORAGE_KEY = 'astro-whono:admin-editor:backup-tab';
const CONTENT_LIST_DELETE_FEEDBACK_STORAGE_KEY = 'astro-whono:admin-content:list-delete-feedback';
const CONTENT_LIST_DELETE_FEEDBACK_VALUE = 'deleted';

/**
 * EditorShell 的写盘/发布/冲突/回执/本机备份控制器（纯 `.ts`）。
 *
 * 这些编排原本全部写在 1,427 行的 `.svelte` 脚本里，三个列表型集合共用同一个壳。
 * 控制器只操作传入的 `$state` 对象与 getter/callback，组件保留 runes 派生值与模板。
 */
export const createEditorShellController = <TValues extends object>(
  options: EditorShellControllerOptions<TValues>
): EditorShellController => {
  const { state, getters } = options;
  let backupTabId = '';
  let backupScheduler: EditorBackupScheduler | null = null;

  const cloneValues = (values: TValues): TValues => options.adapter.cloneValues(values);

  const setStatus = (statusState: StatusState, text: string): void => {
    setEditorStatus(state, statusState, text);
  };

  const clearStatus = (): void => setStatus('idle', '');

  const clearWriteFeedback = (): void => clearEditorWriteFeedback(state);

  const setStatusFromFeedback = (kind: Parameters<typeof getWriteFeedback>[0]): void => {
    const feedback = getWriteFeedback(kind);
    setStatus(feedback.state, feedback.text);
  };

  const syncDirtyStatus = (): void => {
    if (state.busy || state.statusState === 'warn' || state.statusState === 'error') return;
    if (getters.isDirty()) clearStatus();
  };

  // ---- 本机草稿备份 ----------------------------------------------------------
  const readBackupTabId = (): string => {
    try {
      const existing = window.sessionStorage.getItem(BACKUP_TAB_STORAGE_KEY);
      if (existing) return existing;
      const created = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      window.sessionStorage.setItem(BACKUP_TAB_STORAGE_KEY, created);
      return created;
    } catch {
      return 'tab-fallback';
    }
  };

  const clearEditorBackupIfPossible = (): void => {
    if (!backupTabId) return;
    clearEditorLocalBackup(window.localStorage, {
      collection: options.collection,
      entryId: options.entryId,
      tabId: backupTabId
    });
    state.backupHint = null;
  };

  const flushEditorBackup = (): void => {
    if (!backupTabId) return;
    if (state.busy || !getters.isDirty()) return;
    writeEditorLocalBackup(window.localStorage, {
      collection: options.collection,
      entryId: options.entryId,
      tabId: backupTabId,
      revision: state.currentRevision,
      frontmatter: state.frontmatter as never,
      body: options.bodyEditingEnabled ? state.body : '',
      savedAt: Date.now()
    });
  };

  const restoreEditorBackup = (): void => {
    if (!backupTabId) return;
    const read = readEditorLocalBackup(window.localStorage, {
      collection: options.collection,
      entryId: options.entryId,
      tabId: backupTabId,
      revision: state.currentRevision,
      now: Date.now()
    });
    if (!read) {
      clearEditorBackupIfPossible();
      return;
    }

    const restored = buildEditorRestoredValues(read.backup, state.frontmatter as unknown as Record<string, unknown>);
    state.frontmatter = cloneValues({ ...state.frontmatter, ...restored } as TValues);
    if (options.bodyEditingEnabled) state.body = normalizeEditorBodyValue(read.backup.body);
    clearEditorBackupIfPossible();
    setStatusFromFeedback('backup-restored');
  };

  const initializeBackup = (): void => {
    backupTabId = readBackupTabId();
    backupScheduler = createEditorBackupScheduler({
      write: flushEditorBackup,
      clear: clearEditorBackupIfPossible
    });

    const existing = readEditorLocalBackup(window.localStorage, {
      collection: options.collection,
      entryId: options.entryId,
      tabId: backupTabId,
      revision: state.currentRevision,
      now: Date.now()
    });
    if (
      existing
      && isEditorLocalBackupWorthRestoring(existing.backup, {
        frontmatter: state.baselineFrontmatter as unknown as Record<string, unknown>,
        body: state.baselineBody
      })
    ) {
      state.backupHint = {
        savedAtText: formatEditorBackupSavedAt(existing.backup.savedAt, Date.now()),
        stale: existing.stale
      };
    }
  };

  const touchEditorBackup = (): void => {
    if (state.busy || !backupScheduler) return;
    if (!getters.isDirty()) {
      backupScheduler.cancel();
      return;
    }
    backupScheduler.touch();
  };

  const disposeBackup = (): (() => void) => {
    const handlePageHide = () => backupScheduler?.flush();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') backupScheduler?.flush();
    };
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      backupScheduler?.dispose();
      backupScheduler = null;
    };
  };

  // ---- 信息弹窗状态机 --------------------------------------------------------
  const dispatchFrontmatterPanel = (action: FrontmatterPanelAction): void => {
    getters.setFrontmatterPanel(reduceFrontmatterPanel(getters.getFrontmatterPanel(), action));
  };

  const closeFrontmatterPanel = (): void => dispatchFrontmatterPanel({ type: 'close' });

  const openFrontmatterPanel = (trigger?: HTMLElement | null): void => {
    if (getters.getFrontmatterPanel().phase === 'closed') getters.captureReturnFocus(trigger);
    dispatchFrontmatterPanel({ type: 'open' });
  };

  const toggleFrontmatterPanel = (trigger?: HTMLElement | null): void => {
    if (getters.getFrontmatterPanel().phase !== 'closed') {
      closeFrontmatterPanel();
      return;
    }
    openFrontmatterPanel(trigger);
  };

  const getFrontmatterIssueGroupIds = (issues: readonly AdminContentIssue[]): string[] => {
    const groupIds: string[] = [];
    for (const issue of issues) {
      const groupId = getFrontmatterGroupForIssuePath(options.collection, issue.path);
      if (groupId && !groupIds.includes(groupId)) groupIds.push(groupId);
    }
    return groupIds;
  };

  // ---- 发布 / 冲突 -----------------------------------------------------------
  const openConflictDialog = (dialogOptions: { error?: string } = {}): void => {
    state.conflictError = dialogOptions.error ?? '';
    state.conflictDialogOpen = true;
  };

  const closeConflictDialog = (): void => {
    state.conflictDialogOpen = false;
    if (state.conflict) setStatusFromFeedback('conflict');
  };

  const guardConflict = (): boolean => {
    if (!shouldBlockContentWrite(state.conflict)) return false;
    setStatusFromFeedback('conflict');
    openConflictDialog();
    return true;
  };

  const openPublishDialog = (intent: PublishIntent): void => {
    if (guardConflict()) return;
    const publishState = getters.publishState();
    if (intent === 'unpublish' && publishState === 'draft') return;
    if (intent === 'publish' && publishState === 'published') return;
    state.publishIntent = intent;
    state.publishedAtMode = 'keep';
    state.publishError = '';
    state.publishDialogOpen = true;
  };

  const closePublishDialog = (): void => {
    state.publishDialogOpen = false;
    state.publishError = '';
  };

  /**
   * 问题面板的「跳到正文」：聚焦正文编辑器顶部（服务端 issue 没有行号）。
   *
   * 这段逻辑 0.2.2 是 EditorShell.svelte 里的组件内函数，0.2.3 被内联进
   * handlePublishChecklistAction；但模板的 writePanel.onJumpToBody 仍在引用它，
   * 于是组件水合时抛 `ReferenceError: focusBodyEditor is not defined`（P0 回归）。
   * 现在收敛成控制器里的一份实现，两个入口（问题面板 / 发布检查清单）共用。
   */
  const focusBodyEditor = (): void => {
    const bodyPane = getters.getEditorShellElement()?.querySelector<HTMLElement>('.admin-editor-shell__pane--body');
    const target = bodyPane?.querySelector<HTMLElement>('textarea, .cm-content, [contenteditable="true"]');
    target?.focus({ preventScroll: true });
    bodyPane?.scrollIntoView({ block: 'start' });
  };

  const handlePublishChecklistAction = (actionId: 'open-info' | 'focus-body'): void => {
    closePublishDialog();
    if (actionId === 'focus-body') {
      focusBodyEditor();
      return;
    }
    openFrontmatterPanel();
  };

  const requestPublishFromShortcut = (): void => {
    if (getters.publishState() !== 'draft') return;
    openPublishDialog('publish');
  };

  const requestUnpublish = (event: MouseEvent): void => {
    getters.closeActionMenu(event.currentTarget);
    openPublishDialog('unpublish');
  };

  const applyConflictAndSave = async (): Promise<void> => {
    const theirs = state.conflictTheirs;
    const currentConflict = state.conflict;
    if (!theirs || !currentConflict) return;

    const merged = applyContentWriteConflict(
      currentConflict,
      { values: state.frontmatter as unknown as Record<string, unknown>, body: options.bodyEditingEnabled ? state.body : '' },
      {
        choice: state.conflictChoice,
        intent: state.pendingPublishIntent ?? 'save',
        publishedAtMode: state.publishedAtMode,
        nowText: getters.getNowText(),
        theirsBody: theirs.body
      }
    );

    state.frontmatter = cloneValues(merged.values as TValues);
    if (options.bodyEditingEnabled) state.body = normalizeEditorBodyValue(merged.body);
    state.baselineFrontmatter = cloneValues(theirs.values as TValues);
    if (options.bodyEditingEnabled) state.baselineBody = theirs.body;
    state.currentRevision = theirs.revision;
    state.conflict = null;
    state.conflictTheirs = null;
    state.conflictError = '';
    state.conflictDialogOpen = false;

    const intent = state.pendingPublishIntent;
    state.pendingPublishIntent = null;
    const outcome = await requestContentWrite('all', intent ?? 'save');
    if (outcome === 'conflict') openConflictDialog();
  };

  const reloadConflictTheirs = (): void => {
    const theirs = state.conflictTheirs;
    if (!theirs) return;
    state.frontmatter = cloneValues(theirs.values as TValues);
    if (options.bodyEditingEnabled) state.body = normalizeEditorBodyValue(theirs.body);
    state.baselineFrontmatter = cloneValues(theirs.values as TValues);
    if (options.bodyEditingEnabled) state.baselineBody = theirs.body;
    state.currentRevision = theirs.revision;
    state.conflict = null;
    state.conflictTheirs = null;
    state.conflictError = '';
    state.conflictDialogOpen = false;
    clearWriteFeedback();
    setStatus('ready', '已载入磁盘最新版本');
  };

  // ---- 保存管线 --------------------------------------------------------------
  const requestContentWrite = async (
    scope: ContentWriteScope = 'all',
    intent: PublishIntent | 'save' = 'save'
  ): Promise<'ok' | 'conflict' | 'error'> => {
    if (guardConflict()) return 'conflict';

    const scopedBody = options.bodyEditingEnabled ? state.body : '';
    const loadingKind = intent === 'publish'
      ? 'publishing'
      : intent === 'unpublish'
        ? 'unpublishing'
        : 'saving';

    state.busy = true;
    clearWriteFeedback();
    clearStoredWriteFeedback(options.writeFeedbackStorageKey);
    state.publishError = '';
    setStatusFromFeedback(loadingKind);

    try {
      const scopedInput = buildScopedContentWriteInput({
        scope,
        frontmatter: state.frontmatter as never,
        body: scopedBody
      });
      const saveOutcome = await saveContentEntry({
        endpoint: options.endpoint,
        collection: options.collection,
        entryId: options.entryId,
        revision: state.currentRevision,
        frontmatter: scopedInput.frontmatter,
        ...(scopedInput.body !== undefined && options.bodyEditingEnabled && getters.bodyDirty() ? { body: scopedBody } : {})
      } as unknown as Parameters<typeof saveContentEntry>[0]);

      if (!saveOutcome.responseOk || !saveOutcome.payloadOk) {
        const latestValues = isBlogEditorValues(saveOutcome.latestValues)
          ? saveOutcome.latestValues as unknown as Record<string, unknown>
          : null;

        if (saveOutcome.status === 409 && latestValues) {
          state.conflict = buildContentWriteConflict({
            base: state.baselineFrontmatter as never,
            mine: state.frontmatter as never,
            theirs: latestValues,
            baseBody: state.baselineBody,
            mineBody: state.body,
            theirsBody: saveOutcome.latestBody ?? state.baselineBody,
            bodyEnabled: options.bodyEditingEnabled,
            getLabel: (key: string) => options.adapter.getWriteFieldLabel(key),
            revision: saveOutcome.revision ?? state.currentRevision
          });
          state.conflictTheirs = {
            values: latestValues,
            body: saveOutcome.latestBody ?? state.baselineBody,
            revision: saveOutcome.revision ?? state.currentRevision
          };
          state.conflictChoice = 'mine';
          state.pendingPublishIntent = intent === 'save' ? null : intent;
          state.publishDialogOpen = false;
          state.issues = saveOutcome.issues;
          state.errors = saveOutcome.errors;
          setStatusFromFeedback('conflict');
          openConflictDialog();
          return 'conflict';
        }

        state.issues = saveOutcome.issues;
        state.errors = saveOutcome.errors.length > 0 ? saveOutcome.errors : [WRITE_FEEDBACK['save-failed'].text];
        setStatusFromFeedback(intent === 'publish' ? 'publish-failed' : 'save-failed');
        state.publishError = state.errors[0] ?? '';
        const hasFrontmatterIssues = saveOutcome.issues.some(
          (issue) => options.adapter.isFrontmatterIssuePath(issue.path)
        );
        if (hasFrontmatterIssues) {
          dispatchFrontmatterPanel({
            type: 'reveal-issues',
            issueGroupIds: getFrontmatterIssueGroupIds(saveOutcome.issues)
          });
        }
        return 'error';
      }

      const result = saveOutcome.result;
      if (!result) {
        state.errors = ['响应体缺少 result 字段，请检查开发日志'];
        setStatusFromFeedback('save-failed');
        return 'error';
      }

      state.writeResult = result;
      const committed = mergeWriteResultIntoEditorState({
        scope,
        latestValues: (isBlogEditorValues(saveOutcome.latestValues) ? saveOutcome.latestValues : null) as never,
        latestBody: saveOutcome.latestBody,
        frontmatter: state.frontmatter as never,
        body: scopedBody
      } as never, { cloneValues: (values) => options.adapter.cloneValues(values as never) });

      state.frontmatter = cloneValues(committed.frontmatter as unknown as TValues);
      state.baselineFrontmatter = cloneValues(committed.baselineFrontmatter as unknown as TValues);
      if (options.bodyEditingEnabled) {
        state.body = committed.body;
        if (scope === 'all') state.baselineBody = committed.baselineBody;
      }
      if (saveOutcome.revision && saveOutcome.responseOk) state.currentRevision = saveOutcome.revision;

      state.lastSavedAtText = formatEditorSavedAt(new Date());
      if (scope === 'all') clearEditorBackupIfPossible();

      const nextPublishState = getters.publishState();
      if (intent === 'publish' || intent === 'unpublish') {
        state.publishReceipt = buildPublishReceipt({
          kind: intent === 'publish' ? 'published' : 'unpublished',
          href: getters.resolvedPublicHref()
        });
        setStatusFromFeedback(intent === 'publish' ? 'published' : 'unpublished');
      } else {
        const kind = getSaveSuccessKind({ changed: result.changed, publishState: nextPublishState as never });
        setStatusFromFeedback(kind);
        if (result.changed) {
          const feedback = getWriteFeedback(kind);
          storeWriteFeedback(options.writeFeedbackStorageKey, result, feedback.state, feedback.text);
        }
      }

      state.conflict = null;
      state.conflictTheirs = null;
      state.publishDialogOpen = false;
      dispatchFrontmatterPanel({ type: 'saved' });
      return 'ok';
    } catch {
      state.errors = [WRITE_FEEDBACK['network-failed'].text];
      setStatusFromFeedback('network-failed');
      return 'error';
    } finally {
      state.busy = false;
    }
  };

  const confirmPublish = async (): Promise<void> => {
    if (state.publishError) state.publishError = '';
    if (state.publishIntent === 'publish' && hasPublishBlocker(getters.publishChecklist())) return;

    state.frontmatter = cloneValues(
      buildPublishValues(state.frontmatter as never, {
        intent: state.publishIntent,
        publishedAtMode: state.publishedAtMode,
        nowText: getters.getNowText()
      }) as unknown as TValues
    );
    const intent = state.publishIntent;
    const outcome = await requestContentWrite('all', intent);
    if (outcome === 'ok') state.publishDialogOpen = false;
    if (outcome === 'conflict') state.publishDialogOpen = false;
  };

  const handleShortcutAction = (action: 'save' | 'publish'): void => {
    if (action === 'save') {
      if (guardConflict()) return;
      if (!getters.isDirty()) {
        setStatusFromFeedback('no-change');
        return;
      }
      void requestContentWrite('all');
      return;
    }
    requestPublishFromShortcut();
  };

  const bindShortcuts = (): (() => void) => bindEditorShortcuts({
    resolve: (event) => resolveEditorShortcut(event, {
      busy: state.busy,
      conflict: shouldBlockContentWrite(state.conflict),
      dialogOpen: getters.anyDialogOpen(),
      canPublish: true,
      publishState: getters.publishState() as never
    }),
    onAction: (action) => handleShortcutAction(action)
  });

  const restoreStoredWriteFeedback = (): void => {
    let storedFeedback: ReturnType<typeof readStoredWriteFeedback> = null;
    try {
      storedFeedback = readStoredWriteFeedback(options.writeFeedbackStorageKey, options.writeFeedbackStorageTtlMs);
    } catch {
      return;
    }
    if (!storedFeedback) return;
    state.writeResult = storedFeedback.result;
    setStatus(storedFeedback.statusState, storedFeedback.statusText);
    clearStoredWriteFeedback(options.writeFeedbackStorageKey);
  };

  // ---- 重置 / 删除 -----------------------------------------------------------
  const resetToBaseline = (): void => {
    state.frontmatter = cloneValues(state.baselineFrontmatter as unknown as TValues);
    state.body = state.baselineBody;
    clearWriteFeedback();
    clearStoredWriteFeedback(options.writeFeedbackStorageKey);
    clearStatus();
  };

  const resetFrontmatterToBaseline = (): void => {
    state.frontmatter = cloneValues(state.baselineFrontmatter as unknown as TValues);
    clearWriteFeedback();
    clearStoredWriteFeedback(options.writeFeedbackStorageKey);
    clearStatus();
  };

  const handleActionMenuReset = (event: MouseEvent): void => {
    getters.closeActionMenu(event.currentTarget);
    resetToBaseline();
  };

  const handleActionMenuDownload = (event: MouseEvent): void => {
    getters.closeActionMenu(event.currentTarget);
  };

  const storeContentListDeleteFeedback = (): void => {
    try {
      window.sessionStorage.setItem(CONTENT_LIST_DELETE_FEEDBACK_STORAGE_KEY, CONTENT_LIST_DELETE_FEEDBACK_VALUE);
    } catch {
      // 跳转后的轻提示只改善反馈可见性，不应影响删除主流程。
    }
  };

  const deleteContentEntry = async (event: MouseEvent): Promise<void> => {
    getters.closeActionMenu(event.currentTarget);
    if (state.busy) {
      setStatus('warn', '操作进行中');
      return;
    }
    await runEditorDelete({
      state,
      endpoint: options.deleteEndpoint,
      collection: options.collection,
      entryId: options.entryId,
      relativePath: options.relativePath,
      returnHref: options.returnHref,
      getRevision: () => state.currentRevision,
      setRevision: (revision) => {
        state.currentRevision = revision;
      },
      getDeleteTitle: () => options.adapter.getDeleteTitle(state.frontmatter as never, options.entryId),
      isDirty: () => getters.isDirty(),
      commitBaselineBeforeLeave: () => {
        state.baselineFrontmatter = cloneValues(state.frontmatter);
        state.baselineBody = state.body;
      },
      storeListFeedback: storeContentListDeleteFeedback,
      assignLocation: (href) => window.location.assign(href),
      // HEAD：业务失败保留服务端 errors 列表；只有「响应异常 / 请求异常」才清空 errors。
      errorFeedback: {
        responseAnomalyErrors: [],
        responseAnomalyStatusText: '删除响应异常，请检查开发日志',
        requestFailureErrors: [],
        requestFailureStatusText: '删除请求失败，请稍后重试'
      },
      loading: '正在移动到回收站'
    });
  };

  // ---- 图片 / 画廊弹窗 -------------------------------------------------------
  const handleImageToolRequest = (block: unknown): void => {
    if (!getters.imageInsertEnabled()) return;
    state.editingImageBlock = block as never;
    state.imageInsertOpen = true;
  };

  const openGalleryInsert = (): void => {
    if (!getters.galleryInsertEnabled()) return;
    state.editingGalleryBlock = null;
    state.galleryInsertOpen = true;
  };

  const closeImageInsert = (): void => {
    state.imageInsertOpen = false;
    state.editingImageBlock = null;
  };

  const closeGalleryInsert = (): void => {
    state.galleryInsertOpen = false;
    state.editingGalleryBlock = null;
  };

  const handleGalleryEditRequest = (block: unknown): void => {
    if (!getters.galleryInsertEnabled()) return;
    state.editingGalleryBlock = block as never;
    state.galleryInsertOpen = true;
  };

  const removeEditingGallery = (): void => {
    const galleryBlock = state.editingGalleryBlock;
    if (!galleryBlock) return;
    getters.replaceText((galleryBlock as { range: unknown }).range, '');
    state.editingGalleryBlock = null;
  };

  const onImageInsert = (text: string, placement?: unknown): void => {
    const imageBlock = state.editingImageBlock;
    if (imageBlock) {
      getters.replaceText((imageBlock as { range: unknown }).range, text, placement);
      state.editingImageBlock = null;
      return;
    }
    getters.insertText(text, placement);
  };

  const onGalleryInsert = (text: string, placement?: unknown): void => {
    const galleryBlock = state.editingGalleryBlock;
    if (galleryBlock) {
      getters.replaceText((galleryBlock as { range: unknown }).range, text, placement);
      state.editingGalleryBlock = null;
      return;
    }
    getters.insertText(text, placement);
  };

  return {
    setStatus,
    clearStatus,
    clearWriteFeedback,
    setStatusFromFeedback,
    syncDirtyStatus,
    guardConflict,
    openConflictDialog,
    closeConflictDialog,
    applyConflictAndSave,
    reloadConflictTheirs,
    openPublishDialog,
    closePublishDialog,
    confirmPublish,
    requestPublishFromShortcut,
    requestUnpublish,
    handleShortcutAction,
    handlePublishChecklistAction,
    focusBodyEditor,
    requestContentWrite,
    deleteContentEntry,
    resetToBaseline,
    resetFrontmatterToBaseline,
    handleActionMenuReset,
    handleActionMenuDownload,
    dispatchFrontmatterPanel,
    closeFrontmatterPanel,
    openFrontmatterPanel,
    toggleFrontmatterPanel,
    handleImageToolRequest,
    openGalleryInsert,
    closeImageInsert,
    closeGalleryInsert,
    handleGalleryEditRequest,
    removeEditingGallery,
    onImageInsert,
    onGalleryInsert,
    initializeBackup,
    disposeBackup,
    restoreEditorBackup,
    discardEditorBackup: clearEditorBackupIfPossible,
    flushEditorBackup,
    touchEditorBackup,
    restoreStoredWriteFeedback,
    bindShortcuts,
    getFrontmatterIssueGroupIds
  };
};
