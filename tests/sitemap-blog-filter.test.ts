import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  collectCanonicalBlogPaths,
  filterSitemapXml,
  toBasePrefix
} from '../src/lib/sitemap-blog-filter.mjs';

/**
 * FWS-01（P0）：sitemap 过滤钩子的 allowlist 与 `<loc>` 必须统一到「无部署 base 站点路径」。
 *
 * 回归形态（子路径部署，GitHub Pages 项目页）：
 * - `/blog/index.json` 的 href 自 0.2.2 起带部署 base；
 * - sitemap 的 `<loc>` 由 site + base 拼成，也带 base；
 * 早先只剥 `<loc>` 一侧，于是「剥了 base 的路径」查「带 base 的集合」永不命中 →
 * 每条博客 URL 都被当旧版本删掉（真实构建：sitemap 16 条 → 7 条，博客 URL 全丢）。
 */

const BASE = '/astro-versicarium/';
const SITE = 'https://example.github.io';

const LATEST_SLUGS = ['theme-introduction', '2026-10-01-writing-and-content-structure', '2026-08-12-publish-check'];
const ALIAS_SLUGS = ['2026-09-10-theme-introduction', '2026-10-22-theme-introduction'];
const NON_BLOG_PATHS = ['/', '/about/', '/blog/', '/archive/', '/projects/'];

const sitePrefix = (base: string) => `${SITE}${base === '/' ? '/' : base}`;

/** 与 @astrojs/sitemap 产物同形状的 url block。 */
const urlBlock = (loc: string) => `  <url>\n    <loc>${loc}</loc>\n  </url>`;

const buildSitemap = (locs: string[]) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...locs.map(urlBlock),
    '</urlset>',
    ''
  ].join('\n');

/** 与 /blog/index.json 同形状：href 已带部署 base（0.2.2 口径）。 */
const buildIndexItems = (base: string) => [
  ...LATEST_SLUGS.map((slug) => ({ slug, isLatest: true, href: `${base}blog/${slug}/`, latestHref: `${base}blog/${slug}/` })),
  ...ALIAS_SLUGS.map((slug) => ({ slug, isLatest: false, href: `${base}blog/${slug}/`, latestHref: `${base}blog/theme-introduction/` }))
];

const buildSitemapLocs = (base: string) => {
  const prefix = sitePrefix(base);
  return [
    ...NON_BLOG_PATHS.map((p) => `${prefix}${p.slice(1)}`),
    ...LATEST_SLUGS.map((slug) => `${prefix}blog/${slug}/`),
    ...ALIAS_SLUGS.map((slug) => `${prefix}blog/${slug}/`)
  ];
};

const locsOf = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);

const describeCases = [
  { label: 'base=/', base: '/' },
  { label: 'base=/astro-versicarium/（GitHub Pages 项目页）', base: BASE }
] as const;

describe('toBasePrefix', () => {
  it('根部署是空前缀，子路径部署是无尾斜杠前缀', () => {
    expect(toBasePrefix('/')).toBe('');
    expect(toBasePrefix('')).toBe('');
    expect(toBasePrefix(undefined)).toBe('');
    expect(toBasePrefix(BASE)).toBe('/astro-versicarium');
    expect(toBasePrefix('astro-versicarium')).toBe('/astro-versicarium');
    expect(toBasePrefix('//astro-versicarium//')).toBe('/astro-versicarium');
  });
});

describe('collectCanonicalBlogPaths', () => {
  it('只收 isLatest 条目，并统一成「无 base + 尾斜杠」的站点路径', () => {
    expect(collectCanonicalBlogPaths(buildIndexItems('/'), '/')).toEqual(
      new Set(LATEST_SLUGS.map((slug) => `/blog/${slug}/`))
    );
    expect(collectCanonicalBlogPaths(buildIndexItems(BASE), BASE)).toEqual(
      new Set(LATEST_SLUGS.map((slug) => `/blog/${slug}/`))
    );
  });

  it('缺尾斜杠 / 带 query 或 hash 的 href 也能归一', () => {
    const items = [
      { isLatest: true, href: '/blog/no-trailing' },
      { isLatest: true, href: '/projects/#demo' }
    ];
    expect(collectCanonicalBlogPaths(items, '/')).toEqual(new Set(['/blog/no-trailing/', '/projects/']));
  });

  it('非数组、空条目、非字符串 href 一律跳过', () => {
    expect(collectCanonicalBlogPaths(undefined, '/').size).toBe(0);
    expect(collectCanonicalBlogPaths({}, '/').size).toBe(0);
    expect(collectCanonicalBlogPaths([null, { isLatest: true }, { href: '/blog/a/' }], '/').size).toBe(0);
  });

  it('base 前缀按段边界匹配，不会把 /astro-versicarium-other 误剥', () => {
    const items = [{ isLatest: true, href: '/astro-versicarium-other/blog/a/' }];
    expect(collectCanonicalBlogPaths(items, BASE)).toEqual(new Set(['/astro-versicarium-other/blog/a/']));
  });
});

describe('filterSitemapXml', () => {
  for (const { label, base } of describeCases) {
    it(`${label}：保留最新版、删除 dated alias，其他路由不动`, () => {
      const xml = buildSitemap(buildSitemapLocs(base));
      const canonicalPaths = collectCanonicalBlogPaths(buildIndexItems(base), base);

      const result = filterSitemapXml(xml, { canonicalPaths, base });

      expect([...result.removed].sort()).toEqual(ALIAS_SLUGS.map((slug) => `/blog/${slug}/`).sort());
      expect([...result.kept].sort()).toEqual(LATEST_SLUGS.map((slug) => `/blog/${slug}/`).sort());

      const remaining = locsOf(result.xml);
      const prefix = sitePrefix(base);
      for (const slug of LATEST_SLUGS) {
        expect(remaining).toContain(`${prefix}blog/${slug}/`);
      }
      for (const slug of ALIAS_SLUGS) {
        expect(remaining).not.toContain(`${prefix}blog/${slug}/`);
      }
      for (const pathValue of NON_BLOG_PATHS) {
        expect(remaining).toContain(`${prefix}${pathValue.slice(1)}`);
      }
      expect(remaining).toHaveLength(NON_BLOG_PATHS.length + LATEST_SLUGS.length);
    });
  }

  it('FWS-01 回归：index href 与 sitemap loc 都带 base 时，不得把最新版当非最新版删掉', () => {
    const xml = buildSitemap(buildSitemapLocs(BASE));
    const canonicalPaths = collectCanonicalBlogPaths(buildIndexItems(BASE), BASE);

    const result = filterSitemapXml(xml, { canonicalPaths, base: BASE });

    // 事故形态是 removed=9 / kept=0（全部删光）；这里只允许删 dated alias。
    expect(result.removed).toHaveLength(ALIAS_SLUGS.length);
    expect(result.kept).toHaveLength(LATEST_SLUGS.length);
    expect(locsOf(result.xml)).toContain(`${SITE}/astro-versicarium/blog/theme-introduction/`);
  });

  it('CJK slug：sitemap 百分号编码、index href 未编码时仍能对上（不误删）', () => {
    const slug = '中文版本说明';
    const xml = buildSitemap([`${sitePrefix(BASE)}blog/${encodeURIComponent(slug)}/`]);
    const items = [{ isLatest: true, href: `${BASE}blog/${slug}/` }];

    const result = filterSitemapXml(xml, { canonicalPaths: collectCanonicalBlogPaths(items, BASE), base: BASE });

    expect(result.removed).toEqual([]);
    expect(result.kept).toEqual([`/blog/${slug}/`]);
    expect(locsOf(result.xml)).toEqual([`${sitePrefix(BASE)}blog/${encodeURIComponent(slug)}/`]);
  });

  it('只剪 /blog/<单段 slug>/：列表页、更深路由、非博客路由都保留', () => {
    const xml = buildSitemap([
      sitePrefix(BASE),
      `${sitePrefix(BASE)}blog/`,
      `${sitePrefix(BASE)}blog/a/b/`,
      `${sitePrefix(BASE)}bits/draft-dialog/`,
      `${sitePrefix(BASE)}blog/stale/`
    ]);
    const items = [{ isLatest: true, href: `${BASE}blog/kept/` }];

    const result = filterSitemapXml(xml, { canonicalPaths: collectCanonicalBlogPaths(items, BASE), base: BASE });

    expect(result.removed).toEqual(['/blog/stale/']);
    expect(locsOf(result.xml)).toEqual([
      sitePrefix(BASE),
      `${sitePrefix(BASE)}blog/`,
      `${sitePrefix(BASE)}blog/a/b/`,
      `${sitePrefix(BASE)}bits/draft-dialog/`
    ]);
  });

  it('allowlist 为空时原样返回（fail-safe：不能把整站博客 URL 删光）', () => {
    const xml = buildSitemap(buildSitemapLocs(BASE));

    expect(filterSitemapXml(xml, { canonicalPaths: new Set(), base: BASE })).toEqual({
      xml,
      removed: [],
      kept: []
    });
    expect(filterSitemapXml(xml, { base: BASE }).xml).toBe(xml);
  });

  it('非法 loc 或缺 <loc> 的 url block 原样保留', () => {
    const xml = [
      '<urlset>',
      '  <url>',
      '    <loc>not-a-url</loc>',
      '  </url>',
      '  <url>',
      '    <lastmod>2026-01-01</lastmod>',
      '  </url>',
      '</urlset>'
    ].join('\n');

    const result = filterSitemapXml(xml, { canonicalPaths: new Set(['/blog/a/']), base: '/' });

    expect(result.removed).toEqual([]);
    expect(result.xml).toBe(xml);
  });

  it('幂等：对已过滤的 XML 再跑一次不再变化', () => {
    const base = BASE;
    const xml = buildSitemap(buildSitemapLocs(base));
    const canonicalPaths = collectCanonicalBlogPaths(buildIndexItems(base), base);

    const once = filterSitemapXml(xml, { canonicalPaths, base });
    const twice = filterSitemapXml(once.xml, { canonicalPaths, base });

    expect(twice.xml).toBe(once.xml);
    expect(twice.removed).toEqual([]);
  });
});

describe('astro.config.mjs 接线', () => {
  const readConfig = () => readFile(path.join(process.cwd(), 'astro.config.mjs'), 'utf8');

  it('sitemap 钩子用共享纯函数、传部署 base', async () => {
    const source = await readConfig();

    expect(source).toContain("from './src/lib/sitemap-blog-filter.mjs'");
    expect(source).toContain('collectCanonicalBlogPaths(items, deploymentBase)');
    expect(source).toContain('filterSitemapXml(xml, { canonicalPaths, base: deploymentBase })');
  });

  it('钩子不再就地比对「带 base 的 href」与「剥了 base 的 pathname」', async () => {
    const source = await readConfig();

    // 旧实现：canonicalPaths 直接取 item.href（带 base），再拿剥过 basePrefix 的 stripped 去查。
    expect(source).not.toContain('.map((item) => item.href)');
    expect(source).not.toContain('stripped.startsWith');
    expect(source).not.toContain('canonicalPaths.has(canonicalPath)');
  });
});
