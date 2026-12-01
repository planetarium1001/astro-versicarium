import { existsSync, readdirSync, readFileSync, copyFileSync, mkdirSync, createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTENT_ROOT } from '../../site.config.mjs';
import {
  CONTENT_ASSET_URL_PREFIX,
  isAttachmentAssetPath,
  resolveContentAssetReference,
  stripBasePath
} from '../lib/content-asset-paths.mjs';
import { getProjectRoot } from '../lib/project-root.ts';
import { readRawFrontmatter } from '../lib/content-entry-files.ts';

const ASSET_DIR_NAMES = new Set(['images', 'files', 'assets']);
const MARKDOWN_EXT_RE = /\.md$/i;
const MIME_TYPES = {
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
};

const getContentRoot = () => path.join(getProjectRoot(), CONTENT_ROOT);

const hasEntryMarker = (source) => /^---[\s\S]*?\bentry\s*:\s*true\b[\s\S]*?\n---/m.test(source);

const stripCodeFences = (source) =>
  source
    .replace(/^([ \t]*)(```|~~~)[\s\S]*?^\1\2[^\n]*$/gm, '')
    .replace(/`[^`\n]*`/g, '');

const MARKDOWN_LINK_RE = /(!?)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const HTML_LINK_RE = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;

/**
 * 主 Markdown 是否声明 `draft: true`。
 *
 * 构建期附件复制必须和页面/JSON/RSS 走同一个草稿闸门（`src/lib/content.ts` 的 `getPublished`）：
 * 草稿条目不出页面，但它引用的 PDF/zip 会经 `dist/content-assets/**` 被直接下载。
 * 用 `readRawFrontmatter` 而不是正则，原因与内容加载器一致：注释、引号、嵌套结构都交给 YAML。
 * frontmatter 解析失败时不当作草稿（该条目随后会在 schema 校验里让构建失败）。
 */
const isDraftEntrySource = (sourceFilePath) => {
  try {
    return readRawFrontmatter(readFileSync(sourceFilePath, 'utf8')).draft === true;
  } catch {
    return false;
  }
};

/**
 * 收集构建期需要复制的附件绝对路径。
 *
 * - 只扫描每个条目的主 Markdown（与 `content-entry-files.ts` 同一套主文件选择口径）；
 * - `includeDraft` 缺省 `false`：构建期（本函数的唯一调用方是 `astro:build:done`）跳过
 *   `draft: true` 条目的全部附件；dev 的 `/content-assets/` 中间件按需读盘，不走这里，保持现状。
 */
export const collectContentAttachmentPaths = ({ includeDraft = false } = {}) => {
  const contentRoot = getContentRoot();
  /** @type {Set<string>} */
  const paths = new Set();
  if (!existsSync(contentRoot)) return paths;

  const collections = readdirSync(contentRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map((entry) => path.join(contentRoot, entry.name));

  for (const collectionRoot of collections) {
    const markdownFiles = collectMainMarkdownFilesSync(collectionRoot);
    for (const sourceFilePath of markdownFiles) {
      if (!includeDraft && isDraftEntrySource(sourceFilePath)) continue;
      const source = stripCodeFences(readFileSync(sourceFilePath, 'utf8'));
      const references = [];
      for (const match of source.matchAll(MARKDOWN_LINK_RE)) {
        if (match[1] === '!') continue;
        references.push(match[3]);
      }
      for (const match of source.matchAll(HTML_LINK_RE)) {
        references.push(match[1]);
      }

      for (const reference of references) {
        const resolved = resolveContentAssetReference({
          reference,
          sourceFilePath,
          projectRoot: getProjectRoot(),
          contentRoot
        });
        if (!resolved || resolved.kind !== 'local') continue;
        if (!isAttachmentAssetPath(resolved.absolutePath)) continue;
        paths.add(resolved.absolutePath);
      }
    }
  }

  return paths;
};

// collectMainMarkdownFiles 的同步版本，供构建期扫描使用。
const collectMainMarkdownFilesSync = (directory, files = []) => {
  if (!existsSync(directory)) return files;
  const entries = readdirSync(directory, { withFileTypes: true });
  const markdownFiles = entries
    .filter((entry) => entry.isFile() && MARKDOWN_EXT_RE.test(entry.name))
    .map((entry) => path.join(directory, entry.name));

  if (markdownFiles.length > 0) {
    const indexFile = markdownFiles.find((file) => path.basename(file).toLowerCase() === 'index.md');
    if (indexFile) {
      files.push(indexFile);
    } else if (markdownFiles.length === 1) {
      files.push(markdownFiles[0]);
    } else {
      const marked = markdownFiles.filter((file) => hasEntryMarker(readFileSync(file, 'utf8')));
      if (marked.length === 1) files.push(marked[0]);
    }
    return files;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || ASSET_DIR_NAMES.has(entry.name)) continue;
    collectMainMarkdownFilesSync(path.join(directory, entry.name), files);
  }
  return files;
};

const copyReferencedAttachments = (distDirectory, logger) => {
  const contentRoot = getContentRoot();
  let copied = 0;
  for (const absolutePath of collectContentAttachmentPaths()) {
    const relativePath = path.relative(contentRoot, absolutePath).replace(/\\/g, '/');
    const targetPath = path.join(distDirectory, 'content-assets', ...relativePath.split('/'));
    try {
      mkdirSync(path.dirname(targetPath), { recursive: true });
      copyFileSync(absolutePath, targetPath);
      copied += 1;
    } catch (error) {
      logger.warn(`failed to copy content attachment ${relativePath}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (copied > 0) logger.info(`copied ${copied} referenced content attachment(s)`);
};

const createDevMiddleware = (base) => ({
  name: 'astro-whono:content-assets-dev',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = stripBasePath(url.pathname, base);
      if (!pathname.startsWith(CONTENT_ASSET_URL_PREFIX)) return next();

      const relativePath = decodeURIComponent(pathname.slice(CONTENT_ASSET_URL_PREFIX.length));
      const segments = relativePath.split('/').filter(Boolean);
      if (segments.some((segment) => segment === '.' || segment === '..')) {
        res.statusCode = 400;
        res.end('Invalid content asset path');
        return;
      }

      const absolutePath = path.join(getContentRoot(), ...segments);
      if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
        res.statusCode = 404;
        res.end('Content asset not found');
        return;
      }

      res.setHeader('Content-Type', MIME_TYPES[path.extname(absolutePath).toLowerCase()] ?? 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-cache');
      if (req.method === 'HEAD') {
        res.statusCode = 200;
        res.end();
        return;
      }
      createReadStream(absolutePath).pipe(res);
    });
  }
});

export const contentAssets = () => ({
  name: 'astro-whono:content-assets',
  hooks: {
    'astro:config:setup': ({ updateConfig, config }) => {
      updateConfig({
        vite: {
          plugins: [createDevMiddleware(config.base)]
        }
      });
    },
    'astro:build:done': ({ dir, logger }) => {
      copyReferencedAttachments(fileURLToPath(dir), logger);
    }
  }
});
