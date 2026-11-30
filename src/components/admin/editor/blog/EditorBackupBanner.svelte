<script lang="ts">
  import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';

  type Props = {
    /** 相对时间文案：`今天 16:42`。无备份时为 null，不渲染。 */
    savedAtText: string | null;
    /** revision 与当前不一致：保存时会先合并外部修改。 */
    stale: boolean;
    onRestore: () => void;
    onDiscard: () => void;
  };

  let { savedAtText, stale, onRestore, onDiscard }: Props = $props();
</script>

{#if savedAtText}
  <section
    class="admin-editor-backup-banner"
    role="region"
    aria-label="恢复未保存内容"
    aria-live="polite"
    data-admin-backup-banner
  >
    <p class="admin-editor-backup-banner__text">
      <AdminEditorIcon name="rotate-ccw" size={14} strokeWidth={2} class="admin-icon" />
      <span>
        发现上次未保存的内容 · {savedAtText}{stale ? '（基于旧版本，保存时会先合并外部修改）' : ''}
      </span>
    </p>
    <div class="admin-editor-backup-banner__actions">
      <button
        class="admin-btn admin-btn--secondary admin-btn--compact"
        type="button"
        data-admin-backup-restore
        onclick={onRestore}
      >
        恢复
      </button>
      <button
        class="admin-btn admin-btn--ghost admin-btn--compact"
        type="button"
        data-admin-backup-discard
        onclick={onDiscard}
      >
        丢弃
      </button>
    </div>
  </section>
{/if}
