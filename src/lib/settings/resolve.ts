/**
 * settings 纯解析入口：把五组原始 JSON 收敛成 `ThemeSettingsResolved`（settings + sources）。
 *
 * FUNC-04：IO 全部在 `read.ts`（reader / cache / revision），这里只有纯函数——
 * 同一份 `(raw, legacy, deps)` 必然得到同一份结果，可脱离文件系统单测。
 */
import { ADMIN_HERO_IMAGE_ALT_MAX_LENGTH } from '../admin-console/theme-shared/constants';
import {
  asBoolean,
  asHeroImageSrc,
  asHeroPresetId,
  asNonEmptyString,
  asSingleLineString
} from './coerce';
import {
  DEFAULT_HOME,
  DEFAULT_SHELL,
  LEGACY_INTRO_LEAD,
  LEGACY_INTRO_MORE,
  LEGACY_NAV,
  LEGACY_QUOTE,
  cloneHomeIntroLinks,
  cloneNavItems
} from './defaults';
import { normalizeSidebarNavItems, parseHomeIntroLinks, parseSidebarNav } from './normalize';
import { resolveValue } from './resolve-value';
import { resolvePageSettings } from './resolve-page';
import { resolveSiteSettings } from './resolve-site';
import { resolveUiSettings } from './resolve-ui';
import type {
  HomeSettings,
  ShellSettings,
  ThemeSettingsLegacySources,
  ThemeSettingsRawSources,
  ThemeSettingsResolveDeps,
  ThemeSettingsResolved,
  ThemeSettingsSources
} from './schema';

const resolveShellSettings = (
  raw: ThemeSettingsRawSources,
  legacy: ThemeSettingsLegacySources
): { settings: ShellSettings; sources: ThemeSettingsSources['shell'] } => {
  const shellJson = raw.shell;
  const siteJson = raw.site;

  const brandTitle = resolveValue(
    asNonEmptyString(shellJson?.brandTitle),
    asNonEmptyString(legacy.shellBrandTitle),
    DEFAULT_SHELL.brandTitle
  );
  // 窄屏标题与侧栏站点名同组：空 / 全空白与非字符串视为未设置，回落 null 由渲染层接 `brandTitle`。
  // siteJson 的同名键是旧位置，作为兼容来源保留。
  const titleNarrow = resolveValue<string | null>(
    asNonEmptyString(shellJson?.titleNarrow),
    asNonEmptyString(siteJson?.titleNarrow),
    DEFAULT_SHELL.titleNarrow
  );
  const quote = resolveValue(
    asNonEmptyString(shellJson?.quote),
    LEGACY_QUOTE,
    DEFAULT_SHELL.quote
  );
  const nav = resolveValue(
    parseSidebarNav(shellJson?.nav),
    cloneNavItems(LEGACY_NAV),
    cloneNavItems(DEFAULT_SHELL.nav)
  );
  const normalizedNav = normalizeSidebarNavItems(nav.value);

  return {
    settings: {
      brandTitle: brandTitle.value,
      titleNarrow: titleNarrow.value,
      quote: quote.value,
      nav: cloneNavItems(normalizedNav)
    },
    sources: {
      brandTitle: brandTitle.source,
      titleNarrow: titleNarrow.source,
      quote: quote.source,
      nav: nav.source
    }
  };
};

const resolveHomeSettings = (
  raw: ThemeSettingsRawSources,
  deps: ThemeSettingsResolveDeps
): { settings: HomeSettings; sources: ThemeSettingsSources['home'] } => {
  const homeJson = raw.home;


  const introLead = resolveValue(
    asNonEmptyString(homeJson?.introLead),
    LEGACY_INTRO_LEAD,
    DEFAULT_HOME.introLead
  );
  const introMore = resolveValue(
    asNonEmptyString(homeJson?.introMore),
    LEGACY_INTRO_MORE,
    DEFAULT_HOME.introMore
  );
  const introMoreLinks = resolveValue(
    parseHomeIntroLinks(homeJson?.introMoreLinks),
    undefined,
    cloneHomeIntroLinks(DEFAULT_HOME.introMoreLinks)
  );
  const showIntroLead = resolveValue(
    asBoolean(homeJson?.showIntroLead),
    undefined,
    DEFAULT_HOME.showIntroLead
  );
  const showIntroMore = resolveValue(
    asBoolean(homeJson?.showIntroMore),
    undefined,
    DEFAULT_HOME.showIntroMore
  );
  const heroPresetId = resolveValue(
    asHeroPresetId(homeJson?.heroPresetId),
    DEFAULT_HOME.heroPresetId,
    DEFAULT_HOME.heroPresetId
  );
  const heroImageSrc = resolveValue<string | null>(
    asHeroImageSrc(homeJson?.heroImageSrc, deps.heroImageExists),
    undefined,
    DEFAULT_HOME.heroImageSrc
  );
  const heroImageAlt = resolveValue(
    asSingleLineString(homeJson?.heroImageAlt, ADMIN_HERO_IMAGE_ALT_MAX_LENGTH),
    undefined,
    DEFAULT_HOME.heroImageAlt
  );
  return {
    settings: {
      introLead: introLead.value,
      introMore: introMore.value,
      introMoreLinks: cloneHomeIntroLinks(introMoreLinks.value),
      showIntroLead: showIntroLead.value,
      showIntroMore: showIntroMore.value,
      heroPresetId: heroPresetId.value,
      heroImageSrc: heroImageSrc.value,
      heroImageAlt: heroImageAlt.value
    },
    sources: {
      introLead: introLead.source,
      introMore: introMore.source,
      introMoreLinks: introMoreLinks.source,
      showIntroLead: showIntroLead.source,
      showIntroMore: showIntroMore.source,
      heroPresetId: heroPresetId.source,
      heroImageSrc: heroImageSrc.source,
      heroImageAlt: heroImageAlt.source
    }
  };
};

/**
 * 五组解析的组合器。`legacy` 只补站点身份/品牌字段（`site.config.mjs` 的历史配置），
 * 其余历史默认值来自 `defaults.ts`；`deps` 注入环境时区与文件存在性探测，本函数不碰 IO。
 */
export const resolveThemeSettings = (
  raw: ThemeSettingsRawSources,
  legacy: ThemeSettingsLegacySources,
  deps: Partial<ThemeSettingsResolveDeps> = {}
): ThemeSettingsResolved => {
  const resolvedDeps: ThemeSettingsResolveDeps = {
    heroImageExists: deps.heroImageExists ?? (() => true),
    envTimezone: deps.envTimezone ?? null
  };

  const site = resolveSiteSettings(raw, legacy, resolvedDeps);
  const shell = resolveShellSettings(raw, legacy);
  const home = resolveHomeSettings(raw, resolvedDeps);
  const page = resolvePageSettings(raw, legacy);
  const ui = resolveUiSettings(raw);

  return {
    settings: {
      site: site.settings,
      shell: shell.settings,
      home: home.settings,
      page: page.settings,
      ui: ui.settings
    },
    sources: {
      site: site.sources,
      shell: shell.sources,
      home: home.sources,
      page: page.sources,
      ui: ui.sources
    }
  };
};
