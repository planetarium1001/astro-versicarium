import { promises as fs } from 'node:fs';
import path from 'node:path';

import { CONTENT_ROOT } from '../../site.config.mjs';
import { codePointInRanges } from './characters.mjs';
import { CJK_RANGES, LATIN_RANGES, PROJECT_ROOT } from './config.mjs';

/* content display 语义字符：content 源文件里「会以 display 字重（600/700）渲染」的文本。
   为什么需要：字体角色的 display 字符集原本只从生产 dist 提取，而 dev 预览会渲染
   draft 条目（src/lib/content.ts 里 includeDraft = !PROD）——draft 不进生产 dist，
   其标题/小标题字符就不会进入 display 角色，600 字重面缺字。浏览器按
   (family, style, weight) 分段匹配 unicode-range，600 段缺字不会回退同 family 的
   400 面，而是落到字体栈下一项（macOS 是 Songti SC），表现为同一标题内字体混排。
   因此把 content 的 display 语义文本（frontmatter title、ATX 标题、粗体）并入
   display 角色，让 600 base 面自给自足。

   提取规则（必须与站点实际渲染口径一致）：
   - frontmatter 的 `title:`、`seriesName:`、`versionName:`、`versionLabel:`、`badge:`
     （这些字段会渲染在 `.entry-title__title/__series-name/__version-name/__badge` 等
     display 选择器容器里；draft 也包含）；
   - 正文 ATX 标题 `^#{1,6} 标题`（h1–h6 都命中 role-selectors 的 display 选择器）；
   - 正文粗体 `**…**` / `__…__`（strong/b 命中 display 选择器，600 渲染）；
   - 跳过 ``` / ~~~ 代码围栏与行内代码：content/blog/2026-10-01-writing-and-content-structure
     的代码块演示了含 `draft: true` 的 frontmatter 示例，不能把示例字符收进 display；
   - 只保留设计范围内（CJK + 拉丁/符号）的字符：范围外的字（emoji 等）字体管线不生成，
     不应把门禁卡在源字体本来没有的字形上。

   本模块只做纯字符提取与 IO 遍历，不 import jsdom / 字体工具，便于单测。 */

const DESIGN_SCOPE_RANGES = [...CJK_RANGES, ...LATIN_RANGES];

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const ATX_HEADING = /^ {0,3}(#{1,6})\s+(.*)$/;
const BOLD = /[*_]{2}(.+?)[*_]{2}/g;
const INLINE_CODE = /(`+)([\s\S]*?)\1/g;

const isDesignScopeChar = (ch) => {
  const codePoint = ch.codePointAt(0);
  if (codePoint === undefined) return false;
  return codePointInRanges(codePoint, DESIGN_SCOPE_RANGES);
};

const unquoteYamlString = (value) => {
  const trimmed = value.trim();
  const match = /^(['"])([\s\S]*)\1$/.exec(trimmed);
  return match ? match[2] : trimmed;
};

/** 拆 frontmatter 与正文；没有 frontmatter 时把整篇当作正文。 */
const splitFrontmatter = (markdown) => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown);
  if (!match) return { frontmatter: '', body: markdown };
  return { frontmatter: match[1], body: markdown.slice(match[0].length) };
};

/**
 * 从单个 markdown 文本提取 display 语义字符（纯函数，确定性）。
 * @param {string} markdown
 * @returns {Set<string>}
 */
export const extractContentDisplayChars = (markdown) => {
  const chars = new Set();
  const addText = (text) => {
    for (const ch of text) {
      if (ch.trim() === '') continue;
      if (!isDesignScopeChar(ch)) continue;
      chars.add(ch);
    }
  };

  const { frontmatter, body } = splitFrontmatter(String(markdown ?? ''));

  const TITLE_FIELD = /^(title|seriesName|versionName|versionLabel|badge)\s*:\s*(.+)$/gm;
  for (const field of frontmatter.matchAll(TITLE_FIELD)) addText(unquoteYamlString(field[2]));

  let fence = null;
  for (const line of body.split(/\r?\n/)) {
    if (fence) {
      // 关闭围栏：同字符且长度不小于开启围栏，允许 0–3 个前导空格与尾随空白。
      const closing = new RegExp(`^ {0,3}${fence.char}{${fence.length},}\\s*$`);
      if (closing.test(line)) fence = null;
      continue;
    }
    const opening = FENCE_OPEN.exec(line);
    if (opening) {
      fence = { char: opening[1][0], length: opening[1].length };
      continue;
    }

    // 4 空格 / Tab 缩进块是代码（CommonMark indented code block）：`**粗体**` 不参与识别。
    const isIndentedCode = /^(?: {4}|\t)/.test(line);
    // 行内代码里的 `#`、`**` 不参与标题/粗体识别。
    const withoutInlineCode = line.replace(INLINE_CODE, '');
    const heading = ATX_HEADING.exec(withoutInlineCode);
    if (heading) addText(heading[2].replace(/\s+#+\s*$/, ''));
    if (!isIndentedCode) {
      for (const bold of withoutInlineCode.matchAll(BOLD)) addText(bold[1]);
    }
  }

  return chars;
};

/** 递归列出 content 根下的全部 .md（码位序/字典序稳定，便于产物确定性）。 */
const listContentMarkdownFiles = async (dir) => {
  const files = [];
  const walk = async (current) => {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith('.md')) files.push(full);
    }
  };
  await walk(dir);
  return files.sort();
};

/**
 * 遍历 content 目录下的全部 *.md，返回 display 语义字符集。
 * @param {{ root?: string, contentRoot?: string }} [options]
 * @returns {Promise<{ chars: string, files: number }>} chars 为码位升序去重字符串
 */
export const collectContentDisplayChars = async ({
  root = PROJECT_ROOT,
  contentRoot = CONTENT_ROOT
} = {}) => {
  const dir = path.isAbsolute(contentRoot) ? contentRoot : path.join(root, contentRoot);
  const files = await listContentMarkdownFiles(dir);
  const chars = new Set();
  for (const file of files) {
    const markdown = await fs.readFile(file, 'utf8');
    for (const ch of extractContentDisplayChars(markdown)) chars.add(ch);
  }
  const sorted = [...chars].sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).join('');
  return { chars: sorted, files: files.length };
};
