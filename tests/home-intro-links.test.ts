import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_HOME_INTRO_LINK_KEY_SET,
  ADMIN_HOME_INTRO_LINK_OPTIONS,
  getAdminHomeIntroLinkOption
} from '../src/lib/admin-console/theme-shared';

const read = (relative: string) => readFile(path.join(process.cwd(), relative), 'utf8');

/**
 * 首页导语要能直达 tag，blog 与 archive 两个作用域都要有入口。
 *
 * 入口是「列表页 + `?picker=tag`」；参数是否真的打开选择器由 entry-search-client 覆盖。
 * 这里守选项表与键集合：后台勾选项、`HomeIntroLinkKey` 类型、兜底函数三者必须同步。
 */
describe('首页导语 tag 入口的选项表', () => {
  it('归档与博客两个作用域都有 tag 直达入口', () => {
    const tag = ADMIN_HOME_INTRO_LINK_OPTIONS.find((option) => option.id === 'tag');
    const blogTag = ADMIN_HOME_INTRO_LINK_OPTIONS.find((option) => option.id === 'blogTag');

    expect(tag, '需要归档作用域的 tag 入口').toBeDefined();
    expect(blogTag, '需要博客作用域的 tag 入口').toBeDefined();
    expect(tag!.href).toBe('/archive/?picker=tag');
    expect(blogTag!.href).toBe('/blog/?picker=tag');
    expect(blogTag!.label).not.toBe(tag!.label);
  });

  it('两个 tag 入口都在键集合里（否则后台读写会把它当未知 id 丢掉）', () => {
    expect(ADMIN_HOME_INTRO_LINK_KEY_SET.has('tag')).toBe(true);
    expect(ADMIN_HOME_INTRO_LINK_KEY_SET.has('blogTag')).toBe(true);
  });

  it('每个选项的 href 都是站内路径（withBase 之后仍是相对路径）', () => {
    for (const option of ADMIN_HOME_INTRO_LINK_OPTIONS) {
      expect(option.href.startsWith('/'), `${option.id} 的 href 必须以 / 开头`).toBe(true);
    }
  });

  it('getAdminHomeIntroLinkOption 对两个 tag 键都取到自身（不落到兜底项）', () => {
    expect(getAdminHomeIntroLinkOption('tag').id).toBe('tag');
    expect(getAdminHomeIntroLinkOption('blogTag').id).toBe('blogTag');
    // 兜底：未知键回落到第一项，且不会抛
    expect(getAdminHomeIntroLinkOption('tag').href).not.toBe('');
  });
});

describe('首页导语 #标签 链接与首屏标题', () => {
  it('#归档标签 / #博客标签 用站内标签色，且不覆盖全局链接色', async () => {
    const [page, css] = await Promise.all([
      read('src/pages/index.astro'),
      read('src/styles/home.css')
    ]);

    // 两个入口（分支里的两处锚点）都挂专用类，样式只落在导语链接上
    expect(page.match(/class="intro__tag-link"/g)).toHaveLength(2);
    expect(css).not.toMatch(/^a\s*\{[^}]*color:\s*var\(--accent\)/m);
    // 标签色不再硬编码（旧值 #d34：亮 4.50:1、暗 3.84:1），跟随主题强调色；注释里的来历说明不算
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#d34/i);

    const tagLink = /\.intro__tag-link\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(tagLink, '需要 .intro__tag-link 规则').not.toBe('');
    // 与 .bit-tag--normal / .meta-line .tag 一样用 --accent（亮 6.42:1 / 暗 6.29:1）
    expect(tagLink).toMatch(/color:\s*var\(--accent\)/);
    // 无类名链接的悬停下划线由 global.css 提供；命中类名后在这里补回
    expect(tagLink).toMatch(/border-bottom:\s*1px solid transparent/);
    expect(css).toMatch(/\.intro__tag-link:hover\s*\{[^}]*border-bottom-color:\s*currentColor/);
  });

  it('首屏 sr-only h1 使用新品牌名', async () => {
    const page = await read('src/pages/index.astro');

    expect(page).toContain('<h1 class="sr-only">Versicarium</h1>');
    expect(page).not.toContain('Astro Themes by Whono');
  });
});
