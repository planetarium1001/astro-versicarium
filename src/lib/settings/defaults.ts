/**
 * settings 的「默认值层」：历史默认文案、五组默认设置、克隆助手与导航/社交预设常量。
 *
 * 纯数据，不读文件也不读环境变量。允许值（导航 id、上限、正则）一律从
 * `admin-console/theme-shared` 的 `ADMIN_*` 常量导入，不在这里另写一份（REUSE-02）。
 */
import { DEFAULT_SITE_TIMEZONE } from '../../../site.config.mjs';
import {
  ADMIN_ARTICLE_META_DATE_LABEL_DEFAULT,
  ADMIN_FILINGS_SCOPE_DEFAULT,
  ADMIN_FONT_COVERAGE_DEFAULT,
  ADMIN_HERO_IMAGE_ALT_DEFAULT,
  ADMIN_HOME_INTRO_LINK_DEFAULT,
  ADMIN_NAV_ORNAMENT_DEFAULT,
  ADMIN_OVERVIEW_HIDDEN_MESSAGE_DEFAULT,
  ADMIN_PAGINATION_DEFAULTS,
  ADMIN_SIDEBAR_DIVIDER_DEFAULT,
  ADMIN_SITE_PAGE_GAP_DEFAULT,
  ADMIN_SITE_RAIL_OFFSET_DEFAULT,
  ADMIN_SITE_TITLE_PERCENT_DEFAULT,
  ADMIN_TYPOGRAPHY_DEFAULT,
  ADMIN_VIEW_STATS_PV_LABEL_DEFAULT,
  ADMIN_VIEW_STATS_UV_LABEL_DEFAULT
} from '../admin-console/theme-shared/constants';
import {
  DEFAULT_ENTRY_SERIES_MODE,
  DEFAULT_ENTRY_SERIES_ORDER,
  DEFAULT_ENTRY_VERSION_NAME_MODE
} from '../entry-display';
import type {
  HomeIntroLinkKey,
  PageSettings,
  ResolvedSocialItem,
  ShellSettings,
  HomeSettings,
  SidebarNavId,
  SidebarNavItem,
  SiteSocialCustomItem,
  SiteSocialIconKey,
  SiteSocialLinks,
  SiteSocialPresetId,
  SiteSocialPresetOrder,
  SiteSettings,
  ThemeSettingsReadDiagnostic,
  ThemeSettingsSources,
  UiSettings
} from './schema';

export const LEGACY_INTRO_LEAD =
  '这是一个开源写作主题与示例内容库:包含 随笔/blog、归档/archive 与 絮语/bits，使用与配置请见 README 。';
export const LEGACY_INTRO_MORE = '更多文章请访问';
export const LEGACY_BLOG_TITLE = '随笔';
export const LEGACY_ARCHIVE_TITLE = '归档';
export const LEGACY_BLOG_SUBTITLE = '随笔与杂记';
export const LEGACY_BITS_TITLE = '絮语';
export const LEGACY_BITS_SUBTITLE = '生活不只是长篇';
export const LEGACY_PROJECTS_TITLE = '项目';
export const LEGACY_DEVLOG_TITLE = '更新';
export const LEGACY_ABOUT_TITLE = '关于';
export const LEGACY_QUOTE = 'A minimal Astro theme\nfor blogs, notes, and docs.\nDesigned for reading,\nopen-source.';
export const LEGACY_FOOTER_START_YEAR = 2026;
export const LEGACY_FOOTER_SHOW_CURRENT_YEAR = true;
export const LEGACY_FOOTER_COPYRIGHT = 'Versicarium · 垄录 · Planetarium';
export const DEFAULT_PRESET_SOCIAL_ORDER: SiteSocialPresetOrder = {
  github: 1,
  x: 2,
  email: 3
};
export const LEGACY_SOCIAL_LINKS: SiteSocialLinks = {
  github: 'https://github.com/planetarium1001/astro-versicarium',
  x: null,
  email: 'me@planetarium1001.com',
  presetOrder: { ...DEFAULT_PRESET_SOCIAL_ORDER },
  custom: [],
  resolvedSocialItems: []
};
export const LEGACY_NAV: SidebarNavItem[] = [
  { id: 'blog', label: '博客', ornament: ADMIN_NAV_ORNAMENT_DEFAULT, visible: true, order: 1 },
  { id: 'projects', label: '项目', ornament: ADMIN_NAV_ORNAMENT_DEFAULT, visible: true, order: 2 },
  { id: 'bits', label: '动态', ornament: ADMIN_NAV_ORNAMENT_DEFAULT, visible: true, order: 3 },
  { id: 'devlog', label: '更新', ornament: ADMIN_NAV_ORNAMENT_DEFAULT, visible: true, order: 4 },
  { id: 'archive', label: '归档', ornament: ADMIN_NAV_ORNAMENT_DEFAULT, visible: true, order: 5 },
  { id: 'about', label: '关于', ornament: ADMIN_NAV_ORNAMENT_DEFAULT, visible: true, order: 6 }
];
export const LEGACY_NAV_ORDER = new Map<SidebarNavId, number>(LEGACY_NAV.map((item) => [item.id, item.order]));

export const cloneNavItems = (items: readonly SidebarNavItem[]): SidebarNavItem[] =>
  items.map((item) => ({ ...item }));

export const cloneSocialCustomItems = (items: readonly SiteSocialCustomItem[]): SiteSocialCustomItem[] =>
  items.map((item) => ({ ...item }));

export const clonePresetSocialOrder = (value: Readonly<SiteSocialPresetOrder>): SiteSocialPresetOrder => ({
  ...value
});

export const cloneResolvedSocialItems = (items: readonly ResolvedSocialItem[]): ResolvedSocialItem[] =>
  items.map((item) => ({ ...item }));

export const cloneHomeIntroLinks = (items: readonly HomeIntroLinkKey[]): HomeIntroLinkKey[] => [...items];

export const cloneThemeSettingsSources = (sources: ThemeSettingsSources): ThemeSettingsSources => ({
  site: { ...sources.site },
  shell: { ...sources.shell },
  home: { ...sources.home },
  page: { ...sources.page },
  ui: { ...sources.ui }
});

export const cloneThemeSettingsReadDiagnostics = (
  diagnostics: readonly ThemeSettingsReadDiagnostic[]
): ThemeSettingsReadDiagnostic[] => diagnostics.map((diagnostic) => ({ ...diagnostic }));

export const DEFAULT_SITE: SiteSettings = {
  title: 'Versicarium',
  description: '面向开发者的极简 Astro 写作主题：文章、项目版本、开发日志与动态共用同一套内容结构。',
  defaultLocale: 'zh-CN',
  timezone: DEFAULT_SITE_TIMEZONE,
  titleMaxPercent: ADMIN_SITE_TITLE_PERCENT_DEFAULT,
  pageGapPx: ADMIN_SITE_PAGE_GAP_DEFAULT,
  railOffsetPx: ADMIN_SITE_RAIL_OFFSET_DEFAULT,
  footer: {
    startYear: LEGACY_FOOTER_START_YEAR,
    showCurrentYear: LEGACY_FOOTER_SHOW_CURRENT_YEAR,
    copyright: LEGACY_FOOTER_COPYRIGHT
  },
  filings: {
    scope: ADMIN_FILINGS_SCOPE_DEFAULT,
    icp: { number: null, link: null },
    police: { number: null, link: null, icon: null }
  },
  adminOverview: {
    publicVisible: true,
    hiddenMessage: ADMIN_OVERVIEW_HIDDEN_MESSAGE_DEFAULT
  },
  favicon: {
    svg: null,
    png: null,
    appleTouchIcon: null
  },
  socialLinks: {
    github: null,
    x: null,
    email: null,
    presetOrder: clonePresetSocialOrder(DEFAULT_PRESET_SOCIAL_ORDER),
    custom: [],
    resolvedSocialItems: []
  }
};

export const DEFAULT_SHELL: ShellSettings = {
  brandTitle: 'Versicarium',
  titleNarrow: null,
  quote: LEGACY_QUOTE,
  nav: cloneNavItems(LEGACY_NAV)
};

export const DEFAULT_HOME: HomeSettings = {
  introLead: LEGACY_INTRO_LEAD,
  introMore: LEGACY_INTRO_MORE,
  introMoreLinks: cloneHomeIntroLinks(ADMIN_HOME_INTRO_LINK_DEFAULT),
  showIntroLead: true,
  showIntroMore: true,
  heroPresetId: 'default',
  heroImageSrc: null,
  heroImageAlt: ADMIN_HERO_IMAGE_ALT_DEFAULT
};

export const DEFAULT_PAGE: PageSettings = {
  blog: {
    title: LEGACY_BLOG_TITLE,
    subtitle: LEGACY_BLOG_SUBTITLE
  },
  projects: {
    title: LEGACY_PROJECTS_TITLE,
    subtitle: '散者归之，各归其地'
  },
  archive: {
    title: LEGACY_ARCHIVE_TITLE,
    subtitle: '按年份分组的归档目录',
    versionMode: 'all'
  },
  bits: {
    title: LEGACY_BITS_TITLE,
    subtitle: LEGACY_BITS_SUBTITLE,
    defaultAuthor: {
      name: 'Versicarium',
      avatar: 'author/avatar.png'
    }
  },
  devlog: {
    title: LEGACY_DEVLOG_TITLE,
    subtitle: '逐条记录项目的每一次改动'
  },
  about: {
    title: LEGACY_ABOUT_TITLE,
    subtitle: null
  },
  listRss: {
    enabled: true,
    blog: true,
    bits: true,
    archive: true
  },
  pagination: {
    home: { ...ADMIN_PAGINATION_DEFAULTS.home },
    blog: { ...ADMIN_PAGINATION_DEFAULTS.blog },
    bits: { ...ADMIN_PAGINATION_DEFAULTS.bits },
    devlog: { ...ADMIN_PAGINATION_DEFAULTS.devlog },
    archive: { ...ADMIN_PAGINATION_DEFAULTS.archive }
  }
};

export const DEFAULT_UI: UiSettings = {
  codeBlock: {
    showLineNumbers: true
  },
  readingMode: {
    showEntry: true
  },
  floatStack: {
    showResumeReading: true,
    showScrollTop: true
  },
  viewStats: {
    showPv: false,
    pvLabel: ADMIN_VIEW_STATS_PV_LABEL_DEFAULT,
    showUv: false,
    uvLabel: ADMIN_VIEW_STATS_UV_LABEL_DEFAULT,
    onArticleMeta: true,
    onIndexPages: true
  },
  sidebarActions: {
    showRssLink: true,
    showThemeToggle: true,
    showAdminEntry: false
  },
  articleMeta: {
    showDate: true,
    dateLabel: ADMIN_ARTICLE_META_DATE_LABEL_DEFAULT,
    dateDisplay: 'updated',
    dateGranularity: 'date',
    showTags: true,
    showWordCount: true,
    showReadingTime: true
  },
  cardDateDisplay: 'updated',
  layout: {
    sidebarDivider: ADMIN_SIDEBAR_DIVIDER_DEFAULT
  },
  typography: {
    ...ADMIN_TYPOGRAPHY_DEFAULT
  },
  fontCoverage: ADMIN_FONT_COVERAGE_DEFAULT,
  entryVersionName: DEFAULT_ENTRY_VERSION_NAME_MODE,
  entrySeriesMode: DEFAULT_ENTRY_SERIES_MODE,
  entrySeriesOrder: DEFAULT_ENTRY_SERIES_ORDER
};
export const PRESET_SOCIAL_ITEMS: readonly {
  id: SiteSocialPresetId;
  label: string;
  iconKey: SiteSocialIconKey;
}[] = [
  { id: 'github', label: 'GitHub', iconKey: 'github' },
  { id: 'x', label: 'X', iconKey: 'x' },
  { id: 'email', label: 'Email', iconKey: 'email' }
];
