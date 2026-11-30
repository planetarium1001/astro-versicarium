<script lang="ts">
  import { tick } from 'svelte';
  import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';
  import { createModalDialogFocusController } from '../../../../scripts/admin-console/modal-dialog-focus';
  import { bindModalScrollLock } from '../../../../scripts/admin-console/modal-scroll-binding';
  import { bindModalBackgroundInert } from '../../../../scripts/admin-console/modal-background-inert';
  import type {
    ConflictChoice,
    ContentWriteConflict
  } from '../../../../lib/admin-console/content-write-conflict';
  import { getConflictDialogCopy } from '../../../../lib/admin-console/content-write-conflict';

  type Props = {
    open: boolean;
    conflict: ContentWriteConflict | null;
    /** 二选一：采用磁盘 / 保留我的。 */
    choice: ConflictChoice;
    busy: boolean;
    errorText: string;
    onChoose: (choice: ConflictChoice) => void;
    onApply: () => void;
    onReload: () => void;
    onCancel: () => void;
  };

  let {
    open,
    conflict,
    choice,
    busy,
    errorText,
    onChoose,
    onApply,
    onReload,
    onCancel
  }: Props = $props();

  const copy = getConflictDialogCopy();
  const revisionShort = $derived(conflict ? conflict.revision.slice(0, 6) : '');
  const bothFields = $derived(conflict?.fields.filter((field) => field.category === 'both') ?? []);
  const mineOnlyFields = $derived(conflict?.fields.filter((field) => field.category === 'mine-only') ?? []);
  const theirsOnlyFields = $derived(conflict?.fields.filter((field) => field.category === 'theirs-only') ?? []);

  let panelEl = $state<HTMLElement | null>(null);
  let closeButtonEl = $state<HTMLButtonElement | null>(null);

  const requestClose = () => {
    if (busy) return;
    onCancel();
  };

  const dialogFocus = createModalDialogFocusController({
    getDialog: () => panelEl,
    getInitialFocus: () => closeButtonEl,
    onClose: requestClose
  });

  export const captureReturnFocus = (trigger?: Element | null) => {
    dialogFocus.captureReturnFocus(trigger);
  };

  export const restoreFocus = () => {
    dialogFocus.restoreFocus();
  };

  $effect(() => {
    if (!open) return;
    void tick().then(() => dialogFocus.focusInitial());
    document.addEventListener('keydown', dialogFocus.handleKeydown);
    return () => {
      document.removeEventListener('keydown', dialogFocus.handleKeydown);
    };
  });

  $effect(() => {
    const panel = panelEl;
    if (!open || !panel) return;
    return bindModalScrollLock(panel);
  });

  $effect(() => {
    const panel = panelEl;
    if (!open || !panel) return;
    return bindModalBackgroundInert(panel);
  });
</script>

{#if open && conflict}
  <div class="admin-modal admin-editor-conflict-dialog" role="presentation">
    <button
      class="admin-modal__backdrop"
      type="button"
      tabindex="-1"
      aria-hidden="true"
      aria-label="关闭冲突对话框"
      onclick={requestClose}
    ></button>
    <div
      bind:this={panelEl}
      class="admin-modal__panel admin-editor-conflict-dialog__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-editor-conflict-dialog-title"
      data-admin-conflict-dialog
      tabindex="-1"
    >
      <header class="admin-modal__head">
        <h3 class="admin-modal__title" id="admin-editor-conflict-dialog-title">{copy.title}</h3>
        <button
          bind:this={closeButtonEl}
          class="admin-btn admin-btn--ghost admin-btn--compact admin-btn--icon"
          type="button"
          aria-label="关闭冲突对话框"
          disabled={busy}
          onclick={requestClose}
        >
          <AdminEditorIcon name="close" size={16} strokeWidth={2} />
        </button>
      </header>
      <div class="admin-modal__body admin-editor-conflict-dialog__body">
        <p class="admin-editor-conflict-dialog__copy">{copy.intro(revisionShort)}</p>
        {#if conflict.publishStateNotice !== 'none'}
          <p class="admin-editor-conflict-dialog__notice" role="note" data-admin-conflict-publish-notice>
            {copy.publishStateNotice(conflict.publishStateNotice)}
          </p>
        {/if}

        {#if bothFields.length > 0}
          <fieldset class="admin-editor-conflict-dialog__fieldset" data-admin-conflict-both>
            <legend>{copy.bothSectionTitle}（{bothFields.length}）</legend>
            <ul class="admin-editor-conflict-dialog__field-list">
              {#each bothFields as field (field.key)}
                <li class="admin-editor-conflict-dialog__field">
                  <span class="admin-editor-conflict-dialog__field-label">{field.label}</span>
                  <span class="admin-editor-conflict-dialog__field-value">基线 {field.baseText || '空'}</span>
                  <span class="admin-editor-conflict-dialog__field-value">我的 {field.mineText || '空'}</span>
                  <span class="admin-editor-conflict-dialog__field-value">磁盘 {field.theirsText || '空'}</span>
                </li>
              {/each}
            </ul>
          </fieldset>
        {/if}

        <fieldset class="admin-editor-conflict-dialog__fieldset" data-admin-conflict-choice>
          <legend>整体二选一</legend>
          <label class="admin-editor-conflict-dialog__option">
            <input
              type="radio"
              name="admin-conflict-choice"
              value="mine"
              checked={choice === 'mine'}
              disabled={busy}
              onchange={() => onChoose('mine')}
            />
            <span>{copy.keepMineLabel}：{copy.keepMineHint}</span>
          </label>
          <label class="admin-editor-conflict-dialog__option">
            <input
              type="radio"
              name="admin-conflict-choice"
              value="theirs"
              checked={choice === 'theirs'}
              disabled={busy}
              onchange={() => onChoose('theirs')}
            />
            <span>{copy.takeTheirsLabel}：{copy.takeTheirsHint}</span>
          </label>
        </fieldset>

        {#if theirsOnlyFields.length > 0}
          <section class="admin-editor-conflict-dialog__section" data-admin-conflict-theirs-only>
            <h4 class="admin-editor-conflict-dialog__section-title">{copy.theirsOnlySectionTitle}</h4>
            <ul class="admin-editor-conflict-dialog__field-list">
              {#each theirsOnlyFields as field (field.key)}
                <li class="admin-editor-conflict-dialog__field">
                  <span class="admin-editor-conflict-dialog__field-label">{field.label}</span>
                  <span class="admin-editor-conflict-dialog__field-value">{field.baseText || '空'} → {field.theirsText || '空'}</span>
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        {#if mineOnlyFields.length > 0}
          <section class="admin-editor-conflict-dialog__section" data-admin-conflict-mine-only>
            <h4 class="admin-editor-conflict-dialog__section-title">{copy.mineOnlySectionTitle}</h4>
            <ul class="admin-editor-conflict-dialog__field-list">
              {#each mineOnlyFields as field (field.key)}
                <li class="admin-editor-conflict-dialog__field">
                  <span class="admin-editor-conflict-dialog__field-label">{field.label}</span>
                  <span class="admin-editor-conflict-dialog__field-value">{field.mineText || '空'}</span>
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        {#if conflict.body && conflict.body.category !== 'same'}
          <section class="admin-editor-conflict-dialog__section" data-admin-conflict-body>
            <h4 class="admin-editor-conflict-dialog__section-title">{copy.bodySectionTitle}</h4>
            <p class="admin-editor-conflict-dialog__copy">
              我的 {conflict.body.mineLines} 行 / {conflict.body.mineChars} 字 ·
              磁盘 {conflict.body.theirsLines} 行 / {conflict.body.theirsChars} 字
            </p>
          </section>
        {/if}

        {#if errorText}
          <p class="admin-editor-conflict-dialog__error" role="alert" data-admin-conflict-error>{errorText}</p>
        {/if}
      </div>
      <footer class="admin-modal__actions">
        <button class="admin-btn admin-btn--ghost admin-btn--compact" type="button" disabled={busy} onclick={requestClose}>
          取消
        </button>
        <button
          class="admin-btn admin-btn--secondary admin-btn--compact"
          type="button"
          data-admin-conflict-reload
          disabled={busy}
          onclick={onReload}
        >
          {copy.reloadLabel}
        </button>
        <button
          class="admin-btn admin-btn--primary admin-btn--compact"
          type="button"
          data-admin-conflict-apply
          disabled={busy}
          onclick={onApply}
        >
          {copy.applyLabel}
        </button>
      </footer>
    </div>
  </div>
{/if}
