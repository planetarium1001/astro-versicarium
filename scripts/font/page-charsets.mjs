import { readDistPages } from './dist-pages.mjs';
import { PAGE_CHARSET_ROLE_KEYS, normalizePageRoute } from './font-payload.mjs';

/* 逐页角色字符集：只有渲染产物才知道「这一页实际会出现哪些字」。
   font:build 在首次构建拿到 dist 之后调用（scripts/font-build.mjs -> recordPageCharsets），
   把结果写进 tools/font-manifest.json 的 pageCharsets；BaseLayout 构建期按 route 取本页事实，
   决定是否引入 fonts.dlc.generated.css（0 命中页不加载）。

   为什么由字体管线生成而不是布局里现算：布局拿不到页面的渲染结果，而 dist 是唯一
   与浏览器实际渲染一致的口径；字体资产本来就以 dist 的角色字符集为输入（font:roles），
   两者在同一处生成，避免两套字符提取规则漂移。

   后台路由不收录：后台文案随 Theme Console 迭代频繁变化，且不参与公开首屏载荷优化；
   收录只会让清单跟着后台 UI 抖动。BaseLayout 对后台页沿用全站兜底口径。 */

const ADMIN_ROUTE_PREFIX = '/admin/';

/** 字符并集：保持码位升序，保证清单可复现。 */
const unionChars = (left, right) => {
  const chars = new Set();
  for (const char of `${left ?? ''}${right ?? ''}`) chars.add(char);
  return [...chars].sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).join('');
};

const mergePageRoles = (current, roles) => {
  if (!current) {
    const normalized = {};
    for (const key of PAGE_CHARSET_ROLE_KEYS) normalized[key] = unionChars('', roles?.[key]);
    return normalized;
  }
  const merged = {};
  for (const key of PAGE_CHARSET_ROLE_KEYS) merged[key] = unionChars(current[key], roles?.[key]);
  return merged;
};

/**
 * dist 页面角色字符集（readDistPages 的 pages）→ `{ 路由: { textOnly, display, meta, brand } }`。
 * 同一路由被归一化到两次（例如 `foo.html` 与 `foo/index.html`）时取字符并集：宁可多加载，不丢字形。
 * @param {Array<{ url?: string, roles?: Record<string, string> }>} pages
 * @returns {Record<string, Record<string, string>>}
 */
export const pageCharsetsFromDistPages = (pages) => {
  const byRoute = new Map();
  for (const page of pages ?? []) {
    const route = normalizePageRoute(page?.url);
    if (route.startsWith(ADMIN_ROUTE_PREFIX)) continue;
    byRoute.set(route, mergePageRoles(byRoute.get(route), page?.roles ?? {}));
  }
  const sortedRoutes = [...byRoute.keys()].sort();
  /** @type {Record<string, Record<string, string>>} */
  const result = {};
  for (const route of sortedRoutes) result[route] = byRoute.get(route);
  return result;
};

/**
 * 读取 dist 并生成逐页角色字符集。
 * @param {{ distDir: string }} input
 * @returns {Promise<Record<string, Record<string, string>>>}
 */
export const collectPageCharsets = async ({ distDir }) => {
  const { pages } = await readDistPages(distDir);
  return pageCharsetsFromDistPages(pages);
};

/**
 * 把 pageCharsets 追加到清单末尾（稳定字段顺序；重建后 diff 只落在这块）。
 * @template {Record<string, any>} T
 * @param {T} manifest
 * @param {Record<string, Record<string, string>>} pageCharsets
 * @returns {T & { pageCharsets: Record<string, Record<string, string>> }}
 */
export const withPageCharsets = (manifest, pageCharsets) => {
  const next = { ...manifest };
  delete next.pageCharsets;
  next.pageCharsets = pageCharsets;
  return /** @type {T & { pageCharsets: Record<string, Record<string, string>> }} */ (next);
};
