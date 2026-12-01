import { existsSync } from 'node:fs';
import { readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { CONTENT_ROOT } from '../../../site.config.mjs';
import { getProjectRoot } from '../project-root';
import { persistAdminFileTransaction } from './admin-api';
import { withAdminContentWriteLock } from './content-write-lock';
import {
  toAdminContentAbsoluteProjectPath,
  toAdminContentRelativeProjectPath
} from './content-entry-source';
import { isSystemMetadataMediaPath } from './media-index/types';

/**
 * 媒体批量操作：重命名 / 删除 / 移动。
 * 所有路径都必须落在 content/ 或 public/images/ 内；不处理 Markdown 主文件，
 * 避免误删条目。重命名/移动后会同步改写 content/ 里的引用。
 *
 * 引用改写按「来源条目作用域」收敛：裸相对写法（`images/x.png`、`./images/x.png`）
 * 只在解析结果正好是被改名文件的位置改写；解析到其它条目的同名文件时跳过，
 * 并在结果 `skippedReferences` 里回报（其它条目只接受完整
 * `content/<collection>/<entry>/...` 前缀命中）。裸相对写法不按子串替换，
 * 落在更长路径里的片段（例如别的条目完整路径里的 `images/x.png`）不会被误改。
 *
 * 批量在内容写锁内串行（与内容保存共用同一把锁），每个条目的「改名 + 引用改写」
 * 用文件事务落盘：引用文件先写临时文件、失败回滚，改名失败也会把媒体文件改回原名，
 * 不再裸 `writeFile` 覆盖 content/**。
 */

export type AdminMediaBatchAction = 'rename' | 'delete' | 'move';

export type AdminMediaBatchItemInput = {
  path: string;
  name?: string;
  to?: string;
};

/** 因为解析到其它条目（或其它文件）而按作用域跳过的引用命中。 */
export type AdminMediaBatchReferenceSkip = {
  /** 项目相对路径（posix 分隔符）。 */
  file: string;
  count: number;
};

export type AdminMediaBatchItemResult = {
  path: string;
  action: AdminMediaBatchAction;
  ok: boolean;
  to?: string;
  error?: string;
  /** 命中其它条目自己的同名文件，因此没有改写的裸相对引用。 */
  skippedReferences?: AdminMediaBatchReferenceSkip[];
};

export type AdminMediaBatchResult = {
  ok: boolean;
  action: AdminMediaBatchAction;
  results: AdminMediaBatchItemResult[];
  okCount: number;
  failedCount: number;
};

export class AdminMediaBatchError extends Error {
  readonly status: number;

  readonly code: string;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'AdminMediaBatchError';
    this.code = code;
    this.status = status;
  }
}

const MARKDOWN_EXT_RE = /\.(?:md|mdx)$/i;
/** 规范化并校验媒体路径；只允许 content/ 或 public/images/ 下的文件。 */
export const normalizeAdminMediaPath = (value: string): string => {
  const normalized = (value ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');

  if (
    !normalized
    || normalized.startsWith('/')
    || !/^(?:content|public\/images)\//.test(normalized)
  ) {
    throw new AdminMediaBatchError(
      'invalid-path',
      400,
      `只能操作 content/ 或 public/images/ 下的文件：${value}`
    );
  }

  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new AdminMediaBatchError('invalid-path', 400, `不支持的媒体路径：${value}`);
  }
  if (CONTENT_ROOT && normalized.startsWith(`${CONTENT_ROOT}/`) && MARKDOWN_EXT_RE.test(normalized)) {
    throw new AdminMediaBatchError('invalid-path', 400, '批量操作不允许修改 Markdown 主文件');
  }
  if (isSystemMetadataMediaPath(normalized)) {
    throw new AdminMediaBatchError(
      'system-metadata',
      400,
      `系统元数据文件不允许批量操作：${normalized}`
    );
  }

  const absolutePath = path.join(getProjectRoot(), ...segments);
  const projectRoot = path.resolve(getProjectRoot());
  if (absolutePath !== projectRoot && !absolutePath.startsWith(`${projectRoot}${path.sep}`)) {
    throw new AdminMediaBatchError('invalid-path', 400, `媒体路径越界：${value}`);
  }
  return normalized;
};

const assertExistingFile = async (relativePath: string): Promise<void> => {
  const absolutePath = toAdminContentAbsoluteProjectPath(relativePath);
  if (!existsSync(absolutePath)) {
    throw new AdminMediaBatchError('not-found', 404, `文件不存在：${relativePath}`);
  }
  const fileStat = await stat(absolutePath);
  if (!fileStat.isFile()) {
    throw new AdminMediaBatchError('not-a-file', 400, `目标不是文件：${relativePath}`);
  }
};

const sanitizeTargetName = (value: string, currentFileName: string): string => {
  const trimmed = (value ?? '').normalize('NFKC').trim();
  if (!trimmed) {
    throw new AdminMediaBatchError('invalid-target', 400, '新文件名不能为空');
  }
  if (/[/\\]/.test(trimmed) || trimmed === '.' || trimmed === '..' || trimmed.startsWith('.')) {
    throw new AdminMediaBatchError('invalid-target', 400, '新文件名不能包含路径分隔符或以 . 开头');
  }
  if (/[<>:"|?*\u0000-\u001f]/.test(trimmed)) {
    throw new AdminMediaBatchError('invalid-target', 400, '新文件名不能包含 < > : " | ? * 等字符');
  }

  const currentExtension = path.extname(currentFileName).toLowerCase();
  const nextExtension = path.extname(trimmed).toLowerCase();
  if (!nextExtension) return `${trimmed}${currentExtension}`;
  if (nextExtension !== currentExtension) {
    throw new AdminMediaBatchError(
      'invalid-target',
      400,
      `扩展名必须保持不变（${currentExtension || '无扩展名'}）`
    );
  }
  return trimmed;
};

const normalizeTargetDirectory = (value: string): string => {
  const normalized = (value ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (!normalized || !/^(?:content|public\/images)(?:\/|$)/.test(normalized)) {
    throw new AdminMediaBatchError(
      'invalid-target',
      400,
      '移动目标必须是 content/ 或 public/images/ 下的目录'
    );
  }
  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new AdminMediaBatchError('invalid-target', 400, `不支持的移动目标目录：${value}`);
  }
  const absoluteTarget = path.join(getProjectRoot(), ...segments);
  const projectRoot = path.resolve(getProjectRoot());
  if (absoluteTarget !== projectRoot && !absoluteTarget.startsWith(`${projectRoot}${path.sep}`)) {
    throw new AdminMediaBatchError('invalid-target', 400, `移动目标越界：${value}`);
  }
  return normalized;
};

const assertTargetDirectory = async (relativePath: string): Promise<void> => {
  const absolutePath = toAdminContentAbsoluteProjectPath(relativePath);
  if (!existsSync(absolutePath)) {
    throw new AdminMediaBatchError('target-not-found', 404, `目标目录不存在：${relativePath}`);
  }
  const targetStat = await stat(absolutePath);
  if (!targetStat.isDirectory()) {
    throw new AdminMediaBatchError('target-not-directory', 400, `目标不是目录：${relativePath}`);
  }
};

type AdminMediaReferenceRule = {
  pattern: string;
  next: string;
};

type AdminMediaReferenceRules = {
  /** 完整路径写法：在任何 content Markdown 里都无歧义，可以直接改写。 */
  global: AdminMediaReferenceRule[];
  /** 裸相对写法：只有解析结果正好是被改名文件时才改写。 */
  scoped: AdminMediaReferenceRule[];
  /** 公网相对写法 `images/...`：被条目内同名文件遮蔽时不改写。 */
  shadowed: AdminMediaReferenceRule[];
};

type AdminMediaRewritePlan = {
  changes: Array<{ filePath: string; content: string }>;
  skipped: AdminMediaBatchReferenceSkip[];
};

/** 匹配点前后仍是路径片段时，说明命中的是更长路径的一部分（不能按子串改写）。 */
const PATH_TAIL_RE = /[A-Za-z0-9_\-./\\]/;
const PATH_HEAD_RE = /[A-Za-z0-9_/\-\\]/;

const isStandaloneMatch = (source: string, index: number, length: number): boolean => {
  const before = index > 0 ? source[index - 1] : undefined;
  if (before !== undefined && PATH_TAIL_RE.test(before)) return false;
  const after = source[index + length];
  return after === undefined || !PATH_HEAD_RE.test(after);
};

const collectStandaloneMatches = (source: string, pattern: string): number[] => {
  if (!pattern) return [];
  const matches: number[] = [];
  let index = source.indexOf(pattern);
  while (index !== -1) {
    if (isStandaloneMatch(source, index, pattern.length)) matches.push(index);
    index = source.indexOf(pattern, index + pattern.length);
  }
  return matches;
};

/** 只改写「独立出现」的引用：落在更长路径或更长文件名里的片段保持原样。 */
const replaceStandaloneMatches = (
  source: string,
  pattern: string,
  next: string
): { text: string; count: number } => {
  const matches = collectStandaloneMatches(source, pattern);
  if (matches.length === 0 || pattern === next) return { text: source, count: 0 };

  const chunks: string[] = [];
  let cursor = 0;
  for (const index of matches) {
    chunks.push(source.slice(cursor, index), next);
    cursor = index + pattern.length;
  }
  chunks.push(source.slice(cursor));
  return { text: chunks.join(''), count: matches.length };
};

const applyReferenceRules = (
  source: string,
  rules: readonly AdminMediaReferenceRule[]
): { text: string; count: number } => {
  let text = source;
  let count = 0;
  for (const rule of rules) {
    const applied = replaceStandaloneMatches(text, rule.pattern, rule.next);
    text = applied.text;
    count += applied.count;
  }
  return { text, count };
};

const sortByPatternLength = (
  rules: AdminMediaReferenceRule[]
): AdminMediaReferenceRule[] =>
  rules
    .filter((rule) => rule.pattern && rule.pattern !== rule.next)
    .sort((left, right) => right.pattern.length - left.pattern.length);

const toDotRelative = (relativePath: string, dotPrefixed: boolean): string =>
  dotPrefixed && !relativePath.startsWith('../') ? `./${relativePath}` : relativePath;

const buildReferenceRules = (
  from: string,
  to: string,
  fromEntryRoot: string | null
): AdminMediaReferenceRules => {
  const globalRules: AdminMediaReferenceRule[] = [
    { pattern: from, next: to },
    { pattern: `/${from}`, next: `/${to}` }
  ];
  const scopedRules: AdminMediaReferenceRule[] = [];
  const shadowedRules: AdminMediaReferenceRule[] = [];

  if (from.startsWith('public/') && to.startsWith('public/')) {
    const fromWebPath = `/${from.slice('public/'.length)}`;
    const toWebPath = `/${to.slice('public/'.length)}`;
    globalRules.push({ pattern: fromWebPath, next: toWebPath });
    // `images/...` 在 Markdown 里按所在目录解析，另一条目自己的同名文件优先；
    // 只有解析不到任何本地文件时才当成公网图片引用改写。`./images/...` 同理。
    const fromWebRelative = fromWebPath.slice(1);
    const toWebRelative = toWebPath.slice(1);
    shadowedRules.push({ pattern: fromWebRelative, next: toWebRelative });
    shadowedRules.push({ pattern: `./${fromWebRelative}`, next: `./${toWebRelative}` });
  }

  // 只有目标也在 content/ 里时，「相对条目目录」的写法才有意义；
  // content → public 这类跨类移动不改裸相对引用（完整路径仍然会改）。
  if (fromEntryRoot && to.startsWith(`${CONTENT_ROOT}/`)) {
    const relativeFrom = from.slice(fromEntryRoot.length + 1);
    const relativeTo = path.posix.relative(fromEntryRoot, to);
    if (relativeFrom && relativeTo) {
      scopedRules.push({ pattern: relativeFrom, next: toDotRelative(relativeTo, false) });
      scopedRules.push({ pattern: `./${relativeFrom}`, next: toDotRelative(relativeTo, true) });
    }
  }

  return {
    global: sortByPatternLength(globalRules),
    scoped: sortByPatternLength(scopedRules),
    // 影子规则按最长优先，避免 `images/a.png` 抢在 `images/sub/a.png` 前面命中。
    shadowed: shadowedRules
      .filter((rule) => rule.pattern && rule.pattern !== rule.next)
      .sort((left, right) => right.pattern.length - left.pattern.length)
  };
};

const collectContentMarkdownFiles = async (): Promise<string[]> => {
  const contentRoot = path.join(getProjectRoot(), CONTENT_ROOT);
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    if (!existsSync(directory)) return;
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile() && MARKDOWN_EXT_RE.test(entry.name)) {
        files.push(fullPath);
      }
    }
  };
  await visit(contentRoot);
  return files.sort();
};

const findContentEntryRoot = async (relativePath: string): Promise<string | null> => {
  if (!relativePath.startsWith(`${CONTENT_ROOT}/`)) return null;
  let directory = path.posix.dirname(relativePath);
  while (directory.startsWith(`${CONTENT_ROOT}/`) && directory !== CONTENT_ROOT) {
    try {
      const entries = await readdir(toAdminContentAbsoluteProjectPath(directory), { withFileTypes: true });
      if (entries.some((entry) => entry.isFile() && MARKDOWN_EXT_RE.test(entry.name))) {
        return directory;
      }
    } catch {
      // 目录已不存在时继续向上找。
    }
    const parent = path.posix.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return null;
};

/**
 * 读出全部 content Markdown，算出「哪些文件要改成什么」。
 * 这里只做读与计算：真正落盘交给事务，失败时可以整体回滚。
 */
const planReferenceRewrite = async (from: string, to: string): Promise<AdminMediaRewritePlan> => {
  const fromEntryRoot = await findContentEntryRoot(from);
  const rules = buildReferenceRules(from, to, fromEntryRoot);
  const plan: AdminMediaRewritePlan = { changes: [], skipped: [] };
  if (rules.global.length === 0 && rules.scoped.length === 0 && rules.shadowed.length === 0) {
    return plan;
  }

  for (const filePath of await collectContentMarkdownFiles()) {
    const relativePath = toAdminContentRelativeProjectPath(filePath);
    const fileDirectory = path.posix.dirname(relativePath);
    const source = await readFile(filePath, 'utf8');

    const globalApplied = applyReferenceRules(source, rules.global);
    let text = globalApplied.text;
    let replaced = globalApplied.count;
    let skipped = 0;

    for (const rule of rules.scoped) {
      const matches = collectStandaloneMatches(text, rule.pattern);
      if (matches.length === 0) continue;
      // 裸相对写法按所在目录解析：只有正好解析回被改名文件时才算它的引用；
      // 解析到别的条目/别的文件时不能动，记成 skipped 回报给界面。
      const resolved = path.posix.normalize(path.posix.join(fileDirectory, rule.pattern));
      if (resolved !== from) {
        skipped += matches.length;
        continue;
      }
      const applied = replaceStandaloneMatches(text, rule.pattern, rule.next);
      text = applied.text;
      replaced += applied.count;
    }

    for (const rule of rules.shadowed) {
      const matches = collectStandaloneMatches(text, rule.pattern);
      if (matches.length === 0) continue;
      const resolved = path.resolve(path.dirname(filePath), rule.pattern);
      if (existsSync(resolved)) {
        skipped += matches.length;
        continue;
      }
      const applied = replaceStandaloneMatches(text, rule.pattern, rule.next);
      text = applied.text;
      replaced += applied.count;
    }

    if (replaced > 0) plan.changes.push({ filePath, content: text });
    if (skipped > 0) plan.skipped.push({ file: relativePath, count: skipped });
  }

  return plan;
};

/** 改名 + 引用改写：任一引用文件写失败都回滚，媒体文件改回原名后抛错。 */
const renameWithReferenceRewrite = async (
  sourcePath: string,
  targetPath: string,
  action: AdminMediaBatchAction
): Promise<AdminMediaBatchItemResult> => {
  const plan = await planReferenceRewrite(sourcePath, targetPath);
  const sourceAbsolute = toAdminContentAbsoluteProjectPath(sourcePath);
  const targetAbsolute = toAdminContentAbsoluteProjectPath(targetPath);

  await rename(sourceAbsolute, targetAbsolute);

  try {
    await persistAdminFileTransaction(
      plan.changes.map((change, index) => ({
        id: String(index),
        filePath: change.filePath,
        content: change.content
      }))
    );
  } catch {
    const rolledBack = await rename(targetAbsolute, sourceAbsolute).then(
      () => true,
      () => false
    );
    throw new AdminMediaBatchError(
      'rewrite-failed',
      500,
      rolledBack
        ? `引用改写失败，已回滚文件名改动：${sourcePath}`
        : `引用改写失败且无法回滚文件名改动，请手动检查：${sourcePath}`
    );
  }

  return {
    path: sourcePath,
    action,
    ok: true,
    to: targetPath,
    ...(plan.skipped.length > 0 ? { skippedReferences: plan.skipped } : {})
  };
};

const runBatchItem = async (
  action: AdminMediaBatchAction,
  item: AdminMediaBatchItemInput
): Promise<AdminMediaBatchItemResult> => {
  const sourcePath = normalizeAdminMediaPath(item.path);
  await assertExistingFile(sourcePath);
  const sourceFileName = path.posix.basename(sourcePath);
  const sourceDirectory = path.posix.dirname(sourcePath);

  if (action === 'delete') {
    await rm(toAdminContentAbsoluteProjectPath(sourcePath), { force: false });
    return { path: sourcePath, action, ok: true };
  }

  if (action === 'rename') {
    const fileName = sanitizeTargetName(item.name ?? '', sourceFileName);
    if (fileName === sourceFileName) {
      throw new AdminMediaBatchError('no-op', 400, `新文件名与原文件名相同：${sourcePath}`);
    }
    const targetPath = `${sourceDirectory}/${fileName}`;
    // 反向守卫：不允许把普通文件改名成系统元数据（例如条目内 *.json → 集合根 _order.json）。
    if (isSystemMetadataMediaPath(targetPath)) {
      throw new AdminMediaBatchError('system-metadata', 400, `不允许改名为系统元数据文件：${targetPath}`);
    }
    if (existsSync(toAdminContentAbsoluteProjectPath(targetPath))) {
      throw new AdminMediaBatchError('target-exists', 409, `目标文件已存在：${targetPath}`);
    }
    return renameWithReferenceRewrite(sourcePath, targetPath, action);
  }

  const targetDirectory = normalizeTargetDirectory(item.to ?? '');
  await assertTargetDirectory(targetDirectory);
  const targetPath = `${targetDirectory}/${sourceFileName}`;
  // 反向守卫：不允许把普通文件移动到集合根目录并形成系统元数据文件。
  if (isSystemMetadataMediaPath(targetPath)) {
    throw new AdminMediaBatchError('system-metadata', 400, `不允许移动到系统元数据位置：${targetPath}`);
  }
  if (targetPath === sourcePath) {
    throw new AdminMediaBatchError('no-op', 400, `文件已经在该目录：${sourcePath}`);
  }
  if (existsSync(toAdminContentAbsoluteProjectPath(targetPath))) {
    throw new AdminMediaBatchError('target-exists', 409, `目标文件已存在：${targetPath}`);
  }
  return renameWithReferenceRewrite(sourcePath, targetPath, action);
};

export const runAdminMediaBatch = async ({
  action,
  items
}: {
  action: AdminMediaBatchAction;
  items: readonly AdminMediaBatchItemInput[];
}): Promise<AdminMediaBatchResult> => {
  if (action !== 'rename' && action !== 'delete' && action !== 'move') {
    throw new AdminMediaBatchError('invalid-action', 400, `不支持的批量操作：${String(action)}`);
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new AdminMediaBatchError('empty-items', 400, '批量操作至少要选择一个文件');
  }
  if (items.length > 100) {
    throw new AdminMediaBatchError('too-many-items', 400, '单次批量操作最多 100 个文件');
  }

  // 与内容保存共用同一把内容写锁：批量改名读到的引用文本不会在写回时覆盖
  // 作者刚保存的正文（旧实现自建队列，与内容主链路互不相通）。
  return withAdminContentWriteLock(async () => {
    const results: AdminMediaBatchItemResult[] = [];
    for (const item of items) {
      const itemPath = typeof item.path === 'string' ? item.path : '';
      try {
        results.push(await runBatchItem(action, { ...item, path: itemPath }));
      } catch (error) {
        results.push({
          path: itemPath,
          action,
          ok: false,
          error: error instanceof Error ? error.message : '批量操作失败'
        });
      }
    }

    const okCount = results.filter((result) => result.ok).length;
    return {
      ok: okCount === results.length,
      action,
      results,
      okCount,
      failedCount: results.length - okCount
    };
  });
};
