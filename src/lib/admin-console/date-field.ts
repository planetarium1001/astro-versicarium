/**
 * 自建日期 / 时间控件的纯逻辑层：月历网格、键盘归约、格式化解析、时区徽标。
 *
 * 为什么不直接用 `<input type="date|time">`：原生控件的外观、键盘行为与站点时区口径
 * 都不可控（Safari 的滚轮、Chrome 的日历图标），且作者无法看见「原文里其实是 UTC」。
 * 组件只负责 DOM 与 popover 定位，所有可测的判断都放在这里。
 */

import { getSiteDateTimeParts } from '../../utils/date-only';
import { getSiteTimezone } from '../../utils/site-timezone';

const DAYS_IN_WEEK = 7;
/** 固定 6 行：popover 高度稳定，键盘换月时不会跳一下。 */
const WEEKS_IN_GRID = 6;

const pad2 = (value: number): string => String(value).padStart(2, '0');

export type DateFieldParts = { year: number; month: number; day: number };

export type DateFieldCalendarCell = {
  /** `YYYY-MM-DD`，即控件写回 frontmatter 的文本形态。 */
  dateText: string;
  day: number;
  /** 是否属于当前显示的月份（前后补位的日子为 false）。 */
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
};

export type DateFieldMonthGrid = {
  year: number;
  /** 1-12。 */
  month: number;
  label: string;
  weeks: DateFieldCalendarCell[][];
};

const isValidDateParts = ({ year, month, day }: DateFieldParts): boolean => {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year
    && check.getUTCMonth() + 1 === month
    && check.getUTCDate() === day;
};

const toDateText = ({ year, month, day }: DateFieldParts): string =>
  `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;

const toUtcDate = ({ year, month, day }: DateFieldParts): Date =>
  new Date(Date.UTC(year, month - 1, day));

const fromUtcDate = (date: Date): DateFieldParts => ({
  year: date.getUTCFullYear(),
  month: date.getUTCMonth() + 1,
  day: date.getUTCDate()
});

/** 严格解析 `YYYY-MM-DD`；空串 / 非日期返回 null（不做时区换算）。 */
export const parseDateFieldText = (text: string): DateFieldParts | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text.trim());
  if (!match) return null;
  const parts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3])
  };
  return isValidDateParts(parts) ? parts : null;
};

export const formatDateFieldText = (parts: DateFieldParts): string =>
  isValidDateParts(parts) ? toDateText(parts) : '';

/** 站点时区的「今天」（浏览器时区不参与，后台可能不在站点时区打开）。 */
export const getTodayDateText = (now: Date = new Date()): string =>
  getSiteDateTimeParts(now).dateText;

export const addDateFieldDays = (dateText: string, deltaDays: number): string => {
  const parts = parseDateFieldText(dateText) ?? parseDateFieldText(getTodayDateText());
  if (!parts) return dateText;
  const next = toUtcDate(parts);
  next.setUTCDate(next.getUTCDate() + deltaDays);
  return toDateText(fromUtcDate(next));
};

/** 换月并对「日」做月末收敛（1 月 31 日 +1 月 → 2 月 28/29 日）。 */
export const addDateFieldMonths = (dateText: string, deltaMonths: number): string => {
  const parts = parseDateFieldText(dateText) ?? parseDateFieldText(getTodayDateText());
  if (!parts) return dateText;
  const totalMonths = (parts.year * 12 + (parts.month - 1)) + deltaMonths;
  const year = Math.floor(totalMonths / 12);
  const month = (totalMonths % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return toDateText({ year, month, day: Math.min(parts.day, lastDay) });
};

/** 该日期所在周的周一 / 周日（ISO 周，周一起始）。 */
export const getWeekBoundaryDateText = (dateText: string, edge: 'start' | 'end'): string => {
  const parts = parseDateFieldText(dateText);
  if (!parts) return dateText;
  const date = toUtcDate(parts);
  const offset = (date.getUTCDay() + 6) % 7;
  return addDateFieldDays(dateText, edge === 'start' ? -offset : DAYS_IN_WEEK - 1 - offset);
};

export const formatDateFieldMonthLabel = (year: number, month: number): string =>
  `${year} 年 ${month} 月`;

/** 月历网格：周一为一周第一天，前后补位让每行 7 格、共 6 行。 */
export const buildDateFieldMonthGrid = ({
  year,
  month,
  selectedDate = '',
  todayDate = ''
}: {
  year: number;
  month: number;
  selectedDate?: string;
  todayDate?: string;
}): DateFieldMonthGrid => {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const leading = (first.getUTCDay() + 6) % 7;
  const start = new Date(first);
  start.setUTCDate(start.getUTCDate() - leading);

  const weeks: DateFieldCalendarCell[][] = [];
  for (let week = 0; week < WEEKS_IN_GRID; week += 1) {
    const cells: DateFieldCalendarCell[] = [];
    for (let day = 0; day < DAYS_IN_WEEK; day += 1) {
      const date = new Date(start);
      date.setUTCDate(start.getUTCDate() + week * DAYS_IN_WEEK + day);
      const parts = fromUtcDate(date);
      const dateText = toDateText(parts);
      cells.push({
        dateText,
        day: parts.day,
        inMonth: parts.month === month,
        isToday: Boolean(todayDate) && dateText === todayDate,
        isSelected: Boolean(selectedDate) && dateText === selectedDate
      });
    }
    weeks.push(cells);
  }

  return { year, month, label: formatDateFieldMonthLabel(year, month), weeks };
};

export type DateFieldKeyboardState = {
  open: boolean;
  /** 当前显示的月份，1-12。 */
  viewYear: number;
  viewMonth: number;
  /** 键盘焦点所在的日期（`aria-activedescendant` 的锚点）。 */
  focusDate: string;
  /** 已选日期；空串表示未选。 */
  selectedDate: string;
};

export type DateFieldKeyboardResult = {
  state: DateFieldKeyboardState;
  /** 回车 / 空格确认时写回的日期；其余情况为 null。 */
  commit: string | null;
  /** 是否应关闭 popover。 */
  close: boolean;
  /** 是否已消费该按键（组件决定是否 `preventDefault`）。 */
  handled: boolean;
};

const withViewFromFocus = (
  state: DateFieldKeyboardState,
  focusDate: string
): DateFieldKeyboardState => {
  const parts = parseDateFieldText(focusDate);
  if (!parts) return { ...state, focusDate };
  return { ...state, focusDate, viewYear: parts.year, viewMonth: parts.month };
};

/** 键盘归约：方向键移日、PgUp/PgDn 换月、Home/End 跳周首尾、Enter 选、Esc 关。 */
export const reduceDateFieldKey = ({
  state,
  key
}: {
  state: DateFieldKeyboardState;
  key: string;
}): DateFieldKeyboardResult => {
  const anchor = state.focusDate || state.selectedDate || getTodayDateText();

  switch (key) {
    case 'ArrowLeft':
      return { state: withViewFromFocus(state, addDateFieldDays(anchor, -1)), commit: null, close: false, handled: true };
    case 'ArrowRight':
      return { state: withViewFromFocus(state, addDateFieldDays(anchor, 1)), commit: null, close: false, handled: true };
    case 'ArrowUp':
      return { state: withViewFromFocus(state, addDateFieldDays(anchor, -DAYS_IN_WEEK)), commit: null, close: false, handled: true };
    case 'ArrowDown':
      return { state: withViewFromFocus(state, addDateFieldDays(anchor, DAYS_IN_WEEK)), commit: null, close: false, handled: true };
    case 'Home':
      return { state: withViewFromFocus(state, getWeekBoundaryDateText(anchor, 'start')), commit: null, close: false, handled: true };
    case 'End':
      return { state: withViewFromFocus(state, getWeekBoundaryDateText(anchor, 'end')), commit: null, close: false, handled: true };
    case 'PageUp':
      return { state: withViewFromFocus(state, addDateFieldMonths(anchor, -1)), commit: null, close: false, handled: true };
    case 'PageDown':
      return { state: withViewFromFocus(state, addDateFieldMonths(anchor, 1)), commit: null, close: false, handled: true };
    case 'Enter':
    case ' ':
      return {
        state: { ...withViewFromFocus(state, anchor), open: false, selectedDate: anchor },
        commit: anchor,
        close: true,
        handled: true
      };
    case 'Escape':
      return { state: { ...state, open: false }, commit: null, close: true, handled: true };
    case 'Tab':
      return { state: { ...state, open: false }, commit: null, close: true, handled: false };
    default:
      return { state, commit: null, close: false, handled: false };
  }
};

/** 打开 popover 时的初始视图：优先已选日期，其次今天。 */
export const createDateFieldKeyboardState = ({
  selectedDate = '',
  todayDate = getTodayDateText(),
  open = true
}: {
  selectedDate?: string;
  todayDate?: string;
  open?: boolean;
} = {}): DateFieldKeyboardState => {
  const anchor = parseDateFieldText(selectedDate) ? selectedDate : todayDate;
  const parts = parseDateFieldText(anchor);
  return {
    open,
    viewYear: parts?.year ?? 1970,
    viewMonth: parts?.month ?? 1,
    focusDate: anchor,
    selectedDate
  };
};

export const TIME_FIELD_STEP_MINUTES = 5;
export const MINUTES_PER_DAY = 24 * 60;

/** `HH:mm` → 当日第几分钟；空串返回 null。 */
export const parseTimeFieldText = (text: string): number | null => {
  const match = /^(\d{1,2}):(\d{2})$/u.exec(text.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
};

export const formatTimeFieldText = (minutesOfDay: number): string => {
  if (!Number.isFinite(minutesOfDay)) return '';
  const wrapped = ((Math.round(minutesOfDay) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`;
};

/** 时间步进：跨午夜回绕；空值按 00:00 起算（作者第一次点 ↑ 有反馈）。 */
export const stepTimeFieldText = (text: string, deltaMinutes: number): string => {
  const current = parseTimeFieldText(text);
  if (current === null) {
    return deltaMinutes === 0 ? '' : formatTimeFieldText(deltaMinutes > 0 ? 0 : MINUTES_PER_DAY - TIME_FIELD_STEP_MINUTES);
  }
  return formatTimeFieldText(current + deltaMinutes);
};

/** 站点时区此刻的 `HH:mm`（「现在」快捷项）。 */
export const getSiteNowTimeText = (now: Date = new Date()): string =>
  getSiteDateTimeParts(now).timeText.slice(0, 5);

export type DateFieldQuickAction = { id: 'today' | 'now' | 'clear'; label: string };

export const getDateFieldQuickActions = (): readonly DateFieldQuickAction[] => [
  { id: 'today', label: '今天' },
  { id: 'clear', label: '清空' }
];

export const getTimeFieldQuickActions = (): readonly DateFieldQuickAction[] => [
  { id: 'now', label: '现在' },
  { id: 'clear', label: '清空' }
];

export type DateFieldTimezoneInfo = {
  timeZoneLabel: string;
  offsetText: string;
  /** `时区 Asia/Shanghai UTC+08:00` */
  badgeText: string;
};

/** 时区徽标数据：控件按站点时区解释与写入，徽标让作者看得见。 */
export const getDateFieldTimezoneInfo = (now: Date = new Date()): DateFieldTimezoneInfo => {
  const timeZoneLabel = getSiteTimezone();
  const offsetText = getSiteDateTimeParts(now, timeZoneLabel).offsetText;
  return {
    timeZoneLabel,
    offsetText,
    badgeText: `时区 ${timeZoneLabel} UTC${offsetText}`
  };
};
