import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  addDateFieldDays,
  addDateFieldMonths,
  buildDateFieldMonthGrid,
  createDateFieldKeyboardState,
  formatDateFieldMonthLabel,
  formatTimeFieldText,
  getDateFieldQuickActions,
  getEntryTimezoneInfo,
  getSiteNowTimeText,
  getTimeFieldQuickActions,
  getTimeZoneOptions,
  getTodayDateText,
  getWeekBoundaryDateText,
  parseDateFieldText,
  parseTimeFieldText,
  reduceDateFieldKey,
  resolveEntryTimeZone,
  stepTimeFieldText
} from '../src/lib/admin-console/date-field';
import { isValidIanaTimeZone } from '../src/utils/timezone';

describe('custom date field logic (ac-19)', () => {
  it('月历网格周一开头、固定 6 行、标出本月 / 今天 / 已选', () => {
    const grid = buildDateFieldMonthGrid({
      year: 2026,
      month: 11,
      selectedDate: '2026-11-27',
      todayDate: '2026-11-27'
    });

    expect(grid.label).toBe('2026 年 11 月');
    expect(grid.weeks).toHaveLength(6);
    expect(grid.weeks.every((week) => week.length === 7)).toBe(true);
    // 2026-11-01 是周日 → 当周周一 2026-10-26 补位。
    expect(grid.weeks[0]?.[0]).toMatchObject({ dateText: '2026-10-26', inMonth: false });
    expect(grid.weeks[0]?.[6]).toMatchObject({ dateText: '2026-11-01', inMonth: true });

    const selectedCell = grid.weeks.flat().find((cell) => cell.dateText === '2026-11-27');
    expect(selectedCell).toMatchObject({ isSelected: true, isToday: true, inMonth: true });
  });

  it('闰年与月末网格正确', () => {
    const feb2024 = buildDateFieldMonthGrid({ year: 2024, month: 2 });
    expect(feb2024.weeks.flat().some((cell) => cell.dateText === '2024-02-29' && cell.inMonth)).toBe(true);

    const feb2026 = buildDateFieldMonthGrid({ year: 2026, month: 2 });
    expect(feb2026.weeks.flat().some((cell) => cell.dateText === '2026-02-29')).toBe(false);
    expect(addDateFieldMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('日期解析与加减严格校验', () => {
    expect(parseDateFieldText('2026-11-27')).toEqual({ year: 2026, month: 11, day: 27 });
    expect(parseDateFieldText('2026-02-30')).toBeNull();
    expect(parseDateFieldText('2026/11/27')).toBeNull();
    expect(parseDateFieldText('')).toBeNull();

    expect(addDateFieldDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDateFieldMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(formatDateFieldMonthLabel(2026, 11)).toBe('2026 年 11 月');
  });

  it('方向键移日、Home / End 跳周首尾、PgUp / PgDn 换月', () => {
    const state = createDateFieldKeyboardState({ selectedDate: '2026-11-27', todayDate: '2026-11-27' });

    expect(reduceDateFieldKey({ state, key: 'ArrowLeft' }).state.focusDate).toBe('2026-11-26');
    expect(reduceDateFieldKey({ state, key: 'ArrowRight' }).state.focusDate).toBe('2026-11-28');
    expect(reduceDateFieldKey({ state, key: 'ArrowUp' }).state.focusDate).toBe('2026-11-20');
    expect(reduceDateFieldKey({ state, key: 'ArrowDown' }).state.focusDate).toBe('2026-12-04');
    // 2026-11-27 是周五：周围一 2026-11-23、周尾 2026-11-29。
    expect(getWeekBoundaryDateText('2026-11-27', 'start')).toBe('2026-11-23');
    expect(getWeekBoundaryDateText('2026-11-27', 'end')).toBe('2026-11-29');
    expect(reduceDateFieldKey({ state, key: 'Home' }).state.focusDate).toBe('2026-11-23');
    expect(reduceDateFieldKey({ state, key: 'End' }).state.focusDate).toBe('2026-11-29');

    const pageUp = reduceDateFieldKey({ state, key: 'PageUp' });
    expect(pageUp.state.focusDate).toBe('2026-10-27');
    expect(pageUp.state.viewMonth).toBe(10);
    expect(reduceDateFieldKey({ state, key: 'PageDown' }).state.focusDate).toBe('2026-12-27');
    // 换月时视图跟着焦点走（popover 的日历页签）。
    expect(reduceDateFieldKey({ state, key: 'ArrowDown' }).state.viewMonth).toBe(12);
  });

  it('Enter / 空格确认写回，Esc 只关闭不写回，Tab 不拦截', () => {
    const state = createDateFieldKeyboardState({ selectedDate: '2026-11-27' });
    const enter = reduceDateFieldKey({ state, key: 'Enter' });
    expect(enter.commit).toBe('2026-11-27');
    expect(enter.close).toBe(true);
    expect(enter.handled).toBe(true);

    const space = reduceDateFieldKey({ state, key: ' ' });
    expect(space.commit).toBe('2026-11-27');

    const escape = reduceDateFieldKey({ state, key: 'Escape' });
    expect(escape.commit).toBeNull();
    expect(escape.close).toBe(true);

    const tab = reduceDateFieldKey({ state, key: 'Tab' });
    expect(tab.handled).toBe(false);
    expect(tab.close).toBe(true);

    const unhandled = reduceDateFieldKey({ state, key: 'a' });
    expect(unhandled.handled).toBe(false);
    expect(unhandled.state).toBe(state);
  });

  it('键盘从空值开始时以今天为锚点', () => {
    const today = getTodayDateText();
    const state = createDateFieldKeyboardState({ todayDate: today });
    expect(state.focusDate).toBe(today);
    expect(reduceDateFieldKey({ state, key: 'ArrowRight' }).state.focusDate).toBe(addDateFieldDays(today, 1));
  });
});

describe('custom time field logic (ac-19)', () => {
  it('时间解析、格式化与 5 分钟步进（跨午夜回绕）', () => {
    expect(parseTimeFieldText('14:30')).toBe(870);
    expect(parseTimeFieldText('24:00')).toBeNull();
    expect(parseTimeFieldText('')).toBeNull();
    expect(formatTimeFieldText(870)).toBe('14:30');
    expect(formatTimeFieldText(24 * 60)).toBe('00:00');

    expect(stepTimeFieldText('14:30', 5)).toBe('14:35');
    expect(stepTimeFieldText('14:30', -5)).toBe('14:25');
    expect(stepTimeFieldText('23:58', 5)).toBe('00:03');
    expect(stepTimeFieldText('', 5)).toBe('00:00');
    expect(stepTimeFieldText('', 0)).toBe('');
  });

  it('快捷项：日期是「今天 / 清空」，时间是「现在 / 清空」', () => {
    expect(getDateFieldQuickActions().map((action) => action.id)).toEqual(['today', 'clear']);
    expect(getTimeFieldQuickActions().map((action) => action.id)).toEqual(['now', 'clear']);
    expect(getSiteNowTimeText(new Date('2026-11-09T03:30:00Z'))).toBe('11:30');
  });

  it('时区徽标按站点时区给出 label 与偏移', () => {
    const info = getEntryTimezoneInfo('', new Date('2026-11-09T03:30:00Z'));
    expect(info.timeZoneLabel).toBe('Asia/Shanghai');
    expect(info.offsetText).toBe('+08:00');
    expect(info.isOverride).toBe(false);
    expect(info.offsetLabel).toBe('UTC+8');
    expect(info.badgeText).toBe('生效时区 Asia/Shanghai（UTC+8）');
    expect(getTodayDateText(new Date('2026-11-09T03:30:00Z'))).toBe('2026-11-09');
  });

  it('条目时区覆盖：合法值直接生效，空值 / 非法值回退站点时区', () => {
    expect(resolveEntryTimeZone('Asia/Tokyo')).toBe('Asia/Tokyo');
    expect(resolveEntryTimeZone(' Asia/Tokyo ')).toBe('Asia/Tokyo');
    expect(resolveEntryTimeZone('')).toBe('Asia/Shanghai');
    expect(resolveEntryTimeZone(undefined)).toBe('Asia/Shanghai');
    expect(resolveEntryTimeZone('Mars/Olympus')).toBe('Asia/Shanghai');

    const tokyo = getEntryTimezoneInfo('Asia/Tokyo', new Date('2026-11-09T03:30:00Z'));
    expect(tokyo).toEqual({
      timeZoneLabel: 'Asia/Tokyo',
      offsetText: '+09:00',
      offsetLabel: 'UTC+9',
      isOverride: true,
      badgeText: '生效时区 Asia/Tokyo（UTC+9）'
    });

    // 非法值不能把控件打崩：徽标回退站点时区，字段级错误由写盘计划给出。
    const invalid = getEntryTimezoneInfo('Mars/Olympus', new Date('2026-11-09T03:30:00Z'));
    expect(invalid.timeZoneLabel).toBe('Asia/Shanghai');
    expect(invalid.isOverride).toBe(false);
  });

  it('今日 / 此刻按给定条目时区计算（浏览器时区不参与）', () => {
    const instant = new Date('2026-11-09T03:30:00Z');

    expect(getTodayDateText(instant, 'America/New_York')).toBe('2026-11-08');
    expect(getTodayDateText(instant, 'Asia/Tokyo')).toBe('2026-11-09');
    expect(getSiteNowTimeText(instant, 'Asia/Tokyo')).toBe('12:30');
    expect(getSiteNowTimeText(instant, 'America/New_York')).toBe('22:30');
  });

  it('时区候选：常用项置顶、含 UTC，全部是合法 IANA', () => {
    const options = getTimeZoneOptions();

    expect(options[0]).toBe('Asia/Shanghai');
    expect(options).toContain('UTC');
    expect(options).toContain('Asia/Tokyo');
    expect(options).toContain('America/New_York');
    expect(new Set(options).size).toBe(options.length);
    expect(options.length).toBeGreaterThan(100);
    for (const zone of options) {
      expect(isValidIanaTimeZone(zone), zone).toBe(true);
    }
  });
});

describe('date time field component wiring (ac-19)', () => {
  const DATETIME_FIELD = 'src/components/admin/editor/frontmatter/AdminDateTimeField.svelte';

  it('不再渲染原生 date / time 输入，改用自建组件', async () => {
    const source = await readFile(path.join(process.cwd(), DATETIME_FIELD), 'utf8');

    expect(source).not.toContain('type="date"');
    expect(source).not.toContain('type="time"');
    expect(source).toContain('AdminDateField');
    expect(source).toContain('AdminTimeField');
  });

  it('自建控件用 position: fixed 的 popover 与锚点 rect 定位', async () => {
    const dateSource = await readFile(
      path.join(process.cwd(), 'src/components/admin/editor/frontmatter/AdminDateField.svelte'),
      'utf8'
    );
    const css = await readFile(
      path.join(process.cwd(), 'src/styles/components/admin/content/editor/date-field.css'),
      'utf8'
    );

    expect(dateSource).toContain('getBoundingClientRect');
    expect(css).toContain('position: fixed');
    expect(css).toContain('@media (max-width: 680px)');
  });
});
