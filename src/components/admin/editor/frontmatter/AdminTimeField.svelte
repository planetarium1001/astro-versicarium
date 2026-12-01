<script lang="ts">
import {
  formatTimeFieldText,
  getSiteNowTimeText,
  getTimeFieldQuickActions,
  parseTimeFieldText,
  stepTimeFieldText,
  TIME_FIELD_STEP_MINUTES
} from '../../../../lib/admin-console/date-field';
import { placeAnchoredMenu } from '../../../../lib/admin-console/date-field-position';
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
  /** 外部标签（`<span class="admin-field__label" id=…>`）的 id：用 aria-labelledby 代替 `<label for>`。 */
  labelledBy?: string;
  /** 条目时区（IANA）；空串 = 跟随站点时区。「现在」快捷项按它取时刻。 */
  timeZone?: string;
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
  labelledBy,
  timeZone = '',
  onChange = () => {},
  onDirty
}: Props = $props();

let text = $state(value);
let invalidText = $state(false);
let menuOpen = $state(false);
let menuButtonEl = $state<HTMLButtonElement | null>(null);
let menuEl = $state<HTMLDivElement | null>(null);
let menuStyle = $state('top: 0; left: 0;');
/** 实测菜单尺寸（首次用两枚快捷项的实际尺寸 104×46，渲染后再校准）。 */
let measuredMenuSize = { width: 104, height: 46 };
/** 菜单左边缘相对时钟按钮左边缘的偏移：沿用既有视觉（按钮左侧弹出）。 */
const MENU_INLINE_OFFSET = -96;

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
    const now = getSiteNowTimeText(new Date(), timeZone || undefined);
    text = now;
    invalidText = false;
    commit(now);
  }
  menuOpen = false;
};

/**
 * 按按钮实时矩形放置菜单：算法在 `date-field-position.ts`（纯函数、可单测），
 * 这里只负责量 rect、写样式。两侧都放不下时用返回的 `maxHeight` 收窄。
 */
const applyMenuPlacement = () => {
  const rect = menuButtonEl?.getBoundingClientRect();
  if (!rect) return;
  const placement = placeAnchoredMenu({
    anchor: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
    menu: measuredMenuSize,
    viewport: { width: window.innerWidth || 0, height: window.innerHeight || 0 },
    inlineOffset: MENU_INLINE_OFFSET
  });
  const clampStyle = placement.clamped && placement.maxHeight > 0
    ? ` max-height: ${placement.maxHeight}px; overflow-y: auto;`
    : '';
  menuStyle = `top: ${placement.top}px; left: ${placement.left}px;${clampStyle}`;
};

/** 渲染后校准尺寸；没变就不重排。 */
const measureMenuSize = () => {
  const box = menuEl?.getBoundingClientRect();
  if (!box || box.width <= 0) return;
  const next = { width: Math.round(box.width), height: Math.round(box.height) };
  if (next.width === measuredMenuSize.width && next.height === measuredMenuSize.height) return;
  measuredMenuSize = next;
  applyMenuPlacement();
};

const openMenu = () => {
  if (disabled) return;
  applyMenuPlacement();
  menuOpen = true;
  void Promise.resolve().then(() => measureMenuSize());
};

/*
 * 打开期间跟随锚点：弹窗 body 是内部滚动容器（overflow: auto），
 * 捕获阶段的 scroll 才能收到；resize 覆盖窗口尺寸与缩放变化。
 */
$effect(() => {
  if (!menuOpen) return;
  const handle = () => applyMenuPlacement();
  window.addEventListener('scroll', handle, true);
  window.addEventListener('resize', handle);
  return () => {
    window.removeEventListener('scroll', handle, true);
    window.removeEventListener('resize', handle);
  };
});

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
      aria-label={labelledBy ? undefined : '时间（可留空）'}
      aria-labelledby={labelledBy}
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
