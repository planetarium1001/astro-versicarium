#!/usr/bin/env node
/**
 * check-perf-budget：对 `dist/` 静态产物做体积 / 资源数量 / 单资源上限预算断言。
 *
 * 设计口径：
 * - 只读 `dist/`，不联网、不装依赖、不启动浏览器，因此可以在 CI 与本地任意重跑。
 * - 阈值集中在 `PERF_BUDGET`，按 0.1→0.2.2 实测基线 + 余量推导（见各条注释与
 *   `docs/developers/development.md` 的 `check:perf-budget` 说明）：余量 25%–50%，优先保证不误伤，
 *   同时能拦住「首屏多一个百 KB 级产物」这类回退。
 * - 首屏口径 = 关键页 HTML 里通过 `href`/`src` 直接引用的本地 JS/CSS 原始字节之和
 *   （未压缩，服务端 gzip/brotli 只会更小）。字体按 `dist/fonts/base` 全量作为
 *   「首屏字体集合」上界：`@font-face` 的 `unicode-range` 只在需要时下载，实测
 *   首页首屏只取 9 个 base 分片（530–544KB），全量 base 是保守上界。
 * - dist 缺失或陈旧（比 src/content/配置最新 mtime 旧）时打印明确 HINT 并 exit 非 0，
 *   绝不静默通过。
 *
 * 用法：
 *   SITE_URL=... npm run build
 *   node ./scripts/check-perf-budget.mjs
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const KB = 1024;

/**
 * 预算常量。每项都写成「当前 HEAD 实测基线 → 阈值」的形式（单位：字节，除非注明）。
 * 基线来源：2026-11-30 的 `dist` 实测（SITE_URL=https://planetarium1001.github.io 构建）。
 */
export const PERF_BUDGET = Object.freeze({
  schemaVersion: 1,
  /** 单页 HTML 体积（未压缩）。基线：首页 43,351；文章页 24,538；列表页 34,019 → 阈值 64KB（+48%）。 */
  htmlBytesPerPage: 64 * KB,
  /** 单页首屏 JS 原始字节（HTML 里直接引用的本地 js）。基线：10–21KB → 阈值 64KB（约 3×）。 */
  firstScreenJsBytesPerPage: 64 * KB,
  /** 单页首屏 CSS 原始字节（HTML 里直接引用的本地 css）。基线：280–311KB → 阈值 384KB（+23%）。 */
  firstScreenCssBytesPerPage: 384 * KB,
  /** 单页首屏资源槽位数（样式表 + 脚本/preload + 图片位 + 封面）。基线：4–6 → 阈值 12（约 2×）。 */
  firstScreenAssetCountPerPage: 12,
  /** 单页首屏最大单资源字节。基线：145KB（global css）→ 阈值 200KB（+38%）。 */
  largestFirstScreenAssetBytesPerPage: 200 * KB,
  /** `dist/fonts/base` 全量（首屏字体集合上界）。基线：2.2MB / 34 个分片 → 阈值 3MB。 */
  baseFontBytesTotal: 3 * 1024 * KB,
  /** 单个字体分片上限（base 与 dlc 取最大）。基线：312KB（dlc 404 分片）→ 阈值 400KB。 */
  largestFontChunkBytes: 400 * KB,
  /** 每个关键页都必须落地的样式表/脚本之外的最低 HTML 体积，防止空壳产物误通过。 */
  minHtmlBytesPerPage: 4 * KB,
  /** `dist` 总字节。基线：25.7MB（26.9MB on disk）→ 阈值 32MB（+24%）。 */
  distTotalBytes: 32 * 1024 * KB,
  /** `dist` 文件数。基线：305 → 阈值 400。 */
  distFileCount: 400,
  /** `dist` 最大单文件。基线：556KB（images/brand/versicarium-logo.png）→ 阈值 768KB。 */
  largestDistFileBytes: 768 * KB
});

/** 关键页：首页 / 文章页 / 列表页（文章页取 blog 下第一个带 index.html 的目录）。 */
export const KEY_PAGE_ROOTS = Object.freeze({
  home: 'index.html',
  list: 'blog/index.html',
  archive: 'archive/index.html'
});

const DEFAULT_DIST_DIR = path.resolve('dist');

/** 判断陈旧时比较的最新 mtime 来源（相对项目根）。 */
export const DEFAULT_STALE_SOURCES = Object.freeze([
  'src',
  'content',
  'astro.config.mjs',
  'site.config.mjs',
  'theme.json'
]);

const newestMtimeMs = (targetPath) => {
  if (!existsSync(targetPath)) return 0;
  const stat = statSync(targetPath);
  if (!stat.isDirectory()) return stat.mtimeMs;

  let newest = stat.mtimeMs;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    // .astro/ 与 dist/ 是生成物，node_modules 不参与；其余目录递归。
    if (entry.isDirectory() && ['node_modules', '.git', 'dist', '.astro'].includes(entry.name)) continue;
    newest = Math.max(newest, newestMtimeMs(path.join(targetPath, entry.name)));
  }
  return newest;
};

const formatBytes = (bytes) => {
  if (bytes >= 1024 * KB) return `${(bytes / (1024 * KB)).toFixed(1)}MB`;
  if (bytes >= KB) return `${(bytes / KB).toFixed(1)}KB`;
  return `${bytes}B`;
};

const walkFiles = (directory, files = []) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) walkFiles(fullPath, files);
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
};

const safeDecode = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** 解析标签里的属性值（单双引号都支持）。 */
const readTagAttribute = (tag, name) => {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match ? (match[1] ?? match[2] ?? '') : '';
};

const toLocalPath = (value) => {
  const trimmed = String(value ?? '').trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  const [pathname] = trimmed.split(/[?#]/);
  if (!pathname) return null;
  return safeDecode(pathname);
};

/**
 * 从 HTML 里收集「首屏资源槽位」：样式表、preload/modulepreload、脚本、图片位（img/picture）、
 * 视频封面。`<a href>` 的站内导航链接不是资源，不计入。
 *
 * 为什么按「槽位」而不是按 URL：`<picture>` 里一个 `<img>` 可能带 19 个 `<source>` 候选，
 * 浏览器只会取其中一个；按 URL 计数会把首屏资源数放大到 30+，失去预算意义。
 * 图片槽位仍返回全部候选，最大资源体积按「最坏候选」计。
 */
export const collectFirstScreenResourceSlots = (html) => {
  const stylesheets = [];
  const preloads = [];
  const scripts = [];
  const imageSlots = [];
  const posters = [];
  const RESOURCE_LINK_RELS = new Set(['stylesheet', 'preload', 'modulepreload', 'icon', 'apple-touch-icon', 'manifest']);
  const push = (list, value) => {
    const pathname = toLocalPath(value);
    if (pathname) list.push(pathname);
  };
  const pushSrcset = (list, value) => {
    for (const candidate of String(value ?? '').split(',')) push(list, candidate.trim().split(/\s+/)[0]);
  };

  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    const rel = readTagAttribute(tag, 'rel').toLowerCase();
    if (!RESOURCE_LINK_RELS.has(rel)) continue;
    push(rel === 'stylesheet' ? stylesheets : preloads, readTagAttribute(tag, 'href'));
  }
  for (const match of html.matchAll(/<script\b[^>]*>/gi)) push(scripts, readTagAttribute(match[0], 'src'));
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const candidates = [];
    push(candidates, readTagAttribute(match[0], 'src'));
    pushSrcset(candidates, readTagAttribute(match[0], 'srcset'));
    if (candidates.length > 0) imageSlots.push(candidates);
  }
  for (const match of html.matchAll(/<picture\b[^>]*>([\s\S]*?)<\/picture>/gi)) {
    const candidates = [];
    for (const source of match[1].matchAll(/<source\b[^>]*>/gi)) {
      pushSrcset(candidates, readTagAttribute(source[0], 'srcset'));
    }
    if (candidates.length > 0) imageSlots.push(candidates);
  }
  for (const match of html.matchAll(/<video\b[^>]*>/gi)) push(posters, readTagAttribute(match[0], 'poster'));

  // 同一份 CSS 可能被 meta/媒体查询重复引用多次：按 URL 去重后再计数与求和。
  const unique = (list) => [...new Set(list)];
  return {
    stylesheets: unique(stylesheets),
    preloads: unique(preloads),
    scripts: unique(scripts),
    imageSlots,
    posters: unique(posters)
  };
};

/** 首屏资源 URL 并集（诊断/测试用）：槽位内的图片候选取最大文件，不逐个计数。 */
export const collectLocalAssetReferences = (html) => {
  const slots = collectFirstScreenResourceSlots(html);
  const references = new Set([...slots.stylesheets, ...slots.preloads, ...slots.scripts, ...slots.posters]);
  for (const candidates of slots.imageSlots) {
    for (const candidate of candidates) references.add(candidate);
  }
  return [...references];
};

const resolveDistFile = (distDir, urlPath, base) => {
  const withoutBase = base !== '/' && urlPath.startsWith(base)
    ? urlPath.slice(base.length - 1)
    : urlPath;
  const candidate = path.join(distDir, withoutBase.replace(/^\/+/, ''));
  if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  if (existsSync(path.join(candidate, 'index.html'))) return path.join(candidate, 'index.html');
  return null;
};

/** 找出 blog 下第一个文章页（列表页 blog/index.html 不算）。 */
const findArticlePage = (distDir) => {
  const blogDir = path.join(distDir, 'blog');
  if (!existsSync(blogDir)) return null;
  const candidates = readdirSync(blogDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.posix.join('blog', entry.name, 'index.html'))
    .filter((relative) => existsSync(path.join(distDir, relative)))
    .sort();
  return candidates[0] ?? null;
};

export const resolveKeyPages = (distDir) => {
  const pages = [];
  for (const [name, relative] of Object.entries(KEY_PAGE_ROOTS)) {
    if (!existsSync(path.join(distDir, relative))) continue;
    pages.push({ name, relative, file: path.join(distDir, relative) });
  }
  const article = findArticlePage(distDir);
  if (article) pages.push({ name: 'article', relative: article, file: path.join(distDir, article) });
  return pages;
};

/**
 * 汇总 dist 的静态体积指标（纯读盘，可重复执行）。
 * @param {{ distDir?: string, base?: string }} [options]
 */
export const collectPerfMetrics = ({ distDir = DEFAULT_DIST_DIR, base = '/' } = {}) => {
  if (!existsSync(distDir)) return null;
  const files = walkFiles(distDir);
  const sized = files.map((file) => ({ file, relative: path.relative(distDir, file).replace(/\\/g, '/'), bytes: statSync(file).size }));
  const distTotalBytes = sized.reduce((total, item) => total + item.bytes, 0);
  const largest = sized.reduce((max, item) => (item.bytes > (max?.bytes ?? -1) ? item : max), null);

  const fontsBaseDir = path.join(distDir, 'fonts', 'base');
  const fontsBase = existsSync(fontsBaseDir)
    ? walkFiles(fontsBaseDir).filter((file) => file.endsWith('.woff2')).map((file) => ({ file, bytes: statSync(file).size }))
    : [];
  const fontsDlcDir = path.join(distDir, 'fonts', 'dlc');
  const fontsDlc = existsSync(fontsDlcDir)
    ? walkFiles(fontsDlcDir).filter((file) => file.endsWith('.woff2')).map((file) => ({ file, bytes: statSync(file).size }))
    : [];
  const largestFontChunk = [...fontsBase, ...fontsDlc].reduce((max, item) => (item.bytes > (max?.bytes ?? -1) ? item : max), null);

  const pages = resolveKeyPages(distDir).map(({ name, relative, file }) => {
    const html = readFileSync(file, 'utf8');
    const htmlBytes = Buffer.byteLength(html, 'utf8');
    const slots = collectFirstScreenResourceSlots(html);
    const resolveBytes = (references) => {
      const resolved = [];
      for (const reference of references) {
        const target = resolveDistFile(distDir, reference, base);
        if (target) resolved.push({ url: reference, file: target, bytes: statSync(target).size });
      }
      return resolved;
    };
    const stylesheets = resolveBytes(slots.stylesheets);
    const scripts = resolveBytes([...slots.scripts, ...slots.preloads.filter((reference) => /\.m?js$/.test(reference))]);
    const posterAssets = resolveBytes(slots.posters);
    // 图片槽位取「最坏候选」（体积最大的那个）参与最大资源断言，但只算一个资源条目。
    const imageSlotResolved = slots.imageSlots
      .map((candidates) => resolveBytes(candidates).reduce((max, item) => (item.bytes > (max?.bytes ?? -1) ? item : max), null))
      .filter(Boolean);
    const jsBytes = scripts.reduce((total, item) => total + item.bytes, 0);
    const cssBytes = stylesheets.reduce((total, item) => total + item.bytes, 0);
    const largestCandidate = [...stylesheets, ...scripts, ...posterAssets, ...imageSlotResolved]
      .reduce((max, item) => (item.bytes > (max?.bytes ?? -1) ? item : max), null);
    return {
      name,
      relative,
      htmlBytes,
      jsBytes,
      cssBytes,
      assetCount: stylesheets.length + scripts.length + slots.imageSlots.length + posterAssets.length,
      largestAssetBytes: largestCandidate?.bytes ?? 0,
      largestAsset: largestCandidate ? path.relative(distDir, largestCandidate.file).replace(/\\/g, '/') : null
    };
  });

  return {
    distDir,
    distTotalBytes,
    distFileCount: files.length,
    largestDistFileBytes: largest?.bytes ?? 0,
    largestDistFile: largest?.relative ?? null,
    baseFontBytesTotal: fontsBase.reduce((total, item) => total + item.bytes, 0),
    baseFontChunkCount: fontsBase.length,
    dlcFontBytesTotal: fontsDlc.reduce((total, item) => total + item.bytes, 0),
    dlcFontChunkCount: fontsDlc.length,
    largestFontChunkBytes: largestFontChunk?.bytes ?? 0,
    largestFontChunk: largestFontChunk ? path.relative(distDir, largestFontChunk.file).replace(/\\/g, '/') : null,
    pages
  };
};

/** dist 新鲜度：dist/index.html 是否比 src/content/配置的最新 mtime 旧。 */
export const detectStaleDist = ({ distDir = DEFAULT_DIST_DIR, projectRoot = process.cwd(), sources = DEFAULT_STALE_SOURCES } = {}) => {
  const distIndex = path.join(distDir, 'index.html');
  if (!existsSync(distIndex)) return { stale: false, distMtimeMs: 0, newestSourceMtimeMs: 0, newestSourcePath: null };
  const distMtimeMs = statSync(distIndex).mtimeMs;
  let newestSourceMtimeMs = 0;
  let newestSourcePath = null;
  for (const source of sources) {
    const mtimeMs = newestMtimeMs(path.join(projectRoot, source));
    if (mtimeMs > newestSourceMtimeMs) {
      newestSourceMtimeMs = mtimeMs;
      newestSourcePath = source;
    }
  }
  return { stale: newestSourceMtimeMs > distMtimeMs, distMtimeMs, newestSourceMtimeMs, newestSourcePath };
};

const buildHint = (distDir) =>
  `请先构建：SITE_URL=<站点地址> npm run build（产物目录：${path.relative(process.cwd(), distDir) || distDir}），然后重跑本脚本。`;

/**
 * 按预算校验 dist。
 * @param {{ distDir?: string, projectRoot?: string, base?: string, quiet?: boolean, checkStaleness?: boolean }} [options]
 */
export const checkPerfBudget = async (options = {}) => {
  const distDir = path.resolve(options.distDir ?? DEFAULT_DIST_DIR);
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  const base = options.base ?? '/';
  const quiet = options.quiet === true;
  const checkStaleness = options.checkStaleness !== false;
  const problems = [];
  const hints = [];

  const report = (line) => {
    if (!quiet) console.log(line);
  };

  if (!existsSync(distDir)) {
    const message = `[check:perf-budget] dist 目录不存在：${distDir}`;
    hints.push(message, buildHint(distDir));
    if (!quiet) {
      console.error(message);
      console.error(`[check:perf-budget] HINT: ${buildHint(distDir)}`);
    }
    return { ok: false, problems: [message], hints, metrics: null, stale: null };
  }
  if (!existsSync(path.join(distDir, 'index.html'))) {
    const message = `[check:perf-budget] dist 缺少 index.html：${distDir}`;
    hints.push(message, buildHint(distDir));
    if (!quiet) {
      console.error(message);
      console.error(`[check:perf-budget] HINT: ${buildHint(distDir)}`);
    }
    return { ok: false, problems: [message], hints, metrics: null, stale: null };
  }

  const stale = checkStaleness
    ? detectStaleDist({ distDir, projectRoot })
    : { stale: false, distMtimeMs: 0, newestSourceMtimeMs: 0, newestSourcePath: null };
  if (stale.stale) {
    const message =
      `[check:perf-budget] dist 已陈旧：比 ${stale.newestSourcePath} 的最新改动旧 ` +
      `（dist/index.html mtime=${new Date(stale.distMtimeMs).toISOString()}，` +
      `源码最新 mtime=${new Date(stale.newestSourceMtimeMs).toISOString()}）`;
    hints.push(message, buildHint(distDir));
    if (!quiet) {
      console.error(message);
      console.error(`[check:perf-budget] HINT: ${buildHint(distDir)}`);
    }
    return { ok: false, problems: [message], hints, metrics: null, stale };
  }

  const metrics = collectPerfMetrics({ distDir, base });
  const budget = PERF_BUDGET;
  const assertLe = (label, actual, limit, format = formatBytes) => {
    const passed = actual <= limit;
    report(`  ${passed ? '✓' : '✗'} ${label}: ${format(actual)} / 阈值 ${format(limit)}`);
    if (!passed) problems.push(`${label} 超预算：实测 ${format(actual)} > 阈值 ${format(limit)}`);
  };

  report('[check:perf-budget] 关键页首屏预算（未压缩原始字节）');
  const requiredPages = ['home', 'list', 'article'];
  for (const required of requiredPages) {
    if (!metrics.pages.some((page) => page.name === required)) {
      problems.push(`关键页缺失：${required}（dist 里找不到对应 index.html）`);
    }
  }
  for (const page of metrics.pages) {
    report(`  · ${page.name}（${page.relative}）`);
    assertLe(`[${page.name}] HTML 体积`, page.htmlBytes, budget.htmlBytesPerPage);
    assertLe(`[${page.name}] 首屏 JS`, page.jsBytes, budget.firstScreenJsBytesPerPage);
    assertLe(`[${page.name}] 首屏 CSS`, page.cssBytes, budget.firstScreenCssBytesPerPage);
    assertLe(`[${page.name}] 首屏资源数`, page.assetCount, budget.firstScreenAssetCountPerPage, (value) => `${value} 个`);
    assertLe(`[${page.name}] 首屏最大单资源`, page.largestAssetBytes, budget.largestFirstScreenAssetBytesPerPage);
    if (page.htmlBytes < budget.minHtmlBytesPerPage) {
      problems.push(`[${page.name}] HTML 体积 ${formatBytes(page.htmlBytes)} 低于下限 ${formatBytes(budget.minHtmlBytesPerPage)}，产物疑似空壳`);
    }
  }

  report('[check:perf-budget] 字体预算');
  assertLe('base 字体全量', metrics.baseFontBytesTotal, budget.baseFontBytesTotal);
  assertLe('最大字体分片', metrics.largestFontChunkBytes, budget.largestFontChunkBytes);

  report('[check:perf-budget] dist 总量预算');
  assertLe('dist 总字节', metrics.distTotalBytes, budget.distTotalBytes);
  assertLe('dist 文件数', metrics.distFileCount, budget.distFileCount, (value) => `${value} 个`);
  assertLe('dist 最大单文件', metrics.largestDistFileBytes, budget.largestDistFileBytes);

  const ok = problems.length === 0;
  if (!quiet) {
    if (ok) {
      console.log(
        `[check:perf-budget] OK：${metrics.pages.length} 个关键页 / ${metrics.distFileCount} 个产物文件 / ` +
          `dist ${formatBytes(metrics.distTotalBytes)} 全部在预算内`
      );
    } else {
      console.error('[check:perf-budget] 以下预算项超限：');
      for (const problem of problems) console.error(`  - ${problem}`);
      console.error('[check:perf-budget] 若是预期新增产物，请同步更新 PERF_BUDGET 并在 docs/developers/development.md 记录依据。');
    }
  }

  return { ok, problems, hints, metrics, stale };
};

const isDirectExecution = process.argv[1]
  ? pathToFileURL(process.argv[1]).href === import.meta.url
  : false;

if (isDirectExecution) {
  const result = await checkPerfBudget();
  if (!result.ok) process.exit(1);
}
