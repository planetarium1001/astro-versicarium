/**
 * page 组解析：五个列表页标题/副标题、归档版本模式、列表 RSS 与分页。
 *
 * 纯函数，只做「收窄 + 三级回退」，不读文件也不读环境变量。
 */
import { isRecord } from '../is-record';
import {
  asArchiveVersionMode,
  asBitsAvatarPath,
  asBoolean,
  asNonEmptyString,
  asNullableString,
  asPaginationPageSize
} from './coerce';
import {
  DEFAULT_PAGE,
  LEGACY_BITS_SUBTITLE,
  LEGACY_BLOG_SUBTITLE
} from './defaults';
import { resolveValue } from './resolve-value';
import type {
  ListRssSettings,
  PageSettings,
  PaginationSettings,
  ThemeSettingsLegacySources,
  ThemeSettingsRawSources,
  ThemeSettingsSources
} from './schema';

export const resolvePageSettings = (
  raw: ThemeSettingsRawSources,
  legacy: ThemeSettingsLegacySources
): { settings: PageSettings; sources: ThemeSettingsSources['page'] } => {
  const pageJson = raw.page;
  const pageListRssJson = isRecord(pageJson?.listRss) ? pageJson.listRss : undefined;
  const resolveListRss = (key: keyof ListRssSettings) =>
    resolveValue(asBoolean(pageListRssJson?.[key]), undefined, DEFAULT_PAGE.listRss[key]);
  const listRssEnabled = resolveListRss('enabled');
  const listRssBlog = resolveListRss('blog');
  const listRssBits = resolveListRss('bits');
  const listRssArchive = resolveListRss('archive');
  const pagePaginationJson = isRecord(pageJson?.pagination) ? pageJson.pagination : undefined;
  const resolvePagination = (scope: keyof PaginationSettings) => {
    const raw = isRecord(pagePaginationJson?.[scope]) ? pagePaginationJson[scope] : undefined;
    return {
      enabled: resolveValue(asBoolean(raw?.enabled), undefined, DEFAULT_PAGE.pagination[scope].enabled),
      pageSize: resolveValue(
        asPaginationPageSize(raw?.pageSize),
        undefined,
        DEFAULT_PAGE.pagination[scope].pageSize
      )
    };
  };
  const paginationHome = resolvePagination('home');
  const paginationBlog = resolvePagination('blog');
  const paginationBits = resolvePagination('bits');
  const paginationDevlog = resolvePagination('devlog');
  const paginationArchive = resolvePagination('archive');
  const pageBlogJson = isRecord(pageJson?.blog) ? pageJson.blog : undefined;
  const pageProjectsJson = isRecord(pageJson?.projects) ? pageJson.projects : undefined;
  const pageArchiveJson = isRecord(pageJson?.archive) ? pageJson.archive : undefined;
  const pageBitsJson = isRecord(pageJson?.bits) ? pageJson.bits : undefined;
  const pageBitsDefaultAuthorJson = isRecord(pageBitsJson?.defaultAuthor) ? pageBitsJson.defaultAuthor : undefined;
  const pageDevlogJson = isRecord(pageJson?.devlog) ? pageJson.devlog : undefined;
  const pageAboutJson = isRecord(pageJson?.about) ? pageJson.about : undefined;
  const blogTitle = resolveValue(
    asNullableString(pageBlogJson?.title),
    undefined,
    DEFAULT_PAGE.blog.title
  );
  const blogSubtitle = resolveValue(
    asNullableString(pageBlogJson?.subtitle),
    LEGACY_BLOG_SUBTITLE,
    DEFAULT_PAGE.blog.subtitle
  );
  const projectsTitle = resolveValue(
    asNullableString(pageProjectsJson?.title),
    undefined,
    DEFAULT_PAGE.projects.title
  );
  const projectsSubtitle = resolveValue<string | null>(
    asNullableString(pageProjectsJson?.subtitle),
    undefined,
    DEFAULT_PAGE.projects.subtitle
  );
  const archiveTitle = resolveValue(
    asNullableString(pageArchiveJson?.title),
    undefined,
    DEFAULT_PAGE.archive.title
  );
  const archiveSubtitle = resolveValue(
    asNullableString(pageArchiveJson?.subtitle),
    undefined,
    DEFAULT_PAGE.archive.subtitle
  );
  const archiveVersionMode = resolveValue(
    asArchiveVersionMode(pageArchiveJson?.versionMode),
    undefined,
    DEFAULT_PAGE.archive.versionMode
  );
  const bitsTitle = resolveValue(
    asNullableString(pageBitsJson?.title),
    undefined,
    DEFAULT_PAGE.bits.title
  );
  const bitsSubtitle = resolveValue(
    asNullableString(pageBitsJson?.subtitle),
    LEGACY_BITS_SUBTITLE,
    DEFAULT_PAGE.bits.subtitle
  );
  const bitsDefaultAuthorName = resolveValue(
    asNonEmptyString(pageBitsDefaultAuthorJson?.name),
    asNonEmptyString(legacy.bitsAuthorName),
    DEFAULT_PAGE.bits.defaultAuthor.name
  );
  const bitsDefaultAuthorAvatar = resolveValue(
    asBitsAvatarPath(pageBitsDefaultAuthorJson?.avatar),
    asBitsAvatarPath(legacy.bitsAuthorAvatar),
    DEFAULT_PAGE.bits.defaultAuthor.avatar
  );
  const devlogTitle = resolveValue(
    asNullableString(pageDevlogJson?.title),
    undefined,
    DEFAULT_PAGE.devlog.title
  );
  const devlogSubtitle = resolveValue<string | null>(
    asNullableString(pageDevlogJson?.subtitle),
    undefined,
    DEFAULT_PAGE.devlog.subtitle
  );
  const aboutTitle = resolveValue(
    asNullableString(pageAboutJson?.title),
    undefined,
    DEFAULT_PAGE.about.title
  );
  const aboutSubtitle = resolveValue<string | null>(
    asNullableString(pageAboutJson?.subtitle),
    undefined,
    DEFAULT_PAGE.about.subtitle
  );

  return {
    settings: {
      blog: {
        title: blogTitle.value,
        subtitle: blogSubtitle.value
      },
      projects: {
        title: projectsTitle.value,
        subtitle: projectsSubtitle.value
      },
      archive: {
        title: archiveTitle.value,
        subtitle: archiveSubtitle.value,
        versionMode: archiveVersionMode.value
      },
      pagination: {
        home: { enabled: paginationHome.enabled.value, pageSize: paginationHome.pageSize.value },
        blog: { enabled: paginationBlog.enabled.value, pageSize: paginationBlog.pageSize.value },
        bits: { enabled: paginationBits.enabled.value, pageSize: paginationBits.pageSize.value },
        devlog: { enabled: paginationDevlog.enabled.value, pageSize: paginationDevlog.pageSize.value },
        archive: { enabled: paginationArchive.enabled.value, pageSize: paginationArchive.pageSize.value }
      },
      bits: {
        title: bitsTitle.value,
        subtitle: bitsSubtitle.value,
        defaultAuthor: {
          name: bitsDefaultAuthorName.value,
          avatar: bitsDefaultAuthorAvatar.value
        }
      },
      devlog: {
        title: devlogTitle.value,
        subtitle: devlogSubtitle.value
      },
      about: {
        title: aboutTitle.value,
        subtitle: aboutSubtitle.value
      },
      listRss: {
        enabled: listRssEnabled.value,
        blog: listRssBlog.value,
        bits: listRssBits.value,
        archive: listRssArchive.value
      }
    },
    sources: {
      BlogTitle: blogTitle.source,
      BlogSubtitle: blogSubtitle.source,
      projectsTitle: projectsTitle.source,
      projectsSubtitle: projectsSubtitle.source,
      archiveTitle: archiveTitle.source,
      archiveSubtitle: archiveSubtitle.source,
      archiveVersionMode: archiveVersionMode.source,
      paginationHomeEnabled: paginationHome.enabled.source,
      paginationHomePageSize: paginationHome.pageSize.source,
      paginationBlogEnabled: paginationBlog.enabled.source,
      paginationBlogPageSize: paginationBlog.pageSize.source,
      paginationBitsEnabled: paginationBits.enabled.source,
      paginationBitsPageSize: paginationBits.pageSize.source,
      paginationDevlogEnabled: paginationDevlog.enabled.source,
      paginationDevlogPageSize: paginationDevlog.pageSize.source,
      paginationArchiveEnabled: paginationArchive.enabled.source,
      paginationArchivePageSize: paginationArchive.pageSize.source,
      bitsTitle: bitsTitle.source,
      bitsSubtitle: bitsSubtitle.source,
      bitsDefaultAuthorName: bitsDefaultAuthorName.source,
      bitsDefaultAuthorAvatar: bitsDefaultAuthorAvatar.source,
      devlogTitle: devlogTitle.source,
      devlogSubtitle: devlogSubtitle.source,
      aboutTitle: aboutTitle.source,
      aboutSubtitle: aboutSubtitle.source
    }
  };
};
