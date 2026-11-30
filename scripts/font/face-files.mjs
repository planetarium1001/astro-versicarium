import path from 'node:path';
import { promises as fs } from 'node:fs';

import { sha256File } from './io.mjs';

/* 116 个分片（face）文件的核验，font:check 与 font:subset 的增量短路共用一份实现。
   判据是「清单 == 磁盘」：文件存在、字节数、SHA-256、文件名里的内容哈希、URL 目录，
   任何一项不一致都返回一条可直接打印的问题描述（文案由 font:check 决定如何汇总）。

   为什么必须核验文件而不只比输入哈希：
   分片文件是提交物，可能被手改、被合并冲突截断、被「只提交了部分产物」漏掉；
   只看 manifest.inputs 会把这些状态当成「输入未变 → 无需重建」。 */

/** 解析 face 的绝对路径（manifest 的 filePath 相对仓库根）。 */
export const faceFilePath = (face, root = process.cwd()) => path.join(root, face.filePath);

/**
 * 核验单个 face 文件；返回问题列表（空数组 = 一致）。
 * @param {object} face manifest.faces 的条目
 * @param {{ root?: string }} [options]
 */
export const collectFaceFileProblems = async (face, { root = process.cwd() } = {}) => {
  const problems = [];
  const filePath = faceFilePath(face, root);
  let stats;
  try {
    stats = await fs.stat(filePath);
  } catch {
    problems.push(`face 文件缺失: ${face.filePath}`);
    return problems;
  }
  if (stats.size !== face.bytes) {
    problems.push(`face 字节数不一致: ${face.filePath} manifest=${face.bytes} 实际=${stats.size}`);
  }
  if ((await sha256File(filePath)) !== face.sha256) {
    problems.push(`face SHA-256 不一致: ${face.filePath}`);
  }
  const basename = path.basename(face.filePath);
  if (!basename.includes(`.${face.hash8}.woff2`)) {
    problems.push(`face 文件名缺少内容哈希: ${basename}（期望 .${face.hash8}.woff2）`);
  }
  const expectedPrefix = `/fonts/${face.dlc ? 'dlc' : 'base'}/`;
  if (!face.file.startsWith(expectedPrefix)) {
    problems.push(`face URL 目录错误: ${face.file}（期望 ${expectedPrefix}...）`);
  }
  if (face.file !== `${expectedPrefix}${basename}`) {
    problems.push(`face URL 与文件不一致: ${face.file} vs ${basename}`);
  }
  if (!face.unicodeRange) {
    problems.push(`face 缺少 unicode-range: ${face.id}`);
  }
  return problems;
};

/**
 * 核验整个清单的 face 文件；返回问题列表。
 * @param {object[]} faces
 * @param {{ root?: string }} [options]
 */
export const collectFaceFilesProblems = async (faces, { root = process.cwd() } = {}) => {
  const problems = [];
  for (const face of faces) {
    problems.push(...(await collectFaceFileProblems(face, { root })));
  }
  return problems;
};
