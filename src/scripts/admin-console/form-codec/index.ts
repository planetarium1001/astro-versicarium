import { flattenFormCodecContext, type FormCodecContext } from './context';
import { createHomeIntroCodec } from './home-intro';
import { createNavSocialCodec } from './nav-social';
import { createPreviewCodec } from './previews';
import { createSettingsCodec } from './settings';

export const createFormCodec = (context: FormCodecContext) => {
  const fields = flattenFormCodecContext(context);
  const homeIntro = createHomeIntroCodec(fields);
  const navSocial = createNavSocialCodec(fields);
  const previews = createPreviewCodec(fields);
  const settings = createSettingsCodec(fields, { homeIntro, navSocial, previews });

  return {
    canonicalize: settings.canonicalize,
    collectSettings: settings.collectSettings,
    applySettings: settings.applySettings,
    collectHomeIntroLinks: homeIntro.collectHomeIntroLinks,
    refreshArticleMetaPreview: previews.refreshArticleMetaPreview,
    refreshViewStatsPreview: previews.refreshViewStatsPreview,
    refreshEntryVersionPreview: previews.refreshEntryVersionPreview,
    refreshEntrySeriesPreview: previews.refreshEntrySeriesPreview,
    refreshFontCoveragePreview: settings.refreshFontCoveragePreview,
    refreshHomeIntroPreview: homeIntro.refreshHomeIntroPreview,
    syncAdminOverviewControls: previews.syncAdminOverviewControls,
    syncSidebarActionControls: previews.syncSidebarActionControls,
    syncHomeIntroLinkControls: homeIntro.syncHomeIntroLinkControls,
    syncListRssControls: previews.syncListRssControls,
    syncHeroControls: previews.syncHeroControls,
    refreshFooterPreview: previews.refreshFooterPreview,
    refreshFilingsPreview: previews.refreshFilingsPreview,
    syncFooterYearControls: previews.syncFooterYearControls
  };
};
