import path from 'node:path';

import { buildFontCss } from './css.mjs';
import { MANIFEST_SCHEMA_VERSION } from './manifest.mjs';
import { PATHS } from './config.mjs';
import { collectFaceFilesProblems } from './face-files.mjs';
import { diffInputs } from './inputs.mjs';
import { exists, listFiles, readJson, readText, sha256Text, writeText } from './io.mjs';
import {
  TOOLCHAIN_INPUT_KEY,
  collectFontToolchain,
  formatToolchainSignature
} from './python.mjs';

/* font:subset 的增量短路判定（纯判定 + 少量读盘，不启动 Python）。
   背景：一次全量 font:subset 约 226.7s，其中 88% 是 4 个 source 的 measure 阶段；
   但字体重建只在「字符集 / 源清单 / 管线配置 / 工具链版本」变化时才需要。
   输入没变时重复删除 23MB 分片再逐个 subset 是纯浪费。

   判据分三层，任一层不满足都不能短路：
   1. 输入哈希（manifest.inputs）与当前字符集/源清单/管线配置一致；
   2. 全部分片文件齐全且字节数、SHA-256、文件名哈希、URL 目录都与清单一致
      —— 只看哈希会漏掉被手改/被合并冲突截断的分片；
   3. 由清单派生的生成文件（两份 CSS、charset-common.sha256 戳记）与清单一致。

   第 1、2 层通过但第 3 层不过时，只需要按清单重写派生文件（repair），
   仍然不用启动 Python；三层的文件写入路径都是「按需写」，命中时零写入，
   因此增量运行不会让已提交产物产生 diff。 */

/**
 * 路径覆盖：默认 PATHS。测试会注入临时目录，只需要提供该函数用到的键，
 * 所以类型是 Partial —— 生产调用不传，等价于完整 PATHS。
 * @typedef {Partial<typeof PATHS>} FontPaths
 */

/** 命中缓存、什么都没写时的日志标记（scripts/font-incremental-check.mjs 机械断言它）。 */
export const INCREMENTAL_HIT_MARK = 'incremental-hit';
/** 输入未变但派生文件需要按清单修复时的日志标记。 */
export const INCREMENTAL_REPAIR_MARK = 'incremental-repair';
/** 需要完整重建（启动 Python）时的日志标记。 */
export const INCREMENTAL_REBUILD_MARK = 'incremental-rebuild';

/** 派生产物：清单 → 磁盘文件的对应关系。 */
const DERIVED_OUTPUTS = (paths = PATHS) => [
  ['baseCss', paths.baseCss],
  ['dlcCss', paths.dlcCss]
];

/**
 * 核验分片清单与磁盘：文件齐全、字节数/sha256/文件名哈希一致，且目录里没有清单之外的 woff2。
 * @param {object} manifest
 * @param {{ root?: string, paths?: FontPaths }} [options]
 * @returns {Promise<string[]>} 问题列表（空数组 = 全部分片与清单一致）
 */
export const collectFaceInventoryProblems = async (
  manifest,
  { root = process.cwd(), paths = PATHS } = {}
) => {
  const faces = Array.isArray(manifest?.faces) ? manifest.faces : [];
  const problems = await collectFaceFilesProblems(faces, { root });
  const expected = new Set(faces.map((face) => path.resolve(root, face.filePath)));
  const scanned = [
    ...(await listFiles(paths.baseFonts, ['.woff2'])),
    ...(await listFiles(paths.dlcFonts, ['.woff2']))
  ];
  for (const filePath of scanned) {
    if (!expected.has(path.resolve(filePath))) {
      problems.push(`public/fonts 有清单之外的 woff2: ${path.relative(root, filePath)}`);
    }
  }
  if (scanned.length !== faces.length) {
    problems.push(`public/fonts 的 woff2 数量 ${scanned.length} 与清单 faces ${faces.length} 不一致`);
  }
  return problems;
};

/**
 * 核验由清单派生的文件：两份生成 CSS 与 charset-common.sha256 戳记。
 * @param {object} manifest
 * @param {{ paths?: FontPaths }} [options]
 * @returns {Promise<{ problems: string[], mismatched: { baseCss: boolean, dlcCss: boolean, stamp: boolean } }>}
 */
export const collectDerivedOutputProblems = async (manifest, { paths = PATHS } = {}) => {
  const problems = [];
  const mismatched = { baseCss: false, dlcCss: false, stamp: false };
  const expected = buildFontCss(manifest);
  for (const [key, filePath] of DERIVED_OUTPUTS(paths)) {
    const wanted = key === 'baseCss' ? expected.baseCss : expected.dlcCss;
    let actual = null;
    try {
      actual = await readText(filePath);
    } catch {
      actual = null;
    }
    if (actual !== wanted) {
      mismatched[key] = true;
      problems.push(`${path.relative(process.cwd(), filePath)} 与 manifest 不一致`);
    }
  }

  // 戳记是「charset-common.txt 与已生成的分片同步」的唯一证据，增量判定必须一起核。
  let charsetCommonText = null;
  try {
    charsetCommonText = await readText(paths.charsetCommon);
  } catch {
    mismatched.stamp = true;
    problems.push(`缺少 ${path.relative(process.cwd(), paths.charsetCommon)}`);
  }
  if (charsetCommonText !== null) {
    const wanted = `${sha256Text(charsetCommonText)}\n`;
    let actual = null;
    try {
      actual = await readText(paths.charsetCommonStamp);
    } catch {
      actual = null;
    }
    if (actual !== wanted) {
      mismatched.stamp = true;
      problems.push(
        `${path.relative(process.cwd(), paths.charsetCommonStamp)} 与 ` +
          `${path.relative(process.cwd(), paths.charsetCommon)} 不一致`
      );
    }
  }
  return { problems, mismatched };
};

/**
 * 增量判定用的工具链签名：清单没有记录 `pythonToolchain` 时**不探测**（保持零 Python 启动）；
 * 记录了才探测，探测不到返回 null（交给 evaluateIncremental 降级为 warning）。
 * @param {object | null} manifest
 * @param {{ collect?: () => object | null }} [options] 单测可注入假的探测函数
 * @returns {string | null | undefined} undefined = 未探测（清单没记录）
 */
export const collectIncrementalToolchain = (manifest, { collect = collectFontToolchain } = {}) => {
  if (!manifest?.inputs?.[TOOLCHAIN_INPUT_KEY]) return undefined;
  return formatToolchainSignature(collect());
};

/** 119 面的独立锚点：base 37 / dlc 82（与 font:check 的 OK 行、manifest 提交物一致）。 */
export const FACE_COUNT_ANCHORS = { base: 37, dlc: 82 };

/**
 * 用独立锚点（HEAD 的 manifest 或硬编码面数）校验当前清单，防止「清单被截断但仍自洽」。
 * 自洽校验只能证明「清单 == 磁盘」，证明不了「清单没丢面」——被删掉的面在两边都消失。
 * @param {{ expected?: object | null, current?: object | null, counts?: { base: number, dlc: number } | null }} input
 * @returns {string[]} 问题列表（空数组 = 当前清单覆盖锚点且未截断）
 */
export const collectFaceSetProblems = ({ expected = null, current = null, counts = FACE_COUNT_ANCHORS } = {}) => {
  const problems = [];
  const currentFaces = Array.isArray(current?.faces) ? current.faces : [];
  const expectedFaces = Array.isArray(expected?.faces) ? expected.faces : [];
  const currentById = new Map();
  for (const face of currentFaces) {
    if (currentById.has(face.id)) {
      problems.push(`清单存在重复分片 id: ${face.id}`);
      continue;
    }
    currentById.set(face.id, face);
  }

  for (const face of expectedFaces) {
    const actual = currentById.get(face.id);
    if (!actual) {
      problems.push(`清单缺少锚点分片: ${face.id}`);
      continue;
    }
    if (actual.sha256 !== face.sha256) problems.push(`分片 sha256 与锚点不一致: ${face.id}`);
    if (actual.bytes !== face.bytes) {
      problems.push(`分片字节数与锚点不一致: ${face.id}（锚点 ${face.bytes}，当前 ${actual.bytes}）`);
    }
  }
  if (currentFaces.length < expectedFaces.length) {
    problems.push(`清单被截断: ${currentFaces.length} 面 < 锚点 ${expectedFaces.length} 面`);
  }
  if (counts) {
    const baseFaces = currentFaces.filter((face) => !face.dlc).length;
    const dlcFaces = currentFaces.filter((face) => face.dlc).length;
    if (baseFaces !== counts.base) problems.push(`base 面数 ${baseFaces} 与锚点 ${counts.base} 不一致`);
    if (dlcFaces !== counts.dlc) problems.push(`dlc 面数 ${dlcFaces} 与锚点 ${counts.dlc} 不一致`);
  }
  return problems;
};

/**
 * 判定 font:subset 能否跳过 Python。
 * @param {{
 *   manifest: object | null,
 *   currentInputs: Record<string, string | null>,
 *   toolchainCurrent?: string | null | undefined,
 *   root?: string,
 *   paths?: FontPaths
 * }} input
 *   toolchainCurrent：清单记录了 pythonToolchain 时才需要探测（undefined = 未探测，null = 探测不到环境）。
 * @returns {Promise<{
 *   mode: 'skip' | 'repair' | 'rebuild',
 *   reasons: string[],
 *   warnings: string[],
 *   changedInputs: string[],
 *   faceCount: number,
 *   mismatched: { baseCss: boolean, dlcCss: boolean, stamp: boolean }
 * }>}
 */
export const evaluateIncremental = async ({
  manifest,
  currentInputs,
  toolchainCurrent,
  root = process.cwd(),
  paths = PATHS
}) => {
  const warnings = [];
  const reasons = [];
  const mismatched = { baseCss: false, dlcCss: false, stamp: false };
  const faces = Array.isArray(manifest?.faces) ? manifest.faces : [];

  if (!manifest) {
    return {
      mode: 'rebuild',
      reasons: ['缺少 tools/font-manifest.json（首次构建）'],
      warnings,
      changedInputs: [],
      faceCount: 0,
      mismatched
    };
  }
  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    return {
      mode: 'rebuild',
      reasons: [`manifest schemaVersion=${manifest.schemaVersion}，期望 ${MANIFEST_SCHEMA_VERSION}`],
      warnings,
      changedInputs: [],
      faceCount: faces.length,
      mismatched
    };
  }
  if (faces.length === 0) {
    return {
      mode: 'rebuild',
      reasons: ['manifest 没有 faces'],
      warnings,
      changedInputs: [],
      faceCount: 0,
      mismatched
    };
  }

  // 1. 输入哈希。pythonToolchain 由工具链判定单独处理（与 font:check 的口径一致）：
  //    本机没有 fontTools/brotli 时无法校验版本，不能把它当成「输入变了」。
  const changedInputs = diffInputs(manifest.inputs ?? {}, currentInputs).filter(
    (key) => key !== TOOLCHAIN_INPUT_KEY
  );

  // 2. 工具链版本：既影响 WOFF2 字节，也影响能否重建。清单没有记录时不探测（保持零 Python 启动）。
  const recordedToolchain = manifest.inputs?.[TOOLCHAIN_INPUT_KEY] ?? null;
  if (recordedToolchain) {
    if (toolchainCurrent === undefined) {
      warnings.push('清单记录了 pythonToolchain，但增量判定没有探测当前版本（跳过工具链校验）');
    } else if (toolchainCurrent === null) {
      warnings.push(
        `当前环境没有可用的 fontTools/brotli，无法校验清单记录的工具链（${recordedToolchain}）；font:check 会提示`
      );
    } else if (toolchainCurrent !== recordedToolchain) {
      reasons.push(`工具链版本变化（清单 ${recordedToolchain} → 当前 ${toolchainCurrent}）`);
    }
  }

  if (changedInputs.length > 0) {
    reasons.push(`字体输入变化: ${changedInputs.join(', ')}`);
  }
  if (reasons.length > 0) {
    return { mode: 'rebuild', reasons, warnings, changedInputs, faceCount: faces.length, mismatched };
  }

  // 3. 全部分片清单（文件齐全 + 字节数 + sha256 + 无孤儿文件）。
  const inventoryProblems = await collectFaceInventoryProblems(manifest, { root, paths });
  if (inventoryProblems.length > 0) {
    return {
      mode: 'rebuild',
      reasons: [`分片文件与清单不一致（${inventoryProblems.length} 项）`, ...inventoryProblems.slice(0, 8)],
      warnings,
      changedInputs,
      faceCount: faces.length,
      mismatched
    };
  }

  // 4. 派生文件。输入与分片都对得上时，CSS/戳记可以由清单直接重建，不需要 Python。
  const derived = await collectDerivedOutputProblems(manifest, { paths });
  if (derived.problems.length > 0) {
    return {
      mode: 'repair',
      reasons: derived.problems,
      warnings,
      changedInputs,
      faceCount: faces.length,
      mismatched: derived.mismatched
    };
  }

  return {
    mode: 'skip',
    reasons: [],
    warnings,
    changedInputs,
    faceCount: faces.length,
    mismatched: derived.mismatched
  };
};

/**
 * 按清单重写派生文件（repair 模式）。只写与清单不一致的那几个文件。
 * @param {{ manifest: object, mismatched: { baseCss: boolean, dlcCss: boolean, stamp: boolean }, paths?: FontPaths }} input
 * @returns {Promise<string[]>} 实际写入的路径（相对仓库根）
 */
export const repairDerivedOutputs = async ({ manifest, mismatched, paths = PATHS }) => {
  const written = [];
  if (mismatched.baseCss || mismatched.dlcCss) {
    const expected = buildFontCss(manifest);
    for (const [key, filePath] of DERIVED_OUTPUTS(paths)) {
      if (!mismatched[key]) continue;
      await writeText(filePath, key === 'baseCss' ? expected.baseCss : expected.dlcCss);
      written.push(path.relative(process.cwd(), filePath));
    }
  }
  if (mismatched.stamp) {
    const charsetCommonText = await readText(paths.charsetCommon);
    await writeText(paths.charsetCommonStamp, `${sha256Text(charsetCommonText)}\n`);
    written.push(path.relative(process.cwd(), paths.charsetCommonStamp));
  }
  return written;
};

/** 读清单（不存在时返回 null，供增量判定入口使用）。 */
export const readManifestIfPresent = async () => {
  if (!exists(PATHS.fontManifest)) return null;
  try {
    return await readJson(PATHS.fontManifest);
  } catch {
    return null;
  }
};

/**
 * 工具链漂移判定：清单记录的 pythonToolchain 与探针桩报告不一致时返回提示，否则 null。
 * 把「漂移时只报错、不 spawn 重建」的逻辑抽成纯函数，便于单测回归（此前漂移会触发
 * font:subset 删除 public/fonts 后被桩挡下的破坏性路径）。
 */
export const toolchainDriftMessage = (recorded, report) => {
  if (!recorded || !report) return null;
  const current = formatToolchainSignature(report);
  if (!current) return null;
  if (recorded === current) return null;
  return `Python 工具链漂移：清单记录 ${recorded}，探针桩报告 ${current}`;
};
