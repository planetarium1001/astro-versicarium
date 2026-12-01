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
import { placeAnchoredPopover } from '../../../../lib/admin-console/date-field-position';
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
  /** 外部标签（`<span class="admin-field__label" id=…>`）的 id：用 aria-labelledby 代替 `<label for>`。 */
  labelledBy?: string;
  /** 条目时区（IANA）；空串 = 跟随站点时区。决定「今天」高亮与快捷项落在哪一天。 */
  timeZone?: string;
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
  labelledBy,
  timeZone = '',
  placeholder = '选择日期',
  onChange = () => {},
  onDirty
}: Props = $props();

let triggerEl = $state<HTMLButtonElement | null>(null);
let popoverEl = $state<HTMLDivElement | null>(null);
let open = $state(false);
let popoverStyle = $state('top: 0; left: 0;');
/**
 * 上一次实测的浮层高度。打开前只有估计值可用，渲染完再量真值重排。
 * 旧实现把高度硬编码成 340，与实测 311（桌面）/347（≤680px，日格 34px）不符：
 * `placeAbove` 分支反推出来的位置会压住触发器上沿。
 */
let measuredPopoverHeight = 0;
const POPOVER_HEIGHT_ESTIMATE = 320;
const POPOVER_MIN_WIDTH = 268;
let keyboard = $state<DateFieldKeyboardState>(createDateFieldKeyboardState({ open: false }));

const popoverId = $derived(`${id}-popover`);
/** 「今天」按条目时区算：空串显式交回 getSiteTimezone 的默认口径。 */
const getTodayText = (): string => getTodayDateText(new Date(), timeZone || undefined);
const grid = $derived(buildDateFieldMonthGrid({
  year: keyboard.viewYear,
  month: keyboard.viewMonth,
  selectedDate: value,
  todayDate: getTodayText()
}));
const weekdayLabels = ['一', '二', '三', '四', '五', '六', '日'] as const;

/**
 * 按触发器实时矩形放置浮层：算法在 `date-field-position.ts`（纯函数、可单测），
 * 这里只负责量 rect、写样式。两侧都放不下时用返回的 `maxHeight` 收窄高度，
 * 让月历自己滚动，而不是跨过触发器去盖住「时间」控件。
 */
const applyPopoverPlacement = () => {
  const rect = triggerEl?.getBoundingClientRect();
  if (!rect) return;
  const placement = placeAnchoredPopover({
    anchor: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
    popover: { width: rect.width, height: measuredPopoverHeight || POPOVER_HEIGHT_ESTIMATE },
    viewport: { width: window.innerWidth || 0, height: window.innerHeight || 0 },
    minWidth: POPOVER_MIN_WIDTH
  });
  const clampStyle = placement.clamped && placement.maxHeight > 0
    ? ` max-height: ${placement.maxHeight}px; overflow-y: auto;`
    : '';
  popoverStyle = `top: ${placement.top}px; left: ${placement.left}px; width: ${placement.width}px;${clampStyle}`;
};

/** 渲染后把估计高度换成实测值；高度不变就不重排，避免每帧抖一次。 */
const measurePopoverHeight = () => {
  const height = Math.round(popoverEl?.getBoundingClientRect().height ?? 0);
  if (height <= 0 || height === measuredPopoverHeight) return;
  measuredPopoverHeight = height;
  applyPopoverPlacement();
};

const openPopover = () => {
  if (disabled) return;
  keyboard = createDateFieldKeyboardState({ selectedDate: value, open: true, todayDate: getTodayText() });
  open = true;
  // 先按估计高度放好（不会闪到 0,0），渲染后再用实测高度校准。
  applyPopoverPlacement();
  void Promise.resolve().then(() => {
    measurePopoverHeight();
    // 等 popover 渲染后把焦点给它：键盘事件集中在容器上，日格不抢 Tab 序。
    popoverEl?.focus({ preventScroll: true });
  });
};

/*
 * 打开期间跟随锚点。弹窗 body 是内部滚动容器（overflow: auto），
 * 捕获阶段的 scroll 才能收到它的滚动事件；resize 覆盖窗口尺寸与缩放变化。
 * 少了这段监听就会出现用户实测的「滚 160px 后浮层与触发器间距 4 → 164px」。
 */
$effect(() => {
  if (!open) return;
  const handle = () => applyPopoverPlacement();
  window.addEventListener('scroll', handle, true);
  window.addEventListener('resize', handle);
  return () => {
    window.removeEventListener('scroll', handle, true);
    window.removeEventListener('resize', handle);
  };
});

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
  const focusDate = addDateFieldMonths(keyboard.focusDate || getTodayText(), delta);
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
  commit(getTodayText());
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
    aria-labelledby={labelledBy}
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
