<script lang="ts">
  import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';
  import {
    getPublishReceiptHint,
    getPublishReceiptText,
    type PublishReceipt
  } from '../../../../lib/admin-console/content-publish-checklist';

  type Props = {
    receipt: PublishReceipt | null;
    /** 与页面头「前台查看」逐字一致的地址（同一个 `publicHref`）。 */
    publicHref: string;
    onClose: () => void;
    onRepublish?: () => void;
  };

  let { receipt, publicHref, onClose, onRepublish }: Props = $props();

  let copied = $state(false);

  const copyLink = async () => {
    if (!receipt) return;
    try {
      await navigator.clipboard.writeText(receipt.href);
      copied = true;
    } catch {
      // 复制失败时保持链接文本可见，作者可以手动选中。
      copied = false;
    }
  };
</script>

{#if receipt}
  <div class="admin-editor-publish-receipt" data-admin-publish-receipt={receipt.kind}>
    <p class="admin-editor-publish-receipt__text" data-admin-publish-receipt-text>
      <AdminEditorIcon name="check" size={14} strokeWidth={2} class="admin-icon" />
      <span>{getPublishReceiptText(receipt)}</span>
    </p>
    <div class="admin-editor-publish-receipt__actions">
      <a
        class="admin-btn admin-btn--ghost admin-btn--compact"
        href={publicHref}
        target="_blank"
        rel="noopener noreferrer"
        data-admin-publish-receipt-link
      >
        前台查看
      </a>
      <button class="admin-btn admin-btn--ghost admin-btn--compact" type="button" onclick={() => void copyLink()}>
        {copied ? '已复制' : '复制链接'}
      </button>
      {#if receipt.kind === 'unpublished' && onRepublish}
        <button class="admin-btn admin-btn--ghost admin-btn--compact" type="button" onclick={onRepublish}>
          重新发布
        </button>
      {/if}
      <button class="admin-btn admin-btn--ghost admin-btn--compact" type="button" onclick={onClose}>
        关闭
      </button>
    </div>
    <p class="admin-editor-publish-receipt__hint">{getPublishReceiptHint(receipt)}</p>
  </div>
{/if}
