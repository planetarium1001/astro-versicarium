import { parseUnicodeRange } from './unicode-ranges.mjs';

/* 字体载荷事实（纯函数）：DLC CSS 是否按页引入、字体 preload 选哪两个面。
   事实来源固定为同一次 font:build 的产物（读取与缓存见 font-payload-facts.mjs）：
   - `tools/font-manifest.json`：每个 face 的 unicode-range + 逐页角色字符集 `pageCharsets`；
   - `src/styles/fonts{,.dlc}.generated.css`：清单还没有 pageCharsets 时的全站兜底事实。
   本模块只做判定，不读盘，便于直接单测。 */

/** 逐页角色字符集的角色键：与 dist 提取（scripts/font/dist-pages.mjs）的 roles 同名。 */
export const PAGE_CHARSET_ROLE_KEYS = Object.freeze(['textOnly', 'display', 'meta', 'brand']);

/** 页面表里每个角色实际走哪个字体角色、请求多少字重（CSS 口径）。 */
const PAGE_ROLE_SEGMENTS = Object.freeze([
  // 正文普通文本：可读字体 400（`body { font-family: var(--font-readable) }`）。
  { role: 'textOnly', fontRole: 'readable', requestedWeight: 400 },
  // 标题/加粗：可读字体 600；单字重字体没有 600 面时浏览器合成粗体，仍落在 400 面。
  { role: 'display', fontRole: 'readable', requestedWeight: 600 },
  // meta 行/引用/导语：正文字体（copy）400。
  { role: 'meta', fontRole: 'copy', requestedWeight: 400 },
  // 品牌名/侧栏标题：品牌字体 400（默认系统字体，不经过子集分片）。
  { role: 'brand', fontRole: 'brand', requestedWeight: 400 }
]);

/** 区间列表 → 码位集合（DLC/基础分片的 unicode-range 都是闭区间）。 */
const rangeCodePointSet = (ranges) => {
  const codePoints = new Set();
  for (const range of ranges ?? []) {
    const [start = 0, end = -1] = range;
    for (let codePoint = start; codePoint <= end; codePoint += 1) codePoints.add(codePoint);
  }
  return codePoints;
};

/**
 * 生成 CSS 里每个 family 的全部 face unicode-range（同 family 的角色/字重一并并入）。
 * 只服务全站兜底口径；按页/按段判定用 buildFaceCoverageIndex。
 * @param {string} cssText
 * @returns {Map<string, number[][]>}
 */
export const collectFamilyUnicodeRanges = (cssText) => {
  const rangesByFamily = new Map();
  for (const face of String(cssText ?? '').matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const block = face[1] ?? '';
    const family = /font-family:\s*([^;]+);/.exec(block)?.[1]?.trim().replace(/^["']|["']$/g, '');
    const unicodeRange = /unicode-range:\s*([^;]+);/.exec(block)?.[1];
    if (!family || !unicodeRange) continue;
    const ranges = rangesByFamily.get(family) ?? [];
    rangesByFamily.set(family, ranges);
    ranges.push(...parseUnicodeRange(unicodeRange));
  }
  return rangesByFamily;
};

/**
 * 全站兜底口径（0.2.6 原实现）：内容字符集里出现「同 family 的 base 未覆盖、但 DLC 覆盖」的字时，
 * 整站都要引入 DLC CSS。现在只在两种场景使用：清单还没有 pageCharsets（旧产物 / 只跑过
 * font:subset），以及后台页（不参与公开首屏优化）。判不出事实时按「需要」处理：
 * 宁可多下一次 CSS，也不静默丢字形。
 * @param {{ charsetText?: string | null, baseFontsCss?: string | null, dlcFontsCss?: string | null }} input
 * @returns {boolean}
 */
export const charsetNeedsDlcFaces = ({ charsetText, baseFontsCss, dlcFontsCss }) => {
  if (!charsetText || !baseFontsCss || !dlcFontsCss) return true;

  const contentCodePoints = new Set();
  for (const char of charsetText) {
    const codePoint = char.codePointAt(0);
    if (codePoint !== undefined) contentCodePoints.add(codePoint);
  }
  if (contentCodePoints.size === 0) return true;

  const baseRangesByFamily = collectFamilyUnicodeRanges(baseFontsCss);
  for (const [family, dlcRanges] of collectFamilyUnicodeRanges(dlcFontsCss)) {
    const baseCodePoints = rangeCodePointSet(baseRangesByFamily.get(family) ?? []);
    const uncoveredCodePoints = [...contentCodePoints].filter((codePoint) => !baseCodePoints.has(codePoint));
    // 本字体 base 已经覆盖全部内容字符：这一页/整站永远请求不到它的 DLC 分片。
    if (uncoveredCodePoints.length === 0) continue;
    const dlcCodePoints = rangeCodePointSet(dlcRanges);
    if (uncoveredCodePoints.some((codePoint) => dlcCodePoints.has(codePoint))) return true;
  }
  return false;
};

/**
 * 页面路由键：dist 产物按 `index.html` 归类成目录，构建期 `Astro.url.pathname` 带 URL 编码，
 * 两边都解码后按同一口径比对。`*.html`（如 404.html）保留文件名，不补目录斜杠。
 * @param {string | null | undefined} value
 * @returns {string}
 */
export const normalizePageRoute = (value) => {
  let pathname = String(value ?? '').trim();
  if (!pathname) return '/';
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // 非法百分号编码保持原样：后续只做结构归一，不在这里吞掉错误。
  }
  pathname = pathname.split(/[?#]/)[0] ?? pathname;
  let normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
  normalized = normalized.replace(/\/{2,}/g, '/');
  if (/\/index\.html$/i.test(normalized)) {
    normalized = normalized.replace(/index\.html$/i, '');
  }
  if (normalized.endsWith('.html')) return normalized;
  if (!normalized.endsWith('/')) normalized += '/';
  return normalized;
};

/**
 * manifest.faces → fontId → weight → { base, dlc } 码位索引。
 * 按 family×weight 段建索引而不是按 family 并集：浏览器只在同 family + style + weight 的段内
 * 用 unicode-range 选面，同 family 其它字重的面不参与该段回退。
 * @param {Array<{ fontId?: string, weight?: number, dlc?: boolean, ranges?: number[][] }>} faces
 * @returns {Map<string, { weights: number[], byWeight: Map<number, { base: Set<number>, dlc: Set<number> }> }>}
 */
export const buildFaceCoverageIndex = (faces) => {
  /** @type {Map<string, { weights: number[], byWeight: Map<number, { base: Set<number>, dlc: Set<number> }> }>} */
  const index = new Map();
  for (const face of faces ?? []) {
    const fontId = face?.fontId;
    const weight = Number(face?.weight);
    if (typeof fontId !== 'string' || !Number.isFinite(weight)) continue;
    let family = index.get(fontId);
    if (!family) {
      family = { weights: [], byWeight: new Map() };
      index.set(fontId, family);
    }
    let segment = family.byWeight.get(weight);
    if (!segment) {
      segment = { base: new Set(), dlc: new Set() };
      family.byWeight.set(weight, segment);
      family.weights.push(weight);
    }
    for (const codePoint of rangeCodePointSet(face.ranges)) {
      (face.dlc ? segment.dlc : segment.base).add(codePoint);
    }
  }
  for (const family of index.values()) family.weights.sort((left, right) => left - right);
  return index;
};

/**
 * CSS font matching 的简化版：主题分片只有 400/600 两档。
 * 请求 600 而该段没有 600 面时浏览器会退到 400 面再合成粗体；请求 400 时取最接近的可用字重。
 * @param {number[]} weights
 * @param {number} requested
 * @returns {number | null}
 */
const resolveSegmentWeight = (weights, requested) => {
  if (weights.length === 0) return null;
  if (weights.includes(requested)) return requested;
  if (requested > 400) {
    return weights.filter((weight) => weight < requested).pop() ?? weights[0] ?? null;
  }
  return weights.find((weight) => weight >= requested) ?? weights[weights.length - 1] ?? null;
};

/**
 * 逐页判定：本页实际渲染的角色字符里，是否有「同段 base 未覆盖、但 DLC 面覆盖」的字。
 * 有才需要引入 fonts.dlc.generated.css；0 命中页不加载。
 * @param {{
 *   page?: Record<string, string> | null,
 *   index?: Map<string, any> | null,
 *   typography?: { readable?: string, copy?: string, brand?: string } | null
 * }} input
 * @returns {boolean}
 */
export const pageNeedsDlcFaces = ({ page, index, typography }) => {
  // 判不出事实（旧清单没有 pageCharsets 对应的 faces 索引）时保守加载。
  if (!page || !(index instanceof Map) || index.size === 0) return true;

  for (const { role, fontRole, requestedWeight } of PAGE_ROLE_SEGMENTS) {
    const fontId = typography?.[fontRole];
    if (typeof fontId !== 'string') continue;
    const family = index.get(fontId);
    // 系统字体 / Astro Fonts API 字体不走子集分片，没有 DLC 可命中。
    if (!family) continue;
    const weight = resolveSegmentWeight(family.weights, requestedWeight);
    const segment = weight === null ? null : family.byWeight.get(weight);
    if (!segment) continue;
    for (const char of page[role] ?? '') {
      const codePoint = char.codePointAt(0);
      if (codePoint !== undefined && segment.dlc.has(codePoint) && !segment.base.has(codePoint)) {
        return true;
      }
    }
  }
  return false;
};

const compareFacesByFile = (left, right) => String(left?.file ?? '').localeCompare(String(right?.file ?? ''));

/**
 * 选择首屏 preload 的两个面：正文 text-core 与标题 display 各 1 个。
 * 用现有字体清单而不是手写文件名：字体分片名带内容哈希，重建后会变。
 * 选中字体没有独立 display 面（单字重 400 字族）时标题复用 400 正文面，不重复 preload。
 * @param {{
 *   faces?: Array<{ fontId?: string, weight?: number, role?: string, tier?: string, dlc?: boolean, file?: string, bytes?: number }> | null,
 *   typography?: { readable?: string } | null
 * }} input
 * @returns {Array<{ kind: 'text' | 'display', file: string, bytes?: number, fontId?: string, weight?: number, tier?: string }>}
 */
export const selectPreloadFaces = ({ faces, typography }) => {
  const readable = typography?.readable;
  if (typeof readable !== 'string' || !Array.isArray(faces)) return [];
  const familyFaces = faces.filter((face) => face && face.dlc !== true && face.fontId === readable);
  if (familyFaces.length === 0) return [];

  const weights = [...new Set(familyFaces.map((face) => Number(face.weight)).filter(Number.isFinite))].sort(
    (left, right) => left - right
  );
  const textWeight = resolveSegmentWeight(weights, 400);
  const textFaces = familyFaces
    .filter((face) => Number(face.weight) === textWeight && face.role === 'text')
    .sort(compareFacesByFile);
  const textFace = textFaces.find((face) => face.tier === 'core') ?? textFaces[0] ?? null;

  const displayWeight = resolveSegmentWeight(weights, 600);
  const displayFace =
    displayWeight === null
      ? null
      : familyFaces
          .filter((face) => Number(face.weight) === displayWeight && face.role === 'display')
          .sort(compareFacesByFile)[0] ?? null;

  const preloads = [];
  if (textFace) {
    preloads.push({
      kind: 'text',
      file: String(textFace.file ?? ''),
      bytes: textFace.bytes,
      fontId: textFace.fontId,
      weight: textFace.weight,
      tier: textFace.tier
    });
  }
  if (displayFace) {
    preloads.push({
      kind: 'display',
      file: String(displayFace.file ?? ''),
      bytes: displayFace.bytes,
      fontId: displayFace.fontId,
      weight: displayFace.weight,
      tier: displayFace.tier
    });
  }
  return preloads.filter((face) => face.file !== '');
};
