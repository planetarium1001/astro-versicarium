<script lang="ts">
import ChevronRight from '@lucide/svelte/icons/chevron-right';
import {
  addDateFieldMonths,
  buildDateFieldMonthGrid,
  createDateFieldKeyboardState,
  getDateFieldQuickActions,
  getTodayDateText,
  parseDateFieldText,
  reduceDateFieldKey,
  type DateFieldKeyboardState
} from '../../../../lib/admin-console/date-field';
import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';

/**
 * 自建日期控件：按钮触发 + `position: fixed` 月历 popover（按锚点 rect 定位）。
 *
 * 为什么不直接用 `<input type="date">`：外观与键盘行为不可控，无法把「站点时区的今天」
 * 表达清楚，也无法和自建时间控件共用一套 popover 定位。所有日期算术与键盘归约在
 * `date-field.ts` 里，这里只做 DOM 与焦点。
 */
type Props = {
  id: string;
  /** `YYYY-MM-DD`；空串 = 未选。 */
  value: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  placeholder?: string;
  /** 选中 / 清空后的回调（父组件据此重组成完整时间文本）。 */
  onChange?: (next: string) => void;
  onDirty?: () => void;
};

let {
  id,
  value = $bindable(''),
  disabled = false,
  invalid = false,
  describedBy,
  placeholder = '选择日期',
  onChange = () => {},
  onDirty
}: Props = $props();

let triggerEl = $state<HTMLButtonElement | null>(null);
let popoverEl = $state<HTMLDivElement | null>(null);
let open = $state(false);
let popoverStyle = $state('top: 0; left: 0;');
let keyboard = $state<DateFieldKeyboardState>(createDateFieldKeyboardState({ open: false }));

const popoverId = $derived(`${id}-popover`);
const grid = $derived(buildDateFieldMonthGrid({
  year: keyboard.viewYear,
  month: keyboard.viewMonth,
  selectedDate: value,
  todayDate: getTodayDateText()
}));
const weekdayLabels = ['一', '二', '三', '四', '五', '六', '日'] as const;

const readRectStyle = () => {
  const rect = triggerEl?.getBoundingClientRect();
  if (!rect) return;
  const viewportHeight = window.innerHeight || 0;
  const popoverHeight = 340;
  const placeAbove = viewportHeight > 0 && rect.bottom + popoverHeight + 8 > viewportHeight;
  const top = placeAbove ? Math.max(8, rect.top - popoverHeight - 4) : rect.bottom + 4;
  const width = Math.max(rect.width, 268);
  const maxLeft = Math.max(8, window.innerWidth - width - 8);
  const left = Math.max(8, Math.min(rect.left, maxLeft));
  popoverStyle = `top: ${Math.round(top)}px; left: ${Math.round(left)}px; width: ${Math.round(width)}px;`;
};

const openPopover = () => {
  if (disabled) return;
  keyboard = createDateFieldKeyboardState({ selectedDate: value, open: true });
  open = true;
  readRectStyle();
  // 等 popover 渲染后把焦点给它：键盘事件集中在容器上，日格不抢 Tab 序。
  void Promise.resolve().then(() => popoverEl?.focus({ preventScroll: true }));
};

const closePopover = () => {
  open = false;
  triggerEl?.focus({ preventScroll: true });
};

const commit = (nextDate: string) => {
  if (nextDate !== value) {
    value = nextDate;
    onChange(nextDate);
    onDirty?.();
  }
  closePopover();
};

const selectDay = (dateText: string) => {
  keyboard = { ...keyboard, focusDate: dateText, selectedDate: dateText };
  commit(dateText);
};

const shiftMonth = (delta: number) => {
  // 保住「日」：31 日换到 2 月时收敛到月末（与键盘 PgUp/PgDn 同一规则）。
  const focusDate = addDateFieldMonths(keyboard.focusDate || getTodayDateText(), delta);
  const parts = parseDateFieldText(focusDate);
  keyboard = {
    ...keyboard,
    focusDate,
    viewYear: parts?.year ?? keyboard.viewYear,
    viewMonth: parts?.month ?? keyboard.viewMonth
  };
};

const handleKeydown = (event: KeyboardEvent) => {
  const result = reduceDateFieldKey({ state: keyboard, key: event.key });
  if (result.handled) event.preventDefault();
  keyboard = result.state;
  if (result.commit) commit(result.commit);
  else if (result.close) closePopover();
};

const applyQuickAction = (action: 'today' | 'now' | 'clear') => {
  if (action === 'clear') {
    commit('');
    return;
  }
  commit(getTodayDateText());
};

const handleFocusOut = (event: FocusEvent) => {
  const next = event.relatedTarget;
  if (next instanceof Node && popoverEl?.contains(next)) return;
  if (next instanceof Node && triggerEl?.contains(next)) return;
  open = false;
};
</script>

<div class="admin-date-field">
  <button
    bind:this={triggerEl}
    {id}
    class="admin-date-field__trigger"
    type="button"
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-controls={open ? popoverId : undefined}
    data-invalid={invalid ? 'true' : undefined}
    aria-describedby={describedBy}
    {disabled}
    onclick={() => (open ? closePopover() : openPopover())}
  >
    <span class="admin-date-field__icon" aria-hidden="true">
      <AdminEditorIcon name="calendar-days" size={14} strokeWidth={1.9} />
    </span>
    <span class="admin-date-field__value" data-empty={value ? undefined : 'true'}>{value || placeholder}</span>
  </button>
</div>

{#if open}
  <div
    bind:this={popoverEl}
    id={popoverId}
    class="admin-date-field__popover"
    role="dialog"
    aria-label="选择日期"
    tabindex="-1"
    style={popoverStyle}
    onkeydown={handleKeydown}
    onfocusout={handleFocusOut}
  >
    <div class="admin-date-field__popover-head">
      <button class="admin-date-field__nav" type="button" aria-label="上一个月" onclick={() => shiftMonth(-1)}>
        <ChevronRight size={13} strokeWidth={2.2} class="admin-date-field__nav-prev" />
      </button>
      <span class="admin-date-field__month-label" aria-live="polite">{grid.label}</span>
      <button class="admin-date-field__nav" type="button" aria-label="下一个月" onclick={() => shiftMonth(1)}>
        <ChevronRight size={13} strokeWidth={2.2} />
      </button>
    </div>

    <div class="admin-date-field__weekdays" aria-hidden="true">
      {#each weekdayLabels as label (label)}
        <span class="admin-date-field__weekday">{label}</span>
      {/each}
    </div>

    {#each grid.weeks as week, weekIndex (weekIndex)}
      <div class="admin-date-field__week">
        {#each week as cell (cell.dateText)}
          <button
            class="admin-date-field__day"
            type="button"
            tabindex="-1"
            aria-pressed={cell.dateText === value}
            aria-label={cell.dateText}
            data-outside={cell.inMonth ? undefined : 'true'}
            data-today={cell.isToday ? 'true' : undefined}
            data-focus={cell.dateText === keyboard.focusDate ? 'true' : undefined}
            onclick={() => selectDay(cell.dateText)}
          >
            {cell.day}
          </button>
        {/each}
      </div>
    {/each}

    <div class="admin-date-field__actions">
      {#each getDateFieldQuickActions() as action (action.id)}
        <button class="admin-date-field__action" type="button" onclick={() => applyQuickAction(action.id)}>
          {action.label}
        </button>
      {/each}
    </div>
  </div>
{/if}
