import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { PROJECT_ROOT } from './config.mjs';

/* fontTools + brotli Python 环境解析（font:build / font:subset 的 font_ops.py 依赖）。
   探测链（第一个 import fontTools, brotli 成功的胜出）：
     1. 项目内 .venv —— 版本由仓库根 requirements.txt 精确锁定，跨机器首选；
     2. FONT_PYTHON —— 显式覆盖（CI、其他机器、已有的共享环境）；
     3. PATH 里的 python3（Windows 为 python）—— 系统解释器，需自备依赖。
   全部失败时输出可直接复制执行的 HINT（含 venv 创建与 pip install -r requirements.txt）。

   版本与可复现性：fontTools/brotli 版本不同会改变 WOFF2 字节，使全部分片改名。
   因此解析成功后会读取两个库的版本，由调用方写进 tools/font-manifest.json 的
   inputs.pythonToolchain（`fonttools==x;brotli==y`），font:check 据此校验并在版本变化时解释差异。 */

/** 固定版本依赖清单；HINT 与 font:check 的提示都指向它。 */
export const REQUIREMENTS_FILE = 'requirements.txt';

/** manifest.inputs 里记录 Python 工具链版本的键（font:subset 写入、font:check 校验）。 */
export const TOOLCHAIN_INPUT_KEY = 'pythonToolchain';

const IS_WINDOWS = process.platform === 'win32';

const IMPORT_PROBE = 'import fontTools, brotli';

/* 输出 JSON 而不是靠解析 __version__ 字符串：发行版元数据缺失时回退到模块属性。
   两个库缺一不可（font_ops.py 同时需要 fontTools 与 brotli），只报告版本、不做判断。 */
const VERSION_PROBE = [
  'import json, sys',
  'report = {"python": "%d.%d.%d" % sys.version_info[:3]}',
  'try:',
  '    from importlib import metadata',
  'except Exception:',
  '    metadata = None',
  'for dist, module_name in (("fonttools", "fontTools"), ("brotli", "brotli")):',
  '    version = None',
  '    if metadata is not None:',
  '        try:',
  '            version = metadata.version(dist)',
  '        except Exception:',
  '            version = None',
  '    if version is None:',
  '        try:',
  '            module = __import__(module_name)',
  '            for attribute in ("__version__", "version"):',
  '                value = getattr(module, attribute, None)',
  '                if isinstance(value, str):',
  '                    version = value',
  '                    break',
  '        except Exception:',
  '            version = None',
  '    report["fontTools" if dist == "fonttools" else "brotli"] = version',
  'print(json.dumps(report))'
].join('\n');

/** 默认解释器位置：项目内 .venv（requirements.txt 定义的固定版本环境）。 */
export const projectVenvPythonPath = (projectRoot = PROJECT_ROOT) =>
  path.join(projectRoot, '.venv', ...(IS_WINDOWS ? ['Scripts', 'python.exe'] : ['bin', 'python']));

/** 探测顺序即返回顺序：venv → FONT_PYTHON → PATH。command 为 null 表示该来源未配置。 */
export const fontPythonCandidates = ({ env = process.env, projectRoot = PROJECT_ROOT } = {}) => {
  const override = typeof env.FONT_PYTHON === 'string' ? env.FONT_PYTHON.trim() : '';
  return [
    { source: 'venv', label: '项目内 .venv', command: projectVenvPythonPath(projectRoot) },
    { source: 'env', label: 'FONT_PYTHON', command: override || null },
    {
      source: 'path',
      label: IS_WINDOWS ? 'PATH 里的 python' : 'PATH 里的 python3',
      command: IS_WINDOWS ? 'python' : 'python3'
    }
  ];
};

const isPathLike = (command) => command.includes('/') || command.includes('\\');

const summarizeFailure = (stderr) => {
  const line = String(stderr ?? '')
    .split('\n')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .pop();
  if (!line) return null;
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
};

const defaultRun = (command, args) =>
  spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });

/**
 * 用候选解释器执行 `import fontTools, brotli`。
 * @param {string|null} command 解释器命令或路径；null = 该来源未配置
 * @param {{ run?: (command: string, args: string[]) => object }} [options]
 * @returns {{ ok: boolean, reason: string|null }}
 */
export const probeFontPython = (command, { run = defaultRun } = {}) => {
  if (!command) return { ok: false, reason: '环境变量未设置' };
  // 绝对/相对路径先查存在性：避免 spawn 的 ENOENT 把「.venv 未创建」说成不可执行。
  if (isPathLike(command) && !existsSync(command)) {
    return { ok: false, reason: `解释器不存在: ${command}` };
  }
  const result = run(command, ['-c', IMPORT_PROBE]);
  if (result.error) {
    return { ok: false, reason: `无法执行: ${result.error.code ?? result.error.message}` };
  }
  if (result.status !== 0) {
    return { ok: false, reason: summarizeFailure(result.stderr) ?? `退出码 ${result.status}` };
  }
  return { ok: true, reason: null };
};

/**
 * 按 venv → FONT_PYTHON → PATH 顺序解析，返回选中的解释器与每次探测的结果（HINT 需要）。
 * @param {{ env?: object, projectRoot?: string, probe?: typeof probeFontPython }} [options]
 * @returns {{ python: string|null, candidate: object|null, attempts: object[] }}
 */
export const resolveFontPythonDetailed = ({
  env = process.env,
  projectRoot = PROJECT_ROOT,
  probe = probeFontPython
} = {}) => {
  const attempts = [];
  for (const candidate of fontPythonCandidates({ env, projectRoot })) {
    const result = probe(candidate.command);
    attempts.push({ ...candidate, ok: result.ok, reason: result.reason ?? null });
    if (result.ok) return { python: candidate.command, candidate: attempts.at(-1), attempts };
  }
  return { python: null, candidate: null, attempts };
};

/** 选中的解释器路径；全部不可用时返回 null（调用方决定如何报错）。 */
export const resolveFontPython = (options) => resolveFontPythonDetailed(options).python;

/** 解析 probe 输出的 JSON（fontTools/brotli/python 版本）；不可解析时返回 null。 */
export const parseToolchainReport = (stdout) => {
  try {
    const parsed = JSON.parse(String(stdout ?? '').trim());
    if (!parsed || typeof parsed !== 'object') return null;
    const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
    return {
      python: text(parsed.python),
      fontTools: text(parsed.fontTools),
      brotli: text(parsed.brotli)
    };
  } catch {
    return null;
  }
};

/**
 * 读取指定解释器里的 fontTools/brotli 版本。
 * @returns {{ python: string|null, fontTools: string|null, brotli: string|null } | null} 解释器不可用时 null
 */
export const readFontToolchain = (python, { run = defaultRun } = {}) => {
  if (!python) return null;
  const result = run(python, ['-c', VERSION_PROBE]);
  if (result.error || result.status !== 0) return null;
  return parseToolchainReport(result.stdout);
};

/** 解析可用解释器并读取版本；没有可用解释器时返回 null。 */
export const collectFontToolchain = (options = {}) => {
  const { python } = resolveFontPythonDetailed(options);
  if (!python) return null;
  return readFontToolchain(python, options.run ? { run: options.run } : {});
};

/** 工具链版本的清单签名（manifest.inputs.pythonToolchain 的值）；缺任一版本时返回 null。 */
export const formatToolchainSignature = (toolchain) => {
  if (!toolchain?.fontTools || !toolchain?.brotli) return null;
  return `fonttools==${toolchain.fontTools};brotli==${toolchain.brotli}`;
};

/** 把签名解析回版本对（font:check 的提示与测试用）；格式不匹配时返回 null。 */
export const parseToolchainSignature = (signature) => {
  if (typeof signature !== 'string') return null;
  const match = /^fonttools==([^;]+);brotli==(.+)$/.exec(signature.trim());
  return match ? { fontTools: match[1].trim(), brotli: match[2].trim() } : null;
};

/**
 * 比较 manifest 记录的签名与当前环境的签名。
 * - missing：清单没有版本元数据（旧管线生成的资产，只警告）
 * - unavailable：当前机器探测不到 fontTools/brotli（CI 无 Python，只警告）
 * - match / changed：changed 说明 WOFF2 字节会变，必须重跑 font:build（font:check 报错）
 */
export const compareToolchainInputs = (recorded, current) => {
  const recordedSignature = typeof recorded === 'string' && recorded.trim() ? recorded.trim() : null;
  const currentSignature = typeof current === 'string' && current.trim() ? current.trim() : null;
  if (!recordedSignature) return { status: 'missing', recorded: null, current: currentSignature };
  if (!currentSignature) return { status: 'unavailable', recorded: recordedSignature, current: null };
  if (recordedSignature === currentSignature) {
    return { status: 'match', recorded: recordedSignature, current: currentSignature };
  }
  return { status: 'changed', recorded: recordedSignature, current: currentSignature };
};

/**
 * 把 compareToolchainInputs 的结论翻译成 font:check 的提示级别与文案。
 * 只有 changed（版本真的不同，WOFF2 字节会变）才是错误；missing/unavailable 只警告：
 * 旧清单没有版本元数据、或本机没装 Python（CI）时不能判断差异，不能因此让门禁假红。
 * @returns {{ level: 'error'|'warning'|null, message: string|null }}
 */
export const describeToolchainStatus = ({ status, recorded, current }) => {
  if (status === 'missing') {
    return {
      level: 'warning',
      message:
        `manifest.inputs 未记录 ${TOOLCHAIN_INPUT_KEY}（旧管线生成的清单，或生成时没有可用的 fontTools/brotli 环境），` +
        '无法校验版本；重跑 npm run font:build（项目内 .venv）会写入版本（本次不阻断）'
    };
  }
  if (status === 'unavailable') {
    return {
      level: 'warning',
      message:
        `本机没有可用的 fontTools + brotli Python 环境，跳过 ${TOOLCHAIN_INPUT_KEY} 版本校验` +
        `（manifest 记录: ${recorded}）`
    };
  }
  if (status === 'changed') {
    return {
      level: 'error',
      message:
        `${TOOLCHAIN_INPUT_KEY} 版本变化：manifest 记录 ${recorded}，当前环境 ${current}。` +
        'fontTools/brotli 版本不同会改变 WOFF2 字节，使全部分片改名；' +
        `若只是本机环境不同，用项目内 .venv 按 ${REQUIREMENTS_FILE} 对齐；` +
        '确认要升级工具链时运行 npm run font:build 并提交全部字体产物'
    };
  }
  return { level: null, message: null };
};

const venvSetupCommand = (projectRoot) => {
  const venvPython = projectVenvPythonPath(projectRoot);
  if (IS_WINDOWS) {
    return [
      'python -m venv .venv',
      `${venvPython} -m pip install -r ${REQUIREMENTS_FILE}`,
      `${venvPython} -c "import fontTools, brotli"`
    ];
  }
  return [
    'python3 -m venv .venv',
    `${venvPython} -m pip install -r ${REQUIREMENTS_FILE}`,
    `${venvPython} -c "import fontTools, brotli"`
  ];
};

/**
 * 缺少 Python 环境时打印的可复制 HINT。
 * @param {{ attempts?: object[], projectRoot?: string }} [options]
 */
export const formatFontPythonHint = ({ attempts = [], projectRoot = PROJECT_ROOT } = {}) => {
  const lines = [
    '[font] 缺少可用的 Python 环境：font:build / font:subset 的 font_ops.py 需要 fontTools + brotli',
    '已尝试（按探测顺序）：',
    ...attempts.map((attempt, index) => {
      // 只对「路径」形式的候选展示具体位置；'python3' 这类 PATH 命令名不必重复。
      const target = attempt.command && isPathLike(attempt.command)
        ? `${attempt.label}（${attempt.command}）`
        : attempt.label;
      return `  ${index + 1}. ${target}：${attempt.ok ? '可用' : attempt.reason}`;
    }),
    `修复（在仓库根目录执行；推荐项目内 .venv，版本由 ${REQUIREMENTS_FILE} 精确锁定）：`,
    ...venvSetupCommand(projectRoot).map((command) => `  ${command}`),
    '其他机器 / CI 也可显式指定解释器：FONT_PYTHON=/path/to/python npm run font:build',
    `探测顺序：项目内 .venv → FONT_PYTHON → ${IS_WINDOWS ? 'PATH 里的 python' : 'PATH 里的 python3'}` +
      '（scripts/font/python.mjs）'
  ];
  return lines.join('\n');
};

const failMissingPython = (attempts) => {
  console.error(formatFontPythonHint({ attempts }));
  process.exit(1);
};

/**
 * 预检解释器：解析失败时打印可执行的 HINT 并退出。
 * 调用方必须在「删除已提交的分片」之前调用它——环境缺失时把 116 面删掉再失败会毁掉工作树。
 * @returns {string} 可用的解释器命令
 */
export const requireFontPython = () => {
  const { python, attempts } = resolveFontPythonDetailed();
  if (!python) failMissingPython(attempts);
  return python;
};

/**
 * 运行 scripts/font/font_ops.py。
 * @param {{ fontOpsPath: string, planPath: string, resultPath: string, cwd: string }} options
 * @returns {{ elapsedMs: number, python: string, toolchain: object|null }}
 */
export const runFontOps = ({ fontOpsPath, planPath, resultPath, cwd }) => {
  const python = requireFontPython();
  if (!existsSync(fontOpsPath)) {
    console.error(`[font] 缺少 Python 助手: ${fontOpsPath}`);
    process.exit(1);
  }
  const toolchain = readFontToolchain(python);
  console.log(
    `[font] python: ${python}` +
      (toolchain
        ? `（fontTools ${toolchain.fontTools ?? '?'} / brotli ${toolchain.brotli ?? '?'}）`
        : '（无法读取 fontTools/brotli 版本）')
  );
  const startedAt = Date.now();
  const result = spawnSync(
    python,
    [fontOpsPath, '--plan', planPath, '--out', resultPath],
    { stdio: 'inherit', cwd, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }
  );
  if (result.error) {
    console.error(`[font] 运行 font_ops.py 失败: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[font] font_ops.py 退出码 ${result.status}`);
    process.exit(result.status ?? 1);
  }
  return { elapsedMs: Date.now() - startedAt, python, toolchain };
};

/** 输出 npm scripts 可读的 Python 环境名（报告用）。 */
export const describeFontPython = () => {
  const { python, candidate } = resolveFontPythonDetailed();
  return python ? `${python}（${candidate.label}）` : '(missing)';
};
