import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import {
  contentSourceEntryIdToPublicEntryId,
  flattenEntryIdToSlug
} from '../../utils/slug-rules';
import { CONTENT_ROOT } from '../../../site.config.mjs';
import { resolveCollectionEntryFiles } from '../content-entry-files';
import {
  parseMarkdownFrontmatterDocument,
  splitMarkdownFrontmatter
} from '../frontmatter';
import {
  getAdminContentCollectionCapability,
  getAdminContentFixedPageCapability,
  type AdminContentCollectionKey
} from './content-collections';
import { isRecord } from '../is-record';
import { getProjectRoot } from '../project-root';

export type AdminContentEntryResolutionErrorCode = 'invalid-entry-id' | 'source-not-found';

export class AdminContentEntryResolutionError extends Error {
  readonly code: AdminContentEntryResolutionErrorCode;

  constructor(code: AdminContentEntryResolutionErrorCode, message: string) {
    super(message);
    this.name = 'AdminContentEntryResolutionError';
    this.code = code;
  }
}

type FrontmatterTextReadResult =
  | { status: 'done'; frontmatterText: string | null }
  | { status: 'none' }
  | { status: 'pending' };

export type AdminContentSourceState = {
  collection: AdminContentCollectionKey;
  entryId: string;
  publicEntryId: string;
  defaultPublicSlug: string;
  sourcePath: string;
  relativePath: string;
  revision: string;
  sourceText: string;
  bodyText: string;
  frontmatterDocument: ReturnType<typeof parseMarkdownFrontmatterDocument>;
  rawFrontmatter: Record<string, unknown>;
};

const getContentRoot = (): string => path.join(getProjectRoot(), CONTENT_ROOT);
const getCollectionRoot = (collection: AdminContentCollectionKey): string => path.join(getContentRoot(), collection);

export const toAdminContentAbsoluteProjectPath = (filePath: string): string =>
  path.isAbsolute(filePath)
    ? filePath
    : path.join(getProjectRoot(), ...filePath.replace(/\\/g, '/').split('/').filter(Boolean));

export const toAdminContentRelativeProjectPath = (filePath: string): string =>
  path.relative(getProjectRoot(), toAdminContentAbsoluteProjectPath(filePath)).replace(/\\/g, '/');

const hashSourceText = (sourceText: string): string =>
  createHash('sha1').update(sourceText).digest('hex');

const FRONTMATTER_READ_CHUNK_SIZE = 4096;
const FRONTMATTER_OPENING_MARKERS = ['---\n', '---\r\n'] as const;
const UTF8_BOM = '\uFEFF';
const CANONICAL_MARKDOWN_SOURCE_EXT_RE = /\.md$/i;
const LEGACY_MARKDOWN_SOURCE_EXT_RE = /\.(?:md|mdx)$/i;

const trimFrontmatterLineEnding = (value: string): string =>
  value.endsWith('\r') ? value.slice(0, -1) : value;

const stripUtf8Bom = (value: string): string =>
  value.startsWith(UTF8_BOM) ? value.slice(UTF8_BOM.length) : value;

const parseFrontmatterTextFromPrefix = (
  sourcePrefix: string,
  reachedEof: boolean
): FrontmatterTextReadResult => {
  // 读取边界统一剥 BOM：带 BOM 的文件否则会被判成「没有 frontmatter」，
  // 后台字段全空、列表与顺序表也拿不到日期（与 `splitMarkdownFrontmatter` 同一口径）。
  const text = stripUtf8Bom(sourcePrefix);
  const openingMarker = FRONTMATTER_OPENING_MARKERS.find((marker) => text.startsWith(marker));

  if (!openingMarker) {
    const mayStillBeOpeningMarker = FRONTMATTER_OPENING_MARKERS.some((marker) => marker.startsWith(text));
    if (!reachedEof && mayStillBeOpeningMarker) return { status: 'pending' };
    if (reachedEof && text === '---') {
      throw new Error('Markdown frontmatter 缺少关闭标记');
    }
    return { status: 'none' };
  }

  let index = openingMarker.length;

  while (index <= text.length) {
    const lineEnd = text.indexOf('\n', index);
    const sliceEnd = lineEnd === -1 ? text.length : lineEnd;
    const line = trimFrontmatterLineEnding(text.slice(index, sliceEnd));

    if (lineEnd !== -1 && (line === '---' || line === '...')) {
      return {
        status: 'done',
        frontmatterText: text.slice(openingMarker.length, index)
      };
    }

    if (lineEnd === -1) {
      if (reachedEof && (line === '---' || line === '...')) {
        return {
          status: 'done',
          frontmatterText: text.slice(openingMarker.length, index)
        };
      }
      if (reachedEof) {
        throw new Error('Markdown frontmatter 缺少关闭标记');
      }
      return { status: 'pending' };
    }

    index = lineEnd + 1;
  }

  if (reachedEof) {
    throw new Error('Markdown frontmatter 缺少关闭标记');
  }
  return { status: 'pending' };
};

const readMarkdownFrontmatterText = async (filePath: string): Promise<string | null> => {
  const file = await open(filePath, 'r');
  const decoder = new StringDecoder('utf8');
  const buffer = Buffer.alloc(FRONTMATTER_READ_CHUNK_SIZE);
  let sourcePrefix = '';

  try {
    while (true) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
      const reachedEof = bytesRead === 0;
      sourcePrefix += reachedEof ? decoder.end() : decoder.write(buffer.subarray(0, bytesRead));

      const result = parseFrontmatterTextFromPrefix(sourcePrefix, reachedEof);
      if (result.status === 'done') return result.frontmatterText;
      if (result.status === 'none') return null;
      if (reachedEof) return null;
    }
  } finally {
    await file.close();
  }
};

const parseFrontmatterRecord = (frontmatterText: string | null): Record<string, unknown> => {
  const document = parseMarkdownFrontmatterDocument(frontmatterText);
  const rawFrontmatter = document.toJS();
  return isRecord(rawFrontmatter) ? rawFrontmatter : {};
};

const normalizeEntryId = (entryId: string): string => {
  const normalized = entryId.trim().replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || normalized.includes('//')) {
    throw new AdminContentEntryResolutionError('invalid-entry-id', `不支持的 content entryId：${entryId}`);
  }

  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new AdminContentEntryResolutionError('invalid-entry-id', `不支持的 content entryId：${entryId}`);
  }

  return normalized;
};

export const getAdminContentEntrySourcePathCandidates = (
  collection: AdminContentCollectionKey,
  entryId: string
): string[] => {
  const normalizedEntryId = normalizeEntryId(entryId);
  const fixedPage = getAdminContentFixedPageCapability(collection);
  if (fixedPage) {
    if (normalizedEntryId !== fixedPage.entryId) {
      throw new AdminContentEntryResolutionError(
        'invalid-entry-id',
        `${collection} 仅支持固定源文件：${fixedPage.sourcePath}`
      );
    }
    return [toAdminContentAbsoluteProjectPath(fixedPage.sourcePath)];
  }

  const basePath = path.join(getContentRoot(), collection, ...normalizedEntryId.split('/'));
  return CANONICAL_MARKDOWN_SOURCE_EXT_RE.test(normalizedEntryId)
    ? [basePath]
    : [path.join(basePath, 'index.md')];
};

export const resolveAdminContentEntrySourcePath = (
  collection: AdminContentCollectionKey,
  entryId: string
): string => {
  const normalizedEntryId = normalizeEntryId(entryId);
  const candidates = getAdminContentEntrySourcePathCandidates(collection, normalizedEntryId);
  const fixedPage = getAdminContentFixedPageCapability(collection);
  const resolved = candidates.find((candidate) => existsSync(candidate));

  if (fixedPage) {
    if (resolved) return resolved;
    throw new AdminContentEntryResolutionError(
      'source-not-found',
      `${collection} 固定源文件不存在：${fixedPage.sourcePath}`
    );
  }

  if (!resolved) {
    throw new AdminContentEntryResolutionError(
      'source-not-found',
      `未找到 content 源文件：${collection}/${normalizedEntryId}`
    );
  }

  return resolved;
};

export const resolveAdminContentEntryLegacySourcePath = (
  collection: AdminContentCollectionKey,
  entryId: string
): string => {
  const normalizedEntryId = normalizeEntryId(entryId);
  if (getAdminContentFixedPageCapability(collection)) {
    return resolveAdminContentEntrySourcePath(collection, normalizedEntryId);
  }

  const basePath = path.join(getContentRoot(), collection, ...normalizedEntryId.split('/'));
  const candidates = LEGACY_MARKDOWN_SOURCE_EXT_RE.test(normalizedEntryId)
    ? [basePath]
    : [`${basePath}.md`, path.join(basePath, 'index.md'), `${basePath}.mdx`, path.join(basePath, 'index.mdx')];
  const resolved = candidates.find((candidate) => existsSync(candidate));
  if (!resolved) {
    throw new AdminContentEntryResolutionError(
      'source-not-found',
      `未找到 content 源文件：${collection}/${normalizedEntryId}`
    );
  }

  return resolved;
};

export const resolveAdminContentEntryIdFromSourcePath = (
  collection: AdminContentCollectionKey,
  filePath: string
): string => {
  const absoluteFilePath = toAdminContentAbsoluteProjectPath(filePath);
  const relative = path.relative(getCollectionRoot(collection), absoluteFilePath).replace(/\\/g, '/');
  if (relative.startsWith('../') || relative === '..' || path.isAbsolute(relative)) {
    throw new AdminContentEntryResolutionError(
      'invalid-entry-id',
      `content 源文件不在 ${collection} 集合目录下：${toAdminContentRelativeProjectPath(absoluteFilePath)}`
    );
  }
  if (relative.endsWith('/index.md')) {
    return relative.slice(0, -'/index.md'.length);
  }
  if (relative.endsWith('/index.mdx')) {
    return relative.slice(0, -'/index.mdx'.length);
  }
  return relative.replace(/\.(md|mdx)$/i, '');
};

/**
 * 集合源文件清单读取失败。
 *
 * `listAdminCollectionSourceFiles` 曾经 `catch { return [] }`：只要集合里出现
 * 「根级 Markdown / 同目录多个候选主文件 / 文件读失败」这类状态，后台条目清单就静默变成
 * 0 条，顺序表按空集合重算 revision，客户端提交空顺序恰好通过校验 → `_order.json`
 * 被覆盖成 `pinned: [], order: []`（置顶与手排全丢，且没有任何错误提示）。
 *
 * 现在错误原样抛给调用方：顺序写入在读到清单前就失败（不写盘），页面/接口得到可见错误。
 */
export class AdminContentCollectionSourceListError extends Error {
  readonly collection: AdminContentCollectionKey;

  constructor(collection: AdminContentCollectionKey, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AdminContentCollectionSourceListError';
    this.collection = collection;
  }
}

const describeUnknownError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const listAdminCollectionSourceFiles = async (
  collection: AdminContentCollectionKey
): Promise<string[]> => {
  const root = getCollectionRoot(collection);
  if (!existsSync(root)) return [];

  const fixedPage = getAdminContentFixedPageCapability(collection);
  try {
    const files = await resolveCollectionEntryFiles(
      getProjectRoot(),
      root,
      fixedPage?.sourcePath
    );
    return files.map((file) => file.filePath);
  } catch (error) {
    throw new AdminContentCollectionSourceListError(
      collection,
      `无法读取 ${collection} 集合的条目清单（${toAdminContentRelativeProjectPath(root)}）：`
      + `${describeUnknownError(error)}。`
      + '后台不会把「读取失败」当成「空集合」，请先修复该集合目录再继续。',
      { cause: error }
    );
  }
};

export const readAdminSourceFrontmatterRecord = async (
  filePath: string
): Promise<Record<string, unknown>> => {
  const frontmatterText = await readMarkdownFrontmatterText(filePath);
  return parseFrontmatterRecord(frontmatterText);
};

const resolveDefaultPublicEntryId = (sourceEntryId: string): string => {
  const publicEntryId = contentSourceEntryIdToPublicEntryId(sourceEntryId);
  return publicEntryId || sourceEntryId;
};

export const loadAdminContentSourceState = async (
  collection: AdminContentCollectionKey,
  entryId: string
): Promise<AdminContentSourceState> => {
  const sourcePath = resolveAdminContentEntrySourcePath(collection, entryId);
  // 以实际源文件路径回算 entryId，避免把公开 id 当作磁盘文件名使用。
  const sourceEntryId = resolveAdminContentEntryIdFromSourcePath(collection, sourcePath);
  const publicEntryId = resolveDefaultPublicEntryId(sourceEntryId);
  const sourceText = await readFile(sourcePath, 'utf8');
  const section = splitMarkdownFrontmatter(sourceText);
  const frontmatterDocument = parseMarkdownFrontmatterDocument(section.frontmatterText);
  const rawFrontmatter = frontmatterDocument.toJS();

  return {
    collection,
    entryId: sourceEntryId,
    publicEntryId,
    defaultPublicSlug: flattenEntryIdToSlug(publicEntryId),
    sourcePath,
    relativePath: toAdminContentRelativeProjectPath(sourcePath),
    revision: hashSourceText(sourceText),
    sourceText,
    bodyText: section.bodyText,
    frontmatterDocument,
    rawFrontmatter: isRecord(rawFrontmatter) ? rawFrontmatter : {}
  };
};

export const getAdminContentReadOnlyReason = (collection: AdminContentCollectionKey): string | null =>
  getAdminContentCollectionCapability(collection).readonlyReason;
