<script lang="ts">
  import AdminEditorIcon from './AdminEditorIcon.svelte';
  import {
    BODY_DIRTY_FOOTER_TEXT,
    getWriteIssuesSummary,
    type WriteFeedbackState
  } from '../../../../lib/admin-console/content-write-feedback';

  type WriteIssue = { path: string; message: string };

  type Props = {
    statusState?: WriteFeedbackState;
    errors?: readonly string[];
    issues?: readonly WriteIssue[];
    writeChangedFields?: readonly string[];
    /** 页脚常驻：正文有未保存改动时，弹窗保存只写 frontmatter。 */
    bodyDirty?: boolean;
    getWriteFieldLabel?: (field: string) => string;
    onFixFrontmatter?: () => void;
    onJumpToBody?: () => void;
  };

  let {
    statusState = 'idle',
    errors = [],
    issues = [],
    writeChangedFields = [],
    bodyDirty = false,
    getWriteFieldLabel = (field: string) => field,
    onFixFrontmatter = () => {},
    onJumpToBody = () => {}
  }: Props = $props();

  const summaryText = $derived(
    getWriteIssuesSummary({
      errorCount: errors.length,
      issueCount: issues.length,
      changedFieldCount: writeChangedFields.length
    })
  );
  const hasDetails = $derived(errors.length > 0 || issues.length > 0 || writeChangedFields.length > 0);
  // 失败常驻且自动展开；成功 / 无改动只是一次性展开，作者可以自己收起。
  const shouldAutoOpen = $derived(statusState === 'error' || statusState === 'warn');

  let open = $state(false);
  let lastAutoOpenKey = '';

  $effect(() => {
    if (!shouldAutoOpen || !hasDetails) return;
    const key = `${statusState}:${errors.length}:${issues.length}`;
    if (lastAutoOpenKey === key) return;
    lastAutoOpenKey = key;
    open = true;
  });
</script>

<div class="admin-editor-publish__issues" data-admin-write-issues>
  <button
    class="admin-btn admin-btn--ghost admin-btn--compact admin-editor-publish__issues-trigger"
    type="button"
    aria-expanded={open ? 'true' : 'false'}
    aria-controls="admin-editor-write-issues-panel"
    data-state={statusState}
    disabled={!hasDetails}
    onclick={() => {
      open = !open;
    }}
  >
    <AdminEditorIcon name="triangle-alert" size={13} strokeWidth={2} class="admin-icon" />
    <span>{summaryText}</span>
  </button>
  {#if open && hasDetails}
    <div
      class="admin-editor-publish__issues-panel"
      id="admin-editor-write-issues-panel"
      role="group"
      aria-label="写入问题详情"
    >
      {#if errors.length > 0}
        <ul class="admin-editor-publish__issues-list" data-admin-write-errors>
          {#each errors as error}
            <li>
              <span class="admin-editor-publish__issue-message">{error}</span>
            </li>
          {/each}
        </ul>
      {/if}
      {#if issues.length > 0}
        <ul class="admin-editor-publish__issues-list" data-admin-write-field-issues>
          {#each issues as issue}
            <li>
              <span class="admin-editor-publish__issue-label">{getWriteFieldLabel(issue.path)}</span>
              <span class="admin-editor-publish__issue-message">{issue.message}</span>
              {#if issue.path === 'body'}
                <button
                  class="admin-btn admin-btn--ghost admin-btn--compact"
                  type="button"
                  onclick={onJumpToBody}
                >
                  跳到正文
                </button>
              {:else}
                <button
                  class="admin-btn admin-btn--ghost admin-btn--compact"
                  type="button"
                  onclick={onFixFrontmatter}
                >
                  去修正
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if writeChangedFields.length > 0}
        <p class="admin-editor-publish__issues-copy">本次写入：</p>
        <ul class="admin-editor-publish__issues-list" data-admin-write-changed-fields>
          {#each writeChangedFields as field}
            <li>{getWriteFieldLabel(field)}</li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
  {#if bodyDirty}
    <p class="admin-editor-publish__body-dirty" data-admin-body-dirty-hint>{BODY_DIRTY_FOOTER_TEXT}</p>
  {/if}
</div>
