import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { applyPublicBaseToIndexItems } from '../src/lib/content-index-base';

/**
 * ac-3 / P1：公开 JSON 索引（/blog/index.json、/archive/index.json）里的站内 href
 * 在子路径部署下必须带部署 base；`/` 部署保持原样。同级 bits/index.json 一直带 base，
 * 这三份公开数据源的链接口径必须一致。
 */

const ROOT = process.cwd();

describe('applyPublicBaseToIndexItems', () => {
  it('base=/ 时原样返回（当前部署零变化）', () => {
    const items = [
      { slug: 'a', href: '/blog/a/', latestHref: '/blog/a/' },
      { slug: 'b', href: '/projects/#demo' }
    ];
    expect(applyPublicBaseToIndexItems(items, '/')).toEqual(items);
  });

  it('子路径部署给 href 与 latestHref 补 base', () => {
    const items = [
      { slug: 'a', href: '/blog/a/', latestHref: '/blog/latest/' },
      { slug: 'b', href: '/projects/#demo' }
    ];
    expect(applyPublicBaseToIndexItems(items, '/astro-versicarium/')).toEqual([
      { slug: 'a', href: '/astro-versicarium/blog/a/', latestHref: '/astro-versicarium/blog/latest/' },
      { slug: 'b', href: '/astro-versicarium/projects/#demo' }
    ]);
  });

  it('已经带 base 的地址不重复前缀（幂等），外链原样保留', () => {
    const items = [
      { slug: 'a', href: '/astro-versicarium/blog/a/' },
      { slug: 'b', href: 'https://example.com/x' },
      { slug: 'c', href: '//cdn.example.com/x' }
    ];
    expect(applyPublicBaseToIndexItems(items, '/astro-versicarium/')).toEqual(items);
  });

  it('不修改入参（返回新数组）', () => {
    const items = [{ slug: 'a', href: '/blog/a/' }];
    const result = applyPublicBaseToIndexItems(items, '/sub/');
    expect(items[0]!.href).toBe('/blog/a/');
    expect(result[0]!.href).toBe('/sub/blog/a/');
  });
});

describe('公开索引路由接线', () => {
  const readRoute = (relative: string) => readFile(path.join(ROOT, relative), 'utf8');

  it('/blog/index.json 用共享 helper 补 base', async () => {
    const source = await readRoute('src/pages/blog/index.json.ts');
    expect(source).toContain("from '../../lib/content-index-base'");
    expect(source).toContain('applyPublicBaseToIndexItems(');
    expect(source).toContain('import.meta.env.BASE_URL');
  });

  it('/archive/index.json 用共享 helper 补 base', async () => {
    const source = await readRoute('src/pages/archive/index.json.ts');
    expect(source).toContain("from '../../lib/content-index-base'");
    expect(source).toContain('applyPublicBaseToIndexItems(');
    expect(source).toContain('import.meta.env.BASE_URL');
  });
});
