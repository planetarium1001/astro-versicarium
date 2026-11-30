/**
 * settings 的「公开派生层」：favicon 链接、备案图标、侧栏 href、文章元信息标签截断。
 *
 * 硬约束：零 node 导入。文件存在性探测（favicon / 备案图标）由调用方注入，
 * 这样公开端组件与浏览器侧都能 import，`read.ts` 负责提供 fs probe。
 */
import { DEFAULT_SITE_FAVICON, GENERATED_SITE_FAVICON } from '../../utils/favicon-defaults';
import {
  getSiteFaviconLocalFilePath,
  getSiteFaviconSizesFromPath,
  getSiteFilingIconLocalFilePath
} from '../../utils/format';
import { ARTICLE_META_TAG_LIMITS } from './schema';
import type {
  ArticleMetaDisplayContext,
  SidebarNavId,
  SiteFaviconLink,
  SiteFaviconSettings
} from './schema';

/** 判断 public 相对路径的资源是否真实存在；由 IO 层注入（`read.ts`）。 */
export type PublicAssetExists = (localPath: string) => boolean;

/**
 * 滚动条槽宽，与 global.css 的 --scrollbar-gutter-inline 保持一致。
 * 「页面外缘间隙」是内容盒到浏览器边缘的距离，布局按 --page-inline = 间隙 - 这一份换算。
 */
export const SCROLLBAR_GUTTER_INLINE_PX = 15;

export const getSidebarHref = (id: SidebarNavId): string => SIDEBAR_HREFS[id];

export const SIDEBAR_HREFS: Record<SidebarNavId, string> = {
  blog: '/blog/',
  projects: '/projects/',
  bits: '/bits/',
  devlog: '/devlog/',
  archive: '/archive/',
  about: '/about/'
};

export const getVisibleArticleMetaTags = (
  tags: readonly string[] | null | undefined,
  context: ArticleMetaDisplayContext
): string[] => {
  if (!Array.isArray(tags)) return [];

  return tags
    .map((tag) => (typeof tag === 'string' ? tag.trim() : ''))
    .filter((tag): tag is string => Boolean(tag))
    .slice(0, ARTICLE_META_TAG_LIMITS[context]);
};

// 自定义槽位优先；文件缺失时返回 null，由链接构建回退默认。
// 存在性探测由调用方注入（`read.ts` 的 fs probe）：本模块保持零 node 依赖，浏览器侧也能 import。
const resolveRenderableFaviconPath = (
  value: string | null,
  fileExists: PublicAssetExists
): string | null => {
  if (!value) return null;
  return fileExists(getSiteFaviconLocalFilePath(value)) ? value : null;
};

// 默认资源用相对路径，检查存在性时补成 public 根路径。
const hasDefaultFaviconFile = (value: string, fileExists: PublicAssetExists): boolean =>
  resolveRenderableFaviconPath(`/${value}`, fileExists) !== null;

const createIconLink = (
  href: string,
  type: 'image/svg+xml' | 'image/png',
  sizes?: string
): SiteFaviconLink => ({
  rel: 'icon',
  type,
  ...(sizes ? { sizes } : {}),
  href
});

export const buildSiteFaviconLinks = (
  favicon: SiteFaviconSettings,
  fileExists: PublicAssetExists
): SiteFaviconLink[] => {
  const svg = resolveRenderableFaviconPath(favicon.svg, fileExists);
  const png = resolveRenderableFaviconPath(favicon.png, fileExists);
  const appleTouchIcon = resolveRenderableFaviconPath(favicon.appleTouchIcon, fileExists);
  const generatedIco = resolveRenderableFaviconPath(GENERATED_SITE_FAVICON.ico, fileExists);
  const generatedPng16 = resolveRenderableFaviconPath(GENERATED_SITE_FAVICON.png16, fileExists);
  const generatedPng32 = resolveRenderableFaviconPath(GENERATED_SITE_FAVICON.png32, fileExists);
  const generatedAppleTouchIcon = resolveRenderableFaviconPath(GENERATED_SITE_FAVICON.appleTouchIcon, fileExists);
  const generatedIcon192 = resolveRenderableFaviconPath(GENERATED_SITE_FAVICON.icon192, fileExists);
  const generatedIcon512 = resolveRenderableFaviconPath(GENERATED_SITE_FAVICON.icon512, fileExists);
  const generatedManifest = resolveRenderableFaviconPath(GENERATED_SITE_FAVICON.manifest, fileExists);
  const hasCustomTabIcon = Boolean(svg || png);

  const links: SiteFaviconLink[] = [];
  if (!hasCustomTabIcon) {
    if (generatedPng16) links.push(createIconLink(generatedPng16, 'image/png', '16x16'));
    if (generatedPng32) links.push(createIconLink(generatedPng32, 'image/png', '32x32'));
    if (!generatedPng16 && !generatedPng32) {
      if (hasDefaultFaviconFile(DEFAULT_SITE_FAVICON.svg, fileExists)) {
        links.push(createIconLink(DEFAULT_SITE_FAVICON.svg, 'image/svg+xml', 'any'));
      }
      if (hasDefaultFaviconFile(DEFAULT_SITE_FAVICON.png, fileExists)) {
        links.push(createIconLink(DEFAULT_SITE_FAVICON.png, 'image/png', '32x32'));
      }
    }
  } else {
    // 生成器的 16×16 是缩略尺寸专项派生（品牌源图下会补外环）。放在 SVG 之前：
    // 有的浏览器按 link 顺序取第一个匹配尺寸的图标，先给 16×16 才能拿到补过外环的那一帧；
    // SVG 仍是矢量入口，排在后面兜底。文件缺失时该条不出现。
    if (generatedPng16 && generatedPng16 !== png) {
      links.push(createIconLink(generatedPng16, 'image/png', '16x16'));
    }
    if (svg) links.push(createIconLink(svg, 'image/svg+xml', 'any'));
    if (png) links.push(createIconLink(png, 'image/png', getSiteFaviconSizesFromPath(png) ?? undefined));
  }

  // ICO 兜底：Safari/旧浏览器会隐式请求 /favicon.ico；用户文件优先，生成器只在缺失时写入。
  if (generatedIco) {
    links.push({
      rel: 'icon',
      type: 'image/x-icon',
      href: generatedIco
    });
  }

  if (generatedIcon192) {
    links.push(createIconLink(generatedIcon192, 'image/png', '192x192'));
  }
  if (generatedIcon512) {
    links.push(createIconLink(generatedIcon512, 'image/png', '512x512'));
  }
  if (generatedManifest) {
    links.push({ rel: 'manifest', href: generatedManifest });
  }

  const defaultAppleTouchIcon = !hasCustomTabIcon
    && hasDefaultFaviconFile(DEFAULT_SITE_FAVICON.appleTouchIcon, fileExists)
    ? DEFAULT_SITE_FAVICON.appleTouchIcon
    : null;
  const touchHref = appleTouchIcon
    ?? png
    ?? generatedAppleTouchIcon
    ?? defaultAppleTouchIcon;
  if (touchHref) {
    const isReusedTabIcon = !appleTouchIcon && touchHref === png;
    const touchSizes = appleTouchIcon
      ? getSiteFaviconSizesFromPath(appleTouchIcon)
      : isReusedTabIcon
        ? null
        : getSiteFaviconSizesFromPath(touchHref) ?? '180x180';
    links.push({
      rel: 'apple-touch-icon',
      ...(touchSizes ? { sizes: touchSizes } : {}),
      href: touchHref
    });
  }
  return links;
};

/**
 * 备案图标：https 外链原样返回；public 相对路径仅在文件存在时返回，防止输出裂图。
 */
export const buildSiteFilingIcon = (
  icon: string | null,
  fileExists: PublicAssetExists
): { href: string; external: boolean } | null => {
  if (!icon) return null;
  if (/^https:\/\//i.test(icon)) return { href: icon, external: true };

  return fileExists(getSiteFilingIconLocalFilePath(icon)) ? { href: icon, external: false } : null;
};
