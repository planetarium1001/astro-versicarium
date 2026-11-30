import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  TOOLCHAIN_INPUT_KEY,
  collectFontToolchain,
  compareToolchainInputs,
  describeToolchainStatus,
  fontPythonCandidates,
  formatFontPythonHint,
  formatToolchainSignature,
  parseToolchainReport,
  parseToolchainSignature,
  probeFontPython,
  projectVenvPythonPath,
  readFontToolchain as readFontToolchainUntyped,
  resolveFontPython,
  resolveFontPythonDetailed as resolveFontPythonDetailedUntyped
} from '../scripts/font/python.mjs';

/* PERF-BUILD-03：font:build 的解释器解析与版本锁。
   契约：
   - 探测链固定为「项目内 .venv → FONT_PYTHON → PATH 里的 python3」，不再指向任何 /tmp 路径；
   - 全部失败时给可执行的 HINT（venv 创建 + pip install -r requirements.txt），不静默退出；
   - fontTools/brotli 版本写进 manifest.inputs.pythonToolchain（fonttools==x;brotli==y），
     font:check 对「版本变化」报错、对「版本元数据缺失 / 本机无 Python」只警告。 */

const PATH_PYTHON = process.platform === 'win32' ? 'python' : 'python3';
const ROOT = process.cwd();
const readSource = (relativePath: string): string => readFileSync(path.join(ROOT, relativePath), 'utf8');

const PROBE_OK = { ok: true, reason: null } as const;
const probeFailing = (reason: string) => ({ ok: false, reason });

/* python.mjs 是未类型化的脚本：JSDoc 把返回形状写成 object，readFontToolchain 的 run 选项
   还从 spawnSync 推断。这里只声明测试实际消费的窄类型作为桥接，避免断言里到处 cast。 */
type ProbeOutcome = { ok: boolean; reason: string | null };
type PythonCandidate = { source: 'venv' | 'env' | 'path'; label: string; command: string | null };
type PythonAttempt = PythonCandidate & { ok: boolean; reason: string | null };
type DetailedResolution = {
  python: string | null;
  candidate: PythonAttempt | null;
  attempts: PythonAttempt[];
};
type ToolchainReport = { python: string | null; fontTools: string | null; brotli: string | null };
type StubRunResult = {
  status?: number;
  stdout?: string;
  stderr?: string;
  error?: { code?: string; message?: string };
};
type ResolveOptions = {
  env?: Record<string, string>;
  projectRoot?: string;
  probe?: (command: string | null) => ProbeOutcome;
};
type RunOptions = { run?: (command: string, args: string[]) => StubRunResult };

const resolveFontPythonDetailed = resolveFontPythonDetailedUntyped as unknown as (
  options?: ResolveOptions
) => DetailedResolution;
const readFontToolchain = readFontToolchainUntyped as unknown as (
  python: string | null,
  options?: RunOptions
) => ToolchainReport | null;

describe('font/python 解释器探测链', () => {
  it('候选顺序是 项目内 .venv → FONT_PYTHON → PATH 里的 python3', () => {
    const candidates = fontPythonCandidates({
      env: { FONT_PYTHON: '/opt/shared/bin/python' },
      projectRoot: '/repo'
    });

    expect(candidates.map((candidate: { source: string }) => candidate.source)).toEqual([
      'venv',
      'env',
      'path'
    ]);
    expect(candidates[0]?.command).toBe(projectVenvPythonPath('/repo'));
    expect(candidates[0]?.command).toContain('.venv');
    expect(candidates[1]?.command).toBe('/opt/shared/bin/python');
    expect(candidates[2]?.command).toBe(PATH_PYTHON);
  });

  it('FONT_PYTHON 未设置时保留该来源并以 null 标记（HINT 要能说明未配置）', () => {
    const candidates = fontPythonCandidates({ env: {}, projectRoot: '/repo' });

    expect(candidates).toHaveLength(3);
    expect(candidates[1]).toMatchObject({ source: 'env', command: null });
  });

  it('项目内 .venv 可用时优先于 FONT_PYTHON', () => {
    const detailed = resolveFontPythonDetailed({
      env: { FONT_PYTHON: '/opt/shared/bin/python' },
      projectRoot: '/repo',
      probe: () => PROBE_OK
    });

    expect(detailed.python).toBe(projectVenvPythonPath('/repo'));
    expect(detailed.candidate?.source).toBe('venv');
    expect(detailed.attempts).toHaveLength(1);
  });

  it('.venv 缺失时回落到 FONT_PYTHON，且只探测到第一个可用解释器', () => {
    const probed: Array<string | null> = [];
    const detailed = resolveFontPythonDetailed({
      env: { FONT_PYTHON: '/opt/shared/bin/python' },
      projectRoot: '/repo',
      probe: (command: string | null) => {
        probed.push(command);
        return command === '/opt/shared/bin/python'
          ? PROBE_OK
          : probeFailing('解释器不存在: /repo/.venv/bin/python');
      }
    });

    expect(detailed.python).toBe('/opt/shared/bin/python');
    expect(probed).toEqual([projectVenvPythonPath('/repo'), '/opt/shared/bin/python']);
    expect(detailed.attempts.map((attempt) => attempt.source)).toEqual([
      'venv',
      'env'
    ]);
  });

  it('.venv 与 FONT_PYTHON 都不可用时回落到 PATH 里的 python3', () => {
    const detailed = resolveFontPythonDetailed({
      env: {},
      projectRoot: '/repo',
      probe: (command: string | null) =>
        command === PATH_PYTHON
          ? PROBE_OK
          : probeFailing(command ? '导入 fontTools 失败' : '环境变量未设置')
    });

    expect(detailed.python).toBe(PATH_PYTHON);
    expect(detailed.attempts.map((attempt) => attempt.source)).toEqual([
      'venv',
      'env',
      'path'
    ]);
    expect(detailed.attempts[1]?.reason).toBe('环境变量未设置');
  });

  it('全部不可用时返回 null 并保留每条失败原因', () => {
    const detailed = resolveFontPythonDetailed({
      env: {},
      projectRoot: '/repo',
      probe: () => probeFailing("ModuleNotFoundError: No module named 'fontTools'")
    });

    expect(detailed.python).toBeNull();
    expect(detailed.candidate).toBeNull();
    expect(detailed.attempts).toHaveLength(3);
    for (const attempt of detailed.attempts) {
      expect(attempt.ok).toBe(false);
      expect(attempt.reason).toContain('fontTools');
    }
  });

  it('默认解析在本机缺少依赖时返回 null 而不是抛错（font:build 之前的只读探测）', () => {
    const python = resolveFontPython();

    expect(python === null || typeof python === 'string').toBe(true);
  });

  it('脚本里不再硬编码 /tmp/dsh-fontenv，也不再有 DEFAULT_FONT_PYTHON', () => {
    const pythonSource = readSource('scripts/font/python.mjs');

    expect(pythonSource).not.toContain('/tmp/dsh-fontenv');
    expect(pythonSource).not.toContain('DEFAULT_FONT_PYTHON');
    expect(pythonSource).toContain('.venv');
    expect(pythonSource).toContain('FONT_PYTHON');
    expect(readSource('scripts/font/font_ops.py')).not.toContain('/tmp/dsh-fontenv');
  });
});

describe('font/python 解释器探测的失败原因', () => {
  it('未配置 FONT_PYTHON 时给出「未设置」而不是 spawn 报错', () => {
    expect(probeFontPython(null)).toMatchObject({ ok: false, reason: '环境变量未设置' });
  });

  it('路径形式的解释器不存在时不启动进程', () => {
    let spawned = 0;
    const result = probeFontPython(path.join(ROOT, '.venv-not-created', 'bin', 'python'), {
      run: () => {
        spawned += 1;
        return { status: 0 };
      }
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('解释器不存在');
    expect(spawned).toBe(0);
  });

  it('导入失败时取 stderr 最后一行作为原因', () => {
    const result = probeFontPython(process.execPath, {
      run: () => ({
        status: 1,
        stdout: '',
        stderr: "Traceback (most recent call last):\nModuleNotFoundError: No module named 'fontTools'\n"
      })
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("ModuleNotFoundError: No module named 'fontTools'");
  });

  it('无法启动解释器时保留错误码', () => {
    const result = probeFontPython(process.execPath, {
      run: () => ({ error: { code: 'ENOENT', message: 'spawn failed' } })
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('ENOENT');
  });

  it('import fontTools, brotli 成功即为可用', () => {
    let probeCode = '';
    const result = probeFontPython(process.execPath, {
      run: (_command: string, args: string[]) => {
        probeCode = args.at(-1) ?? '';
        return { status: 0, stdout: '', stderr: '' };
      }
    });

    expect(result).toEqual({ ok: true, reason: null });
    expect(probeCode).toBe('import fontTools, brotli');
  });
});

describe('font/python HINT', () => {
  const ATTEMPTS = [
    {
      source: 'venv',
      label: '项目内 .venv',
      command: '/repo/.venv/bin/python',
      ok: false,
      reason: '解释器不存在: /repo/.venv/bin/python'
    },
    { source: 'env', label: 'FONT_PYTHON', command: null, ok: false, reason: '环境变量未设置' },
    {
      source: 'path',
      label: 'PATH 里的 python3',
      command: 'python3',
      ok: false,
      reason: "ModuleNotFoundError: No module named 'fontTools'"
    }
  ];

  it('给出可复制的修复步骤与每条失败原因', () => {
    const hint = formatFontPythonHint({ attempts: ATTEMPTS, projectRoot: '/repo' });

    expect(hint).toMatch(/python3? -m venv \.venv/);
    expect(hint).toContain('pip install -r requirements.txt');
    expect(hint).toContain('requirements.txt 精确锁定');
    expect(hint).toContain('FONT_PYTHON=/path/to/python npm run font:build');
    expect(hint).toContain('探测顺序：项目内 .venv → FONT_PYTHON → PATH 里的 python');
    for (const attempt of ATTEMPTS) expect(hint).toContain(attempt.reason);
    expect(hint).not.toContain('/tmp/dsh-fontenv');
    expect(hint.split('\n').length).toBeGreaterThanOrEqual(8);
  });

  it('venv 与 FONT_PYTHON 的具体路径会出现在提示里，PATH 命令名不重复展示', () => {
    const hint = formatFontPythonHint({ attempts: ATTEMPTS, projectRoot: '/repo' });

    expect(hint).toContain('项目内 .venv（/repo/.venv/bin/python）');
    expect(hint).toContain('3. PATH 里的 python3：');
  });
});

describe('font/python 工具链版本签名', () => {
  it('把版本格式化成清单签名', () => {
    expect(formatToolchainSignature({ fontTools: '4.59.0', brotli: '1.1.0' })).toBe(
      'fonttools==4.59.0;brotli==1.1.0'
    );
  });

  it('缺任一版本时签名不可用（不能把不完整的环境写进清单）', () => {
    expect(formatToolchainSignature({ fontTools: '4.59.0', brotli: null })).toBeNull();
    expect(formatToolchainSignature(null)).toBeNull();
    expect(formatToolchainSignature(undefined)).toBeNull();
  });

  it('签名可解析回版本对', () => {
    expect(parseToolchainSignature('fonttools==4.59.0;brotli==1.1.0')).toEqual({
      fontTools: '4.59.0',
      brotli: '1.1.0'
    });
    expect(parseToolchainSignature('fonttools>=4.59.0')).toBeNull();
    expect(parseToolchainSignature(null)).toBeNull();
  });

  it('版本探测输出解析：正常 JSON、空对象与垃圾输出', () => {
    expect(
      parseToolchainReport('{"python":"3.12.14","fontTools":"4.59.0","brotli":"1.1.0"}')
    ).toEqual({ python: '3.12.14', fontTools: '4.59.0', brotli: '1.1.0' });
    expect(parseToolchainReport('{}')).toEqual({ python: null, fontTools: null, brotli: null });
    expect(parseToolchainReport('not json')).toBeNull();
  });

  it('readFontToolchain 在解释器失败时返回 null，成功时返回版本', () => {
    expect(readFontToolchain(null)).toBeNull();
    expect(
      readFontToolchain('/opt/python', { run: () => ({ status: 1, stderr: 'boom' }) })
    ).toBeNull();
    expect(
      readFontToolchain('/opt/python', {
        run: () => ({ status: 0, stdout: '{"fontTools":"4.59.0","brotli":"1.1.0","python":"3.12.14"}' })
      })
    ).toEqual({ python: '3.12.14', fontTools: '4.59.0', brotli: '1.1.0' });
  });

  it('collectFontToolchain 串起探测与版本读取；无解释器时为 null', () => {
    const toolchain = collectFontToolchain({
      env: { FONT_PYTHON: '/opt/shared/bin/python' },
      projectRoot: '/repo',
      probe: (command: string | null) => (command === '/opt/shared/bin/python' ? PROBE_OK : probeFailing('不可用')),
      run: () => ({ status: 0, stdout: '{"fontTools":"4.59.0","brotli":"1.1.0","python":"3.12.14"}' })
    });
    expect(formatToolchainSignature(toolchain)).toBe('fonttools==4.59.0;brotli==1.1.0');

    expect(
      collectFontToolchain({ env: {}, projectRoot: '/repo', probe: () => probeFailing('不可用') })
    ).toBeNull();
  });
});

describe('font:check 的 pythonToolchain 判定', () => {
  it('版本一致时不产生提示', () => {
    expect(compareToolchainInputs('fonttools==4.59.0;brotli==1.1.0', 'fonttools==4.59.0;brotli==1.1.0')).toEqual({
      status: 'match',
      recorded: 'fonttools==4.59.0;brotli==1.1.0',
      current: 'fonttools==4.59.0;brotli==1.1.0'
    });
    expect(describeToolchainStatus({ status: 'match', recorded: null, current: null })).toEqual({
      level: null,
      message: null
    });
  });

  it('版本变化是错误，并说明全部分片会改名、要重跑 font:build', () => {
    const comparison = compareToolchainInputs(
      'fonttools==4.59.0;brotli==1.1.0',
      'fonttools==4.60.0;brotli==1.1.0'
    );
    expect(comparison.status).toBe('changed');

    const verdict = describeToolchainStatus(comparison);
    expect(verdict.level).toBe('error');
    expect(verdict.message).toContain('fonttools==4.59.0;brotli==1.1.0');
    expect(verdict.message).toContain('fonttools==4.60.0;brotli==1.1.0');
    expect(verdict.message).toContain('全部分片改名');
    expect(verdict.message).toContain('requirements.txt');
    expect(verdict.message).toContain('npm run font:build');
  });

  it('清单缺版本元数据只警告（旧清单 + 未重跑 font:build 不阻断门禁）', () => {
    const comparison = compareToolchainInputs(null, 'fonttools==4.59.0;brotli==1.1.0');
    expect(comparison.status).toBe('missing');

    const verdict = describeToolchainStatus(comparison);
    expect(verdict.level).toBe('warning');
    expect(verdict.message).toContain(TOOLCHAIN_INPUT_KEY);
    expect(verdict.message).toContain('npm run font:build');
  });

  it('本机没有 Python 环境只警告（CI 无 fontTools 时不能假红）', () => {
    const comparison = compareToolchainInputs('fonttools==4.59.0;brotli==1.1.0', null);
    expect(comparison.status).toBe('unavailable');

    const verdict = describeToolchainStatus(comparison);
    expect(verdict.level).toBe('warning');
    expect(verdict.message).toContain('fonttools==4.59.0;brotli==1.1.0');
  });

  it('manifest.inputs 的键名契约稳定（font:subset 写入、font:check 读取）', () => {
    expect(TOOLCHAIN_INPUT_KEY).toBe('pythonToolchain');
    expect(readSource('scripts/font-subset.mjs')).toContain('TOOLCHAIN_INPUT_KEY');
    expect(readSource('scripts/font-check.mjs')).toContain('TOOLCHAIN_INPUT_KEY');
  });
});

describe('requirements.txt 版本锁', () => {
  const requirements = readSource('requirements.txt');

  it('精确锁定 fonttools 与 brotli 版本', () => {
    const pins = requirements
      .split('\n')
      .map((line: string) => line.trim())
      .filter((line: string) => line.length > 0 && !line.startsWith('#'));

    expect(pins).toContainEqual(expect.stringMatching(/^fonttools==4\.\d+\.\d+$/));
    expect(pins).toContainEqual(expect.stringMatching(/^brotli==1\.\d+\.\d+$/));
  });

  it('没有留任何版本范围（>=、~=、^、* 都会让 WOFF2 字节漂移）', () => {
    const pins = requirements
      .split('\n')
      .map((line: string) => line.trim())
      .filter((line: string) => line.length > 0 && !line.startsWith('#'));

    expect(pins.length).toBeGreaterThanOrEqual(2);
    for (const pin of pins) {
      expect(pin).toMatch(/^[A-Za-z0-9._-]+==[0-9][^,;\s]*$/);
    }
  });
});
