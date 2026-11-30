/**
 * settings 的「形状层」：类型、来源标记、文件分组常量。
 *
 * 纯数据 + 纯类型，不 import node:*、不读文件、不读环境变量：
 * 浏览器脚本可以 `import type` 这里而不把 node 内置或 IO 带进客户端包。
 */
import type {
  EntrySeriesMode,
  EntrySeriesOrder,
  EntryVersionNameMode
} from '../entry-display';
import type { TypographySettings } from '../fonts/registry';

export type { EntrySeriesMode, EntrySeriesOrder, EntryVersionNameMode } from '../entry-display';

/** 设置项来源；`env` 只用于被环境变量覆盖的项（当前仅 `SITE_TIMEZONE`）。 */
export type SettingSource = 'new' | 'legacy' | 'default' | 'env';

export type SidebarNavId = 'blog' | 'projects' | 'bits' | 'devlog' | 'archive' | 'about';
export type HeroPresetId = 'default' | 'none';
export type SidebarDividerVariant = 'default' | 'subtle' | 'none';
export type ArticleDateDisplayMode = 'published' | 'updated' | 'both';
/** 文章元信息日期粒度：'date' 只到日期（默认），'datetime' 才显示时分。 */
export type ArticleDateGranularity = 'date' | 'datetime';
export type ArchiveVersionMode = 'all' | 'latest';
/** 备案信息显示范围：'all' 所有公开页面（默认），'root' 仅站点根目录。 */
export type SiteFilingsScope = 'all' | 'root';
/**
 * 全局字体覆盖策略：'full' 加载基础分片 + DLC（默认），'common' 只加载基础分片，
 * 生僻字回退系统字体且不声明 DLC。见 .trellis/tasks/10-21-font-layering-coverage/design.md 3.1。
 */
export type FontCoverage = 'full' | 'common';
// ThemeFontId 从字体注册表条目 id 派生：添加字体只需在 registry.ts 增加条目，无需改这里。
export type { ThemeFontId, TypographySettings } from '../fonts/registry';
// TypographyRole 放在叶子模块，避免 fonts/registry ↔ settings/schema 的类型环。
export type { TypographyRole } from './typography-role';
export type HomeIntroLinkKey =
  | 'archive'
  | 'blog'
  | 'projects'
  | 'bits'
  | 'devlog'
  | 'about'
  /** 直达归档页的标签选择器（作用域默认「全部」，可再切到博客） */
  | 'tag'
  /** 直达博客列表页的标签选择器 */
  | 'blogTag';
export type SiteSocialPresetId = 'github' | 'x' | 'email';
type SiteSocialKind = 'preset' | 'custom';
export type SiteSocialIconKey =
  | 'github'
  | 'x'
  | 'email'
  | 'weibo'
  | 'facebook'
  | 'instagram'
  | 'telegram'
  | 'mastodon'
  | 'bilibili'
  | 'youtube'
  | 'linkedin'
  | 'website';

export interface SidebarNavItem {
  id: SidebarNavId;
  label: string;
  ornament: string | null;
  visible: boolean;
  order: number;
}

export interface ListRssSettings {
  /** 总开关：关掉后三个列表页一起隐藏。 */
  enabled: boolean;
  blog: boolean;
  bits: boolean;
  archive: boolean;
}

export interface PaginationScopeSettings {
  enabled: boolean;
  pageSize: number;
}

/**
 * 公开列表页的分页设置。`enabled=false` 时整页渲染全部条目；
 * 开启时 SSR 仍输出全部条目，由客户端按 pageSize 隐藏多余项（无 JS 时全部可见）。
 */
export interface PaginationSettings {
  home: PaginationScopeSettings;
  blog: PaginationScopeSettings;
  bits: PaginationScopeSettings;
  devlog: PaginationScopeSettings;
  archive: PaginationScopeSettings;
}

export interface SiteFooterSettings {
  startYear: number;
  showCurrentYear: boolean;
  copyright: string;
}

export interface SiteSocialCustomItem {
  id: string;
  label: string;
  href: string;
  iconKey: SiteSocialIconKey;
  visible: boolean;
  order: number;
}

export interface SiteSocialPresetOrder {
  github: number;
  x: number;
  email: number;
}

export interface ResolvedSocialItem {
  id: string;
  label: string;
  href: string;
  iconKey: SiteSocialIconKey;
  kind: SiteSocialKind;
  visible: boolean;
  order: number;
}

export interface SiteSocialLinks {
  github: string | null;
  x: string | null;
  email: string | null;
  presetOrder: SiteSocialPresetOrder;
  custom: SiteSocialCustomItem[];
  resolvedSocialItems: ResolvedSocialItem[];
}

export interface SiteAdminOverviewSettings {
  publicVisible: boolean;
  hiddenMessage: string;
}

export type { SiteFaviconSlot } from '../../utils/format';

export interface SiteFaviconSettings {
  svg: string | null;
  png: string | null;
  appleTouchIcon: string | null;
}

export interface SiteFaviconLink {
  rel: 'icon' | 'apple-touch-icon' | 'manifest';
  href: string;
  type?: 'image/svg+xml' | 'image/png' | 'image/x-icon';
  sizes?: string;
}

export interface SiteFilingSettings {
  number: string | null;
  link: string | null;
}

export interface SiteFilingsSettings {
  /**
   * 备案信息显示范围：'all' 渲染到所有公开页面，'root' 只在站点根目录（含子路径 base）。
   */
  scope: SiteFilingsScope;
  icp: SiteFilingSettings;
  police: SiteFilingSettings & {
    icon: string | null;
  };
}

export interface SiteSettings {
  title: string;
  description: string;
  defaultLocale: string;
  timezone: string;
  /**
   * 窄屏顶栏里站点标题可渲染宽度的上限（占页面宽度的百分比）。
   * 默认 35%，范围 10–100，由后台「主题 → 站点设置」维护。
   */
  titleMaxPercent: number;
  /**
   * 页面外缘间隙：内容盒到浏览器边缘的视觉距离（px）。
   * 默认与下限 32，上限 160，由后台「主题 → 站点设置」维护；
   * 渲染时换算成 --page-inline = 间隙 - SCROLLBAR_GUTTER_INLINE_PX，作为壳层的结束内边距。
   */
  pageGapPx: number;
  /**
   * 窄屏浮动列到屏幕右侧的距离（px）。
   * 默认 6，范围 0–32，由后台「主题 → 站点设置」维护；
   * 只在 ≤900px 的公开页面覆盖 --rail-action-offset（桌面固定 6px），
   * 用于绕开部分浏览器（华为 ArkWeb）占用的右侧滚动条判定区。
   */
  railOffsetPx: number;
  footer: SiteFooterSettings;
  filings: SiteFilingsSettings;
  adminOverview: SiteAdminOverviewSettings;
  favicon: SiteFaviconSettings;
  socialLinks: SiteSocialLinks;
}

export interface ShellSettings {
  brandTitle: string;
  /**
   * 窄屏顶栏标题；为空、缺失或全空白时为 null，由渲染层回落到 `brandTitle`。
   * 与 `brandTitle` 同组，同走白名单富文本渲染与纯文本提取。
   */
  titleNarrow: string | null;
  quote: string;
  nav: SidebarNavItem[];
}

export interface HomeSettings {
  introLead: string;
  introMore: string;
  introMoreLinks: HomeIntroLinkKey[];
  showIntroLead: boolean;
  showIntroMore: boolean;
  heroPresetId: HeroPresetId;
  heroImageSrc: string | null;
  heroImageAlt: string;
}

export interface PageHeadingSettings {
  title: string | null;
  subtitle: string | null;
}

export interface BitsDefaultAuthorSettings {
  name: string;
  avatar: string;
}

export interface BitsPageSettings extends PageHeadingSettings {
  defaultAuthor: BitsDefaultAuthorSettings;
}

export interface PageSettings {
  blog: PageHeadingSettings;
  projects: PageHeadingSettings;
  archive: PageHeadingSettings & {
    versionMode: ArchiveVersionMode;
  };
  bits: BitsPageSettings;
  devlog: PageHeadingSettings;
  about: PageHeadingSettings;
  /**
   * 列表页描述行里的 RSS 链接开关（后台「内页设置 → RSS 订阅」）：
   * `enabled` 是总开关，其余三个页面各自可单独勾选、互不干扰。
   * 侧栏的 RSS 按钮由 `ui.sidebarActions.showRssLink` 单独控制。
   */
  listRss: ListRssSettings;
  pagination: PaginationSettings;
}

export interface ArticleMetaSettings {
  showDate: boolean;
  dateLabel: string;
  dateDisplay: ArticleDateDisplayMode;
  dateGranularity: ArticleDateGranularity;
  showTags: boolean;
  showWordCount: boolean;
  showReadingTime: boolean;
}

export type ArticleMetaDisplayContext = 'home' | 'list' | 'detail';

export interface SidebarActionsSettings {
  showRssLink: boolean;
  showThemeToggle: boolean;
  showAdminEntry: boolean;
}

// TypographySettings 与 ThemeFontId 同源（都派生自字体注册表条目），定义放在 registry.ts：
// 否则「schema 要 ThemeFontId、registry 要 TypographySettings」会形成类型环。

export interface FloatStackSettings {
  showResumeReading: boolean;
  showScrollTop: boolean;
}

export interface ViewStatsSettings {
  showPv: boolean;
  pvLabel: string;
  showUv: boolean;
  uvLabel: string;
  onArticleMeta: boolean;
  onIndexPages: boolean;
}

export interface UiSettings {
  codeBlock: {
    showLineNumbers: boolean;
  };
  readingMode: {
    showEntry: boolean;
  };
  floatStack: FloatStackSettings;
  viewStats: ViewStatsSettings;
  sidebarActions: SidebarActionsSettings;
  articleMeta: ArticleMetaSettings;
  cardDateDisplay: ArticleDateDisplayMode;
  layout: {
    sidebarDivider: SidebarDividerVariant;
  };
  typography: TypographySettings;
  fontCoverage: FontCoverage;
  entryVersionName: EntryVersionNameMode;
  /**
   * 条目上的系列呈现：`hidden` / `meta` / `pill` / `prefix` 四档。
   * 系列与版本无关，这里只决定「系列名 + 第 N 篇」怎么排，不参与任何版本判定。
   */
  entrySeriesMode: EntrySeriesMode;
  /**
   * 系列阅读序号（`2/5`）的开关：关掉后系列名仍在，只是不显示序号。
   * 序号是阅读次序，不是版本号，所以单独可控而不是并进档位里。
   */
  entrySeriesOrder: EntrySeriesOrder;
}

export interface ThemeSettings {
  site: SiteSettings;
  shell: ShellSettings;
  home: HomeSettings;
  page: PageSettings;
  ui: UiSettings;
}

export interface ThemeSettingsSources {
  site: {
    title: SettingSource;
    description: SettingSource;
    defaultLocale: SettingSource;
    timezone: SettingSource;
    footerStartYear: SettingSource;
    footerShowCurrentYear: SettingSource;
    footerCopyright: SettingSource;
    filingsScope: SettingSource;
    filingsIcpNumber: SettingSource;
    filingsIcpLink: SettingSource;
    filingsPoliceNumber: SettingSource;
    filingsPoliceLink: SettingSource;
    filingsPoliceIcon: SettingSource;
    adminOverviewPublicVisible: SettingSource;
    adminOverviewHiddenMessage: SettingSource;
    faviconSvg: SettingSource;
    faviconPng: SettingSource;
    faviconAppleTouchIcon: SettingSource;
    socialLinksGithub: SettingSource;
    socialLinksX: SettingSource;
    socialLinksEmail: SettingSource;
    socialLinksGithubOrder: SettingSource;
    socialLinksXOrder: SettingSource;
    socialLinksEmailOrder: SettingSource;
    socialLinksCustom: SettingSource;
  };
  shell: {
    brandTitle: SettingSource;
    titleNarrow: SettingSource;
    quote: SettingSource;
    nav: SettingSource;
  };
  home: {
    introLead: SettingSource;
    introMore: SettingSource;
    introMoreLinks: SettingSource;
    showIntroLead: SettingSource;
    showIntroMore: SettingSource;
    heroPresetId: SettingSource;
    heroImageSrc: SettingSource;
    heroImageAlt: SettingSource;
  };
  page: {
    BlogTitle: SettingSource;
    BlogSubtitle: SettingSource;
    projectsTitle: SettingSource;
    projectsSubtitle: SettingSource;
    archiveTitle: SettingSource;
    archiveSubtitle: SettingSource;
    archiveVersionMode: SettingSource;
    paginationHomeEnabled: SettingSource;
    paginationHomePageSize: SettingSource;
    paginationBlogEnabled: SettingSource;
    paginationBlogPageSize: SettingSource;
    paginationBitsEnabled: SettingSource;
    paginationBitsPageSize: SettingSource;
    paginationDevlogEnabled: SettingSource;
    paginationDevlogPageSize: SettingSource;
    paginationArchiveEnabled: SettingSource;
    paginationArchivePageSize: SettingSource;
    bitsTitle: SettingSource;
    bitsSubtitle: SettingSource;
    bitsDefaultAuthorName: SettingSource;
    bitsDefaultAuthorAvatar: SettingSource;
    devlogTitle: SettingSource;
    devlogSubtitle: SettingSource;
    aboutTitle: SettingSource;
    aboutSubtitle: SettingSource;
  };
  ui: {
    codeBlockShowLineNumbers: SettingSource;
    readingModeShowEntry: SettingSource;
    floatStackShowResumeReading: SettingSource;
    floatStackShowScrollTop: SettingSource;
    viewStatsShowPv: SettingSource;
    viewStatsPvLabel: SettingSource;
    viewStatsShowUv: SettingSource;
    viewStatsUvLabel: SettingSource;
    viewStatsOnArticleMeta: SettingSource;
    viewStatsOnIndexPages: SettingSource;
    sidebarActionsShowRssLink: SettingSource;
    sidebarActionsShowThemeToggle: SettingSource;
    sidebarActionsShowAdminEntry: SettingSource;
    articleMetaShowDate: SettingSource;
    articleMetaDateLabel: SettingSource;
    articleMetaDateDisplay: SettingSource;
    articleMetaDateGranularity: SettingSource;
    cardDateDisplay: SettingSource;
    articleMetaShowTags: SettingSource;
    articleMetaShowWordCount: SettingSource;
    articleMetaShowReadingTime: SettingSource;
    layoutSidebarDivider: SettingSource;
    typographyReadable: SettingSource;
    typographyCopy: SettingSource;
    typographyMono: SettingSource;
    typographyBrand: SettingSource;
    fontCoverage: SettingSource;
    entryVersionName: SettingSource;
    entrySeriesMode: SettingSource;
    entrySeriesOrder: SettingSource;
  };
}

export const ARTICLE_META_TAG_LIMITS: Record<ArticleMetaDisplayContext, number> = {
  home: 1,
  list: 3,
  detail: 3
};

export interface ThemeSettingsResolved {
  settings: ThemeSettings;
  sources: ThemeSettingsSources;
}

export interface EditableSiteSocialLinks {
  github: string | null;
  x: string | null;
  email: string | null;
  presetOrder: SiteSocialPresetOrder;
  custom: SiteSocialCustomItem[];
}

export interface EditableSiteSettings extends Omit<SiteSettings, 'socialLinks'> {
  socialLinks: EditableSiteSocialLinks;
}

export interface EditableThemeSettings extends Omit<ThemeSettings, 'site'> {
  site: EditableSiteSettings;
}

export interface ThemeSettingsEditablePayload {
  revision: string;
  settings: EditableThemeSettings;
  sources: ThemeSettingsSources;
}

export type EditableThemeSettingsSnapshot = EditableThemeSettings;

export type ThemeSettingsFileGroup = 'site' | 'shell' | 'home' | 'page' | 'ui';

export interface ThemeSettingsReadDiagnostic {
  group: ThemeSettingsFileGroup;
  path: string;
  code: 'invalid-json' | 'invalid-root' | 'read-failed' | 'schema-mismatch';
  message: string;
  detail?: string;
  line?: number;
  column?: number;
}

export interface ThemeSettingsEditableErrorState {
  ok: false;
  mode: 'invalid-settings';
  message: string;
  errors: string[];
  diagnostics: ThemeSettingsReadDiagnostic[];
}

export type ThemeSettingsEditableState =
  | {
      ok: true;
      payload: ThemeSettingsEditablePayload;
    }
  | ThemeSettingsEditableErrorState;


/** 每个 settings 文件读到的原始 JSON 对象（解析前，含未收敛的脏值）。 */
export type ThemeSettingsRawSources = Partial<
  Record<ThemeSettingsFileGroup, Record<string, unknown>>
>;

/** 一次 settings 读取里某组的 IO/JSON 失败（不含 schema 比对诊断）。 */
export interface ThemeSettingsSourceFailure {
  group: ThemeSettingsFileGroup;
  code: 'invalid-json' | 'invalid-root' | 'read-failed';
  detail?: string;
}

/**
 * legacy 来源：`site.config.mjs` 里迁移前的站点身份配置。
 * 只补齐这些字段，其余历史默认值（`LEGACY_*` 文案）属于 defaults。
 */
export interface ThemeSettingsLegacySources {
  siteTitle?: string;
  siteDescription?: string;
  shellBrandTitle?: string;
  bitsAuthorName?: string;
  bitsAuthorAvatar?: string;
}

/**
 * 纯解析需要的外部探测：解析函数自己绝不读盘。
 * `heroImageExists` 判断 public 相对路径在项目里是否真实存在（缺失时回退默认 hero）。
 */
export interface ThemeSettingsResolveDeps {
  heroImageExists: (localPath: string) => boolean;
  /** 环境变量 `SITE_TIMEZONE` 的当前值（由 IO 层读一次后传入）。 */
  envTimezone: string | null;
}

/** settings 五组文件的唯一顺序清单（读、校验、诊断都按它遍历）。 */
export const SETTINGS_FILE_GROUPS: readonly ThemeSettingsFileGroup[] = ['site', 'shell', 'home', 'page', 'ui'];

/** 组 → 仓库相对路径；诊断信息里的路径文案也取这一份。 */
export const SETTINGS_RELATIVE_PATHS: Record<ThemeSettingsFileGroup, string> = {
  site: 'src/data/settings/site.json',
  shell: 'src/data/settings/shell.json',
  home: 'src/data/settings/home.json',
  page: 'src/data/settings/page.json',
  ui: 'src/data/settings/ui.json'
};
