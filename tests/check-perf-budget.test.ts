import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  PERF_BUDGET,
  checkPerfBudget,
  collectLocalAssetReferences,
  collectPerfMetrics,
  detectStaleDist,
  resolveKeyPages
} from '../scripts/check-perf-budget.mjs';

/* check-perf-budget 的负例单测：预算脚本必须能区分「通过 / 超预算 / dist 缺失 / dist 陈旧」，
   并且阈值常量自洽。全部用临时目录 fixture，不依赖真实 dist 才能跑。 */

const tempDirs: string[] = [];
const OLD = new Date('2026-01-01T00:00:00Z');
const NEW = new Date('2026-01-02T00:00:00Z');

const createTempDir = (prefix: string): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const writeFile = (root: string, relative: string, content: string | Buffer): string => {
  const target = path.join(root, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
};

const existsSyncPath = (root: string, relative: string): boolean => existsSync(path.join(root, relative));

const touch = (root: string, relative: string, time: Date): void => {
  utimesSync(path.join(root, relative), time, time);
};

/** 递归把目录与文件的 mtime 统一设为 time（陈旧判定会看目录 mtime：新增/删除文件也会改它）。 */
const touchTree = (root: string, time: Date): void => {
  utimesSync(root, time, time);
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) touchTree(fullPath, time);
    else utimesSync(fullPath, time, time);
  }
};

type FixtureOptions = {
  /** 额外写进 dist 的资源：相对路径 → 字节数（内容用固定字符填充）。 */
  extraAssets?: Record<string, number>;
  /** 页面 CSS/JS 引用（默认给一小组正常体量资源）。 */
  pageAssets?: { home?: string[]; list?: string[]; article?: string[] };
  /** 覆盖某个页面 HTML（默认生成最小可用 HTML）。 */
  html?: Record<string, string>;
  /** dist 不生成 index.html。 */
  omitIndex?: boolean;
};

const createProjectFixture = (options: FixtureOptions = {}) => {
  const root = createTempDir('perf-budget-project-');
  const distDir = path.join(root, 'dist');
  const projectRoot = path.join(root, 'project');
  mkdirSync(distDir, { recursive: true });
  mkdirSync(projectRoot, { recursive: true });

  const defaultAssets = {
    '_astro/global.css': 40 * 1024,
    '_astro/fonts.css': 20 * 1024,
    '_astro/entry.js': 6 * 1024,
    'fonts/base/base-01.woff2': 30 * 1024,
    'fonts/base/base-02.woff2': 20 * 1024,
    'fonts/dlc/dlc-01.woff2': 60 * 1024,
    'images/brand/logo.png': 90 * 1024
  };
  const assets = { ...defaultAssets, ...(options.extraAssets ?? {}) };
  for (const [relative, bytes] of Object.entries(assets)) {
    writeFile(distDir, relative, 'x'.repeat(bytes));
  }

  const pageAssets = {
    home: ['/_astro/global.css', '/_astro/fonts.css', '/_astro/entry.js'],
    list: ['/_astro/global.css', '/_astro/fonts.css', '/_astro/entry.js'],
    article: ['/_astro/global.css', '/_astro/fonts.css', '/_astro/entry.js'],
    ...options.pageAssets
  };
  const pageHtml = (links: string[], extra = ''): string => {
    const head = links
      .map((href) => (href.endsWith('.css') ? `<link rel="stylesheet" href="${href}">` : `<link rel="modulepreload" href="${href}">`))
      .join('');
    // 填充到 minHtmlBytesPerPage 以上：真实页面不是空壳，fixture 也不该靠下限规则误伤。
    const filler = '正'.repeat(PERF_BUDGET.minHtmlBytesPerPage);
    return `<!doctype html><html lang="zh-CN"><head>${head}</head><body><main><h1>页面</h1>${extra}<p>${filler}</p></main></body></html>`;
  };

  const pages: Array<[string, string]> = [
    ['index.html', options.html?.['index.html'] ?? pageHtml(pageAssets.home)],
    ['blog/index.html', options.html?.['blog/index.html'] ?? pageHtml(pageAssets.list)],
    ['blog/demo-entry/index.html', options.html?.['blog/demo-entry/index.html'] ?? pageHtml(pageAssets.article)]
  ];
  for (const [relative, html] of pages) {
    if (relative === 'index.html' && options.omitIndex) continue;
    writeFile(distDir, relative, html);
  }
  writeFile(distDir, 'og-default.png', 'o'.repeat(8 * 1024));
  writeFile(distDir, 'robots.txt', 'User-agent: *');

  // 源码侧：默认全部比 dist 旧（dist 新鲜）。
  writeFile(projectRoot, 'src/pages/index.astro', '---\n---\n');
  writeFile(projectRoot, 'content/blog/demo/index.md', '# demo');
  writeFile(projectRoot, 'astro.config.mjs', 'export default {}');
  writeFile(projectRoot, 'site.config.mjs', 'export const site = {}');
  writeFile(projectRoot, 'theme.json', '{}');
  for (const relative of ['src/pages/index.astro', 'content/blog/demo/index.md', 'astro.config.mjs', 'site.config.mjs', 'theme.json']) {
    touch(projectRoot, relative, OLD);
  }
  touchTree(projectRoot, OLD);
  // dist 全部比源码新（omitIndex 时 index.html 不存在，跳过）。
  for (const relative of ['index.html', 'blog/index.html', 'blog/demo-entry/index.html', '_astro/global.css']) {
    if (existsSyncPath(distDir, relative)) touch(distDir, relative, NEW);
  }

  return { root, distDir, projectRoot };
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('checkPerfBudget 通过路径', () => {
  it('预算内产物返回 ok 并给出关键页指标', async () => {
    const { distDir, projectRoot } = createProjectFixture();
    const result = await checkPerfBudget({ distDir, projectRoot, quiet: true });

    expect(result.ok).toBe(true);
    expect(result.problems).toEqual([]);
    expect(result.metrics).not.toBeNull();
    expect(result.metrics!.pages.map((page: { name: string }) => page.name).sort()).toEqual(['article', 'home', 'list']);
    expect(result.metrics!.distFileCount).toBeGreaterThan(0);
    expect(result.metrics!.distTotalBytes).toBeGreaterThan(0);

    const home = result.metrics!.pages.find((page: { name: string }) => page.name === 'home')!;
    expect(home.jsBytes).toBe(6 * 1024);
    expect(home.cssBytes).toBe(60 * 1024);
    expect(home.assetCount).toBe(3);
  });

  it('base 字体全量与最大字体分片都在预算内', async () => {
    const { distDir, projectRoot } = createProjectFixture();
    const result = await checkPerfBudget({ distDir, projectRoot, quiet: true });
    expect(result.ok).toBe(true);

    const metrics = collectPerfMetrics({ distDir });
    expect(metrics!.baseFontBytesTotal).toBe(50 * 1024);
    expect(metrics!.baseFontChunkCount).toBe(2);
    expect(metrics!.largestFontChunkBytes).toBe(60 * 1024);
  });
});

describe('checkPerfBudget 超预算路径', () => {
  it('首屏 CSS 超预算时报出具体页与项', async () => {
    const fixture = createProjectFixture({
      extraAssets: { '_astro/huge.css': PERF_BUDGET.firstScreenCssBytesPerPage + 1 },
      pageAssets: { home: ['/_astro/huge.css'] }
    });
    const overBudget = await checkPerfBudget({ distDir: fixture.distDir, projectRoot: fixture.projectRoot, quiet: true });

    expect(overBudget.ok).toBe(false);
    expect(overBudget.problems.some((problem: string) => problem.includes('首屏 CSS') && problem.includes('[home]'))).toBe(true);
    // 其他页仍引用正常体量资源：只应报 home 这一项，避免整页误伤。
    expect(overBudget.problems.filter((problem: string) => problem.includes('首屏 CSS'))).toHaveLength(1);
  });

  it('dist 总量 / 最大单文件超预算被拦住', async () => {
    const { distDir, projectRoot } = createProjectFixture({
      extraAssets: { 'images/huge.bin': PERF_BUDGET.largestDistFileBytes + 1 }
    });
    const result = await checkPerfBudget({ distDir, projectRoot, quiet: true });

    expect(result.ok).toBe(false);
    expect(result.problems.some((problem: string) => problem.includes('dist 最大单文件'))).toBe(true);
  });

  it('HTML 体积超预算被拦住', async () => {
    const bigHtml = `<!doctype html><html lang="zh-CN"><head><link rel="stylesheet" href="/_astro/global.css"></head><body><p>${'文'.repeat(PERF_BUDGET.htmlBytesPerPage)}</p></body></html>`;
    const { distDir, projectRoot } = createProjectFixture({ html: { 'index.html': bigHtml } });
    const result = await checkPerfBudget({ distDir, projectRoot, quiet: true });

    expect(result.ok).toBe(false);
    expect(result.problems.some((problem: string) => problem.includes('HTML 体积') && problem.includes('[home]'))).toBe(true);
  });

  it('关键页缺失时报错（没有文章页）', async () => {
    const { distDir, projectRoot } = createProjectFixture();
    rmSync(path.join(distDir, 'blog/demo-entry'), { recursive: true, force: true });
    const result = await checkPerfBudget({ distDir, projectRoot, quiet: true });

    expect(result.ok).toBe(false);
    expect(result.problems.some((problem: string) => problem.includes('关键页缺失') && problem.includes('article'))).toBe(true);
  });
});

describe('dist 缺失 / 陈旧提示', () => {
  it('dist 目录不存在时 ok=false 并打印构建 HINT', async () => {
    const root = createTempDir('perf-budget-missing-');
    const result = await checkPerfBudget({ distDir: path.join(root, 'dist'), projectRoot: root, quiet: true });

    expect(result.ok).toBe(false);
    expect(result.hints.join('\n')).toContain('npm run build');
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it('dist 缺少 index.html 时 ok=false 并提示构建', async () => {
    const { distDir, projectRoot } = createProjectFixture({ omitIndex: true });
    const result = await checkPerfBudget({ distDir, projectRoot, quiet: true });

    expect(result.ok).toBe(false);
    expect(result.hints.join('\n')).toContain('npm run build');
    expect(result.hints.join('\n')).toContain('index.html');
  });

  it('dist 比源码旧时报陈旧并输出 HINT', async () => {
    const { distDir, projectRoot } = createProjectFixture();
    const newer = new Date('2026-02-01T00:00:00Z');
    for (const relative of ['src', 'src/pages', 'src/pages/index.astro']) touch(projectRoot, relative, newer);

    const stale = detectStaleDist({ distDir, projectRoot });
    expect(stale.stale).toBe(true);

    const result = await checkPerfBudget({ distDir, projectRoot, quiet: true });
    expect(result.ok).toBe(false);
    expect(result.problems.some((problem: string) => problem.includes('dist 已陈旧'))).toBe(true);
    expect(result.hints.join('\n')).toContain('npm run build');
  });

  it('关闭陈旧检查时仍校验 dist 内容', async () => {
    const { distDir, projectRoot } = createProjectFixture();
    for (const relative of ['content', 'content/blog', 'content/blog/demo', 'content/blog/demo/index.md']) {
      touch(projectRoot, relative, new Date('2026-03-01T00:00:00Z'));
    }

    const result = await checkPerfBudget({ distDir, projectRoot, quiet: true, checkStaleness: false });
    expect(result.ok).toBe(true);
  });
});

describe('阈值常量自洽', () => {
  it('预算常量都是正数且相互有序', () => {
    expect(PERF_BUDGET.schemaVersion).toBe(1);
    const numericKeys = [
      'htmlBytesPerPage',
      'firstScreenJsBytesPerPage',
      'firstScreenCssBytesPerPage',
      'firstScreenAssetCountPerPage',
      'largestFirstScreenAssetBytesPerPage',
      'baseFontBytesTotal',
      'largestFontChunkBytes',
      'minHtmlBytesPerPage',
      'distTotalBytes',
      'distFileCount',
      'largestDistFileBytes'
    ] as const;
    for (const key of numericKeys) {
      expect(Number.isFinite(PERF_BUDGET[key]), key).toBe(true);
      expect(PERF_BUDGET[key], key).toBeGreaterThan(0);
    }
    // 页面 HTML 下限必须小于上限；单页首屏资源与 dist 总量、最大文件之间要留出层级关系。
    expect(PERF_BUDGET.minHtmlBytesPerPage).toBeLessThan(PERF_BUDGET.htmlBytesPerPage);
    expect(PERF_BUDGET.largestFirstScreenAssetBytesPerPage).toBeLessThan(PERF_BUDGET.distTotalBytes);
    expect(PERF_BUDGET.largestDistFileBytes).toBeLessThan(PERF_BUDGET.distTotalBytes);
    expect(PERF_BUDGET.largestFontChunkBytes).toBeLessThan(PERF_BUDGET.baseFontBytesTotal);
    // 单页首屏 CSS 不应超过 dist 总量：否则阈值实际不可达。
    expect(PERF_BUDGET.firstScreenCssBytesPerPage).toBeLessThan(PERF_BUDGET.distTotalBytes);
  });
});

describe('辅助函数', () => {
  it('collectLocalAssetReferences 只收本地根相对资源，去 query/hash 并去重', () => {
    const html = [
      '<link rel="stylesheet" href="/_astro/a.css?x=1">',
      "<script src='/_astro/b.js#hash'></script>",
      '<img src="https://example.com/c.png">',
      '<img src="//cdn.example.com/d.png">',
      '<img src="/_astro/a.css">',
      '<img srcset="/_astro/e-1.webp 1x, /_astro/e-2.webp 2x">'
    ].join('');
    const references = collectLocalAssetReferences(html);
    expect(references.sort()).toEqual(['/_astro/a.css', '/_astro/b.js', '/_astro/e-1.webp', '/_astro/e-2.webp']);
  });

  it('resolveKeyPages 把 blog 列表页与第一篇文章页区分开', () => {
    const { distDir } = createProjectFixture();
    const pages = resolveKeyPages(distDir);
    const names = pages.map((page: { name: string }) => page.name).sort();
    expect(names).toEqual(['article', 'home', 'list']);
    const article = pages.find((page: { name: string }) => page.name === 'article')!;
    expect(article.relative).toBe('blog/demo-entry/index.html');
  });
});
