import { formatDateTimeInTimeZone, getDatePartsInTimeZone } from './format';

/**
 * 时区的纯函数层：合法性判定、候选清单与搜索、本地时间 / 偏移预览。
 *
 * 浏览器与服务端共用，零 node 依赖：站点时区选择器在浏览器里靠 `Intl.supportedValuesOf`
 * 生成候选，服务端后台渲染只消费同一套纯函数，两边不会各写一份名单。
 */

const VALID_TIMEZONES = new Set<string>();

export const isValidIanaTimeZone = (value: string): boolean => {
  if (VALID_TIMEZONES.has(value)) return true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format();
    VALID_TIMEZONES.add(value);
    return true;
  } catch {
    return false;
  }
};

/**
 * 站点时区选择器置顶的常用项。
 *
 * 也是 `Intl.supportedValuesOf('timeZone')` 不可用时的完整候选：该 API 缺失时选择器
 * 退化成自由输入，但常用项仍然值得给出来（`UTC` 不在 IANA 的 canonical 清单里，
 * 必须由这份常量补上）。
 */
export const COMMON_SITE_TIME_ZONES = [
  'Asia/Shanghai',
  'Asia/Tokyo',
  'UTC',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles'
] as const;

type IntlWithSupportedValuesOf = typeof Intl & { supportedValuesOf?: (key: string) => string[] };

/**
 * 浏览器（或 Node）支持的 IANA 时区清单。
 * `Intl.supportedValuesOf` 缺失或抛错时返回空数组——调用方据此退化为常用项 + 自由输入。
 */
export const listSupportedTimeZones = (): string[] => {
  const intl = Intl as IntlWithSupportedValuesOf;
  if (typeof intl.supportedValuesOf !== 'function') return [];

  try {
    const values = intl.supportedValuesOf('timeZone');
    if (!Array.isArray(values)) return [];
    return values.filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  } catch {
    return [];
  }
};

/** 搜索词归一：大小写不敏感，空白按 IANA 的下划线处理（`new york` → `new_york`）。 */
export const normalizeTimeZoneQuery = (query: unknown): string =>
  typeof query === 'string' ? query.trim().toLowerCase().replace(/\s+/g, '_') : '';

/** 搜索匹配：空查询命中全部，否则对 IANA 名称做子串匹配。 */
export const matchesTimeZoneQuery = (timeZone: string, query: unknown): boolean => {
  const normalizedQuery = normalizeTimeZoneQuery(query);
  if (!normalizedQuery) return true;
  return timeZone.toLowerCase().includes(normalizedQuery);
};

/**
 * 选择器候选：常用项置顶 + 去重 + 按查询过滤。
 *
 * 参数全部可注入：测试与「浏览器不支持 Intl.supportedValuesOf」的降级路径不依赖真实 Intl。
 */
export const buildTimeZoneOptions = ({
  common = COMMON_SITE_TIME_ZONES,
  available = listSupportedTimeZones(),
  query = ''
}: {
  common?: readonly string[];
  available?: readonly string[];
  query?: unknown;
} = {}): string[] => {
  const seen = new Set<string>();
  const options: string[] = [];

  for (const candidate of [...common, ...available]) {
    if (typeof candidate !== 'string') continue;
    const timeZone = candidate.trim();
    if (!timeZone || seen.has(timeZone)) continue;
    seen.add(timeZone);
    // 候选里混进非法值（例如外部注入的清单）时直接丢掉：选择器只该给出能用的时区。
    if (!isValidIanaTimeZone(timeZone)) continue;
    if (matchesTimeZoneQuery(timeZone, query)) options.push(timeZone);
  }

  return options;
};

export type TimeZonePreview = {
  /** 该时区下的本地日期时间：`YYYY-MM-DD HH:mm`。 */
  dateTimeText: string;
  /** UTC 偏移文案：`UTC`、`UTC+8`、`UTC+5:30`。 */
  offsetLabel: string;
  /** 后台展示用的整句：`当前：2026-12-01 16:57（UTC+8）`。 */
  text: string;
};

/**
 * 时区在某一时刻的 UTC 偏移（分钟，东正西负）；非法时区返回 null。
 *
 * 用「同一时刻在该时区的墙上时间 - UTC 时刻」差算，不解析 `timeZoneName`：
 * 半小时时区（+05:30）与夏令时都不会被抹成整点。
 */
export const getTimeZoneOffsetMinutes = (timeZone: string, at: Date = new Date()): number | null => {
  if (!isValidIanaTimeZone(timeZone)) return null;

  const parts = getDatePartsInTimeZone(at, timeZone);
  const wallClockUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((wallClockUtc - at.getTime()) / 60000);
};

/** 偏移分钟数 → `UTC` / `UTC+8` / `UTC-5` / `UTC+5:30`。 */
export const formatTimeZoneOffsetLabel = (offsetMinutes: number): string => {
  if (!Number.isFinite(offsetMinutes)) return 'UTC';

  const rounded = Math.trunc(offsetMinutes);
  if (rounded === 0) return 'UTC';

  const sign = rounded < 0 ? '-' : '+';
  const absolute = Math.abs(rounded);
  const hours = Math.floor(absolute / 60);
  const minutes = absolute % 60;
  return `UTC${sign}${hours}${minutes === 0 ? '' : `:${String(minutes).padStart(2, '0')}`}`;
};

/** 站点本地时间与偏移的预览；非法时区返回 null（由调用方给错误提示）。 */
export const formatTimeZonePreview = (
  timeZone: string,
  at: Date = new Date()
): TimeZonePreview | null => {
  const value = typeof timeZone === 'string' ? timeZone.trim() : '';
  if (!value || !isValidIanaTimeZone(value)) return null;

  const dateTimeText = formatDateTimeInTimeZone(at, value);
  const offsetLabel = formatTimeZoneOffsetLabel(getTimeZoneOffsetMinutes(value, at) ?? 0);
  return { dateTimeText, offsetLabel, text: `当前：${dateTimeText}（${offsetLabel}）` };
};
