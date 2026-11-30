import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  analyzeHomeCriticalCss,
  declarationKey,
  isDeclarationCovered,
  MIN_DECLARATIONS,
  parseDeclarations,
  SNAPSHOT_ONLY_WHITELIST,
  sourceDeclarationKeys
} from '../scripts/check-home-critical-css.mjs';

/**
 * 首页 critical CSS 闭环（FILES-02 + REUSE-04）。
 *
 * 背景：首页 `deferGlobalStyles={true}`，首屏样式必须内联，不能改成外部 `<link>`；那份快照原本是
 * `index.astro` 里 745 行 `String.raw` 字符串，是「首屏样式」与「src/styles」的第二份真相。
 * 现在快照外移到 `src/styles/home-critical.css`（页面 `?raw` 取回后照旧内联），本文件锁定：
 *
 * 1. 外移与接线：`index.astro` ≤150 行、不再内嵌 CSS 字符串、仍以 `?raw` + `<style is:inline>` 内联；
 * 2. 集合守护：快照声明集 ⊆ `global.css ∪ layout.css`，查不到的 41 条必须在白名单里且写明理由；
 * 3. 守护自身的负向能力：新增未白名单声明、改成外部 link 都必须被 check 脚本报错。
 *
 * 断言对象是解析后的声明（`property: value`），不再从 `.astro` 源码里正则抠字符串。
 */

const SRC = process.cwd();
const read = (relative: string) => readFile(path.join(SRC, relative), 'utf8');

const CRITICAL_CSS = 'src/styles/home-critical.css';
const GLOBAL_CSS = 'src/styles/global.css';
const LAYOUT_CSS = 'src/styles/components/layout.css';
const INDEX_PAGE = 'src/pages/index.astro';

/** FILES-02 的目标：critical CSS 外移后 index.astro 保持精简。 */
const MAX_INDEX_LINES = 150;

const loadSources = async () => {
  const [criticalCss, globalCss, layoutCss, indexSource] = await Promise.all([
    read(CRITICAL_CSS),
    read(GLOBAL_CSS),
    read(LAYOUT_CSS),
    read(INDEX_PAGE)
  ]);
  return { criticalCss, globalCss, layoutCss, indexSource };
};

describe('快照外移与内联接线', () => {
  it('index.astro ≤150 行，且不再内嵌 CSS 字符串快照', async () => {
    const indexSource = await read(INDEX_PAGE);
    const lineCount = indexSource.split('\n').length - 1;

    expect(lineCount, 'critical CSS 外移后 index.astro 的行数上限').toBeLessThanOrEqual(MAX_INDEX_LINES);
    expect(indexSource, '快照必须整体外移，不能留着 String.raw 副本').not.toContain('String.raw`');
  });

  it('用 ?raw 取回 home-critical.css 后照旧内联进 head（不得改成外部 link）', async () => {
    const indexSource = await read(INDEX_PAGE);

    expect(indexSource).toMatch(/import\s+homeCriticalCss\s+from\s+'\.\.\/styles\/home-critical\.css\?raw'/);
    expect(indexSource).toContain('<style slot="head" is:inline set:html={homeHeadCriticalCss}></style>');
    // deferGlobalStyles 是「首屏样式必须内联」的前提，不能顺手改回阻塞式全局样式表。
    expect(indexSource).toContain('deferGlobalStyles={true}');
    expect(indexSource, '首屏样式不允许改成外部 <link>').not.toMatch(/<link[^>]*home-critical\.css/);
  });

  it('字体 role token 仍由设置派生，并前置到静态快照之前', async () => {
    const indexSource = await read(INDEX_PAGE);

    expect(indexSource).toContain('const homeCriticalFontStacks = {');
    for (const role of ['readable', 'copy', 'brand']) {
      expect(indexSource, `缺少 --font-${role} 的派生声明`).toContain(
        `--font-${role}: \${homeCriticalFontStacks.${role}}`
      );
    }
    // 字体 token 是 :root 变量，必须在静态快照之前声明（同一快照内后写覆盖）
    expect(indexSource).toContain(
      "const homeHeadCriticalCss = [homeCriticalFontTokens, homeCriticalCss].join('\\n');"
    );
  });

  it('颜色 token 仍是亮色 → 暗色 → 窄屏暗色三档顺序', async () => {
    const criticalCss = await read(CRITICAL_CSS);
    const lightRoot = criticalCss.indexOf(':root {');
    const darkRoot = criticalCss.indexOf(':root[data-theme="dark"] {');
    const narrowDarkRoot = criticalCss.indexOf(':root[data-theme="dark"] {', darkRoot + 1);

    expect(lightRoot, '需要亮色 :root 档').toBeGreaterThan(-1);
    expect(darkRoot, '需要暗色 :root[data-theme="dark"] 档').toBeGreaterThan(lightRoot);
    expect(narrowDarkRoot, '需要窄屏暗色档（localStorage 主题在窄屏也生效）').toBeGreaterThan(darkRoot);
    expect(narrowDarkRoot).toBeGreaterThan(criticalCss.indexOf('@media (max-width: 900px)'));
  });
});

describe('快照声明集 ⊆ global.css ∪ layout.css', () => {
  it('守护通过，且覆盖的声明数不低于下限', async () => {
    const { problems, stats } = analyzeHomeCriticalCss(await loadSources());

    expect(problems).toEqual([]);
    // 「覆盖 ≥258 条声明」：旧守护只比较 13 个点，现在逐条过集合断言。
    expect(stats.declarations).toBeGreaterThanOrEqual(MIN_DECLARATIONS);
    expect(MIN_DECLARATIONS).toBeGreaterThanOrEqual(258);
    expect(stats.matchedUnique + stats.snapshotOnly).toBe(stats.uniqueDeclarations);
  });

  it('快照独有声明的差集恰好等于白名单（双向一一对应）', async () => {
    const { criticalCss, globalCss, layoutCss } = await loadSources();
    const sourceKeys = sourceDeclarationKeys(globalCss, layoutCss);
    const criticalDeclarations = parseDeclarations(criticalCss);

    const uncovered = [
      ...new Set(
        criticalDeclarations
          .filter((criticalDeclaration) => !isDeclarationCovered(criticalDeclaration, sourceKeys))
          .map((criticalDeclaration) => declarationKey(criticalDeclaration))
      )
    ].sort();
    const whitelisted = SNAPSHOT_ONLY_WHITELIST.map((entry) => entry.declaration).sort();

    // 子集关系：白名单之外不允许有任何快照独有声明。
    expect(uncovered.filter((key) => !whitelisted.includes(key))).toEqual([]);
    // 反向：白名单里也不允许有已经能匹配源样式（或已删除）的失效条目。
    expect(whitelisted.filter((key) => !uncovered.includes(key))).toEqual([]);
    expect(uncovered).toEqual(whitelisted);
    expect(uncovered, '当前实现是 41 条快照独有声明').toHaveLength(41);
  });

  it('白名单每条都带选择器无关的声明身份与理由，且没有重复', async () => {
    const criticalKeys = new Set(parseDeclarations(await read(CRITICAL_CSS)).map(declarationKey));
    const seen = new Set<string>();

    for (const entry of SNAPSHOT_ONLY_WHITELIST) {
      expect(entry.declaration, '白名单条目必须是 `property: value` 形式').toMatch(/^(?:--)?[\w-]+: .+$/);
      expect(entry.reason.trim().length, `${entry.declaration} 缺少理由注释`).toBeGreaterThan(0);
      expect(seen.has(entry.declaration), `${entry.declaration} 重复登记`).toBe(false);
      seen.add(entry.declaration);
      expect(criticalKeys.has(entry.declaration), `${entry.declaration} 已不在快照里`).toBe(true);
    }
  });

  it('新增未列入白名单的快照声明会被判为漂移', async () => {
    const sources = await loadSources();
    const { problems } = analyzeHomeCriticalCss({
      ...sources,
      criticalCss: `${sources.criticalCss}\n.home-bogus {\n  outline: 1px dotted red;\n}\n`
    });

    expect(problems.some((problem) => problem.includes('未列入白名单') && problem.includes('outline: 1px dotted red'))).toBe(
      true
    );
  });

  it('把快照改成外部 stylesheet link 会被判为接线错误', async () => {
    const sources = await loadSources();
    const { problems } = analyzeHomeCriticalCss({
      ...sources,
      indexSource: sources.indexSource.replace(
        '<style slot="head" is:inline set:html={homeHeadCriticalCss}></style>',
        '<link rel="stylesheet" href="/home-critical.css" />'
      )
    });

    expect(problems.some((problem) => problem.includes('外部 <link>'))).toBe(true);
    expect(problems.some((problem) => problem.includes('is:inline set:html'))).toBe(true);
  });

  it('快照被大面积删除会被判为覆盖不足', async () => {
    const sources = await loadSources();
    const { problems } = analyzeHomeCriticalCss({
      ...sources,
      criticalCss: ':root {\n  --bg: #fffefc;\n}\n'
    });

    expect(problems.some((problem) => problem.includes('疑似被大面积删除'))).toBe(true);
  });
});
