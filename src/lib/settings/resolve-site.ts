/**
 * site 组解析：站点身份、页脚、备案、图标、社交链接与「预设 + 自定义」社交排序。
 *
 * 纯函数：环境时区由调用方传入（`envTimezone`），不读 `process.env`；文件存在性探测同样注入。
 */
import { isRecord } from '../is-record';
import { normalizeSiteFilingIconPath } from '../../utils/format';
import { resolveSiteTimezone } from '../../utils/site-timezone';
import {
  ADMIN_FILINGS_NUMBER_MAX_LENGTH,
  ADMIN_GITHUB_HOSTS,
  ADMIN_ICP_FILING_HOSTS,
  ADMIN_OVERVIEW_HIDDEN_MESSAGE_MAX_LENGTH,
  ADMIN_POLICE_FILING_HOSTS,
  ADMIN_X_HOSTS
} from '../admin-console/theme-shared/constants';
import {
  asBoolean,
  asEmailAddress,
  asFooterStartYear,
  asHttpsUrl,
  asLocale,
  asNonEmptyString,
  asNullableSingleLineString,
  asPresetSocialOrderValue,
  asSiteFaviconPath,
  asSiteFilingsScope,
  asSitePageGap,
  asSiteRailOffset,
  asSiteTitlePercent,
  asSingleLineString
} from './coerce';
import {
  DEFAULT_SITE,
  LEGACY_FOOTER_COPYRIGHT,
  LEGACY_FOOTER_SHOW_CURRENT_YEAR,
  LEGACY_FOOTER_START_YEAR,
  LEGACY_SOCIAL_LINKS,
  clonePresetSocialOrder,
  cloneResolvedSocialItems,
  cloneSocialCustomItems
} from './defaults';
import { buildResolvedSocialItems, normalizeSocialOrderState, parseSocialCustomItems } from './normalize';
import { resolveValue } from './resolve-value';
import type {
  SiteFilingsScope,
  SiteSettings,
  ThemeSettingsLegacySources,
  ThemeSettingsRawSources,
  ThemeSettingsResolveDeps,
  ThemeSettingsSources
} from './schema';

/**
 * 站点时区与 `src/utils/site-timezone.ts` 的 `resolveSiteTimezone` 同一优先级（ARCH-03）：
 * `SITE_TIMEZONE` > `site.json` 的 `timezone` > 默认值。
 * 环境变量由调用方传入，解析函数本身不读 `process.env`（FUNC-04）。
 */
const resolveSiteTimezoneSetting = (
  siteJsonTimezone: unknown,
  envTimezone: string | null
): { value: string; source: ThemeSettingsSources['site']['timezone'] } => {
  const resolved = resolveSiteTimezone({
    envTimezone,
    siteJsonTimezone,
    fallback: DEFAULT_SITE.timezone
  });
  return {
    value: resolved.timezone,
    source: resolved.source === 'env'
      ? 'env'
      : resolved.source === 'site-json'
        ? 'new'
        : 'default'
  };
};

export const resolveSiteSettings = (
  raw: ThemeSettingsRawSources,
  legacy: ThemeSettingsLegacySources,
  deps: ThemeSettingsResolveDeps
): { settings: SiteSettings; sources: ThemeSettingsSources['site'] } => {
  const siteJson = raw.site;
  const siteFooterJson = isRecord(siteJson?.footer) ? siteJson.footer : undefined;
  const siteAdminOverviewJson = isRecord(siteJson?.adminOverview) ? siteJson.adminOverview : undefined;
  const siteFilingsJson = isRecord(siteJson?.filings) ? siteJson.filings : undefined;
  const siteFilingsIcpJson = isRecord(siteFilingsJson?.icp) ? siteFilingsJson.icp : undefined;
  const siteFilingsPoliceJson = isRecord(siteFilingsJson?.police) ? siteFilingsJson.police : undefined;
  const siteFaviconJson = isRecord(siteJson?.favicon) ? siteJson.favicon : undefined;
  const siteSocialLinksJson = isRecord(siteJson?.socialLinks) ? siteJson.socialLinks : undefined;
  const siteSocialPresetOrderJson = isRecord(siteSocialLinksJson?.presetOrder) ? siteSocialLinksJson.presetOrder : undefined;
  const title = resolveValue(
    asNonEmptyString(siteJson?.title),
    asNonEmptyString(legacy.siteTitle),
    DEFAULT_SITE.title
  );
  const description = resolveValue(
    asNonEmptyString(siteJson?.description),
    asNonEmptyString(legacy.siteDescription),
    DEFAULT_SITE.description
  );
  const defaultLocale = resolveValue(
    asLocale(siteJson?.defaultLocale),
    undefined,
    DEFAULT_SITE.defaultLocale
  );
  const timezone = resolveSiteTimezoneSetting(siteJson?.timezone, deps.envTimezone);
  const footerCopyright = resolveValue(
    asNonEmptyString(siteFooterJson?.copyright),
    LEGACY_FOOTER_COPYRIGHT,
    DEFAULT_SITE.footer.copyright
  );
  const footerStartYear = resolveValue(
    asFooterStartYear(siteFooterJson?.startYear),
    LEGACY_FOOTER_START_YEAR,
    DEFAULT_SITE.footer.startYear
  );
  const footerShowCurrentYear = resolveValue(
    asBoolean(siteFooterJson?.showCurrentYear),
    LEGACY_FOOTER_SHOW_CURRENT_YEAR,
    DEFAULT_SITE.footer.showCurrentYear
  );
  const siteTitlePercent = resolveValue(
    asSiteTitlePercent(siteJson?.titleMaxPercent),
    undefined,
    DEFAULT_SITE.titleMaxPercent
  );
  const sitePageGap = resolveValue(
    asSitePageGap(siteJson?.pageGapPx),
    undefined,
    DEFAULT_SITE.pageGapPx
  );
  const siteRailOffset = resolveValue(
    asSiteRailOffset(siteJson?.railOffsetPx),
    undefined,
    DEFAULT_SITE.railOffsetPx
  );
  const adminOverviewPublicVisible = resolveValue(
    asBoolean(siteAdminOverviewJson?.publicVisible),
    undefined,
    DEFAULT_SITE.adminOverview.publicVisible
  );
  const adminOverviewHiddenMessage = resolveValue(
    asSingleLineString(siteAdminOverviewJson?.hiddenMessage, ADMIN_OVERVIEW_HIDDEN_MESSAGE_MAX_LENGTH),
    undefined,
    DEFAULT_SITE.adminOverview.hiddenMessage
  );
  const filingsScope = resolveValue<SiteFilingsScope>(
    asSiteFilingsScope(siteFilingsJson?.scope),
    undefined,
    DEFAULT_SITE.filings.scope
  );
  const filingsIcpNumber = resolveValue<string | null>(
    asNullableSingleLineString(siteFilingsIcpJson?.number, ADMIN_FILINGS_NUMBER_MAX_LENGTH),
    undefined,
    DEFAULT_SITE.filings.icp.number
  );
  const filingsIcpLink = resolveValue<string | null>(
    asHttpsUrl(siteFilingsIcpJson?.link, ADMIN_ICP_FILING_HOSTS),
    undefined,
    DEFAULT_SITE.filings.icp.link
  );
  const filingsPoliceNumber = resolveValue<string | null>(
    asNullableSingleLineString(siteFilingsPoliceJson?.number, ADMIN_FILINGS_NUMBER_MAX_LENGTH),
    undefined,
    DEFAULT_SITE.filings.police.number
  );
  const filingsPoliceLink = resolveValue<string | null>(
    asHttpsUrl(siteFilingsPoliceJson?.link, ADMIN_POLICE_FILING_HOSTS),
    undefined,
    DEFAULT_SITE.filings.police.link
  );
  const filingsPoliceIcon = resolveValue<string | null>(
    normalizeSiteFilingIconPath(siteFilingsPoliceJson?.icon),
    undefined,
    DEFAULT_SITE.filings.police.icon
  );
  const faviconSvg = resolveValue<string | null>(
    asSiteFaviconPath('svg', siteFaviconJson?.svg),
    undefined,
    DEFAULT_SITE.favicon.svg
  );
  const faviconPng = resolveValue<string | null>(
    asSiteFaviconPath('png', siteFaviconJson?.png),
    undefined,
    DEFAULT_SITE.favicon.png
  );
  const faviconAppleTouchIcon = resolveValue<string | null>(
    asSiteFaviconPath('appleTouchIcon', siteFaviconJson?.appleTouchIcon),
    undefined,
    DEFAULT_SITE.favicon.appleTouchIcon
  );
  const socialLinksGithub = resolveValue(
    asHttpsUrl(siteSocialLinksJson?.github, ADMIN_GITHUB_HOSTS),
    LEGACY_SOCIAL_LINKS.github,
    DEFAULT_SITE.socialLinks.github
  );
  const socialLinksX = resolveValue(
    asHttpsUrl(siteSocialLinksJson?.x, ADMIN_X_HOSTS),
    LEGACY_SOCIAL_LINKS.x,
    DEFAULT_SITE.socialLinks.x
  );
  const socialLinksEmail = resolveValue(
    asEmailAddress(siteSocialLinksJson?.email),
    LEGACY_SOCIAL_LINKS.email,
    DEFAULT_SITE.socialLinks.email
  );
  const socialLinksGithubOrder = resolveValue(
    asPresetSocialOrderValue(siteSocialPresetOrderJson?.github),
    LEGACY_SOCIAL_LINKS.presetOrder.github,
    DEFAULT_SITE.socialLinks.presetOrder.github
  );
  const socialLinksXOrder = resolveValue(
    asPresetSocialOrderValue(siteSocialPresetOrderJson?.x),
    LEGACY_SOCIAL_LINKS.presetOrder.x,
    DEFAULT_SITE.socialLinks.presetOrder.x
  );
  const socialLinksEmailOrder = resolveValue(
    asPresetSocialOrderValue(siteSocialPresetOrderJson?.email),
    LEGACY_SOCIAL_LINKS.presetOrder.email,
    DEFAULT_SITE.socialLinks.presetOrder.email
  );
  const socialLinksCustom = resolveValue(
    parseSocialCustomItems(siteSocialLinksJson?.custom),
    undefined,
    DEFAULT_SITE.socialLinks.custom
  );

  const normalizedSocialOrderState = normalizeSocialOrderState(
    {
      github: socialLinksGithubOrder.value,
      x: socialLinksXOrder.value,
      email: socialLinksEmailOrder.value
    },
    socialLinksCustom.value
  );
  const customSocialItems = cloneSocialCustomItems(normalizedSocialOrderState.customItems);
  const presetSocialOrder = clonePresetSocialOrder(normalizedSocialOrderState.presetOrder);
  const resolvedSocialItems = buildResolvedSocialItems(
    {
      github: socialLinksGithub.value,
      x: socialLinksX.value,
      email: socialLinksEmail.value,
      presetOrder: presetSocialOrder
    },
    customSocialItems
  );

  return {
    settings: {
      title: title.value,
      description: description.value,
      defaultLocale: defaultLocale.value,
      timezone: timezone.value,
      titleMaxPercent: siteTitlePercent.value,
      pageGapPx: sitePageGap.value,
      railOffsetPx: siteRailOffset.value,
      footer: {
        startYear: footerStartYear.value,
        showCurrentYear: footerShowCurrentYear.value,
        copyright: footerCopyright.value
      },
      adminOverview: {
        publicVisible: adminOverviewPublicVisible.value,
        hiddenMessage: adminOverviewHiddenMessage.value
      },
      filings: {
        scope: filingsScope.value,
        icp: {
          number: filingsIcpNumber.value,
          link: filingsIcpLink.value
        },
        police: {
          number: filingsPoliceNumber.value,
          link: filingsPoliceLink.value,
          icon: filingsPoliceIcon.value
        }
      },
      favicon: {
        svg: faviconSvg.value,
        png: faviconPng.value,
        appleTouchIcon: faviconAppleTouchIcon.value
      },
      socialLinks: {
        github: socialLinksGithub.value,
        x: socialLinksX.value,
        email: socialLinksEmail.value,
        presetOrder: clonePresetSocialOrder(presetSocialOrder),
        custom: cloneSocialCustomItems(customSocialItems),
        resolvedSocialItems: cloneResolvedSocialItems(resolvedSocialItems)
      }
    },
    sources: {
      title: title.source,
      description: description.source,
      defaultLocale: defaultLocale.source,
      timezone: timezone.source,
      footerStartYear: footerStartYear.source,
      footerShowCurrentYear: footerShowCurrentYear.source,
      footerCopyright: footerCopyright.source,
      adminOverviewPublicVisible: adminOverviewPublicVisible.source,
      adminOverviewHiddenMessage: adminOverviewHiddenMessage.source,
      filingsScope: filingsScope.source,
      filingsIcpNumber: filingsIcpNumber.source,
      filingsIcpLink: filingsIcpLink.source,
      filingsPoliceNumber: filingsPoliceNumber.source,
      filingsPoliceLink: filingsPoliceLink.source,
      filingsPoliceIcon: filingsPoliceIcon.source,
      faviconSvg: faviconSvg.source,
      faviconPng: faviconPng.source,
      faviconAppleTouchIcon: faviconAppleTouchIcon.source,
      socialLinksGithub: socialLinksGithub.source,
      socialLinksX: socialLinksX.source,
      socialLinksEmail: socialLinksEmail.source,
      socialLinksGithubOrder: socialLinksGithubOrder.source,
      socialLinksXOrder: socialLinksXOrder.source,
      socialLinksEmailOrder: socialLinksEmailOrder.source,
      socialLinksCustom: socialLinksCustom.source
    }
  };
};
