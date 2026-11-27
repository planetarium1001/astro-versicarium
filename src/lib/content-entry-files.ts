import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { CONTENT_ROOT } from '../../site.config.mjs';
import {
  CONTENT_ORDER_FILE_NAME,
  createEmptyContentOrderDoc,
  parseContentOrderDoc,
  type ContentOrderCollection,
  type ContentOrderDoc
} from './content-order';
import { parseMarkdownFrontmatterDocument, splitMarkdownFrontmatter } from './frontmatter';
import { isRecord } from './is-record';
import { getProjectRoot } from './project-root';

export type ContentEntryFile = {
  entryId: string;
  filePath: string;
};

type CandidateFile = {
  fileName: string;
  filePath: string;
  rawFrontmatter: Record<string, unknown>;
};

const MARKDOWN_EXT_RE = /\.md$/i;
const ASSET_DIR_NAMES = new Set(['images', 'files', 'assets']);

/**
 * `_` 前缀的文件与目录是「非条目文件」（`_order.json`、`_drafts/` 之类）：
 * 它们既不是内容条目，也不应让 loader 报「根级 Markdown」。规则放在一处，
 * 后台 manifest 与公开 loader 因此不会各漏一个。
 */
const isIgnoredEntryName = (name: string): boolean => name.startsWith('_');

export const readRawFrontmatter = (source: string): Record<string, unknown> => {
  const section = splitMarkdownFrontmatter(source);
  const document = parseMarkdownFrontmatterDocument(section.frontmatterText);
  const value = document.toJS();
  return isRecord(value) ? value : {};
};

const readCandidateFiles = async (directory: string): Promise<CandidateFile[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && !isIgnoredEntryName(entry.name) && MARKDOWN_EXT_RE.test(entry.name))
    .map((entry) => entry.name);

  const candidates: CandidateFile[] = [];
  for (const fileName of files) {
    const filePath = path.join(directory, fileName);
    const source = await readFile(filePath, 'utf8');
    let rawFrontmatter: Record<string, unknown> = {};
    try {
      rawFrontmatter = readRawFrontmatter(source);
    } catch {
      // 主文件选择不应因 frontmatter 损坏而丢弃条目；后台列表会单独显示解析错误。
    }
    candidates.push({
      fileName,
      filePath,
      rawFrontmatter
    });
  }
  return candidates;
};

/**
 * 每条目目录的主 Markdown：
 * 1. `index.md`；
 * 2. 目录内唯一的 `.md`；
 * 3. 唯一一个 `entry: true`。
 * 多个候选或没有候选时报错，避免 Astro 把同目录多个 md 都当成条目。
 */
const resolveMainMarkdown = (
  projectRoot: string,
  directory: string,
  candidates: readonly CandidateFile[]
): CandidateFile => {
  const indexFile = candidates.find((candidate) => candidate.fileName.toLowerCase() === 'index.md');
  if (indexFile) return indexFile;

  if (candidates.length === 1) return candidates[0]!;

  const flagged = candidates.filter((candidate) => candidate.rawFrontmatter.entry === true);
  if (flagged.length === 1) return flagged[0]!;

  const relativeDirectory = path.relative(projectRoot, directory).replace(/\\/g, '/');
  if (flagged.length > 1) {
    throw new Error(
      `条目目录存在多个 entry: true 主文件：${relativeDirectory}（${flagged
        .map((candidate) => candidate.fileName)
        .join(', ')}）`
    );
  }
  throw new Error(
    `无法确定条目主文件：${relativeDirectory}。请提供 index.md、保留唯一 .md，或给一个文件标记 entry: true。`
  );
};

const collectEntryDirectories = async (
  root: string,
  relativeDirectory = ''
): Promise<Array<{ entryId: string; directory: string }>> => {
  const directory = relativeDirectory ? path.join(root, ...relativeDirectory.split('/')) : root;
  if (!existsSync(directory)) return [];

  const directoryEntries = await readdir(directory, { withFileTypes: true });
  const candidates = await readCandidateFiles(directory);

  if (candidates.length > 0) {
    return [{
      entryId: relativeDirectory || path.basename(root),
      directory
    }];
  }

  const results: Array<{ entryId: string; directory: string }> = [];
  for (const entry of directoryEntries) {
    if (!entry.isDirectory() || ASSET_DIR_NAMES.has(entry.name) || isIgnoredEntryName(entry.name)) continue;
    const childRelative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
    results.push(...await collectEntryDirectories(root, childRelative));
  }
  return results;
};

export const resolveCollectionEntryFiles = async (
  projectRoot: string,
  collectionRoot: string,
  fixedPageSourcePath?: string
): Promise<ContentEntryFile[]> => {
  if (fixedPageSourcePath) {
    const filePath = path.join(projectRoot, ...fixedPageSourcePath.split('/'));
    if (!existsSync(filePath)) {
      throw new Error(`固定页面源文件不存在：${fixedPageSourcePath}`);
    }
    return [{ entryId: 'index', filePath }];
  }

  if (!existsSync(collectionRoot)) return [];
  const rootFiles = await readCandidateFiles(collectionRoot);
  if (rootFiles.length > 0) {
    throw new Error(
      `内容必须放在条目目录中：${path.relative(projectRoot, collectionRoot).replace(/\\/g, '/')} 下发现根级 Markdown 文件。`
    );
  }

  const directories = await collectEntryDirectories(collectionRoot);
  const resolved: ContentEntryFile[] = [];

  for (const entry of directories) {
    const candidates = await readCandidateFiles(entry.directory);
    if (candidates.length === 0) continue;
    const main = resolveMainMarkdown(projectRoot, entry.directory, candidates);
    resolved.push({ entryId: entry.entryId, filePath: main.filePath });
  }

  return resolved;
};

export type ContentOrderDocFileRead = {
  doc: ContentOrderDoc;
  /** `missing` = 文件不存在（现状 = 日期序）；`invalid` = 文件存在但不可用（回退日期序）。 */
  status: 'ok' | 'missing' | 'invalid';
  relativePath: string;
  /** 坏文件的可读提示；`ok` / `missing` 为 null。 */
  problem: string | null;
};

/** 同一个坏文件只在进程内提示一次，避免每次列表渲染刷屏。 */
const warnedOrderDocPaths = new Set<string>();

const describeOrderDocProblem = (doc: ContentOrderDoc): string | null => {
  if (doc.issues.invalidDocument) return '内容不是合法 JSON 对象';
  if (doc.issues.unsupportedSchema !== null) {
    return `schema ${doc.issues.unsupportedSchema} 不是当前版本 ${1}`;
  }
  if (doc.issues.invalidFields.length > 0) {
    return `字段类型无效：${doc.issues.invalidFields.join('、')}`;
  }
  if (doc.issues.invalidKeys.length > 0) {
    return '存在非字符串或空键';
  }
  return null;
};

/**
 * 读取集合的顺序表 `content/<collection>/_order.json`。
 *
 * 缺失 = 现状（日期序），坏文件也回退日期序，但会给出 `problem` 并在控制台提示一次；
 * 页面、后台索引与写入侧都走这里，不各自拼路径。
 */
export const readContentOrderDocFile = async (
  collection: ContentOrderCollection,
  projectRoot: string = getProjectRoot()
): Promise<ContentOrderDocFileRead> => {
  const filePath = path.join(projectRoot, CONTENT_ROOT, collection, CONTENT_ORDER_FILE_NAME);
  const relativePath = path.relative(projectRoot, filePath).replace(/\\/g, '/');

  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch {
    return { doc: createEmptyContentOrderDoc(), status: 'missing', relativePath, problem: null };
  }

  const doc = parseContentOrderDoc(text);
  const problem = describeOrderDocProblem(doc);
  if (!problem) return { doc, status: 'ok', relativePath, problem: null };

  if (!warnedOrderDocPaths.has(filePath)) {
    warnedOrderDocPaths.add(filePath);
    console.warn(
      `[astro-whono] ${relativePath} 无法解析（${problem}）；已回退按日期排序。修好或删除该文件即可。`
    );
  }
  return { doc, status: 'invalid', relativePath, problem };
};
