<script lang="ts">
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
  saveContentEntry,
  type AdminContentPreviewResult
} from '../shared/content-editor-client';
import {
  clearEditorWriteFeedback,
  markEditorDirty,
  runEditorSave,
  setEditorStatus,
  type EditorFeedbackState
} from '../shared/editor-write-controller';
import { createAboutEditorPreviewController } from './about-editor-preview';
import { getContentEditorAdapter } from '../shared/content-editor-adapters';
import EditorFooterActions from '../shared/EditorFooterActions.svelte';
import EditorTopControls from '../shared/EditorTopControls.svelte';
import EditorWorkspace from '../shared/EditorWorkspace.svelte';
import { ADMIN_EDITOR_DETAILS_MENU_SELECTORS } from '../shared/editor-page-integration';
import { createEditorPageLifecycle } from '../shared/editor-page-lifecycle';
import {
  buildContentExportHref,
  EDITOR_OUTLINE_TARGET_SCROLL_OFFSET_RATIO,
  getEditorBodyCharCount,
  getEditorScrollSyncToggleLabel,
  normalizeEditorBodyValue
} from '../shared/editor-shell-helpers';
import {
  createEditorShellController,
  createFallbackOutlineTabNormalizer
} from '../shared/editor-shell-controller.svelte';
import {
  extractMarkdownOutline,
  type MarkdownOutlineJumpCommand,
  type MarkdownOutlineItem
} from '../markdown/editor-outline-helpers';
import type { MarkdownToolbarCommand } from '../markdown/markdown-tools';
import { createEditorScrollBinding } from '../shared/editor-scroll-binding.svelte';
import { attachEditorScrollListeners } from '../shared/editor-scroll-listeners';
import { createEditorOutlineActions } from '../shared/editor-outline-actions';
import { buildEditorTopControlsProps } from '../shared/editor-top-controls-props';
import { createMarkdownCommandDispatcher } from '../markdown/editor-markdown-command-dispatcher';
import { FIXED_PAGE_EDITOR_COPY } from './fixed-page-editor-copy';
import type { AboutEditorIslandProps } from './about-editor-island-props';

const PAGE_ACTIONS_HOST_SELECTOR = '[data-admin-editor-page-actions-host]';
const OUTLINE_PANEL_ID = 'admin-about-editor-outline-panel';
const SYNTAX_PANEL_ID = 'admin-about-editor-syntax-panel';
const ABOUT_EDITOR_SIDE_PANEL_PREFERENCE_STORAGE_KEY = `${ADMIN_EDITOR_SIDE_PANEL_PREFERENCE_STORAGE_KEY}:about`;

let {
  endpoint,
  exportEndpoint,
  previewEndpoint,
  returnHref,
  entryId,
  revision,
  initialBody
}: AboutEditorIslandProps = $props();

const editorAdapter = getContentEditorAdapter('about');
const collection = 'about' as const;
const exportHref = $derived(buildContentExportHref(exportEndpoint, collection, entryId));

const initialSnapshot = {
  revision,
  body: normalizeEditorBodyValue(initialBody)
};

const state = $state<EditorFeedbackState & {
  previewBusy: boolean;
  previewError: string;
  previewWarnings: string[];
}>({
  busy: false,
  statusState: 'idle',
  statusText: '',
  errors: [],
  issues: [],
  writeResult: null,
  previewBusy: false,
  previewError: '',
  previewWarnings: []
});
let currentRevision = $state(initialSnapshot.revision);
let baselineBody = $state(initialSnapshot.body);
let body = $state(initialSnapshot.body);
let previewResult = $state<AdminContentPreviewResult | null>(null);
let topActionsEl = $state<HTMLDivElement | null>(null);
const readDevAdminEditorDefaults = () =>
  import.meta.env.DEV ? readStoredAdminEditorDefaults(ADMIN_EDITOR_DEFAULTS_STORAGE_KEY) : null;
const shell = createEditorShellController({
  layoutStorageKey: ADMIN_EDITOR_LAYOUT_STORAGE_KEY,
  displayPreferenceStorageKey: ADMIN_EDITOR_DISPLAY_PREFERENCE_STORAGE_KEY,
  sidePanelPreferenceStorageKey: ABOUT_EDITOR_SIDE_PANEL_PREFERENCE_STORAGE_KEY,
  readAdminDefaults: readDevAdminEditorDefaults,
  normalizeOutlineTab: createFallbackOutlineTabNormalizer('blogs', 'headings')
});
let toolbarCommand = $state<MarkdownToolbarCommand | null>(null);
let outlineJumpCommand = $state<MarkdownOutlineJumpCommand | null>(null);
let editorShellEl = $state<HTMLElement | null>(null);
let syncScrollEnabled = $state(true);

const scrollBinding = createEditorScrollBinding({
  getEffectiveViewMode: () => shell.effectiveViewMode,
  isSyncEnabled: () => syncScrollEnabled,
  setSyncEnabled: (enabled) => {
    syncScrollEnabled = enabled;
  },
  isSyncAvailable: () => scrollSyncAvailable
});

const markdownCommandDispatcher = createMarkdownCommandDispatcher({
  isBusy: () => state.busy,
  onCommand: (command) => {
    toolbarCommand = command;
  }
});

const previewController = createAboutEditorPreviewController({
  state,
  endpoint: previewEndpoint,
  entryId,
  getSource: () => body,
  onPreviewResult: (result) => {
    previewResult = result;
  }
});

const bodyDirty = $derived(body !== baselineBody);
const dirty = $derived(bodyDirty);
const canWriteContent = $derived(!state.busy && dirty);
const bodyLineCount = $derived(body.length === 0 ? 1 : body.split(/\r\n|\r|\n/).length);
const bodyCharCount = $derived(getEditorBodyCharCount(body));
const markdownOutlineItems = $derived(
  shell.outlineVisible && shell.outlineActiveTab === 'headings'
    ? extractMarkdownOutline(body)
    : []
);
const outlineListItems = $derived([]);
const previewHtml = $derived(previewResult?.html ?? '');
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

const setStatus = (statusState: EditorFeedbackState['statusState'], statusText: string) => {
  setEditorStatus(state, statusState, statusText);
};

const markDirty = () => {
  markEditorDirty(state, dirty);
};

const handleImageToolRequest = () => {
  setStatus('warn', FIXED_PAGE_EDITOR_COPY.unsupportedImageInsert);
};

const openGalleryInsert = () => {
  setStatus('warn', FIXED_PAGE_EDITOR_COPY.unsupportedGalleryInsert);
};

const handleGalleryEditRequest = () => {
  setStatus('warn', FIXED_PAGE_EDITOR_COPY.unsupportedGalleryInsert);
};

const outlineActions = createEditorOutlineActions({
  getBodyScrollElement: () => scrollBinding.bodyScrollElement,
  getEffectiveViewMode: () => shell.effectiveViewMode,
  controller: scrollBinding.controller,
  setOutlineJumpCommand: (command) => {
    outlineJumpCommand = command;
  }
});

const resetToBaseline = () => {
  body = baselineBody;
  clearEditorWriteFeedback(state);
  setStatus('idle', '');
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

const requestContentWrite = async (): Promise<void> => {
  await runEditorSave({
    state,
    copy: {
      saving: FIXED_PAGE_EDITOR_COPY.saving,
      saved: FIXED_PAGE_EDITOR_COPY.saved,
      noChange: '当前没有变更',
      saveFallbackError: FIXED_PAGE_EDITOR_COPY.saveFallbackError,
      conflictHint: '已载入磁盘最新版本作为冲突基线，当前编辑内容仍保留。请核对后再次保存，或通过“还原更改”载入磁盘版本。',
      conflictStatusText: '检测到外部更新，草稿已保留',
      conflictState: 'warn',
      conflictResolvedStatusText: '检测到外部更新',
      conflictResolvedState: 'warn',
      saveFailedStatusText: '保存失败',
      missingResultError: '响应体缺少 result 字段，请检查开发日志',
      writeResponseStatusText: '写入响应异常',
      requestFailedError: '保存请求失败，请稍后重试',
      requestFailedStatusText: '保存请求失败'
    },
    save: () => saveContentEntry({
      endpoint,
      collection,
      entryId,
      revision: currentRevision,
      body
    }),
    getRevision: () => currentRevision,
    setRevision: (next) => {
      currentRevision = next;
    },
    applyConflictBaseline: (saveOutcome) => {
      if (saveOutcome.latestBody === null) return false;
      baselineBody = normalizeEditorBodyValue(saveOutcome.latestBody);
      return true;
    },
    commitSuccess: (saveOutcome) => {
      const nextBody = saveOutcome.latestBody === null ? body : normalizeEditorBodyValue(saveOutcome.latestBody);
      body = nextBody;
      baselineBody = nextBody;
    }
  });
};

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
      isDirty: () => dirty,
      message: FIXED_PAGE_EDITOR_COPY.leaveConfirm,
      onBlocked: () => {
        setStatus('warn', '请先保存或还原');
      }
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
  shell.syncSyntaxMaximized();
});

$effect(() => {
  if (containsMarkdownMath(body)) {
    ensureMarkdownMathStylesheet();
  }
});

$effect(() => {
  return () => {
    scrollBinding.destroy();
    previewController.destroy();
  };
});

$effect(() => previewController.sync());

</script>

<section
  class="admin-about-editor admin-editor-shell"
  bind:this={editorShellEl}
  data-admin-about-editor-workspace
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
      dirty,
      returnHref,
      exportHref
    })}
    outlinePanelId={OUTLINE_PANEL_ID}
    syntaxPanelId={SYNTAX_PANEL_ID}
    busy={state.busy}
    toolbarPreset="full"
    imageToolEnabled={editorAdapter.capabilities.bodyImageInsert}
    galleryToolEnabled={editorAdapter.capabilities.bodyGalleryInsert}
    aboutDirectiveToolsEnabled
    actionLabel={FIXED_PAGE_EDITOR_COPY.actionLabel}
    moreLabel={FIXED_PAGE_EDITOR_COPY.moreLabel}
    saveLabel={FIXED_PAGE_EDITOR_COPY.saveLabel}
    downloadLabel="下载源文件"
    showDelete={editorAdapter.capabilities.delete}
    onSave={requestContentWrite}
    onReset={handleActionMenuReset}
    onDownload={handleActionMenuDownload}
  />

  <EditorWorkspace
    bind:value={body}
    disabled={state.busy}
    {toolbarCommand}
    {outlineJumpCommand}
    lineNumbersEnabled={shell.lineNumbers}
    markdownHighlightTheme={shell.markdownHighlightTheme}
    effectiveViewMode={shell.effectiveViewMode}
    {bodyLineCount}
    {bodyCharCount}
    errors={state.errors}
    issues={state.issues}
    previewError={state.previewError}
    previewWarnings={state.previewWarnings}
    {syncScrollEnabled}
    {scrollSyncToggleLabel}
    {scrollSyncControlDisabled}
    {scrollTopControlDisabled}
    getWriteFieldLabel={editorAdapter.getWriteFieldLabel}
    mediaEditEnabled={editorAdapter.capabilities.bodyImageInsert}
    galleryEditEnabled={editorAdapter.capabilities.bodyGalleryInsert}
    aboutDirectiveHighlightEnabled
    {previewHtml}
    previewBusy={state.previewBusy}
    previewArticleClass="about-body"
    sidePanelsVisible={shell.sidePanelsVisible}
    sidePanelLayout={shell.sidePanelLayout}
    outlinePanelId={OUTLINE_PANEL_ID}
    syntaxPanelId={SYNTAX_PANEL_ID}
    outlineActiveTab={shell.outlineActiveTab}
    {markdownOutlineItems}
    {outlineListItems}
    outlineListEnabled={false}
    outlineHeadingsTabLabel={FIXED_PAGE_EDITOR_COPY.outlineHeadingsTabLabel}
    outlineHeadingsTabIcon="square-chart-gantt"
    outlineHeadingsEmptyText="暂无 H2/H3 标题"
    outlinePanelLabel={FIXED_PAGE_EDITOR_COPY.outlinePanelLabel}
    onBodyScrollElementChange={scrollBinding.setBodyScrollElement}
    onBodyOutlineJump={outlineActions.handleBodyOutlineJump}
    onImageToolRequest={handleImageToolRequest}
    onGalleryEditRequest={handleGalleryEditRequest}
    onBodyChange={markDirty}
    onPreviewScrollElementChange={scrollBinding.setPreviewScrollElement}
    onShortcutTool={markdownCommandDispatcher.applyTool}
    onToggleScrollSync={scrollBinding.toggleSync}
    onScrollToTop={scrollBinding.scrollToTop}
    onOutlineTabChange={shell.setOutlineTab}
    onOutlineHeadingSelect={outlineActions.handleOutlineHeadingSelect}
    onSyntaxMaximizeToggle={shell.toggleSyntaxMaximize}
  />

  <EditorFooterActions
    busy={state.busy}
    {dirty}
    {canWriteContent}
    saveLabel={FIXED_PAGE_EDITOR_COPY.saveLabel}
    onReset={resetToBaseline}
    onSave={requestContentWrite}
  />
</section>
