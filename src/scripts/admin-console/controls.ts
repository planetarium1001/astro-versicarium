type RequiredElements<T extends Record<string, Element | null>> = { [K in keyof T]: NonNullable<T[K]> };

export const byId = <T extends Element>(id: string): T | null => document.getElementById(id) as T | null;

export const query = <T extends Element>(parent: ParentNode, selector: string): T | null =>
  parent.querySelector(selector) as T | null;

export const queryAll = <T extends Element>(parent: ParentNode, selector: string): T[] =>
  Array.from(parent.querySelectorAll(selector)) as T[];

const ensureElements = <T extends Record<string, Element | null>>(elements: T): RequiredElements<T> | null => {
  const missingKeys = Object.entries(elements)
    .filter(([, element]) => element === null)
    .map(([key]) => key);
  if (missingKeys.length > 0) {
    console.error(`[admin-console] Missing required controls: ${missingKeys.join(', ')}`);
    return null;
  }
  return elements as RequiredElements<T>;
};

export type AdminThemeControls = RequiredElements<{
  form: HTMLFormElement | null;
  adminActions: HTMLElement | null;
  adminActionsSentinel: HTMLElement | null;
  statusInlineEl: HTMLElement | null;
  dirtyBanner: HTMLElement | null;
  errorBanner: HTMLElement | null;
  errorTitleEl: HTMLElement | null;
  errorMessageEl: HTMLElement | null;
  errorListEl: HTMLElement | null;
  errorRetryBtn: HTMLButtonElement | null;
  validateBtn: HTMLButtonElement | null;
  resetBtn: HTMLButtonElement | null;
  saveBtn: HTMLButtonElement | null;
  bootstrapEl: HTMLElement | null;
  articleMetaPreviewValueEl: HTMLElement | null;
  footerPreviewValueEl: HTMLElement | null;
  inputSiteFilingsIcpNumber: HTMLInputElement | null;
  inputSiteFilingsIcpLink: HTMLInputElement | null;
  inputSiteFilingsPoliceNumber: HTMLInputElement | null;
  inputSiteFilingsPoliceLink: HTMLInputElement | null;
  inputSiteFilingsPoliceIcon: HTMLInputElement | null;
  inputSiteFilingsScope: HTMLSelectElement | null;
  filingsPreviewValueEl: HTMLElement | null;
  filingsIconPreviewEl: HTMLElement | null;
  socialCustomList: HTMLElement | null;
  socialCustomHead: HTMLElement | null;
  socialCustomCountEl: HTMLElement | null;
  socialCustomAddBtn: HTMLButtonElement | null;
  socialCustomTemplate: HTMLTemplateElement | null;
  inputSiteTitle: HTMLInputElement | null;
  inputShellTitleNarrow: HTMLInputElement | null;
  inputSiteDescription: HTMLTextAreaElement | null;
  inputSiteDefaultLocale: HTMLInputElement | null;
  inputSiteTimezone: HTMLInputElement | null;
  /* 站点时区选择器：datalist 候选、来源徽标、实时预览与说明文案（值由 form-codec 同步）。 */
  inputSiteTimezoneOptions: HTMLDataListElement | null;
  siteTimezoneFieldEl: HTMLElement | null;
  siteTimezoneSourceEl: HTMLElement | null;
  siteTimezonePreviewEl: HTMLElement | null;
  siteTimezoneHintEl: HTMLElement | null;
  inputSiteTitleMaxPercent: HTMLInputElement | null;
  inputSitePageGapPx: HTMLInputElement | null;
  inputSiteRailOffsetPx: HTMLInputElement | null;
  inputPageListRssEnabled: HTMLInputElement | null;
  inputPageListRssBlog: HTMLInputElement | null;
  inputPageListRssBits: HTMLInputElement | null;
  inputPageListRssArchive: HTMLInputElement | null;
  inputPageArchiveVersionMode: HTMLSelectElement | null;
  inputUiArticleDateDisplay: HTMLSelectElement | null;
  inputUiArticleDateGranularity: HTMLSelectElement | null;
  inputUiCardDateDisplay: HTMLSelectElement | null;
  pageListRssGroupEl: HTMLElement | null;
  inputSiteFooterStartYear: HTMLInputElement | null;
  inputSiteFooterShowCurrentYear: HTMLInputElement | null;
  inputSiteFooterCopyright: HTMLInputElement | null;
  inputSiteAdminOverviewPublicVisible: HTMLInputElement | null;
  inputSiteAdminOverviewHiddenMessage: HTMLInputElement | null;
  /* svg 槽位暂无上传 UI，隐藏 input 只负责把手工配置的值随表单快照往返。 */
  inputSiteFaviconSvg: HTMLInputElement | null;
  inputSiteFaviconPng: HTMLInputElement | null;
  inputSiteFaviconAppleTouchIcon: HTMLInputElement | null;
  inputSiteSocialGithubOrder: HTMLInputElement | null;
  inputSiteSocialGithub: HTMLInputElement | null;
  inputSiteSocialXOrder: HTMLInputElement | null;
  inputSiteSocialX: HTMLInputElement | null;
  inputSiteSocialEmailOrder: HTMLInputElement | null;
  inputSiteSocialEmail: HTMLInputElement | null;
  inputShellBrandTitle: HTMLTextAreaElement | null;
  inputShellQuote: HTMLTextAreaElement | null;
  inputHomeShowIntroLead: HTMLInputElement | null;
  inputHomeShowIntroMore: HTMLInputElement | null;
  inputHomeIntroLead: HTMLTextAreaElement | null;
  inputHomeIntroMore: HTMLTextAreaElement | null;
  homeIntroMorePreviewEl: HTMLElement | null;
  inputHomeIntroMoreLinkPrimary: HTMLSelectElement | null;
  inputHomeIntroMoreLinkSecondaryEnabled: HTMLInputElement | null;
  homeIntroMoreLinkSecondaryGroupEl: HTMLElement | null;
  inputHomeIntroMoreLinkSecondary: HTMLSelectElement | null;
  inputPageBlogTitle: HTMLInputElement | null;
  inputPageBlogSubtitle: HTMLInputElement | null;
  inputPageProjectsTitle: HTMLInputElement | null;
  inputPageProjectsSubtitle: HTMLInputElement | null;
  inputPageArchiveTitle: HTMLInputElement | null;
  inputPageArchiveSubtitle: HTMLInputElement | null;
  inputPageBitsTitle: HTMLInputElement | null;
  inputPageBitsSubtitle: HTMLInputElement | null;
  inputPageDevlogTitle: HTMLInputElement | null;
  inputPageDevlogSubtitle: HTMLInputElement | null;
  inputPageAboutTitle: HTMLInputElement | null;
  inputPageAboutSubtitle: HTMLInputElement | null;
  inputArticleMetaShowDate: HTMLInputElement | null;
  inputArticleMetaDateLabel: HTMLInputElement | null;
  inputArticleMetaShowTags: HTMLInputElement | null;
  inputArticleMetaShowWordCount: HTMLInputElement | null;
  inputArticleMetaShowReadingTime: HTMLInputElement | null;
  inputPageBitsAuthorName: HTMLInputElement | null;
  inputPageBitsAuthorAvatar: HTMLInputElement | null;
  inputHomeShowHero: HTMLInputElement | null;
  inputHeroImageSrc: HTMLInputElement | null;
  inputHeroImageAlt: HTMLInputElement | null;
  inputCodeLineNumbers: HTMLInputElement | null;
  inputReadingEntry: HTMLInputElement | null;
  inputFloatStackShowResumeReading: HTMLInputElement | null;
  inputFloatStackShowScrollTop: HTMLInputElement | null;
  inputViewStatsShowPv: HTMLInputElement | null;
  inputViewStatsPvLabel: HTMLInputElement | null;
  inputViewStatsShowUv: HTMLInputElement | null;
  inputViewStatsUvLabel: HTMLInputElement | null;
  inputViewStatsOnArticleMeta: HTMLInputElement | null;
  inputViewStatsOnIndexPages: HTMLInputElement | null;
  viewStatsPreviewMetaEl: HTMLElement | null;
  viewStatsPreviewFooterEl: HTMLElement | null;
  inputSidebarActionsShowRssLink: HTMLInputElement | null;
  inputSidebarActionsShowThemeToggle: HTMLInputElement | null;
  inputSidebarActionsShowAdminEntry: HTMLInputElement | null;
  sidebarAdminEntryRowEl: HTMLElement | null;
  inputSidebarDividerDefault: HTMLInputElement | null;
  inputSidebarDividerSubtle: HTMLInputElement | null;
  inputSidebarDividerNone: HTMLInputElement | null;
  /* 排版字体是 radio 卡片组：控件引用的是 radiogroup 容器（id 与旧 select 一致），值经 :checked 读写。 */
  inputTypographyReadable: HTMLElement | null;
  inputTypographyCopy: HTMLElement | null;
  inputTypographyMono: HTMLElement | null;
  inputTypographyBrand: HTMLElement | null;
  inputFontCoverage: HTMLSelectElement | null;
  inputEntryVersionName: HTMLSelectElement | null;
  inputEntrySeriesMode: HTMLSelectElement | null;
  inputEntrySeriesOrder: HTMLSelectElement | null;
}> & {
  statusEl: HTMLElement | null;
  statusLiveEl: HTMLElement | null;
};

export const ADMIN_THEME_CONTROL_IDS = {
  form: 'admin-form', adminActions: 'admin-actions', adminActionsSentinel: 'admin-actions-sentinel',
  statusInlineEl: 'admin-status-inline', dirtyBanner: 'admin-dirty-banner', errorBanner: 'admin-error-banner',
  errorTitleEl: 'admin-error-title', errorMessageEl: 'admin-error-message', errorListEl: 'admin-error-list',
  errorRetryBtn: 'admin-error-retry', validateBtn: 'admin-validate', resetBtn: 'admin-reset',
  saveBtn: 'admin-save', bootstrapEl: 'admin-bootstrap',
  articleMetaPreviewValueEl: 'article-meta-preview-value', footerPreviewValueEl: 'site-footer-preview-value',
  inputSiteFilingsIcpNumber: 'site-filings-icp-number', inputSiteFilingsIcpLink: 'site-filings-icp-link',
  inputSiteFilingsPoliceNumber: 'site-filings-police-number',
  inputSiteFilingsPoliceLink: 'site-filings-police-link',
  inputSiteFilingsPoliceIcon: 'site-filings-police-icon', inputSiteFilingsScope: 'site-filings-scope',
  filingsPreviewValueEl: 'filings-preview-value', filingsIconPreviewEl: 'filings-icon-preview',
  socialCustomList: 'site-social-custom-list', socialCustomHead: 'site-social-custom-head',
  socialCustomCountEl: 'site-social-custom-count', socialCustomAddBtn: 'site-social-custom-add',
  socialCustomTemplate: 'site-social-custom-row-template', inputSiteTitle: 'site-title',
  inputShellTitleNarrow: 'shell-title-narrow', inputSiteDescription: 'site-description',
  inputSiteDefaultLocale: 'site-default-locale', inputSiteTimezone: 'site-timezone',
  inputSiteTimezoneOptions: 'site-timezone-options', siteTimezoneFieldEl: 'site-timezone-field',
  siteTimezoneSourceEl: 'site-timezone-source', siteTimezonePreviewEl: 'site-timezone-preview',
  siteTimezoneHintEl: 'site-timezone-hint',
  inputSiteTitleMaxPercent: 'site-title-max-percent', inputSitePageGapPx: 'site-page-gap-px',
  inputSiteRailOffsetPx: 'site-rail-offset-px', inputPageListRssEnabled: 'page-list-rss-enabled',
  inputPageListRssBlog: 'page-list-rss-blog', inputPageListRssBits: 'page-list-rss-bits',
  inputPageListRssArchive: 'page-list-rss-archive', inputPageArchiveVersionMode: 'page-archive-version-mode',
  inputUiArticleDateDisplay: 'ui-article-meta-date-display',
  inputUiArticleDateGranularity: 'ui-article-meta-date-granularity',
  inputUiCardDateDisplay: 'ui-card-date-display', pageListRssGroupEl: 'page-list-rss-group',
  inputSiteFooterStartYear: 'site-footer-start-year',
  inputSiteFooterShowCurrentYear: 'site-footer-show-current-year',
  inputSiteFooterCopyright: 'site-footer-copyright',
  inputSiteAdminOverviewPublicVisible: 'site-admin-overview-public-visible',
  inputSiteAdminOverviewHiddenMessage: 'site-admin-overview-hidden-message',
  inputSiteFaviconSvg: 'site-favicon-svg', inputSiteFaviconPng: 'site-favicon-png',
  inputSiteFaviconAppleTouchIcon: 'site-favicon-apple-touch-icon',
  inputSiteSocialGithubOrder: 'site-social-github-order', inputSiteSocialGithub: 'site-social-github',
  inputSiteSocialXOrder: 'site-social-x-order', inputSiteSocialX: 'site-social-x',
  inputSiteSocialEmailOrder: 'site-social-email-order', inputSiteSocialEmail: 'site-social-email',
  inputShellBrandTitle: 'shell-brand-title', inputShellQuote: 'shell-quote',
  inputHomeShowIntroLead: 'home-show-intro-lead', inputHomeShowIntroMore: 'home-show-intro-more',
  inputHomeIntroLead: 'home-intro-lead', inputHomeIntroMore: 'home-intro-more',
  homeIntroMorePreviewEl: 'home-intro-more-preview',
  inputHomeIntroMoreLinkPrimary: 'home-intro-more-link-primary',
  inputHomeIntroMoreLinkSecondaryEnabled: 'home-intro-more-link-secondary-enabled',
  homeIntroMoreLinkSecondaryGroupEl: 'home-intro-more-link-secondary-group',
  inputHomeIntroMoreLinkSecondary: 'home-intro-more-link-secondary', inputPageBlogTitle: 'page-blog-title',
  inputPageBlogSubtitle: 'page-blog-subtitle', inputPageProjectsTitle: 'page-projects-title',
  inputPageProjectsSubtitle: 'page-projects-subtitle', inputPageArchiveTitle: 'page-archive-title',
  inputPageArchiveSubtitle: 'page-archive-subtitle', inputPageBitsTitle: 'page-bits-title',
  inputPageBitsSubtitle: 'page-bits-subtitle', inputPageDevlogTitle: 'page-devlog-title',
  inputPageDevlogSubtitle: 'page-devlog-subtitle', inputPageAboutTitle: 'page-about-title',
  inputPageAboutSubtitle: 'page-about-subtitle', inputArticleMetaShowDate: 'ui-article-meta-show-date',
  inputArticleMetaDateLabel: 'ui-article-meta-date-label',
  inputArticleMetaShowTags: 'ui-article-meta-show-tags',
  inputArticleMetaShowWordCount: 'ui-article-meta-show-word-count',
  inputArticleMetaShowReadingTime: 'ui-article-meta-show-reading-time',
  inputPageBitsAuthorName: 'page-bits-author-name', inputPageBitsAuthorAvatar: 'page-bits-author-avatar',
  inputHomeShowHero: 'home-show-hero', inputHeroImageSrc: 'home-hero-image-src',
  inputHeroImageAlt: 'home-hero-image-alt', inputCodeLineNumbers: 'ui-code-line-numbers',
  inputReadingEntry: 'ui-reading-entry',
  inputFloatStackShowResumeReading: 'ui-float-stack-show-resume-reading',
  inputFloatStackShowScrollTop: 'ui-float-stack-show-scroll-top',
  inputViewStatsShowPv: 'ui-view-stats-show-pv', inputViewStatsPvLabel: 'ui-view-stats-pv-label',
  inputViewStatsShowUv: 'ui-view-stats-show-uv', inputViewStatsUvLabel: 'ui-view-stats-uv-label',
  inputViewStatsOnArticleMeta: 'ui-view-stats-on-article-meta',
  inputViewStatsOnIndexPages: 'ui-view-stats-on-index-pages',
  viewStatsPreviewMetaEl: 'view-stats-preview-meta', viewStatsPreviewFooterEl: 'view-stats-preview-footer',
  inputSidebarActionsShowRssLink: 'ui-sidebar-actions-show-rss-link',
  inputSidebarActionsShowThemeToggle: 'ui-sidebar-actions-show-theme-toggle',
  inputSidebarActionsShowAdminEntry: 'ui-sidebar-actions-show-admin-entry',
  sidebarAdminEntryRowEl: 'ui-sidebar-actions-show-admin-entry-row',
  inputSidebarDividerDefault: 'ui-layout-sidebar-divider-default',
  inputSidebarDividerSubtle: 'ui-layout-sidebar-divider-subtle',
  inputSidebarDividerNone: 'ui-layout-sidebar-divider-none', inputTypographyReadable: 'ui-typography-readable',
  inputTypographyCopy: 'ui-typography-copy', inputTypographyMono: 'ui-typography-mono',
  inputTypographyBrand: 'ui-typography-brand', inputFontCoverage: 'ui-font-coverage',
  inputEntryVersionName: 'ui-entry-version-name', inputEntrySeriesMode: 'ui-entry-series-mode',
  inputEntrySeriesOrder: 'ui-entry-series-order',
} as const;

export const queryAdminThemeControls = (): AdminThemeControls | null => {
  const controls = ensureElements({
    form: byId<HTMLFormElement>(ADMIN_THEME_CONTROL_IDS.form),
    adminActions: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.adminActions),
    adminActionsSentinel: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.adminActionsSentinel),
    statusInlineEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.statusInlineEl),
    dirtyBanner: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.dirtyBanner),
    errorBanner: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.errorBanner),
    errorTitleEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.errorTitleEl),
    errorMessageEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.errorMessageEl),
    errorListEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.errorListEl),
    errorRetryBtn: byId<HTMLButtonElement>(ADMIN_THEME_CONTROL_IDS.errorRetryBtn),
    validateBtn: byId<HTMLButtonElement>(ADMIN_THEME_CONTROL_IDS.validateBtn),
    resetBtn: byId<HTMLButtonElement>(ADMIN_THEME_CONTROL_IDS.resetBtn),
    saveBtn: byId<HTMLButtonElement>(ADMIN_THEME_CONTROL_IDS.saveBtn),
    bootstrapEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.bootstrapEl),
    articleMetaPreviewValueEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.articleMetaPreviewValueEl),
    footerPreviewValueEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.footerPreviewValueEl),
    inputSiteFilingsIcpNumber: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFilingsIcpNumber),
    inputSiteFilingsIcpLink: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFilingsIcpLink),
    inputSiteFilingsPoliceNumber: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFilingsPoliceNumber),
    inputSiteFilingsPoliceLink: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFilingsPoliceLink),
    inputSiteFilingsPoliceIcon: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFilingsPoliceIcon),
    inputSiteFilingsScope: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFilingsScope),
    filingsPreviewValueEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.filingsPreviewValueEl),
    filingsIconPreviewEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.filingsIconPreviewEl),
    socialCustomList: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.socialCustomList),
    socialCustomHead: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.socialCustomHead),
    socialCustomCountEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.socialCustomCountEl),
    socialCustomAddBtn: byId<HTMLButtonElement>(ADMIN_THEME_CONTROL_IDS.socialCustomAddBtn),
    socialCustomTemplate: byId<HTMLTemplateElement>(ADMIN_THEME_CONTROL_IDS.socialCustomTemplate),
    inputSiteTitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteTitle),
    inputShellTitleNarrow: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputShellTitleNarrow),
    inputSiteDescription: byId<HTMLTextAreaElement>(ADMIN_THEME_CONTROL_IDS.inputSiteDescription),
    inputSiteDefaultLocale: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteDefaultLocale),
    inputSiteTimezone: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteTimezone),
    inputSiteTimezoneOptions: byId<HTMLDataListElement>(ADMIN_THEME_CONTROL_IDS.inputSiteTimezoneOptions),
    siteTimezoneFieldEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.siteTimezoneFieldEl),
    siteTimezoneSourceEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.siteTimezoneSourceEl),
    siteTimezonePreviewEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.siteTimezonePreviewEl),
    siteTimezoneHintEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.siteTimezoneHintEl),
    inputSiteTitleMaxPercent: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteTitleMaxPercent),
    inputSitePageGapPx: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSitePageGapPx),
    inputSiteRailOffsetPx: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteRailOffsetPx),
    inputPageListRssEnabled: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageListRssEnabled),
    inputPageListRssBlog: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageListRssBlog),
    inputPageListRssBits: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageListRssBits),
    inputPageListRssArchive: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageListRssArchive),
    inputPageArchiveVersionMode: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputPageArchiveVersionMode),
    inputUiArticleDateDisplay: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputUiArticleDateDisplay),
    inputUiArticleDateGranularity: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputUiArticleDateGranularity),
    inputUiCardDateDisplay: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputUiCardDateDisplay),
    pageListRssGroupEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.pageListRssGroupEl),
    inputSiteFooterStartYear: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFooterStartYear),
    inputSiteFooterShowCurrentYear: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFooterShowCurrentYear),
    inputSiteFooterCopyright: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFooterCopyright),
    inputSiteAdminOverviewPublicVisible: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteAdminOverviewPublicVisible),
    inputSiteAdminOverviewHiddenMessage: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteAdminOverviewHiddenMessage),
    inputSiteFaviconSvg: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFaviconSvg),
    inputSiteFaviconPng: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFaviconPng),
    inputSiteFaviconAppleTouchIcon: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteFaviconAppleTouchIcon),
    inputSiteSocialGithubOrder: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteSocialGithubOrder),
    inputSiteSocialGithub: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteSocialGithub),
    inputSiteSocialXOrder: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteSocialXOrder),
    inputSiteSocialX: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteSocialX),
    inputSiteSocialEmailOrder: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteSocialEmailOrder),
    inputSiteSocialEmail: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSiteSocialEmail),
    inputShellBrandTitle: byId<HTMLTextAreaElement>(ADMIN_THEME_CONTROL_IDS.inputShellBrandTitle),
    inputShellQuote: byId<HTMLTextAreaElement>(ADMIN_THEME_CONTROL_IDS.inputShellQuote),
    inputHomeShowIntroLead: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputHomeShowIntroLead),
    inputHomeShowIntroMore: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputHomeShowIntroMore),
    inputHomeIntroLead: byId<HTMLTextAreaElement>(ADMIN_THEME_CONTROL_IDS.inputHomeIntroLead),
    inputHomeIntroMore: byId<HTMLTextAreaElement>(ADMIN_THEME_CONTROL_IDS.inputHomeIntroMore),
    homeIntroMorePreviewEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.homeIntroMorePreviewEl),
    inputHomeIntroMoreLinkPrimary: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputHomeIntroMoreLinkPrimary),
    inputHomeIntroMoreLinkSecondaryEnabled: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputHomeIntroMoreLinkSecondaryEnabled),
    homeIntroMoreLinkSecondaryGroupEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.homeIntroMoreLinkSecondaryGroupEl),
    inputHomeIntroMoreLinkSecondary: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputHomeIntroMoreLinkSecondary),
    inputPageBlogTitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageBlogTitle),
    inputPageBlogSubtitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageBlogSubtitle),
    inputPageProjectsTitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageProjectsTitle),
    inputPageProjectsSubtitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageProjectsSubtitle),
    inputPageArchiveTitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageArchiveTitle),
    inputPageArchiveSubtitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageArchiveSubtitle),
    inputPageBitsTitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageBitsTitle),
    inputPageBitsSubtitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageBitsSubtitle),
    inputPageDevlogTitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageDevlogTitle),
    inputPageDevlogSubtitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageDevlogSubtitle),
    inputPageAboutTitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageAboutTitle),
    inputPageAboutSubtitle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageAboutSubtitle),
    inputArticleMetaShowDate: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputArticleMetaShowDate),
    inputArticleMetaDateLabel: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputArticleMetaDateLabel),
    inputArticleMetaShowTags: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputArticleMetaShowTags),
    inputArticleMetaShowWordCount: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputArticleMetaShowWordCount),
    inputArticleMetaShowReadingTime: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputArticleMetaShowReadingTime),
    inputPageBitsAuthorName: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageBitsAuthorName),
    inputPageBitsAuthorAvatar: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputPageBitsAuthorAvatar),
    inputHomeShowHero: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputHomeShowHero),
    inputHeroImageSrc: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputHeroImageSrc),
    inputHeroImageAlt: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputHeroImageAlt),
    inputCodeLineNumbers: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputCodeLineNumbers),
    inputReadingEntry: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputReadingEntry),
    inputFloatStackShowResumeReading: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputFloatStackShowResumeReading),
    inputFloatStackShowScrollTop: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputFloatStackShowScrollTop),
    inputViewStatsShowPv: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputViewStatsShowPv),
    inputViewStatsPvLabel: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputViewStatsPvLabel),
    inputViewStatsShowUv: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputViewStatsShowUv),
    inputViewStatsUvLabel: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputViewStatsUvLabel),
    inputViewStatsOnArticleMeta: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputViewStatsOnArticleMeta),
    inputViewStatsOnIndexPages: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputViewStatsOnIndexPages),
    viewStatsPreviewMetaEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.viewStatsPreviewMetaEl),
    viewStatsPreviewFooterEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.viewStatsPreviewFooterEl),
    inputSidebarActionsShowRssLink: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSidebarActionsShowRssLink),
    inputSidebarActionsShowThemeToggle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSidebarActionsShowThemeToggle),
    inputSidebarActionsShowAdminEntry: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSidebarActionsShowAdminEntry),
    sidebarAdminEntryRowEl: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.sidebarAdminEntryRowEl),
    inputSidebarDividerDefault: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSidebarDividerDefault),
    inputSidebarDividerSubtle: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSidebarDividerSubtle),
    inputSidebarDividerNone: byId<HTMLInputElement>(ADMIN_THEME_CONTROL_IDS.inputSidebarDividerNone),
    inputTypographyReadable: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.inputTypographyReadable),
    inputTypographyCopy: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.inputTypographyCopy),
    inputTypographyMono: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.inputTypographyMono),
    inputTypographyBrand: byId<HTMLElement>(ADMIN_THEME_CONTROL_IDS.inputTypographyBrand),
    inputFontCoverage: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputFontCoverage),
    inputEntryVersionName: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputEntryVersionName),
    inputEntrySeriesMode: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputEntrySeriesMode),
    inputEntrySeriesOrder: byId<HTMLSelectElement>(ADMIN_THEME_CONTROL_IDS.inputEntrySeriesOrder)
  });

  if (!controls) return null;

  return {
    ...controls,
    statusEl: byId<HTMLElement>('admin-status'),
    statusLiveEl: byId<HTMLElement>('admin-status-live')
  };
};
