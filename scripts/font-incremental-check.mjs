import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { promises as fs, rmSync } from 'node:fs';

import { PATHS } from './font/config.mjs';
import {
  FACE_COUNT_ANCHORS,
  INCREMENTAL_HIT_MARK,
  collectDerivedOutputProblems,
  collectFaceInventoryProblems,
  collectFaceSetProblems,
  evaluateIncremental,
  toolchainDriftMessage,
  readManifestIfPresent
} from './font/incremental.mjs';
import { createPythonShim, readShimCalls, shimSawFontOps } from './font/python-shim.mjs';
import { collectInputHashes, diffInputs } from './font/inputs.mjs';
import { TOOLCHAIN_INPUT_KEY } from './font/python.mjs';
import { isThemeSourceRepo } from './lib/repo-identity.mjs';

/* font-incremental-check：机械断言 PERF-BUILD-01 的增量短路真的生效（ac-10）。
   口径（ac-10）：热跑「不重写产物、不启动 font_ops 子集管线，墙钟 <10s」。
   注意清单记录了 pythonToolchain 时，热跑会做 import/version **探测**（两次 -c 调用），
   这是允许的；被禁止的是启动 font_ops.py 子集化管线。

   判据不是「日志里说了什么」，而是四条可证伪的事实：
   1. 前置状态：manifest.inputs 与当前输入一致、116 面齐全且 sha256 对齐、派生文件一致
      （不一致时先跑 npm run font:build，本检查只验证稳态）；
   2. 独立锚点：从 `git show HEAD:tools/font-manifest.json` 取期望的 face 名 + sha256 集合，
      断言当前清单覆盖它且未截断（自洽校验证明不了「清单和磁盘一起丢了面」）；另有 base 34 / dlc 82 硬锚点；
   3. 用 Python 探针桩（PATH/FONT_PYTHON 都指向桩）跑 font:subset 仍然 exit 0：
      桩放行 import/version 探测，一旦参数含 font_ops.py 就写 marker 并 exit 42；
      结束时 marker 不存在 = 没有启动子集化管线；
   4. 这次运行没有重写任何产物（public/fonts、manifest、生成 CSS、字符集戳记的 mtime/size 不变），
      墙钟在预算内（默认 10s，全量基线 226.7s）。

   用法：
     node scripts/font-incremental-check.mjs            # 默认预算 10s
     node scripts/font-incremental-check.mjs --verbose  # 同时打印 font:subset 的完整输出
     node scripts/font-incremental-check.mjs --budget-ms=15000
   退出码：0 通过；1 失败（附下一步命令）。 */

const args = new Set(process.argv.slice(2));
const VERBOSE = args.has('--verbose');
const HELP = args.has('--help') || args.has('-h');
const BUDGET_MS = (() => {
  const raw = process.argv.find((arg) => arg.startsWith('--budget-ms='));
  if (!raw) return 10_000;
  const value = Number(raw.slice('--budget-ms='.length));
  return Number.isFinite(value) && value > 0 ? value : 10_000;
})();

/** 全量 font:subset 的基线（审计实测 tools/fonts-src/.cache/build plan→result 的墙钟）。 */
const BASELINE_MS = 226_700;

const TRACED_FILES = () => [
  PATHS.fontManifest,
  PATHS.charsetCommon,
  PATHS.charsetCommonStamp,
  PATHS.charsetRoles,
  PATHS.baseCss,
  PATHS.dlcCss
];

const relative = (filePath) => path.relative(process.cwd(), filePath);

const listFontFiles = async () => {
  const entries = await fs.readdir(PATHS.publicFonts, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    // 当前支持的 Node 上 Dirent 用 parentPath；不再回退到已废弃的 entry.path（ts6385）。
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
};

/** 仓库里 tracked 的清单路径（锚点固定读它，不受 FONT_MANIFEST_PATH 影响）。 */
const TRACKED_MANIFEST = 'tools/font-manifest.json';

/** 从 HEAD 取清单作为独立锚点；不是 git 仓库 / HEAD 里没有清单时返回 null。 */
const readHeadManifest = () => {
  // 清单有 2MB 级大小，默认 1MB maxBuffer 会 ENOBUFS。
  const run = spawnSync('git', ['show', `HEAD:${TRACKED_MANIFEST}`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  if (run.status !== 0 || !run.stdout) return null;
  try {
    return JSON.parse(run.stdout);
  } catch {
    return null;
  }
};

/** 产物快照：mtime + size。任何一次重写都会变，比再算一遍 sha256 便宜。 */
const snapshotArtifacts = async () => {
  const files = [...(await listFontFiles()), ...TRACED_FILES()];
  const snapshot = new Map();
  for (const filePath of files) {
    try {
      const stats = await fs.stat(filePath);
      snapshot.set(filePath, `${stats.mtimeMs}:${stats.size}`);
    } catch {
      snapshot.set(filePath, 'missing');
    }
  }
  return snapshot;
};

const diffSnapshots = (before, after) => {
  const changed = [];
  for (const [filePath, value] of before) {
    if (after.get(filePath) !== value) changed.push(filePath);
  }
  for (const filePath of after.keys()) {
    if (!before.has(filePath)) changed.push(filePath);
  }
  return changed;
};

const printHelp = () => {
  console.log('font-incremental-check：断言 font:subset 在输入未变时走增量短路（不启动 Python）。');
  console.log('  --verbose        打印 font:subset 的完整输出');
  console.log('  --budget-ms=N    热跑墙钟预算，默认 10000');
};

const fail = (lines) => {
  for (const line of lines) console.error(`[font-incremental-check] ${line}`);
  process.exit(1);
};

const main = async () => {
  if (HELP) {
    printHelp();
    return;
  }

  // ---- 1. 前置状态：本检查只验证稳态（字体资产与输入一致） ----
  const manifest = await readManifestIfPresent();
  if (!manifest) {
    fail([
      '缺少 tools/font-manifest.json：先运行 npm run font:build 生成并提交字体资产。',
      '- fix: FONT_PYTHON=/path/to/python npm run font:build'
    ]);
  }
  const currentInputs = await collectInputHashes();
  const changedInputs = diffInputs(manifest.inputs ?? {}, currentInputs).filter(
    (key) => key !== TOOLCHAIN_INPUT_KEY
  );
  const inventoryProblems = await collectFaceInventoryProblems(manifest);
  const derived = await collectDerivedOutputProblems(manifest);

  if (changedInputs.length > 0 || inventoryProblems.length > 0 || derived.problems.length > 0) {
    const lines = ['字体资产当前不处于「输入未变」的稳态，无法验证增量短路：'];
    if (changedInputs.length > 0) lines.push(`- 输入变化: ${changedInputs.join(', ')}`);
    for (const problem of inventoryProblems.slice(0, 12)) lines.push(`- ${problem}`);
    for (const problem of derived.problems.slice(0, 6)) lines.push(`- ${problem}`);
    lines.push('- fix: FONT_PYTHON=/path/to/python npm run font:build（然后提交产物）');
    fail(lines);
  }

  // ---- 1b. 独立锚点：HEAD 清单 + 硬编码面数，发现「清单被截断/换面」 ----
  const headManifest = readHeadManifest();
  // 硬面数锚点（base 35 / dlc 82）是主题默认字体集的口径：站点少选几个字体家族就会
  // 合法地少于这个数，所以只在主题源仓库生效。HEAD 清单锚点对所有仓库都成立。
  const anchorProblems = collectFaceSetProblems({
    expected: headManifest,
    current: manifest,
    counts: isThemeSourceRepo() ? undefined : null
  });
  const anchorLabel = headManifest
    ? `HEAD 清单 ${headManifest.faces.length} 面`
    : `仅面数锚点（HEAD 清单不可读）`;
  if (anchorProblems.length > 0) {
    fail([
      `当前清单与独立锚点不一致（${anchorLabel}）：`,
      ...anchorProblems.slice(0, 12).map((problem) => `- ${problem}`),
      '- fix: 恢复被删/被改的分片与清单，或按锚点重新生成产物'
    ]);
  }

  const verdict = await evaluateIncremental({ manifest, currentInputs });
  if (verdict.mode !== 'skip') {
    fail([`增量判定不是 skip（实际 ${verdict.mode}）：`, ...verdict.reasons.map((reason) => `- ${reason}`)]);
  }

  // ---- 2. 快照产物 → 用 Python 探针桩跑 font:subset ----
  const before = await snapshotArtifacts();
  const shim = createPythonShim();

  // ---- 1c. 工具链预检：桩报告的版本必须与清单记录一致 ----
  // 曾经的事故：清单记 4.67、桩报 4.59，热跑判定 mismatch 后 font:subset 走完整重建分支，
  // 先删 public/fonts 再被桩挡下 → 116 面被删。这里先比对，漂移时只报错、不 spawn。
  const drift = toolchainDriftMessage(manifest.inputs?.[TOOLCHAIN_INPUT_KEY], shim.report);
  if (drift) {
    fail([
      `${drift}。`,
      '- 不启动 font:subset（避免在漂移态触发完整重建并删除产物）。',
      '- fix: FONT_PYTHON=/path/to/python npm run font:build（确认 116 面 sha256 不变），再重跑本检查'
    ]);
  }

  const startedAt = process.hrtime.bigint();
  const run = spawnSync(process.execPath, [path.join('scripts', 'font-subset.mjs')], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ...shim.env,
      FONT_PYTHON: shim.command,
      // 探测链第二跳（PATH 里的 python3）也命中同一个桩，避免机器上的真 Python 让证明失效。
      PATH: `${shim.root}${path.delimiter}${process.env.PATH ?? ''}`
    },
    timeout: Math.max(BUDGET_MS * 6, 60_000)
  });
  const elapsedMs = Number((process.hrtime.bigint() - startedAt) / 1_000_000n);
  const shimCalls = readShimCalls(shim);
  const fontOpsCalled = shimSawFontOps(shim);

  if (VERBOSE || run.status !== 0) {
    if (run.stdout) console.log(run.stdout.trimEnd());
    if (run.stderr) console.error(run.stderr.trimEnd());
  }

  const after = await snapshotArtifacts();
  const rewritten = diffSnapshots(before, after);

  // ---- 3. 断言 ----
  const problems = [];
  if (run.error) problems.push(`font:subset 启动失败: ${run.error.message}`);
  if (run.status !== 0) {
    problems.push(
      `font:subset 退出码 ${run.status ?? '(null)'}：需要 Python 的路径才会失败，说明没有命中增量短路`
    );
  }
  const stdout = run.stdout ?? '';
  if (!stdout.includes(INCREMENTAL_HIT_MARK)) {
    problems.push(`font:subset 输出缺少增量命中标记 ${INCREMENTAL_HIT_MARK}`);
  }
  for (const marker of ['font_ops.py 完成', '[font] python:']) {
    if (`${stdout}${run.stderr ?? ''}`.includes(marker)) {
      problems.push(`font:subset 输出出现 Python 子集化路径标记「${marker}」：短路没有生效`);
    }
  }
  if (fontOpsCalled) {
    problems.push('探针桩记录到 font_ops.py 被调用：热跑启动了子集化管线（marker 已写入）');
  }
  const nonProbeCalls = shimCalls.filter((callLine) => !callLine.startsWith('-c'));
  if (nonProbeCalls.length > 0) {
    problems.push(`热跑只允许 import/version 探测（-c …），但桩收到非探测调用：${nonProbeCalls[0].slice(0, 120)}`);
  }
  if (elapsedMs > BUDGET_MS) {
    problems.push(`热跑 ${elapsedMs}ms 超过预算 ${BUDGET_MS}ms（全量基线 ${BASELINE_MS}ms）`);
  }
  if (rewritten.length > 0) {
    problems.push(`增量运行不应重写产物，但以下文件变了：${rewritten.slice(0, 12).join(', ')}`);
  }

  if (problems.length > 0) {
    fail([...problems, '- fix: 检查 scripts/font/incremental.mjs 与 scripts/font-subset.mjs 的短路分支']);
  }

  // ---- 4. 报告 ----
  const faces = manifest.faces.length;
  const baseFaces = manifest.faces.filter((face) => !face.dlc).length;
  console.log('[font-incremental-check] OK');
  console.log(`- 输入哈希: ${Object.keys(currentInputs).length} 项与清单一致（${Object.keys(currentInputs).join(', ')}）`);
  console.log(
    `- 面清单: ${faces} 个 woff2 齐全（base ${baseFaces} / dlc ${faces - baseFaces}，字节数 + sha256 + 文件名哈希一致）`
  );
  console.log(
    `- 独立锚点: ${anchorLabel}（base ${FACE_COUNT_ANCHORS.base} / dlc ${FACE_COUNT_ANCHORS.dlc}）覆盖一致、未截断`
  );
  console.log(`- 派生文件: ${relative(PATHS.baseCss)} / ${relative(PATHS.dlcCss)} / ${relative(PATHS.charsetCommonStamp)} 与清单一致`);
  console.log(
    `- 短路: font:subset 退出 0，打印 ${INCREMENTAL_HIT_MARK}，墙钟 ${elapsedMs}ms（预算 ${BUDGET_MS}ms，全量基线 ${BASELINE_MS}ms）`
  );
  console.log(
    `- Python: 未启动 font_ops.py 子集管线（探针桩记录 ${shimCalls.length} 次探测、0 次 font_ops；` +
      '清单记录了 pythonToolchain 时允许 import/version 探测）'
  );
  console.log(`- 产物: 0 个文件被重写（${before.size} 个跟踪文件的 mtime/size 未变）`);
  rmSync(shim.root, { recursive: true, force: true });
};

await main();
