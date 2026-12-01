#!/usr/bin/env node
/**
 * check-deployment-base：校验 dist 产物里的部署 base 使用是否正确。
 *
 * 1. 禁止 `${base}${base}` 形式的重复前缀：内容集合 image() 返回的 ImageMetadata.src
 *    已带 base，再经 createWithBase() 补一次会产出 /<base>/<base>/... 的 404 URL。
 * 2. 所有以 base 开头的本地 URL（去掉 query/hash）必须能映射到 dist 内文件；
 *    目录按 index.html 解析。
 * 3. 站内根绝对 URL 必须带 base：子路径部署时 `/blog/x/` 这类漏补 base 的链接会指向
 *    域名根（GitHub Pages 项目页 404）。只报「去掉前导 / 后能在 dist 里解析到产物」的
 *    URL，避免把 `/` 之外的合法根绝对地址误判。
 *
 * 用法：
 *   node ./scripts/check-deployment-base.mjs
 *   ASTRO_VERSICARIUM_BASE_PATH=/astro-versicarium/ node ./scripts/check-deployment-base.mjs
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const DEFAULT_DIST_DIR = path.resolve('dist');
const SCAN_EXTENSIONS = new Set(['.html', '.json', '.xml', '.css']);
const MAX_REPORTED_PROBLEMS = 20;

export const normalizeDeploymentBase = (value) => {
  const segment = String(value ?? '').trim().replace(/^\/+|\/+$/g, '');
  return segment ? `/${segment}/` : '/';
};

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 中文/全角标点只出现在正文、alt 与摘要里，不会出现在站内 URL（URL 里按 encodeURIComponent）。
// 搜索索引 JSON 的摘要字段是纯文本，若整段扫引号 token，会把「以 / 开头的行内代码片段」误判成
// 站内根地址；含 CJK 或全角标点的 token 一律不当 URL 候选。
const CJK_OR_FULLWIDTH_RE = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

const stripDecorations = (value) => {
  let out = value.trim();
  out = out.replace(/^<|>$/g, '').replace(/^["']|["']$/g, '').trim();
  return (out.split(/[?#]/, 1)[0] ?? '').trim();
};

// HTML/XML 属性、JSON 字符串与 CSS url() 都使用引号包裹；先取引号内 token，
// 再按 srcset 的空白/逗号分隔拆成候选 URL，避免误把 </script> 这类标签当路径。
const collectUrlCandidates = (content) => {
  const tokens = new Set();

  for (const match of content.matchAll(/"([^"\n]*)"/g)) tokens.add(match[1]);
  for (const match of content.matchAll(/'([^'\n]*)'/g)) tokens.add(match[1]);
  for (const match of content.matchAll(/url\(\s*(['"]?)([^)"'\s]+)\1\s*\)/g)) tokens.add(match[2]);

  const candidates = new Set();
  for (const token of tokens) {
    for (const part of token.split(/[\s,]+/)) {
      const decorated = stripDecorations(part);
      if (decorated && !CJK_OR_FULLWIDTH_RE.test(decorated)) candidates.add(decorated);
    }
  }
  return candidates;
};

const safeDecodeURIComponent = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const isInside = (root, target) => {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

// 目录按 index.html 解析；无扩展名的路径再尝试 `<path>.html` 与 `<path>/index.html`。
const resolvesToArtifact = (target) => {
  if (existsSync(target)) {
    const stat = statSync(target);
    if (stat.isFile()) return true;
    if (stat.isDirectory() && existsSync(path.join(target, 'index.html'))) return true;
  }
  if (!path.extname(target)) {
    return existsSync(`${target}.html`) || existsSync(path.join(target, 'index.html'));
  }
  return false;
};

// 正文/摘录里可能夹带「/blog/。」这类以中文或英文标点收尾的站内路径，
// 去掉尾随标点后再解析一次，避免把自然语言标点当成 URL 的一部分。
const TRAILING_PUNCTUATION_RE = /[)\]}>.,;:!?'"`。，、；：！？）」』】》]+$/u;
const resolveCandidate = (distDir, candidate) => {
  const attempt = (value) => {
    const decoded = safeDecodeURIComponent(value).replace(/^\/+/, '');
    const target = path.resolve(distDir, decoded);
    return isInside(distDir, target) && resolvesToArtifact(target);
  };

  if (attempt(candidate)) return true;
  const trimmed = candidate.replace(TRAILING_PUNCTUATION_RE, '');
  return trimmed !== candidate && attempt(trimmed);
};


const collectDistFiles = (distDir) => {
  const files = [];
  const walk = (dirPath) => {
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && SCAN_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        files.push(fullPath);
      }
    }
  };

  walk(distDir);
  return files;
};

// 扫描缺 base 的站内根绝对 URL。只认三类真实承载链接的位置：
// HTML 的 href/src/srcset、JSON 字符串值、CSS 的 url()。`data-*` 属性（客户端会自行
// withBase）与 XML（sitemap 用绝对站点地址）不在扫描范围内，避免误报。
const MISSING_BASE_EXTENSIONS = new Set(['.html', '.json', '.css']);

const collectRootAbsoluteUrls = (filePath, content) => {
  const extension = path.extname(filePath).toLowerCase();
  const urls = new Set();

  if (extension === '.json') {
    const walk = (value) => {
      if (typeof value === 'string') {
        if (value.startsWith('/') && !value.startsWith('//')) urls.add(value);
        return;
      }
      if (Array.isArray(value)) {
        for (const item of value) walk(item);
        return;
      }
      if (value && typeof value === 'object') {
        for (const item of Object.values(value)) walk(item);
      }
    };
    try {
      walk(JSON.parse(content));
    } catch {
      // 坏 JSON 由其他门禁负责；这里不重复报错。
    }
    return urls;
  }

  if (extension === '.css') {
    for (const match of content.matchAll(/url\(\s*(['"]?)([^)"'\s]+)\1\s*\)/g)) urls.add(match[2]);
    return urls;
  }

  for (const match of content.matchAll(/\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const value = match[1] ?? match[2] ?? '';
    for (const part of value.split(/[\s,]+/)) {
      if (part) urls.add(part);
    }
  }
  for (const match of content.matchAll(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    for (const candidate of (match[1] ?? match[2] ?? '').split(',')) {
      const [url] = candidate.trim().split(/\s+/);
      if (url) urls.add(url);
    }
  }
  return urls;
};

const findMissingBaseUrls = (distDir, base) => {
  const results = [];
  const baseWithoutSlash = base === '/' ? '' : base.replace(/\/+$/, '');

  for (const filePath of collectDistFiles(distDir)) {
    if (!MISSING_BASE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) continue;
    const content = readFileSync(filePath, 'utf8');
    const relativeFile = path.relative(distDir, filePath) || filePath;

    for (const candidate of collectRootAbsoluteUrls(filePath, content)) {
      const trimmed = candidate.trim();
      if (!trimmed.startsWith('/') || trimmed.startsWith('//')) continue;
      const withoutDecorations = stripDecorations(trimmed);
      if (!withoutDecorations.startsWith('/')) continue;
      // 带 base（含 base 自身）的 URL 交给已有的解析校验。
      if (baseWithoutSlash && (withoutDecorations === baseWithoutSlash || withoutDecorations.startsWith(base))) continue;
      if (baseWithoutSlash && withoutDecorations === baseWithoutSlash) continue;
      if (!resolveCandidate(distDir, withoutDecorations)) continue;
      results.push(`${relativeFile}: ${withoutDecorations}`);
    }
  }

  return [...new Set(results)];
};

const findDuplicateBaseUrls = (content, base) => {
  if (base === '/') return [];

  // 正常 URL 形如 /<base>/_astro/...；重复 base 后紧接的是下一段路径，
  // 因此带尾斜杠的标记不需要边界判断。另一个变体是 createWithBase 收到
  // 恰好等于 base 目录（无尾斜杠）的输入时拼出的 /<base>/<base>（结尾或紧跟分隔符）。
  const duplicateWithSlash = `${base}${base.slice(1)}`;
  const duplicateWithoutSlash = `${base}${base.slice(1, -1)}`;
  const results = [];

  for (const match of content.matchAll(new RegExp(escapeRegExp(duplicateWithSlash), 'g'))) {
    results.push(match[0]);
  }

  const withoutSlashPattern = new RegExp(
    `${escapeRegExp(duplicateWithoutSlash)}(?=[?#"'\\s<>&\\\\]|$)`,
    'g'
  );
  for (const match of content.matchAll(withoutSlashPattern)) {
    results.push(match[0]);
  }

  return results;
};

/**
 * @param {{ base?: string, distDir?: string, quiet?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, base: string, filesScanned: number, urlsChecked: number, duplicateUrls: string[], unresolvedUrls: string[], missingBaseUrls: string[] }>}
 */
export const checkDeploymentBase = async (options = {}) => {
  const base = normalizeDeploymentBase(options.base ?? process.env.ASTRO_VERSICARIUM_BASE_PATH ?? '/');
  const distDir = path.resolve(options.distDir ?? DEFAULT_DIST_DIR);
  const quiet = options.quiet === true;

  if (!existsSync(distDir)) {
    const message = `[check-deployment-base] dist 目录不存在：${distDir}，请先运行 npm run build`;
    if (!quiet) console.error(message);
    return {
      ok: false,
      base,
      filesScanned: 0,
      urlsChecked: 0,
      duplicateUrls: [],
      unresolvedUrls: [message]
    };
  }

  const baseWithoutSlash = base === '/' ? '' : base.replace(/\/+$/, '');
  const files = collectDistFiles(distDir);
  const duplicateUrls = [];
  const unresolvedUrls = [];
  let urlsChecked = 0;

  for (const filePath of files) {
    const content = readFileSync(filePath, 'utf8');
    const relativeFile = path.relative(distDir, filePath) || filePath;

    for (const duplicate of findDuplicateBaseUrls(content, base)) {
      duplicateUrls.push(`${relativeFile}: ${duplicate}`);
    }

    for (const candidate of collectUrlCandidates(content)) {
      const isBasePath = candidate === baseWithoutSlash || candidate === base;
      if (!isBasePath && !candidate.startsWith(base)) continue;
      urlsChecked += 1;

      const withoutBase = isBasePath ? '' : candidate.slice(base.length);
      if (!resolveCandidate(distDir, withoutBase)) {
        unresolvedUrls.push(`${relativeFile}: ${candidate}`);
      }
    }
  }

  const missingBaseUrls = base === '/' ? [] : findMissingBaseUrls(distDir, base);
  const ok = duplicateUrls.length === 0 && unresolvedUrls.length === 0 && missingBaseUrls.length === 0;
  if (!quiet) {
    console.log(`[check-deployment-base] base=${base}，扫描 ${files.length} 个产物文件、${urlsChecked} 个本地 URL`);
    if (duplicateUrls.length > 0) {
      console.error(`[check-deployment-base] 发现 ${duplicateUrls.length} 处重复 base 前缀：`);
      for (const item of duplicateUrls.slice(0, MAX_REPORTED_PROBLEMS)) console.error(`  - ${item}`);
      if (duplicateUrls.length > MAX_REPORTED_PROBLEMS) {
        console.error(`  ...另有 ${duplicateUrls.length - MAX_REPORTED_PROBLEMS} 处未列出`);
      }
    }
    if (unresolvedUrls.length > 0) {
      console.error(`[check-deployment-base] 发现 ${unresolvedUrls.length} 个本地 URL 无法映射到 dist 文件：`);
      for (const item of unresolvedUrls.slice(0, MAX_REPORTED_PROBLEMS)) console.error(`  - ${item}`);
      if (unresolvedUrls.length > MAX_REPORTED_PROBLEMS) {
        console.error(`  ...另有 ${unresolvedUrls.length - MAX_REPORTED_PROBLEMS} 个未列出`);
      }
    }
    if (missingBaseUrls.length > 0) {
      console.error(`[check-deployment-base] 发现 ${missingBaseUrls.length} 个站内 URL 缺部署 base（应为 ${base} 前缀）：`);
      for (const item of missingBaseUrls.slice(0, MAX_REPORTED_PROBLEMS)) console.error(`  - ${item}`);
      if (missingBaseUrls.length > MAX_REPORTED_PROBLEMS) {
        console.error(`  ...另有 ${missingBaseUrls.length - MAX_REPORTED_PROBLEMS} 个未列出`);
      }
    }
    if (ok) console.log('[check-deployment-base] OK：无重复 base，全部本地 URL 均可解析，站内 URL 均带 base');
  }

  return { ok, base, filesScanned: files.length, urlsChecked, duplicateUrls, unresolvedUrls, missingBaseUrls };
};

const isDirectExecution = process.argv[1]
  ? pathToFileURL(process.argv[1]).href === import.meta.url
  : false;

if (isDirectExecution) {
  const result = await checkDeploymentBase();
  if (!result.ok) process.exit(1);
}
