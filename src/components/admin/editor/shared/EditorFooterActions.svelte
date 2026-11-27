<script lang="ts">
import { ADMIN_CONTENT_ACTION_COPY } from '../../../../lib/admin-console/content-copy';
import {
  BODY_DIRTY_FOOTER_TEXT,
  CONFLICT_ACTION_LABEL
} from '../../../../lib/admin-console/content-write-feedback';
import { getEditorShortcutHint } from './editor-save-shortcut';

type Props = {
  busy: boolean;
  dirty: boolean;
  canWriteContent: boolean;
  saveLabel?: string;
  resetLabel?: string;
  /** 页脚常驻的保存时间：`已保存 16:42` / `尚未保存`。 */
  savedAtText?: string;
  /** 正文有未保存改动：弹窗/只写 frontmatter 的保存不能让人以为正文也存了。 */
  bodyDirty?: boolean;
  /** 冲突未解决：保存按钮改文案「解决冲突」，点击打开冲突对话框。 */
  conflict?: boolean;
  onResolveConflict?: () => void;
  onReset: () => void;
  onSave: () => void | Promise<void>;
};

let {
  busy,
  dirty,
  canWriteContent,
  saveLabel = '保存内容',
  resetLabel = ADMIN_CONTENT_ACTION_COPY.resetAll,
  savedAtText = '尚未保存',
  bodyDirty = false,
  conflict = false,
  onResolveConflict,
  onReset,
  onSave
}: Props = $props();

const handleSaveClick = () => {
  if (conflict) {
    onResolveConflict?.();
    return;
  }
  void onSave();
};
</script>

<div class="admin-content-toolbar__footer admin-editor-shell__actions">
  <div class="admin-editor-shell__footer-copy">
    <p class="admin-editor-shell__saved-at" data-admin-editor-saved-at>{savedAtText}</p>
    {#if bodyDirty}
      <p class="admin-editor-shell__body-dirty" data-admin-body-dirty-hint>{BODY_DIRTY_FOOTER_TEXT}</p>
    {/if}
  </div>
  <div class="admin-content-actions">
    <button class="admin-btn admin-btn--ghost admin-btn--compact" type="button" onclick={onReset} disabled={busy || !dirty}>
      {resetLabel}
    </button>
    <button
      class="admin-btn admin-btn--secondary admin-btn--compact"
      type="button"
      title={conflict ? '先解决外部修改冲突' : `保存内容${getEditorShortcutHint('save')}`}
      onclick={handleSaveClick}
      disabled={conflict ? false : !canWriteContent}
    >
      {conflict ? CONFLICT_ACTION_LABEL : saveLabel}
    </button>
  </div>
</div>
