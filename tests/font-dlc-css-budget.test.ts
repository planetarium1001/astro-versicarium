import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  collectRoleCharsets,
  expectedCharsForWeight,
  parseCssFaces
} from '../scripts/check-font-surface.mjs';
import { FONT_FAMILIES } from '../scripts/font/config.mjs';
import { loadFontPayloadFacts } from '../scripts/font/font-payload-facts.mjs';
import {
  PAGE_CHARSET_ROLE_KEYS,
  charsetNeedsDlcFaces,
  normalizePageRoute,
  pageNeedsDlcFaces,
  selectPreloadFaces
} from '../scripts/font/font-payload.mjs';
import {
  collectPageCharsets,
  pageCharsetsFromDistPages,
  withPageCharsets
} from '../scripts/font/page-charsets.mjs';

/**
 * PERF-02：DLC 字体 CSS 的首屏税 + 字体 preload 的仓库契约。
 *
 * 审计实测 23 个页面 **0 次** `/fonts/dlc/` 请求：所有渲染出来的字都被基础分片覆盖，
 * DLC 分片一次都不会命中。`ui.fontCoverage = 'full'` 只是「允许用 DLC」的策略开关，
 * 不是「这一页需要 DLC」的事实 —— 旧实现拿全站字符集当事实，虽然多数页面不输出 DLC link，
 * 但对「哪一页命中」没有粒度：新增/草稿页一律判不出来。
 *
 * 现行契约（0.2.6 后续修）：
 * 1. 事实：`font:build` 从 dist 生成逐页角色字符集（`tools/font-manifest.json.pageCharsets`），
 *    `BaseLayout` 构建期按当前路由取本页事实，逐 family×weight 段判定是否命中 DLC；
 * 2. 0 命中页不输出 DLC link；未知路由（新增页面 / dev 草稿 / SSR）保守输出；
 * 3. 清单还没有 `pageCharsets`（旧产物 / 只跑过 font:subset）或后台页时，退回全站字符集口径；
 * 4. 确实需要 DLC 时也不 preload，只以 `media="print"` 低优先级加载 + `noscript` 兜底；
 * 5. 正文 text-core 与标题 display 各 preload 1 个面（用清单里的真实分片名）；
 * 6. 异步样式表切回 `all` 用 `is:inline` 小脚本，不再写 `onload` 内联事件（严格 CSP 会拦掉）；
 * 7. DLC CSS 只能由 BaseLayout 这一个 link 引入（没有别的 `@import` 把它拉回首屏）。
 *
 * 第 1 条在内容真出现生僻字时会失败：那是提醒先跑 `npm run font:build` 重建字体与逐页事实，
 * 再确认构建产物里的 DLC link 按事实出现了（而不是把这条断言删掉了当没事）。
 */

const ROOT = process.cwd();
const BASE_LAYOUT = 'src/layouts/BaseLayout.astro';
const CONTENT_CHARSET = 'tools/charset-common.txt';
const BASE_FONTS_CSS = 'src/styles/fonts.generated.css';
const DLC_FONTS_CSS = 'src/styles/fonts.dlc.generated.css';
const FONT_MANIFEST = 'tools/font-manifest.json';
const DLC_FONTS_DIR = 'public/fonts/dlc';
const DIST_DIR = path.join(ROOT, 'dist');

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

const readTypography = (): Record<string, string> => {
  const parsed = JSON.parse(read('src/data/settings/ui.json')) as {
    typography?: Record<string, string>;
  };
  return parsed.typography ?? {};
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

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');

describe('PERF-02：当前内容的 DLC 事实', () => {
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

  it('清单记录了逐页角色字符集，且本页事实可复算', () => {
    const manifest = JSON.parse(read(FONT_MANIFEST)) as {
      faces?: unknown[];
      pageCharsets?: Record<string, Record<string, string>>;
    };
    expect(Array.isArray(manifest.faces) && manifest.faces.length > 0, 'manifest 缺 faces').toBe(true);
    expect(manifest.pageCharsets, 'manifest 缺 pageCharsets：运行 npm run font:build 生成逐页事实').toBeTruthy();

    const routes = Object.keys(manifest.pageCharsets ?? {});
    expect(routes.length, 'pageCharsets 不能为空').toBeGreaterThan(0);
    for (const route of routes) {
      expect(normalizePageRoute(route), `路由键必须已归一：${route}`).toBe(route);
      expect(route.startsWith('/admin/'), `后台路由不收录（后台沿用全站兜底）：${route}`).toBe(false);
      expect(Object.keys(manifest.pageCharsets?.[route] ?? {}).sort()).toEqual([...PAGE_CHARSET_ROLE_KEYS].sort());
      for (const role of PAGE_CHARSET_ROLE_KEYS) {
        const chars = manifest.pageCharsets?.[route]?.[role] ?? '';
        const sorted = [...new Set(chars)].sort((a, b) => (a.codePointAt(0) ?? 0) - (b.codePointAt(0) ?? 0)).join('');
        expect(chars, `${route} 的 ${role} 字符集必须是码位升序去重`).toBe(sorted);
      }
    }
  });

  it('0 命中页不加载：当前所有页都判为不需要 DLC', () => {
    const manifest = JSON.parse(read(FONT_MANIFEST)) as {
      faces: Array<{ fontId: string; weight: number; dlc: boolean; ranges: number[][] }>;
      pageCharsets: Record<string, Record<string, string>>;
    };
    const { coverageIndex } = loadFontPayloadFacts();
    const typography = readTypography();
    const needing = Object.keys(manifest.pageCharsets).filter((route) =>
      pageNeedsDlcFaces({
        page: manifest.pageCharsets[route] ?? null,
        index: coverageIndex,
        typography
      })
    );
    expect(
      needing,
      `以下页面出现了只有 DLC face 覆盖的字符：${needing.join(', ')}。先跑 npm run font:build 重建字体与逐页事实。`
    ).toEqual([]);
  });

  it('旧清单/后台页的全站兜底口径同样判为不需要 DLC', () => {
    const facts = loadFontPayloadFacts();
    expect(facts.manifest, `缺少 ${FONT_MANIFEST}`).toBeTruthy();
    expect(charsetNeedsDlcFaces(facts)).toBe(false);
  });

  it.skipIf(!existsSync(DIST_DIR))(
    '逐页事实与当前 dist 一致（内容改了却没重跑 font:build 时失败）',
    async () => {
      const manifest = JSON.parse(read(FONT_MANIFEST)) as {
        pageCharsets?: Record<string, Record<string, string>>;
      };
      const expected = await collectPageCharsets({ distDir: DIST_DIR });
      expect(
        manifest.pageCharsets,
        'tools/font-manifest.json 的 pageCharsets 与当前 dist 的角色字符集不一致：先跑 npm run font:build 重新生成并提交。'
      ).toEqual(expected);
    }
  );
});

describe('PERF-02：font:build 把逐页事实写回清单', () => {
  it('pageCharsetsFromDistPages：过滤后台路由、路由排序、角色键固定', () => {
    const pageCharsets = pageCharsetsFromDistPages([
      {
        url: '/blog/z/',
        roles: { textOnly: '丁一', display: '二', meta: '', brand: '品' }
      },
      { url: '/about/', roles: { textOnly: '丙', display: '', meta: '', brand: '' } },
      { url: '/admin/content/', roles: { textOnly: '后', display: '', meta: '', brand: '' } }
    ]);
    expect(Object.keys(pageCharsets)).toEqual(['/about/', '/blog/z/']);
    expect(Object.keys(pageCharsets['/blog/z/'] ?? {}).sort()).toEqual([...PAGE_CHARSET_ROLE_KEYS].sort());
    // 角色字符集按码位升序去重，保证清单可复现
    expect(pageCharsets['/blog/z/']?.textOnly).toBe('一丁');
  });

  it('withPageCharsets：替换已有 pageCharsets、保留清单其它字段与字段顺序', () => {
    const manifest = { schemaVersion: 2, faces: [{ id: 'f' }], pageCharsets: { '/old/': {} } };
    const next = withPageCharsets(manifest, { '/new/': { textOnly: '一' } });
    expect(next.schemaVersion).toBe(2);
    expect(next.faces).toEqual([{ id: 'f' }]);
    expect(next.pageCharsets).toEqual({ '/new/': { textOnly: '一' } });
    expect(Object.keys(next)).toEqual(['schemaVersion', 'faces', 'pageCharsets']);
  });
});

describe('PERF-02：字体 preload 选面', () => {
  const manifest = JSON.parse(read(FONT_MANIFEST)) as {
    faces: Array<{
      id: string;
      fontId: string;
      weight: number;
      role: string;
      tier: string;
      dlc: boolean;
      file: string;
      bytes: number;
    }>;
  };

  it('正文 text-core 与标题 display 各 1 个面，且都来自清单里的 base 分片', () => {
    const typography = readTypography();
    const readable = typography.readable;
    expect(readable, 'ui.typography.readable 必须存在').toBeTruthy();

    const familyFaces = manifest.faces.filter((face) => face.fontId === readable && !face.dlc);
    const preloads = selectPreloadFaces({ faces: manifest.faces, typography });
    if (familyFaces.length === 0) {
      // 选中系统字体 / Astro Fonts API 字体时没有子集分片可 preload。
      expect(preloads).toEqual([]);
      return;
    }

    expect(preloads.length, '子集字族至少要 preload 正文 core 面').toBeGreaterThanOrEqual(1);
    expect(preloads[0]?.kind).toBe('text');
    expect(preloads[0]?.tier).toBe('core');
    expect(preloads[0]?.weight).toBe(400);
    const hasDisplayFace = familyFaces.some((face) => Number(face.weight) === 600 && face.role === 'display');
    if (hasDisplayFace) {
      expect(preloads.map((face) => face.kind)).toEqual(['text', 'display']);
    } else {
      expect(preloads.map((face) => face.kind)).toEqual(['text']);
    }

    for (const preload of preloads) {
      expect(preload.file.startsWith('/fonts/base/'), `preload 只能选 base 分片：${preload.file}`).toBe(true);
      expect(preload.file.includes('/fonts/dlc/'), 'DLC 分片不 preload').toBe(false);
      expect(preload.bytes, `preload 缺失字节数：${preload.file}`).toBeGreaterThan(0);
      expect(
        manifest.faces.some((face) => face.file === preload.file && !face.dlc),
        `preload 的 face 不在清单里：${preload.file}`
      ).toBe(true);
      expect(existsSync(path.join(ROOT, 'public', preload.file)), `preload 产物不存在：${preload.file}`).toBe(true);
    }
  });

  it('单个 preload 分片不超出字体分片预算（400KB）', () => {
    for (const preload of selectPreloadFaces({ faces: manifest.faces, typography: readTypography() })) {
      expect(preload.bytes ?? 0).toBeLessThanOrEqual(400 * 1024);
    }
  });
});

describe('PERF-02：BaseLayout 的接线', () => {
  const readBaseLayout = () => {
    const source = read(BASE_LAYOUT);
    const marker = '\n---\n';
    const end = source.indexOf(marker);
    expect(end, 'BaseLayout.astro 必须有前言结束标记').toBeGreaterThan(0);
    return { frontmatter: source.slice(0, end), template: source.slice(end + marker.length) };
  };

  it('用「full 策略 + 本页事实」决定是否引入，事实缺失/未知路由时保守加载', () => {
    const code = stripComments(readBaseLayout().frontmatter);

    expect(code).toMatch(/const loadDlcFontCss = fontCoverage === 'full' && \(/);
    expect(code, '事实输入：逐页角色字符集').toContain('fontPayload.pageCharsets');
    expect(code, '路由归一与 dist 口径一致').toContain('normalizePageRoute(routePath)');
    expect(code, '按页判定').toContain('pageNeedsDlcFaces({');
    expect(code, '未知路由保守加载').toContain(': true');
    expect(code, '旧清单/后台页退回全站口径').toContain('charsetNeedsDlcFaces(fontPayload)');
    expect(code, '后台页不参与公开首屏优化').toMatch(/isAdminPage\s*\?\s*charsetNeedsDlcFaces/);
  });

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

  it('需要 DLC 时也非阻塞：media="print" + 加载后切回 all + noscript 兜底', () => {
    const { template } = readBaseLayout();

    expect(template).toMatch(
      /href=\{fontsDlcHref\}\s*media="print"\s*data-async-stylesheet/
    );
    expect(template).toMatch(/<noscript><link rel="stylesheet" href=\{fontsDlcHref\} \/><\/noscript>/);
    expect(template, '延迟加载的 global.css 用同一套异步样式契约').toMatch(
      /href=\{globalStylesHref\}\s*media="print"\s*data-async-stylesheet/
    );
  });

  it('异步样式表切回 all 用 is:inline 小脚本，不再写 onload 内联事件（CSP-safe）', () => {
    const { frontmatter, template } = readBaseLayout();
    const code = stripComments(template);

    expect(code, 'onload 内联事件会被严格 script-src 拦掉').not.toMatch(/\bonload\s*=/i);
    expect(frontmatter).toContain('const hasAsyncStylesheet = deferGlobalStyles || loadDlcFontCss;');

    const scriptIndex = code.indexOf('hasAsyncStylesheet ? (');
    expect(scriptIndex, '异步样式表切回 all 的脚本必须在模板里').toBeGreaterThan(-1);
    const script = code.slice(scriptIndex, scriptIndex + 1600);
    expect(script, '脚本必须 is:inline，才能被构建期 CSP 哈希覆盖').toContain('<script is:inline>');
    expect(script).toContain("document.querySelectorAll('link[data-async-stylesheet]')");
    expect(script).toContain("link.media = 'all'");
    expect(script).toContain("addEventListener('load'");
  });

  it('正文 text-core 与标题 display 的 preload 语义正确（as/type/crossorigin）', () => {
    const { frontmatter, template } = readBaseLayout();
    const code = stripComments(template);

    expect(frontmatter).toContain('selectPreloadFaces({');
    expect(frontmatter, '后台页不 preload 公开字体').toContain('isAdminPage || !fontPayload.manifest');

    const preloadIndex = code.indexOf('fontPreloads.map((face)');
    expect(preloadIndex, '模板里必须有字体 preload 输出').toBeGreaterThan(-1);
    const preloadBlock = code.slice(preloadIndex, code.indexOf('deferGlobalStyles ? ('));
    expect(preloadBlock).toContain('rel="preload"');
    expect(preloadBlock).toContain('href={withBase(face.file)}');
    expect(preloadBlock).toContain('as="font"');
    expect(preloadBlock).toContain('type="font/woff2"');
    expect(preloadBlock, '字体 preload 必须带 crossorigin，否则与 CSS 的请求不能复用').toContain(
      'crossorigin="anonymous"'
    );
  });

  it('不再 preload DLC CSS（旧实现把非关键的 DLC 排在真正阻塞的 global.css 前面）', () => {
    const code = stripComments(readBaseLayout().template);

    expect(code).not.toMatch(/rel="preload"[^>]*fontsDlcHref/);
    expect(code).not.toMatch(/fontsDlcHref[^>]*rel="preload"/);
    // 首页/列表页的 global.css 仍是唯一的 style preload（延迟首绘样式的页面才发）
    expect(code).toMatch(/<link rel="preload" href=\{globalStylesHref\} as="style" \/>/);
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
