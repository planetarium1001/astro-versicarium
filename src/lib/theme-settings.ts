/**
 * 主题设置的公开入口（barrel）。
 *
 * ARCH-02 / FILES-04：实现按职责拆到 `src/lib/settings/`：
 * - `schema.ts`：类型与形状常量（零 node、零 IO）；
 * - `defaults.ts`：历史默认文案与五组默认值；
 * - `resolve.ts`：纯解析（五组 + 组合器）；
 * - `read.ts`：唯一 IO（读盘 / 缓存 / revision / 读取诊断）；
 * - `public.ts`：公开派生（favicon / 备案图标 / 侧栏 href）；
 * - `editor.ts`：后台 canonicalize 入口（可编辑快照 / revision hash）。
 *
 * 本文件只做同名 re-export：57 个既有导入点的模块路径与导出名零改动。
 */
export type {
  // 单值枚举
  SidebarNavId,
  HeroPresetId,
  SidebarDividerVariant,
  ArticleDateDisplayMode,
  ArticleDateGranularity,
  ArchiveVersionMode,
  SiteFilingsScope,
  FontCoverage,
  TypographyRole,
  // 组合键
  HomeIntroLinkKey,
  SiteSocialPresetId,
  SiteSocialIconKey,
  // 结构
  ListRssSettings,
  PaginationScopeSettings,
  PaginationSettings,
  SiteSocialPresetOrder,
  ResolvedSocialItem,
  SiteFilingsSettings,
  ArticleMetaSettings,
  TypographySettings,
  ViewStatsSettings,
  EditableThemeSettings,
  ThemeSettingsEditablePayload,
  // 读取 / 编辑态
  ThemeSettingsFileGroup,
  ThemeSettingsReadDiagnostic,
  ThemeSettingsEditableErrorState,
  // 字体与图标
  ThemeFontId,
  SiteFaviconSlot
} from './settings/schema';

export {
  SCROLLBAR_GUTTER_INLINE_PX,
  getSidebarHref,
  getVisibleArticleMetaTags
} from './settings/public';

export { toEditableThemeSettingsPayload } from './settings/editor';

export {
  getThemeSettingsDir,
  getThemeSettingsFilePath,
  getThemeSettings,
  getThemeSettingsReadDiagnostics,
  getThemeSettingsRevision,
  resetThemeSettingsCache,
  getEditableThemeSettingsPayload,
  getEditableThemeSettingsState,
  getSiteFaviconLinks,
  getSiteFilingIcon
} from './settings/read';
