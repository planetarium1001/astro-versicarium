import { readFileSync } from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { collectContentDisplayChars } from '../scripts/font/content-display.mjs';
import { ROLE_SELECTORS, TEXT_EXCLUDE_SELECTORS } from '../scripts/font/role-selectors.mjs';
import { extractRoleCharsets, mergeRoleCharsets, setToSortedString } from '../scripts/font/roles.mjs';

const FIXTURE = `<!doctype html>
<html><head><title>页面标题不参与</title><style>.x { color: red; }</style></head>
<body>
  <h1>主标题</h1>
  <p>正文<span class="badge">徽章</span><strong>加粗</strong></p>
  <div class="bit-meta">2026<span>日期</span></div>
  <div class="meta-line">元信息</div>
  <div class="intro">导语<strong>强调</strong></div>
  <blockquote>引用</blockquote>
  <time>时间</time>
  <a class="sidebar__title-text">品牌</a>
  <script>脚本内容</script>
  <svg><text>图标文字</text></svg>
</body></html>`;

const extract = (html: string) => {
  const dom = new JSDOM(html);
  const result = extractRoleCharsets(dom.window.document);
  dom.window.close();
  return result;
};

describe('font/roles', () => {
  it('attributes text nodes to display > meta > brand > text roles', () => {
    const result = extract(FIXTURE);
    const display = setToSortedString(result.display);
    const meta = setToSortedString(result.meta);
    const brand = setToSortedString(result.brand);
    const textOnly = setToSortedString(result.textOnly);
    const all = setToSortedString(result.text);

    expect(display).toContain('标');
    expect(display).toContain('徽');
    expect(display).toContain('章');
    // intro 里的 strong 优先级高于 meta：加粗文本进 display，不进 meta。
    expect(display).toContain('强');
    expect(meta).not.toContain('强');
    expect(meta).toContain('引');
    expect(meta).toContain('元');
    expect(brand).toContain('品');
    expect(textOnly).toContain('正');
    expect(textOnly).toContain('文');
    // text 是页面可见文本并集，包含 display/meta/brand 字符。
    for (const ch of display + meta + brand) expect(all).toContain(ch);
    // script/style/svg/head 不参与任何角色。
    expect(all).not.toContain('脚');
    expect(all).not.toContain('式');
    expect(all).not.toContain('图');
    expect(all).not.toContain('页');
  });

  it('merges page charsets and frequencies', () => {
    const first = extract(FIXTURE);
    const merged = extract(FIXTURE);
    mergeRoleCharsets(merged, first);
    expect(merged.frequency.get('一')).toBeUndefined();
    const word = extract('<p>的的</p>');
    mergeRoleCharsets(merged, word);
    expect(merged.frequency.get('的')).toBe(2);
  });

  it('normalizes build-clock text so meta charset does not drift with build minute', () => {
    // P1：admin 概览的 Last Build 把 new Date() 渲染进文本；构建时刻的分钟/小时含某个
    // 快照缺失的数字时，font:coverage --strict 会间歇性变红。标记 data-font-role-clock
    // 的节点在采样时把数字换成 0–9 全集，分隔符保留。
    const clockHtml = `<!doctype html><html><body>
      <time data-font-role-clock>2026-11-30 21:57</time>
    </body></html>`;
    const clock = extract(clockHtml);
    const clockMeta = setToSortedString(clock.meta);
    for (const digit of '0123456789') expect(clockMeta).toContain(digit);
    // 分隔符来自真实文本格式，仍应进入字符集（时刻格式变化能反映出来）。
    expect(clockMeta).toContain('-');
    expect(clockMeta).toContain(':');
    // 空格不属于可见字符断言范围：采样与真实文本一致地忽略换行/制表，保留普通空格。
    // text 是并集，必须同样覆盖数字。
    for (const digit of '0123456789') expect(setToSortedString(clock.text)).toContain(digit);

    // 非构建时刻的 <time>（内容日期）仍按真实文本采样，不做数字归一化。
    const contentTime = extract('<!doctype html><html><body><time>2026-10-01</time></body></html>');
    const contentMeta = setToSortedString(contentTime.meta);
    expect(contentMeta).toContain('6');
    expect(contentMeta).not.toContain('7');
  });

  it('keeps the admin overview Last Build item marked as the clock role source', () => {
    const page = readFileSync(path.join(process.cwd(), 'src/pages/admin/index.astro'), 'utf8');
    // 采样端只认 data-font-role-clock；页面模板必须把它接到 dateTime 的 <time> 上，
    // 否则修复会被一次模板改动静默回退。
    expect(page).toContain('data-font-role-clock');
    expect(page).toMatch(/<time[\s\S]{0,200}data-font-role-clock/);
    expect(page).toContain('fontRoleClock');
  });

  it('keeps centralized selectors in sync with CSS font usage', () => {
    const cssFiles = [
      'src/styles/global.css',
      'src/styles/components/lists.css',
      'src/styles/components/layout.css',
      'src/styles/components/trailing-links.css',
      'src/styles/components/callout.css',
      'src/styles/components/article-toc.css'
    ];
    const css = cssFiles
      .map((file) => {
        try {
          return readFileSync(path.join(process.cwd(), file), 'utf8');
        } catch {
          return '';
        }
      })
      .join('\n')
      .replace(/\s+/g, ' ');

    const requiredDisplaySelectors = ['.list-item__title', '.badge', '.trailing-links a', '.callout-title'];
    const requiredMetaSelectors = ['.bit-meta', '.meta-line', '.page-subtitle', '.intro', '.note', 'blockquote'];
    for (const selector of [...requiredDisplaySelectors, ...requiredMetaSelectors]) {
      expect(
        css.includes(selector),
        `CSS 中找不到 ${selector}；角色选择器需与实际字体使用同步`
      ).toBe(true);
    }
    expect(ROLE_SELECTORS.display.selectors.length).toBeGreaterThan(10);
    expect(ROLE_SELECTORS.meta.selectors.length).toBeGreaterThan(10);
    expect(new Set([...ROLE_SELECTORS.display.selectors, ...ROLE_SELECTORS.meta.selectors]).size).toBe(
      ROLE_SELECTORS.display.selectors.length + ROLE_SELECTORS.meta.selectors.length
    );
    expect(TEXT_EXCLUDE_SELECTORS).toContain('script');
  });
});

/**
 * 字体 manifest 的角色快照除了 dist 的 5 个角色，还记录 content 源文件里
 * 「会以 display 字重渲染」的字符（frontmatter title / ATX 标题 / 粗体）。
 * 原因是 dev 预览会渲染 draft，而 draft 不进生产 dist；只从 dist 提取 display
 * 会让 600 面缺字、dev 预览回退系统字体。这里是快照与 content 的一致性契约。
 */
describe('font/roles：content display 语义字符并入 display', () => {
  const snapshot = JSON.parse(
    readFileSync(path.join(process.cwd(), 'tools/charset-roles.json'), 'utf8')
  ) as {
    schemaVersion: number;
    generator: string;
    charsets: Record<string, string>;
    counts: Record<string, number>;
    contentDisplay?: string;
  };

  it('快照 schemaVersion=2 且 contentDisplay 与当前 content 一致', async () => {
    const fresh = await collectContentDisplayChars({ root: process.cwd() });
    expect(fresh.chars.length).toBeGreaterThan(0);
    expect(snapshot.schemaVersion).toBeGreaterThanOrEqual(2);
    expect(snapshot.generator).toBe('scripts/font-roles.mjs');
    expect(
      snapshot.contentDisplay,
      'tools/charset-roles.json 的 contentDisplay 已过期：先跑 npm run font:build'
    ).toBe(fresh.chars);
  });

  it('contentDisplay 已并入 display 角色；所有角色字符集按码位升序去重', () => {
    const contentDisplay = snapshot.contentDisplay ?? '';
    expect(contentDisplay).toBe(setToSortedString(new Set(Array.from(contentDisplay))));
    for (const [role, value] of Object.entries(snapshot.charsets)) {
      expect(value, `${role} 字符集必须按码位升序去重`).toBe(
        setToSortedString(new Set(Array.from(value)))
      );
      expect(snapshot.counts[role], `${role} counts 与字符集长度一致`).toBe(
        Array.from(value).length
      );
    }
    for (const ch of contentDisplay) expect(snapshot.charsets.display).toContain(ch);
  });
});
