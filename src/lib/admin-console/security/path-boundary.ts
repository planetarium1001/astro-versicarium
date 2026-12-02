import path from 'node:path';
import { getProjectRoot } from '../../project-root';

/**
 * 管理端接口的路径边界唯一实现。
 *
 * 为什么单独抽出来：审计 Q04/SEC-10 里 `images/list?dir=` 与 `files/list?owner=`
 * 各自用字符串前缀判断（`startsWith('public/')` / `startsWith('content/')`），
 * `public/../..` 这类值能通过前缀检查，随后被 `path.join` 归一化到项目根之外——
 * 前缀不是边界，`path.relative` 的结果才是。所有「用户输入拼进项目路径」的地方
 * 都走这里，避免再复制出第三套口径。
 */

export type AdminProjectPathRejection =
  /** 空串、全空白或含 NUL。 */
  | 'empty'
  /** 绝对路径（POSIX `/`、Windows 盘符或 UNC）。 */
  | 'absolute'
  /** 含 `..` 段。 */
  | 'parent-segment'
  /** `path.relative` 之后逃出了项目根。 */
  | 'outside-project-root';

export type AdminProjectPathResolution =
  | {
      ok: true;
      /** 归一化后的项目根（绝对路径）。 */
      root: string;
      /** 解析出的绝对路径。 */
      absolutePath: string;
      /** 项目相对路径（POSIX 分隔符，用于日志与响应）。 */
      relativePath: string;
    }
  | {
      ok: false;
      reason: AdminProjectPathRejection;
    };

export type AdminProjectPathOptions = {
  /** 默认取 `getProjectRoot()`；测试可指向夹具目录。 */
  projectRoot?: string;
};

const normalizeProjectRoot = (root: string): string => path.resolve(root);

/**
 * 是否为 Windows 盘符/UNC 形式：`C:/x`、`C:\x`、`\\server\share`。
 * `path.isAbsolute` 在 POSIX 上不认 `C:\`，必须显式拦。
 */
const isWindowsAbsolutePath = (value: string): boolean =>
  /^[A-Za-z]:/.test(value) || value.startsWith('//');

/**
 * 把调用方给的仓库相对路径解析为项目根内的绝对路径。
 *
 * 允许 `content/blog/x`、`public/images/`、`./content/x` 这类写法；
 * 拒绝绝对路径、`..` 段与解析后仍逃出项目根的值。
 * 不做前缀白名单（各接口自己决定只允许 `public/` 还是 `content/`）。
 */
export const resolveAdminProjectPath = (
  input: string,
  options: AdminProjectPathOptions = {}
): AdminProjectPathResolution => {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw || raw.includes('\0')) return { ok: false, reason: 'empty' };

  // 用户输入统一按 URL/仓库相对路径理解：反斜杠当分隔符，避免 Windows 上绕过 `..` 检查。
  const normalized = raw.replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (normalized.startsWith('/') || isWindowsAbsolutePath(normalized)) {
    return { ok: false, reason: 'absolute' };
  }

  const segments = normalized.split('/').filter((segment) => segment && segment !== '.');
  if (segments.some((segment) => segment === '..')) {
    return { ok: false, reason: 'parent-segment' };
  }

  const root = normalizeProjectRoot(options.projectRoot ?? getProjectRoot());
  const absolutePath = path.resolve(root, ...segments);
  const relativePath = path.relative(root, absolutePath);
  if (
    relativePath === '..'
    || relativePath.startsWith(`..${path.sep}`)
    || path.isAbsolute(relativePath)
  ) {
    return { ok: false, reason: 'outside-project-root' };
  }

  return {
    ok: true,
    root,
    absolutePath,
    relativePath: relativePath.split(path.sep).join('/')
  };
};

/** 布尔简写：只要「能否落在项目根内」，不关心具体原因。 */
export const isAdminProjectPathWithinRoot = (
  input: string,
  options: AdminProjectPathOptions = {}
): boolean => resolveAdminProjectPath(input, options).ok;

/**
 * 校验「已经是项目相对路径」的结果值（列表接口回显的 `path`）。
 *
 * 与 `resolveAdminProjectPath` 不同：这里的值是服务端算出来的，允许空串以外的
 * 任意合法相对路径，只拦截绝对路径与 `..`，用于列表响应兜底——即使上游扫描
 * 回归，也不会把项目根之外的路径回显给浏览器。
 */
export const isAdminProjectRelativePathSafe = (value: string): boolean => {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.includes('\0')) return false;
  const normalized = raw.replace(/\\/g, '/');
  if (normalized.startsWith('/') || isWindowsAbsolutePath(normalized)) return false;
  return !normalized.split('/').some((segment) => segment === '..');
};
