/**
 * settings 的后台（editor）层：把 resolved 设置 canonicalize 成可编辑快照、算 revision、比对原始 JSON。
 *
 * 这里只有纯变换（canonicalize 是后台表单的唯一入口），IO 由 `read.ts` 提供；
 * `theme-settings.ts` barrel 只 re-export 同名入口，后台页面与 API 不感知拆分。
 */
import { createHash } from 'node:crypto';
import { canonicalizeAdminThemeSettings, createAdminWritableThemeSettingsGroups } from '../admin-console/theme-shared/canonicalize';
import { getAdminThemeSettingsMismatchPaths } from '../admin-console/theme-shared/change-preview';
import { fillAdminThemeSettingsGroupCompatibilityDefaults } from '../admin-console/theme-shared/compatibility';
import { getAdminFooterStartYearMax } from '../admin-console/theme-shared/guards';
import { SETTINGS_FILE_GROUPS } from './schema';
import {
  cloneHomeIntroLinks,
  cloneNavItems,
  clonePresetSocialOrder,
  cloneSocialCustomItems,
  cloneThemeSettingsSources
} from './defaults';
import { createThemeSettingsReadDiagnostic } from './diagnostics';
import type {
  EditableThemeSettingsSnapshot,
  ThemeSettingsEditablePayload,
  ThemeSettingsRawSources,
  ThemeSettingsReadDiagnostic,
  ThemeSettingsResolved
} from './schema';

export const THEME_SETTINGS_INVALID_MESSAGE =
  '检测到 settings JSON 配置文件损坏，Theme Console 已停止读取并禁止保存，请先修复对应文件后再重试';

export const collectThemeSettingsSchemaDiagnostics = (
  rawSettings: ThemeSettingsRawSources,
  resolved: ThemeSettingsResolved
): ThemeSettingsReadDiagnostic[] => {
  const editableSnapshot = buildEditableThemeSettingsSnapshot(resolved);
  const canonicalGroups = createAdminWritableThemeSettingsGroups(editableSnapshot);
  const diagnostics: ThemeSettingsReadDiagnostic[] = [];

  for (const group of SETTINGS_FILE_GROUPS) {
    const rawGroup = rawSettings[group];
    if (!rawGroup) continue;

    const comparableRawGroup = fillAdminThemeSettingsGroupCompatibilityDefaults(group, rawGroup, canonicalGroups[group]);
    const mismatchPaths = getAdminThemeSettingsMismatchPaths(comparableRawGroup, canonicalGroups[group], 'exact');
    if (!mismatchPaths.length) continue;

    const summarizedPaths = mismatchPaths.slice(0, 6);
    const suffix = mismatchPaths.length > summarizedPaths.length ? ' 等' : '';
    diagnostics.push(
      createThemeSettingsReadDiagnostic(
        group,
        'schema-mismatch',
        `以下字段会在读取时被静默修补：${summarizedPaths.join(', ')}${suffix}`
      )
    );
  }

  return diagnostics;
};

export const toEditableThemeSettingsPayload = (
  resolved: ThemeSettingsResolved
): ThemeSettingsEditablePayload => {
  const snapshot = buildEditableThemeSettingsSnapshot(resolved);

  return {
    revision: hashEditableThemeSettingsSnapshot(snapshot),
    settings: snapshot,
    sources: cloneThemeSettingsSources(resolved.sources)
  };
};

export const canonicalizeEditableThemeSettingsSnapshot = (
  snapshot: EditableThemeSettingsSnapshot
): EditableThemeSettingsSnapshot =>
  canonicalizeAdminThemeSettings(snapshot, {
    footerStartYearMax: getAdminFooterStartYearMax()
  });

export const buildEditableThemeSettingsSnapshot = (
  resolved: ThemeSettingsResolved
): EditableThemeSettingsSnapshot =>
  canonicalizeEditableThemeSettingsSnapshot({
    site: {
      title: resolved.settings.site.title,
      description: resolved.settings.site.description,
      defaultLocale: resolved.settings.site.defaultLocale,
      timezone: resolved.settings.site.timezone,
      titleMaxPercent: resolved.settings.site.titleMaxPercent,
      pageGapPx: resolved.settings.site.pageGapPx,
      railOffsetPx: resolved.settings.site.railOffsetPx,
      footer: {
        ...resolved.settings.site.footer
      },
      adminOverview: {
        ...resolved.settings.site.adminOverview
      },
      filings: {
        scope: resolved.settings.site.filings.scope,
        icp: { ...resolved.settings.site.filings.icp },
        police: { ...resolved.settings.site.filings.police }
      },
      favicon: {
        ...resolved.settings.site.favicon
      },
      socialLinks: {
        github: resolved.settings.site.socialLinks.github,
        x: resolved.settings.site.socialLinks.x,
        email: resolved.settings.site.socialLinks.email,
        presetOrder: clonePresetSocialOrder(resolved.settings.site.socialLinks.presetOrder),
        custom: cloneSocialCustomItems(resolved.settings.site.socialLinks.custom)
      }
    },
    shell: {
      brandTitle: resolved.settings.shell.brandTitle,
      titleNarrow: resolved.settings.shell.titleNarrow,
      quote: resolved.settings.shell.quote,
      nav: cloneNavItems(resolved.settings.shell.nav)
    },
    home: {
      ...resolved.settings.home,
      introMoreLinks: cloneHomeIntroLinks(resolved.settings.home.introMoreLinks)
    },
    page: {
      listRss: { ...resolved.settings.page.listRss },
      blog: { ...resolved.settings.page.blog },
      projects: { ...resolved.settings.page.projects },
      archive: { ...resolved.settings.page.archive },
      pagination: {
        home: { ...resolved.settings.page.pagination.home },
        blog: { ...resolved.settings.page.pagination.blog },
        bits: { ...resolved.settings.page.pagination.bits },
        devlog: { ...resolved.settings.page.pagination.devlog },
        archive: { ...resolved.settings.page.pagination.archive }
      },
      bits: {
        title: resolved.settings.page.bits.title,
        subtitle: resolved.settings.page.bits.subtitle,
        defaultAuthor: {
          ...resolved.settings.page.bits.defaultAuthor
        }
      },
      devlog: { ...resolved.settings.page.devlog },
      about: { ...resolved.settings.page.about }
    },
    ui: {
      codeBlock: { ...resolved.settings.ui.codeBlock },
      readingMode: { ...resolved.settings.ui.readingMode },
      floatStack: { ...resolved.settings.ui.floatStack },
      viewStats: { ...resolved.settings.ui.viewStats },
      sidebarActions: { ...resolved.settings.ui.sidebarActions },
      articleMeta: { ...resolved.settings.ui.articleMeta },
      cardDateDisplay: resolved.settings.ui.cardDateDisplay,
      layout: { ...resolved.settings.ui.layout },
      typography: { ...resolved.settings.ui.typography },
      fontCoverage: resolved.settings.ui.fontCoverage,
      entryVersionName: resolved.settings.ui.entryVersionName,
      entrySeriesMode: resolved.settings.ui.entrySeriesMode,
      entrySeriesOrder: resolved.settings.ui.entrySeriesOrder
    }
  });

export const hashEditableThemeSettingsSnapshot = (snapshot: EditableThemeSettingsSnapshot): string => {
  const hash = createHash('sha1');
  hash.update(JSON.stringify(snapshot));
  return hash.digest('hex');
};
