<script lang="ts">
import AdminEditorIcon from './AdminEditorIcon.svelte';
import type { StatusState } from './editor-shell-helpers';
import { ADMIN_CONTENT_ACTION_COPY } from '../../../../lib/admin-console/content-copy';
import {
  getPublishStateBadgeLabel,
  type PublishState
} from '../../../../lib/admin-console/content-publish-checklist';
import { CONFLICT_ACTION_LABEL } from '../../../../lib/admin-console/content-write-feedback';
import { getEditorShortcutHint } from './editor-save-shortcut';
import WriteIssuesPanel from './WriteIssuesPanel.svelte';

export type WritePanelProps = {
  statusState?: StatusState;
  errors?: readonly string[];
  issues?: readonly { path: string; message: string }[];
  writeChangedFields?: readonly string[];
  bodyDirty?: boolean;
  getWriteFieldLabel?: (field: string) => string;
  onFixFrontmatter?: () => void;
  onJumpToBody?: () => void;
};

type Props = {
  element: HTMLDivElement | null;
  statusText?: string;
  statusState?: StatusState;
  canWriteContent?: boolean;
  busy?: boolean;
  dirty?: boolean;
  returnHref: string;
  exportHref: string;
  actionLabel?: string;
  moreLabel?: string;
  saveLabel?: string;
  resetLabel?: string;
  downloadLabel?: string;
  deleteLabel?: string;
  showDelete?: boolean;
  /** 发布是编辑器的一等动作；只有 draftStatus 集合传 true。 */
  publishEnabled?: boolean | undefined;
  publishState?: PublishState | undefined;
  /** 冲突未解决：所有保存入口改文案「解决冲突」。 */
  conflict?: boolean | undefined;
  /** 与页面头「前台查看」逐字一致的地址；空串时渲染 disabled 链接。 */
  publicHref?: string | undefined;
  /** 页头「问题」下拉：写入错误 / 字段问题 / 本次写入。 */
  writePanel?: WritePanelProps | undefined;
  onSave: () => void | Promise<void>;
  onPublish?: (() => void | Promise<void>) | undefined;
  onUnpublish?: ((event: MouseEvent) => void | Promise<void>) | undefined;
  onResolveConflict?: (() => void) | undefined;
  onReset: (event: MouseEvent) => void;
  onDownload: (event: MouseEvent) => void;
  onDelete?: (event: MouseEvent) => void | Promise<void>;
};

let {
  element = $bindable(null),
  statusText = '',
  statusState = 'idle',
  canWriteContent = false,
  busy = false,
  dirty = false,
  returnHref,
  exportHref,
  actionLabel = '内容操作',
  moreLabel = '更多内容操作',
  saveLabel = '保存内容',
  resetLabel = ADMIN_CONTENT_ACTION_COPY.resetAll,
  downloadLabel = '下载源文件',
  deleteLabel = '删除内容',
  showDelete = true,
  publishEnabled = false,
  publishState = 'published',
  conflict = false,
  publicHref = '',
  writePanel = undefined,
  onSave,
  onPublish,
  onUnpublish,
  onResolveConflict,
  onReset,
  onDownload,
  onDelete
}: Props = $props();

const isDraft = $derived(publishState === 'draft');
const badgeLabel = $derived(getPublishStateBadgeLabel(publishState));
const badgeTitle = $derived(
  isDraft
    ? '草稿：不会进入生产构建。点「发布」上线。'
    : '已发布：前台可访问；改动重新构建后才上线。'
);
const publicLinkLabel = $derived(isDraft ? '预览草稿' : '前台查看');
const publicLinkTitle = $derived(
  isDraft
    ? '草稿页在本地 DEV 可访问，生产构建不会生成'
    : '打开前台页面（新标签）'
);
const saveButtonLabel = $derived(conflict ? CONFLICT_ACTION_LABEL : saveLabel);
const saveButtonTitle = $derived(conflict ? '有外部修改待合并，先解决冲突' : `保存内容${getEditorShortcutHint('save')}`);

const handleSaveClick = () => {
  if (conflict) {
    onResolveConflict?.();
    return;
  }
  void onSave();
};
</script>

<div class="admin-editor-shell__top-actions" aria-label={actionLabel} bind:this={element}>
  {#if statusText}
    <p class="admin-status admin-status--inline" data-state={statusState} data-admin-write-status role="status" aria-live="polite" aria-atomic="true">{statusText}</p>
  {/if}
  {#if writePanel}
    <WriteIssuesPanel {...writePanel} />
  {/if}
  {#if publishEnabled}
    <span
      class="admin-badge admin-editor-publish__badge"
      data-admin-publish-badge={publishState}
      data-tone={isDraft ? 'warning' : 'success'}
      aria-label={`发布状态：${badgeLabel}`}
      title={badgeTitle}
    >{badgeLabel}</span>
  {/if}
  <button
    class="admin-btn admin-btn--secondary admin-btn--compact"
    type="button"
    data-admin-save-button
    title={saveButtonTitle}
    onclick={handleSaveClick}
    disabled={conflict ? false : !canWriteContent}
  >
    {saveButtonLabel}
  </button>
  {#if publishEnabled && onPublish && (isDraft || conflict)}
    <button
      class="admin-btn admin-btn--primary admin-btn--compact"
      type="button"
      data-admin-publish-button
      title={conflict ? '先解决冲突才能发布' : `发布${getEditorShortcutHint('publish')}`}
      disabled={busy && !conflict}
      onclick={() => (conflict ? onResolveConflict?.() : void onPublish())}
    >
      {conflict ? CONFLICT_ACTION_LABEL : ADMIN_CONTENT_ACTION_COPY.publish}
    </button>
  {/if}
  {#if publicHref}
    <a
      class="admin-btn admin-btn--ghost admin-btn--compact"
      href={publicHref}
      target="_blank"
      rel="noopener noreferrer"
      data-admin-public-link
      title={publicLinkTitle}
    >{publicLinkLabel}</a>
  {:else if publishEnabled}
    <span
      class="admin-btn admin-btn--ghost admin-btn--compact is-disabled"
      aria-disabled="true"
      data-admin-public-link
      title="当前条目没有可用的前台地址"
    >{publicLinkLabel}</span>
  {/if}
  <a class="admin-btn admin-btn--ghost admin-btn--compact" href={returnHref}>返回</a>
  <details class="admin-editor-shell__action-more">
    <summary class="admin-btn admin-btn--ghost admin-btn--compact admin-editor-shell__action-more-trigger" aria-label={moreLabel}>
      <span>更多</span>
      <AdminEditorIcon name="ellipsis" size={14} strokeWidth={2} />
    </summary>
    <div class="admin-content-menu-panel admin-editor-shell__action-menu" aria-label={moreLabel}>
      {#if publishEnabled && !isDraft && onUnpublish}
        <button
          class="admin-content-menu-item admin-content-menu-item--danger"
          type="button"
          data-admin-unpublish-button
          disabled={busy || conflict}
          title={conflict ? '请先解决外部修改冲突' : undefined}
          onclick={(event) => void onUnpublish(event)}
        >
          <AdminEditorIcon name="triangle-alert" size={14} strokeWidth={2} class="admin-icon" />
          <span>{ADMIN_CONTENT_ACTION_COPY.unpublish}</span>
        </button>
      {/if}
      <button
        class="admin-content-menu-item"
        type="button"
        disabled={busy || !dirty}
        onclick={onReset}
      >
        <AdminEditorIcon name="rotate-ccw" size={14} strokeWidth={2} class="admin-icon" />
        <span>{resetLabel}</span>
      </button>
      <a
        class="admin-content-menu-item"
        href={exportHref}
        download
        onclick={onDownload}
      >
        <AdminEditorIcon name="download" size={14} strokeWidth={2} class="admin-icon" />
        <span>{downloadLabel}</span>
      </a>
      {#if showDelete && onDelete}
        <button
          class="admin-content-menu-item admin-content-menu-item--danger"
          type="button"
          disabled={busy}
          onclick={(event) => void onDelete(event)}
        >
          <AdminEditorIcon name="trash" size={14} strokeWidth={2} class="admin-icon" />
          <span>{deleteLabel}</span>
        </button>
      {/if}
    </div>
  </details>
</div>
