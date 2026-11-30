/**
 * og:image 的绝对地址：外链原样返回；站内路径补部署 base 后再按站点 origin 绝对化。
 *
 * Astro 图片元数据的 `src` 在带 base 的构建里已经包含 base（例如
 * `/astro-versicarium/_astro/hero.webp`），这里不能再次拼接，否则会得到
 * `/astro-versicarium/astro-versicarium/...`。站点自己写的公开路径（例如
 * `/images/share.webp`）仍需要补 base。
 */
export const resolveOgImageUrl = (
  value: string,
  base: string,
  siteUrl: string | URL
): string => {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;

  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const normalizedValue = value.startsWith('/') ? value : `/${value}`;
  const alreadyBased = normalizedBase !== '/' && normalizedValue.startsWith(normalizedBase);
  const path = alreadyBased ? normalizedValue : `${normalizedBase}${normalizedValue.slice(1)}`;
  return new URL(path, siteUrl).toString();
};

/** 站点默认分享图（`public/og-default.png`，由 `scripts/brand-images.mjs` 生成）。 */
export const DEFAULT_OG_IMAGE_PATH = '/og-default.png';

/**
 * 页面分享图地址：显式传入的 image（frontmatter `ogImage` 或图片元数据）优先，
 * 没有时回退站点默认分享图；拿不到站点 origin（未配置 SITE_URL）时返回 null，
 * 因为相对地址的 og:image 在社交平台上是无效的，宁可整段不输出。
 */
export const resolveOgImageWithDefault = (
  image: string | null | undefined,
  base: string,
  siteUrl: string | URL | null | undefined
): string | null => {
  if (!siteUrl) return null;
  const explicit = typeof image === 'string' ? image.trim() : '';
  return resolveOgImageUrl(explicit || DEFAULT_OG_IMAGE_PATH, base, siteUrl);
};

/**
 * og:image:alt / twitter:image:alt 的文案：显式 alt 优先，其次回退站点描述；
 * 两者都为空时返回 null，避免输出空的 alt。
 */
export const resolveOgImageAltText = (
  alt: string | null | undefined,
  description: string | null | undefined
): string | null => {
  const explicit = typeof alt === 'string' ? alt.trim() : '';
  if (explicit) return explicit;
  const fallback = typeof description === 'string' ? description.trim() : '';
  return fallback || null;
};
