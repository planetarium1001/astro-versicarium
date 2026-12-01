import YAML from 'yaml';
import { isRecord } from './is-record';

export type MarkdownFrontmatterSection = {
  hasFrontmatter: boolean;
  /**
   * 原文开头的 UTF-8 BOM（`\uFEFF` 或空串）。
   *
   * 切分前先剥掉再做判定，写回时原样补回：BOM 不能让 `startsWith('---')` 失败，
   * 否则整篇会被当成「没有 frontmatter」的正文，保存后 frontmatter 与旧正文一起被替换掉。
   */
  bom: string;
  frontmatterBlock: string;
  frontmatterText: string | null;
  bodyText: string;
  lineEnding: '\n' | '\r\n';
};

export type FrontmatterPatch = {
  path: readonly string[];
  value?: unknown;
  action: 'set' | 'delete';
};

/**
 * 写回自校验失败。
 *
 * 不是「内容写坏了」，而是「这份结果切分不回来」：宁可拒绝写入并抛出可读原因，
 * 也不要把会被当成正文渲染 / 构建报错的 Markdown 落到磁盘。
 */
export class MarkdownFrontmatterSerializationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarkdownFrontmatterSerializationError';
  }
}

const UTF8_BOM = '\uFEFF';

/**
 * 行尾只看**开头标记**。
 *
 * 全文字符串里只要出现一个 `\r\n`（例如正文粘贴了一段 Windows 代码块）就不能把行尾改成 CRLF：
 * 那会让 `startsWith('---\r\n')` 失败、整篇被判成「没有 frontmatter」，保存后旧 frontmatter
 * 变成正文（`publishedAt` / `tags` / `series` 全落进正文）。写回也沿用这里判出的行尾，
 * 不把整篇文件的换行风格改掉。
 */
const detectLineEnding = (sourceText: string): '\n' | '\r\n' =>
  sourceText.startsWith('---\r\n') ? '\r\n' : '\n';

const trimLineEnding = (value: string): string =>
  value.endsWith('\r') ? value.slice(0, -1) : value;

const splitBom = (sourceText: string): { bom: string; text: string } =>
  sourceText.startsWith(UTF8_BOM)
    ? { bom: UTF8_BOM, text: sourceText.slice(UTF8_BOM.length) }
    : { bom: '', text: sourceText };

export const splitMarkdownFrontmatter = (sourceText: string): MarkdownFrontmatterSection => {
  const { bom, text } = splitBom(sourceText);
  const lineEnding = detectLineEnding(text);
  const openingMarker = `---${lineEnding}`;

  if (!text.startsWith(openingMarker)) {
    // 「整篇只有 ---」仍算「想写 frontmatter 但没闭合」：fail-closed 抛出，不降级成正文。
    if (text === '---') throw new Error('Markdown frontmatter 缺少关闭标记');

    return {
      hasFrontmatter: false,
      bom,
      frontmatterBlock: '',
      frontmatterText: null,
      bodyText: text,
      lineEnding
    };
  }

  let index = openingMarker.length;

  while (index <= text.length) {
    const lineEnd = text.indexOf('\n', index);
    const sliceEnd = lineEnd === -1 ? text.length : lineEnd;
    const line = trimLineEnding(text.slice(index, sliceEnd));

    if (line === '---' || line === '...') {
      const frontmatterText = text.slice(openingMarker.length, index);

      if (lineEnd === -1) {
        // 关闭标记是最后一行且没有尾换行：块尾补一个行尾，正文才不会粘成 `---正文`。
        return {
          hasFrontmatter: true,
          bom,
          frontmatterBlock: `${bom}${text}${lineEnding}`,
          frontmatterText,
          bodyText: '',
          lineEnding
        };
      }

      return {
        hasFrontmatter: true,
        bom,
        frontmatterBlock: `${bom}${text.slice(0, lineEnd + 1)}`,
        frontmatterText,
        bodyText: text.slice(lineEnd + 1),
        lineEnding
      };
    }

    if (lineEnd === -1) {
      throw new Error('Markdown frontmatter 缺少关闭标记');
    }

    index = lineEnd + 1;
  }

  throw new Error('Markdown frontmatter 缺少关闭标记');
};

export const parseMarkdownFrontmatterDocument = (frontmatterText: string | null) => {
  const document = YAML.parseDocument(frontmatterText ?? '', {
    keepSourceTokens: true,
    prettyErrors: true
  });

  if (document.errors.length > 0) {
    throw new Error(document.errors.map((error) => error.message).join('; '));
  }

  return document;
};

const ensureMapDocument = (document: ReturnType<typeof parseMarkdownFrontmatterDocument>) => {
  if (document.contents === null) {
    document.contents = parseMarkdownFrontmatterDocument('{}').contents;
  }
};

const stringifyFrontmatterBlock = (
  document: ReturnType<typeof parseMarkdownFrontmatterDocument>,
  lineEnding: '\n' | '\r\n'
): string => {
  const yamlText = String(document);
  // YAML 序列化固定用 `\n`：只替换裸换行，避免把值里已有的 `\r\n` 变成 `\r\r\n`。
  const normalizedYaml = yamlText.length === 0
    ? ''
    : lineEnding === '\r\n'
      ? yamlText.replace(/\r?\n/gu, '\r\n')
      : yamlText;
  const body = normalizedYaml.endsWith(lineEnding) || normalizedYaml.length === 0
    ? normalizedYaml
    : `${normalizedYaml}${lineEnding}`;

  return `---${lineEnding}${body}---${lineEnding}`;
};

const collectTopLevelKeys = (value: unknown): string[] | null => (isRecord(value) ? Object.keys(value) : null);

const formatKeys = (keys: readonly string[]): string => (keys.length > 0 ? keys.join('、') : '（无）');

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type MarkdownSerializationExpectation = {
  hasFrontmatter: boolean;
  lineEnding: '\n' | '\r\n';
  bodyText: string;
  /**
   * 期望的顶层字段集合：`undefined` = 不校验（正文替换不动 frontmatter 字节）；
   * `null` = 期望是空文档。
   */
  topLevelKeys?: readonly string[] | null;
};

/** 写回结果的第一个问题；`null` = 通过自校验。 */
const findMarkdownSerializationProblem = (
  nextSourceText: string,
  expected: MarkdownSerializationExpectation
): string | null => {
  let section: MarkdownFrontmatterSection;
  try {
    section = splitMarkdownFrontmatter(nextSourceText);
  } catch (error) {
    return `切分结果不可再解析（${describeError(error)}）`;
  }

  if (section.hasFrontmatter !== expected.hasFrontmatter) {
    return `frontmatter 存在性与原文不一致（原文 ${expected.hasFrontmatter}，写回后 ${section.hasFrontmatter}）`;
  }

  if (section.lineEnding !== expected.lineEnding) {
    return `行尾被改写（原文 ${JSON.stringify(expected.lineEnding)}，写回后 ${JSON.stringify(section.lineEnding)}）`;
  }

  if (section.bodyText !== expected.bodyText) {
    return '正文没有逐字节保留';
  }

  if (expected.topLevelKeys === undefined || !expected.hasFrontmatter) return null;

  let actualKeys: string[] | null;
  try {
    actualKeys = collectTopLevelKeys(parseMarkdownFrontmatterDocument(section.frontmatterText).toJS());
  } catch (error) {
    return `写回的 frontmatter 不是合法 YAML（${describeError(error)}）`;
  }

  const expectedKeys = expected.topLevelKeys;
  if (expectedKeys === null || actualKeys === null) {
    if ((expectedKeys === null) !== (actualKeys === null)) {
      return 'frontmatter 结构被改写（期望'
        + ` ${expectedKeys === null ? '空文档' : formatKeys(expectedKeys)}，`
        + `写回后 ${actualKeys === null ? '空文档' : formatKeys(actualKeys)}）`;
    }
    return null;
  }

  const missing = expectedKeys.filter((key) => !actualKeys.includes(key));
  const extra = actualKeys.filter((key) => !expectedKeys.includes(key));
  if (missing.length > 0 || extra.length > 0) {
    return `顶层字段集合发生了变化（缺少 ${formatKeys(missing)}；多出 ${formatKeys(extra)}）`;
  }

  return null;
};

/**
 * 写盘前自校验（post-condition）：写回结果必须还能被 `splitMarkdownFrontmatter` 切回来，
 * 正文逐字节没变、frontmatter 仍是合法 YAML、顶层字段集合没变。
 *
 * 这是 ROB-11 要求的那道兜底：`persistAdminFileTransaction` 只保证原子替换，
 * 不保证内容仍可解析；任何切分/序列化边界问题都在这里变成「拒绝写入 + 可读原因」。
 * `applyAdminContentWritePlan` 就由 `patchMarkdownFrontmatter` + `replaceMarkdownBody` 组成，
 * 因此这里覆盖了后台保存的整条写回链路。
 */
const assertMarkdownSerialization = (
  nextSourceText: string,
  expected: MarkdownSerializationExpectation
): void => {
  const problem = findMarkdownSerializationProblem(nextSourceText, expected);
  if (problem === null) return;

  throw new MarkdownFrontmatterSerializationError(
    `frontmatter 写回自校验失败：${problem}；已拒绝写入，避免把坏内容落到磁盘`
  );
};

export const patchMarkdownFrontmatter = (
  sourceText: string,
  patches: readonly FrontmatterPatch[]
): string => {
  if (patches.length === 0) return sourceText;

  const section = splitMarkdownFrontmatter(sourceText);
  const document = parseMarkdownFrontmatterDocument(section.frontmatterText);

  for (const patch of patches) {
    if (patch.path.length === 0) continue;

    if (patch.action === 'delete') {
      document.deleteIn([...patch.path]);
      continue;
    }

    ensureMapDocument(document);
    document.setIn([...patch.path], patch.value);
  }

  const nextSourceText = `${section.bom}${stringifyFrontmatterBlock(document, section.lineEnding)}${section.bodyText}`;

  assertMarkdownSerialization(nextSourceText, {
    hasFrontmatter: true,
    lineEnding: section.lineEnding,
    bodyText: section.bodyText,
    topLevelKeys: collectTopLevelKeys(document.toJS())
  });

  return nextSourceText;
};

export const replaceMarkdownBody = (sourceText: string, bodyText: string): string => {
  const section = splitMarkdownFrontmatter(sourceText);
  const nextSourceText = section.hasFrontmatter
    ? `${section.frontmatterBlock}${bodyText}`
    : `${section.bom}${bodyText}`;

  assertMarkdownSerialization(nextSourceText, {
    hasFrontmatter: section.hasFrontmatter,
    lineEnding: section.lineEnding,
    bodyText
  });

  return nextSourceText;
};
