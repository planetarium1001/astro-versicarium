import { existsSync } from 'node:fs';
import { readFile, readdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { CONTENT_ROOT } from '../../../site.config.mjs';
import { persistAdminFileTransaction } from './admin-api';
import { withAdminContentWriteLock } from './content-write-lock';

/**
 * 图片重命名：只在原目录内改名，并同步改写全部内容源里的引用。
 * 替换按「目录限定 + 文件名」字面匹配，同时覆盖百分号编码变体。
 *
 * 引用改写按作用域收敛：
 * - 完整写法（`/images/...`、`content/<collection>/<entry>/...`）在任何源里都无歧义，直接改写；
 * - Markdown 里的裸相对写法（`images/x.png`、`./images/x.png`）按所在目录解析，
 *   解析到被改名文件才改写；解析到别的条目自己的同名文件时跳过，并在 `skipped` 里回报；
 * - 公网图片的裸写法（`images/...`）在非 Markdown 源里按 `public/` 解释，可以直接改写；
 *   在 Markdown 里只有在解析不到任何本地文件时才当成公网引用，避免改坏条目自己的图片。
 *
 * 改名 + 引用改写挂在内容写锁内，并交给文件事务落盘：引用写失败整体回滚，
 * 图片也会改回原名，不再裸 `writeFile` 覆盖源文件。
 */

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.avif',
  '.gif',
  '.svg'
]);

const MARKDOWN_EXT_RE = /\.md$/i;

/** 会被扫描并改写引用的源（与 `scripts/check-image-references.mjs` 的 SOURCE_DIRS 对齐）。 */
const SOURCE_DIRS: readonly { dir: string; exts: readonly string[] }[] = [
  { dir: CONTENT_ROOT, exts: ['.md'] },
  { dir: 'src/test-fixtures', exts: ['.md'] },
  { dir: 'src/data/settings', exts: ['.json'] },
  { dir: 'src/pages', exts: ['.astro'] },
  { dir: 'src/components', exts: ['.astro'] },
  { dir: 'src/layouts', exts: ['.astro'] }
];

export class AdminImageRenameError extends Error {
  readonly status: number;

  readonly code: string;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'AdminImageRenameError';
    this.code = code;
    this.status = status;
  }
}

export type AdminImageRenameRewrite = {
  file: string;
  count: number;
};

export type AdminImageRenameResult = {
  /** 旧的公开路径（以 `images/` 开头、不含前导斜杠） */
  from: string;
  /** 新的公开路径 */
  to: string;
  /** 新文件名 */
  fileName: string;
  rewritten: AdminImageRenameRewrite[];
  /** 裸相对写法解析到别的条目自己的同名文件（或公网引用被本地同名文件遮蔽），因此没有改写。 */
  skipped: AdminImageRenameRewrite[];
};

const getProjectRoot = (projectRoot?: string): string =>
  projectRoot?.trim()
  || process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT?.trim()
  || process.cwd();

/**
 * 把控制台给出的路径归一为 `images/...`（public 图片）或 `content/...`（条目图片）。
 * 去前导斜杠、统一分隔符、去 `public/` 前缀。
 */
export const normalizeAdminImageRenamePath = (value: string): string => {
  const normalized = (value ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^public\//, '')
    .replace(/\/+$/, '');

  if (!normalized.startsWith('images/') && !normalized.startsWith('content/')) {
    throw new AdminImageRenameError(
      'invalid-source',
      400,
      `只能重命名 public/images/ 或 content/ 下的图片：${value}`
    );
  }
  if (normalized.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new AdminImageRenameError('invalid-source', 400, `不支持的图片路径：${value}`);
  }
  return normalized;
};

/**
 * 清洗用户输入的新文件名：允许 CJK，不允许路径分隔符、`..` 与空名；
 * 扩展名必须是受支持的图片类型，改名不移动位置。
 */
export const sanitizeAdminImageRenameTarget = (value: string, currentFileName: string): string => {
  const trimmed = (value ?? '').normalize('NFKC').trim();
  if (!trimmed) {
    throw new AdminImageRenameError('invalid-target', 400, '新文件名不能为空');
  }
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    throw new AdminImageRenameError('invalid-target', 400, '新文件名不能包含路径分隔符');
  }
  if (trimmed === '.' || trimmed === '..' || trimmed.startsWith('.')) {
    throw new AdminImageRenameError('invalid-target', 400, '新文件名不能以 . 开头');
  }
  if (/[<>:"|?*\u0000-\u001f]/.test(trimmed)) {
    throw new AdminImageRenameError('invalid-target', 400, '新文件名不能包含 < > : " | ? * 等字符');
  }

  const currentExt = path.extname(currentFileName).toLowerCase();
  const nextExt = path.extname(trimmed).toLowerCase();
  if (!nextExt) {
    return `${trimmed}${currentExt}`;
  }
  if (!IMAGE_EXTENSIONS.has(nextExt)) {
    throw new AdminImageRenameError('invalid-target', 400, `不支持的图片扩展名：${nextExt}`);
  }
  if (nextExt !== currentExt) {
    throw new AdminImageRenameError(
      'invalid-target',
      400,
      `扩展名必须保持不变（${currentExt}），避免改变文件类型`
    );
  }
  return trimmed;
};

const walkSources = async (root: string, dir: string, exts: readonly string[], out: string[]) => {
  const full = path.join(root, dir);
  if (!existsSync(full)) return;
  for (const entry of await readdir(full, { withFileTypes: true })) {
    const entryPath = path.join(full, entry.name);
    if (entry.isDirectory()) {
      await walkSources(root, path.relative(root, entryPath), exts, out);
      continue;
    }
    if (exts.includes(path.extname(entry.name).toLowerCase())) out.push(entryPath);
  }
};

/** 需要改写引用的全部源文件（内容 + 设置 + 引用图片的页面/组件）。 */
const collectAdminImageRenameSources = async (projectRoot?: string): Promise<string[]> => {
  const root = getProjectRoot(projectRoot);
  const out: string[] = [];
  for (const source of SOURCE_DIRS) {
    await walkSources(root, source.dir, source.exts, out);
  }
  return out.sort();
};

/**
 * 找出条目根目录：从图片所在目录向上，第一个含 Markdown 主文件的目录。
 * 裸相对引用以它为基准，才能判断某处引用到底是不是指向被改名文件。
 */
const findContentEntryRoot = async (root: string, relativePath: string): Promise<string | null> => {
  if (!relativePath.startsWith(`${CONTENT_ROOT}/`)) return null;
  let directory = path.posix.dirname(relativePath);
  while (directory.startsWith(`${CONTENT_ROOT}/`) && directory !== CONTENT_ROOT) {
    try {
      const entries = await readdir(
        path.join(root, ...directory.split('/')),
        { withFileTypes: true }
      );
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

type AdminImageReferenceRule =
  | { kind: 'global'; pattern: string; next: string }
  /** 裸相对写法：解析到被改名文件才改写。 */
  | { kind: 'entry'; pattern: string; decodedPattern: string; next: string }
  /** 公网裸写法：Markdown 里被本地同名文件遮蔽时跳过。 */
  | { kind: 'shadowed'; pattern: string; next: string };

type AdminImageReferenceRules = {
  global: AdminImageReferenceRule[];
  entry: AdminImageReferenceRule[];
  shadowed: AdminImageReferenceRule[];
};

type AdminImageRewritePlan = {
  changes: Array<{ filePath: string; content: string; count: number }>;
  skipped: AdminImageRenameRewrite[];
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
  rules: readonly AdminImageReferenceRule[]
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

const toDotRelative = (relativePath: string, dotPrefixed: boolean): string =>
  dotPrefixed && !relativePath.startsWith('../') ? `./${relativePath}` : relativePath;

const sortByPatternLength = (
  rules: AdminImageReferenceRule[]
): AdminImageReferenceRule[] =>
  rules
    .filter((rule) => rule.pattern && rule.pattern !== rule.next)
    .sort((left, right) => right.pattern.length - left.pattern.length);

const buildReferenceRules = (
  from: string,
  to: string,
  fromEntryRoot: string | null
): AdminImageReferenceRules => {
  const encodedFrom = encodeURI(from);
  const encodedTo = encodeURI(to);
  const global: AdminImageReferenceRule[] = [
    { kind: 'global', pattern: `/${from}`, next: `/${to}` },
    { kind: 'global', pattern: `/${encodedFrom}`, next: `/${encodedTo}` }
  ];
  const entry: AdminImageReferenceRule[] = [];
  const shadowed: AdminImageReferenceRule[] = [];

  if (from.startsWith(`images/`)) {
    // 不带前导斜杠的 `images/...`：JSON / Astro 源里按 public/ 解释，可以直接改；
    // Markdown 里按所在目录解释，需要先确认没有被条目自己的同名文件遮蔽。
    for (const [pattern, next] of [
      [from, to],
      [`./${from}`, `./${to}`],
      [encodedFrom, encodedTo],
      [`./${encodedFrom}`, `./${encodedTo}`]
    ] as Array<[string, string]>) {
      shadowed.push({ kind: 'shadowed', pattern, next });
    }
  } else {
    global.push({ kind: 'global', pattern: from, next: to });
    global.push({ kind: 'global', pattern: encodedFrom, next: encodedTo });
  }

  if (fromEntryRoot) {
    const relativeFrom = from.slice(fromEntryRoot.length + 1);
    const relativeTo = path.posix.relative(fromEntryRoot, to);
    if (relativeFrom && relativeTo) {
      entry.push({
        kind: 'entry',
        pattern: relativeFrom,
        decodedPattern: relativeFrom,
        next: toDotRelative(relativeTo, false)
      });
      entry.push({
        kind: 'entry',
        pattern: `./${relativeFrom}`,
        decodedPattern: relativeFrom,
        next: toDotRelative(relativeTo, true)
      });
    }
  }

  return {
    global: sortByPatternLength(global),
    entry: sortByPatternLength(entry),
    shadowed: sortByPatternLength(shadowed)
  };
};

const isMarkdownSource = (filePath: string): boolean => MARKDOWN_EXT_RE.test(filePath);

/**
 * 读出全部引用源，算出「哪些文件要改成什么」。只读与计算，
 * 落盘交给文件事务，失败时可以整体回滚。
 */
const planReferenceRewrite = async (
  root: string,
  from: string,
  to: string
): Promise<AdminImageRewritePlan> => {
  const plan: AdminImageRewritePlan = { changes: [], skipped: [] };
  const fromEntryRoot = from.startsWith(`${CONTENT_ROOT}/`)
    ? await findContentEntryRoot(root, from)
    : null;
  const rules = buildReferenceRules(from, to, fromEntryRoot);
  if (rules.global.length === 0 && rules.entry.length === 0 && rules.shadowed.length === 0) {
    return plan;
  }

  for (const filePath of await collectAdminImageRenameSources(root)) {
    const relativePath = path.relative(root, filePath).replace(/\\/g, '/');
    const fileDirectory = path.posix.dirname(relativePath);
    const source = await readFile(filePath, 'utf8');

    const globalApplied = applyReferenceRules(source, rules.global);
    let text = globalApplied.text;
    let replaced = globalApplied.count;
    let skipped = 0;

    for (const rule of rules.entry) {
      if (rule.kind !== 'entry') continue;
      const matches = collectStandaloneMatches(text, rule.pattern);
      if (matches.length === 0) continue;
      // 裸相对写法按所在目录解析；解析结果不是被改名文件时，说明它指向别处
      // （通常就是别的条目自己的同名图片），一概不动并回报。
      const resolved = path.posix.normalize(path.posix.join(fileDirectory, rule.decodedPattern));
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
      if (isMarkdownSource(filePath)) {
        const resolved = path.resolve(path.dirname(filePath), rule.pattern);
        if (existsSync(resolved)) {
          skipped += matches.length;
          continue;
        }
      }
      const applied = replaceStandaloneMatches(text, rule.pattern, rule.next);
      text = applied.text;
      replaced += applied.count;
    }

    if (replaced > 0) plan.changes.push({ filePath, content: text, count: replaced });
    if (skipped > 0) plan.skipped.push({ file: relativePath, count: skipped });
  }

  return plan;
};

/**
 * 重命名一张图片并同步改写全部引用。
 * 不覆盖已存在的目标文件，不跨目录移动，不处理云端图片。
 * 整个操作在内容写锁内串行；引用写盘失败时图片改回原名并抛错。
 */
export const renameAdminImage = async (
  input: { from: string; to: string },
  options: { projectRoot?: string } = {}
): Promise<AdminImageRenameResult> => {
  const root = getProjectRoot(options.projectRoot);
  const from = normalizeAdminImageRenamePath(input.from);
  const isContentPath = from.startsWith('content/');
  const sourceAbsolute = isContentPath
    ? path.join(root, ...from.split('/'))
    : path.join(root, 'public', from);
  const currentFileName = path.basename(from);

  return withAdminContentWriteLock(async () => {
    if (!existsSync(sourceAbsolute)) {
      throw new AdminImageRenameError('source-not-found', 404, `图片不存在：${from}`);
    }

    const fileName = sanitizeAdminImageRenameTarget(input.to, currentFileName);
    if (fileName === currentFileName) {
      throw new AdminImageRenameError('no-op', 400, '新文件名与原文件名相同');
    }

    const fromDir = from.slice(0, from.length - currentFileName.length);
    const to = `${fromDir}${fileName}`;
    const targetAbsolute = isContentPath
      ? path.join(root, ...to.split('/'))
      : path.join(root, 'public', to);
    if (existsSync(targetAbsolute)) {
      throw new AdminImageRenameError('target-exists', 409, `目标文件已存在，未做任何改动：${to}`);
    }

    const plan = await planReferenceRewrite(root, from, to);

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
      throw new AdminImageRenameError(
        'rewrite-failed',
        500,
        rolledBack
          ? `引用改写失败，已回滚图片改名：${from}`
          : `引用改写失败且无法回滚图片改名，请手动检查：${from}`
      );
    }

    return {
      from,
      to,
      fileName,
      rewritten: plan.changes.map((change) => ({
        file: path.relative(root, change.filePath).replace(/\\/g, '/'),
        count: change.count
      })),
      skipped: plan.skipped
    };
  });
};
