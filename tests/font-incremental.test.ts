import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { buildFontCss } from '../scripts/font/css.mjs';
import {
  FACE_COUNT_ANCHORS,
  INCREMENTAL_HIT_MARK,
  collectDerivedOutputProblems,
  collectFaceInventoryProblems,
  collectFaceSetProblems,
  collectIncrementalToolchain,
  evaluateIncremental,
  repairDerivedOutputs,
  toolchainDriftMessage
} from '../scripts/font/incremental.mjs';
import { createPythonShim, readShimCalls, shimSawFontOps } from '../scripts/font/python-shim.mjs';
import { formatRanges } from '../scripts/font/unicode-ranges.mjs';

/* PERF-BUILD-01：font:subset 的增量短路。
   契约（ac-10）：
   1. 输入未变（manifest.inputs 与当前字符集/源清单/管线配置哈希一致）、116 面文件齐全
      且字节数/sha256/文件名哈希对齐、派生文件一致 → 不启动 Python、零写入；
   2. 只看输入哈希不够：被手改或被合并冲突截断的分片必须让判定退回完整重建；
   3. 输入与分片一致但生成 CSS / 戳记不一致时，可以只重写派生文件（仍然不启动 Python）；
   4. 工具链版本变化（manifest.inputs.pythonToolchain）必须让判定退回完整重建；
   5. 117 面要有独立锚点（HEAD 清单 + base 35 / dlc 82）：自洽校验发现不了「清单和磁盘一起丢面」；
   6. 热跑口径 = 「不重写产物 + 不启动 font_ops.py 子集管线」；清单记录了 pythonToolchain 时
      允许 import/version 探测，用 Python 探针桩证明 font_ops 没有被调用；
   7. `--preflight-only` 的 Python 预检必须发生在删除 public/fonts 之前。

   文件系统层面的判定用临时目录注入路径验证；最后一条用真实仓库跑一次 font:subset，
   并用不存在的 FONT_PYTHON 证明没有走到 font_ops.py。 */

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

const TEMP_ROOTS: string[] = [];
afterAll(() => {
  for (const root of TEMP_ROOTS) rmSync(root, { recursive: true, force: true });
});

const createWorkspace = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'font-incremental-'));
  TEMP_ROOTS.push(root);
  const paths = {
    baseFonts: path.join(root, 'public', 'fonts', 'base'),
    dlcFonts: path.join(root, 'public', 'fonts', 'dlc'),
    baseCss: path.join(root, 'src', 'styles', 'fonts.generated.css'),
    dlcCss: path.join(root, 'src', 'styles', 'fonts.dlc.generated.css'),
    charsetCommon: path.join(root, 'tools', 'charset-common.txt'),
    charsetCommonStamp: path.join(root, 'tools', 'charset-common.sha256'),
    fontManifest: path.join(root, 'tools', 'font-manifest.json')
  };
  for (const directory of ['public/fonts/base', 'public/fonts/dlc', 'src/styles', 'tools']) {
    mkdirSync(path.join(root, ...directory.split('/')), { recursive: true });
  }
  return { root, paths };
};

type Workspace = ReturnType<typeof createWorkspace>;

const INPUTS = {
  charsetCommon: 'charset-common-hash',
  charsetBase: 'charset-base-hash',
  charsetRoles: 'charset-roles-hash',
  charsetFrequency: 'charset-frequency-hash',
  fontSourcesDigest: 'font-sources-digest',
  pipelineConfig: 'pipeline-config-hash'
};

/** 造一个与清单自洽的分片文件（字节数、sha256、文件名里的 hash8 都按内容算）。 */
const writeFace = (workspace: Workspace, { id, dlc, tier = 'core', bytes }: { id: string; dlc: boolean; tier?: string; bytes?: string }) => {
  const data = Buffer.from(bytes ?? `woff2:${id}`);
  const digest = sha256(data);
  const hash8 = digest.slice(0, 8);
  const name = `${id}.${hash8}.woff2`;
  const directory = dlc ? workspace.paths.dlcFonts : workspace.paths.baseFonts;
  writeFileSync(path.join(directory, name), data);
  const ranges = dlc ? [[0x3400, 0x3401]] : [[0x4e00, 0x4e01]];
  return {
    id,
    fontId: 'noto-serif-sc',
    family: 'Noto Serif SC',
    weight: 400,
    role: dlc ? 'dlc' : 'text',
    tier: dlc ? 'dlc' : tier,
    dlc,
    file: `/fonts/${dlc ? 'dlc' : 'base'}/${name}`,
    filePath: `public/fonts/${dlc ? 'dlc' : 'base'}/${name}`,
    bytes: data.length,
    sha256: digest,
    hash8,
    chars: 2,
    ranges,
    unicodeRange: formatRanges(ranges),
    unicodeRangeText: formatRanges(ranges)
  };
};

const buildManifest = (workspace: Workspace, { inputs = { ...INPUTS } }: { inputs?: Record<string,string|null> } = {}) => {
  // 固定两个面（base + DLC）：用 tuple 让 faces[0]/faces[1] 在类型上确定存在，
  // 避免 noUncheckedIndexedAccess 把断言写成非空断言。
  const faces = [
    writeFace(workspace, { id: 'noto-serif-sc-400-text-core-01', dlc: false }),
    writeFace(workspace, { id: 'noto-serif-sc-400-dlc-01', dlc: true })
  ] as const;
  const manifest: Record<string, unknown> = { schemaVersion: 2, inputs, faces: [...faces] };
  const css = buildFontCss(manifest);
  writeFileSync(workspace.paths.baseCss, css.baseCss);
  writeFileSync(workspace.paths.dlcCss, css.dlcCss);
  const charsetCommon = '正文一二三\n';
  writeFileSync(workspace.paths.charsetCommon, charsetCommon);
  writeFileSync(workspace.paths.charsetCommonStamp, `${sha256(charsetCommon)}\n`);
  return { manifest, faces, css, charsetCommon };
};

describe('PERF-BUILD-01：增量判定（临时目录注入）', () => {
  it('输入未变 + 分片齐全 + 派生文件一致 → skip（零写入）', async () => {
    const workspace = createWorkspace();
    const { manifest } = buildManifest(workspace);

    const verdict = await evaluateIncremental({
      manifest,
      currentInputs: { ...INPUTS },
      root: workspace.root,
      paths: workspace.paths
    });

    expect(verdict.mode).toBe('skip');
    expect(verdict.changedInputs).toEqual([]);
    expect(verdict.faceCount).toBe(2);
    expect(verdict.warnings).toEqual([]);
  });

  it('输入哈希变化 → rebuild，并点名变化的输入', async () => {
    const workspace = createWorkspace();
    const { manifest } = buildManifest(workspace);

    const verdict = await evaluateIncremental({
      manifest,
      currentInputs: { ...INPUTS, charsetCommon: 'changed' },
      root: workspace.root,
      paths: workspace.paths
    });

    expect(verdict.mode).toBe('rebuild');
    expect(verdict.changedInputs).toEqual(['charsetCommon']);
    expect(verdict.reasons[0]).toContain('charsetCommon');
  });

  it('被手改的分片让判定退回 rebuild（只看输入哈希会漏掉）', async () => {
    const workspace = createWorkspace();
    const { manifest, faces } = buildManifest(workspace);
    const face = faces[0];
    writeFileSync(path.join(workspace.root, face.filePath), Buffer.from('tampered-bytes'));

    const verdict = await evaluateIncremental({
      manifest,
      currentInputs: { ...INPUTS },
      root: workspace.root,
      paths: workspace.paths
    });

    expect(verdict.mode).toBe('rebuild');
    expect(verdict.reasons.join('\n')).toMatch(/字节数不一致|SHA-256 不一致/);
  });

  it('同名但内容不同的分片（合并冲突截断）也会被发现', async () => {
    const workspace = createWorkspace();
    const { manifest, faces } = buildManifest(workspace);
    const face = faces[0];
    const original = readFileSync(path.join(workspace.root, face.filePath));
    writeFileSync(path.join(workspace.root, face.filePath), original.subarray(0, original.length - 4));

    const problems = await collectFaceInventoryProblems(manifest, {
      root: workspace.root,
      paths: workspace.paths
    });

    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toMatch(/字节数不一致|SHA-256 不一致/);
  });

  it('清单之外的 woff2（孤儿分片）同样不能跳过', async () => {
    const workspace = createWorkspace();
    const { manifest } = buildManifest(workspace);
    writeFileSync(path.join(workspace.paths.dlcFonts, 'orphan.00000000.woff2'), Buffer.from('stale'));

    const verdict = await evaluateIncremental({
      manifest,
      currentInputs: { ...INPUTS },
      root: workspace.root,
      paths: workspace.paths
    });

    expect(verdict.mode).toBe('rebuild');
    expect(verdict.reasons.join('\n')).toContain('清单之外的 woff2');
  });

  it('派生 CSS 被手改 → repair，只按清单重写这一份（不启动 Python）', async () => {
    const workspace = createWorkspace();
    const { manifest, css } = buildManifest(workspace);
    writeFileSync(workspace.paths.baseCss, '/* corrupted */\n');

    const verdict = await evaluateIncremental({
      manifest,
      currentInputs: { ...INPUTS },
      root: workspace.root,
      paths: workspace.paths
    });

    expect(verdict.mode).toBe('repair');
    expect(verdict.mismatched).toEqual({ baseCss: true, dlcCss: false, stamp: false });

    const written = await repairDerivedOutputs({ manifest, mismatched: verdict.mismatched, paths: workspace.paths });
    expect(written).toHaveLength(1);
    expect(readFileSync(workspace.paths.baseCss, 'utf8')).toBe(css.baseCss);
    expect(readFileSync(workspace.paths.dlcCss, 'utf8')).toBe(css.dlcCss);
  });

  it('戳记丢失 → repair 只补戳记', async () => {
    const workspace = createWorkspace();
    const { manifest, charsetCommon } = buildManifest(workspace);
    rmSync(workspace.paths.charsetCommonStamp, { force: true });

    const derived = await collectDerivedOutputProblems(manifest, { paths: workspace.paths });
    expect(derived.mismatched).toEqual({ baseCss: false, dlcCss: false, stamp: true });

    await repairDerivedOutputs({ manifest, mismatched: derived.mismatched, paths: workspace.paths });
    expect(readFileSync(workspace.paths.charsetCommonStamp, 'utf8')).toBe(`${sha256(charsetCommon)}\n`);
  });

  it('工具链版本变化 → rebuild；清单没记录版本时不探测也不阻断', async () => {
    const workspace = createWorkspace();
    const recorded = { ...INPUTS, pythonToolchain: 'fonttools==4.59.0;brotli==1.1.0' };
    const { manifest } = buildManifest(workspace, { inputs: recorded });

    const changed = await evaluateIncremental({
      manifest,
      currentInputs: { ...INPUTS },
      toolchainCurrent: 'fonttools==4.60.0;brotli==1.1.0',
      root: workspace.root,
      paths: workspace.paths
    });
    expect(changed.mode).toBe('rebuild');
    expect(changed.reasons[0]).toContain('工具链版本变化');

    const same = await evaluateIncremental({
      manifest,
      currentInputs: { ...INPUTS },
      toolchainCurrent: 'fonttools==4.59.0;brotli==1.1.0',
      root: workspace.root,
      paths: workspace.paths
    });
    expect(same.mode).toBe('skip');

    const unavailable = await evaluateIncremental({
      manifest,
      currentInputs: { ...INPUTS },
      toolchainCurrent: null,
      root: workspace.root,
      paths: workspace.paths
    });
    expect(unavailable.mode).toBe('skip');
    expect(unavailable.warnings.join('\n')).toContain('fontTools/brotli');
  });

  it('清单 schema / faces 不成立时退回 rebuild（不做任何推测）', async () => {
    const workspace = createWorkspace();
    const { manifest } = buildManifest(workspace);

    const wrongSchema = await evaluateIncremental({
      manifest: { ...manifest, schemaVersion: 1 },
      currentInputs: { ...INPUTS },
      root: workspace.root,
      paths: workspace.paths
    });
    expect(wrongSchema.mode).toBe('rebuild');
    expect(wrongSchema.reasons[0]).toContain('schemaVersion');

    const noFaces = await evaluateIncremental({
      manifest: { ...manifest, faces: [] },
      currentInputs: { ...INPUTS },
      root: workspace.root,
      paths: workspace.paths
    });
    expect(noFaces.mode).toBe('rebuild');

    const noManifest = await evaluateIncremental({
      manifest: null,
      currentInputs: { ...INPUTS },
      root: workspace.root,
      paths: workspace.paths
    });
    expect(noManifest.mode).toBe('rebuild');
    expect(noManifest.reasons[0]).toContain('font-manifest');
  });
});

describe('PERF-BUILD-01：独立面数锚点', () => {
  const TOTAL_FACES = FACE_COUNT_ANCHORS.base + FACE_COUNT_ANCHORS.dlc;
  const facesOf = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `face-${index}`,
      dlc: index >= FACE_COUNT_ANCHORS.base,
      sha256: `sha-${index}`,
      bytes: 100 + index
    }));

  it('当前清单覆盖锚点且面数正确时不报问题', () => {
    const expected = { faces: facesOf(TOTAL_FACES) };
    expect(collectFaceSetProblems({ expected, current: expected })).toEqual([]);
  });

  it('清单被截断（少面）必须报错：自洽校验发现不了这种状态', () => {
    const expected = { faces: facesOf(TOTAL_FACES) };
    const current = { faces: facesOf(TOTAL_FACES).slice(0, 100) };

    const problems = collectFaceSetProblems({ expected, current });
    expect(problems.some((problem) => problem.includes('截断'))).toBe(true);
    expect(problems.some((problem) => problem.includes('缺少锚点分片'))).toBe(true);
    expect(problems.some((problem) => problem.includes('面数'))).toBe(true);
  });

  it('面数正确但 sha256/字节被改也必须报错', () => {
    const expected = { faces: facesOf(TOTAL_FACES) };
    const current = { faces: facesOf(TOTAL_FACES).map((face) => ({ ...face })) };
    const tampered = current.faces[7];
    expect(tampered).toBeDefined();
    if (!tampered) return;
    tampered.sha256 = 'tampered';
    tampered.bytes = 1;

    const problems = collectFaceSetProblems({ expected, current });
    expect(problems.some((problem) => problem.includes('sha256 与锚点不一致'))).toBe(true);
    expect(problems.some((problem) => problem.includes('字节数与锚点不一致'))).toBe(true);
  });

  it('HEAD 锚点不可读时退回面数锚点（base/dlc 仍然生效）', () => {
    const current = {
      faces: facesOf(TOTAL_FACES).filter((face) => face.dlc || Number(face.id.split('-')[1]) < FACE_COUNT_ANCHORS.base)
    };

    expect(collectFaceSetProblems({ expected: null, current })).toEqual([]);
    expect(collectFaceSetProblems({ expected: null, current: { faces: facesOf(TOTAL_FACES - 1) } }).length).toBeGreaterThan(0);
  });
});

describe('PERF-BUILD-01：工具链探测口径', () => {
  it('清单没有记录 pythonToolchain 时不探测 Python（零启动）', () => {
    let calls = 0;
    const signature = collectIncrementalToolchain(
      { inputs: { charsetCommon: 'x' } },
      {
        collect: () => {
          calls += 1;
          return { fontTools: '4.59.0', brotli: '1.1.0' };
        }
      }
    );

    expect(signature).toBeUndefined();
    expect(calls).toBe(0);
  });

  it('清单记录了 pythonToolchain 时才探测，并把版本格式化成签名', () => {
    let calls = 0;
    const signature = collectIncrementalToolchain(
      { inputs: { pythonToolchain: 'fonttools==4.59.0;brotli==1.1.0' } },
      {
        collect: () => {
          calls += 1;
          return { fontTools: '4.59.0', brotli: '1.1.0' };
        }
      }
    );

    expect(signature).toBe('fonttools==4.59.0;brotli==1.1.0');
    expect(calls).toBe(1);
  });
});

describe('PERF-BUILD-01：真实仓库的缓存命中路径', () => {
  /** 跑一次 font:subset（可注入清单路径 / 探针桩环境）。 */
  const runSubset = (env: Record<string, string>, args: string[] = []) => {
    const startedAt = Date.now();
    const run = spawnSync(process.execPath, [path.join('scripts', 'font-subset.mjs'), ...args], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, ...env },
      timeout: 120_000
    });
    return { run, elapsedMs: Date.now() - startedAt };
  };

  /** 探针桩环境：FONT_PYTHON 与 PATH 里的 python3 都指向桩。 */
  const shimEnv = (shim: ReturnType<typeof createPythonShim>) => ({
    ...shim.env,
    FONT_PYTHON: shim.command,
    PATH: `${shim.root}${path.delimiter}${process.env.PATH ?? ''}`
  });

  it('输入未变时 font:subset 不调用 font_ops.py（探针桩 marker 不存在），墙钟 <10s', () => {
    // 需要仓库处于「字体资产与输入一致」的稳态；不一致时先跑 npm run font:build。
    const shim = createPythonShim();
    const { run, elapsedMs } = runSubset(shimEnv(shim));

    expect(
      run.status,
      `font:subset 退出码 ${run.status}（需要子集化管线才会失败）。若字体资产过期，先跑 npm run font:build 并提交产物。\n${run.stdout}\n${run.stderr}`
    ).toBe(0);
    expect(run.stdout).toContain(INCREMENTAL_HIT_MARK);
    expect(`${run.stdout}${run.stderr}`).not.toContain('font_ops.py 完成');
    expect(shimSawFontOps(shim), '热跑启动了 font_ops.py 子集化管线').toBe(false);
    // 清单记录了 pythonToolchain（4.67.0/1.2.0）时，热跑只允许 import/version 探测（-c）。
    for (const call of readShimCalls(shim)) {
      expect(call, '热跑只允许 -c 形式的环境探测').toMatch(/^-c /);
      expect(call).not.toContain('font_ops.py');
    }
    expect(elapsedMs).toBeLessThan(10_000);
  });

  // 探测链优先项目内 .venv：真机上有可用 .venv 时，注入清单里的版本会与真实探测不一致、
  // 触发完整重建（会删 public/fonts 并跑 5 分钟 subset），所以这个注入式用例必须跳过。
  const projectVenvPath = path.join(process.cwd(), '.venv', 'bin', 'python');
  it.skipIf(existsSync(projectVenvPath))(
    '清单记录了 pythonToolchain 时热跑仍不调用 font_ops.py（只允许 import/version 探测）',
    () => {
    const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'tools', 'font-manifest.json'), 'utf8'));
    const shim = createPythonShim(); // 桩报告 fonttools==4.67.0;brotli==1.2.0，与注入的清单一致
    manifest.inputs = { ...manifest.inputs, pythonToolchain: 'fonttools==4.67.0;brotli==1.2.0' };
    const manifestDir = mkdtempSync(path.join(tmpdir(), 'font-manifest-injected-'));
    TEMP_ROOTS.push(manifestDir);
    const injectedManifest = path.join(manifestDir, 'font-manifest.json');
    writeFileSync(injectedManifest, JSON.stringify(manifest), 'utf8');

    const { run } = runSubset({ ...shimEnv(shim), FONT_MANIFEST_PATH: injectedManifest });

    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stdout).toContain(INCREMENTAL_HIT_MARK);
    expect(shimSawFontOps(shim), '热跑启动了 font_ops.py 子集化管线').toBe(false);
    const calls = readShimCalls(shim);
    expect(calls.length, '清单记录了工具链，热跑应只做 import/version 探测').toBeGreaterThan(0);
    for (const call of calls) {
      expect(call, '热跑只允许 -c 形式的环境探测').toMatch(/^-c /);
      expect(call).not.toContain('font_ops.py');
    }
    }
  );

  it('--preflight-only 的 Python 预检发生在删除 public/fonts 之前（找不到 Python 时不删产物）', () => {
    const baseDir = path.join(process.cwd(), 'public', 'fonts', 'base');
    const dlcDir = path.join(process.cwd(), 'public', 'fonts', 'dlc');
    const countFaces = () => [readdirSync(baseDir).length, readdirSync(dlcDir).length];
    const before = countFaces();

    const brokenShim = createPythonShim({ mode: 'fail' });
    const { run } = runSubset(
      {
        ...brokenShim.env,
        FONT_PYTHON: path.join(brokenShim.root, 'no-such-python'),
        PATH: `${brokenShim.root}${path.delimiter}${process.env.PATH ?? ''}`
      },
      ['--force', '--preflight-only']
    );

    expect(countFaces(), '预检失败时 public/fonts 不能被删除').toEqual(before);
    // 项目内 .venv 可用时预检会成功（exit 0），但那也不会删产物；
    // 没有 .venv 时探测链全部失败，必须 exit 1 并给出 HINT。
    const projectVenv = path.join(process.cwd(), '.venv', 'bin', 'python');
    if (!existsSync(projectVenv)) {
      expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(1);
      expect(`${run.stdout}${run.stderr}`).toContain('探测顺序');
    }
  });
});

describe('PERF-BUILD-01：工具链漂移时只报错、不触发重建', () => {
  it('漂移检测是纯函数：一致返回 null、不一致返回可读提示', () => {
    expect(toolchainDriftMessage(undefined, { fontTools: '4.67.0', brotli: '1.2.0' })).toBeNull();
    expect(
      toolchainDriftMessage('fonttools==4.67.0;brotli==1.2.0', { fontTools: '4.67.0', brotli: '1.2.0' })
    ).toBeNull();
    const message = toolchainDriftMessage('fonttools==4.67.0;brotli==1.2.0', {
      fontTools: '4.59.0',
      brotli: '1.1.0'
    });
    expect(message).toContain('Python 工具链漂移');
    expect(message).toContain('4.67.0');
    expect(message).toContain('4.59.0');
  });
});
