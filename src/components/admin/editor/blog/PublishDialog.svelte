<script lang="ts">
  import { tick } from 'svelte';
  import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';
  import { createModalDialogFocusController } from '../../../../scripts/admin-console/modal-dialog-focus';
  import { bindModalScrollLock } from '../../../../scripts/admin-console/modal-scroll-binding';
  import { bindModalBackgroundInert } from '../../../../scripts/admin-console/modal-background-inert';
  import type {
    PublishChecklistActionId,
    PublishChecklistItem,
    PublishedAtMode,
    PublishableCollectionKey,
    PublishIntent
  } from '../../../../lib/admin-console/content-publish-checklist';
  import {
    getPublishDialogCopy,
    hasPublishBlocker,
    getPublishBlockerCount
  } from '../../../../lib/admin-console/content-publish-checklist';

  type Props = {
    open: boolean;
    collection: PublishableCollectionKey;
    intent: PublishIntent;
    publicHref: string;
    dateText: string;
    /** 已设置 publishedAt 时不显示时间口径选项。 */
    publishedAtText: string;
    nowText: string;
    publishedAtMode: PublishedAtMode;
    checklist: readonly PublishChecklistItem[];
    busy: boolean;
    errorText: string;
    onSelectPublishedAtMode: (mode: PublishedAtMode) => void;
    onChecklistAction: (action: PublishChecklistActionId) => void;
    onConfirm: () => void;
    onCancel: () => void;
  };

  let {
    open,
    collection,
    intent,
    publicHref,
    dateText,
    publishedAtText,
    nowText,
    publishedAtMode,
    checklist,
    busy,
    errorText,
    onSelectPublishedAtMode,
    onChecklistAction,
    onConfirm,
    onCancel
  }: Props = $props();

  const copy = $derived(getPublishDialogCopy(collection, intent));
  const isPublish = $derived(intent === 'publish');
  const blocked = $derived(isPublish && hasPublishBlocker(checklist));
  const blockerCount = $derived(getPublishBlockerCount(checklist));
  const hasPublishedAt = $derived(publishedAtText.trim().length > 0);
  const publicPath = $derived(publicHref);

  let panelEl = $state<HTMLElement | null>(null);
  let confirmButtonEl = $state<HTMLButtonElement | null>(null);
  let closeButtonEl = $state<HTMLButtonElement | null>(null);

  const requestClose = () => {
    if (busy) return;
    onCancel();
  };

  const initialFocus = (): HTMLElement | null =>
    // 破坏性操作（转草稿）把初始焦点给「取消」，发布给主按钮。
    isPublish ? confirmButtonEl ?? closeButtonEl : closeButtonEl;

  const dialogFocus = createModalDialogFocusController({
    getDialog: () => panelEl,
    getInitialFocus: initialFocus,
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

{#if open}
  <div class="admin-modal admin-editor-publish-dialog" role="presentation">
    <button
      class="admin-modal__backdrop"
      type="button"
      tabindex="-1"
      aria-hidden="true"
      aria-label={copy.cancelLabel}
      onclick={requestClose}
    ></button>
    <div
      bind:this={panelEl}
      class="admin-modal__panel admin-editor-publish-dialog__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-editor-publish-dialog-title"
      data-admin-publish-dialog={intent}
      tabindex="-1"
    >
      <header class="admin-modal__head">
        <h3 class="admin-modal__title" id="admin-editor-publish-dialog-title">{copy.title}</h3>
        <button
          bind:this={closeButtonEl}
          class="admin-btn admin-btn--ghost admin-btn--compact admin-btn--icon"
          type="button"
          aria-label={copy.cancelLabel}
          disabled={busy}
          onclick={requestClose}
        >
          <AdminEditorIcon name="close" size={16} strokeWidth={2} />
        </button>
      </header>
      <div class="admin-modal__body admin-editor-publish-dialog__body">
        <dl class="admin-editor-publish-dialog__summary">
          <div>
            <dt>公开地址</dt>
            <dd><code data-admin-publish-public-path>{publicPath}</code></dd>
          </div>
          <div>
            <dt>状态</dt>
            <dd>
              {#if isPublish}
                草稿 → 已发布
              {:else}
                已发布 → 草稿
              {/if}
            </dd>
          </div>
          {#if isPublish && dateText}
            <div>
              <dt>发布日期</dt>
              <dd>{dateText}</dd>
            </div>
          {/if}
        </dl>

        {#if isPublish && !hasPublishedAt}
          <fieldset class="admin-editor-publish-dialog__fieldset">
            <legend>{copy.publishedAtLegend}</legend>
            <label class="admin-editor-publish-dialog__option">
              <input
                type="radio"
                name="admin-publish-published-at-mode"
                value="keep"
                checked={publishedAtMode === 'keep'}
                disabled={busy}
                onchange={() => onSelectPublishedAtMode('keep')}
              />
              <span>{copy.publishedAtKeepLabel(dateText)}</span>
            </label>
            <label class="admin-editor-publish-dialog__option">
              <input
                type="radio"
                name="admin-publish-published-at-mode"
                value="now"
                checked={publishedAtMode === 'now'}
                disabled={busy}
                onchange={() => onSelectPublishedAtMode('now')}
              />
              <span>{copy.publishedAtNowLabel(nowText)}</span>
            </label>
          </fieldset>
        {:else if isPublish && hasPublishedAt}
          <p class="admin-editor-publish-dialog__copy">已设置公开时间：{publishedAtText}（保持不变）</p>
        {:else}
          <p class="admin-editor-publish-dialog__copy">{copy.unpublishNotice(publicPath)}</p>
        {/if}

        {#if isPublish}
          <section class="admin-editor-publish-dialog__checklist" aria-label={copy.checklistTitle}>
            <h4 class="admin-editor-publish-dialog__checklist-title">
              {copy.checklistTitle}
              {blockerCount > 0 ? `（${blockerCount} 条阻断）` : `（${checklist.length} 条提醒）`}
            </h4>
            {#if checklist.length === 0}
              <p class="admin-editor-publish-dialog__copy">{copy.emptyChecklistText}</p>
            {:else}
              <ul class="admin-editor-publish-dialog__checklist-list">
                {#each checklist as item (item.id)}
                  <li class="admin-editor-publish-dialog__checklist-item" data-level={item.level}>
                    <span class="admin-editor-publish-dialog__checklist-text">{item.text}</span>
                    {#if item.action}
                      {@const action = item.action}
                      <button
                        class="admin-btn admin-btn--ghost admin-btn--compact"
                        type="button"
                        onclick={() => onChecklistAction(action.id)}
                      >
                        {action.label}
                      </button>
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
        {/if}

        {#if errorText}
          <p class="admin-editor-publish-dialog__error" role="alert" data-admin-publish-error>{errorText}</p>
        {/if}

        <ul class="admin-editor-publish-dialog__footnote">
          {#each copy.footnote as line}
            <li>{line}</li>
          {/each}
        </ul>
      </div>
      <footer class="admin-modal__actions">
        <button class="admin-btn admin-btn--ghost admin-btn--compact" type="button" disabled={busy} onclick={requestClose}>
          {copy.cancelLabel}
        </button>
        <button
          bind:this={confirmButtonEl}
          class="admin-btn {isPublish ? 'admin-btn--primary' : 'admin-btn--danger'} admin-btn--compact"
          type="button"
          data-admin-publish-confirm
          disabled={busy || blocked}
          title={blocked ? '有阻断项，先按清单修正' : undefined}
          onclick={onConfirm}
        >
          {copy.confirmLabel}
        </button>
      </footer>
    </div>
  </div>
{/if}
