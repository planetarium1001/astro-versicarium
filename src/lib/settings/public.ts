/**
 * settings 的「公开派生层」：favicon 链接、备案图标、侧栏 href、文章元信息标签截断、
 * 站点时区控件的展示状态（来源徽标 / 只读态 / 本地时间预览）。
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
import { formatTimeZonePreview, isValidIanaTimeZone } from '../../utils/timezone';
import { ARTICLE_META_TAG_LIMITS } from './schema';
import type {
  ArticleMetaDisplayContext,
  SettingSource,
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

/** 站点时区控件能展示的来源：环境变量覆盖 / 后台自定义（site.json）/ 站点默认。 */
export type SiteTimezoneControlSource = 'env' | 'new' | 'default';

export type SiteTimezoneControlState = {
  source: SiteTimezoneControlSource;
  /** 输入框当前值（已裁剪空白）；为空时展示站点默认时区。 */
  value: string;
  valid: boolean;
  /** `SITE_TIMEZONE` 覆盖时输入框只读：只有改环境变量才生效。 */
  disabled: boolean;
  badgeText: string;
  tone: 'neutral' | 'info' | 'warning' | 'danger';
  /** 输入框下方实时预览：`当前：2026-12-01 16:57（UTC+8）`。 */
  previewText: string;
  hintText: string;
};

const SITE_TIMEZONE_CONTROL_BADGES: Record<SiteTimezoneControlSource, string> = {
  env: '来源：环境变量覆盖',
  new: '来源：自定义',
  default: '来源：站点默认'
};

const SITE_TIMEZONE_CONTROL_TONES: Record<SiteTimezoneControlSource, SiteTimezoneControlState['tone']> = {
  env: 'warning',
  new: 'info',
  default: 'neutral'
};

/** settings 的来源枚举（`new` / `legacy` / `default` / `env`）收窄成控件认识的三档。 */
const normalizeSiteTimezoneControlSource = (source: SettingSource | undefined): SiteTimezoneControlSource => {
  if (source === 'env') return 'env';
  if (source === 'new') return 'new';
  return 'default';
};

/**
 * 后台「站点时区」控件的展示状态（纯函数）：来源徽标、只读态、本地时间预览与说明文案的唯一来源，
 * 服务端静态渲染（AdminSiteSection.astro）与浏览器端表单编解码（form-codec/settings.ts）共用。
 *
 * 来源判定：
 * - `source: 'env'` 来自服务端解析（浏览器端不读环境变量），只读并提示改环境变量后重启；
 * - 其余情况按「输入值是否等于站点默认值」推断：保存后的 payload 不再带 `sources`，
 *   值相同就等价于使用默认值（提交时也会回写成默认值）；
 * - 空值按站点默认处理（清空输入保存时会回落到默认时区），非法值给危险色提示。
 */
export const describeSiteTimezoneControl = ({
  source,
  timezone,
  defaultTimezone,
  at = new Date()
}: {
  source?: SettingSource;
  timezone: unknown;
  defaultTimezone: string;
  at?: Date;
}): SiteTimezoneControlState => {
  const normalizedSource = normalizeSiteTimezoneControlSource(source);
  const value = typeof timezone === 'string' ? timezone.trim() : '';
  const effectiveValue = value || defaultTimezone;
  const valid = isValidIanaTimeZone(effectiveValue);
  const previewText = valid
    ? (formatTimeZonePreview(effectiveValue, at)?.text ?? '')
    : '当前：无法识别该时区（示例：Asia/Shanghai）';

  if (normalizedSource === 'env') {
    return {
      source: 'env',
      value,
      valid,
      disabled: true,
      badgeText: SITE_TIMEZONE_CONTROL_BADGES.env,
      tone: SITE_TIMEZONE_CONTROL_TONES.env,
      previewText,
      hintText: '由 SITE_TIMEZONE 环境变量覆盖（只读）；修改环境变量后需重启 dev server 才会生效。'
    };
  }

  if (!valid) {
    return {
      source: normalizedSource,
      value,
      valid: false,
      disabled: false,
      badgeText: '来源：时区无效',
      tone: 'danger',
      previewText,
      hintText: '站点时区必须是有效的 IANA 名称（示例：Asia/Shanghai、UTC）。'
    };
  }

  const usingDefault = value === '' || value === defaultTimezone;
  const shownSource: SiteTimezoneControlSource = usingDefault ? 'default' : 'new';
  return {
    source: shownSource,
    value,
    valid: true,
    disabled: false,
    badgeText: SITE_TIMEZONE_CONTROL_BADGES[shownSource],
    tone: SITE_TIMEZONE_CONTROL_TONES[shownSource],
    previewText,
    hintText: usingDefault
      ? `未自定义，使用站点默认时区（${defaultTimezone}）；填入其他 IANA 名称并保存即可覆盖。`
      : '保存后写入 src/data/settings/site.json；时区快照需重启 dev server 才会同步到编辑器。'
  };
};
