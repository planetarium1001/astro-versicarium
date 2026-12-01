import type { SidebarNavId, SiteSocialPresetId } from '../../lib/theme-settings';
import { validateAdminThemeSettings } from '../../lib/admin-console/theme-shared';
import type { AdminThemeControls } from './controls';
import { type EditableSettings } from './form-codec';

export type ValidationIssue = {
  message: string;
  focusTarget?: () => HTMLElement | null;
};

type QueryAll = <T extends Element>(parent: ParentNode, selector: string) => T[];

type TargetResolver = () => HTMLElement | null;

/**
 * 校验上下文：只保留「谁提供表单/控件/社交与导航目标」这 9 个字段。
 *
 * 旧实现把 84 个 `input*` 元素平铺在上下文里（`createValidation` 形参也逐个解构），
 * 新增一个设置项要同步改 3 处。现在控件引用统一走 `controls.ts` 的
 * `AdminThemeControls`，跨域动作按 `social` / `nav` 分组；路径→元素的映射见
 * `createSharedIssueTargets` 的表驱动实现（原来 211 行手写 switch）。
 */
export type ValidationContext = {
  form: HTMLFormElement;
  queryAll: QueryAll;
  footerStartYearMax: number;
  socialCustomAddBtn: HTMLElement;
  controls: AdminThemeControls;
  social: {
    getPresetFieldTarget: (id: SiteSocialPresetId, field: 'order' | 'href') => TargetResolver;
    getCustomFieldTarget: (
      index: number,
      field: 'order' | 'iconKey' | 'id' | 'label' | 'href'
    ) => TargetResolver;
    getCustomVisibilityTarget: (index: number) => TargetResolver;
  };
  nav: {
    getNavFieldTarget: (id: SidebarNavId, field: 'label' | 'ornament' | 'order' | 'visible') => TargetResolver;
    getFirstNavLabelTarget: () => HTMLElement | null;
  };
  /** 分页控件 id 约定 `page-pagination-<scope>-<field>`；可注入，便于聚焦行为单测。 */
  paginationInput?: (scope: string, field: 'enabled' | 'size') => HTMLElement | null;
};

const CUSTOM_ITEM_PATH_RE = /^site\.socialLinks\.custom\[(\d+)\](?:\.(id|label|href|iconKey|order|visible))?$/;
const NAV_PATH_RE = /^shell\.nav(?:(?:\.([a-z]+))|\[(\d+)\])(?:\.(id|label|ornament|order|visible))?$/;
const PAGE_TITLE_INPUT_KEYS = ['blog', 'projects', 'archive', 'bits', 'devlog', 'about'] as const;

export const createValidation = (context: ValidationContext) => {
  const {
    form,
    queryAll,
    footerStartYearMax,
    socialCustomAddBtn,
    controls,
    social,
    nav
  } = context;
  const paginationInput = context.paginationInput
    ?? ((scope: string, field: 'enabled' | 'size'): HTMLElement | null =>
      document.getElementById(`page-pagination-${scope}-${field}`));

  const createIssue = (message: string, focusTarget?: () => HTMLElement | null): ValidationIssue =>
    focusTarget ? { message, focusTarget } : { message };

  const resolveIssueField = (issue: ValidationIssue): HTMLElement | null => {
    const candidate = issue.focusTarget?.();
    return candidate instanceof HTMLElement ? candidate : null;
  };

  const clearInvalidFields = (): void => {
    queryAll<HTMLElement>(form, '[aria-invalid="true"]').forEach((element) => element.removeAttribute('aria-invalid'));
  };

  const markInvalidFields = (issues: readonly ValidationIssue[]): void => {
    clearInvalidFields();
    const seen = new Set<HTMLElement>();
    issues.forEach((issue) => {
      const field = resolveIssueField(issue);
      if (!field || seen.has(field)) return;
      field.setAttribute('aria-invalid', 'true');
      seen.add(field);
    });
  };

  /* 字体卡片组本身不可聚焦，聚焦目标退到组内选中（或首个）radio。 */
  const getTypographyFocusTarget = (group: HTMLElement): HTMLElement =>
    group.querySelector<HTMLElement>('input[type="radio"]:checked')
    ?? group.querySelector<HTMLElement>('input[type="radio"]')
    ?? group;

  const pageTitleTargets: Record<(typeof PAGE_TITLE_INPUT_KEYS)[number], TargetResolver> = {
    blog: () => controls.inputPageBlogTitle,
    projects: () => controls.inputPageProjectsTitle,
    archive: () => controls.inputPageArchiveTitle,
    bits: () => controls.inputPageBitsTitle,
    devlog: () => controls.inputPageDevlogTitle,
    about: () => controls.inputPageAboutTitle
  };
  const pageSubtitleTargets: Record<(typeof PAGE_TITLE_INPUT_KEYS)[number], TargetResolver> = {
    blog: () => controls.inputPageBlogSubtitle,
    projects: () => controls.inputPageProjectsSubtitle,
    archive: () => controls.inputPageArchiveSubtitle,
    bits: () => controls.inputPageBitsSubtitle,
    devlog: () => controls.inputPageDevlogSubtitle,
    about: () => controls.inputPageAboutSubtitle
  };

  /** 共享校验 issue.path → 可聚焦元素：表驱动，新增设置项只加一行。 */
  const createSharedIssueTargets = (): ReadonlyMap<string, TargetResolver> => new Map<string, TargetResolver>([
    ['site.title', () => controls.inputSiteTitle],
    ['shell.titleNarrow', () => controls.inputShellTitleNarrow],
    ['site.description', () => controls.inputSiteDescription],
    ['site.defaultLocale', () => controls.inputSiteDefaultLocale],
    ['site.timezone', () => controls.inputSiteTimezone],
    ['page.listRss.enabled', () => controls.inputPageListRssEnabled],
    ['page.listRss.blog', () => controls.inputPageListRssBlog],
    ['page.listRss.bits', () => controls.inputPageListRssBits],
    ['page.listRss.archive', () => controls.inputPageListRssArchive],
    ['page.archive.versionMode', () => controls.inputPageArchiveVersionMode],
    ['ui.articleMeta.dateDisplay', () => controls.inputUiArticleDateDisplay],
    ['ui.articleMeta.dateGranularity', () => controls.inputUiArticleDateGranularity],
    ['ui.cardDateDisplay', () => controls.inputUiCardDateDisplay],
    ['site.titleMaxPercent', () => controls.inputSiteTitleMaxPercent],
    ['site.pageGapPx', () => controls.inputSitePageGapPx],
    ['site.railOffsetPx', () => controls.inputSiteRailOffsetPx],
    ['site.footer.startYear', () => controls.inputSiteFooterStartYear],
    ['site.footer.showCurrentYear', () => controls.inputSiteFooterShowCurrentYear],
    ['site.filings.icp.number', () => controls.inputSiteFilingsIcpNumber],
    ['site.filings.icp.link', () => controls.inputSiteFilingsIcpLink],
    ['site.filings.police.number', () => controls.inputSiteFilingsPoliceNumber],
    ['site.filings.police.link', () => controls.inputSiteFilingsPoliceLink],
    ['site.filings.police.icon', () => controls.inputSiteFilingsPoliceIcon],
    ['site.filings.scope', () => controls.inputSiteFilingsScope],
    ['site.footer.copyright', () => controls.inputSiteFooterCopyright],
    ['site.adminOverview.publicVisible', () => controls.inputSiteAdminOverviewPublicVisible],
    ['site.adminOverview.hiddenMessage', () => controls.inputSiteAdminOverviewHiddenMessage],
    ['site.favicon.svg', () => form.querySelector<HTMLElement>('[data-favicon-upload="png"]')],
    ['site.favicon.png', () => form.querySelector<HTMLElement>('[data-favicon-clear="png"]')],
    ['site.favicon.appleTouchIcon', () => form.querySelector<HTMLElement>('[data-favicon-clear="appleTouchIcon"]')],
    ['site.socialLinks.github', () => controls.inputSiteSocialGithub],
    ['site.socialLinks.x', () => controls.inputSiteSocialX],
    ['site.socialLinks.email', () => controls.inputSiteSocialEmail],
    ['site.socialLinks.custom', () => socialCustomAddBtn],
    ['shell.brandTitle', () => controls.inputShellBrandTitle],
    ['shell.quote', () => controls.inputShellQuote],
    ['shell.nav', () => nav.getFirstNavLabelTarget()],
    ['home.introLead', () => controls.inputHomeIntroLead],
    ['home.showIntroLead', () => controls.inputHomeShowIntroLead],
    ['home.introMore', () => controls.inputHomeIntroMore],
    ['home.showIntroMore', () => controls.inputHomeShowIntroMore],
    ['home.introMoreLinks', () => controls.inputHomeIntroMoreLinkPrimary],
    ['home.heroPresetId', () => controls.inputHomeShowHero],
    ['home.heroImageSrc', () => controls.inputHeroImageSrc],
    ['home.heroImageAlt', () => controls.inputHeroImageAlt],
    ['page.bits.defaultAuthor.name', () => controls.inputPageBitsAuthorName],
    ['page.bits.defaultAuthor.avatar', () => controls.inputPageBitsAuthorAvatar],
    ['ui.viewStats.showPv', () => controls.inputViewStatsShowPv],
    ['ui.viewStats.pvLabel', () => controls.inputViewStatsPvLabel],
    ['ui.viewStats.showUv', () => controls.inputViewStatsShowUv],
    ['ui.viewStats.uvLabel', () => controls.inputViewStatsUvLabel],
    ['ui.viewStats.onArticleMeta', () => controls.inputViewStatsOnArticleMeta],
    ['ui.viewStats.onIndexPages', () => controls.inputViewStatsOnIndexPages],
    ['ui.floatStack.showResumeReading', () => controls.inputFloatStackShowResumeReading],
    ['ui.floatStack.showScrollTop', () => controls.inputFloatStackShowScrollTop],
    ['ui.sidebarActions.showRssLink', () => controls.inputSidebarActionsShowRssLink],
    ['ui.sidebarActions.showThemeToggle', () => controls.inputSidebarActionsShowThemeToggle],
    ['ui.sidebarActions.showAdminEntry', () => controls.inputSidebarActionsShowAdminEntry],
    ['ui.articleMeta.showDate', () => controls.inputArticleMetaShowDate],
    ['ui.articleMeta.dateLabel', () => controls.inputArticleMetaDateLabel],
    ['ui.articleMeta.showTags', () => controls.inputArticleMetaShowTags],
    ['ui.articleMeta.showWordCount', () => controls.inputArticleMetaShowWordCount],
    ['ui.articleMeta.showReadingTime', () => controls.inputArticleMetaShowReadingTime],
    ['ui.layout.sidebarDivider', () => controls.inputSidebarDividerDefault],
    ['ui.typography.readable', () => getTypographyFocusTarget(controls.inputTypographyReadable)],
    ['ui.typography.copy', () => getTypographyFocusTarget(controls.inputTypographyCopy)],
    ['ui.typography.mono', () => getTypographyFocusTarget(controls.inputTypographyMono)],
    ['ui.typography.brand', () => getTypographyFocusTarget(controls.inputTypographyBrand)],
    ['page.blog.title', pageTitleTargets.blog],
    ['page.projects.title', pageTitleTargets.projects],
    ['page.archive.title', pageTitleTargets.archive],
    ['page.bits.title', pageTitleTargets.bits],
    ['page.devlog.title', pageTitleTargets.devlog],
    ['page.about.title', pageTitleTargets.about],
    ['page.blog.subtitle', pageSubtitleTargets.blog],
    ['page.projects.subtitle', pageSubtitleTargets.projects],
    ['page.archive.subtitle', pageSubtitleTargets.archive],
    ['page.bits.subtitle', pageSubtitleTargets.bits],
    ['page.devlog.subtitle', pageSubtitleTargets.devlog],
    ['page.about.subtitle', pageSubtitleTargets.about],
    ['ui.entryVersionName', () => form.querySelector<HTMLElement>('#ui-entry-version-name')],
    ['ui.entrySeriesMode', () => form.querySelector<HTMLElement>('#ui-entry-series-mode')],
    ['ui.entrySeriesOrder', () => form.querySelector<HTMLElement>('#ui-entry-series-order')],
    ['ui.fontCoverage', () => form.querySelector<HTMLElement>('#ui-font-coverage')]
  ]);
  const sharedIssueTargets = createSharedIssueTargets();

  const resolveSharedIssueTarget = (path: string): TargetResolver | undefined => {
    const sharedTarget = sharedIssueTargets.get(path);
    if (sharedTarget) return sharedTarget;

    if (path.startsWith('site.socialLinks.presetOrder.')) {
      const presetId = path.slice('site.socialLinks.presetOrder.'.length) as SiteSocialPresetId;
      return social.getPresetFieldTarget(presetId, 'order');
    }

    const customMatch = path.match(CUSTOM_ITEM_PATH_RE);
    if (customMatch) {
      const index = Number.parseInt(customMatch[1] ?? '', 10);
      const field = customMatch[2];
      if (!Number.isInteger(index)) return undefined;
      if (field === 'visible') return social.getCustomVisibilityTarget(index);
      if (field) return social.getCustomFieldTarget(index, field as 'id' | 'label' | 'href' | 'iconKey' | 'order');
      return social.getCustomFieldTarget(index, 'id');
    }

    if (path.startsWith('home.introMoreLinks[')) {
      return () => controls.inputHomeIntroMoreLinkPrimary;
    }

    if (path.startsWith('page.pagination.')) {
      const segments = path.split('.');
      const scope = segments[2] ?? '';
      const field = segments[3] === 'pageSize' ? 'size' : 'enabled';
      return () => paginationInput(scope, field);
    }

    if (path.startsWith('page.')) {
      const segments = path.split('.');
      const pageId = segments[1] as (typeof PAGE_TITLE_INPUT_KEYS)[number] | undefined;
      const field = segments[2];
      if (pageId && PAGE_TITLE_INPUT_KEYS.includes(pageId)) {
        if (field === 'title') return pageTitleTargets[pageId];
        if (field === 'subtitle') return pageSubtitleTargets[pageId];
      }
    }

    const navMatch = path.match(NAV_PATH_RE);
    if (navMatch) {
      const navId = navMatch[1] as SidebarNavId | undefined;
      const field = navMatch[3];
      if (!navId) return () => nav.getFirstNavLabelTarget();
      if (!field || field === 'id' || field === 'label') return nav.getNavFieldTarget(navId, 'label');
      if (field === 'ornament' || field === 'order' || field === 'visible') {
        return nav.getNavFieldTarget(navId, field);
      }
      return () => nav.getFirstNavLabelTarget();
    }

    return undefined;
  };

  const validateSettings = (settings: EditableSettings): ValidationIssue[] =>
    validateAdminThemeSettings(settings, { footerStartYearMax }).map((issue) =>
      createIssue(issue.message, resolveSharedIssueTarget(issue.path))
    );

  return {
    validateSettings,
    clearInvalidFields,
    markInvalidFields,
    resolveIssueField
  };
};
