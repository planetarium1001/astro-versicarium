import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  collectContentDisplayChars,
  extractContentDisplayChars
} from '../scripts/font/content-display.mjs';
import {
  collectSurfaceGaps,
  collectRoleCharsets,
  expectedCharsForWeight,
  parseCssFaces
} from '../scripts/check-font-surface.mjs';
import { FONT_FAMILIES } from '../scripts/font/config.mjs';

/**
 * 字体「渲染面」覆盖门禁。
 *
 * 背景：display 角色字符集只从生产 dist 提取，而 dev 预览会渲染 draft；
 * 标题/小标题/粗体以 600 字重渲染（display 角色），若 600 面没有这些字，
 * 浏览器按 (family, style, weight) 分段匹配、不会回退同 family 的 400 面，
 * 直接落到系统字体（macOS Songti SC），表现为同一标题内字体混排。
 *
 * 契约：
 * 1. content 源文件里「会以 display 字重渲染」的文本（frontmatter title、ATX 标题、粗体）
 *    必须并入 display 角色，且被 display 字重（Noto Serif SC@600）的 base 面覆盖；
 * 2. tools/charset-roles.json 的 contentDisplay 必须与当前 content 一致（过期要重跑 font:build）；
 * 3. display/meta/text 三个角色都必须被各自字重段的 base 面覆盖（common 覆盖模式不需要 DLC）。
 *
 * 说明：content 提取必须跳过代码围栏与行内代码——content/blog/2026-10-01-writing-and-content-structure
 * 的代码块演示了含 `draft: true` 的 frontmatter 示例，不能把示例字符收进 display。
 */

const ROOT = process.cwd();
const read = (relative: string) => readFileSync(path.join(ROOT, ...relative.split('/')), 'utf8');

const snapshot = () =>
  JSON.parse(read('tools/charset-roles.json')) as {
    schemaVersion: number;
    charsets: Record<string, string>;
    contentDisplay: string;
    counts: Record<string, number>;
  };
const baseCss = () => read('src/styles/fonts.generated.css');

const sortedChars = (value: string) =>
  Array.from(new Set(Array.from(value))).sort((a, b) => a.codePointAt(0)! - b.codePointAt(0)!);

const expectSortedUnique = (value: string) => {
  expect(Array.from(value)).toEqual(sortedChars(value));
};

describe('font/content-display：content 的 display 语义字符提取', () => {
  it('提取 frontmatter title（去引号）与 ATX 标题（去尾随 #）', () => {
    const markdown = [
      '---',
      'title: "徽标与版本组的边界"',
      'draft: true',
      '---',
      '',
      '## 版本组演示修订',
      '### 后台体验演示序章 ###',
      ''
    ].join('\n');
    const chars = extractContentDisplayChars(markdown);
    for (const ch of '徽标与版本组的边界版本组演示修订后台体验序章') expect(chars.has(ch)).toBe(true);
    expect(chars.has('#')).toBe(false);
    expect(chars.has('"')).toBe(false);
  });

  it('跳过 ``` / ~~~ 代码围栏内的伪标题、粗体与示例 frontmatter', () => {
    const markdown = [
      '---',
      'title: 真标题',
      '---',
      '',
      '```md',
      'title: 假标题',
      '## 假标题',
      '**假粗体**',
      'draft: true',
      '```',
      '',
      '~~~~',
      '## 波浪线假标题',
      '~~~~',
      '',
      '## 真小标题',
      '',
      '正文 **真加粗** 结尾。',
      ''
    ].join('\n');
    const chars = extractContentDisplayChars(markdown);
    for (const ch of '真标题小加粗') expect(chars.has(ch)).toBe(true);
    for (const ch of '假波浪线draft') expect(chars.has(ch)).toBe(false);
    expect(chars.has('`')).toBe(false);
    expect(chars.has('#')).toBe(false);
  });

  it('跳过行内代码，不把代码里的内容当标题/粗体', () => {
    const markdown = [
      '## 标题含 `**不是粗体**` 行内代码',
      '',
      '正文 `# 不是标题` 与 `draft: true`。',
      ''
    ].join('\n');
    const chars = extractContentDisplayChars(markdown);
    // 只有标题文本参与 display；正文普通文本不参与（正文由 text 角色/charset-common 覆盖）。
    for (const ch of '标题含行内代码') expect(chars.has(ch)).toBe(true);
    for (const ch of '正文与不是`*#draft') expect(chars.has(ch)).toBe(false);
  });

  it('忽略空白字符并保持确定性（与输入顺序无关）', () => {
    const first = extractContentDisplayChars('## 乙甲\n\n**丙**\n');
    const second = extractContentDisplayChars('**丙**\n\n## 甲 乙\n');
    expect([...first].sort()).toEqual([...second].sort());
    for (const ch of first) expect(ch.trim()).not.toBe('');
  });

  it('真实 content 目录：标题与草稿示例用到的 display 字符都进入集合', async () => {
    const { readFile, readdir } = await import('node:fs/promises');
    const { chars } = await collectContentDisplayChars({ root: ROOT });
    expect(chars.length).toBeGreaterThan(0);
    expectSortedUnique(chars);

    // 直接读真实内容，取标题与小标题用字：内容整批替换后该断言仍然成立，能抓住
    // 「新条目 / 草稿标题没进 display 提取」这类回归，而不锁死某一批文案或某个分支。
    const blogRoot = path.join(ROOT, 'content/blog');
    const blogDirs = (await readdir(blogRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(blogDirs.length).toBeGreaterThan(0);

    const headingChars = new Set<string>();
    let draftTitleChars = '';
    for (const dir of blogDirs) {
      const source = await readFile(path.join(blogRoot, dir, 'index.md'), 'utf8');
      const withoutFences = source.replace(/^([ \t]*)(`{3,}|~{3,})[\s\S]*?^\1\2[^\n]*$/gmu, '');
      for (const line of withoutFences.split('\n')) {
        if (!line.startsWith('## ')) continue;
        for (const ch of line.slice(3).replace(/`[^`\n]*`/g, '').replace(/[`*_]/g, '')) headingChars.add(ch);
      }
      if (draftTitleChars) continue;
      if (!/^draft:\s*true\s*$/mu.test(source)) continue;
      draftTitleChars = /^title:\s*(.+)$/mu.exec(source)?.[1]?.trim() ?? '';
    }

    expect(headingChars.size).toBeGreaterThan(0);
    for (const ch of headingChars) {
      if (!ch.trim()) continue;
      expect(chars, `content 标题用字未进入 display 集合：${ch}`).toContain(ch);
    }
    // 草稿标题只在 DEV 渲染，但字体提取必须覆盖；没有草稿条目时该段自然跳过。
    for (const ch of draftTitleChars) {
      if (!ch.trim()) continue;
      expect(chars, `草稿标题用字未进入 display 集合：${ch}`).toContain(ch);
    }

    // 代码围栏里的示例字符不应混入（写作与内容结构正文的 frontmatter 示例）。
    expect(chars).not.toContain('`');
    expect(chars).not.toContain('#');
  });
});

describe('font/check-font-surface：按 (family, weight) 段做覆盖判定', () => {
  const css = [
    '@font-face {',
    '  font-family: "Demo Serif";',
    '  src: url("/fonts/base/demo-600.woff2") format("woff2");',
    '  font-weight: 600;',
    '  font-style: normal;',
    '  font-display: swap;',
    '  unicode-range: U+4E00-4E02, U+4E20;',
    '}',
    '@font-face {',
    '  font-family: "Demo Serif";',
    '  src: url("/fonts/base/demo-400.woff2") format("woff2");',
    '  font-weight: 400;',
    '  font-style: normal;',
    '  font-display: swap;',
    '  unicode-range: U+4E00-4E30;',
    '}',
    '@font-face {',
    '  font-family: "Demo Copy";',
    '  src: url("/fonts/base/demo-copy-400.woff2") format("woff2");',
    '  font-weight: 400;',
    '  font-style: normal;',
    '  font-display: swap;',
    '  unicode-range: U+4E00-4E30;',
    '}'
  ].join('\n');

  it('解析 @font-face：family / weight / file / unicode-range', () => {
    const faces = parseCssFaces(css);
    expect(faces).toHaveLength(3);
    expect(faces[0]!).toMatchObject({
      family: 'Demo Serif',
      weight: 600,
      file: '/fonts/base/demo-600.woff2'
    });
    expect(faces[0]!.ranges).toEqual([
      [0x4e00, 0x4e02],
      [0x4e20, 0x4e20]
    ]);
  });

  it('display 角色缺字会被判成 gap（字重段隔离：600 缺的字不会被 400 面救）', () => {
    const faces = parseCssFaces(css);
    // 一(4E00) 在 600/400 面都有；丄(4E04) 只在 400 面（U+4E00-4E30）→ 600 段应报缺。
    const roles = collectRoleCharsets({
      charsets: { display: '一', meta: '一', text: '一', brand: '' },
      contentDisplay: '丄'
    });
    expect(roles.display).toContain('丄');
    expect(roles.display).toContain('一');
    const gaps = collectSurfaceGaps({
      faces,
      families: [
        { id: 'demo-serif', family: 'Demo Serif', weights: [{ weight: 400, charRoles: ['text'] }, { weight: 600, charRoles: ['display'] }] },
        { id: 'demo-copy', family: 'Demo Copy', weights: [{ weight: 400, charRoles: ['meta'] }] }
      ],
      roles
    });
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ family: 'demo-serif', familyName: 'Demo Serif', weight: 600 });
    expect(gaps[0]!.missing).toBe('丄');
  });

  it('全部覆盖时没有 gap；expectedCharsForWeight 按 charRoles 并集', () => {
    const faces = parseCssFaces(css);
    const roles = collectRoleCharsets({
      charsets: { display: '一丁', meta: '一', text: '一丁丂', brand: '' },
      contentDisplay: '丁'
    });
    const demos = [
      { id: 'demo-serif', family: 'Demo Serif', weights: [{ weight: 400, charRoles: ['text'] }, { weight: 600, charRoles: ['display'] }] },
      { id: 'demo-copy', family: 'Demo Copy', weights: [{ weight: 400, charRoles: ['meta'] }] }
    ];
    expect(expectedCharsForWeight(demos[0]!.weights[0]!, roles)).toEqual(['一', '丁', '丂']);
    expect(expectedCharsForWeight(demos[0]!.weights[1]!, roles)).toEqual(['一', '丁']);
    expect(collectSurfaceGaps({ faces, families: demos, roles })).toEqual([]);
  });

  it('仓库现状：display/meta/text 角色被各自字重段的 base 面覆盖（当前缺 content display 字时为红）', async () => {
    const snap = snapshot();
    const faces = parseCssFaces(baseCss());
    expect(snap.schemaVersion).toBeGreaterThanOrEqual(2);
    expect(typeof snap.contentDisplay).toBe('string');
    expectSortedUnique(snap.contentDisplay ?? '');
    for (const ch of snap.contentDisplay) {
      expect(snap.charsets.display ?? '', `display 角色缺少 contentDisplay 字符：${ch}`).toContain(ch);
    }
    expect(snap.counts.display).toBe(Array.from(snap.charsets.display ?? '').length);

    const fresh = await collectContentDisplayChars({ root: ROOT });
    expect(snap.contentDisplay, 'tools/charset-roles.json 的 contentDisplay 已过期：先跑 npm run font:build').toBe(
      fresh.chars
    );

    const roles = collectRoleCharsets({ charsets: snap.charsets, contentDisplay: snap.contentDisplay });
    const gaps = collectSurfaceGaps({ faces, families: FONT_FAMILIES, roles });
    expect(
      gaps.map((gap) => `${gap.family}@${gap.weight}: ${gap.missing}`),
      'display/meta/text 角色字符必须被对应字重段的 base 面覆盖（否则 dev 预览/系统字体回退）'
    ).toEqual([]);
  });
});
