<script lang="ts">
import { tick } from 'svelte';
import type {
  AdminContentCollectionKey
} from '../../../../lib/admin-console/content-collections';
import { ADMIN_CONTENT_ACTION_COPY } from '../../../../lib/admin-console/content-copy';
import type {
  AdminContentWorkspaceEditorValues
} from '../../../../lib/admin-console/content-editor-payload';
import type { BitsCardAuthorInput } from '../../../../lib/bits-card-view-model';
import type {
  AdminContentSeriesOption,
  AdminProjectOption,
  AdminVersionGroupOption
} from '../../../../lib/admin-console/content-series-options';
import { getEntryTimezoneInfo } from '../../../../lib/admin-console/date-field';
import { createModalDialogFocusController } from '../../../../scripts/admin-console/modal-dialog-focus';
import { bindModalBackgroundInert } from '../../../../scripts/admin-console/modal-background-inert';
import { bindModalScrollLock } from '../../../../scripts/admin-console/modal-scroll-binding';
import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';
import FrontmatterSidebar from './FrontmatterSidebar.svelte';

type AdminContentIssue = {
  path: string;
  message: string;
};

type Props = {
  open: boolean;
  value: AdminContentWorkspaceEditorValues;
  collection?: AdminContentCollectionKey;
  issues?: readonly AdminContentIssue[];
  disabled?: boolean;
  loading?: boolean;
  dirty?: boolean;
  canSave?: boolean;
  /** 非字段级错误（409、写盘失败、响应异常）——弹窗内可见，不再只在背景状态条里。 */
  errors?: readonly string[];
  statusState?: 'idle' | 'loading' | 'ready' | 'ok' | 'warn' | 'error';
  /** 如「已保存 · 16:12」「正在保存…」。 */
  statusText?: string;
  /** 正文有未保存改动：弹窗只写 frontmatter，必须明示这条边界。 */
  bodyDirtyHint?: boolean;
  /** 保存失败时要露出的组（来自面板状态机的一次性 reveal）。 */
  revealGroupId?: string | null;
  groupOpen?: Readonly<Record<string, boolean>>;
  entryId?: string;
  showEntryId?: boolean;
  slugPlaceholder?: string;
  publicUrlPreview?: string;
  seriesOptions?: readonly AdminContentSeriesOption[];
  versionGroupOptions?: readonly AdminVersionGroupOption[];
  projectOptions?: readonly AdminProjectOption[];
  relativePath?: string;
  bitsDefaultAuthor?: BitsCardAuthorInput;
  dialogTitle?: string;
  fieldsAriaLabel?: string;
  fieldScope?: 'all' | 'bits-summary';
  showPublishToggles?: boolean;
  draftLocked?: boolean;
  draftLockHelp?: string;
  saveLabel?: string;
  onEntryIdInput?: (value: string) => void;
  onDirty?: () => void;
  onClose: () => void;
  onReset: () => void;
  onSave: () => void;
};

let {
  open,
  value = $bindable(),
  collection = 'blog',
  issues = [],
  disabled = false,
  loading = false,
  dirty = false,
  canSave = false,
  errors = [],
  statusState = 'idle',
  statusText = '',
  bodyDirtyHint = false,
  revealGroupId = null,
  groupOpen = {},
  entryId = '',
  showEntryId = false,
  slugPlaceholder = '',
  publicUrlPreview = '',
  seriesOptions = [],
  versionGroupOptions = [],
  projectOptions = [],
  relativePath = '',
  bitsDefaultAuthor = {},
  dialogTitle = '文章信息',
  fieldsAriaLabel = '信息字段',
  fieldScope = 'all',
  showPublishToggles = true,
  draftLocked = false,
  draftLockHelp = '',
  saveLabel = ADMIN_CONTENT_ACTION_COPY.saveInfo,
  onEntryIdInput = () => {},
  onDirty = () => {},
  onClose,
  onReset,
  onSave
}: Props = $props();

let panelEl = $state<HTMLElement | null>(null);
let closeButtonEl = $state<HTMLButtonElement | null>(null);
const closeLabel = $derived(`关闭${dialogTitle}`);
const loadingText = $derived(`正在加载${dialogTitle}`);
const issueFocusKey = $derived(issues.map((issue) => `${issue.path}:${issue.message}`).join('\n'));
let focusedIssueKey = '';

/**
 * 源信息卡片里的生效时区：条目时区覆盖优先，缺省跟随站点时区。
 * 选择器在「时间」组里切换时，这个徽标跟着 value 一起更新（与日期控件的回显同一口径）。
 */
const rawEntryTimeZone = $derived.by(() => {
  const record = value as unknown as Record<string, unknown>;
  return typeof record.timezone === 'string' ? record.timezone : '';
});
const entryTimeZoneInfo = $derived(getEntryTimezoneInfo(rawEntryTimeZone));

/** 只有带 `draft` 字段的集合才渲染页脚状态控件（about 没有草稿态）。 */
type DraftStateValues = { draft?: boolean };
const readDraftState = (values: object): boolean =>
  (values as unknown as DraftStateValues).draft === true;
const hasDraftState = $derived(Object.prototype.hasOwnProperty.call(value, 'draft'));
const draftValue = $derived(hasDraftState && readDraftState(value));
// 状态行的色调：'loading'（正在保存）与 idle 都不上色，只有 error / warn / ok 有语义。
const statusTone = $derived(
  statusState === 'error'
    ? 'error'
    : statusState === 'warn'
      ? 'warn'
      : statusState === 'ok' || statusState === 'ready'
        ? 'ok'
        : statusState === 'loading'
          ? 'loading'
          : 'neutral'
);

const closeDialog = () => {
  onClose();
  dialogFocus.restoreFocus();
};

const getFirstInvalidFieldControl = (): HTMLElement | null =>
  panelEl?.querySelector<HTMLElement>('.admin-field.is-invalid .admin-frontmatter-tags-input__input:not([disabled])')
  ?? panelEl?.querySelector<HTMLElement>('.admin-field.is-invalid .admin-field__control:not([disabled])')
  ?? panelEl?.querySelector<HTMLElement>('.admin-field.is-invalid .admin-date-field__trigger:not([disabled])')
  ?? null;

const getInitialFocus = (): HTMLElement | null => {
  if (loading) return closeButtonEl;
  return getFirstInvalidFieldControl()
    ?? panelEl?.querySelector<HTMLElement>('[name="title"]:not([disabled])')
    ?? closeButtonEl;
};

const dialogFocus = createModalDialogFocusController({
  getDialog: () => panelEl,
  getInitialFocus,
  onClose: closeDialog
});

/** 供列表 / 编辑器在打开前捕获触发按钮，关闭后归还焦点。 */
export const captureReturnFocus = (trigger?: Element | null) => {
  dialogFocus.captureReturnFocus(trigger);
};

export const restoreFocus = () => {
  dialogFocus.restoreFocus();
};

const setDraft = (next: boolean) => {
  if (!hasDraftState) return;
  const record = value as unknown as DraftStateValues;
  if (record.draft === next) return;
  record.draft = next;
  onDirty();
};

$effect(() => {
  if (!open) return;

  dialogFocus.focusInitial();
  document.addEventListener('keydown', dialogFocus.handleKeydown);
  return () => {
    document.removeEventListener('keydown', dialogFocus.handleKeydown);
  };
});

$effect(() => {
  const panel = panelEl;
  if (!panel) return;
  return bindModalScrollLock(panel);
});

// 弹窗打开时把背景移出无障碍树；关闭 / 销毁时恢复（逐层兄弟子树，不碰面板祖先）。
$effect(() => {
  if (!open) return;
  const panel = panelEl;
  if (!panel) return;
  return bindModalBackgroundInert(panel);
});

$effect(() => {
  if (!open || loading || !issueFocusKey) {
    focusedIssueKey = '';
    return;
  }
  if (focusedIssueKey === issueFocusKey) return;

  const nextIssueFocusKey = issueFocusKey;
  focusedIssueKey = nextIssueFocusKey;
  void tick().then(() => {
    if (!open || loading || issueFocusKey !== nextIssueFocusKey) return;
    getFirstInvalidFieldControl()?.focus();
  });
});
</script>

{#if open}
  <div class="admin-modal admin-editor-frontmatter-popover" role="presentation">
    <button
      class="admin-modal__backdrop admin-editor-frontmatter-popover__backdrop"
      type="button"
      tabindex="-1"
      aria-hidden="true"
      aria-label={closeLabel}
      onclick={closeDialog}
    ></button>
    <div
      bind:this={panelEl}
      id="admin-editor-frontmatter-panel"
      class="admin-modal__panel admin-editor-frontmatter-popover__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-editor-frontmatter-panel-title"
      aria-busy={loading ? 'true' : undefined}
      tabindex="-1"
    >
      <header class="admin-modal__head admin-editor-frontmatter-popover__head">
        <div class="admin-editor-frontmatter-popover__title-wrap">
          <span class="admin-editor-frontmatter-popover__icon" aria-hidden="true">
            <AdminEditorIcon name="pencil" size={16} strokeWidth={1.9} />
          </span>
          <div class="admin-editor-frontmatter-popover__title-copy">
            <h3 id="admin-editor-frontmatter-panel-title" class="admin-modal__title admin-content-section-title">{dialogTitle}</h3>
            {#if relativePath}
              <code class="admin-editor-frontmatter-popover__source-path" title={relativePath}>{relativePath}</code>
            {/if}
          </div>
          {#if collection !== 'about'}
            <span
              class="admin-badge admin-editor-frontmatter-popover__entry-timezone"
              data-tone="neutral"
              data-admin-entry-timezone={entryTimeZoneInfo.timeZoneLabel}
              title="这条内容的日期按这个时区解释与回显"
            >{entryTimeZoneInfo.badgeText}</span>
          {/if}
        </div>
        <button
          bind:this={closeButtonEl}
          class="admin-btn admin-btn--ghost admin-btn--compact admin-btn--icon admin-editor-frontmatter-popover__close"
          type="button"
          aria-label={closeLabel}
          disabled={disabled}
          onclick={closeDialog}
        >
          <AdminEditorIcon name="close" size={16} strokeWidth={2} />
        </button>
      </header>
      <div class="admin-modal__body">
        {#if loading}
          <div class="admin-editor-frontmatter-popover__loading" role="status" aria-live="polite">
            {loadingText}
          </div>
        {:else}
          <div class="admin-modal__feedback" data-dialog-feedback>
            {#if errors.length > 0}
              <p class="admin-dialog-feedback__alert" role="alert" data-dialog-errors>
                保存失败 · 共 {errors.length} 项需要处理
              </p>
              <details class="admin-dialog-feedback__details">
                <summary>{errors.length} 条明细</summary>
                <ul>
                  {#each errors as error}
                    <li>{error}</li>
                  {/each}
                </ul>
              </details>
            {/if}
            {#if statusText}
              <p
                class="admin-dialog-feedback__status"
                class:admin-dialog-feedback__status--error={statusTone === 'error'}
                role="status"
                aria-live="polite"
                data-dialog-status={statusTone}
              >
                {statusText}
              </p>
            {/if}
            {#if bodyDirtyHint}
              <p class="admin-dialog-feedback__hint" data-dialog-body-hint>
                正文有未保存改动，用页脚「保存内容」保存；这里只保存信息字段。
              </p>
            {/if}
          </div>

          <FrontmatterSidebar
            bind:value
            {collection}
            {issues}
            {disabled}
            {entryId}
            {showEntryId}
            {slugPlaceholder}
            {publicUrlPreview}
            {seriesOptions}
            {versionGroupOptions}
            {projectOptions}
            {bitsDefaultAuthor}
            {revealGroupId}
            {groupOpen}
            ariaLabel={fieldsAriaLabel}
            {fieldScope}
            {onEntryIdInput}
            {onDirty}
          />
        {/if}
      </div>
      <footer
        class="admin-modal__actions admin-editor-frontmatter-popover__actions"
        class:admin-editor-frontmatter-popover__actions--compact={!showPublishToggles}
        class:admin-editor-frontmatter-popover__actions--locked={draftLocked}
      >
        {#if showPublishToggles && hasDraftState}
          <div class="admin-editor-frontmatter-popover__publish-state">
            {#if draftLocked}
              <div class="admin-editor-frontmatter-popover__toggles">
                <span class="admin-badge admin-editor-frontmatter-popover__state-badge">{ADMIN_CONTENT_ACTION_COPY.draftBadge}</span>
                {#if draftLockHelp}
                  <p class="admin-editor-frontmatter-popover__hint">{draftLockHelp}</p>
                {/if}
              </div>
            {:else}
              <fieldset
                class="admin-dialog-draft-state"
                data-dialog-draft-state
                title="只有草稿和已发布两种状态；改动不会自动转草稿，保存会记一次更新时间。发布动作在编辑页页头。"
                disabled={disabled || loading}
              >
                <legend class="admin-sr-only">状态</legend>
                <label class="admin-dialog-draft-state__option">
                  <input
                    type="radio"
                    name="draft"
                    value="draft"
                    checked={draftValue}
                    onchange={() => setDraft(true)}
                  />
                  <span>{ADMIN_CONTENT_ACTION_COPY.draftBadge}</span>
                </label>
                <label class="admin-dialog-draft-state__option">
                  <input
                    type="radio"
                    name="draft"
                    value="published"
                    checked={!draftValue}
                    onchange={() => setDraft(false)}
                  />
                  <span>{ADMIN_CONTENT_ACTION_COPY.publishedBadge}</span>
                </label>
              </fieldset>
            {/if}
            {#if statusText && statusTone === 'ok'}
              <p class="admin-editor-frontmatter-popover__hint" role="status" aria-live="polite">{statusText}</p>
            {/if}
          </div>
        {/if}
        <div class="admin-editor-frontmatter-popover__buttons">
          <button
            class="admin-btn admin-btn--ghost admin-btn--compact"
            type="button"
            title="只还原信息字段，不动正文"
            onclick={onReset}
            disabled={disabled || loading || !dirty}
          >
            {ADMIN_CONTENT_ACTION_COPY.resetInfo}
          </button>
          <button
            class="admin-btn admin-btn--primary admin-btn--compact"
            type="button"
            onclick={onSave}
            disabled={loading || !canSave}
          >
            {saveLabel}
          </button>
        </div>
      </footer>
    </div>
  </div>
{/if}
