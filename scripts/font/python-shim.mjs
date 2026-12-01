import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/* Python 探针桩（只用于 scripts/font-incremental-check.mjs 与单测，不进生产链路）。

   目的：把「热跑没有启动 font_ops.py 子集管线」变成可证伪的事实，而不是看日志猜。
   - 解释器探测（`-c "import fontTools, brotli"`）与版本探测（`-c <读取版本的脚本>`）放行：
     清单记录了 pythonToolchain 时，热跑会做这两次探测，这是允许的；
   - 一旦参数里出现 `font_ops.py`（真正的子集化管线），写 marker 文件并 exit 42；
   - 每次调用都追加到 log，便于断言「一次 Python 都没起」（清单未记录工具链时）。

   桩同时被写成 `python3`，配合把它的目录前置到 PATH：这样探测链的第二跳（PATH 里的 python3）
   也会命中桩，不会因为机器上有真 Python 而漏测。 */

const SHIM_SCRIPT = `#!/bin/sh
# font 检查用 Python 探针桩（scripts/font/python-shim.mjs 生成，勿手改）。
# - FONT_SHIM_MODE=fail：所有调用都失败（模拟本机没有 fontTools/brotli）
# - 参数里出现 font_ops.py：写 FONT_SHIM_MARKER 并 exit 42（证明热跑启动了子集化管线）
# - 其余情况视为环境探测：import 探测 exit 0；版本探测输出 FONT_SHIM_REPORT（JSON）
if [ -n "$FONT_SHIM_LOG" ]; then
  # 压成一行：版本探测的 -c 脚本是多行参数，原样写日志会把一次调用拆成多行。
  printf '%s\\n' "$*" | tr '\\n' ' ' >> "$FONT_SHIM_LOG"
fi
if [ "$FONT_SHIM_MODE" = "fail" ]; then
  echo "ModuleNotFoundError: No module named 'fontTools'" >&2
  exit 1
fi
for arg in "$@"; do
  case "$arg" in
    *font_ops.py*)
      if [ -n "$FONT_SHIM_MARKER" ]; then : > "$FONT_SHIM_MARKER"; fi
      exit 42
      ;;
  esac
done
case "$*" in
  *"import fontTools, brotli"*) exit 0 ;;
esac
printf '%s\\n' "$FONT_SHIM_REPORT"
exit 0
`;

const DEFAULT_REPORT = { python: '3.12.14', fontTools: '4.67.0', brotli: '1.2.0' };

/**
 * 生成探针桩目录。
 * @param {{ dir?: string, mode?: 'ok' | 'fail', report?: { python: string, fontTools: string, brotli: string } }} [options]
 * @returns {{
 *   root: string,
 *   command: string,
 *   markerPath: string,
 *   logPath: string,
 *   report: { python: string, fontTools: string, brotli: string },
 *   env: Record<string, string>
 * }}
 */
export const createPythonShim = ({ dir, mode = 'ok', report = DEFAULT_REPORT } = {}) => {
  const root = dir ?? mkdtempSync(path.join(tmpdir(), 'font-python-shim-'));
  const markerPath = path.join(root, 'font-ops-called.marker');
  const logPath = path.join(root, 'python-calls.log');
  const command = path.join(root, 'python-shim');
  writeFileSync(command, SHIM_SCRIPT, 'utf8');
  chmodSync(command, 0o755);
  // PATH 里的 python3 也命中同一个桩：探测链第二跳不会用真 Python。
  const pathPython = path.join(root, 'python3');
  writeFileSync(pathPython, SHIM_SCRIPT, 'utf8');
  chmodSync(pathPython, 0o755);
  return {
    root,
    command,
    markerPath,
    logPath,
    report,
    env: {
      FONT_SHIM_MARKER: markerPath,
      FONT_SHIM_LOG: logPath,
      FONT_SHIM_MODE: mode,
      FONT_SHIM_REPORT: JSON.stringify(report)
    }
  };
};

/** 探针桩被调用过的完整参数行（空数组 = 一次 Python 都没起）。 */
export const readShimCalls = (shim) => {
  try {
    return readFileSync(shim.logPath, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
};

/** marker 是否存在：存在 = font_ops.py 真的被调用过。 */
export const shimSawFontOps = (shim) => existsSync(shim.markerPath);
