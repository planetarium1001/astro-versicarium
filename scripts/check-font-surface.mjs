import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { FONT_FAMILIES, PATHS } from './font/config.mjs';
import { collectContentDisplayChars } from './font/content-display.mjs';
import { readJson, readText } from './font/io.mjs';
import { parseUnicodeRange } from './font/unicode-ranges.mjs';

/* check-font-surface：字体「渲染面」覆盖门禁（只读 manifest 派生文件，不需要 dist / Python）。
   背景：@font-face 的 unicode-range 只在同一个 family + style + weight 的段内选面；
   600 段缺字时浏览器不会回退同 family 的 400 面，而是落到字体栈下一项（macOS Songti SC），
   造成「同一标题内字体混排」。原 font:coverage 只看 dist 页面 + 按 charRoles 汇总，
   两个盲区：
   1) dev 预览会渲染 draft，而 dist 不含 draft（display 角色缺 draft 标题字）；
   2) 只要同一 family 的任意面覆盖该字就算过（400 面掩盖 600 段的缺口）。

   本门禁按 (family, weight) 段建模，断言：
   - 每个字重段实际会渲染的角色字符（charRoles 并集；display 并入 contentDisplay）
     都被该段 base 面覆盖（common 覆盖模式不需要 DLC）；
   - contentDisplay 与当前 content 一致（内容改了却未重跑 font:build 时失败）；
   - 生成 CSS 里每个配置 family/weight 段都存在。
   失败信息直接给出缺字与重建命令，避免「局部通过、dev 预览回退」。 */

const ROLE_KEYS = ['text', 'meta', 'display', 'brand'];

const fail = (message, hint) => {
  console.error(`[check-font-surface] ${message}`);
  if (hint) for (const line of String(hint).split('\n')) console.error(`- ${line}`);
  process.exit(1);
};

const toSortedUniqueChars = (value) => {
  const set = new Set();
  for (const ch of String(value ?? '')) set.add(ch);
  return [...set].sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
};

/**
 * 解析生成 CSS 里的 @font-face（base / DLC 通用）。
 * @param {string} cssText
 * @returns {{ family: string, weight: number, file: string, ranges: number[][] }[]}
 */
export const parseCssFaces = (cssText) => {
  const faces = [];
  for (const match of String(cssText ?? '').matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const block = match[1] ?? '';
    const family = /font-family:\s*"([^"]+)"/.exec(block)?.[1];
    const weight = Number(/font-weight:\s*(\d+)/.exec(block)?.[1]);
    const file = /url\("([^"]+)"\)/.exec(block)?.[1] ?? '';
    const unicodeRange = /unicode-range:\s*([^;]+);/.exec(block)?.[1];
    if (!family || !Number.isFinite(weight) || !unicodeRange) continue;
    faces.push({ family, weight, file, ranges: parseUnicodeRange(unicodeRange) });
  }
  return faces;
};

/**
 * 角色字符集（display 并入 contentDisplay；全部码位升序去重）。
 * @param {{ charsets?: Record<string, string>, contentDisplay?: string }} [snapshot]
 */
export const collectRoleCharsets = ({ charsets = {}, contentDisplay = '' } = {}) => {
  const merged = Object.fromEntries(
    ROLE_KEYS.map((role) => [role, toSortedUniqueChars(charsets?.[role] ?? '').join('')])
  );
  merged.display = toSortedUniqueChars(`${merged.display}${contentDisplay}`).join('');
  return merged;
};

/**
 * 某个 family/weight 段实际会渲染的字符：charRoles 对应角色字符集的并集。
 * @param {{ charRoles?: string[] }} weightSpec
 * @param {Record<string, string>} roles
 */
export const expectedCharsForWeight = (weightSpec, roles) => {
  const chars = new Set();
  for (const role of weightSpec?.charRoles ?? []) {
    for (const ch of roles?.[role] ?? '') chars.add(ch);
  }
  return [...chars].sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
};

const unionCodePoints = (faces) => {
  const codePoints = new Set();
  for (const face of faces) {
    for (const [start, end] of face.ranges) {
      for (let codePoint = start; codePoint <= end; codePoint += 1) codePoints.add(codePoint);
    }
  }
  return codePoints;
};

/**
 * 按 (family, weight) 段找出未被 base 面覆盖的角色字符。
 * @param {{
 *   faces: { family: string, weight: number, ranges: number[][] }[],
 *   families?: typeof FONT_FAMILIES,
 *   roles: Record<string, string>
 * }} input
 * @returns {{ family: string, familyName: string, weight: number, charRoles: string[], expected: number, missing: string }[]}
 */
export const collectSurfaceGaps = ({ faces, families = FONT_FAMILIES, roles }) => {
  const gaps = [];
  for (const family of families) {
    for (const weight of family.weights) {
      const expected = expectedCharsForWeight(weight, roles);
      const covered = unionCodePoints(
        faces.filter((face) => face.family === family.family && face.weight === weight.weight)
      );
      const missing = expected.filter((ch) => !covered.has(ch.codePointAt(0)));
      if (missing.length > 0) {
        gaps.push({
          family: family.id,
          familyName: family.family,
          weight: weight.weight,
          charRoles: weight.charRoles,
          expected: expected.length,
          missing: missing.join('')
        });
      }
    }
  }
  return gaps;
};

const diffChars = (left, right) => {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  return {
    added: toSortedUniqueChars([...rightSet].filter((ch) => !leftSet.has(ch)).join('')).join(''),
    removed: toSortedUniqueChars([...leftSet].filter((ch) => !rightSet.has(ch)).join('')).join('')
  };
};

const main = async () => {
  let snapshot;
  try {
    snapshot = await readJson(PATHS.charsetRoles);
  } catch {
    fail(
      '缺少 tools/charset-roles.json',
      '先运行 npm run font:build（需要 dist + font:roles）生成角色字符集。'
    );
  }
  if (!snapshot.charsets) {
    fail('tools/charset-roles.json 缺少 charsets 字段', '先运行 npm run font:build 重新生成。');
  }
  const snapshotContentDisplay = typeof snapshot.contentDisplay === 'string' ? snapshot.contentDisplay : '';
  if (snapshotContentDisplay.length === 0) {
    fail(
      `tools/charset-roles.json 缺少 contentDisplay（schemaVersion=${snapshot.schemaVersion ?? '?'}）`,
      '角色快照未包含 content 的 display 语义字符：先运行 npm run font:build 重新生成。'
    );
  }

  const current = await collectContentDisplayChars({ root: process.cwd() });
  if (current.files === 0) {
    fail('content 目录下没有找到 .md 文件', '检查 site.config.mjs 的 CONTENT_ROOT 与仓库内容目录。');
  }
  if (current.chars !== snapshotContentDisplay) {
    const diff = diffChars(snapshotContentDisplay, current.chars);
    fail(
      'contentDisplay 已过期：content 的标题/小标题/粗体变了，但字体资产还没重建',
      [
        diff.added ? `- 新增 ${diff.added.length} 字: ${diff.added}` : null,
        diff.removed ? `- 移除 ${diff.removed.length} 字: ${diff.removed}` : null,
        '- fix: 运行 npm run font:build 重新生成 tools/charset-roles.json 与字体分片。'
      ]
        .filter(Boolean)
        .join('\n')
    );
  }

  const baseCss = await readText(PATHS.baseCss);
  const faces = parseCssFaces(baseCss);
  if (faces.length === 0) {
    fail(
      `src/styles/fonts.generated.css 里没有解析到 @font-face`,
      '先运行 npm run font:subset（或 font:build）生成 base 分片 CSS。'
    );
  }

  const missingSegments = [];
  for (const family of FONT_FAMILIES) {
    for (const weight of family.weights) {
      const present = faces.some(
        (face) => face.family === family.family && face.weight === weight.weight
      );
      if (!present) missingSegments.push(`${family.id}@${weight.weight}`);
    }
  }
  if (missingSegments.length > 0) {
    fail(
      `生成 CSS 缺少字重段: ${missingSegments.join(', ')}`,
      '先运行 npm run font:build 重新生成 base 分片与 CSS。'
    );
  }

  const roles = collectRoleCharsets({ charsets: snapshot.charsets, contentDisplay: snapshotContentDisplay });
  const gaps = collectSurfaceGaps({ faces, roles });
  if (gaps.length > 0) {
    for (const gap of gaps) {
      console.error(
        `[check-font-surface] 段缺字: ${gap.family}@${gap.weight}（charRoles=${gap.charRoles.join('+')}）` +
          `预期 ${gap.expected} 字，缺 ${gap.missing.length}：${gap.missing}`
      );
    }
    fail(
      `${gaps.length} 个 family/weight 段的 base 面未覆盖其角色字符`,
      'display 段缺字会让 dev 预览（draft 标题）回退系统字体；先运行 npm run font:build 重建字体。'
    );
  }

  const segments = FONT_FAMILIES.reduce((total, family) => total + family.weights.length, 0);
  console.log(
    `[check-font-surface] OK: ${FONT_FAMILIES.length} family / ${segments} 字重段全部被 base 面覆盖；` +
      `display ${roles.display.length} 字（含 contentDisplay ${snapshotContentDisplay.length} 字）；base ${faces.length} face`
  );
};

const isEntryPoint = () => {
  const entry = process.argv[1];
  return Boolean(entry) && path.resolve(entry) === fileURLToPath(import.meta.url);
};

if (isEntryPoint()) await main();
