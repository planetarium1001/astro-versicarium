import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { loadFontPayloadFacts } from '../scripts/font/font-payload-facts.mjs';
import {
  PAGE_CHARSET_ROLE_KEYS,
  buildFaceCoverageIndex,
  charsetNeedsDlcFaces,
  collectFamilyUnicodeRanges,
  normalizePageRoute,
  pageNeedsDlcFaces,
  selectPreloadFaces
} from '../scripts/font/font-payload.mjs';

/**
 * PERF-02：DLC CSS 按页命中与字体 preload 选面的纯逻辑。
 *
 * 这些判定决定「这一页要不要多下一个 138KB（gzip 41KB）的 DLC 样式表」和
 * 「浏览器在解析 CSS 之前先取哪两个分片」，错判一侧都会静默丢字形或白付载荷，
 * 所以用合成事实把每个分支都锁住；真实产物的一致性在 font-dlc-css-budget.test.ts 里校验。
 */

type FaceInput = {
  fontId: string;
  weight: number;
  role: string;
  tier: string;
  dlc: boolean;
  file: string;
  bytes: number;
  ranges: number[][];
};

const makeFace = (overrides: Partial<FaceInput>): FaceInput => ({
  fontId: 'f',
  weight: 400,
  role: 'text',
  tier: 'core',
  dlc: false,
  file: '/fonts/base/f-400.woff2',
  bytes: 100,
  ranges: [],
  ...overrides
});

const TYPOGRAPHY = { readable: 'f', copy: 'f', brand: 'f' };

describe('normalizePageRoute：dist 路由与构建期 pathname 用同一口径', () => {
  it('目录页补尾斜杠、index.html 归一为目录、根固定在 /', () => {
    expect(normalizePageRoute('/')).toBe('/');
    expect(normalizePageRoute('/index.html')).toBe('/');
    expect(normalizePageRoute('/blog/x/')).toBe('/blog/x/');
    expect(normalizePageRoute('/blog/x/index.html')).toBe('/blog/x/');
    expect(normalizePageRoute('/blog/x')).toBe('/blog/x/');
    expect(normalizePageRoute('blog/x')).toBe('/blog/x/');
  });

  it('独立 .html 页面保留文件名，不补目录斜杠', () => {
    expect(normalizePageRoute('/404.html')).toBe('/404.html');
  });

  it('去掉 query/hash、折叠重复斜杠，并兼容 URL 编码的 CJK 路由', () => {
    expect(normalizePageRoute('/a/?page=2')).toBe('/a/');
    expect(normalizePageRoute('/a/#top')).toBe('/a/');
    expect(normalizePageRoute('//a//b/')).toBe('/a/b/');
    expect(normalizePageRoute('/%E4%B8%AD/index.html')).toBe('/中/');
    expect(normalizePageRoute('')).toBe('/');
    expect(normalizePageRoute(null)).toBe('/');
  });
});

describe('collectFamilyUnicodeRanges / buildFaceCoverageIndex', () => {
  it('按 family 合并多字重 face 的 unicode-range', () => {
    const css = [
      '@font-face { font-family: "A"; src: url("/a.woff2"); font-weight: 400; unicode-range: U+4E00-4E01; }',
      '@font-face { font-family: "A"; src: url("/b.woff2"); font-weight: 600; unicode-range: U+4E02; }',
      '@font-face { font-family: "B"; src: url("/c.woff2"); font-weight: 400; unicode-range: U+4E03; }'
    ].join('\n');
    const ranges = collectFamilyUnicodeRanges(css);
    expect([...(ranges.get('A') ?? [])]).toEqual([
      [0x4e00, 0x4e01],
      [0x4e02, 0x4e02]
    ]);
    expect([...(ranges.get('B') ?? [])]).toEqual([[0x4e03, 0x4e03]]);
  });

  it('按 family×weight 分段建索引，base 与 DLC 分开，字重升序', () => {
    const index = buildFaceCoverageIndex([
      makeFace({ fontId: 'f', weight: 600, ranges: [[0x4e00, 0x4e00]] }),
      makeFace({ fontId: 'f', weight: 400, ranges: [[0x4e01, 0x4e01]] }),
      makeFace({ fontId: 'f', weight: 400, dlc: true, ranges: [[0x4e02, 0x4e02]] })
    ]);
    const family = index.get('f');
    expect(family?.weights).toEqual([400, 600]);
    expect(family?.byWeight.get(400)?.base.has(0x4e01)).toBe(true);
    expect(family?.byWeight.get(400)?.dlc.has(0x4e02)).toBe(true);
    expect(family?.byWeight.get(400)?.base.has(0x4e02)).toBe(false);
    expect(family?.byWeight.get(600)?.base.has(0x4e00)).toBe(true);
  });

  it('忽略缺字段的脏 face', () => {
    expect(buildFaceCoverageIndex([{ fontId: 'f' }, { weight: 400 }]).size).toBe(0);
  });
});

describe('pageNeedsDlcFaces：0 命中页不加载', () => {
  const index = buildFaceCoverageIndex([
    // f@400 覆盖「一」，DLC 只多覆盖「丁」；f@600 覆盖「二」，DLC 只多覆盖「十」。
    makeFace({ fontId: 'f', weight: 400, ranges: [[0x4e00, 0x4e00]] }),
    makeFace({ fontId: 'f', weight: 400, dlc: true, ranges: [[0x4e00, 0x4e00], [0x4e01, 0x4e01]] }),
    makeFace({ fontId: 'f', weight: 600, role: 'display', tier: 'display', ranges: [[0x4e8c, 0x4e8c]] }),
    makeFace({ fontId: 'f', weight: 600, role: 'display', tier: 'display', dlc: true, ranges: [[0x5341, 0x5341]] })
  ]);

  it('判不出事实时保守加载', () => {
    expect(pageNeedsDlcFaces({ page: null, index, typography: TYPOGRAPHY })).toBe(true);
    expect(
      pageNeedsDlcFaces({
        page: { textOnly: '丁' },
        index: buildFaceCoverageIndex([]),
        typography: TYPOGRAPHY
      })
    ).toBe(true);
  });

  it('本页字符都被 base 覆盖时不需要 DLC', () => {
    expect(
      pageNeedsDlcFaces({ page: { textOnly: '一', display: '二' }, index, typography: TYPOGRAPHY })
    ).toBe(false);
    expect(pageNeedsDlcFaces({ page: {}, index, typography: TYPOGRAPHY })).toBe(false);
  });

  it('正文命中 DLC-only 字 → 需要 DLC', () => {
    expect(pageNeedsDlcFaces({ page: { textOnly: '一丁' }, index, typography: TYPOGRAPHY })).toBe(true);
  });

  it('标题段按 600 判：600 段 DLC-only 字才需要 DLC', () => {
    expect(
      pageNeedsDlcFaces({ page: { display: '十' }, index, typography: TYPOGRAPHY })
    ).toBe(true);
    // 「二」在 600 段 base 里：标题出现它不需要 DLC。
    expect(pageNeedsDlcFaces({ page: { display: '二' }, index, typography: TYPOGRAPHY })).toBe(false);
  });

  it('单字重 400 字族的标题回落 400 段，按 400 的覆盖判', () => {
    const singleWeight = buildFaceCoverageIndex([
      makeFace({ fontId: 'g', weight: 400, ranges: [[0x4e00, 0x4e00]] }),
      makeFace({ fontId: 'g', weight: 400, dlc: true, ranges: [[0x4e01, 0x4e01]] })
    ]);
    const typography = { readable: 'g', copy: 'system-kai', brand: 'serif-georgia' };
    expect(
      pageNeedsDlcFaces({ page: { display: '一' }, index: singleWeight, typography })
    ).toBe(false);
    expect(
      pageNeedsDlcFaces({ page: { display: '丁' }, index: singleWeight, typography })
    ).toBe(true);
  });

  it('未选中子集字族（系统字体 / Astro Fonts API）不产生 DLC 命中', () => {
    expect(
      pageNeedsDlcFaces({
        page: { textOnly: '丁', meta: '丁', brand: '丁' },
        index,
        typography: { readable: 'system-serif', copy: 'system-kai', brand: 'serif-georgia' }
      })
    ).toBe(false);
  });

  it('meta / brand 分别按 copy / brand 角色字族判定', () => {
    const roleIndex = buildFaceCoverageIndex([
      makeFace({ fontId: 'copy', weight: 400, role: 'meta', ranges: [[0x4e00, 0x4e00]] }),
      makeFace({ fontId: 'copy', weight: 400, role: 'meta', dlc: true, ranges: [[0x4e01, 0x4e01]] }),
      makeFace({ fontId: 'brand', weight: 400, ranges: [[0x4e8c, 0x4e8c]] }),
      makeFace({ fontId: 'brand', weight: 400, dlc: true, ranges: [[0x4e09, 0x4e09]] })
    ]);
    const typography = { readable: 'system-serif', copy: 'copy', brand: 'brand' };
    expect(pageNeedsDlcFaces({ page: { meta: '一' }, index: roleIndex, typography })).toBe(false);
    expect(pageNeedsDlcFaces({ page: { meta: '丁' }, index: roleIndex, typography })).toBe(true);
    expect(pageNeedsDlcFaces({ page: { brand: '二' }, index: roleIndex, typography })).toBe(false);
    expect(pageNeedsDlcFaces({ page: { brand: '三' }, index: roleIndex, typography })).toBe(true);
  });

  it('页面角色键必须与 dist 提取口径一致', () => {
    expect(PAGE_CHARSET_ROLE_KEYS).toEqual(['textOnly', 'display', 'meta', 'brand']);
  });
});

describe('selectPreloadFaces：正文 text-core + 标题 display 各 1 个', () => {
  const faces = [
    makeFace({
      fontId: 'f',
      weight: 400,
      role: 'text',
      tier: 'mid',
      file: '/fonts/base/f-400-text-mid-01.aaaaaaaa.woff2'
    }),
    makeFace({
      fontId: 'f',
      weight: 400,
      role: 'text',
      tier: 'core',
      file: '/fonts/base/f-400-text-core-01.bbbbbbbb.woff2',
      bytes: 150_000
    }),
    makeFace({
      fontId: 'f',
      weight: 600,
      role: 'display',
      tier: 'display',
      file: '/fonts/base/f-600-display-02.dddddddd.woff2'
    }),
    makeFace({
      fontId: 'f',
      weight: 600,
      role: 'display',
      tier: 'display',
      file: '/fonts/base/f-600-display-01.eeeeeeee.woff2',
      bytes: 40_000
    }),
    makeFace({ fontId: 'f', weight: 400, role: 'latin', tier: 'latin', file: '/fonts/base/f-latin.woff2' }),
    makeFace({
      fontId: 'f',
      weight: 600,
      dlc: true,
      role: 'dlc',
      tier: 'dlc',
      file: '/fonts/dlc/f-600-dlc-01.ffffffff.woff2'
    })
  ];

  it('默认选中双字重字族：取 text-core 与排序后的第一个 display 面，且绝不选 DLC', () => {
    const preloads = selectPreloadFaces({ faces, typography: TYPOGRAPHY });
    expect(preloads.map((face) => face.kind)).toEqual(['text', 'display']);
    expect(preloads[0]?.file).toBe('/fonts/base/f-400-text-core-01.bbbbbbbb.woff2');
    expect(preloads[0]?.weight).toBe(400);
    expect(preloads[1]?.file).toBe('/fonts/base/f-600-display-01.eeeeeeee.woff2');
    expect(preloads[1]?.weight).toBe(600);
    for (const preload of preloads) expect(preload.file).not.toContain('/dlc/');
  });

  it('单字重 400 字族没有独立标题面：只 preload 正文 core，不重复', () => {
    const singleWeight = faces.filter((face) => Number(face.weight) === 400 && !face.dlc);
    const preloads = selectPreloadFaces({
      faces: singleWeight,
      typography: { readable: 'f' }
    });
    expect(preloads.map((face) => face.kind)).toEqual(['text']);
  });

  it('系统字体 / 清单里没有的可读字体不 preload', () => {
    expect(selectPreloadFaces({ faces, typography: { readable: 'system-serif' } })).toEqual([]);
    expect(selectPreloadFaces({ faces: [], typography: TYPOGRAPHY })).toEqual([]);
    expect(selectPreloadFaces({ faces: null, typography: TYPOGRAPHY })).toEqual([]);
  });
});

describe('charsetNeedsDlcFaces：旧清单/后台页的全站兜底口径', () => {
  const baseCss = [
    '@font-face { font-family: "A"; src: url("/a.woff2"); font-weight: 400; unicode-range: U+4E00; }',
    '@font-face { font-family: "A"; src: url("/b.woff2"); font-weight: 600; unicode-range: U+4E8C; }'
  ].join('\n');
  const dlcCss = [
    '@font-face { font-family: "A"; src: url("/c.woff2"); font-weight: 400; unicode-range: U+4E01; }'
  ].join('\n');

  it('判不出事实时按「需要」处理', () => {
    expect(charsetNeedsDlcFaces({ charsetText: null, baseFontsCss: baseCss, dlcFontsCss: dlcCss })).toBe(true);
    expect(charsetNeedsDlcFaces({ charsetText: '', baseFontsCss: baseCss, dlcFontsCss: dlcCss })).toBe(true);
    expect(charsetNeedsDlcFaces({ charsetText: '丁', baseFontsCss: null, dlcFontsCss: dlcCss })).toBe(true);
  });

  it('base 已覆盖内容字符时不需要 DLC', () => {
    expect(charsetNeedsDlcFaces({ charsetText: '一二', baseFontsCss: baseCss, dlcFontsCss: dlcCss })).toBe(
      false
    );
  });

  it('内容里有只有 DLC 覆盖的字时需要 DLC', () => {
    expect(charsetNeedsDlcFaces({ charsetText: '一丁', baseFontsCss: baseCss, dlcFontsCss: dlcCss })).toBe(
      true
    );
  });

  it('逐 family 判定：其它字族的 base 覆盖不能替本字族兜底', () => {
    const otherBase = `${baseCss}\n@font-face { font-family: "B"; src: url("/d.woff2"); font-weight: 400; unicode-range: U+4E01; }`;
    expect(charsetNeedsDlcFaces({ charsetText: '丁', baseFontsCss: otherBase, dlcFontsCss: dlcCss })).toBe(
      true
    );
  });
});

describe('loadFontPayloadFacts：清单缺失/损坏时返回空事实，交给兜底口径', () => {
  const roots: string[] = [];
  const makeRoot = () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'font-payload-facts-'));
    roots.push(root);
    return root;
  };
  afterEach(() => {
    while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
  });

  it('缺少清单时 manifest/pageCharsets 为空，不抛错', () => {
    const root = makeRoot();
    const facts = loadFontPayloadFacts(root);
    expect(facts.manifest).toBeNull();
    expect(facts.pageCharsets).toBeNull();
    expect(facts.coverageIndex.size).toBe(0);
  });

  it('清单损坏时同样返回空事实', () => {
    const root = makeRoot();
    mkdirSync(path.join(root, 'tools'), { recursive: true });
    writeFileSync(path.join(root, 'tools', 'font-manifest.json'), '{ broken json', 'utf8');
    expect(loadFontPayloadFacts(root).manifest).toBeNull();
  });

  it('按文件 mtime/size 缓存，清单更新后重新加载', () => {
    const root = makeRoot();
    mkdirSync(path.join(root, 'tools'), { recursive: true });
    const manifestPath = path.join(root, 'tools', 'font-manifest.json');
    writeFileSync(manifestPath, JSON.stringify({ faces: [], pageCharsets: { '/': { textOnly: '一' } } }), 'utf8');
    const first = loadFontPayloadFacts(root);
    expect(first.pageCharsets).toEqual({ '/': { textOnly: '一' } });

    writeFileSync(
      manifestPath,
      JSON.stringify({ faces: [], pageCharsets: { '/': { textOnly: '一二' } }, extra: true }),
      'utf8'
    );
    const second = loadFontPayloadFacts(root);
    expect(second.pageCharsets).toEqual({ '/': { textOnly: '一二' } });
    expect(second.manifest.extra).toBe(true);
  });
});
