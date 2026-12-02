import type { AdminContentValidationIssue } from '../content-entry-contract';
import { createAdminContentValidationIssue } from '../content-entry-utils';
import {
  getEntryTimezoneHint,
  getEntryTimezoneInfo,
  getTimeZoneOptions,
  resolveEntryTimeZone,
  resolveEntryTimeZoneField,
  resolveWrittenEntryTimeZone
} from '../date-field';
import { getSiteTimezone } from '../../../utils/site-timezone';

/**
 * bits（动态）条目时区：时间条选择器与写盘计划共用的唯一实现。
 *
 * frontmatter 的 `timezone` 只表达「覆盖站点时区」：
 * - 留空 = 跟随站点时区；
 * - 与站点时区相同的值不值得落一行，写回时按「跟随站点」处理（历史冗余值会被清掉一次）；
 * - 非空但不是合法 IANA 名称必须字段级报错，否则要等构建期才炸。
 *
 * 编辑器只负责收集输入，写回 / 删除 / 非法值判断都收在这里，避免「界面能选、保存被丢」
 * 或「后台能存、构建才炸」两套口径；口径本身与 blog/projects/devlog 共用 `date-field.ts`，
 * 不另写一份回落与校验。
 */

/** 时间条时区控件的回显状态：输入框原值、生效时区与说明文案。 */
export type BitsTimeZoneFieldState = {
  /** 输入框原样值（历史非法值也保留，让作者能看见并修正）。 */
  raw: string;
  /** 生效时区：合法覆盖优先，否则跟随站点时区；日期解析与「此刻」按它算。 */
  effectiveTimeZone: string;
  /** `UTC+8` 之类的短偏移，给「生效」徽标。 */
  offsetLabel: string;
  /** 留空时的占位：`跟随站点（Asia/Shanghai）`。 */
  placeholder: string;
  /** 字段说明：留空跟随站点 + 覆盖后的解释口径。 */
  hintText: string;
};

/** 生效时区：合法覆盖优先，否则跟随站点时区；日期解析与「此刻」快捷项按它算。 */
export const resolveBitsTimeZone = (override?: string | null): string =>
  resolveEntryTimeZone(override);

/** 时间条时区控件状态；`override` 接受任意历史值，非法值原样带到输入框。 */
export const getBitsTimeZoneFieldState = (override?: unknown): BitsTimeZoneFieldState => {
  const raw = typeof override === 'string' ? override : '';
  const field = resolveEntryTimeZoneField(raw);
  const info = getEntryTimezoneInfo(raw);
  const siteTimeZone = getSiteTimezone();

  return {
    raw,
    effectiveTimeZone: field.timeZone,
    offsetLabel: info.offsetLabel,
    placeholder: `跟随站点（${siteTimeZone}）`,
    hintText: getEntryTimezoneHint()
  };
};

/**
 * 可搜索的 IANA 候选：常用项置顶 + 浏览器支持的完整清单，与站点设置页、blog 时间组同一份，
 * 两边不会各维护一张表；浏览器缺少 `Intl.supportedValuesOf` 时退化为常用项，输入框仍可自由填写。
 */
export const getBitsTimeZoneOptions = (): readonly string[] => getTimeZoneOptions();

/** 写盘用的时区解析结果。 */
export type BitsTimeZoneWrite = {
  /** 要写进 frontmatter 的覆盖值；`undefined` = 跟随站点（不写该键 / 删除该键）。 */
  written: string | undefined;
  /** 生效时区：写回时解释日期与「等于站点时区」比较都用它。 */
  timeZone: string;
  /** 非空但不是合法 IANA 时的字段级 issue；合法或留空为 `null`。 */
  issue: AdminContentValidationIssue | null;
};

/** 写盘计划用的条目时区解析：一次拿齐「写什么值、按哪个时区解释、是否报错」。 */
export const resolveBitsTimeZoneWrite = (override?: string | null): BitsTimeZoneWrite => {
  const field = resolveEntryTimeZoneField(override);

  return {
    // 非法值不落盘：先报 issue，等作者改正或清空（清空 = 跟随站点）。
    written: field.error ? undefined : resolveWrittenEntryTimeZone(override),
    timeZone: field.timeZone,
    issue: field.error ? createAdminContentValidationIssue('timezone', field.error) : null
  };
};
