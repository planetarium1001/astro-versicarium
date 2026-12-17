#!/usr/bin/env node
/**
 * check-doc-citations：禁止文档里出现「文件:行号」这类易漂移的引用。
 *
 * 背景（2026-11-26 质量审计 Q22）：docs 曾有 41 处 `path:line` 引用，其中 12 处已失准
 * （引 `theme-settings.ts:560` 实为 578、`content.ts:61` 实为 245 等）。行号不是接口，
 * 文件一改就过期，而文档门禁此前只查行为关键词，查不出「指向了错误位置」。
 *
 * 判定口径：文档里出现以下两种写法即失败——
 *   1. `src/lib/content.ts:61`、`foo.ts:61-65`、`foo.ts#L61`、`foo.ts#L61-L65`；
 *   2. 同一行先给出带扩展名的文件、再写「第 61 行」。
 * 修复方式不是重新校准行号，而是改写成稳定符号：函数/常量/类名（如 `resolveSiteTimezone()`）、
 * 文档锚点（`content.md#版本线路由与内容系列`）或只写路径。
 *
 * 白名单与豁免：
 *   - `CHANGELOG.md` 是历史记录，保留发布当时的引用语境，不回溯改写（见 WHITELISTED_FILES）；
 *   - 确有必要的单行（如故意演示反例）在该行末尾加 `<!-- doc-citations:allow -->`；
 *   - 确需整文件豁免时把文件加进 WHITELISTED_FILES 并写明原因。
 *
 * 扫描范围：README.md、README.zh-CN.md（若存在）、CHANGELOG.md（白名单）与 docs/**\/*.md；跳过隐藏目录。
 * 用法：`node ./scripts/check-doc-citations.mjs`（命中即 exit 1）。
 */

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();

/** 扫描的根级文档；CHANGELOG 只计数不判定，原因见文件头。 */
const ROOT_DOCS = [
  'README.md',
  ...(existsSync(path.join(ROOT, 'README.zh-CN.md')) ? ['README.zh-CN.md'] : []),
  'CHANGELOG.md'
];

const DOCS_DIR = 'docs';

/** 允许保留 `path:line` 的文件与原因。 */
const WHITELISTED_FILES = new Map([
  ['CHANGELOG.md', '历史变更记录保留发布时的引用语境，不回溯改写']
]);

/** 单行豁免标记：与违规写法同行时跳过该行。 */
const ALLOW_MARKER = '<!-- doc-citations:allow -->';

/** 可能被引用的代码/配置文件扩展名（顺序上把 `d.ts` 放前面，避免被 `ts` 截断）。 */
const CODE_FILE_EXTENSIONS = [
  'd\\.ts',
  'ts',
  'tsx',
  'mts',
  'cts',
  'mjs',
  'cjs',
  'js',
  'jsx',
  'astro',
  'svelte',
  'json',
  'jsonc',
  'css',
  'scss',
  'sass',
  'less',
  'md',
  'mdx',
  'yml',
  'yaml',
  'toml',
  'sh',
  'bash',
  'py',
  'txt',
  'xml',
  'html'
].join('|');

/** 路径字符：含 `/`、`.`, `@`、`-` 与 Next/Astro 的 `[slug]` 动态段。 */
const PATH_CHARS = '[\\w./@\\[\\]-]+';

/** `:61`、`:61-65`、`#L61`、`#L61-L65`。 */
const LINE_SUFFIX = '(?::\\d+(?:[-–]\\d+)?|#L\\d+(?:-L\\d+)?)';

const FILE_LINE_PATTERN = new RegExp(
  `${PATH_CHARS}\\.(?:${CODE_FILE_EXTENSIONS})\\s*${LINE_SUFFIX}`,
  'u'
);

/** 同一行「文件路径 … 第 N 行」的中文写法。 */
const CHINESE_LINE_PATTERN = new RegExp(
  `${PATH_CHARS}\\.(?:${CODE_FILE_EXTENSIONS})[^\\n]{0,40}?第\\s*\\d+\\s*行`,
  'u'
);

/** 返回命中的漂移引用原文；无命中返回 null。 */
const findCitation = (line) => {
  const match = FILE_LINE_PATTERN.exec(line) ?? CHINESE_LINE_PATTERN.exec(line);
  return match ? match[0] : null;
};

/** 自检：正则改写后必须仍能区分「引用」与正常的时间/端口/版本号写法。 */
const SELF_TEST_CASES = [
  { text: '结论见 `src/lib/content.ts:61`。', expected: true },
  { text: '结论见 `src/lib/content.ts:61-65`。', expected: true },
  { text: '结论见 [content.ts](src/lib/content.ts#L61-L65)。', expected: true },
  { text: '结论见 `src/lib/content.ts` 第 61 行。', expected: true },
  { text: '结论见 `src/pages/blog/[slug].astro:24`。', expected: true },
  { text: '结论见 `src/lib/content.ts` 的 getPublished()。', expected: false },
  { text: '优先级是 `SITE_TIMEZONE` > `site.json` > 默认值。', expected: false },
  { text: '访问 http://localhost:4321/admin/ 查看后台。', expected: false },
  { text: '时间写法 `2026-12-01 14:30` 与 `+08:00`。', expected: false },
  { text: '`npm run check` 串起十几个步骤。', expected: false },
  { text: '图 12 与表 13 的行号不是引用。', expected: false }
];

const runSelfTest = () => {
  const failures = SELF_TEST_CASES.filter(({ text, expected }) => Boolean(findCitation(text)) !== expected);
  if (failures.length === 0) return;
  console.error('[check-doc-citations] 自检失败：判定规则已不能正确区分 citation 与普通文本。');
  for (const failure of failures) {
    console.error(`  - 期望 ${failure.expected ? '命中' : '不命中'}：${failure.text}`);
  }
  process.exit(1);
};

/** 收集 docs/ 下的 Markdown 文件；跳过隐藏目录（如本地 design workspace）。 */
const collectDocsFiles = async () => {
  const files = [...ROOT_DOCS];
  const pending = [DOCS_DIR];
  while (pending.length > 0) {
    const relativeDir = pending.pop();
    if (relativeDir === undefined) break;
    let entries;
    try {
      entries = await readdir(path.join(ROOT, relativeDir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const relativePath = `${relativeDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        pending.push(relativePath);
        continue;
      }
      if (entry.isFile() && /\.mdx?$/u.test(entry.name)) files.push(relativePath);
    }
  }
  return files.sort();
};

const trimForReport = (value) => {
  const compact = value.replace(/\s+/gu, ' ').trim();
  return compact.length > 160 ? `${compact.slice(0, 157)}…` : compact;
};

const main = async () => {
  runSelfTest();

  const docsFiles = await collectDocsFiles();
  const violations = [];
  let scanned = 0;
  const whitelisted = [];

  for (const relativePath of docsFiles) {
    if (WHITELISTED_FILES.has(relativePath)) {
      whitelisted.push(relativePath);
      continue;
    }

    let text;
    try {
      text = await readFile(path.join(ROOT, relativePath), 'utf8');
    } catch {
      console.error(`[check-doc-citations] 读不到 ${relativePath}`);
      process.exit(1);
    }
    scanned += 1;

    text.split(/\r?\n/u).forEach((line, index) => {
      if (line.includes(ALLOW_MARKER)) return;
      const citation = findCitation(line);
      if (citation) {
        violations.push({ file: relativePath, line: index + 1, citation, text: trimForReport(line) });
      }
    });
  }

  if (violations.length > 0) {
    console.error('[check-doc-citations] 发现「文件:行号」引用（行号会随代码漂移）：');
    for (const violation of violations) {
      console.error(`  - ${violation.file}:${violation.line}：${violation.citation}`);
      console.error(`    ${violation.text}`);
    }
    console.error(
      '\nHINT: 改成稳定符号名（函数/常量/类名）、文档锚点，或只写路径，不要写行号。' +
        `\n      确有必要的单行（例如故意演示反例）在该行末尾加 ${ALLOW_MARKER}；` +
        '\n      历史记录类文件加进 scripts/check-doc-citations.mjs 的 WHITELISTED_FILES 并写明原因。'
    );
    process.exit(1);
  }

  const whitelistNote = whitelisted.length > 0 ? `；白名单：${whitelisted.join('、')}` : '';
  console.log(`[check-doc-citations] OK（扫描 ${scanned} 个文档，0 处漂移引用${whitelistNote}）`);
};

await main();
