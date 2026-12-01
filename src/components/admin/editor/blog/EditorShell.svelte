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
import type { AdminContentIssue } from '../shared/content-editor-client';
import { flattenEntryIdToSlug } from '../../../../utils/slug-rules';
import EditorDialogs from './EditorDialogs.svelte';
import EditorBackupBanner from './EditorBackupBanner.svelte';
import EditorPublishBanner from './EditorPublishBanner.svelte';
import EditorFooterActions from '../shared/EditorFooterActions.svelte';
import EditorTopControls from '../shared/EditorTopControls.svelte';
import EditorWorkspace from '../shared/EditorWorkspace.svelte';
import {
  buildContentExportHref,
  EDITOR_NOT_SAVED_YET_TEXT,
  EDITOR_OUTLINE_TARGET_SCROLL_OFFSET_RATIO,
  getEditorBodyCharCount,
  getEditorScrollSyncToggleLabel,
  getPreviewDebounceMs,
  normalizeEditorBodyValue
} from '../shared/editor-shell-helpers';
import {
  createEditorShellController as createEditorShellPrefsController
} from '../shared/editor-shell-controller.svelte';
import {
  createEditorShellController
} from './editor-shell-controller';
import type { EditorShellState } from './editor-shell-state';
import {
  createEditorScrollBinding,
  waitForAnimationFrame
} from '../shared/editor-scroll-binding.svelte';
import { createEditorPreviewController } from '../shared/editor-preview-controller';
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
import type { MarkdownToolbarCommand } from '../markdown/markdown-tools';
import { createMarkdownCommandDispatcher } from '../markdown/editor-markdown-command-dispatcher';
import { ADMIN_EDITOR_DETAILS_MENU_SELECTORS, syncArticleInfoTriggers } from '../shared/editor-page-integration';
import { createEditorPageLifecycle } from '../shared/editor-page-lifecycle';
import {
  createFrontmatterPanelState,
  isFrontmatterPanelOpen,
  type FrontmatterPanelState
} from '../shared/frontmatter-panel-state';
import type { BlogEditorShellProps } from './editor-shell-props';
import { formatSiteNowDateTimeText, formatSiteTodayDateText } from '../../../../lib/admin-console/datetime-field';
import { resolveEntryTimeZone } from '../../../../lib/admin-console/date-field';
import type { AdminContentDialogOptions } from '../../../../lib/admin-console/content-series-options';
import {
  derivePublishState,
  evaluatePublishChecklist,
  getAdminContentEntryPublicPath,
  type PublishableCollectionKey
} from '../../../../lib/admin-console/content-publish-checklist';
import { shouldBlockContentWrite } from '../../../../lib/admin-console/content-write-conflict';
import { getContentEditorAdapter } from '../shared/content-editor-adapters';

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

const initialSnapshot = {
  revision,
  frontmatter: editorAdapter.cloneValues(initialFrontmatter),
  body: bodyEditingEnabled ? normalizeEditorBodyValue(initialBody) : '',
  articleInfoOpen: initialArticleInfoOpen
};
const writeFeedbackStorageKey = $derived(`${WRITE_FEEDBACK_STORAGE_PREFIX}${collection}:${entryId}`);

const state = $state<EditorShellState<typeof initialSnapshot.frontmatter>>({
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
  frontmatter: initialSnapshot.frontmatter,
  baselineFrontmatter: editorAdapter.cloneValues(initialSnapshot.frontmatter),
  baselineBody: initialSnapshot.body,
  body: initialSnapshot.body,
  currentRevision: initialSnapshot.revision,
  imageInsertOpen: false,
  galleryInsertOpen: false,
  editingImageBlock: null,
  editingGalleryBlock: null,
  publishDialogOpen: false,
  publishIntent: 'publish',
  publishedAtMode: 'keep',
  publishError: '',
  publishReceipt: null,
  lastSavedAtText: EDITOR_NOT_SAVED_YET_TEXT,
  conflict: null,
  conflictDialogOpen: false,
  conflictChoice: 'mine',
  conflictError: '',
  pendingPublishIntent: null,
  conflictTheirs: null,
  backupHint: null
});

const readDevAdminEditorDefaults = () =>
  import.meta.env.DEV ? readStoredAdminEditorDefaults(ADMIN_EDITOR_DEFAULTS_STORAGE_KEY) : null;
const shell = createEditorShellPrefsController({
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
let frontmatterPanel = $state<FrontmatterPanelState>(createFrontmatterPanelState({
  phase: initialSnapshot.articleInfoOpen ? 'open' : 'closed'
}));
const frontmatterPanelOpen = $derived(isFrontmatterPanelOpen(frontmatterPanel));
const frontmatterRevealGroupId = $derived(frontmatterPanel.revealGroupId);
const frontmatterGroupOpen = $derived(frontmatterPanel.groupOpen);
let editorDialogs = $state<EditorDialogs | null>(null);
const markdownCommandDispatcher = createMarkdownCommandDispatcher({
  isBusy: () => state.busy,
  onCommand: (command) => {
    toolbarCommand = command;
  }
});
let editorShellEl = $state<HTMLElement | null>(null);
let topActionsEl = $state<HTMLDivElement | null>(null);
let syncScrollEnabled = $state(true);
let pendingPreviewOutlineKey = $state<string | null>(null);
let pendingPreviewOutlineJumpId = 0;
let outlineJumpCommandId = 0;

const publishableCollection = collection as PublishableCollectionKey;
/** 发布是编辑器的一等动作：blog / projects / devlog 都支持草稿→发布。 */
const publishEnabled = true;

const scrollBinding = createEditorScrollBinding({
  getEffectiveViewMode: () => shell.effectiveViewMode,
  isSyncEnabled: () => syncScrollEnabled,
  setSyncEnabled: (enabled) => {
    syncScrollEnabled = enabled;
  },
  isSyncAvailable: () => scrollSyncAvailable,
  setPreviewHtml: (html) => {
    state.previewHtml = html;
  }
});

const previewController = createEditorPreviewController({
  state,
  endpoint: previewEndpoint,
  collection,
  entryId,
  getSource: () => state.body,
  isEnabled: () => previewEnabled,
  onSuccess: async (result) => {
    await scrollBinding.refreshPreviewHtml(result.html);
  },
  onStatusError: (text) => {
    setStatus('error', text);
  }
});

const bodyLineCount = $derived(state.body.length === 0 ? 1 : state.body.split(/\r\n|\r|\n/).length);
const bodyCharCount = $derived(getEditorBodyCharCount(state.body));
const frontmatterDirty = $derived(!editorAdapter.isEqualValues(state.frontmatter, state.baselineFrontmatter));
const bodyDirty = $derived(bodyEditingEnabled && state.body !== state.baselineBody);
const isDirty = $derived(frontmatterDirty || bodyDirty);
const canWriteContent = $derived(!state.busy && isDirty);
const frontmatterIssueCount = $derived(
  state.issues.filter((issue) => editorAdapter.isFrontmatterIssuePath(issue.path)).length
);
const visibleWriteResult = $derived(!isDirty ? state.writeResult : null);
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
    ? extractMarkdownOutline(state.body)
    : []
);
const outlineListItems = $derived(
  blogOutlineEnabled ? buildBlogOutlineListItems(BlogOutlineItems, entryId) : []
);

const valuesRecord = $derived(state.frontmatter as unknown as Record<string, unknown>);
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
/** 条目时区（缺省站点时区）：发布检查的「今天」与「此刻」都按它算。 */
const entryTimeZone = $derived(resolveEntryTimeZone(
  typeof valuesRecord.timezone === 'string' ? valuesRecord.timezone : ''
));
const publishChecklist = $derived(evaluatePublishChecklist({
  collection: publishableCollection,
  values: valuesRecord,
  today: formatSiteTodayDateText(undefined, entryTimeZone)
}));
/** 条目时区的「此刻」文本：只在动作发生时取，避免长会话里 derived 缓存出旧值。 */
const getNowText = (): string => formatSiteNowDateTimeText(undefined, entryTimeZone);
const conflictBlocking = $derived(shouldBlockContentWrite(state.conflict));
const anyDialogOpen = $derived(
  frontmatterPanelOpen || state.publishDialogOpen || state.conflictDialogOpen || state.imageInsertOpen || state.galleryInsertOpen
);

const closeActionMenu = (target: EventTarget | null) => {
  if (target instanceof HTMLElement) {
    closeClosestAdminDetailsMenu(target, '.admin-editor-shell__action-more');
  }
};

const controller = createEditorShellController({
  state,
  collection,
  publishableCollection,
  endpoint,
  deleteEndpoint,
  returnHref,
  entryId,
  relativePath,
  writeFeedbackStorageKey,
  writeFeedbackStorageTtlMs: WRITE_FEEDBACK_STORAGE_TTL_MS,
  adapter: editorAdapter as never,
  bodyEditingEnabled,
  previewEnabled,
  getters: {
    isDirty: () => isDirty,
    bodyDirty: () => bodyDirty,
    frontmatterDirty: () => frontmatterDirty,
    publishState: () => publishState,
    resolvedPublicHref: () => resolvedPublicHref,
    publishChecklist: () => publishChecklist,
    getNowText,
    getEditorShellElement: () => editorShellEl,
    anyDialogOpen: () => anyDialogOpen,
    imageInsertEnabled: () => imageInsertEnabled,
    galleryInsertEnabled: () => galleryInsertEnabled,
    captureReturnFocus: (trigger) => editorDialogs?.captureReturnFocus(trigger),
    closeActionMenu,
    replaceText: (range, text, placement) => markdownCommandDispatcher.replaceText(range as never, text, placement as never),
    insertText: (text, placement) => markdownCommandDispatcher.insertText(text, placement as never),
    getFrontmatterPanel: () => frontmatterPanel,
    setFrontmatterPanel: (panel) => {
      frontmatterPanel = panel;
    }
  }
});

const {
  setStatus,
  clearStatus,
  clearWriteFeedback,
  syncDirtyStatus,
  openConflictDialog,
  closeConflictDialog,
  applyConflictAndSave,
  reloadConflictTheirs,
  openPublishDialog,
  closePublishDialog,
  confirmPublish,
  requestUnpublish,
  handlePublishChecklistAction,
  requestContentWrite,
  deleteContentEntry,
  resetToBaseline,
  resetFrontmatterToBaseline,
  handleActionMenuReset,
  handleActionMenuDownload,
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
  restoreEditorBackup,
  discardEditorBackup,
  flushEditorBackup,
  touchEditorBackup,
  restoreStoredWriteFeedback,
  bindShortcuts,
  initializeBackup,
  disposeBackup
} = controller;

let writeFeedbackRestored = false;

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
    || state.previewBusy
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
  } else if (previewController.getLatestSource() === state.body) {
    pendingPreviewOutlineKey = null;
  }
  scrollBinding.controller.releaseGuard(2);
};

$effect(() => {
  if (writeFeedbackRestored) return;
  writeFeedbackRestored = true;
  restoreStoredWriteFeedback();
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
  if (!outlineKey || state.previewBusy || shell.effectiveViewMode === 'edit') return;

  void runPendingPreviewOutlineJump(outlineKey);
});

$effect(() => {
  return () => {
    scrollBinding.destroy();
    previewController.destroy();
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
  if (previewEnabled && containsMarkdownMath(state.body)) {
    ensureMarkdownMathStylesheet();
  }
});

$effect(() => {
  if (typeof window === 'undefined') return;
  initializeBackup();
  return disposeBackup();
});

$effect(() => {
  // 未保存内容变化后 1 秒内落本机备份；与 baseline 无差异时清掉旧条目。
  void state.frontmatter;
  void state.body;
  touchEditorBackup();
});

$effect(() => {
  return bindShortcuts();
});

$effect(() => previewController.sync());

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
      statusText: state.statusText,
      statusState: state.statusState,
      canWriteContent,
      dirty: isDirty,
      returnHref,
      exportHref
    })}
    outlinePanelId={OUTLINE_PANEL_ID}
    syntaxPanelId={SYNTAX_PANEL_ID}
    busy={state.busy}
    bodyToolsEnabled={bodyEditingEnabled}
    publishEnabled={publishEnabled}
    publishState={publishState}
    conflict={conflictBlocking}
    publicHref={resolvedPublicHref}
    writePanel={{
      statusState: state.statusState,
      errors: state.errors,
      issues: state.issues,
      writeChangedFields: visibleWriteResult?.changedFields ?? [],
      bodyDirty,
      getWriteFieldLabel: editorAdapter.getWriteFieldLabel,
      onFixFrontmatter: () => openFrontmatterPanel(),
      onJumpToBody: controller.focusBodyEditor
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
    receipt={state.publishReceipt}
    publicHref={resolvedPublicHref}
    onClose={() => {
      state.publishReceipt = null;
    }}
    onRepublish={() => openPublishDialog('publish')}
  />

  <EditorBackupBanner
    savedAtText={state.backupHint?.savedAtText ?? null}
    stale={state.backupHint?.stale ?? false}
    onRestore={restoreEditorBackup}
    onDiscard={discardEditorBackup}
  />

  {#if bodyEditingEnabled}
    <EditorWorkspace
      bind:value={state.body}
      disabled={state.busy}
      {toolbarCommand}
      {outlineJumpCommand}
      lineNumbersEnabled={shell.lineNumbers}
      markdownHighlightTheme={shell.markdownHighlightTheme}
      effectiveViewMode={shell.effectiveViewMode}
      {bodyLineCount}
      {bodyCharCount}
      previewError={state.previewError}
      previewWarnings={state.previewWarnings}
      {syncScrollEnabled}
      {scrollSyncToggleLabel}
      {scrollSyncControlDisabled}
      {scrollTopControlDisabled}
      getWriteFieldLabel={editorAdapter.getWriteFieldLabel}
      mediaEditEnabled={imageInsertEnabled}
      galleryEditEnabled={galleryInsertEnabled}
      previewMetaValues={valuesRecord}
      previewMetaPublicHref={resolvedPublicHref}
      previewHtml={state.previewHtml}
      previewBusy={state.previewBusy}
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
    bind:frontmatter={state.frontmatter}
    {collection}
    dialogTitle={articleInfoCopy.dialogTitle}
    fieldsAriaLabel={articleInfoCopy.fieldsAriaLabel}
    frontmatterOpen={frontmatterPanelOpen}
    revealGroupId={frontmatterRevealGroupId}
    groupOpen={frontmatterGroupOpen}
    {relativePath}
    issues={state.issues}
    disabled={state.busy}
    {frontmatterDirty}
    canSave={canWriteContent}
    {slugPlaceholder}
    {dialogOptions}
    publicUrlPreview={resolvedPublicHref}
    writeStatusText={state.statusText}
    writeStatusState={state.statusState}
    writeErrors={state.errors}
    bodyDirtyHint={bodyDirty}
    publishDialog={{
      open: state.publishDialogOpen,
      collection: publishableCollection,
      intent: state.publishIntent,
      publicHref: resolvedPublicHref,
      dateText: typeof valuesRecord.date === 'string' ? valuesRecord.date : '',
      publishedAtText: typeof valuesRecord.publishedAt === 'string' ? valuesRecord.publishedAt : '',
      nowText: getNowText(),
      publishedAtMode: state.publishedAtMode,
      checklist: publishChecklist,
      busy: state.busy,
      errorText: state.publishError,
      onSelectPublishedAtMode: (mode) => {
        state.publishedAtMode = mode;
      },
      onChecklistAction: handlePublishChecklistAction,
      onConfirm: () => void confirmPublish(),
      onCancel: closePublishDialog
    }}
    conflictDialog={{
      open: state.conflictDialogOpen,
      conflict: state.conflict,
      choice: state.conflictChoice,
      busy: state.busy,
      errorText: state.conflictError,
      onChoose: (choice) => {
        state.conflictChoice = choice;
      },
      onApply: () => void applyConflictAndSave(),
      onReload: reloadConflictTheirs,
      onCancel: closeConflictDialog
    }}
    imageInsertOpen={state.imageInsertOpen}
    galleryInsertOpen={state.galleryInsertOpen}
    imageEditDraft={state.editingImageBlock?.draft ?? null}
    galleryEditDraft={state.editingGalleryBlock?.draft ?? null}
    {imageInsertEnabled}
    {galleryInsertEnabled}
    {imageUploadEndpoint}
    {entryId}
    onFrontmatterClose={closeFrontmatterPanel}
    onFrontmatterReset={resetFrontmatterToBaseline}
    onFrontmatterSave={() => void requestContentWrite('frontmatter')}
    onImageClose={closeImageInsert}
    onImageInsert={onImageInsert}
    onGalleryClose={closeGalleryInsert}
    onGalleryRemove={removeEditingGallery}
    onGalleryInsert={onGalleryInsert}
  />

  <EditorFooterActions
    busy={state.busy}
    dirty={isDirty}
    {canWriteContent}
    savedAtText={state.lastSavedAtText}
    bodyDirty={bodyDirty}
    conflict={conflictBlocking}
    onResolveConflict={() => openConflictDialog()}
    onReset={resetToBaseline}
    onSave={requestContentWrite}
  />
</section>
