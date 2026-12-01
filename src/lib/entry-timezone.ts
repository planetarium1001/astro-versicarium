import { getSiteTimezone } from '../utils/site-timezone';
import { isValidIanaTimeZone } from '../utils/timezone';

/**
 * 条目时区：frontmatter 顶层 `timezone`（IANA）优先，缺省跟随站点时区。
 *
 * 「条目时区 ?? 站点时区」只在这里实现一次：内容 schema、公开端展示、bits 时刻标签
 * 与客户端后缀都从 `getEntryTimezone` 取生效值，调用方不要各写一份回落逻辑。
 *
 * 本模块自身不读文件系统，也不 import `content.config`（避免 schema ↔ 展示层的循环依赖）；
 * 站点时区的优先级（`SITE_TIMEZONE` > `site.json` > `site.config.mjs`）仍由
 * `utils/site-timezone.ts#getSiteTimezone` 单独负责。
 */

/** 只要求能拿到 `data.timezone`：CollectionEntry 与测试里的条目字面量都能满足。 */
export type EntryTimezoneCarrier = {
  data: {
    timezone?: unknown;
  };
};

/** 合法条目时区：非空、且能被 `Intl` 识别成 IANA 时区名（含 `UTC`）。 */
export const isValidEntryTimezone = (value: unknown): value is string =>
  typeof value === 'string'
  && value.trim().length > 0
  && isValidIanaTimeZone(value.trim());

/** 合法时区取 trim 后的 IANA 名；缺失、空白与非法值都返回 null（由调用方决定报错还是回退）。 */
export const normalizeEntryTimezone = (value: unknown): string | null => {
  if (!isValidEntryTimezone(value)) return null;
  return value.trim();
};

/** 条目生效时区：合法 `frontmatter.timezone` 优先，否则跟随站点时区。 */
export const getEntryTimezone = (entry: EntryTimezoneCarrier): string =>
  normalizeEntryTimezone(entry.data.timezone) ?? getSiteTimezone();

/**
 * 时区字段的字段级报错文案：内容 schema 校验用这一句；后台表单校验应复用同一句，
 * 避免「保存时能过、构建时才炸」或两处文案各说一套。
 */
export const formatEntryTimezoneError = (field = 'timezone'): string =>
  `${field} 必须是 IANA 时区（示例：Asia/Shanghai）`;
