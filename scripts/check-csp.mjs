#!/usr/bin/env node
/**
 * CSP 构建期生成 + 校验（ac-10 / 审计 Q28、SEC-07、SEC-08）。
 *
 * 为什么 CSP 不能手写进 `public/_headers`：
 * - Astro 的构建产物里内联 `<script>` / `<style>` 的数量与内容都随页面和内容变化，
 *   sha256 必须在 `astro build` 之后按真实产物计算，写死在源码里必然漂移；
 * - `public/_headers` 只对 Netlify / Cloudflare Pages 等读取该文件的宿主生效
 *   （GitHub Pages 不读，见 docs/deploy.md），所以生成动作落在构建产物 dist 上。
 *
 * 本脚本做三件事：
 * 1. 扫描 `dist/**\/*.html`，收集内联可执行 `<script>`、内联 `<style>` 的 sha256；
 * 2. 把生成的 CSP 合并进 `dist/_headers`（其余安全头与缓存规则原样来自 `public/_headers`）；
 * 3. 校验产物：脚本/样式元素必须全部被哈希覆盖，且策略里不得出现会让检查失效的组合。
 *
 * 策略口径（严格版）：
 * - `script-src 'self' <sha256...>`：只放行站内脚本与哈希匹配的内联脚本，
 *   不允许 `'unsafe-inline'`、`'unsafe-hashes'`。内联事件处理器（`on*` 属性）没有哈希可挂，
 *   会被这条策略挡掉，所以产物里必须为 0 处（主题原有的 CSS 异步交换与头像兜底已改为
 *   `is:inline` 脚本，见 src/layouts/BaseLayout.astro 与 src/components/BitAvatar.astro）。
 * - `style-src 'self' 'unsafe-inline'` + `style-src-elem 'self' <sha256...>`：
 *   `<style>` 元素走哈希收紧，`style` 属性保留 `'unsafe-inline'`。这里刻意不拆
 *   `style-src-attr`：Firefox/Safari 不支持该指令，会回退到 `style-src`，
 *   把属性一并挡掉；而正文 Sanitizer 放行 `style` 属性、Shiki 语法高亮与版式变量
 *   也都走内联样式（SEC-07 已记录），属性哈希在跨浏览器上没有可用方案。
 *   旧浏览器不支持 `style-src-elem` 时回退 `style-src`，样式仍可用，只是元素层不收紧。
 * - 其余指令维持既有基线：img-src 保留 `https:`（正文允许外链图片），
 *   不额外收紧 `connect-src` 等，避免改变 0.2.6 已验收的行为。
 *
 * 用法：
 *   node scripts/check-csp.mjs            # 构建后运行：生成/刷新 dist/_headers 并校验
 *   node scripts/check-csp.mjs --check    # CI 用：只校验，不写盘；无 dist 时跳过
 *   node scripts/check-csp.mjs --dist dist --headers public/_headers
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const PROJECT_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..');

/** 统一用 sha256：CSP2 起全浏览器支持，产物哈希短、生成快。 */
export const CSP_ALGORITHM = 'sha256';

/** 非脚本的 `<script>` 类型：数据块，不执行、CSP 不拦，也不该产生哈希。 */
const NON_EXECUTABLE_SCRIPT_TYPES = new Set([
  'application/json',
  'application/ld+json',
  'application/manifest+json',
  'text/template',
  'text/html',
  'importmap',
  'speculationrules'
]);

const EXECUTABLE_SCRIPT_TYPES = new Set([
  'module',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
  'application/x-javascript',
  'text/jscript'
]);

const REQUIRED_DIRECTIVES = {
  'default-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'frame-ancestors': ["'none'"],
  'form-action': ["'self'"]
};

/** 内联脚本/样式哈希：内容按 HTML 里原样的字节计算（CSP 规范不含标签本身）。 */
export const hashInlineContent = (content) =>
  `${CSP_ALGORITHM}-${createHash(CSP_ALGORITHM).update(content, 'utf8').digest('base64')}`;

const readAttribute = (attributes, name) => {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attributes);
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
};

/** 该 `<script>` 是否是可执行内联脚本；数据块与带 src 的脚本都不进哈希集合。 */
export const isExecutableInlineScriptTag = (attributes) => {
  if (/\bsrc\s*=/i.test(attributes)) return false;
  const type = readAttribute(attributes, 'type').toLowerCase();
  if (!type) return true;
  if (NON_EXECUTABLE_SCRIPT_TYPES.has(type)) return false;
  return EXECUTABLE_SCRIPT_TYPES.has(type) || type.endsWith('/javascript') || type.endsWith('/ecmascript');
};

/** 从单页 HTML 提取内联可执行脚本内容（顺序稳定，便于哈希去重与测试）。 */
export const extractInlineScripts = (html) => {
  const scripts = [];
  for (const match of String(html).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attributes = match[1] ?? '';
    if (!isExecutableInlineScriptTag(attributes)) continue;
    scripts.push(match[2] ?? '');
  }
  return scripts;
};

/** 从单页 HTML 提取内联 `<style>` 内容（元素级哈希走 style-src-elem）。 */
export const extractInlineStyles = (html) => {
  const styles = [];
  for (const match of String(html).matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    styles.push(match[1] ?? '');
  }
  return styles;
};

const extractTags = (html) => [...String(html).matchAll(/<[a-zA-Z][^>]*>/g)].map((match) => match[0]);

/**
 * 内联事件处理器数量：只统计真实标签里的 `on*=` 属性。
 * 正文里的代码示例会把 `<` 转义，不会命中；命中即代表 strict script-src 会挡掉真实行为。
 */
export const countInlineEventHandlers = (html) =>
  extractTags(html).filter((tag) => /\son[a-z]+\s*=/i.test(tag)).length;

/** 内联 style 属性数量（仅用于报告取舍依据，不参与哈希）。 */
export const countInlineStyleAttributes = (html) =>
  extractTags(html).filter((tag) => /\sstyle\s*=/i.test(tag)).length;

const collectHtmlFiles = (directory) => {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        // 跳过 Vite/Astro 的内部目录；API 产物没有 .html 扩展名，本来也不会被收集。
        if (entry.name.startsWith('.')) continue;
        walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
        files.push(fullPath);
      }
    }
  };
  walk(directory);
  return files.sort();
};

/** 扫描整个 dist，得到生成 CSP 需要的全部事实。 */
export const collectDistCspFacts = (distDirectory) => {
  const htmlFiles = collectHtmlFiles(distDirectory);
  const scriptHashes = new Set();
  const styleHashes = new Set();
  let inlineScriptCount = 0;
  let styleElementCount = 0;
  let styleAttributeCount = 0;
  let inlineEventHandlerCount = 0;

  for (const file of htmlFiles) {
    const html = readFileSync(file, 'utf8');
    for (const script of extractInlineScripts(html)) {
      inlineScriptCount += 1;
      scriptHashes.add(hashInlineContent(script));
    }
    for (const style of extractInlineStyles(html)) {
      styleElementCount += 1;
      styleHashes.add(hashInlineContent(style));
    }
    styleAttributeCount += countInlineStyleAttributes(html);
    inlineEventHandlerCount += countInlineEventHandlers(html);
  }

  return {
    htmlFileCount: htmlFiles.length,
    inlineScriptCount,
    scriptHashes: [...scriptHashes].sort(),
    styleElementCount,
    styleHashes: [...styleHashes].sort(),
    styleAttributeCount,
    inlineEventHandlerCount
  };
};

/**
 * 生成 Content-Security-Policy。
 *
 * 顺序固定 + 哈希排序，保证同一份产物每次生成的字符串完全一致（--check 才可用）。
 */
export const buildContentSecurityPolicy = (facts) => {
  const directives = [
    "default-src 'self'",
    `script-src ${["'self'", ...facts.scriptHashes].join(' ')}`,
    `style-src-elem ${["'self'", ...facts.styleHashes].join(' ')}`,
    // style 属性没有跨浏览器哈希方案（见文件头取舍），保留 unsafe-inline；
    // 元素层由前面的 style-src-elem 收紧。
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'"
  ];
  return directives.join('; ');
};

const CSP_LINE_RE = /^\s*Content-Security-Policy\s*:/i;
const HEADER_BLOCK_RE = /^\/\S/;

/**
 * 把生成的 CSP 合并进 `public/_headers` 的文本。
 *
 * 规则：
 * - 源文件里**不允许**再出现手写 CSP 行（否则会出现两份策略，浏览器取交集，
 *   排障时根本看不出哪份生效）；发现就报错，提示哈希由本脚本生成。
 * - 全局块 `/*` 必须存在；CSP 插在它下面第一行，其余规则原样保留。
 */
export const mergeGeneratedCspIntoHeaders = (sourceHeaders, cspValue) => {
  const lines = String(sourceHeaders).replace(/\r\n/g, '\n').split('\n');
  const manualCspLine = lines.find((line) => CSP_LINE_RE.test(line));
  if (manualCspLine !== undefined) {
    const hasUnsafeInline = manualCspLine.includes("'unsafe-inline'");
    throw new Error(
      hasUnsafeInline
        ? 'public/_headers 里仍有手写 CSP 且包含 \'unsafe-inline\'；内联脚本/样式的哈希必须由本脚本按构建产物生成，请删掉手写行。'
        : 'public/_headers 里仍有手写 CSP；CSP 统一由 scripts/check-csp.mjs 生成到 dist/_headers，请删掉手写行避免两份策略叠加。'
    );
  }

  const globalBlockIndex = lines.findIndex((line) => line.trim() === '/*');
  if (globalBlockIndex === -1) {
    throw new Error('public/_headers 缺少 `/*` 全局块，无法挂载生成的 CSP。');
  }
  const nextBlockIndex = lines.findIndex(
    (line, index) => index > globalBlockIndex && HEADER_BLOCK_RE.test(line)
  );
  const insertionIndex = nextBlockIndex === -1 ? lines.length : nextBlockIndex;
  lines.splice(insertionIndex, 0, `  Content-Security-Policy: ${cspValue}`);
  return lines.join('\n');
};

const parseCspDirectives = (cspValue) => {
  const directives = new Map();
  for (const part of String(cspValue).split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const [name, ...values] = tokens;
    directives.set(name.toLowerCase(), values);
  }
  return directives;
};

const hasSource = (values, source) => (values ?? []).includes(source);

/** 校验生成后的 `_headers`：CSP 存在、脚本/样式元素被哈希覆盖、严格约束成立。 */
export const verifyGeneratedHeaders = (headersText, facts) => {
  const errors = [];
  const cspLines = String(headersText)
    .split('\n')
    .filter((line) => CSP_LINE_RE.test(line));
  if (cspLines.length !== 1) {
    errors.push(`dist/_headers 应有且只有 1 行 Content-Security-Policy，实际 ${cspLines.length} 行`);
    return errors;
  }

  const cspValue = cspLines[0].slice(cspLines[0].indexOf(':') + 1).trim();
  const directives = parseCspDirectives(cspValue);

  for (const [name, requiredSources] of Object.entries(REQUIRED_DIRECTIVES)) {
    const values = directives.get(name);
    if (!values) {
      errors.push(`CSP 缺少 ${name} 指令`);
      continue;
    }
    for (const source of requiredSources) {
      if (!hasSource(values, source)) errors.push(`CSP ${name} 缺少 ${source}`);
    }
  }

  const scriptSrc = directives.get('script-src');
  if (!scriptSrc) {
    errors.push('CSP 缺少 script-src 指令');
  } else {
    if (!hasSource(scriptSrc, "'self'")) errors.push('script-src 缺少 \'self\'，外链脚本会被挡掉');
    if (hasSource(scriptSrc, "'unsafe-inline'")) {
      errors.push('script-src 不得包含 \'unsafe-inline\'：内联脚本必须走 sha256 哈希');
    }
    if (hasSource(scriptSrc, "'unsafe-hashes'")) {
      errors.push('script-src 不得包含 \'unsafe-hashes\'（Firefox/Safari 不支持，且会为事件处理器开洞）');
    }
    for (const hash of facts.scriptHashes) {
      if (!hasSource(scriptSrc, hash)) errors.push(`script-src 缺少产物内联脚本哈希 ${hash}`);
    }
  }

  if (facts.inlineEventHandlerCount > 0) {
    errors.push(
      `产物里仍有 ${facts.inlineEventHandlerCount} 处内联事件处理器（on* 属性）：`
      + 'strict script-src 会挡掉它们，请改成 is:inline 脚本或外部脚本后再搭 CSP'
    );
  }

  const styleSrcElem = directives.get('style-src-elem');
  if (!styleSrcElem) {
    errors.push('CSP 缺少 style-src-elem 指令（内联 <style> 哈希的元素层）');
  } else {
    if (hasSource(styleSrcElem, "'unsafe-inline'")) {
      errors.push('style-src-elem 不得包含 \'unsafe-inline\'：内联 <style> 必须走 sha256 哈希');
    }
    if (!hasSource(styleSrcElem, "'self'")) errors.push('style-src-elem 缺少 \'self\'');
    for (const hash of facts.styleHashes) {
      if (!hasSource(styleSrcElem, hash)) errors.push(`style-src-elem 缺少产物内联样式哈希 ${hash}`);
    }
  }

  const styleSrc = directives.get('style-src');
  if (!styleSrc) {
    errors.push('CSP 缺少 style-src 指令');
  } else {
    // 元素层由 style-src-elem 收紧，这里保留 unsafe-inline 是给 style 属性与旧浏览器的。
    if (!hasSource(styleSrc, "'self'")) errors.push('style-src 缺少 \'self\'');
    if (!hasSource(styleSrc, "'unsafe-inline'")) {
      errors.push(
        'style-src 必须保留 \'unsafe-inline\'：正文 style 属性与 Shiki 内联高亮依赖它'
        + '（Firefox/Safari 不支持 style-src-attr，属性没有可用的跨浏览器哈希方案）'
      );
    }
  }

  // 除 style-src（属性豁免）外，任何指令都不该出现 unsafe-inline。
  for (const [name, values] of directives) {
    if (name === 'style-src') continue;
    if (hasSource(values, "'unsafe-inline'")) {
      errors.push(`CSP ${name} 不应包含 'unsafe-inline'`);
    }
  }

  return errors;
};

/**
 * 读取 argv；支持 `--check`、`--dist=<dir>`、`--headers=<file>` 与对应空格形式。
 * 未知参数直接报错退出，避免 CI 里拼错参数静默跳过。
 */
const parseArguments = (argv) => {
  const options = {
    checkOnly: false,
    distDirectory: path.join(PROJECT_ROOT, 'dist'),
    headersSourcePath: path.join(PROJECT_ROOT, 'public', '_headers'),
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--check') {
      options.checkOnly = true;
    } else if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument === '--dist' || argument === '--headers') {
      const value = argv[index + 1];
      if (!value) throw new Error(`${argument} 缺少参数值`);
      if (argument === '--dist') options.distDirectory = path.resolve(PROJECT_ROOT, value);
      else options.headersSourcePath = path.resolve(PROJECT_ROOT, value);
      index += 1;
    } else if (argument.startsWith('--dist=')) {
      options.distDirectory = path.resolve(PROJECT_ROOT, argument.slice('--dist='.length));
    } else if (argument.startsWith('--headers=')) {
      options.headersSourcePath = path.resolve(PROJECT_ROOT, argument.slice('--headers='.length));
    } else {
      throw new Error(`未知参数：${argument}（可用：--check / --dist / --headers / --help）`);
    }
  }

  return options;
};

const printHelp = () => {
  console.log([
    'CSP 构建期生成 + 校验',
    '',
    '  node scripts/check-csp.mjs            生成/刷新 dist/_headers 并校验（构建后运行）',
    '  node scripts/check-csp.mjs --check    只校验不写盘；dist 缺失时跳过（CI 用）',
    '  node scripts/check-csp.mjs --help     显示本帮助',
    '',
    '可选：--dist <dir>（默认 ./dist）、--headers <file>（默认 ./public/_headers）'
  ].join('\n'));
};

const displayPath = (target) => {
  const relative = path.relative(PROJECT_ROOT, target).split(path.sep).join('/');
  return relative && !relative.startsWith('..') ? relative : target;
};

const isMainModule = () =>
  process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === SCRIPT_PATH;

const main = () => {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return 0;
  }

  if (!existsSync(options.distDirectory) || !statSync(options.distDirectory).isDirectory()) {
    console.log(
      `[check-csp] 跳过：未找到构建产物目录 ${displayPath(options.distDirectory)}。`
      + ' CSP 哈希必须按真实产物生成，请先执行 npm run build，再运行本脚本（建议接到 postbuild）。'
    );
    return 0;
  }
  if (!existsSync(options.headersSourcePath)) {
    console.error(`[check-csp] 失败：缺少 ${displayPath(options.headersSourcePath)}`);
    return 1;
  }

  const facts = collectDistCspFacts(options.distDirectory);
  if (facts.htmlFileCount === 0) {
    console.error('[check-csp] 失败：dist 下没有 HTML 产物，拒绝按空集合生成会挡掉脚本的 CSP。');
    return 1;
  }

  const sourceHeaders = readFileSync(options.headersSourcePath, 'utf8');
  let generatedHeaders;
  try {
    generatedHeaders = mergeGeneratedCspIntoHeaders(
      sourceHeaders,
      buildContentSecurityPolicy(facts)
    );
  } catch (error) {
    console.error(`[check-csp] 失败：${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  // 先验证再落盘：产物里有内联事件处理器这类硬约束失败时，不留下一个看似可用的 dist/_headers。
  const verificationErrors = verifyGeneratedHeaders(generatedHeaders, facts);
  if (verificationErrors.length > 0) {
    console.error('[check-csp] 失败：生成后的 CSP 不满足约束：');
    for (const error of verificationErrors) console.error(`  - ${error}`);
    return 1;
  }

  const distHeadersPath = path.join(options.distDirectory, '_headers');
  const existingHeaders = existsSync(distHeadersPath) ? readFileSync(distHeadersPath, 'utf8') : null;
  if (existingHeaders !== generatedHeaders) {
    if (options.checkOnly) {
      console.error(
        '[check-csp] 失败：dist/_headers 与按当前产物生成的策略不一致（来源规则或内联资源已变化）。\n'
        + '  重新执行 npm run build 后运行 node scripts/check-csp.mjs，或把本脚本接到 postbuild。'
      );
      return 1;
    }
    writeFileSync(distHeadersPath, generatedHeaders, 'utf8');
    console.log(
      `[check-csp] 已写入 ${displayPath(distHeadersPath)}`
      + `（${facts.scriptHashes.length} 个脚本哈希 / ${facts.styleHashes.length} 个样式哈希）`
    );
  }

  console.log(
    `[check-csp] 通过：${facts.htmlFileCount} 个 HTML / ${facts.inlineScriptCount} 段内联脚本 / `
    + `${facts.scriptHashes.length} 个脚本 sha256；${facts.styleElementCount} 个内联样式 / `
    + `${facts.styleHashes.length} 个样式 sha256；style 属性 ${facts.styleAttributeCount} 处。`
  );
  console.log(
    "[check-csp] 口径：script-src 严格只放行 'self' 与内联脚本哈希；style-src-elem 同理收紧 <style>；"
    + " style-src 保留 'unsafe-inline' 仅服务 style 属性（Firefox/Safari 无 style-src-attr，见脚本头注释与 docs/deploy.md）。"
  );
  return 0;
};

if (isMainModule()) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`[check-csp] 失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
