/**
 * settings 的「收窄层」：把 JSON 里的 unknown 收敛成 schema 类型。
 *
 * 纯函数（hero 图片存在性由调用方注入 probe），不读盘：
 * - 允许值一律来自 `admin-console/theme-shared` 的 `ADMIN_*` 常量与 `isAdmin*` 判定（REUSE-02）；
 * - 非法值一律返回 undefined，由 `resolve` 层回退 legacy / 默认值并记录 `SettingSource`。
 */
import {
  ADMIN_EMAIL_RE,
  ADMIN_HERO_PRESET_SET,
  ADMIN_HOME_INTRO_LINK_KEY_SET,
  ADMIN_LOCALE_RE,
  ADMIN_PAGINATION_PAGE_SIZE_MAX,
  ADMIN_PAGINATION_PAGE_SIZE_MIN,
  ADMIN_SITE_PAGE_GAP_MAX,
  ADMIN_SITE_PAGE_GAP_MIN,
  ADMIN_SITE_RAIL_OFFSET_MAX,
  ADMIN_SITE_RAIL_OFFSET_MIN,
  ADMIN_SITE_TITLE_PERCENT_MAX,
  ADMIN_SITE_TITLE_PERCENT_MIN
} from '../admin-console/theme-shared/constants';
import {
  isAdminArchiveVersionMode,
  isAdminArticleDateDisplayMode,
  isAdminArticleDateGranularity,
  isAdminFilingsScope,
  isAdminFontCoverage,
  isAdminNavId,
  isAdminSidebarDividerVariant,
  isAdminSocialOrderValue,
  matchAllowedHost,
  normalizeAdminSocialIconKey
} from '../admin-console/theme-shared/guards';
import { asThemeFontIdForRole } from '../fonts/registry';
import {
  getHeroImageLocalFilePath,
  normalizeBitsAvatarPath,
  normalizeHeroImageSrc,
  normalizeSiteFaviconPath,
  type SiteFaviconSlot
} from '../../utils/format';
import type {
  ArchiveVersionMode,
  ArticleDateDisplayMode,
  ArticleDateGranularity,
  FontCoverage,
  HeroPresetId,
  HomeIntroLinkKey,
  SidebarDividerVariant,
  SidebarNavId,
  SiteFilingsScope,
  SiteSocialIconKey,
  ThemeFontId,
  ThemeSettingsResolveDeps,
  TypographyRole
} from './schema';

export const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value.trim() : undefined;

export const asNonEmptyString = (value: unknown): string | undefined => {
  const next = asString(value);
  return next ? next : undefined;
};

export const asLocale = (value: unknown): string | undefined => {
  const next = asNonEmptyString(value);
  return next && ADMIN_LOCALE_RE.test(next) ? next : undefined;
};

export const asArticleDateDisplayMode = (value: unknown): ArticleDateDisplayMode | undefined => {
  const next = asNonEmptyString(value);
  return next && isAdminArticleDateDisplayMode(next) ? next : undefined;
};

export const asArticleDateGranularity = (value: unknown): ArticleDateGranularity | undefined =>
  isAdminArticleDateGranularity(value) ? value : undefined;

export const asArchiveVersionMode = (value: unknown): ArchiveVersionMode | undefined => {
  const next = asNonEmptyString(value);
  return next && isAdminArchiveVersionMode(next) ? next : undefined;
};

export const asSingleLineString = (value: unknown, maxLength?: number): string | undefined => {
  const next = asNonEmptyString(value);
  if (!next) return undefined;
  if (next.includes('\n') || next.includes('\r')) return undefined;
  if (typeof maxLength === 'number' && next.length > maxLength) return undefined;
  return next;
};

export const asTrimmedSingleLineString = (value: unknown, maxLength?: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const next = value.trim();
  if (next.includes('\n') || next.includes('\r')) return undefined;
  if (typeof maxLength === 'number' && next.length > maxLength) return undefined;
  return next;
};

export const asNullableSingleLineString = (value: unknown, maxLength?: number): string | null | undefined => {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;

  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.includes('\n') || trimmed.includes('\r')) return undefined;
  if (typeof maxLength === 'number' && trimmed.length > maxLength) return undefined;
  return trimmed;
};

export const asInteger = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Number.isInteger(value) ? value : undefined;
};

export const asPaginationPageSize = (value: unknown): number | undefined => {
  const next = asInteger(value);
  if (next === undefined) return undefined;
  return next >= ADMIN_PAGINATION_PAGE_SIZE_MIN && next <= ADMIN_PAGINATION_PAGE_SIZE_MAX ? next : undefined;
};

export const asFooterStartYear = (value: unknown): number | undefined => {
  const next = asInteger(value);
  if (next === undefined) return undefined;
  const currentYear = new Date().getFullYear();
  return next >= 1900 && next <= currentYear ? next : undefined;
};

/**
 * 窄屏站点标题宽度百分比（`site.titleMaxPercent`）。
 * 非整数 / 越界一律视为「没配」，由默认值兜底（后台表单会给出校验提示）。
 */
export const asSiteTitlePercent = (value: unknown): number | undefined => {
  const next = asInteger(value);
  if (next === undefined) return undefined;
  return next >= ADMIN_SITE_TITLE_PERCENT_MIN && next <= ADMIN_SITE_TITLE_PERCENT_MAX
    ? next
    : undefined;
};

/**
 * 页面外缘间隙（`site.pageGapPx`）。
 * 非整数 / 越界一律视为「没配」，由默认值兜底（后台表单会给出校验提示）。
 */
export const asSitePageGap = (value: unknown): number | undefined => {
  const next = asInteger(value);
  if (next === undefined) return undefined;
  return next >= ADMIN_SITE_PAGE_GAP_MIN && next <= ADMIN_SITE_PAGE_GAP_MAX
    ? next
    : undefined;
};

/**
 * 窄屏浮动列右侧距离（`site.railOffsetPx`）。
 * 非整数 / 越界一律视为「没配」，由默认值兜底（后台表单会给出校验提示）。
 */
export const asSiteRailOffset = (value: unknown): number | undefined => {
  const next = asInteger(value);
  if (next === undefined) return undefined;
  return next >= ADMIN_SITE_RAIL_OFFSET_MIN && next <= ADMIN_SITE_RAIL_OFFSET_MAX
    ? next
    : undefined;
};

export const asPresetSocialOrderValue = (value: unknown): number | undefined => {
  const next = asInteger(value);
  return next !== undefined && isAdminSocialOrderValue(next) ? next : undefined;
};

export const asNullableString = (value: unknown): string | null | undefined => {
  if (value === null) return null;

  const next = asString(value);
  if (next === undefined) return undefined;
  return next || null;
};

export const asHttpsUrl = (value: unknown, allowedHosts?: readonly string[]): string | null | undefined => {
  if (value === null) return null;

  const next = asString(value);
  if (next === undefined) return undefined;
  if (!next) return null;

  try {
    const parsed = new URL(next);
    if (parsed.protocol !== 'https:') return undefined;
    if (allowedHosts?.length) {
      const hostname = parsed.hostname.toLowerCase();
      if (!matchAllowedHost(hostname, allowedHosts)) return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
};

export const asEmailAddress = (value: unknown): string | null | undefined => {
  if (value === null) return null;

  const next = asString(value);
  if (next === undefined) return undefined;
  if (!next) return null;

  const normalized = next.replace(/^mailto:/i, '').trim();
  return ADMIN_EMAIL_RE.test(normalized) ? normalized : undefined;
};

export const asBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

export const asNavId = (value: unknown): SidebarNavId | undefined => {
  if (typeof value !== 'string') return undefined;
  return isAdminNavId(value) ? value : undefined;
};

export const asHeroPresetId = (value: unknown): HeroPresetId | undefined => {
  if (typeof value !== 'string') return undefined;
  return ADMIN_HERO_PRESET_SET.has(value as HeroPresetId) ? (value as HeroPresetId) : undefined;
};

export const asSidebarDividerVariant = (value: unknown): SidebarDividerVariant | undefined => {
  if (typeof value !== 'string') return undefined;
  return isAdminSidebarDividerVariant(value) ? value : undefined;
};

/** 全局字体覆盖策略：只接受 full / common，其余值视为「没配」，由默认 full 兜底。 */
export const asFontCoverage = (value: unknown): FontCoverage | undefined =>
  isAdminFontCoverage(value) ? value : undefined;

export const asSiteFilingsScope = (value: unknown): SiteFilingsScope | undefined => {
  if (typeof value !== 'string') return undefined;
  return isAdminFilingsScope(value) ? value : undefined;
};

export const asTypographyFontId = (role: TypographyRole, value: unknown): ThemeFontId | undefined =>
  asThemeFontIdForRole(role, value);

export const asHeroImageSrc = (
  value: unknown,
  heroImageExists: ThemeSettingsResolveDeps['heroImageExists']
): string | null | undefined => {
  const normalized = normalizeHeroImageSrc(value);
  if (normalized === undefined || normalized === null) return normalized;

  const localFilePath = getHeroImageLocalFilePath(normalized);
  if (!localFilePath) return normalized;

  return heroImageExists(localFilePath) ? normalized : undefined;
};

// 只做格式校验；文件是否存在交给保存期校验（阻断新的坏引用）与渲染期回退——
// 手改 JSON / 切分支导致的文件缺失不应把后台锁进 invalid-settings。
export const asSiteFaviconPath = (slot: SiteFaviconSlot, value: unknown): string | null | undefined =>
  normalizeSiteFaviconPath(slot, value);

export const asBitsAvatarPath = (value: unknown): string | undefined => {
  return normalizeBitsAvatarPath(value);
};

export const asHomeIntroLinkKey = (value: unknown): HomeIntroLinkKey | undefined => {
  if (typeof value !== 'string') return undefined;
  return ADMIN_HOME_INTRO_LINK_KEY_SET.has(value as HomeIntroLinkKey) ? (value as HomeIntroLinkKey) : undefined;
};

export const asSocialIconKey = (value: unknown): SiteSocialIconKey | undefined => {
  return normalizeAdminSocialIconKey(value);
};
