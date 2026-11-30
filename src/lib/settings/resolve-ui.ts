/**
 * ui 组解析：代码块 / 阅读模式 / 浮动列 / 浏览统计 / 侧栏动作 / 文章元信息 / 排版字体 / 系列呈现。
 *
 * 纯函数：字体 id 与系列档位都委托各自的注册表（`fonts/registry`、`entry-display`）判定，
 * 不在 settings 层另写枚举。
 */
import { isRecord } from '../is-record';
import {
  ADMIN_ARTICLE_DATE_GRANULARITY_DEFAULT,
  ADMIN_ARTICLE_META_DATE_LABEL_MAX_LENGTH,
  ADMIN_VIEW_STATS_LABEL_MAX_LENGTH
} from '../admin-console/theme-shared/constants';
import {
  normalizeEntrySeriesMode,
  normalizeEntrySeriesOrder,
  normalizeEntryVersionNameMode
} from '../entry-display';
import {
  asArticleDateDisplayMode,
  asArticleDateGranularity,
  asBoolean,
  asFontCoverage,
  asSidebarDividerVariant,
  asTrimmedSingleLineString,
  asTypographyFontId
} from './coerce';
import { DEFAULT_UI } from './defaults';
import { resolveValue } from './resolve-value';
import type {
  EntrySeriesMode,
  EntrySeriesOrder,
  EntryVersionNameMode,
  FontCoverage,
  ThemeSettingsRawSources,
  ThemeSettingsSources,
  UiSettings
} from './schema';

export const resolveUiSettings = (
  raw: ThemeSettingsRawSources
): { settings: UiSettings; sources: ThemeSettingsSources['ui'] } => {
  const uiJson = raw.ui;
  const uiCodeBlock = isRecord(uiJson?.codeBlock) ? uiJson.codeBlock : undefined;
  const uiReadingMode = isRecord(uiJson?.readingMode) ? uiJson.readingMode : undefined;
  const uiFloatStack = isRecord(uiJson?.floatStack) ? uiJson.floatStack : undefined;
  const uiViewStats = isRecord(uiJson?.viewStats) ? uiJson.viewStats : undefined;
  const uiSidebarActions = isRecord(uiJson?.sidebarActions) ? uiJson.sidebarActions : undefined;
  const uiArticleMeta = isRecord(uiJson?.articleMeta) ? uiJson.articleMeta : undefined;
  const uiLayout = isRecord(uiJson?.layout) ? uiJson.layout : undefined;
  const uiTypography = isRecord(uiJson?.typography) ? uiJson.typography : undefined;
  const fontCoverage = resolveValue<FontCoverage>(
    asFontCoverage(uiJson?.fontCoverage),
    undefined,
    DEFAULT_UI.fontCoverage
  );
  const entryVersionName = resolveValue<EntryVersionNameMode>(
    uiJson?.entryVersionName === undefined ? undefined : normalizeEntryVersionNameMode(uiJson.entryVersionName),
    undefined,
    DEFAULT_UI.entryVersionName
  );
  // 系列呈现的两个键同样是「后加的顶层标量」：旧 ui.json 里没有这两个键时回落到默认档，
  // 非法值由 normalize 收敛到默认，读取期不因此把后台锁进 invalid-settings。
  const entrySeriesMode = resolveValue<EntrySeriesMode>(
    uiJson?.entrySeriesMode === undefined ? undefined : normalizeEntrySeriesMode(uiJson.entrySeriesMode),
    undefined,
    DEFAULT_UI.entrySeriesMode
  );
  const entrySeriesOrder = resolveValue<EntrySeriesOrder>(
    uiJson?.entrySeriesOrder === undefined ? undefined : normalizeEntrySeriesOrder(uiJson.entrySeriesOrder),
    undefined,
    DEFAULT_UI.entrySeriesOrder
  );

  const showLineNumbers = resolveValue(
    asBoolean(uiCodeBlock?.showLineNumbers),
    DEFAULT_UI.codeBlock.showLineNumbers,
    DEFAULT_UI.codeBlock.showLineNumbers
  );
  const showReadingEntry = resolveValue(
    asBoolean(uiReadingMode?.showEntry),
    DEFAULT_UI.readingMode.showEntry,
    DEFAULT_UI.readingMode.showEntry
  );
  const showResumeReading = resolveValue(
    asBoolean(uiFloatStack?.showResumeReading),
    DEFAULT_UI.floatStack.showResumeReading,
    DEFAULT_UI.floatStack.showResumeReading
  );
  const showScrollTop = resolveValue(
    asBoolean(uiFloatStack?.showScrollTop),
    DEFAULT_UI.floatStack.showScrollTop,
    DEFAULT_UI.floatStack.showScrollTop
  );
  const showViewStatsPv = resolveValue(
    asBoolean(uiViewStats?.showPv),
    DEFAULT_UI.viewStats.showPv,
    DEFAULT_UI.viewStats.showPv
  );
  const viewStatsPvLabel = resolveValue(
    asTrimmedSingleLineString(uiViewStats?.pvLabel, ADMIN_VIEW_STATS_LABEL_MAX_LENGTH),
    undefined,
    DEFAULT_UI.viewStats.pvLabel
  );
  const showViewStatsUv = resolveValue(
    asBoolean(uiViewStats?.showUv),
    DEFAULT_UI.viewStats.showUv,
    DEFAULT_UI.viewStats.showUv
  );
  const viewStatsUvLabel = resolveValue(
    asTrimmedSingleLineString(uiViewStats?.uvLabel, ADMIN_VIEW_STATS_LABEL_MAX_LENGTH),
    undefined,
    DEFAULT_UI.viewStats.uvLabel
  );
  const viewStatsOnArticleMeta = resolveValue(
    asBoolean(uiViewStats?.onArticleMeta),
    DEFAULT_UI.viewStats.onArticleMeta,
    DEFAULT_UI.viewStats.onArticleMeta
  );
  const viewStatsOnIndexPages = resolveValue(
    asBoolean(uiViewStats?.onIndexPages),
    DEFAULT_UI.viewStats.onIndexPages,
    DEFAULT_UI.viewStats.onIndexPages
  );
  const showRssLink = resolveValue(
    asBoolean(uiSidebarActions?.showRssLink),
    undefined,
    DEFAULT_UI.sidebarActions.showRssLink
  );
  const showThemeToggle = resolveValue(
    asBoolean(uiSidebarActions?.showThemeToggle),
    undefined,
    DEFAULT_UI.sidebarActions.showThemeToggle
  );
  const showAdminEntry = resolveValue(
    asBoolean(uiSidebarActions?.showAdminEntry),
    undefined,
    DEFAULT_UI.sidebarActions.showAdminEntry
  );
  const showArticleDate = resolveValue(
    asBoolean(uiArticleMeta?.showDate),
    undefined,
    DEFAULT_UI.articleMeta.showDate
  );
  const articleDateLabel = resolveValue(
    asTrimmedSingleLineString(uiArticleMeta?.dateLabel, ADMIN_ARTICLE_META_DATE_LABEL_MAX_LENGTH),
    undefined,
    DEFAULT_UI.articleMeta.dateLabel
  );
  const articleDateDisplay = resolveValue(
    asArticleDateDisplayMode(uiArticleMeta?.dateDisplay),
    undefined,
    DEFAULT_UI.articleMeta.dateDisplay
  );
  const articleDateGranularity = resolveValue(
    asArticleDateGranularity(uiArticleMeta?.dateGranularity),
    undefined,
    ADMIN_ARTICLE_DATE_GRANULARITY_DEFAULT
  );
  const cardDateDisplay = resolveValue(
    asArticleDateDisplayMode(uiJson?.cardDateDisplay),
    undefined,
    DEFAULT_UI.cardDateDisplay
  );
  const showArticleTags = resolveValue(
    asBoolean(uiArticleMeta?.showTags),
    undefined,
    DEFAULT_UI.articleMeta.showTags
  );
  const showArticleWordCount = resolveValue(
    asBoolean(uiArticleMeta?.showWordCount),
    undefined,
    DEFAULT_UI.articleMeta.showWordCount
  );
  const showArticleReadingTime = resolveValue(
    asBoolean(uiArticleMeta?.showReadingTime),
    undefined,
    DEFAULT_UI.articleMeta.showReadingTime
  );
  const sidebarDivider = resolveValue(
    asSidebarDividerVariant(uiLayout?.sidebarDivider),
    undefined,
    DEFAULT_UI.layout.sidebarDivider
  );
  const typographyReadable = resolveValue(
    asTypographyFontId('readable', uiTypography?.readable),
    undefined,
    DEFAULT_UI.typography.readable
  );
  const typographyCopy = resolveValue(
    asTypographyFontId('copy', uiTypography?.copy),
    undefined,
    DEFAULT_UI.typography.copy
  );
  const typographyMono = resolveValue(
    asTypographyFontId('mono', uiTypography?.mono),
    undefined,
    DEFAULT_UI.typography.mono
  );
  const typographyBrand = resolveValue(
    asTypographyFontId('brand', uiTypography?.brand),
    undefined,
    DEFAULT_UI.typography.brand
  );

  return {
    settings: {
      codeBlock: {
        showLineNumbers: showLineNumbers.value
      },
      readingMode: {
        showEntry: showReadingEntry.value
      },
      floatStack: {
        showResumeReading: showResumeReading.value,
        showScrollTop: showScrollTop.value
      },
      viewStats: {
        showPv: showViewStatsPv.value,
        pvLabel: viewStatsPvLabel.value,
        showUv: showViewStatsUv.value,
        uvLabel: viewStatsUvLabel.value,
        onArticleMeta: viewStatsOnArticleMeta.value,
        onIndexPages: viewStatsOnIndexPages.value
      },
      sidebarActions: {
        showRssLink: showRssLink.value,
        showThemeToggle: showThemeToggle.value,
        showAdminEntry: showAdminEntry.value
      },
      cardDateDisplay: cardDateDisplay.value,
      articleMeta: {
        showDate: showArticleDate.value,
        dateLabel: articleDateLabel.value,
        dateDisplay: articleDateDisplay.value,
        dateGranularity: articleDateGranularity.value,
        showTags: showArticleTags.value,
        showWordCount: showArticleWordCount.value,
        showReadingTime: showArticleReadingTime.value
      },
      layout: {
        sidebarDivider: sidebarDivider.value
      },
      typography: {
        readable: typographyReadable.value,
        copy: typographyCopy.value,
        mono: typographyMono.value,
        brand: typographyBrand.value
      },
      fontCoverage: fontCoverage.value,
      entryVersionName: entryVersionName.value,
      entrySeriesMode: entrySeriesMode.value,
      entrySeriesOrder: entrySeriesOrder.value
    },
    sources: {
      codeBlockShowLineNumbers: showLineNumbers.source,
      readingModeShowEntry: showReadingEntry.source,
      floatStackShowResumeReading: showResumeReading.source,
      floatStackShowScrollTop: showScrollTop.source,
      viewStatsShowPv: showViewStatsPv.source,
      viewStatsPvLabel: viewStatsPvLabel.source,
      viewStatsShowUv: showViewStatsUv.source,
      viewStatsUvLabel: viewStatsUvLabel.source,
      viewStatsOnArticleMeta: viewStatsOnArticleMeta.source,
      viewStatsOnIndexPages: viewStatsOnIndexPages.source,
      sidebarActionsShowRssLink: showRssLink.source,
      sidebarActionsShowThemeToggle: showThemeToggle.source,
      sidebarActionsShowAdminEntry: showAdminEntry.source,
      articleMetaShowDate: showArticleDate.source,
      articleMetaDateLabel: articleDateLabel.source,
      articleMetaDateDisplay: articleDateDisplay.source,
      articleMetaDateGranularity: articleDateGranularity.source,
      cardDateDisplay: cardDateDisplay.source,
      articleMetaShowTags: showArticleTags.source,
      articleMetaShowWordCount: showArticleWordCount.source,
      articleMetaShowReadingTime: showArticleReadingTime.source,
      layoutSidebarDivider: sidebarDivider.source,
      typographyReadable: typographyReadable.source,
      typographyCopy: typographyCopy.source,
      typographyMono: typographyMono.source,
      typographyBrand: typographyBrand.source,
      fontCoverage: fontCoverage.source,
      entryVersionName: entryVersionName.source,
      entrySeriesMode: entrySeriesMode.source,
      entrySeriesOrder: entrySeriesOrder.source
    }
  };
};
