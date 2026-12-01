import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { checkDeploymentBase } from '../scripts/check-deployment-base.mjs';

/* check-deployment-base 的负例单测：子路径守卫必须同时拦住「重复 base」与「无法解析的本地 URL」，
   避免以后改动只让正向用例通过、实际回归仍漏网。 */

const BASE = '/astro-versicarium/';
const tempDirs: string[] = [];

const createDist = (files: Record<string, string>): string => {
  const distDir = mkdtempSync(path.join(os.tmpdir(), 'deployment-base-'));
  tempDirs.push(distDir);
  for (const [relativePath, content] of Object.entries(files)) {
    const target = path.join(distDir, relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  return distDir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('checkDeploymentBase', () => {
  it('接受单 base 且可解析的本地 URL', async () => {
    const distDir = createDist({
      'index.html': '<img src="/astro-versicarium/_astro/a.webp"><a href="/astro-versicarium/about/">关于</a>',
      '_astro/a.webp': 'webp',
      'about/index.html': '<html></html>'
    });

    await expect(checkDeploymentBase({ base: BASE, distDir, quiet: true })).resolves.toMatchObject({
      ok: true,
      duplicateUrls: [],
      unresolvedUrls: []
    });
  });

  it('报告重复 base 前缀', async () => {
    const distDir = createDist({
      'index.html': '<img src="/astro-versicarium/astro-versicarium/_astro/a.webp">',
      '_astro/a.webp': 'webp'
    });

    const result = await checkDeploymentBase({ base: BASE, distDir, quiet: true });
    expect(result.ok).toBe(false);
    expect(result.duplicateUrls).toHaveLength(1);
    expect(result.duplicateUrls[0]).toContain('/astro-versicarium/astro-versicarium/');
  });

  it('报告带 base 但无法映射到 dist 文件的本地 URL', async () => {
    const distDir = createDist({
      'index.html': '<img src="/astro-versicarium/_astro/missing.webp">',
      '_astro/a.webp': 'webp'
    });

    const result = await checkDeploymentBase({ base: BASE, distDir, quiet: true });
    expect(result.ok).toBe(false);
    expect(result.duplicateUrls).toEqual([]);
    expect(result.unresolvedUrls).toHaveLength(1);
    expect(result.unresolvedUrls[0]).toContain('missing.webp');
  });

  it('报告缺部署 base 的站内根绝对链接（HTML href）', async () => {
    const distDir = createDist({
      'index.html': '<a href="/blog/2026-01-01-post/">文章</a><a href="/astro-versicarium/about/">关于</a>',
      'blog/2026-01-01-post/index.html': '<html></html>',
      'about/index.html': '<html></html>'
    });

    const result = await checkDeploymentBase({ base: BASE, distDir, quiet: true });
    expect(result.ok).toBe(false);
    expect(result.missingBaseUrls).toHaveLength(1);
    expect(result.missingBaseUrls[0]).toContain('/blog/2026-01-01-post/');
  });

  it('报告公开 JSON 索引里缺 base 的站内 href，且不误报 data-* 属性与站外链接', async () => {
    const distDir = createDist({
      'blog/index.html': '<div data-index-url="/blog/index.json"></div>',
      'blog/index.json': JSON.stringify([
        { slug: 'a', href: '/blog/a/', latestHref: '/blog/a/' },
        { slug: 'b', href: '/astro-versicarium/blog/b/' },
        { slug: 'c', href: 'https://example.com/x' }
      ]),
      'blog/a/index.html': '<html></html>',
      'blog/b/index.html': '<html></html>',
      'blog/index.json.html': '<html></html>'
    });

    const result = await checkDeploymentBase({ base: BASE, distDir, quiet: true });
    expect(result.ok).toBe(false);
    // href 与 latestHref 是同一个 URL，去重后只报一条；data-index-url 由客户端 withBase，不报。
    expect(result.missingBaseUrls).toEqual(['blog/index.json: /blog/a/']);
  });

  it('CSS url() 里缺 base 的站内资源同样被拦住', async () => {
    const distDir = createDist({
      '_astro/page.css': '.hero{background-image:url(/images/hero.png)}',
      'images/hero.png': 'png'
    });

    const result = await checkDeploymentBase({ base: BASE, distDir, quiet: true });
    expect(result.ok).toBe(false);
    expect(result.missingBaseUrls).toEqual(['_astro/page.css: /images/hero.png']);
  });

  it('base=/ 时不做缺 base 检测（根路径部署没有前缀可缺）', async () => {
    const distDir = createDist({
      'index.html': '<a href="/about/">关于</a>',
      'about/index.html': '<html></html>'
    });

    const result = await checkDeploymentBase({ base: '/', distDir, quiet: true });
    expect(result.ok).toBe(true);
    expect(result.missingBaseUrls).toEqual([]);
  });

  it('目录按 index.html 解析，带 query/hash 的 URL 去掉装饰后再匹配', async () => {
    const distDir = createDist({
      'index.html': '<a href="/astro-versicarium/blog/?tags=x#top">文章</a>',
      'blog/index.html': '<html></html>'
    });

    await expect(checkDeploymentBase({ base: BASE, distDir, quiet: true })).resolves.toMatchObject({
      ok: true
    });
  });
});
