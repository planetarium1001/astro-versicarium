import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  collectRoleCharsets,
  expectedCharsForWeight,
  parseCssFaces
} from '../scripts/check-font-surface.mjs';
import { FONT_FAMILIES } from '../scripts/font/config.mjs';

/**
 * PERF-02：DLC 字体 CSS 的首屏税（138KB 原文件 / gzip 41KB，占每页首屏 CSS 传输的一半以上）。
 *
 * 审计实测 23 个页面 **0 次** `/fonts/dlc/` 请求：所有渲染出来的字都被基础分片覆盖，
 * DLC 分片一次都不会命中。`ui.fontCoverage = 'full'` 只是「允许用 DLC」的策略开关，
 * 不是「这批内容需要 DLC」的事实 —— 旧实现拿策略当事实，无条件下发 `<link rel=preload>`，
 * 把真正阻塞首绘的 `global.css` 挤到后面（首页/文章页都没有 global 的 preload）。
 *
 * 现行契约（0.2.5 修正字重段口径）：
 * 1. 事实：每个 family×weight 段实际会渲染的角色字符 ∩（该段 DLC 覆盖 − 该段 base 覆盖）= 空；
 *    只看同 family 并集会把「600 段缺字、但同 family 的 400 面有」误判成已覆盖，
 *    dev 预览的 draft 标题因此漏判（见 tests/font-surface.test.ts）；
 * 2. 事实为空的构建不输出 DLC link；判不出事实（生成物缺失）时保守输出；
 * 3. 确实需要时也不再 preload，只以 `media="print"` 交换 + `noscript` 兜底的低优先级方式加载；
 * 4. DLC CSS 只能由 BaseLayout 这一个 link 引入（没有别的 `@import` 把它拉回首屏）。
 *
 * 第 1 条在内容真出现生僻字时会失败：那是提醒先跑 `npm run font:build` 重建字体，
 * 再确认构建产物里的 DLC link 按事实出现了（而不是把这条断言删掉了当没事）。
 */

const ROOT = process.cwd();
const BASE_LAYOUT = 'src/layouts/BaseLayout.astro';
const CONTENT_CHARSET = 'tools/charset-common.txt';
const BASE_FONTS_CSS = 'src/styles/fonts.generated.css';
const DLC_FONTS_CSS = 'src/styles/fonts.dlc.generated.css';
const DLC_FONTS_DIR = 'public/fonts/dlc';

const read = (relative: string) => readFileSync(path.join(ROOT, ...relative.split('/')), 'utf8');

/** 区间数组 → 码位集合。 */
const codePointSet = (ranges: readonly (readonly number[])[]): Set<number> => {
  const codePoints = new Set<number>();
  for (const [start = 0, end = -1] of ranges) {
    for (let codePoint = start; codePoint <= end; codePoint += 1) codePoints.add(codePoint);
  }
  return codePoints;
};

/** 角色快照（font:roles 生成；contentDisplay 是 content 里会以 display 字重渲染的字符）。 */
const readRoleCharsets = (): { charsets: Record<string, string>; contentDisplay: string } => {
  const parsed = JSON.parse(read('tools/charset-roles.json')) as {
    charsets?: Record<string, string>;
    contentDisplay?: string;
  };
  return { charsets: parsed.charsets ?? {}, contentDisplay: parsed.contentDisplay ?? '' };
};

/**
 * 独立复算「每个 family×weight 段里只有 DLC face 才覆盖的角色字符」。
 * 按段判定而不是按 family 并集：浏览器只会在同 family+style+weight 的段内用
 * unicode-range 选面，同 family 其它字重的面不参与该段的回退。
 */
const collectDlcOnlyChars = (): Array<{ segment: string; chars: string }> => {
  const roles = collectRoleCharsets(readRoleCharsets());
  const baseFaces = parseCssFaces(read(BASE_FONTS_CSS));
  const dlcFaces = parseCssFaces(read(DLC_FONTS_CSS));
  const needed: Array<{ segment: string; chars: string }> = [];

  for (const family of FONT_FAMILIES) {
    for (const weight of family.weights) {
      const expected = expectedCharsForWeight(weight, roles);
      const segmentFaces = (faces: ReturnType<typeof parseCssFaces>) =>
        faces.filter((face) => face.family === family.family && face.weight === weight.weight);
      const baseSet = codePointSet(segmentFaces(baseFaces).flatMap((face) => face.ranges));
      const dlcSet = codePointSet(segmentFaces(dlcFaces).flatMap((face) => face.ranges));
      const chars = expected.filter((ch) => {
        const codePoint = ch.codePointAt(0);
        if (codePoint === undefined) return false;
        return dlcSet.has(codePoint) && !baseSet.has(codePoint);
      });
      if (chars.length > 0) {
        needed.push({ segment: `${family.id}@${weight.weight}`, chars: chars.join('') });
      }
    }
  }
  return needed;
};

const splitAstroSource = (source: string): { frontmatter: string; template: string } => {
  const marker = '\n---\n';
  const end = source.indexOf(marker);
  expect(end, 'BaseLayout.astro 必须有前言结束标记').toBeGreaterThan(0);
  return { frontmatter: source.slice(0, end), template: source.slice(end + marker.length) };
};

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');

const readBaseLayout = () => splitAstroSource(read(BASE_LAYOUT));

describe('PERF-02：DLC CSS 的构建期事实', () => {
  it('按 family×weight 段复算：当前内容不需要 DLC CSS', () => {
    const contentChars = Array.from(read(CONTENT_CHARSET));
    expect(contentChars.length, 'tools/charset-common.txt 不能是空文件').toBeGreaterThan(0);
    const roles = readRoleCharsets();
    expect(roles.contentDisplay.length, 'tools/charset-roles.json 必须记录 contentDisplay').toBeGreaterThan(0);

    const baseFaces = parseCssFaces(read(BASE_FONTS_CSS));
    const dlcFaces = parseCssFaces(read(DLC_FONTS_CSS));
    expect(baseFaces.length, '基础 CSS 应声明多个 face').toBeGreaterThan(0);
    expect(dlcFaces.length, 'DLC CSS 应声明多个 face').toBeGreaterThan(0);
    // 事实模型要求每个 DLC family 都有对应的 base 覆盖集合，否则「不需要 DLC」无从判断
    const baseFamilies = new Set(baseFaces.map((face) => face.family));
    expect([...new Set(dlcFaces.map((face) => face.family))].filter((family) => !baseFamilies.has(family))).toEqual([]);

    const needed = collectDlcOnlyChars();
    expect(
      needed,
      `内容里出现了只有 DLC face 覆盖的角色字符（按字重段）：${needed
        .map((entry) => `${entry.segment}=${entry.chars}`)
        .join('; ')}。先跑 npm run font:build 重建 base 分片与生成 CSS，再确认构建产物按事实重新引入了 DLC CSS。`
    ).toEqual([]);
  });

  it('BaseLayout 用「full 策略 + 内容事实」决定是否引入，而不是配置常量直通', () => {
    const { frontmatter } = readBaseLayout();
    const code = stripComments(frontmatter);

    expect(code).toMatch(/const loadDlcFontCss = fontCoverage === 'full' && contentNeedsDlcFaces\(\);/);
    expect(code, '事实输入：内容字符集').toContain("tools/charset-common.txt");
    expect(code, '事实输入：base face 的 unicode-range').toContain('src/styles/fonts.generated.css');
    expect(code, '事实输入：DLC face 的 unicode-range').toContain('src/styles/fonts.dlc.generated.css');
  });

  it('判不出事实时保守引入（宁可多下一次 CSS，也不静默丢字形）', () => {
    const code = stripComments(readBaseLayout().frontmatter);
    expect(code).toMatch(/catch \{\s*return null;\s*\}/);
    expect(code).toMatch(/if \(!contentCharset \|\| !baseFontsCss \|\| !dlcFontsCss\) return true;/);
    expect(code).toMatch(/if \(contentCodePoints\.size === 0\) return true;/);
  });
});

describe('PERF-02：head 里的接线', () => {
  it('DLC link 只在 loadDlcFontCss 为真时输出，模板里不再判断覆盖策略', () => {
    const { template } = readBaseLayout();
    const code = stripComments(template);

    expect(code, '覆盖策略判断只应留在前言').not.toContain('fontCoverage');

    const gateIndex = code.indexOf('loadDlcFontCss ? (');
    expect(gateIndex, '模板里必须有 loadDlcFontCss 条件分支').toBeGreaterThan(-1);

    const hrefIndexes = Array.from(code.matchAll(/href=\{fontsDlcHref\}/g), (match) => match.index ?? -1);
    expect(hrefIndexes.length, '需要 DLC 时仍要输出 stylesheet + noscript 两处').toBe(2);
    for (const hrefIndex of hrefIndexes) {
      expect(hrefIndex, 'DLC link 必须落在 loadDlcFontCss 的真分支内').toBeGreaterThan(gateIndex);
      // 真分支在 `) : null` 之前结束：从条件到 href 之间不能提前关闭分支
      expect(code.slice(gateIndex, hrefIndex)).not.toContain(') : null');
    }
  });

  it('不再 preload DLC CSS（旧实现把非关键的 DLC 排在真正阻塞的 global.css 前面）', () => {
    const code = stripComments(readBaseLayout().template);

    expect(code).not.toMatch(/rel="preload"[^>]*fontsDlcHref/);
    expect(code).not.toMatch(/fontsDlcHref[^>]*rel="preload"/);
    // 首页/列表页的 global.css 仍是唯一的 style preload（延迟首绘样式的页面才发）
    expect(code).toMatch(/<link rel="preload" href=\{globalStylesHref\} as="style" \/>/);
  });

  it('需要 DLC 时也非阻塞：media="print" 交换 + noscript 兜底', () => {
    const { template } = readBaseLayout();

    expect(template).toMatch(
      /href=\{fontsDlcHref\}\s*media="print"\s*onload="this\.onload=null;this\.media='all'"/
    );
    expect(template).toMatch(/<noscript><link rel="stylesheet" href=\{fontsDlcHref\} \/><\/noscript>/);
  });

  it('DLC CSS 只能经 BaseLayout 的 link 引入：没有别的 @import 把它拉回首屏', () => {
    const styleFiles = readdirSync(path.join(ROOT, 'src', 'styles'), { recursive: true })
      .map((entry) => String(entry))
      .filter((entry) => entry.endsWith('.css'));
    for (const styleFile of styleFiles) {
      expect(
        read(`src/styles/${styleFile.split(path.sep).join('/')}`),
        `${styleFile} 不得 @import 生成 DLC CSS：那会把 41KB gzip 重新拉回首屏`
      ).not.toContain('fonts.dlc.generated.css');
    }

    // 全 src 里只有 BaseLayout 引用它（`?url` 给「确实需要」的分支用）
    const sourceFiles = readdirSync(path.join(ROOT, 'src'), { recursive: true })
      .map((entry) => String(entry))
      .filter((entry) => /\.(astro|ts|mjs|js|css)$/.test(entry));
    const referencing = sourceFiles.filter((entry) =>
      read(`src/${entry.split(path.sep).join('/')}`).includes('fonts.dlc.generated.css')
    );
    expect(referencing).toEqual(['layouts/BaseLayout.astro']);
  });

  it('DLC 资产与生成 CSS 仍随仓库发布（full 策略的承诺不变，只是不再首屏加载）', () => {
    const dlcFonts = readdirSync(path.join(ROOT, ...DLC_FONTS_DIR.split('/'))).filter((entry) =>
      entry.endsWith('.woff2')
    );
    expect(dlcFonts.length, 'public/fonts/dlc 必须仍在：生僻字出现时按 unicode-range 拉取').toBeGreaterThan(0);

    const dlcCss = read(DLC_FONTS_CSS);
    expect(dlcCss, 'DLC CSS 仍由 font:subset 生成').toContain('@font-face');
    expect(read(BASE_LAYOUT), 'DLC CSS 的 `?url` 导入要留着').toContain(
      "import fontsDlcHref from '../styles/fonts.dlc.generated.css?url';"
    );
  });
});
