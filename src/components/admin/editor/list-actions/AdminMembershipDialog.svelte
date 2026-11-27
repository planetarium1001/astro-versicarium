<script lang="ts">
import {
  ADMIN_CONTENT_MEMBERSHIP_COPY,
  getAdminContentMembershipAvailability,
  readAdminContentMembershipState,
  type AdminContentMembershipDialogController,
  type AdminContentMembershipDialogOutcome,
  type AdminContentMembershipDialogState,
  type AdminContentMembershipSelection,
  type AdminContentMembershipSeriesSelection,
  type AdminContentMembershipVersionGroupSelection
} from '../../../../lib/admin-console/content-membership';
import type {
  AdminContentSeriesOption,
  AdminVersionGroupOption
} from '../../../../lib/admin-console/content-series-options';
import { getAdminVersionGroupOptionMeta } from '../../../../lib/admin-console/content-series-options';
import { createModalDialogFocusController } from '../../../../scripts/admin-console/modal-dialog-focus';
import { bindModalScrollLock } from '../../../../scripts/admin-console/modal-scroll-binding';
import { bindModalBackgroundInert } from '../../../../scripts/admin-console/modal-background-inert';
import AdminSeriesPicker from '../frontmatter/AdminSeriesPicker.svelte';
import AdminCombobox from '../frontmatter/AdminCombobox.svelte';
import type { ComboboxItem } from '../frontmatter/combobox-keyboard';

/**
 * 行内「更多 → 归属…」弹窗（单元 05 / ac-23）。
 *
 * 六项动作按集合与当前状态显隐：
 * - 内容系列：加入（combobox 里可选已有系列或「＋ 新建系列…」）/ 移出；
 * - 版本组：加入（combobox）/ 移出；
 * - 新建版本、置顶 / 取消置顶：按钮，各自走既有端点。
 *
 * 写盘逻辑全在 `content-membership.ts`（纯函数 + 可注入 fetch 的提交），
 * 本组件只暂存选择、调用注入的回调、显示中文结果。
 * 弹窗实例由 `membership-bind.ts` mount 一次并长期保留：关闭再打开同一行时
 * 未提交的选择仍然在（`open()` 只在换了条目时重置草稿）。
 */
type Props = {
  onController: (controller: AdminContentMembershipDialogController) => void;
  onApply: (selection: AdminContentMembershipSelection) => Promise<AdminContentMembershipDialogOutcome>;
  onCreateVersion: () => Promise<AdminContentMembershipDialogOutcome>;
  onTogglePin: () => Promise<AdminContentMembershipDialogOutcome>;
};

let { onController, onApply, onCreateVersion, onTogglePin }: Props = $props();

type Message = { state: 'idle' | 'ok' | 'error'; text: string };

let open = $state(false);
let busy = $state(false);
let message = $state<Message>({ state: 'idle', text: '' });
let panelEl = $state<HTMLElement | null>(null);

let collection = $state<'blog' | 'projects'>('blog');
let entryId = $state('');
let title = $state('');
let revision = $state('');
let values = $state<Record<string, unknown>>({});
let seriesOptions = $state<readonly AdminContentSeriesOption[]>([]);
let versionGroupOptions = $state<readonly AdminVersionGroupOption[]>([]);
let pinAvailable = $state(false);
let pinned = $state(false);

let seriesDraft = $state({ series: '', seriesName: '', seriesOrder: '' });
let versionGroupDraft = $state('');

const currentState = $derived(readAdminContentMembershipState(values));
const isBlog = $derived(collection === 'blog');

const availability = $derived(getAdminContentMembershipAvailability({
  collection,
  values,
  seriesOptions,
  versionGroupOptions,
  pinAvailable
}));

const seriesSelection = $derived.by((): AdminContentMembershipSeriesSelection => {
  const next = seriesDraft.series.trim();
  if (next === currentState.series) return { kind: 'keep' };
  if (!next) return { kind: 'leave' };
  if (seriesOptions.some((option) => option.slug === next)) return { kind: 'join', slug: next };
  return { kind: 'create', name: seriesDraft.seriesName.trim() || next };
});

const versionGroupSelection = $derived.by((): AdminContentMembershipVersionGroupSelection => {
  const next = versionGroupDraft.trim();
  if (next === currentState.versionGroup) return { kind: 'keep' };
  if (!next) return { kind: 'leave' };
  return { kind: 'join', slug: next };
});

const dirty = $derived(
  seriesSelection.kind !== 'keep' || versionGroupSelection.kind !== 'keep'
);

const versionGroupItems = $derived<ComboboxItem[]>(
  versionGroupOptions.map((option) => ({
    value: option.slug,
    label: option.slug,
    meta: getAdminVersionGroupOptionMeta(option),
    keywords: option.slug
  }))
);

const seriesOrderLabel = $derived(
  seriesDraft.seriesOrder ? `系列次序：${seriesDraft.seriesOrder}` : '系列次序：留空（排在系列末尾）'
);

const pendingSummary = $derived.by((): string => {
  const parts: string[] = [];
  if (seriesSelection.kind === 'leave') parts.push('移出内容系列');
  if (seriesSelection.kind === 'join') parts.push(`加入内容系列「${seriesSelection.slug}」`);
  if (seriesSelection.kind === 'create') parts.push(`新建内容系列「${seriesSelection.name}」`);
  if (versionGroupSelection.kind === 'leave') parts.push('移出版本组');
  if (versionGroupSelection.kind === 'join') parts.push(`加入版本组「${versionGroupSelection.slug}」`);
  return parts.join('；');
});

const resetDrafts = (nextValues: Readonly<Record<string, unknown>>): void => {
  const current = readAdminContentMembershipState(nextValues);
  seriesDraft = {
    series: current.series,
    seriesName: current.seriesName,
    seriesOrder: current.seriesOrder
  };
  versionGroupDraft = current.versionGroup;
};

const closeDialog = (): void => {
  open = false;
  dialogFocus.restoreFocus();
};

const dialogFocus = createModalDialogFocusController({
  getDialog: () => panelEl,
  getInitialFocus: () => panelEl?.querySelector<HTMLElement>('[data-membership-submit]') ?? null,
  onClose: closeDialog
});

const openDialog = (next: AdminContentMembershipDialogState): void => {
  const sameEntry = next.entryId === entryId && next.collection === collection;
  collection = next.collection;
  entryId = next.entryId;
  title = next.title;
  revision = next.revision;
  values = { ...next.values };
  seriesOptions = next.seriesOptions;
  versionGroupOptions = next.versionGroupOptions;
  pinAvailable = next.pinAvailable;
  pinned = next.pinned;
  // 同一个条目重新打开：保留未提交的选择（「关闭不丢未提交选择」）；换了条目才重置。
  if (!sameEntry) resetDrafts(values);
  message = { state: 'idle', text: '' };
  busy = false;
  open = true;
  // 触发按钮是打开时的焦点：关闭后把焦点还回去（弹窗只挂载一次，靠这里记录）。
  dialogFocus.captureReturnFocus();
};

$effect(() => {
  onController({ open: openDialog, close: closeDialog });
});

$effect(() => {
  if (!open) return;
  dialogFocus.focusInitial();
  document.addEventListener('keydown', dialogFocus.handleKeydown);
  return () => {
    document.removeEventListener('keydown', dialogFocus.handleKeydown);
  };
});

$effect(() => {
  if (!open) return;
  const panel = panelEl;
  if (!panel) return;
  return bindModalScrollLock(panel);
});

$effect(() => {
  if (!open) return;
  const panel = panelEl;
  if (!panel) return;
  return bindModalBackgroundInert(panel);
});

const applyOutcome = (outcome: AdminContentMembershipDialogOutcome): void => {
  if (!outcome.ok) {
    message = { state: 'error', text: outcome.message };
    return;
  }
  message = { state: 'ok', text: outcome.message };
  if (typeof outcome.pinned === 'boolean') pinned = outcome.pinned;
  if (outcome.nextValues) {
    values = { ...outcome.nextValues };
    resetDrafts(values);
  }
};

const submit = async (): Promise<void> => {
  if (busy || !dirty) return;
  busy = true;
  message = { state: 'idle', text: '' };
  try {
    const outcome = await onApply({
      series: seriesSelection,
      versionGroup: versionGroupSelection
    });
    applyOutcome(outcome);
  } catch {
    message = { state: 'error', text: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
  } finally {
    busy = false;
  }
};

const togglePin = async (): Promise<void> => {
  if (busy) return;
  busy = true;
  message = { state: 'idle', text: '' };
  try {
    applyOutcome(await onTogglePin());
  } catch {
    message = { state: 'error', text: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
  } finally {
    busy = false;
  }
};

const createVersion = async (): Promise<void> => {
  if (busy) return;
  busy = true;
  message = { state: 'idle', text: '' };
  try {
    applyOutcome(await onCreateVersion());
  } catch {
    message = { state: 'error', text: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
  } finally {
    busy = false;
  }
};

const clearSeries = (): void => {
  seriesDraft = { series: '', seriesName: '', seriesOrder: '' };
};

const clearVersionGroup = (): void => {
  versionGroupDraft = '';
};
</script>

{#if open}
  <div
    class="admin-modal admin-membership-dialog"
    role="presentation"
    data-membership-dialog={collection}
  >
    <button
      class="admin-modal__backdrop"
      type="button"
      tabindex="-1"
      aria-hidden="true"
      aria-label="关闭归属快捷操作"
      onclick={closeDialog}
    ></button>
    <div
      bind:this={panelEl}
      class="admin-modal__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-membership-title"
      tabindex="-1"
      data-membership-entry-id={entryId}
    >
      <header class="admin-modal__head">
        <div class="admin-editor-frontmatter-popover__title-wrap">
          <div class="admin-editor-frontmatter-popover__title-copy">
            <h3 id="admin-membership-title" class="admin-modal__title admin-content-section-title">
              {ADMIN_CONTENT_MEMBERSHIP_COPY.dialogLabel}
            </h3>
            <span class="admin-editor-frontmatter-popover__source-path">{title}</span>
          </div>
        </div>
        <button
          class="admin-btn admin-btn--ghost admin-btn--compact admin-btn--icon"
          type="button"
          aria-label="关闭归属快捷操作"
          onclick={closeDialog}
        >
          关闭
        </button>
      </header>

      <div class="admin-modal__body">
        <p class="admin-frontmatter-group__hint">{ADMIN_CONTENT_MEMBERSHIP_COPY.dialogHint}</p>

        {#if !isBlog}
          <p class="admin-modal__feedback" data-membership-project-note>
            {ADMIN_CONTENT_MEMBERSHIP_COPY.projectUnsupported}
          </p>
        {:else}
          <section class="admin-frontmatter-grid" data-membership-series>
            <div class="admin-field admin-content-editor__field admin-field--span-2">
              <span class="admin-field__label">{ADMIN_CONTENT_MEMBERSHIP_COPY.seriesSection}</span>
              <p class="admin-frontmatter-group__hint">
                {currentState.series
                  ? ADMIN_CONTENT_MEMBERSHIP_COPY.seriesCurrent(
                    currentState.seriesName || currentState.series
                  )
                  : ADMIN_CONTENT_MEMBERSHIP_COPY.seriesNone}
              </p>
              <AdminSeriesPicker
                id="admin-membership-series"
                options={seriesOptions}
                series={seriesDraft.series}
                seriesName={seriesDraft.seriesName}
                seriesOrder={seriesDraft.seriesOrder}
                disabled={busy}
                onChange={(patch: { series: string; seriesName: string; seriesOrder: string }) => {
                  seriesDraft = patch;
                }}
              />
              <p class="admin-frontmatter-group__hint">{seriesOrderLabel}</p>
              <div class="admin-combobox__create-actions">
                <button
                  class="admin-btn admin-btn--ghost admin-btn--compact"
                  type="button"
                  data-membership-leave-series
                  disabled={busy || !availability.leaveSeries}
                  title={availability.reasons.leaveSeries ?? undefined}
                  onclick={clearSeries}
                >
                  {ADMIN_CONTENT_MEMBERSHIP_COPY.leaveSeries}
                </button>
              </div>
            </div>
          </section>

          <section class="admin-frontmatter-grid" data-membership-version-group>
            <div class="admin-field admin-content-editor__field admin-field--span-2">
              <span class="admin-field__label">{ADMIN_CONTENT_MEMBERSHIP_COPY.versionGroupSection}</span>
              <p class="admin-frontmatter-group__hint">
                {currentState.versionGroup
                  ? ADMIN_CONTENT_MEMBERSHIP_COPY.versionGroupCurrent(currentState.versionGroup)
                  : ADMIN_CONTENT_MEMBERSHIP_COPY.versionGroupNone}
              </p>
              <AdminCombobox
                id="admin-membership-version-group"
                label={ADMIN_CONTENT_MEMBERSHIP_COPY.versionGroupSection}
                items={versionGroupItems}
                value={versionGroupDraft}
                disabled={busy || !availability.joinVersionGroup}
                placeholder={availability.joinVersionGroup ? '搜索或选择版本组' : '还没有可选的版本组'}
                emptyText="没有匹配的版本组"
                onChange={(next: string) => {
                  versionGroupDraft = next;
                }}
              />
              <div class="admin-combobox__create-actions">
                <button
                  class="admin-btn admin-btn--ghost admin-btn--compact"
                  type="button"
                  data-membership-leave-version-group
                  disabled={busy || !availability.leaveVersionGroup}
                  title={availability.reasons.leaveVersionGroup ?? undefined}
                  onclick={clearVersionGroup}
                >
                  {ADMIN_CONTENT_MEMBERSHIP_COPY.leaveVersionGroup}
                </button>
              </div>
            </div>
          </section>
        {/if}

        <section class="admin-frontmatter-grid" data-membership-actions>
          <div class="admin-field admin-content-editor__field admin-field--span-2">
            <span class="admin-field__label">其他动作</span>
            <div class="admin-combobox__create-actions">
              <button
                class="admin-btn admin-btn--ghost admin-btn--compact"
                type="button"
                data-membership-create-version
                disabled={busy || !availability.createVersion}
                title={availability.reasons.createVersion ?? ADMIN_CONTENT_MEMBERSHIP_COPY.createVersionHint}
                onclick={() => void createVersion()}
              >
                {ADMIN_CONTENT_MEMBERSHIP_COPY.createVersion}
              </button>
              <button
                class="admin-btn admin-btn--ghost admin-btn--compact"
                type="button"
                data-membership-pin
                aria-pressed={pinned ? 'true' : 'false'}
                data-pinned={pinned ? 'true' : 'false'}
                disabled={busy || !availability.pin}
                title={availability.reasons.pin ?? undefined}
                onclick={() => void togglePin()}
              >
                {pinned ? ADMIN_CONTENT_MEMBERSHIP_COPY.unpin : ADMIN_CONTENT_MEMBERSHIP_COPY.pin}
              </button>
            </div>
            <p class="admin-frontmatter-group__hint">{ADMIN_CONTENT_MEMBERSHIP_COPY.createVersionHint}</p>
          </div>
        </section>

        {#if message.state !== 'idle' && message.text}
          <div class="admin-modal__feedback" data-membership-message>
            <p
              class:list={['admin-dialog-feedback__alert']}
              role={message.state === 'error' ? 'alert' : 'status'}
              data-membership-message-state={message.state}
            >
              {message.text}
            </p>
          </div>
        {/if}

        {#if dirty}
          <p class="admin-frontmatter-group__hint" data-membership-pending>{pendingSummary}</p>
        {/if}
        <p class="admin-frontmatter-group__hint">{ADMIN_CONTENT_MEMBERSHIP_COPY.pendingHint}</p>
      </div>

      <footer class="admin-modal__actions">
        <button
          class="admin-btn admin-btn--ghost admin-btn--compact"
          type="button"
          onclick={closeDialog}
          disabled={busy}
        >
          {ADMIN_CONTENT_MEMBERSHIP_COPY.close}
        </button>
        <button
          class="admin-btn admin-btn--primary admin-btn--compact"
          type="button"
          data-membership-submit
          disabled={busy || !dirty || !isBlog}
          onclick={() => void submit()}
        >
          {busy ? '正在保存…' : ADMIN_CONTENT_MEMBERSHIP_COPY.submit}
        </button>
      </footer>
      {#if revision === ''}
        <span class="admin-sr-only" data-membership-missing-revision>缺少条目版本号，保存会被服务端拒绝</span>
      {/if}
    </div>
  </div>
{/if}
