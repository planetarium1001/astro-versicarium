import { formatDateTimeInTimeZone } from '../utils/format';
import { getTimeZoneShortName } from '../lib/display-date';

const getVisitorTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/**
 * 只本地化 `data-date-kind="datetime"` 的 <time>。
 *
 * `data-site-timezone` 承载的是条目生效时区（frontmatter `timezone`，缺省站点时区；
 * 属性名沿用「站点时区」的历史命名，值由 ArticleLayout 按条目解析后注入），
 * 时间文本始终是该生效时区的墙上时间（服务端已经按它渲染）：
 * - 访客时区 == 生效时区：保持 `label + YYYY-MM-DD HH:mm`，不加任何时区后缀；
 * - 否则：时间不变，只在后面追加上生效时区的短名（Asia/Shanghai → CST、Asia/Tokyo → UTC+9）。
 * title 仍保留偏移/时区名，便于悬停查看。
 */
export const localizeArticleDateTimes = ({
  visitorTimeZone = getVisitorTimeZone()
}: { visitorTimeZone?: string } = {}): void => {
  const elements = Array.from(document.querySelectorAll<HTMLTimeElement>('time[data-site-timezone]'));

  for (const element of elements) {
    const displayTimeZone = element.dataset.siteTimezone?.trim();
    if (!displayTimeZone || element.dataset.dateKind !== 'datetime') continue;

    const date = new Date(element.getAttribute('datetime') ?? '');
    if (Number.isNaN(date.valueOf())) continue;

    const label = element.dataset.dateLabel ?? '';
    const displayText = formatDateTimeInTimeZone(date, displayTimeZone);

    if (visitorTimeZone === displayTimeZone) {
      element.textContent = `${label}${displayText}`;
      continue;
    }

    element.textContent = `${label}${displayText} ${getTimeZoneShortName(displayTimeZone, date)}`;
    const displayOffset = element.dataset.siteOffset;
    if (displayOffset) {
      element.title = `${displayOffset}（${displayTimeZone}）`;
    }
  }
};

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => localizeArticleDateTimes(), { once: true });
  } else {
    localizeArticleDateTimes();
  }
}
