<script lang="ts">
import {
  formatTimeFieldText,
  getSiteNowTimeText,
  getTimeFieldQuickActions,
  parseTimeFieldText,
  stepTimeFieldText,
  TIME_FIELD_STEP_MINUTES
} from '../../../../lib/admin-console/date-field';
import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';

/**
 * 自建时间控件：`HH:mm` 文本 + 5 分钟步进 + 快捷项（现在 / 清空）。
 *
 * 不渲染原生 `<input type="time">`：原生控件在不同浏览器里是滚轮 / 分钟步进两种行为，
 * 且无法一键「现在」；这里把步进与快捷项做成显式按钮，键盘也能完成（↑/↓ 步进）。
 */
type Props = {
  id: string;
  /** `HH:mm`；空串 = 未选（只写日期）。 */
  value: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  /** 时间变化后的回调（父组件据此重组成完整时间文本）。 */
  onChange?: (next: string) => void;
  onDirty?: () => void;
};

let {
  id,
  value = $bindable(''),
  disabled = false,
  invalid = false,
  describedBy,
  onChange = () => {},
  onDirty
}: Props = $props();

let text = $state(value);
let invalidText = $state(false);
let menuOpen = $state(false);
let menuButtonEl = $state<HTMLButtonElement | null>(null);
let menuEl = $state<HTMLDivElement | null>(null);
let menuStyle = $state('top: 0; left: 0;');

const menuId = $derived(`${id}-quick`);

$effect(() => {
  if (value === text) return;
  text = value;
  invalidText = false;
});

const commit = (next: string) => {
  if (next === value) return;
  value = next;
  onChange(next);
  onDirty?.();
};

const commitText = () => {
  const trimmed = text.trim();
  if (!trimmed) {
    invalidText = false;
    commit('');
    return;
  }
  const minutes = parseTimeFieldText(trimmed);
  if (minutes === null) {
    // 非法写法不写回：保留上一个有效值，并明确告诉作者这行没有生效。
    invalidText = true;
    return;
  }
  invalidText = false;
  const normalized = formatTimeFieldText(minutes);
  text = normalized;
  commit(normalized);
};

const step = (deltaMinutes: number) => {
  const next = stepTimeFieldText(text.trim() ? (parseTimeFieldText(text) === null ? '' : text) : '', deltaMinutes);
  text = next;
  invalidText = false;
  commit(next);
};

const applyQuickAction = (action: 'today' | 'now' | 'clear') => {
  if (action === 'clear') {
    text = '';
    invalidText = false;
    commit('');
  } else {
    const now = getSiteNowTimeText();
    text = now;
    invalidText = false;
    commit(now);
  }
  menuOpen = false;
};

const openMenu = () => {
  if (disabled) return;
  const rect = menuButtonEl?.getBoundingClientRect();
  if (rect) {
    menuStyle = `top: ${Math.round(rect.bottom + 4)}px; left: ${Math.round(Math.max(8, rect.left - 96))}px;`;
  }
  menuOpen = true;
};

const handleInput = (event: Event & { currentTarget: HTMLInputElement }) => {
  text = event.currentTarget.value;
  invalidText = false;
};

const handleKeydown = (event: KeyboardEvent) => {
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    step(TIME_FIELD_STEP_MINUTES);
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    step(-TIME_FIELD_STEP_MINUTES);
    return;
  }
  if (event.key === 'Escape' && menuOpen) {
    event.preventDefault();
    menuOpen = false;
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    commitText();
  }
};

const handleDocumentPointerDown = (event: PointerEvent) => {
  if (!menuOpen) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (menuEl?.contains(target) || menuButtonEl?.contains(target)) return;
  menuOpen = false;
};

$effect(() => {
  if (!menuOpen) return;
  document.addEventListener('pointerdown', handleDocumentPointerDown, true);
  return () => document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
});
</script>

<div class="admin-time-field">
  <div class="admin-time-field__stepper">
    <button
      class="admin-time-field__step"
      type="button"
      aria-label={`减 ${TIME_FIELD_STEP_MINUTES} 分钟`}
      {disabled}
      onclick={() => step(-TIME_FIELD_STEP_MINUTES)}
    >
      <AdminEditorIcon name="minus" size={12} strokeWidth={2.4} />
    </button>
    <input
      {id}
      class="admin-time-field__input"
      type="text"
      inputmode="numeric"
      autocomplete="off"
      spellcheck="false"
      placeholder="HH:mm"
      aria-label="时间（可留空）"
      aria-invalid={invalid || invalidText ? 'true' : undefined}
      aria-describedby={describedBy}
      data-invalid={invalidText ? 'true' : undefined}
      {disabled}
      value={text}
      oninput={handleInput}
      onchange={commitText}
      onblur={commitText}
      onkeydown={handleKeydown}
    />
    <button
      class="admin-time-field__step"
      type="button"
      aria-label={`加 ${TIME_FIELD_STEP_MINUTES} 分钟`}
      {disabled}
      onclick={() => step(TIME_FIELD_STEP_MINUTES)}
    >
      <AdminEditorIcon name="plus" size={12} strokeWidth={2.4} />
    </button>
    <button
      bind:this={menuButtonEl}
      class="admin-time-field__step"
      type="button"
      aria-label="时间快捷项"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      aria-controls={menuOpen ? menuId : undefined}
      {disabled}
      onclick={() => (menuOpen ? (menuOpen = false) : openMenu())}
    >
      <AdminEditorIcon name="clock-3" size={12} strokeWidth={2} />
    </button>
  </div>
</div>

{#if menuOpen}
  <div
    bind:this={menuEl}
    id={menuId}
    class="admin-time-field__popover"
    role="menu"
    aria-label="时间快捷项"
    style={menuStyle}
  >
    <div class="admin-time-field__actions">
      {#each getTimeFieldQuickActions() as action (action.id)}
        <button
          class="admin-time-field__action"
          type="button"
          role="menuitem"
          onclick={() => applyQuickAction(action.id)}
        >
          {action.label}
        </button>
      {/each}
    </div>
  </div>
{/if}
