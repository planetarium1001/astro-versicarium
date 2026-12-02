<script lang="ts">
import ChevronDown from '@lucide/svelte/icons/chevron-down';
import ChevronUp from '@lucide/svelte/icons/chevron-up';
import {
  filterComboboxItems,
  getComboboxItemLabel,
  openComboboxState,
  reduceComboboxKey,
  type ComboboxItem
} from './combobox-keyboard';

/**
 * APG `combobox-autocomplete-list` 选择器（系列 / 版本组 / 项目共用）。
 *
 * 关键契约：DOM 焦点永远在 input 上，高亮项用 `aria-activedescendant` 表达；
 * listbox 用 `position: fixed` 并按输入框 rect 定位 —— 弹窗 body 是 `overflow: auto`，
 * absolute 浮层会被裁切。所有键盘判断在 `combobox-keyboard.ts` 里，可单测。
 */
type Props = {
  id: string;
  label: string;
  items: readonly ComboboxItem[];
  /** 当前已选值（空串 = 未选）。 */
  value: string;
  placeholder?: string;
  /** 无匹配项时的提示。 */
  emptyText?: string;
  /** 输入框下方一行只读提示。 */
  meta?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  /** 传了才显示末项「＋ 新建…」。 */
  createLabel?: string;
  onChange: (value: string) => void;
  onCreateRequest?: () => void;
  onInputText?: (text: string) => void;
};

let {
  id,
  label,
  items,
  value,
  placeholder = '',
  emptyText = '没有匹配项',
  meta = '',
  disabled = false,
  invalid = false,
  describedBy,
  createLabel = '',
  onChange,
  onCreateRequest = () => {},
  onInputText
}: Props = $props();

let wrapperEl = $state<HTMLDivElement | null>(null);
let inputEl = $state<HTMLInputElement | null>(null);
let listboxEl = $state<HTMLUListElement | null>(null);
let open = $state(false);
let query = $state('');
let activeValue = $state<string | null>(null);
let popoverStyle = $state('top: 0; left: 0;');
let composing = false;

const listboxId = $derived(`${id}-listbox`);
const visibleItems = $derived(filterComboboxItems(items, open ? query : ''));

const selectedLabel = $derived(value ? getComboboxItemLabel(items, value) : '');
const activeIndex = $derived(visibleItems.findIndex((item) => item.value === activeValue));
const activeDescendant = $derived(
  activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined
);

// 未打开时输入框显示已选值的 label（用户输入过程中以 query 为准）。
$effect(() => {
  const next = value ? getComboboxItemLabel(items, value) : '';
  if (!open && query !== next) query = next;
});

const readRectStyle = () => {
  const rect = inputEl?.getBoundingClientRect();
  if (!rect) return;
  const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight;
  const maxListHeight = Math.max(160, Math.round(viewportHeight * 0.4));
  const placeAbove = viewportHeight > 0 && rect.bottom + maxListHeight + 8 > viewportHeight;
  const top = placeAbove
    ? Math.max(8, rect.top - maxListHeight - 4)
    : rect.bottom + 4;
  const width = Math.max(rect.width, 220);
  const left = Math.max(8, Math.min(rect.left, (window.innerWidth || rect.left + width) - width - 8));
  popoverStyle = `top: ${Math.round(top)}px; left: ${Math.round(left)}px; width: ${Math.round(width)}px;`;
};

const openList = () => {
  if (disabled) return;
  const next = openComboboxState({ open, query, activeValue, selectedValue: value }, items);
  open = true;
  activeValue = next.activeValue;
  readRectStyle();
};

const closeList = (options: { restore?: boolean } = {}) => {
  open = false;
  activeValue = null;
  if (options.restore === false) return;
  query = selectedLabel;
};

const commitSelection = (nextValue: string) => {
  onChange(nextValue);
  query = getComboboxItemLabel(items, nextValue);
  open = false;
  activeValue = null;
};

// 选项的「激活」：点击与键盘（Enter / 空格）走同一个函数，语义与视觉都只有一套。
const activateOption = (item: ComboboxItem) => {
  if (item.disabled) return;
  commitSelection(item.value);
};

const activateCreate = () => {
  closeList();
  onCreateRequest();
};

const isActivationKey = (key: string) => key === 'Enter' || key === ' ';

// listbox 里的选项不抢焦点（焦点始终在 input，键盘归约在 `combobox-keyboard.ts`），
// 这里的 onkeydown 只为让选项本身具备键盘可达性语义：真被聚焦时 Enter / 空格能激活。
const handleOptionKeydown = (event: KeyboardEvent, item: ComboboxItem) => {
  if (!isActivationKey(event.key)) return;
  event.preventDefault();
  activateOption(item);
};

const handleCreateKeydown = (event: KeyboardEvent) => {
  if (!isActivationKey(event.key)) return;
  event.preventDefault();
  activateCreate();
};

const handleInput = (event: Event & { currentTarget: HTMLInputElement }) => {
  const text = event.currentTarget.value;
  query = text;
  open = true;
  activeValue = filterComboboxItems(items, text)[0]?.value ?? null;
  readRectStyle();
  onInputText?.(text);
};

const handleKeydown = (event: KeyboardEvent) => {
  if (composing) return;
  const result = reduceComboboxKey({
    state: { open, query, activeValue, selectedValue: value },
    key: event.key,
    items
  });

  if (result.handled) event.preventDefault();
  open = result.state.open;
  activeValue = result.state.activeValue;
  if (result.restoreInput) {
    query = selectedLabel;
  } else if (result.state.query !== query) {
    query = result.state.query;
  }
  if (result.commit) onChange(result.commit);
  if (open) readRectStyle();
};

const handleFocus = () => {
  if (disabled) return;
  openList();
};

const handleBlur = () => {
  // 点击选项时 pointerdown 先于 blur；用 setTimeout 让点击有机会落地。
  window.setTimeout(() => {
    if (listboxEl?.contains(document.activeElement)) return;
    closeList();
  }, 0);
};

const handleDocumentPointerDown = (event: PointerEvent) => {
  if (!open) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (wrapperEl?.contains(target) || listboxEl?.contains(target)) return;
  closeList();
};

$effect(() => {
  if (!open) return;
  const handle = () => readRectStyle();
  window.addEventListener('scroll', handle, true);
  window.addEventListener('resize', handle);
  document.addEventListener('pointerdown', handleDocumentPointerDown, true);
  return () => {
    window.removeEventListener('scroll', handle, true);
    window.removeEventListener('resize', handle);
    document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
  };
});

$effect(() => {
  if (open) readRectStyle();
});
</script>

<div class="admin-combobox" bind:this={wrapperEl}>
  <div
    class="admin-combobox__control"
    data-invalid={invalid ? 'true' : undefined}
    data-disabled={disabled ? 'true' : undefined}
  >
    <input
      bind:this={inputEl}
      {id}
      class="admin-combobox__input"
      type="text"
      role="combobox"
      aria-label={label}
      aria-expanded={open}
      aria-controls={listboxId}
      aria-autocomplete="list"
      aria-activedescendant={activeDescendant}
      aria-invalid={invalid ? 'true' : undefined}
      aria-describedby={describedBy}
      autocomplete="off"
      spellcheck="false"
      {placeholder}
      {disabled}
      value={query}
      oninput={handleInput}
      onkeydown={handleKeydown}
      onfocus={handleFocus}
      onblur={handleBlur}
      oncompositionstart={() => { composing = true; }}
      oncompositionend={() => { composing = false; }}
    />
    <button
      class="admin-combobox__toggle"
      type="button"
      tabindex="-1"
      aria-label={open ? `收起${label}选项` : `展开${label}选项`}
      {disabled}
      onpointerdown={(event) => event.preventDefault()}
      onclick={() => { if (open) closeList(); else { openList(); inputEl?.focus(); } }}
    >
      <!-- 关闭态向下 / 展开态向上：右箭头（ChevronRight）读起来像「进入」，与下拉语义相反。
           共享图标表没有 chevron-up/down 条目，所以直引 lucide 图标组件。 -->
      {#if open}
        <ChevronUp size={13} strokeWidth={2} />
      {:else}
        <ChevronDown size={13} strokeWidth={2} />
      {/if}
    </button>
  </div>
  {#if meta}
    <span class="admin-combobox__meta">{meta}</span>
  {/if}
</div>

{#if open}
  <ul
    bind:this={listboxEl}
    id={listboxId}
    class="admin-combobox__listbox"
    role="listbox"
    aria-label={label}
    style={popoverStyle}
  >
    {#each visibleItems as item, index (item.value)}
      <li
        id={`${id}-option-${index}`}
        class="admin-combobox__option"
        role="option"
        aria-selected={item.value === value}
        data-active={item.value === activeValue ? 'true' : undefined}
        data-disabled={item.disabled ? 'true' : undefined}
        onpointerdown={(event) => event.preventDefault()}
        onclick={() => activateOption(item)}
        onkeydown={(event) => handleOptionKeydown(event, item)}
      >
        <span>{item.label}</span>
        {#if item.meta}
          <span class="admin-combobox__option-meta">{item.meta}</span>
        {/if}
      </li>
    {/each}
    {#if visibleItems.length === 0}
      <li class="admin-combobox__empty" role="presentation">{emptyText}</li>
    {/if}
    {#if createLabel}
      <li
        class="admin-combobox__option-create"
        role="option"
        aria-selected="false"
        onpointerdown={(event) => event.preventDefault()}
        onclick={activateCreate}
        onkeydown={handleCreateKeydown}
      >
        {createLabel}
      </li>
    {/if}
  </ul>
{/if}
