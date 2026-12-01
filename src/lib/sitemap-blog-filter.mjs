/**
 * sitemap 博客过滤：用构建产物 `/blog/index.json` 的最新版 allowlist 修剪 sitemap。
 *
 * `@astrojs/sitemap` 只看到 URL，不知道博客的版本关系；构建结束钩子读 `/blog/index.json`，
 * 把「旧版本快照」与「最新版的 dated alias」从 sitemap 里删掉，只保留最新版 URL。
 *
 * 口径（FWS-01 回归的根因）：两边先统一到「无部署 base 的站内路径」再比对。
 * - `/blog/index.json` 的 `href` 自 0.2.2 起带部署 base（见 `content-index-base.ts`）；
 * - sitemap 的 `<loc>` 由 `@astrojs/sitemap` 用 `site + base` 拼成，也带 base，且是百分号编码的。
 * 早先的实现拿「已剥 base 的 sitemap 路径」去查「带 base 的 index href 集合」，子路径部署
 * （GitHub Pages 项目页）下永不命中 → 全部博客 URL 被当成旧版本删光，且只有一行 info 日志。
 * 因此这里把 allowlist 与 `<loc>` 都剥到「无 base 站点路径」，并显式做百分号解码。
 */

/** 部署 base → 无尾斜杠前缀；`/`（根部署）→ `''`。 */
export const toBasePrefix = (base) => {
  const segment = String(base ?? '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  return segment ? `/${segment}` : '';
};

/**
 * 取出路径部分：href 可能带 `#anchor`/`?query`（例如 `/projects/#demo`），
 * 也接受完整 URL（`https://host/blog/a/`）。
 */
const toPathname = (value) => {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';

  const withoutDecoration = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(withoutDecoration)) {
    try {
      return new URL(withoutDecoration).pathname;
    } catch {
      return withoutDecoration;
    }
  }
  return withoutDecoration;
};

/** 统一成「无尾斜杠 + 单个尾斜杠」的路径；根路径保持 `/`。 */
const withTrailingSlash = (pathname) => {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed ? `${trimmed}/` : '/';
};

/** 按「段边界」剥掉部署 base 前缀；不是该 base 下的路径原样返回。 */
const stripBasePrefix = (pathname, basePrefix) => {
  if (!basePrefix) return pathname;
  if (pathname === basePrefix) return '/';
  if (pathname.startsWith(`${basePrefix}/`)) return pathname.slice(basePrefix.length);
  return pathname;
};

const safeDecodePathname = (pathname) => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    // 非法百分号编码保持原样，交给后面的 /blog/ 判断。
    return pathname;
  }
};

/**
 * 从 `/blog/index.json` 的条目里取出「最新版」的站内路径集合（无部署 base）。
 *
 * @param {unknown} items index.json 反序列化后的值（非数组按空处理）。
 * @param {string} base 部署 base（`/` 或 `/astro-versicarium/`）。
 * @returns {Set<string>} 形如 `/blog/<slug>/` 的无 base 站点路径。
 */
export const collectCanonicalBlogPaths = (items, base) => {
  const basePrefix = toBasePrefix(base);
  const paths = new Set();

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.isLatest !== true) continue;
    if (typeof item.href !== 'string') continue;

    const pathname = toPathname(item.href);
    if (!pathname) continue;

    // index.json 的 href 是未编码的站点路径（RSS 同口径），不再解码；
    // 只有 sitemap 的 <loc> 需要 decodeURIComponent。
    paths.add(withTrailingSlash(stripBasePrefix(pathname, basePrefix)));
  }

  return paths;
};

/**
 * 从一段 sitemap XML 里删除「非最新版」博客 URL。
 *
 * 只处理 `<loc>` 路径恰好是 `/blog/<单段 slug>/` 的条目：更深的路径（`/blog/x/y/`）
 * 与列表页（`/blog/`）一律保留，避免误删别的路由。
 *
 * @param {string} xml sitemap 文件内容。
 * @param {{ canonicalPaths?: Set<string> | Iterable<string>, base?: string }} options
 *   `canonicalPaths` 是 `collectCanonicalBlogPaths()` 的返回值（无 base 站点路径）。
 * @returns {{ xml: string, removed: string[], kept: string[] }} 过滤后的 XML 与两边的路径清单。
 */
export const filterSitemapXml = (xml, { canonicalPaths, base } = {}) => {
  const source = typeof xml === 'string' ? xml : '';
  const basePrefix = toBasePrefix(base);
  const paths = canonicalPaths instanceof Set ? canonicalPaths : new Set(canonicalPaths ?? []);
  const removed = [];
  const kept = [];

  // fail-safe：allowlist 为空时按「无最新版信息」处理，原样返回。
  // 否则一次索引写入异常就会把 sitemap 里的博客 URL 全删光（正是 FWS-01 的事故形态）。
  if (paths.size === 0 || !source) return { xml: source, removed, kept };

  const nextXml = source.replace(/<url>[\s\S]*?<\/url>/g, (block) => {
    const loc = /<loc>([^<]+)<\/loc>/.exec(block)?.[1];
    if (!loc) return block;

    let pathname;
    try {
      pathname = new URL(loc.trim()).pathname;
    } catch {
      return block;
    }

    const sitePath = stripBasePrefix(safeDecodePathname(pathname), basePrefix);
    if (!sitePath.startsWith('/blog/')) return block;

    const segments = sitePath.split('/').filter(Boolean);
    if (segments.length !== 2) return block;

    const canonicalPath = withTrailingSlash(sitePath);
    if (paths.has(canonicalPath)) {
      kept.push(canonicalPath);
      return block;
    }

    removed.push(canonicalPath);
    return '';
  });

  return { xml: nextXml, removed, kept };
};
