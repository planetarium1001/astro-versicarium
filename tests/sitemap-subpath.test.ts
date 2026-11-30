import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { collectCanonicalBlogPaths } from '../src/lib/sitemap-blog-filter.mjs';

/**
 * FWS-01（P0）端到端门禁：子路径部署构建后，sitemap 必须仍然保留全部「最新版」博客 URL。
 *
 * 需要在仓库根跑一次子路径构建（产物不写回仓库 dist）：
 *   ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/ \
 *   SITE_URL=https://planetarium1001.github.io \
 *   npx astro build --outDir /tmp/fix-a-dist
 *
 * 产物未生成时整组跳过（Lead 的全量 vitest 在无该目录的机器上不应红）。
 * 事故形态（修前实测）：sitemap 16 条 → 7 条，博客文章 URL 全被当旧版本删掉。
 */

const DIST_DIR = process.env.SITEMAP_SUBPATH_DIST_DIR ?? '/tmp/fix-a-dist';
const DIST_READY = existsSync(path.join(DIST_DIR, 'sitemap-0.xml')) && existsSync(path.join(DIST_DIR, 'blog', 'index.json'));

const readDistFile = (relative: string) => readFileSync(path.join(DIST_DIR, relative), 'utf8');

const listSitemapFiles = () => readdirSync(DIST_DIR).filter((name) => /^sitemap-\d+\.xml$/.test(name));

const readSitemapLocs = () =>
  listSitemapFiles().flatMap((fileName) =>
    [...readDistFile(fileName).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1] as string)
  );

type BlogIndexItem = { slug?: string; href?: string; isLatest?: boolean; latestHref?: string };

const readBlogIndex = (): BlogIndexItem[] => {
  const parsed: unknown = JSON.parse(readDistFile(path.join('blog', 'index.json')));
  return Array.isArray(parsed) ? (parsed as BlogIndexItem[]) : [];
};

const pathnameOf = (loc: string) => new URL(loc).pathname;

/** 站点根（`https://host`），从 sitemap 自身的绝对 URL 推导，避免硬编码部署域名。 */
const resolveOrigin = (locs: string[]) => {
  const [first] = locs;
  if (!first) throw new Error('sitemap 里没有 <loc>');
  return new URL(first).origin;
};

describe.skipIf(!DIST_READY)(`子路径构建产物 sitemap（${DIST_DIR}）`, () => {
  const locs = DIST_READY ? readSitemapLocs() : [];
  const items = DIST_READY ? readBlogIndex() : [];
  const latestItems = items.filter((item) => item.isLatest === true && typeof item.href === 'string');
  const origin = DIST_READY ? resolveOrigin(locs) : '';

  it('这次测的确实是子路径构建（index href 带部署 base）', () => {
    expect(latestItems.length).toBeGreaterThan(0);
    for (const item of latestItems) {
      expect(item.href).toMatch(/^\/astro-versicarium\/blog\//);
    }
  });

  it('最新版博客 URL 全部在 sitemap 里（FWS-01 核心断言）', () => {
    const locSet = new Set(locs);
    const missing = latestItems
      .map((item) => `${origin}${item.href}`)
      .filter((expected) => !locSet.has(expected));

    expect(missing).toEqual([]);
  });

  it('sitemap 里的博客文章条数等于最新版条数（没有残留的 dated alias）', () => {
    const canonicalPaths = collectCanonicalBlogPaths(items, '/astro-versicarium/');
    const blogLocs = locs.filter((loc) => pathnameOf(loc).startsWith('/astro-versicarium/blog/'));
    const blogArticleLocs = blogLocs.filter((loc) => {
      const segments = pathnameOf(loc).split('/').filter(Boolean);
      return segments.length === 3; // astro-versicarium / blog / <slug>
    });

    expect(blogArticleLocs).toHaveLength(canonicalPaths.size);
    expect(blogArticleLocs).toHaveLength(latestItems.length);
  });

  it('非最新版（dated alias）条目的 href 不在 sitemap 里', () => {
    const locSet = new Set(locs);
    const aliasHrefs = items
      .filter((item) => item.isLatest === false && typeof item.href === 'string')
      .map((item) => item.href as string);

    for (const href of aliasHrefs) {
      expect(locSet.has(`${origin}${href}`)).toBe(false);
    }
  });

  it('博客 URL 都带部署 base（没有退回域名根的漏补 base URL）', () => {
    const canonicalPaths = collectCanonicalBlogPaths(items, '/astro-versicarium/');
    const blogLocPathnames = locs.map(pathnameOf).filter((pathname) => pathname.includes('/blog/'));

    expect(blogLocPathnames.length).toBeGreaterThan(0);
    for (const pathname of blogLocPathnames) {
      expect(pathname.startsWith('/astro-versicarium/blog/')).toBe(true);
      expect(pathname.startsWith('/blog/')).toBe(false);
    }
    // sitemap 里出现的每个博客文章路径都必须是 allowlist 里的无 base 站点路径。
    for (const loc of locs) {
      const segments = pathnameOf(loc).split('/').filter(Boolean);
      if (segments.length !== 3 || segments[0] !== 'astro-versicarium' || segments[1] !== 'blog') continue;
      expect(canonicalPaths.has(`/blog/${segments[2]}/`)).toBe(true);
    }
  });

  it('非博客页面仍在 sitemap 里（过滤只剪博客版本 URL）', () => {
    const pathnames = new Set(locs.map(pathnameOf));
    for (const pagePath of ['/astro-versicarium/', '/astro-versicarium/about/', '/astro-versicarium/blog/', '/astro-versicarium/projects/']) {
      expect(pathnames.has(pagePath)).toBe(true);
    }
  });
});
