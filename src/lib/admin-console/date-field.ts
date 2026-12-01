/**
 * 自建日期 / 时间控件的纯逻辑层：月历网格、键盘归约、格式化解析、时区徽标。
 *
 * 为什么不直接用 `<input type="date|time">`：原生控件的外观、键盘行为与站点时区口径
 * 都不可控（Safari 的滚轮、Chrome 的日历图标），且作者无法看见「原文里其实是 UTC」。
 * 组件只负责 DOM 与 popover 定位，所有可测的判断都放在这里。
 */

import { getSiteDateTimeParts } from '../../utils/date-only';
import { getSiteTimezone } from '../../utils/site-timezone';
import {
  buildTimeZoneOptions,
  COMMON_SITE_TIME_ZONES,
  formatTimeZoneOffsetLabel,
  getTimeZoneOffsetMinutes,
  isValidIanaTimeZone
} from '../../utils/timezone';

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

/** 站点时区的「今天」（浏览器时区不参与，后台可能不在站点时区打开）；可传条目时区。 */
export const getTodayDateText = (
  now: Date = new Date(),
  timeZone: string = getSiteTimezone()
): string => getSiteDateTimeParts(now, timeZone).dateText;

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

/** 站点时区此刻的 `HH:mm`（「现在」快捷项）；可传条目时区，让快捷键与解释口径一致。 */
export const getSiteNowTimeText = (
  now: Date = new Date(),
  timeZone: string = getSiteTimezone()
): string => getSiteDateTimeParts(now, timeZone).timeText.slice(0, 5);

export type DateFieldQuickAction = { id: 'today' | 'now' | 'clear'; label: string };

export const getDateFieldQuickActions = (): readonly DateFieldQuickAction[] => [
  { id: 'today', label: '今天' },
  { id: 'clear', label: '清空' }
];

export const getTimeFieldQuickActions = (): readonly DateFieldQuickAction[] => [
  { id: 'now', label: '现在' },
  { id: 'clear', label: '清空' }
];

/**
 * 条目时区：合法覆盖值优先，否则跟随站点时区（`SITE_TIMEZONE` > site.json > 默认值）。
 *
 * 后台所有「按哪个时区解释日期」的判断都必须先过这一处：控件回显、今天 / 现在快捷项、
 * 写盘计划与列表日期标签共用同一口径，避免各处各写一遍 `?? getSiteTimezone()`。
 * 非法值不在这里抛错（历史坏数据要能在编辑器里看见并修正），由写盘计划给字段级 issue。
 */
export const resolveEntryTimeZone = (override?: string | null): string => {
  const text = typeof override === 'string' ? override.trim() : '';
  return text && isValidIanaTimeZone(text) ? text : getSiteTimezone();
};

export type EntryTimeZoneFieldResolution = {
  /** 规范化后的覆盖值（空串 = 跟随站点）。 */
  override: string;
  /** 生效时区：合法覆盖优先，否则站点时区。 */
  timeZone: string;
  /** 非空但不是合法 IANA 时的字段级错误文案；合法或留空为空串。 */
  error: string;
};

/**
 * 条目时区字段的错误句。
 *
 * 与内容 schema 的 `formatEntryTimezoneError()` 逐字一致，避免「后台能存、构建才炸」时
 * 两处各说一套；同源收口需要 `src/lib/entry-timezone.ts`（U02 写域），本单元按约定不依赖。
 */
export const getEntryTimezoneError = (): string =>
  'timezone 必须是 IANA 时区（示例：Asia/Shanghai）';

/** 写盘计划用的条目时区解析：一次拿齐覆盖值、生效值与字段级错误。 */
export const resolveEntryTimeZoneField = (override?: string | null): EntryTimeZoneFieldResolution => {
  const overrideText = typeof override === 'string' ? override.trim() : '';
  if (!overrideText) {
    return { override: '', timeZone: getSiteTimezone(), error: '' };
  }
  if (!isValidIanaTimeZone(overrideText)) {
    return { override: overrideText, timeZone: getSiteTimezone(), error: getEntryTimezoneError() };
  }
  return { override: overrideText, timeZone: overrideText, error: '' };
};

/**
 * 要写进 frontmatter 的 timezone：只有偏离站点时区的合法覆盖才写，
 * 留空 / 等于站点时区都返回 undefined（字段矩阵据此走 delete 或不产生补丁）。
 */
export const resolveWrittenEntryTimeZone = (override?: string | null): string | undefined => {
  const { override: overrideText } = resolveEntryTimeZoneField(override);
  return overrideText && overrideText !== getSiteTimezone() ? overrideText : undefined;
};

/** 条目时区字段的人类口径说明：默认跟随站点，填了才覆盖这条内容。 */
export const getEntryTimezoneHint = (now: Date = new Date()): string => {
  const siteTimeZone = getSiteTimezone();
  const offsetText = getSiteDateTimeParts(now, siteTimeZone).offsetText;
  return `留空跟随站点时区 ${siteTimeZone}（UTC${offsetText}）；填 IANA 时区（如 Asia/Tokyo）后，这条内容里没有偏移的日期都按它解释。`;
};

/** 常用时区：与站点设置页共用 `utils/timezone.ts` 的同一份清单（选择器置顶项）。 */
export const COMMON_TIME_ZONES = COMMON_SITE_TIME_ZONES;

/**
 * 可选 IANA 时区列表：常用项置顶 + `Intl.supportedValuesOf('timeZone')` 全量值。
 * 直接复用站点设置页的 `buildTimeZoneOptions`，两边候选清单不会漂移；
 * 浏览器 / Node 不支持 `supportedValuesOf` 时退化为常用项（输入框仍可自由填写合法 IANA）。
 */
export const getTimeZoneOptions = (): readonly string[] => buildTimeZoneOptions();

export type EntryTimezoneInfo = {
  timeZoneLabel: string;
  /** `+08:00`：时间控件内联徽标沿用的精确偏移。 */
  offsetText: string;
  /** `UTC+8`：与站点设置页同一口径的短偏移，给「生效时区」徽标用。 */
  offsetLabel: string;
  /** 是否覆盖了站点时区（空值 / 非法值都按未覆盖处理）。 */
  isOverride: boolean;
  /** `生效时区 Asia/Shanghai（UTC+8）` */
  badgeText: string;
};

/** 时区徽标数据：条目时区（缺省站点时区）与它的实时偏移，控件和弹窗头部共用。 */
export const getEntryTimezoneInfo = (override = '', now: Date = new Date()): EntryTimezoneInfo => {
  const timeZoneLabel = resolveEntryTimeZone(override);
  const offsetText = getSiteDateTimeParts(now, timeZoneLabel).offsetText;
  const offsetLabel = formatTimeZoneOffsetLabel(getTimeZoneOffsetMinutes(timeZoneLabel, now) ?? 0);
  return {
    timeZoneLabel,
    offsetText,
    offsetLabel,
    isOverride: timeZoneLabel !== getSiteTimezone(),
    badgeText: `生效时区 ${timeZoneLabel}（${offsetLabel}）`
  };
};
