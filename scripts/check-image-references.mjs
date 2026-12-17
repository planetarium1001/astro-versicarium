#!/usr/bin/env node
/**
 * check-image-references：全站图片引用完整性校验，覆盖 Markdown `![]()`、HTML `src=`、
 * `<source srcset>` 与 frontmatter / 设置文件里的图片字段；跳过外链、`data:` 与模板表达式。
 * 用法：`node ./scripts/check-image-references.mjs`
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseFrontmatter } from '@astrojs/markdown-remark';
import { collectSourceFiles } from './collect-source-files.mjs';
import { CONTENT_ROOT } from '../site.config.mjs';

const ROOT = process.cwd();

const SOURCE_DIRS = [
  { dir: CONTENT_ROOT, exts: ['.md'] },
  { dir: 'src/test-fixtures', exts: ['.md'] },
  { dir: 'src/data/settings', exts: ['.json'] },
  { dir: 'src/pages', exts: ['.astro'] },
  { dir: 'src/components', exts: ['.astro'] },
  { dir: 'src/layouts', exts: ['.astro'] }
];

const SOURCE_FILES = ['site.config.mjs'];

const MARKDOWN_IMAGE_RE = /!\[[^\]]*]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
// Markdown `:::friend` 容器指令属性块（跳过纯文本展示的 `::site-info`）。
const DIRECTIVE_ATTR_BLOCK_RE = /:::friend\{([^}\n]+)\}/g;
const DIRECTIVE_IMAGE_ATTR_RE = /\bavatar\s*=\s*(?:"([^"]*\.[A-Za-z0-9]+)"|'([^']*\.[A-Za-z0-9]+)')/g;
// mjs 里的图片键（支持可选键引号）。
const MJS_IMAGE_KEY_RE =
  /["']?\b(?:avatar|authorAvatar|heroImageSrc|cover|icon|src)\b["']?\s*:\s*["']([^"']+)["']/g;
const HTML_SRC_RE = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
const SOURCE_SRCSET_RE = /<source\b[^>]*\bsrcset\s*=\s*["']([^"']+)["']/gi;

const JSON_IMAGE_KEYS = new Set(['avatar', 'authorAvatar', 'heroImageSrc', 'cover', 'icon']);
const FAVICON_IMAGE_KEYS = new Set(['svg', 'png', 'appleTouchIcon']);

const collectJsonImageRefs = (node, out, parentKey = null) => {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonImageRefs(item, out, parentKey);
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) continue;
      if (JSON_IMAGE_KEYS.has(key) || (parentKey === 'favicon' && FAVICON_IMAGE_KEYS.has(key))) {
        out.push({ value: trimmed, base: 'public-relative' });
      }
    } else if (value && typeof value === 'object') {
      collectJsonImageRefs(value, out, key);
    }
  }
};

const collectMarkdownFrontmatterImageRefs = (frontmatter, out) => {
  if (!frontmatter || typeof frontmatter !== 'object') return;
  for (const key of ['ogImage', 'image', 'icon', 'cover']) {
    const value = frontmatter[key];
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (!trimmed || (key === 'ogImage' && trimmed === 'none')) continue;
    out.push({ value: trimmed, base: 'source-relative' });
  }
  for (const key of ['avatar', 'heroImageSrc']) {
    const value = frontmatter[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    out.push({ value: value.trim(), base: 'public-relative' });
  }
  if (Array.isArray(frontmatter.images)) {
    for (const item of frontmatter.images) {
      if (item && typeof item === 'object' && typeof item.src === 'string' && item.src.trim()) {
        out.push({ value: item.src.trim(), base: 'source-relative' });
      }
    }
  }
  if (
    frontmatter.author &&
    typeof frontmatter.author === 'object' &&
    typeof frontmatter.author.avatar === 'string' &&
    frontmatter.author.avatar.trim()
  ) {
    out.push({ value: frontmatter.author.avatar.trim(), base: 'public-relative' });
  }
};

const isRemote = (value) =>
  /^[A-Za-z][A-Za-z\d+.-]*:/.test(value) || value.startsWith('//');

const isTemplateExpression = (value) => value.includes('${') || value.includes('{');

const stripDecorations = (value) => {
  let out = value.trim();
  // Markdown 标题：![alt](url "title")
  out = out.replace(/\s+"[^"]*"$/, '').trim();
  out = out.replace(/^<|>$/g, '').replace(/^["']|["']$/g, '').trim();
  return (out.split(/[?#]/, 1)[0] ?? '').trim();
};

const parseSrcset = (srcset) =>
  srcset
    .split(',')
    .map((candidate) => stripDecorations(candidate.trim().split(/\s+/, 1)[0] ?? ''))
    .filter(Boolean);

// base = 'source-relative'：Markdown / HTML 里的相对路径，按所在文件目录解析。
// base = 'public-relative'：frontmatter 的 images[].src 等字段，schema 要求去掉 public/ 前缀的相对路径。
const toAbsolutePath = (rawValue, filePath, base) => {
  const value = stripDecorations(rawValue);
  if (!value || isRemote(value) || isTemplateExpression(value)) return null;

  if (value.startsWith('/')) {
    return path.join(ROOT, 'public', value.replace(/^\/+/, ''));
  }
  if (value.startsWith('public/')) {
    return path.join(ROOT, value);
  }
  if (base === 'public-relative') {
    return path.join(ROOT, 'public', value);
  }
  return path.resolve(path.dirname(filePath), value);
};

const collectFiles = () =>
  collectSourceFiles(ROOT, { dirs: SOURCE_DIRS, files: SOURCE_FILES });

// 去掉代码围栏与行内代码。
const stripCodeFences = (text) =>
  text
    .replace(/^([ \t]*)(```|~~~)[\s\S]*?^\1\2[^\n]*$/gm, '')
    .replace(/`[^`\n]*`/g, '');

const collectReferences = async (filePath) => {
  const rawText = await readFile(filePath, 'utf8');
  const extension = path.extname(filePath);
  const raw = [];
  let text = rawText;

  if (extension === '.md') {
    const parsed = parseFrontmatter(rawText);
    collectMarkdownFrontmatterImageRefs(parsed.frontmatter, raw);
    text = stripCodeFences(parsed.content ?? '');
  }

  for (const match of text.matchAll(MARKDOWN_IMAGE_RE)) raw.push({ value: match[1], base: 'source-relative' });
  for (const match of text.matchAll(HTML_SRC_RE)) raw.push({ value: match[1], base: 'source-relative' });
  for (const match of text.matchAll(SOURCE_SRCSET_RE)) {
    for (const candidate of parseSrcset(match[1])) raw.push({ value: candidate, base: 'source-relative' });
  }
  for (const block of text.matchAll(DIRECTIVE_ATTR_BLOCK_RE)) {
    for (const match of block[1].matchAll(DIRECTIVE_IMAGE_ATTR_RE)) {
      const attrValue = match[1] ?? match[2];
      if (attrValue) raw.push({ value: attrValue, base: 'public-relative' });
    }
  }
  if (extension === '.json') {
    collectJsonImageRefs(JSON.parse(rawText), raw);
  }
  if (extension === '.mjs') {
    for (const match of text.matchAll(MJS_IMAGE_KEY_RE)) {
      raw.push({ value: match[1], base: 'public-relative' });
    }
  }

  const references = [];
  for (const { value, base } of raw) {
    const absolutePath = toAbsolutePath(value, filePath, base);
    if (!absolutePath) continue;
    references.push({
      value: stripDecorations(value),
      absolutePath,
      relativeToRoot: path.relative(ROOT, absolutePath).replace(/\\/g, '/')
    });
  }
  return references;
};

const main = async () => {
  const files = await collectFiles();
  const problems = [];
  let checked = 0;

  for (const filePath of files) {
    const references = await collectReferences(filePath);
    for (const reference of references) {
      checked += 1;
      if (existsSync(reference.absolutePath)) continue;
      problems.push(
        `${path.relative(ROOT, filePath)} → ${reference.value}（解析为 ${reference.relativeToRoot}，不存在）`
      );
    }
  }

  if (problems.length > 0) {
    console.error('[check-image-references] 存在无法解析的本地图片引用：');
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(`\n共检查 ${checked} 处引用，${problems.length} 处失效。`);
    process.exit(1);
  }

  console.log(`[check-image-references] OK（${files.length} 个文件 / ${checked} 处引用全部可达）`);
};

await main();
