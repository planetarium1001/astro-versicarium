<script lang="ts">
import { onMount } from 'svelte';
import type { AdminBitsEditorValues } from '../../../../lib/admin-console/content-editor-payload';
import {
  buildBitsCardViewModel,
  type BitsCardAuthorInput
} from '../../../../lib/bits-card-view-model';
import {
  ADMIN_EDITOR_DEFAULTS_STORAGE_KEY,
  ADMIN_EDITOR_DISPLAY_PREFERENCE_STORAGE_KEY,
  ADMIN_EDITOR_LAYOUT_STORAGE_KEY,
  ADMIN_EDITOR_SIDE_PANEL_PREFERENCE_STORAGE_KEY,
  readStoredAdminEditorDefaults
} from '../../../../lib/admin-console/ui-prefs-keys';
import { closeClosestAdminDetailsMenu } from '../../../../scripts/admin-content/details-menu';
import { createAdminImagePicker, type AdminImagePickerController } from '../../../../scripts/admin-shared/image-picker';
import {
  CONTENT_LIST_DELETE_FEEDBACK_STORAGE_KEY,
  CONTENT_LIST_DELETE_FEEDBACK_VALUE
} from '../shared/content-list-feedback';
import {
  saveContentEntry,
  type AdminContentIssue,
  type AdminContentWriteResult
} from '../shared/content-editor-client';
import {
  clearEditorWriteFeedback,
  markEditorDirty,
  runEditorDelete,
  runEditorSave,
  setEditorStatus,
  type EditorFeedbackState
} from '../shared/editor-write-controller';
import { createEditorPreviewController } from '../shared/editor-preview-controller';
import {
  getContentEditorAdapter,
  isBitsEditorValues
} from '../shared/content-editor-adapters';
import {
  buildContentExportHref,
  EDITOR_OUTLINE_TARGET_SCROLL_OFFSET_RATIO,
  getEditorBodyCharCount,
  getEditorScrollSyncToggleLabel,
  normalizeEditorBodyValue,
  type StatusState
} from '../shared/editor-shell-helpers';
import {
  ADMIN_EDITOR_DETAILS_MENU_SELECTORS,
  syncArticleInfoTriggers
} from '../shared/editor-page-integration';
import { createEditorPageLifecycle } from '../shared/editor-page-lifecycle';
import {
  createEditorShellController,
  createFixedOutlineTabNormalizer
} from '../shared/editor-shell-controller.svelte';
import {
  buildEditorOutlineListItems,
  type EditorOutlineListSourceItem,
  type MarkdownOutlineJumpCommand,
  type MarkdownOutlineItem
} from '../markdown/editor-outline-helpers';
import type { MarkdownToolbarCommand } from '../markdown/markdown-tools';
import { createEditorScrollBinding } from '../shared/editor-scroll-binding.svelte';
import { attachEditorScrollListeners } from '../shared/editor-scroll-listeners';
import { createEditorOutlineActions } from '../shared/editor-outline-actions';
import { buildEditorTopControlsProps } from '../shared/editor-top-controls-props';
import { createMarkdownCommandDispatcher } from '../markdown/editor-markdown-command-dispatcher';
import ArticleInfoDialog from '../frontmatter/ArticleInfoDialog.svelte';
import EditorFooterActions from '../shared/EditorFooterActions.svelte';
import EditorTopControls from '../shared/EditorTopControls.svelte';
import EditorWorkspace from '../shared/EditorWorkspace.svelte';
import { resolveBitsTimeZone } from '../../../../lib/admin-console/bits/entry-timezone';
import { parseContentDateInput } from '../../../../utils/date-only';
import BitsEntryTimezoneField from './BitsEntryTimezoneField.svelte';
import BitsImageRowsEditor from './BitsImageRowsEditor.svelte';
import BitsPublishStrip from './BitsPublishStrip.svelte';
import BitsPreviewPane from './BitsPreviewPane.svelte';
import {
  getEditableBitsImageRows,
  serializeBitsImageRows,
  type BitsImageRowDraft
} from './bits-image-rows';
import {
  getBitsEditorAuthor,
  getBitsEditorImages,
  getBitsEditorTags
} from './bits-editor-values';
import {
  BITS_INFO_FIELD_PATHS,
  createBitsInitialSnapshot,
  getBitsInfoValues,
  isBitsInfoFieldPath,
  normalizeBitsValues
} from './bits-editor-workspace-config';

type Props = {
  endpoint: string;
  exportEndpoint: string;
  deleteEndpoint: string;
  previewEndpoint: string;
  imageUploadEndpoint: string;
  returnHref: string;
  entryId: string;
  relativePath: string;
  defaultPublicSlug: string;
  revision: string;
  initialFrontmatter: AdminBitsEditorValues;
  initialBody: string;
  defaultAuthor: BitsCardAuthorInput;
  bitsOutlineItems?: EditorOutlineListSourceItem[];
};

const LEAVE_CONFIRM_MESSAGE = '当前内容尚未保存，确认离开此页面？';
const BITS_INFO_TRIGGER_SELECTOR = '[data-admin-bits-info-trigger]';
const PAGE_ACTIONS_HOST_SELECTOR = '[data-admin-editor-page-actions-host]';
const BITS_INFO_PANEL_ID = 'admin-editor-frontmatter-panel';
const OUTLINE_PANEL_ID = 'admin-bits-editor-outline-panel';
const SYNTAX_PANEL_ID = 'admin-bits-editor-syntax-panel';
const BITS_EDITOR_SIDE_PANEL_PREFERENCE_STORAGE_KEY = `${ADMIN_EDITOR_SIDE_PANEL_PREFERENCE_STORAGE_KEY}:bits`;
let {
  endpoint,
  exportEndpoint,
  deleteEndpoint,
  previewEndpoint,
  imageUploadEndpoint,
  returnHref,
  entryId,
  relativePath,
  defaultPublicSlug,
  revision,
  initialFrontmatter,
  initialBody,
  defaultAuthor,
  bitsOutlineItems = []
}: Props = $props();

/**
 * bits 集合的编辑器适配器。
 *
 * 0.2.2 这一行就在（`const editorAdapter = getContentEditorAdapter('bits')`），
 * 0.2.3 收敛三编辑器时被删掉，但 import 与 7 处使用都留着 →
 * 组件初始化即抛 `ReferenceError: editorAdapter is not defined`，bits 编辑页整页白屏。
 */
const editorAdapter = getContentEditorAdapter('bits');

const cloneBitsValues = (values: AdminBitsEditorValues): AdminBitsEditorValues =>
  normalizeBitsValues(editorAdapter.cloneValues(values));

const initialSnapshot = createBitsInitialSnapshot({
  revision,
  initialFrontmatter,
  initialBody,
  normalizeBody: normalizeEditorBodyValue,
  cloneValues: editorAdapter.cloneValues
});
const exportHref = $derived(buildContentExportHref(exportEndpoint, 'bits', entryId));

let topActionsEl = $state<HTMLDivElement | null>(null);
let imagePicker = $state<AdminImagePickerController | null>(null);
let currentRevision = $state(initialSnapshot.revision);
let baselineFrontmatter = $state(cloneBitsValues(initialSnapshot.frontmatter));
let baselineBody = $state(initialSnapshot.body);
let frontmatter = $state(cloneBitsValues(initialSnapshot.frontmatter));
let body = $state(initialSnapshot.body);
let imageRows = $state<BitsImageRowDraft[]>(initialSnapshot.imageRows);
let imageUploadPending = $state(false);
let bitsInfoOpen = $state(false);
let bitsInfoDialog = $state<ArticleInfoDialog | null>(null);
const state = $state<EditorFeedbackState & {
  previewHtml: string;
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
  previewHtml: '',
  previewBusy: false,
  previewError: '',
  previewWarnings: []
});
const readDevAdminEditorDefaults = () =>
  import.meta.env.DEV ? readStoredAdminEditorDefaults(ADMIN_EDITOR_DEFAULTS_STORAGE_KEY) : null;
const shell = createEditorShellController({
  layoutStorageKey: ADMIN_EDITOR_LAYOUT_STORAGE_KEY,
  displayPreferenceStorageKey: ADMIN_EDITOR_DISPLAY_PREFERENCE_STORAGE_KEY,
  sidePanelPreferenceStorageKey: BITS_EDITOR_SIDE_PANEL_PREFERENCE_STORAGE_KEY,
  readAdminDefaults: readDevAdminEditorDefaults,
  initialOutlineTab: 'blogs',
  normalizeOutlineTab: createFixedOutlineTabNormalizer('blogs')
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
  isSyncAvailable: () => scrollSyncAvailable,
  setPreviewHtml: (html) => {
    state.previewHtml = html;
  }
});

const markdownCommandDispatcher = createMarkdownCommandDispatcher({
  isBusy: () => editorBusy,
  onCommand: (command) => {
    toolbarCommand = command;
  }
});

const previewController = createEditorPreviewController({
  state,
  endpoint: previewEndpoint,
  collection: 'bits',
  entryId,
  getSource: () => body,
  isEnabled: () => previewViewModel.body.shouldRenderFull,
  onSuccess: async (result) => {
    await scrollBinding.refreshPreviewHtml(result.html);
  }
});

const imageRowsText = $derived(serializeBitsImageRows(imageRows));
const currentFrontmatter = $derived({
  ...frontmatter,
  imagesText: imageRowsText
});
// 时间条与条目时区控件共用生效时区：历史非法值回退站点时区，不把非法 IANA 交给日期解析。
const entryTimeZone = $derived(resolveBitsTimeZone(frontmatter.timezone));
// 卡片预览与发布条同一口径：日期按条目生效时区解析，改时区后预览里的时刻立即跟着变。
const previewDate = $derived(parseContentDateInput(frontmatter.date, { timeZone: entryTimeZone }));
const frontmatterDirty = $derived(!editorAdapter.isEqualValues(currentFrontmatter, baselineFrontmatter));
const bitsInfoDirty = $derived(
  BITS_INFO_FIELD_PATHS.some((field) => frontmatter[field] !== baselineFrontmatter[field])
);
const bitsInfoIssueCount = $derived(
  state.issues.filter((issue) => isBitsInfoFieldPath(issue.path)).length
);
const bodyDirty = $derived(body !== baselineBody);
const dirty = $derived(frontmatterDirty || bodyDirty);
const editorBusy = $derived(state.busy || imageUploadPending);
const canWriteContent = $derived(!editorBusy && dirty);
const previewViewModel = $derived(buildBitsCardViewModel({
  id: entryId,
  slug: defaultPublicSlug,
  bodyText: body,
  tags: getBitsEditorTags(frontmatter.tagsText),
  date: previewDate?.date ?? frontmatter.date,
  dateText: previewDate?.dateText,
  dateHasTime: previewDate?.hasTime,
  images: getBitsEditorImages(imageRows),
  author: getBitsEditorAuthor(frontmatter),
  defaultAuthor,
  base: import.meta.env.BASE_URL ?? '/',
  timeZone: entryTimeZone,
  draft: frontmatter.draft
}));
const bodyLineCount = $derived(body.length === 0 ? 1 : body.split(/\r\n|\r|\n/).length);
const bodyCharCount = $derived(getEditorBodyCharCount(body));
const markdownOutlineItems: readonly MarkdownOutlineItem[] = $derived([]);
const outlineListItems = $derived(
  buildEditorOutlineListItems(bitsOutlineItems, entryId)
);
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

const setStatus = (status: StatusState, text: string) => {
  setEditorStatus(state, status, text);
};

const clearWriteFeedback = () => {
  clearEditorWriteFeedback(state);
};

const markDirty = () => {
  markEditorDirty(state, dirty);
};

const handleImageToolRequest = () => {
  setStatus('warn', '正文图片请在卡片图片区维护');
};

const openGalleryInsert = () => {
  setStatus('warn', '正文暂不提供图片画廊');
};

const handleGalleryEditRequest = () => {
  setStatus('warn', '正文暂不提供图片画廊');
};

const outlineActions = createEditorOutlineActions({
  getBodyScrollElement: () => scrollBinding.bodyScrollElement,
  getEffectiveViewMode: () => shell.effectiveViewMode,
  controller: scrollBinding.controller,
  setOutlineJumpCommand: (command) => {
    outlineJumpCommand = command;
  }
});

const abortActivePreviewRequest = (invalidate = false) => {
  previewController.abort(invalidate);
};

const resetToBaseline = () => {
  frontmatter = cloneBitsValues(baselineFrontmatter);
  body = baselineBody;
  imageRows = getEditableBitsImageRows(frontmatter.imagesText);
  clearWriteFeedback();
  setEditorStatus(state, 'idle', '');
};

const resetBitsInfoToBaseline = () => {
  frontmatter = {
    ...frontmatter,
    ...getBitsInfoValues(baselineFrontmatter)
  };
  clearWriteFeedback();
  setStatus('idle', '');
};

const closeBitsInfoPanel = () => {
  bitsInfoOpen = false;
};

const openBitsInfoPanel = (trigger?: HTMLElement | null) => {
  if (!bitsInfoOpen) {
    bitsInfoDialog?.captureReturnFocus(trigger);
  }
  bitsInfoOpen = true;
};

const toggleBitsInfoPanel = (trigger?: HTMLElement | null) => {
  if (bitsInfoOpen) {
    closeBitsInfoPanel();
    return;
  }

  openBitsInfoPanel(trigger);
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

const commitLatestValues = (latestValues: AdminBitsEditorValues | null, latestBody: string | null) => {
  const nextValues = cloneBitsValues(latestValues ?? currentFrontmatter);
  const nextBody = latestBody === null ? body : normalizeEditorBodyValue(latestBody);
  frontmatter = cloneBitsValues(nextValues);
  baselineFrontmatter = cloneBitsValues(nextValues);
  body = nextBody;
  baselineBody = nextBody;
  imageRows = getEditableBitsImageRows(nextValues.imagesText);
};

const applyLatestBaseline = (latestValues: AdminBitsEditorValues | null, latestBody: string | null) => {
  if (!isBitsEditorValues(latestValues) || latestBody === null) return false;

  baselineFrontmatter = cloneBitsValues(latestValues);
  baselineBody = normalizeEditorBodyValue(latestBody);
  return true;
};

const BIT_WRITE_COPY = {
  saving: '正在保存内容',
  saved: '内容已保存',
  noChange: '当前没有变更',
  saveFallbackError: '保存失败，请检查当前内容与磁盘状态',
  conflictHint: '已载入磁盘最新版本作为冲突基线，当前编辑内容仍保留。请核对后再次保存，或通过“还原更改”载入磁盘版本。',
  conflictStatusText: '检测到外部更新，草稿已保留',
  conflictState: 'warn' as const,
  conflictResolvedStatusText: '检测到外部更新',
  conflictResolvedState: 'warn' as const,
  saveFailedStatusText: '写入失败',
  missingResultError: '响应体缺少 result 字段，请检查开发日志',
  writeResponseStatusText: '写入响应异常',
  requestFailedError: '保存请求失败，请稍后重试',
  requestFailedStatusText: '保存请求失败'
};

const requestContentWrite = async (): Promise<void> => {
  await runEditorSave({
    state,
    copy: BIT_WRITE_COPY,
    save: () => saveContentEntry({
      endpoint,
      collection: 'bits',
      entryId,
      revision: currentRevision,
      frontmatter: currentFrontmatter,
      ...(bodyDirty ? { body } : {})
    }),
    getRevision: () => currentRevision,
    setRevision: (next) => {
      currentRevision = next;
    },
    applyConflictBaseline: (saveOutcome) => applyLatestBaseline(
      isBitsEditorValues(saveOutcome.latestValues) ? saveOutcome.latestValues : null,
      saveOutcome.latestBody
    ),
    commitSuccess: (saveOutcome) => commitLatestValues(
      isBitsEditorValues(saveOutcome.latestValues) ? saveOutcome.latestValues : null,
      saveOutcome.latestBody
    )
  });
};

const storeContentListDeleteFeedback = () => {
  try {
    window.sessionStorage.setItem(CONTENT_LIST_DELETE_FEEDBACK_STORAGE_KEY, CONTENT_LIST_DELETE_FEEDBACK_VALUE);
  } catch {
    // 删除后的列表反馈只改善返回体验，不影响删除主流程。
  }
};

const deleteContentEntry = async (event: MouseEvent): Promise<void> => {
  closeActionMenu(event.currentTarget);
  if (state.busy) {
    setStatus('warn', '操作进行中');
    return;
  }
  await runEditorDelete({
    state,
    endpoint: deleteEndpoint,
    collection: 'bits',
    entryId,
    relativePath,
    returnHref,
    getRevision: () => currentRevision,
    setRevision: (next) => {
      currentRevision = next;
    },
    getDeleteTitle: () => editorAdapter.getDeleteTitle(frontmatter, entryId),
    isDirty: () => dirty,
    commitBaselineBeforeLeave: () => {
      baselineFrontmatter = cloneBitsValues(currentFrontmatter);
      baselineBody = body;
    },
    storeListFeedback: storeContentListDeleteFeedback,
    assignLocation: (href) => window.location.assign(href),
    loading: '正在移动到回收站'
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
      isDirty: () => dirty || imageUploadPending,
      message: LEAVE_CONFIRM_MESSAGE,
      onBlocked: () => {
        setStatus('warn', imageUploadPending ? '请等待图片上传完成' : '请先保存或还原');
      }
    },
    articleInfoTrigger: {
      selector: BITS_INFO_TRIGGER_SELECTOR,
      onToggle: toggleBitsInfoPanel
    }
  });
});

$effect(() => {
  syncArticleInfoTriggers({
    selector: BITS_INFO_TRIGGER_SELECTOR,
    panelId: BITS_INFO_PANEL_ID,
    open: bitsInfoOpen,
    dirty: bitsInfoDirty,
    invalid: bitsInfoIssueCount > 0
  });
});

$effect(() => {
  if (bitsInfoIssueCount > 0 && !bitsInfoOpen) {
    openBitsInfoPanel();
  }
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
  return () => {
    scrollBinding.destroy();
    previewController.destroy();
  };
});

$effect(() => {
  if (!previewViewModel.body.shouldRenderFull) {
    previewController.abort(true);
    state.previewHtml = '';
    state.previewError = '';
    state.previewWarnings = [];
    return;
  }
  return previewController.sync();
});

onMount(() => {
  imagePicker = createAdminImagePicker();
});
</script>

<section
  class="admin-bits-editor admin-editor-shell"
  bind:this={editorShellEl}
  data-admin-bits-editor-workspace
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
    busy={editorBusy}
    toolbarPreset="bits"
    actionLabel="内容操作"
    moreLabel="更多内容操作"
    saveLabel="保存内容"
    downloadLabel="下载源文件"
    deleteLabel="删除内容"
    onSave={requestContentWrite}
    onReset={handleActionMenuReset}
    onDownload={handleActionMenuDownload}
    onDelete={deleteContentEntry}
  />

  <EditorWorkspace
    bind:value={body}
    disabled={editorBusy}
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
    previewHtml={state.previewHtml}
    previewBusy={state.previewBusy}
    sidePanelsVisible={shell.sidePanelsVisible}
    sidePanelLayout={shell.sidePanelLayout}
    outlinePanelId={OUTLINE_PANEL_ID}
    syntaxPanelId={SYNTAX_PANEL_ID}
    outlineActiveTab={shell.outlineActiveTab}
    {markdownOutlineItems}
    {outlineListItems}
    outlineHeadingsEnabled={false}
    outlineListTabLabel="动态列表"
    outlineListEmptyText="暂无絮语"
    outlinePanelLabel="动态辅助目录"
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
  >
    {#snippet bodyFooterContent()}
      <BitsPublishStrip
        bind:value={frontmatter}
        issues={state.issues}
        disabled={editorBusy}
        timeZone={entryTimeZone}
        onDirty={markDirty}
      />

      <BitsEntryTimezoneField
        bind:value={frontmatter}
        issues={state.issues}
        disabled={editorBusy}
        onDirty={markDirty}
      />

      <section class="admin-bits-assets">
        <BitsImageRowsEditor
          bind:rows={imageRows}
          issues={state.issues}
          disabled={editorBusy}
          uploadEndpoint={imageUploadEndpoint}
          {entryId}
          picker={imagePicker}
          onStatus={setStatus}
          onDirty={markDirty}
          onUploadPendingChange={(pending) => {
            imageUploadPending = pending;
          }}
        />
      </section>
    {/snippet}

    {#snippet previewContent()}
      <BitsPreviewPane
        viewModel={previewViewModel}
        previewHtml={state.previewHtml}
        previewBusy={state.previewBusy}
        previewError={state.previewError}
        onScrollElementChange={scrollBinding.setPreviewScrollElement}
      />
    {/snippet}
  </EditorWorkspace>

  <ArticleInfoDialog
    bind:this={bitsInfoDialog}
    bind:value={frontmatter}
    collection="bits"
    open={bitsInfoOpen}
    issues={state.issues}
    disabled={editorBusy}
    dirty={bitsInfoDirty}
    canSave={!editorBusy && bitsInfoDirty}
    dialogTitle="修改信息"
    fieldsAriaLabel="标题、摘要与作者"
    bitsDefaultAuthor={defaultAuthor}
    fieldScope="bits-summary"
    onDirty={markDirty}
    onClose={closeBitsInfoPanel}
    onReset={resetBitsInfoToBaseline}
    onSave={() => void requestContentWrite()}
  />

  <EditorFooterActions
    busy={editorBusy}
    {dirty}
    {canWriteContent}
    onReset={resetToBaseline}
    onSave={requestContentWrite}
  />
</section>
