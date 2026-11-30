<script lang="ts">
import { tick } from 'svelte';
import { containsMarkdownMath } from '../../../../lib/markdown-math';
import { ensureMarkdownMathStylesheet } from '../../../../lib/markdown-math-styles';
import {
  ADMIN_EDITOR_DEFAULTS_STORAGE_KEY,
  ADMIN_EDITOR_DISPLAY_PREFERENCE_STORAGE_KEY,
  ADMIN_EDITOR_LAYOUT_STORAGE_KEY,
  ADMIN_EDITOR_SIDE_PANEL_PREFERENCE_STORAGE_KEY,
  readStoredAdminEditorDefaults
} from '../../../../lib/admin-console/ui-prefs-keys';
import { closeClosestAdminDetailsMenu } from '../../../../scripts/admin-content/details-menu';
import {
  deleteContentEntry as requestContentDelete,
  renderContentPreview,
  saveContentEntry,
  type AdminContentIssue,
  type AdminContentWriteResult
} from '../shared/content-editor-client';
import type { AdminBlogEditorValues } from '../../../../lib/admin-console/content-editor-payload';
import { flattenEntryIdToSlug } from '../../../../utils/slug-rules';
import EditorDialogs from './EditorDialogs.svelte';
import EditorBackupBanner from './EditorBackupBanner.svelte';
import EditorPublishBanner from './EditorPublishBanner.svelte';
import EditorFooterActions from '../shared/EditorFooterActions.svelte';
import EditorTopControls from '../shared/EditorTopControls.svelte';
import EditorWorkspace from '../shared/EditorWorkspace.svelte';
import {
  ADMIN_EDITOR_DETAILS_MENU_SELECTORS,
  syncArticleInfoTriggers
} from '../shared/editor-page-integration';
import { createEditorPageLifecycle } from '../shared/editor-page-lifecycle';
import {
  CONTENT_LIST_DELETE_FEEDBACK_STORAGE_KEY,
  CONTENT_LIST_DELETE_FEEDBACK_VALUE
} from '../shared/content-list-feedback';
import {
  buildContentExportHref,
  clearStoredWriteFeedback,
  EDITOR_NOT_SAVED_YET_TEXT,
  formatEditorSavedAt,
  EDITOR_OUTLINE_TARGET_SCROLL_OFFSET_RATIO,
  getEditorBodyCharCount,
  getEditorScrollSyncToggleLabel,
  getPreviewDebounceMs,
  normalizeEditorBodyValue,
  readStoredWriteFeedback,
  storeWriteFeedback,
  type StatusState
} from '../shared/editor-shell-helpers';
import { createEditorShellController } from '../shared/editor-shell-controller.svelte';
import {
  createEditorScrollBinding,
  waitForAnimationFrame
} from '../shared/editor-scroll-binding.svelte';
import { attachEditorScrollListeners } from '../shared/editor-scroll-listeners';
import { buildEditorTopControlsProps } from '../shared/editor-top-controls-props';
import type { EditableImageBlock } from '../media-insert/editor-image-blocks';
import type { EditableGalleryBlock } from '../media-insert/editor-gallery-blocks';
import {
  buildBlogOutlineListItems,
  extractMarkdownOutline,
  type MarkdownOutlineJumpCommand,
  type MarkdownOutlineItem
} from '../markdown/editor-outline-helpers';
import {
  scrollPreviewToOutlineKey as scrollPreviewElementToOutlineKey
} from '../markdown/editor-outline-scroll';
import {
  createEditorPreviewRequestGuard
} from '../shared/editor-preview-request-guard';
import type { MarkdownToolbarCommand } from '../markdown/markdown-tools';
import { createMarkdownCommandDispatcher } from '../markdown/editor-markdown-command-dispatcher';
import type { BlogEditorShellProps } from './editor-shell-props';
import { formatSiteNowDateTimeText, formatSiteTodayDateText } from '../../../../lib/admin-console/datetime-field';
import type { AdminContentDialogOptions } from '../../../../lib/admin-console/content-series-options';
import {
  buildPublishReceipt,
  buildPublishValues,
  derivePublishState,
  evaluatePublishChecklist,
  getAdminContentEntryPublicPath,
  hasPublishBlocker,
  type PublishedAtMode,
  type PublishIntent,
  type PublishReceipt,
  type PublishableCollectionKey
} from '../../../../lib/admin-console/content-publish-checklist';
import {
  applyContentWriteConflict,
  buildContentWriteConflict,
  shouldBlockContentWrite,
  type ConflictChoice,
  type ContentWriteConflict
} from '../../../../lib/admin-console/content-write-conflict';
import {
  getSaveSuccessKind,
  getWriteFeedback,
  WRITE_FEEDBACK,
  type WriteFeedbackKind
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
  createFrontmatterPanelState,
  isFrontmatterPanelOpen,
  reduceFrontmatterPanel,
  type FrontmatterPanelAction
} from '../shared/frontmatter-panel-state';
import { bindEditorShortcuts, resolveEditorShortcut } from '../shared/editor-save-shortcut';
import {
  buildScopedContentWriteInput,
  mergeWriteResultIntoEditorState,
  type ContentWriteScope
} from '../shared/content-write-commit';
import { getContentEditorAdapter, isBlogEditorValues } from '../shared/content-editor-adapters';

const LEAVE_CONFIRM_MESSAGE = '当前有未保存更改，确定要离开此页吗？';
const ARTICLE_INFO_TRIGGER_SELECTOR = '[data-admin-article-info-trigger]';
const PAGE_ACTIONS_HOST_SELECTOR = '[data-admin-editor-page-actions-host]';
const FRONTMATTER_PANEL_ID = 'admin-editor-frontmatter-panel';
/** 壳层由 blog / projects / devlog 共用，信息弹窗文案按集合取。 */
const ARTICLE_INFO_COPY: Record<BlogEditorShellProps['collection'], {
  dialogTitle: string;
  fieldsAriaLabel: string;
}> = {
  blog: { dialogTitle: '文章信息', fieldsAriaLabel: '随笔字段' },
  projects: { dialogTitle: '项目信息', fieldsAriaLabel: '项目字段' },
  devlog: { dialogTitle: '更新信息', fieldsAriaLabel: '更新字段' }
};
const OUTLINE_PANEL_ID = 'admin-editor-outline-panel';
const SYNTAX_PANEL_ID = 'admin-editor-syntax-panel';
const PREVIEW_OUTLINE_KEY_ATTR = 'data-admin-outline-key';
const WRITE_FEEDBACK_STORAGE_PREFIX = 'astro-whono:admin-editor:write-feedback:';
const WRITE_FEEDBACK_STORAGE_TTL_MS = 60 * 1000;

let {
  endpoint,
  exportEndpoint,
  collection,
  deleteEndpoint,
  previewEndpoint,
  imageUploadEndpoint,
  returnHref,
  entryId,
  relativePath,
  defaultPublicSlug,
  revision,
  initialFrontmatter,
  initialBody = '',
  BlogOutlineItems = [],
  initialArticleInfoOpen = false,
  publicHref = '',
  dialogOptions = null
}: BlogEditorShellProps = $props();

const editorAdapter = getContentEditorAdapter(collection);
const articleInfoCopy = ARTICLE_INFO_COPY[collection];
const slugPlaceholder = $derived(`留空使用默认：${defaultPublicSlug || flattenEntryIdToSlug(entryId)}`);
const bodyEditingEnabled = editorAdapter.capabilities.body;
const previewEnabled = editorAdapter.capabilities.preview;
const imageInsertEnabled = editorAdapter.capabilities.bodyImageInsert;
const galleryInsertEnabled = editorAdapter.capabilities.bodyGalleryInsert;
const blogOutlineEnabled = editorAdapter.capabilities.blogOutline;

const createInitialSnapshot = () => ({
  revision,
  frontmatter: editorAdapter.cloneValues(initialFrontmatter),
  body: bodyEditingEnabled ? normalizeEditorBodyValue(initialBody) : '',
  articleInfoOpen: initialArticleInfoOpen
});

const initialSnapshot = createInitialSnapshot();
const writeFeedbackStorageKey = $derived(`${WRITE_FEEDBACK_STORAGE_PREFIX}${collection}:${entryId}`);

let currentRevision = $state(initialSnapshot.revision);
let baselineFrontmatter = $state(editorAdapter.cloneValues(initialSnapshot.frontmatter));
let baselineBody = $state(initialSnapshot.body);
let frontmatter = $state(editorAdapter.cloneValues(initialSnapshot.frontmatter));
let body = $state(initialSnapshot.body);
let busy = $state(false);
let previewBusy = $state(false);
let statusState = $state<StatusState>('idle');
let statusText = $state('');
let errors = $state<string[]>([]);
let issues = $state<AdminContentIssue[]>([]);
let writeResult = $state<AdminContentWriteResult | null>(null);
let previewHtml = $state('');
let previewWarnings = $state<string[]>([]);
let previewError = $state('');
const previewRequestGuard = createEditorPreviewRequestGuard();
const readDevAdminEditorDefaults = () =>
  import.meta.env.DEV ? readStoredAdminEditorDefaults(ADMIN_EDITOR_DEFAULTS_STORAGE_KEY) : null;
const shell = createEditorShellController({
  layoutStorageKey: ADMIN_EDITOR_LAYOUT_STORAGE_KEY,
  displayPreferenceStorageKey: ADMIN_EDITOR_DISPLAY_PREFERENCE_STORAGE_KEY,
  sidePanelPreferenceStorageKey: ADMIN_EDITOR_SIDE_PANEL_PREFERENCE_STORAGE_KEY,
  readAdminDefaults: readDevAdminEditorDefaults
});
let toolbarCommand = $state<MarkdownToolbarCommand | null>(null);
let outlineJumpCommand = $state<MarkdownOutlineJumpCommand | null>(null);
/**
 * 信息弹窗的显式状态机（ac-2）：`closed` / `open` / `error-open`。
 *
 * 为什么不是「看到 issues 非空就打开」的 `$effect`：保存失败会留下字段错误，
 * 那条规则会把「用户主动关闭」当成「应该打开」，于是 ×/Esc 关不掉（D1）。
 * 这里只有一次性的 `reveal-issues`（保存失败分支）才会回到 `error-open`。
 */
let frontmatterPanel = $state(createFrontmatterPanelState({
  phase: initialSnapshot.articleInfoOpen ? 'open' : 'closed'
}));
const frontmatterPanelOpen = $derived(isFrontmatterPanelOpen(frontmatterPanel));
const frontmatterRevealGroupId = $derived(frontmatterPanel.revealGroupId);
const frontmatterGroupOpen = $derived(frontmatterPanel.groupOpen);
let editorDialogs = $state<EditorDialogs | null>(null);
let imageInsertOpen = $state(false);
let galleryInsertOpen = $state(false);
let editingImageBlock = $state<EditableImageBlock | null>(null);
let editingGalleryBlock = $state<EditableGalleryBlock | null>(null);
const markdownCommandDispatcher = createMarkdownCommandDispatcher({
  isBusy: () => busy,
  onCommand: (command) => {
    toolbarCommand = command;
  }
});
let editorShellEl = $state<HTMLElement | null>(null);
let topActionsEl = $state<HTMLDivElement | null>(null);
let syncScrollEnabled = $state(true);
let writeFeedbackRestored = false;
let pendingPreviewOutlineKey = $state<string | null>(null);
let pendingPreviewOutlineJumpId = 0;
let outlineJumpCommandId = 0;

// ---- 发布 / 冲突 / 回执 / 本机备份（单元 04）----
const publishableCollection = collection as PublishableCollectionKey;
/** 发布是编辑器的一等动作：blog / projects / devlog 都支持草稿→发布。 */
const publishEnabled = true;
let publishDialogOpen = $state(false);
let publishIntent = $state<PublishIntent>('publish');
let publishedAtMode = $state<PublishedAtMode>('keep');
let publishError = $state('');
let publishReceipt = $state<PublishReceipt | null>(null);
let lastSavedAtText = $state(EDITOR_NOT_SAVED_YET_TEXT);
let conflict = $state<ContentWriteConflict | null>(null);
let conflictDialogOpen = $state(false);
let conflictChoice = $state<ConflictChoice>('mine');
let conflictError = $state('');
/** 409 发生在发布流程里时记住意图：冲突解决后直接完成发布（不静默降级成普通保存）。 */
let pendingPublishIntent = $state<PublishIntent | null>(null);
let conflictTheirs = $state<{
  values: Record<string, unknown>;
  body: string;
  revision: string;
} | null>(null);
let backupScheduler = $state<EditorBackupScheduler | null>(null);
let backupTabId = '';
let backupHint = $state<{ savedAtText: string; stale: boolean } | null>(null);

const scrollBinding = createEditorScrollBinding({
  getEffectiveViewMode: () => shell.effectiveViewMode,
  isSyncEnabled: () => syncScrollEnabled,
  setSyncEnabled: (enabled) => {
    syncScrollEnabled = enabled;
  },
  isSyncAvailable: () => scrollSyncAvailable,
  setPreviewHtml: (html) => {
    previewHtml = html;
  }
});

const bodyLineCount = $derived(body.length === 0 ? 1 : body.split(/\r\n|\r|\n/).length);
const bodyCharCount = $derived(getEditorBodyCharCount(body));
const frontmatterDirty = $derived(!editorAdapter.isEqualValues(frontmatter, baselineFrontmatter));
const bodyDirty = $derived(bodyEditingEnabled && body !== baselineBody);
const isDirty = $derived(frontmatterDirty || bodyDirty);
const canWriteContent = $derived(!busy && isDirty);
const frontmatterIssueCount = $derived(
  issues.filter((issue) => editorAdapter.isFrontmatterIssuePath(issue.path)).length
);
const visibleWriteResult = $derived(!isDirty ? writeResult : null);
const exportHref = $derived(buildContentExportHref(exportEndpoint, collection, entryId));
const scrollSyncAvailable = $derived(
  shell.effectiveViewMode === 'both'
    && Boolean(scrollBinding.bodyScrollElement && scrollBinding.previewScrollElement)
);
const scrollSyncToggleLabel = $derived(getEditorScrollSyncToggleLabel({
  available: scrollSyncAvailable,
  enabled: syncScrollEnabled
}));
const scrollSyncControlDisabled = $derived(!scrollSyncAvailable);
const scrollTopControlDisabled = $derived(
  !scrollBinding.bodyScrollElement && !scrollBinding.previewScrollElement
);
const markdownOutlineItems = $derived(
  blogOutlineEnabled && shell.outlineVisible && shell.outlineActiveTab === 'headings'
    ? extractMarkdownOutline(body)
    : []
);
const outlineListItems = $derived(
  blogOutlineEnabled ? buildBlogOutlineListItems(BlogOutlineItems, entryId) : []
);

const valuesRecord = $derived(frontmatter as unknown as Record<string, unknown>);
const publishState = $derived(derivePublishState(valuesRecord as { draft?: boolean }));
/** 页头「前台查看」与发布回执必须同一个地址：优先用 SSR 注入的 `publicHref`（含 base）。 */
const resolvedPublicHref = $derived(
  publicHref
    || getAdminContentEntryPublicPath({
      collection,
      entryId,
      slug: typeof valuesRecord.slug === 'string' ? valuesRecord.slug : '',
      versionGroup: typeof valuesRecord.versionGroup === 'string' ? valuesRecord.versionGroup : ''
    })
);
const publishChecklist = $derived(evaluatePublishChecklist({
  collection: publishableCollection,
  values: valuesRecord,
  today: formatSiteTodayDateText()
}));
/** 站点时区的「此刻」文本：只在动作发生时取，避免长会话里 derived 缓存出旧值。 */
const getNowText = (): string => formatSiteNowDateTimeText();
const conflictBlocking = $derived(shouldBlockContentWrite(conflict));
const anyDialogOpen = $derived(
  frontmatterPanelOpen || publishDialogOpen || conflictDialogOpen || imageInsertOpen || galleryInsertOpen
);

const setStatus = (state: StatusState, text: string) => {
  statusState = state;
  statusText = text;
};

const clearStatus = () => {
  setStatus('idle', '');
};

const storeContentListDeleteFeedback = () => {
  try {
    window.sessionStorage.setItem(CONTENT_LIST_DELETE_FEEDBACK_STORAGE_KEY, CONTENT_LIST_DELETE_FEEDBACK_VALUE);
  } catch {
    // 跳转后的轻提示只改善反馈可见性，不应影响删除主流程。
  }
};

const clearWriteFeedback = () => {
  errors = [];
  issues = [];
  writeResult = null;
};

const setStatusFromFeedback = (kind: WriteFeedbackKind) => {
  const feedback = getWriteFeedback(kind);
  setStatus(feedback.state, feedback.text);
};

/** 副本读写辅助：编辑器值是扁平字段袋，冲突/备份模块按 `Record<string, unknown>` 工作。 */
const cloneAsEditorValues = (values: Record<string, unknown>) =>
  editorAdapter.cloneValues(values as never);

const openConflictDialog = (options: { error?: string } = {}) => {
  conflictError = options.error ?? '';
  conflictDialogOpen = true;
};

/** 所有保存入口的第一道闸：冲突未解决一律不发写请求。 */
const guardConflict = (): boolean => {
  if (!shouldBlockContentWrite(conflict)) return false;
  setStatusFromFeedback('conflict');
  openConflictDialog();
  return true;
};

const openPublishDialog = (intent: PublishIntent) => {
  if (guardConflict()) return;
  if (intent === 'unpublish' && publishState === 'draft') return;
  if (intent === 'publish' && publishState === 'published') return;
  publishIntent = intent;
  publishedAtMode = 'keep';
  publishError = '';
  publishDialogOpen = true;
};

const closePublishDialog = () => {
  publishDialogOpen = false;
  publishError = '';
};

const handlePublishChecklistAction = (actionId: 'open-info' | 'focus-body') => {
  closePublishDialog();
  if (actionId === 'focus-body') {
    focusBodyEditor();
    return;
  }
  openFrontmatterPanel();
};

const syncDirtyStatus = () => {
  if (busy || statusState === 'warn' || statusState === 'error') return;

  if (isDirty) {
    clearStatus();
  }
};

const closeImageInsert = () => {
  imageInsertOpen = false;
  editingImageBlock = null;
};

const handleImageToolRequest = (block: EditableImageBlock | null) => {
  if (!imageInsertEnabled) return;
  editingImageBlock = block;
  imageInsertOpen = true;
};

const openGalleryInsert = () => {
  if (!galleryInsertEnabled) return;
  editingGalleryBlock = null;
  galleryInsertOpen = true;
};

const closeGalleryInsert = () => {
  galleryInsertOpen = false;
  editingGalleryBlock = null;
};

const handleGalleryEditRequest = (block: EditableGalleryBlock) => {
  if (!galleryInsertEnabled) return;
  editingGalleryBlock = block;
  galleryInsertOpen = true;
};

const removeEditingGallery = () => {
  const galleryBlock = editingGalleryBlock;
  if (!galleryBlock) return;

  markdownCommandDispatcher.replaceText(galleryBlock.range, '');
  editingGalleryBlock = null;
};

const scrollPreviewToOutlineTarget = (outlineKey: string): boolean => {
  const previewElement = scrollBinding.previewScrollElement;
  const scrolled = scrollPreviewElementToOutlineKey(
    previewElement,
    outlineKey,
    PREVIEW_OUTLINE_KEY_ATTR,
    { targetOffsetRatio: EDITOR_OUTLINE_TARGET_SCROLL_OFFSET_RATIO }
  );
  if (!scrolled || !previewElement) return false;

  scrollBinding.controller.markElementScrolling(previewElement);
  return true;
};

const scrollBodyToOutlineTarget = (item: MarkdownOutlineItem): boolean => {
  if (!scrollBinding.bodyScrollElement) return false;

  outlineJumpCommandId += 1;
  outlineJumpCommand = {
    id: outlineJumpCommandId,
    item,
    targetOffsetRatio: EDITOR_OUTLINE_TARGET_SCROLL_OFFSET_RATIO
  };
  return true;
};

const handleBodyOutlineJump = (element: HTMLElement) => {
  scrollBinding.controller.markElementScrolling(element);
};

const handleOutlineHeadingSelect = (item: MarkdownOutlineItem) => {
  const shouldScrollBody = shell.effectiveViewMode !== 'preview';
  const shouldScrollPreview = shell.effectiveViewMode !== 'edit';
  let bodyScrolled = false;
  let previewScrolled = false;

  scrollBinding.controller.cancelQueued();
  scrollBinding.controller.setGuarded(true);

  try {
    if (shouldScrollPreview) {
      previewScrolled = scrollPreviewToOutlineTarget(item.key);
      pendingPreviewOutlineKey = previewScrolled ? null : item.key;
    }

    if (shouldScrollBody) {
      bodyScrolled = scrollBodyToOutlineTarget(item);
    }
  } finally {
    scrollBinding.controller.releaseGuard(2);
  }

  if (bodyScrolled) {
    scrollBinding.controller.setLastSource('body');
    return;
  }

  if (previewScrolled) {
    scrollBinding.controller.setLastSource('preview');
  }
};

const runPendingPreviewOutlineJump = async (outlineKey: string) => {
  const jumpId = pendingPreviewOutlineJumpId + 1;
  pendingPreviewOutlineJumpId = jumpId;

  await tick();
  await waitForAnimationFrame();

  if (
    jumpId !== pendingPreviewOutlineJumpId
    || pendingPreviewOutlineKey !== outlineKey
    || previewBusy
    || shell.effectiveViewMode === 'edit'
  ) {
    return;
  }

  scrollBinding.controller.cancelQueued();
  scrollBinding.controller.setGuarded(true);
  const scrolled = scrollPreviewToOutlineTarget(outlineKey);
  if (scrolled) {
    pendingPreviewOutlineKey = null;
    scrollBinding.controller.setLastSource('preview');
  } else if (previewRequestGuard.getLatestSource() === body) {
    pendingPreviewOutlineKey = null;
  }
  scrollBinding.controller.releaseGuard(2);
};

const dispatchFrontmatterPanel = (action: FrontmatterPanelAction) => {
  frontmatterPanel = reduceFrontmatterPanel(frontmatterPanel, action);
};

/** 保存失败的 issue 路径 → 出错组 id（按出现顺序去重）；未归组的字段（标题）不产生组。 */
const getFrontmatterIssueGroupIds = (issueList: readonly AdminContentIssue[]): string[] => {
  const groupIds: string[] = [];
  for (const issue of issueList) {
    const groupId = getFrontmatterGroupForIssuePath(collection, issue.path);
    if (groupId && !groupIds.includes(groupId)) groupIds.push(groupId);
  }
  return groupIds;
};

const closeFrontmatterPanel = () => {
  dispatchFrontmatterPanel({ type: 'close' });
};

const openFrontmatterPanel = (trigger?: HTMLElement | null) => {
  if (!frontmatterPanelOpen) {
    editorDialogs?.captureReturnFocus(trigger);
  }
  dispatchFrontmatterPanel({ type: 'open' });
};

const toggleFrontmatterPanel = (trigger?: HTMLElement | null) => {
  if (frontmatterPanelOpen) {
    closeFrontmatterPanel();
    return;
  }

  openFrontmatterPanel(trigger);
};

const abortActivePreviewRequest = (invalidate = false) => {
  previewRequestGuard.abortActiveRequest({ invalidate });
  if (invalidate) previewBusy = false;
};

type ContentWriteOutcome = 'ok' | 'conflict' | 'error';

/**
 * 唯一写盘管线：保存 / 发布 / 转草稿 / 冲突合并后保存都走这里。
 *
 * - `scope='frontmatter'`（信息弹窗的「保存信息」）：请求体**不含** `body`，
 *   成功后也不拿磁盘正文覆盖内存正文（`content-write-commit.ts` 的契约）。
 * - 409：进入冲突态，**不**更新 `currentRevision` / `baseline`——旧逻辑在这里把
 *   基线换成磁盘最新值却保留我的旧字段，于是下一次保存就会把排序/时间字段写回旧值（R1）。
 */
const requestContentWrite = async (
  scope: ContentWriteScope = 'all',
  intent: PublishIntent | 'save' = 'save'
): Promise<ContentWriteOutcome> => {
  if (guardConflict()) return 'conflict';

  const scopedBody = bodyEditingEnabled ? body : '';
  const loadingKind: WriteFeedbackKind = intent === 'publish'
    ? 'publishing'
    : intent === 'unpublish'
      ? 'unpublishing'
      : 'saving';

  busy = true;
  clearWriteFeedback();
  clearStoredWriteFeedback(writeFeedbackStorageKey);
  publishError = '';
  setStatusFromFeedback(loadingKind);

  try {
    const scopedInput = buildScopedContentWriteInput({ scope, frontmatter, body: scopedBody });
    const saveOutcome = await saveContentEntry({
      endpoint,
      collection,
      entryId,
      revision: currentRevision,
      frontmatter: scopedInput.frontmatter,
      ...(scopedInput.body !== undefined && bodyEditingEnabled && bodyDirty ? { body: scopedBody } : {})
    } as unknown as Parameters<typeof saveContentEntry>[0]);

    if (!saveOutcome.responseOk || !saveOutcome.payloadOk) {
      const latestValues = isBlogEditorValues(saveOutcome.latestValues)
        ? saveOutcome.latestValues as unknown as Record<string, unknown>
        : null;

      if (saveOutcome.status === 409 && latestValues) {
        conflict = buildContentWriteConflict({
          base: baselineFrontmatter as unknown as Record<string, unknown>,
          mine: frontmatter as unknown as Record<string, unknown>,
          theirs: latestValues,
          baseBody: baselineBody,
          mineBody: body,
          theirsBody: saveOutcome.latestBody ?? baselineBody,
          bodyEnabled: bodyEditingEnabled,
          getLabel: (key) => editorAdapter.getWriteFieldLabel(key),
          revision: saveOutcome.revision ?? currentRevision
        });
        conflictTheirs = {
          values: latestValues,
          body: saveOutcome.latestBody ?? baselineBody,
          revision: saveOutcome.revision ?? currentRevision
        };
        conflictChoice = 'mine';
        pendingPublishIntent = intent === 'save' ? null : intent;
        publishDialogOpen = false;
        issues = saveOutcome.issues;
        errors = saveOutcome.errors;
        setStatusFromFeedback('conflict');
        openConflictDialog();
        return 'conflict';
      }

      issues = saveOutcome.issues;
      errors = saveOutcome.errors.length > 0 ? saveOutcome.errors : [WRITE_FEEDBACK['save-failed'].text];
      setStatusFromFeedback(intent === 'publish' ? 'publish-failed' : 'save-failed');
      publishError = errors[0] ?? '';
      // 失败是一次性 reveal：展开第一个出错的组并露出弹窗；用户关掉后不会被 issues 自动拉回。
      const hasFrontmatterIssues = saveOutcome.issues.some(
        (issue) => editorAdapter.isFrontmatterIssuePath(issue.path)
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
      errors = ['响应体缺少 result 字段，请检查开发日志'];
      setStatusFromFeedback('save-failed');
      return 'error';
    }

    writeResult = result;
    const committed = mergeWriteResultIntoEditorState({
      scope,
      latestValues: (isBlogEditorValues(saveOutcome.latestValues)
        ? saveOutcome.latestValues
        : null) as unknown as typeof frontmatter | null,
      latestBody: saveOutcome.latestBody,
      frontmatter,
      body: scopedBody
    }, { cloneValues: (values) => editorAdapter.cloneValues(values as never) });

    frontmatter = committed.frontmatter;
    baselineFrontmatter = committed.baselineFrontmatter;
    if (bodyEditingEnabled) {
      body = committed.body;
      // 弹窗保存只写 frontmatter：磁盘正文没动，基线必须保持「磁盘正文」，
      // 否则未保存的正文会被当成已保存（页脚提示消失、保存按钮变灰）。
      if (scope === 'all') baselineBody = committed.baselineBody;
    }
    if (saveOutcome.revision && saveOutcome.responseOk) currentRevision = saveOutcome.revision;

    lastSavedAtText = formatEditorSavedAt(new Date());
    // 弹窗保存只写 frontmatter：正文可能仍然脏，备份先留着给恢复条用。
    if (scope === 'all') clearEditorBackupIfPossible();

    const nextPublishState = derivePublishState(frontmatter as unknown as { draft?: boolean });
    if (intent === 'publish' || intent === 'unpublish') {
      publishReceipt = buildPublishReceipt({
        kind: intent === 'publish' ? 'published' : 'unpublished',
        href: resolvedPublicHref
      });
      setStatusFromFeedback(intent === 'publish' ? 'published' : 'unpublished');
    } else {
      const kind = getSaveSuccessKind({ changed: result.changed, publishState: nextPublishState });
      setStatusFromFeedback(kind);
      if (result.changed) {
        const feedback = getWriteFeedback(kind);
        storeWriteFeedback(writeFeedbackStorageKey, result, feedback.state, feedback.text);
      }
    }

    conflict = null;
    conflictTheirs = null;
    publishDialogOpen = false;
    // 保存成功只清错误态；用户已经关掉的弹窗不会被「保存成功」重新打开。
    dispatchFrontmatterPanel({ type: 'saved' });
    return 'ok';
  } catch {
    errors = [WRITE_FEEDBACK['network-failed'].text];
    setStatusFromFeedback('network-failed');
    return 'error';
  } finally {
    busy = false;
  }
};

const confirmPublish = async () => {
  if (publishError) publishError = '';
  if (publishIntent === 'publish' && hasPublishBlocker(publishChecklist)) return;

  frontmatter = editorAdapter.cloneValues(
    buildPublishValues(frontmatter as unknown as Record<string, unknown>, {
      intent: publishIntent,
      publishedAtMode,
      nowText: getNowText()
    }) as never
  );
  const intent = publishIntent;
  const outcome = await requestContentWrite('all', intent);
  if (outcome === 'ok') publishDialogOpen = false;
  if (outcome === 'conflict') publishDialogOpen = false;
};

const applyConflictAndSave = async () => {
  const theirs = conflictTheirs;
  const currentConflict = conflict;
  if (!theirs || !currentConflict) return;

  const merged = applyContentWriteConflict(
    currentConflict,
    {
      values: frontmatter as unknown as Record<string, unknown>,
      body: bodyEditingEnabled ? body : ''
    },
    {
      choice: conflictChoice,
      intent: pendingPublishIntent ?? 'save',
      publishedAtMode,
      nowText: getNowText(),
      theirsBody: theirs.body
    }
  );

  frontmatter = cloneAsEditorValues(merged.values);
  if (bodyEditingEnabled) body = normalizeEditorBodyValue(merged.body);
  baselineFrontmatter = cloneAsEditorValues(theirs.values);
  if (bodyEditingEnabled) baselineBody = theirs.body;
  currentRevision = theirs.revision;
  conflict = null;
  conflictTheirs = null;
  conflictError = '';
  conflictDialogOpen = false;

  // 合并值里「只有磁盘改了」的字段等于磁盘值 → 服务端 diff 只写我的改动，不会覆盖别人。
  const intent = pendingPublishIntent;
  pendingPublishIntent = null;
  const outcome = await requestContentWrite('all', intent ?? 'save');
  if (outcome === 'conflict') openConflictDialog();
};

const reloadConflictTheirs = () => {
  const theirs = conflictTheirs;
  if (!theirs) return;
  frontmatter = cloneAsEditorValues(theirs.values);
  if (bodyEditingEnabled) body = normalizeEditorBodyValue(theirs.body);
  baselineFrontmatter = cloneAsEditorValues(theirs.values);
  if (bodyEditingEnabled) baselineBody = theirs.body;
  currentRevision = theirs.revision;
  conflict = null;
  conflictTheirs = null;
  conflictError = '';
  conflictDialogOpen = false;
  clearWriteFeedback();
  setStatus('ready', '已载入磁盘最新版本');
};

const closeConflictDialog = () => {
  conflictDialogOpen = false;
  if (conflict) setStatusFromFeedback('conflict');
};

/** 问题面板的「跳到正文」：聚焦正文编辑器顶部（服务端 issue 没有行号）。 */
const focusBodyEditor = () => {
  const bodyPane = editorShellEl?.querySelector<HTMLElement>('.admin-editor-shell__pane--body');
  const target = bodyPane?.querySelector<HTMLElement>('textarea, .cm-content, [contenteditable="true"]');
  target?.focus({ preventScroll: true });
  bodyPane?.scrollIntoView({ block: 'start' });
};

const requestPublishFromShortcut = () => {
  if (publishState !== 'draft') return;
  openPublishDialog('publish');
};

const requestUnpublish = (event: MouseEvent) => {
  closeActionMenu(event.currentTarget);
  openPublishDialog('unpublish');
};

const handleShortcutAction = (action: 'save' | 'publish') => {
  if (action === 'save') {
    if (guardConflict()) return;
    if (!isDirty) {
      setStatusFromFeedback('no-change');
      return;
    }
    void requestContentWrite('all');
    return;
  }
  requestPublishFromShortcut();
};

const BACKUP_TAB_STORAGE_KEY = 'astro-whono:admin-editor:backup-tab';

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

const getBackupStorage = () => (typeof window === 'undefined' ? null : window.localStorage);

const clearEditorBackupIfPossible = () => {
  const storage = getBackupStorage();
  if (!storage || !backupTabId) return;
  clearEditorLocalBackup(storage, { collection, entryId, tabId: backupTabId });
  backupHint = null;
};

const flushEditorBackup = () => {
  const storage = getBackupStorage();
  if (!storage || !backupTabId) return;
  if (busy || !isDirty) return;
  writeEditorLocalBackup(storage, {
    collection,
    entryId,
    tabId: backupTabId,
    revision: currentRevision,
    frontmatter: frontmatter as unknown as Record<string, unknown>,
    body: bodyEditingEnabled ? body : '',
    savedAt: Date.now()
  });
};

const restoreEditorBackup = () => {
  const storage = getBackupStorage();
  if (!storage || !backupTabId) return;
  const read = readEditorLocalBackup(storage, {
    collection,
    entryId,
    tabId: backupTabId,
    revision: currentRevision,
    now: Date.now()
  });
  if (!read) {
    clearEditorBackupIfPossible();
    return;
  }

  const restored = buildEditorRestoredValues(
    read.backup,
    frontmatter as unknown as Record<string, unknown>
  );
  frontmatter = cloneAsEditorValues({ ...(frontmatter as unknown as Record<string, unknown>), ...restored });
  if (bodyEditingEnabled) body = normalizeEditorBodyValue(read.backup.body);
  clearEditorBackupIfPossible();
  setStatusFromFeedback('backup-restored');
};

const discardEditorBackup = () => {
  clearEditorBackupIfPossible();
};

const requestPreview = async () => {
  if (!previewEnabled) return;

  const sourceSnapshot = body;
  const previewRequest = previewRequestGuard.beginRequest(sourceSnapshot);

  previewBusy = true;
  previewError = '';
  previewWarnings = [];

  try {
    const previewOutcome = await renderContentPreview({
      endpoint: previewEndpoint,
      collection,
      entryId,
      source: sourceSnapshot,
      signal: previewRequest.signal
    });

    if (!previewRequest.isCurrentForSource(body)) return;

    const previewResult = previewOutcome.result;
    if (!previewOutcome.responseOk || !previewOutcome.payloadOk || !previewResult) {
      const payloadErrors = previewOutcome.errors;
      previewError = payloadErrors[0] ?? '预览生成失败，请检查响应与控制台日志';
      setStatus('error', '预览生成失败');
      return;
    }

    await scrollBinding.refreshPreviewHtml(previewResult.html);
    previewWarnings = previewResult.warnings;
  } catch {
    if (previewRequest.signal.aborted || !previewRequest.isCurrent()) return;
    previewError = '预览请求失败，请稍后重试';
    setStatus('error', '预览请求失败');
  } finally {
    if (previewRequest.isCurrent()) {
      previewBusy = false;
      previewRequestGuard.finishRequest(previewRequest);
    }
  }
};

const resetToBaseline = () => {
  frontmatter = editorAdapter.cloneValues(baselineFrontmatter);
  body = baselineBody;
  clearWriteFeedback();
  clearStoredWriteFeedback(writeFeedbackStorageKey);
  clearStatus();
};

const resetFrontmatterToBaseline = () => {
  frontmatter = editorAdapter.cloneValues(baselineFrontmatter);
  clearWriteFeedback();
  clearStoredWriteFeedback(writeFeedbackStorageKey);
  clearStatus();
};

const closeActionMenu = (target: EventTarget | null) => {
  if (target instanceof HTMLElement) {
    closeClosestAdminDetailsMenu(target, '.admin-editor-shell__action-more');
  }
};

const handleActionMenuReset = (event: MouseEvent) => {
  closeActionMenu(event.currentTarget);
  resetToBaseline();
};

const handleActionMenuDownload = (event: MouseEvent) => {
  closeActionMenu(event.currentTarget);
};

const deleteContentEntry = async (event: MouseEvent) => {
  closeActionMenu(event.currentTarget);

  if (busy) {
    setStatus('warn', '操作进行中');
    return;
  }

  const confirmed = window.confirm([
    `确认删除《${editorAdapter.getDeleteTitle(frontmatter, entryId)}》？`,
    '',
    `源文件：${relativePath}`,
    ...(isDirty ? ['', '当前未保存改动不会写入文件，删除会移动当前源文件。'] : []),
    '',
    '文件会移到 .trash/content/，之后可从回收站手动恢复。'
  ].join('\n'));
  if (!confirmed) {
    return;
  }

  busy = true;
  clearWriteFeedback();
  setStatus('loading', '正在移动到回收站');

  try {
    const deleteOutcome = await requestContentDelete({
      endpoint: deleteEndpoint,
      collection,
      entryId,
      revision: currentRevision,
      expectedRelativePath: relativePath
    });
    if (deleteOutcome.revision) currentRevision = deleteOutcome.revision;

    if (!deleteOutcome.responseOk || !deleteOutcome.payloadOk) {
      errors = deleteOutcome.errors;
      issues = deleteOutcome.issues;
      setStatus(deleteOutcome.status === 409 ? 'warn' : 'error', deleteOutcome.errors[0] ?? '删除失败');
      return;
    }

    const result = deleteOutcome.result;
    if (!result || !result.deleted || !result.trashedPath) {
      errors = [];
      issues = [];
      setStatus('error', '删除响应异常，请检查开发日志');
      return;
    }

    baselineFrontmatter = editorAdapter.cloneValues(frontmatter);
    baselineBody = body;
    storeContentListDeleteFeedback();
    window.location.assign(returnHref || '/admin/content/');
  } catch {
    errors = [];
    issues = [];
    setStatus('error', '删除请求失败，请稍后重试');
  } finally {
    busy = false;
  }
};

$effect(() => {
  if (writeFeedbackRestored) return;
  writeFeedbackRestored = true;

  const storedFeedback = readStoredWriteFeedback(writeFeedbackStorageKey, WRITE_FEEDBACK_STORAGE_TTL_MS);
  if (!storedFeedback) return;

  writeResult = storedFeedback.result;
  setStatus(storedFeedback.statusState, storedFeedback.statusText);
  clearStoredWriteFeedback(writeFeedbackStorageKey);
});

$effect(() => {
  shell.restorePreferences();
});

$effect(() => {
  return createEditorPageLifecycle({
    shellElement: editorShellEl,
    actionsElement: topActionsEl,
    pageActionsHostSelector: PAGE_ACTIONS_HOST_SELECTOR,
    onInlineSize: shell.setInlineSize,
    detailsMenuSelectors: ADMIN_EDITOR_DETAILS_MENU_SELECTORS,
    navigationGuard: {
      isDirty: () => isDirty,
      message: LEAVE_CONFIRM_MESSAGE,
      // 作者确认离开前先同步 flush 备份：「丢弃」因此可以从恢复条找回。
      onBeforeGuard: flushEditorBackup,
      onBlocked: () => {
        setStatus('warn', '当前有未保存的改动：先保存，或还原全部改动');
      }
    },
    articleInfoTrigger: {
      selector: ARTICLE_INFO_TRIGGER_SELECTOR,
      onToggle: toggleFrontmatterPanel
    }
  });
});

$effect(() => attachEditorScrollListeners({
  getBodyElement: () => scrollBinding.bodyScrollElement,
  getPreviewElement: () => scrollBinding.previewScrollElement,
  isBothMode: () => shell.effectiveViewMode === 'both',
  isSyncEnabled: () => syncScrollEnabled,
  isSyncAvailable: () => scrollSyncAvailable,
  onPaneScroll: scrollBinding.handlePaneScroll,
  queueLastSource: () => scrollBinding.controller.queueLastSource(),
  clearElement: (element) => scrollBinding.controller.clearElement(element)
}));

$effect(() => {
  const outlineKey = pendingPreviewOutlineKey;
  if (!outlineKey || previewBusy || shell.effectiveViewMode === 'edit') return;

  void runPendingPreviewOutlineJump(outlineKey);
});

$effect(() => {
  return () => {
    scrollBinding.destroy();
    previewRequestGuard.destroy();
  };
});

$effect(() => {
  syncArticleInfoTriggers({
    selector: ARTICLE_INFO_TRIGGER_SELECTOR,
    panelId: FRONTMATTER_PANEL_ID,
    open: frontmatterPanelOpen,
    dirty: frontmatterDirty,
    invalid: frontmatterIssueCount > 0
  });
});

$effect(() => {
  shell.syncSyntaxMaximized();
});

$effect(() => {
  syncDirtyStatus();
});

$effect(() => {
  if (previewEnabled && containsMarkdownMath(body)) {
    ensureMarkdownMathStylesheet();
  }
});

$effect(() => {
  if (typeof window === 'undefined') return;

  backupTabId = readBackupTabId();
  backupScheduler = createEditorBackupScheduler({
    write: flushEditorBackup,
    clear: clearEditorBackupIfPossible
  });

  const storage = getBackupStorage();
  if (storage && backupTabId) {
    const existing = readEditorLocalBackup(storage, {
      collection,
      entryId,
      tabId: backupTabId,
      revision: currentRevision,
      now: Date.now()
    });
    if (
      existing
      && isEditorLocalBackupWorthRestoring(existing.backup, {
        frontmatter: initialSnapshot.frontmatter as unknown as Record<string, unknown>,
        body: initialSnapshot.body
      })
    ) {
      backupHint = {
        savedAtText: formatEditorBackupSavedAt(existing.backup.savedAt, Date.now()),
        stale: existing.stale
      };
    }
  }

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
});

$effect(() => {
  // 未保存内容变化后 1 秒内落本机备份；与 baseline 无差异时清掉旧条目。
  void frontmatter;
  void body;
  if (busy || !backupScheduler) return;
  if (!isDirty) {
    backupScheduler.cancel();
    return;
  }
  backupScheduler.touch();
});

$effect(() => {
  return bindEditorShortcuts({
    resolve: (event) => resolveEditorShortcut(event, {
      busy,
      conflict: shouldBlockContentWrite(conflict),
      dialogOpen: anyDialogOpen,
      canPublish: publishEnabled,
      publishState
    }),
    onAction: (action) => handleShortcutAction(action)
  });
});

$effect(() => {
  if (!previewEnabled) return;

  const currentBody = body;

  if (previewRequestGuard.consumeInitialRequest()) {
    void requestPreview();
    return;
  }

  if (currentBody === previewRequestGuard.getLatestSource()) {
    previewRequestGuard.clearScheduledRequest();
    return;
  }

  abortActivePreviewRequest(true);
  return previewRequestGuard.scheduleRequest(currentBody, getPreviewDebounceMs(currentBody), () => {
    void requestPreview();
  });
});
</script>

<section
  class="admin-editor-shell"
  bind:this={editorShellEl}
  data-layout={shell.layout}
  data-view={shell.viewMode}
  data-effective-view={shell.effectiveViewMode}
  data-side-panel={shell.sidePanelLayout}
>
  <EditorTopControls
    bind:actionMenuElement={topActionsEl}
    {...buildEditorTopControlsProps({
      shell,
      dispatcher: markdownCommandDispatcher,
      onOpenGallery: openGalleryInsert,
      statusText,
      statusState,
      canWriteContent,
      dirty: isDirty,
      returnHref,
      exportHref
    })}
    outlinePanelId={OUTLINE_PANEL_ID}
    syntaxPanelId={SYNTAX_PANEL_ID}
    {busy}
    bodyToolsEnabled={bodyEditingEnabled}
    publishEnabled={publishEnabled}
    publishState={publishState}
    conflict={conflictBlocking}
    publicHref={resolvedPublicHref}
    writePanel={{
      statusState,
      errors,
      issues,
      writeChangedFields: visibleWriteResult?.changedFields ?? [],
      bodyDirty,
      getWriteFieldLabel: editorAdapter.getWriteFieldLabel,
      onFixFrontmatter: () => openFrontmatterPanel(),
      onJumpToBody: focusBodyEditor
    }}
    onPublish={() => openPublishDialog('publish')}
    onUnpublish={requestUnpublish}
    onResolveConflict={() => openConflictDialog()}
    onSave={requestContentWrite}
    onReset={handleActionMenuReset}
    onDownload={handleActionMenuDownload}
    onDelete={deleteContentEntry}
  />

  <EditorPublishBanner
    receipt={publishReceipt}
    publicHref={resolvedPublicHref}
    onClose={() => {
      publishReceipt = null;
    }}
    onRepublish={() => openPublishDialog('publish')}
  />

  <EditorBackupBanner
    savedAtText={backupHint?.savedAtText ?? null}
    stale={backupHint?.stale ?? false}
    onRestore={restoreEditorBackup}
    onDiscard={discardEditorBackup}
  />

  {#if bodyEditingEnabled}
    <EditorWorkspace
      bind:value={body}
      disabled={busy}
      {toolbarCommand}
      {outlineJumpCommand}
      lineNumbersEnabled={shell.lineNumbers}
      markdownHighlightTheme={shell.markdownHighlightTheme}
      effectiveViewMode={shell.effectiveViewMode}
      {bodyLineCount}
      {bodyCharCount}
      {previewError}
      {previewWarnings}
      {syncScrollEnabled}
      {scrollSyncToggleLabel}
      {scrollSyncControlDisabled}
      {scrollTopControlDisabled}
      getWriteFieldLabel={editorAdapter.getWriteFieldLabel}
      mediaEditEnabled={imageInsertEnabled}
      galleryEditEnabled={galleryInsertEnabled}
      previewMetaValues={valuesRecord}
      previewMetaPublicHref={resolvedPublicHref}
      {previewHtml}
      previewBusy={previewBusy}
      sidePanelsVisible={shell.sidePanelsVisible}
      sidePanelLayout={shell.sidePanelLayout}
      outlinePanelId={OUTLINE_PANEL_ID}
      syntaxPanelId={SYNTAX_PANEL_ID}
      outlineActiveTab={shell.outlineActiveTab}
      {markdownOutlineItems}
      {outlineListItems}
      onBodyScrollElementChange={scrollBinding.setBodyScrollElement}
      onBodyOutlineJump={handleBodyOutlineJump}
      onImageToolRequest={handleImageToolRequest}
      onGalleryEditRequest={handleGalleryEditRequest}
      onPreviewScrollElementChange={scrollBinding.setPreviewScrollElement}
      onShortcutTool={markdownCommandDispatcher.applyTool}
      onToggleScrollSync={scrollBinding.toggleSync}
      onScrollToTop={scrollBinding.scrollToTop}
      onOutlineTabChange={shell.setOutlineTab}
      onOutlineHeadingSelect={handleOutlineHeadingSelect}
      onSyntaxMaximizeToggle={shell.toggleSyntaxMaximize}
    />
  {/if}

  <EditorDialogs
    bind:this={editorDialogs}
    bind:frontmatter
    {collection}
    dialogTitle={articleInfoCopy.dialogTitle}
    fieldsAriaLabel={articleInfoCopy.fieldsAriaLabel}
    frontmatterOpen={frontmatterPanelOpen}
    revealGroupId={frontmatterRevealGroupId}
    groupOpen={frontmatterGroupOpen}
    {relativePath}
    {issues}
    disabled={busy}
    {frontmatterDirty}
    canSave={canWriteContent}
    {slugPlaceholder}
    {dialogOptions}
    publicUrlPreview={resolvedPublicHref}
    writeStatusText={statusText}
    writeStatusState={statusState}
    writeErrors={errors}
    bodyDirtyHint={bodyDirty}
    publishDialog={{
      open: publishDialogOpen,
      collection: publishableCollection,
      intent: publishIntent,
      publicHref: resolvedPublicHref,
      dateText: typeof valuesRecord.date === 'string' ? valuesRecord.date : '',
      publishedAtText: typeof valuesRecord.publishedAt === 'string' ? valuesRecord.publishedAt : '',
      nowText: getNowText(),
      publishedAtMode,
      checklist: publishChecklist,
      busy,
      errorText: publishError,
      onSelectPublishedAtMode: (mode) => {
        publishedAtMode = mode;
      },
      onChecklistAction: handlePublishChecklistAction,
      onConfirm: () => void confirmPublish(),
      onCancel: closePublishDialog
    }}
    conflictDialog={{
      open: conflictDialogOpen,
      conflict,
      choice: conflictChoice,
      busy,
      errorText: conflictError,
      onChoose: (choice) => {
        conflictChoice = choice;
      },
      onApply: () => void applyConflictAndSave(),
      onReload: reloadConflictTheirs,
      onCancel: closeConflictDialog
    }}
    {imageInsertOpen}
    {galleryInsertOpen}
    imageEditDraft={editingImageBlock?.draft ?? null}
    galleryEditDraft={editingGalleryBlock?.draft ?? null}
    {imageInsertEnabled}
    {galleryInsertEnabled}
    {imageUploadEndpoint}
    {entryId}
    onFrontmatterClose={closeFrontmatterPanel}
    onFrontmatterReset={resetFrontmatterToBaseline}
    onFrontmatterSave={() => void requestContentWrite('frontmatter')}
    onImageClose={closeImageInsert}
    onImageInsert={(text, placement) => {
      const imageBlock = editingImageBlock;
      if (imageBlock) {
        markdownCommandDispatcher.replaceText(imageBlock.range, text, placement);
        editingImageBlock = null;
        return;
      }
      markdownCommandDispatcher.insertText(text, placement);
    }}
    onGalleryClose={closeGalleryInsert}
    onGalleryRemove={removeEditingGallery}
    onGalleryInsert={(text, placement) => {
      const galleryBlock = editingGalleryBlock;
      if (galleryBlock) {
        markdownCommandDispatcher.replaceText(galleryBlock.range, text, placement);
        editingGalleryBlock = null;
        return;
      }
      markdownCommandDispatcher.insertText(text, placement);
    }}
  />

  <EditorFooterActions
    {busy}
    dirty={isDirty}
    {canWriteContent}
    savedAtText={lastSavedAtText}
    bodyDirty={bodyDirty}
    conflict={conflictBlocking}
    onResolveConflict={() => openConflictDialog()}
    onReset={resetToBaseline}
    onSave={requestContentWrite}
  />
</section>
