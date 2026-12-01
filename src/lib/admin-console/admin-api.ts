import { access, rename, rm, writeFile } from 'node:fs/promises';
import type { APIRoute } from 'astro';
import type { AdminContentValidationIssue } from './content-entry-contract';
import { AdminContentEntryResolutionError } from './content-entry-source';

/** `/api/admin` 前缀：中间件与端点共用同一口径，避免各自拼字符串。 */
export const ADMIN_API_PATH_PREFIX = '/api/admin';
/** 生产构建下后台接口的统一壳；保持 9 字节 `Not Found`，与既有产物契约一致。 */
export const ADMIN_DEV_ONLY_NOT_FOUND_BODY = 'Not Found';

export type AdminWriteRequestValidation = {
  status: number;
  error: string;
};

export type AdminJsonRequestBodyResult =
  | {
      ok: true;
      body: unknown;
    }
  | {
      ok: false;
      status: 400;
      error: string;
    };

export type AdminFileTransactionEntry<TId extends string = string> = {
  id: TId;
  filePath: string;
  content: string;
};

type AdminFileTransactionOperation<TId extends string> = AdminFileTransactionEntry<TId> & {
  tempPath: string;
  backupPath: string;
  existed: boolean;
  committed: boolean;
  backupCreated: boolean;
};

export const ADMIN_JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store'
};

/** 后台接口的 404 壳（生产构建与静态预渲染共用）。 */
export const ADMIN_DEV_ONLY_NOT_FOUND = (): Response =>
  new Response(ADMIN_DEV_ONLY_NOT_FOUND_BODY, { status: 404 });

/** 后台接口的 405 壳：`allow` 由路由声明，`no-store` 与 JSON 响应保持一致。 */
export const ADMIN_METHOD_NOT_ALLOWED = (allow = 'POST'): Response =>
  new Response('Method Not Allowed', {
    status: 405,
    headers: {
      allow,
      'cache-control': 'no-store'
    }
  });

/**
 * DEV-only 门禁：生产构建与静态预渲染一律 404；`process.env.VITEST` 例外，
 * 让单测可以直接 import handler 调用。
 */
export const isAdminDevOnlyAllowed = (): boolean =>
  Boolean(import.meta.env.DEV || process.env.VITEST);

/** 纯函数形式的 `/api/admin` 中间件闸门，便于单测直接断言。 */
export const resolveAdminApiGate = (input: {
  pathname: string;
  dev: boolean;
  vitest: boolean;
}): Response | null => {
  if (input.dev || input.vitest) return null;
  const pathname = input.pathname.replace(/\/+$/, '') || '/';
  if (pathname !== ADMIN_API_PATH_PREFIX && !pathname.startsWith(`${ADMIN_API_PATH_PREFIX}/`)) {
    return null;
  }
  return ADMIN_DEV_ONLY_NOT_FOUND();
};

/** 给单个 route handler 套 DEV-only 门禁（`export const POST = withAdminDevOnly(handler)`）。 */
export const withAdminDevOnly = (
  handler: APIRoute,
  options: { isAllowed?: () => boolean } = {}
): APIRoute => async (context) => {
  const isAllowed = options.isAllowed ?? isAdminDevOnlyAllowed;
  if (!isAllowed()) return ADMIN_DEV_ONLY_NOT_FOUND();
  return handler(context);
};

/** GET 静态壳：生产构建预渲染出 404，开发期也不提供 GET 语义。 */
export const createAdminDevOnlyNotFoundRoute = (): APIRoute =>
  withAdminDevOnly(() => ADMIN_DEV_ONLY_NOT_FOUND());

/** POST-only 路由的 GET 壳：开发期 405，生产构建 404。 */
export const createAdminMethodNotAllowedRoute = (allow = 'POST'): APIRoute =>
  withAdminDevOnly(() => ADMIN_METHOD_NOT_ALLOWED(allow));

/** 统一的 `{ ok: true, ... }` JSON 响应（2 空格缩进、no-store，与写接口一致）。 */
export const createAdminJsonResponse = (
  payload: unknown,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response =>
  new Response(JSON.stringify(payload, null, 2), {
    ...(init.status ? { status: init.status } : {}),
    headers: { ...ADMIN_JSON_HEADERS, ...init.headers }
  });

export const createAdminJsonSuccess = (
  result: unknown,
  options: { extra?: Record<string, unknown>; status?: number; headers?: Record<string, string> } = {}
): Response =>
  createAdminJsonResponse(
    { ok: true, result, ...options.extra },
    { ...(options.status ? { status: options.status } : {}), ...(options.headers ? { headers: options.headers } : {}) }
  );

/**
 * `AdminContentEntryResolutionError` → JSON 响应：`source-not-found` 映射 404，
 * 其余 400。四个内容写/读端点共用一份，避免复制出「恒 400」的分叉。
 */
export const createAdminEntryResolutionErrorResponse = (
  error: unknown,
  options: { includeIssues?: boolean } = {}
): Response | null => {
  if (!(error instanceof AdminContentEntryResolutionError)) return null;
  return createAdminJsonErrorResponse(
    error.code === 'source-not-found' ? 404 : 400,
    [error.message],
    options.includeIssues === false ? [] : [{ path: 'entryId', message: error.message }]
  );
};

export const createAdminJsonErrorResponse = (
  status: number,
  errors: readonly string[],
  issues: readonly AdminContentValidationIssue[] = []
): Response =>
  new Response(
    JSON.stringify(
      {
        ok: false,
        errors,
        ...(issues.length > 0 ? { issues } : {})
      },
      null,
      2
    ),
    {
      status,
      headers: ADMIN_JSON_HEADERS
    }
  );

const parseHeaderOrigin = (value: string | null): string | null => {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

const createTransientFilePath = (filePath: string, suffix: 'tmp' | 'bak'): string =>
  `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.${suffix}`;

const fileExists = async (filePath: string): Promise<boolean> => {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
};

export const validateAdminJsonWriteRequest = (
  request: Request,
  currentUrl: URL,
  targetLabel: string,
  actionLabel = '写入'
): AdminWriteRequestValidation | null => {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/json')) {
    return {
      status: 415,
      error: `仅允许 application/json 请求${actionLabel} ${targetLabel}`
    };
  }

  const currentOrigin = currentUrl.origin;
  const origin = parseHeaderOrigin(request.headers.get('origin'));
  const refererOrigin = parseHeaderOrigin(request.headers.get('referer'));
  const requestOrigin = origin ?? refererOrigin;

  if (!requestOrigin) {
    return {
      status: 403,
      error: `${actionLabel}请求缺少来源标识，仅允许从当前开发站点同源提交`
    };
  }

  if (requestOrigin !== currentOrigin) {
    return {
      status: 403,
      error: `仅允许从当前开发站点同源${actionLabel} ${targetLabel}`
    };
  }

  return null;
};

export const validateAdminFormDataWriteRequest = (
  request: Request,
  currentUrl: URL,
  targetLabel: string,
  actionLabel = '上传'
): AdminWriteRequestValidation | null => {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('multipart/form-data')) {
    return {
      status: 415,
      error: `仅允许 multipart/form-data 请求${actionLabel} ${targetLabel}`
    };
  }

  const currentOrigin = currentUrl.origin;
  const origin = parseHeaderOrigin(request.headers.get('origin'));
  const refererOrigin = parseHeaderOrigin(request.headers.get('referer'));
  const requestOrigin = origin ?? refererOrigin;

  if (!requestOrigin) {
    return {
      status: 403,
      error: `${actionLabel}请求缺少来源标识，仅允许从当前开发站点同源提交`
    };
  }

  if (requestOrigin !== currentOrigin) {
    return {
      status: 403,
      error: `仅允许从当前开发站点同源${actionLabel} ${targetLabel}`
    };
  }

  return null;
};

export const isAdminDryRunRequest = (url: URL): boolean => {
  const rawValue = url.searchParams.get('dryRun')?.trim().toLowerCase();
  return rawValue === '1' || rawValue === 'true';
};

export const readAdminJsonRequestBody = async (
  request: Request,
  {
    emptyBodyError,
    parseTrimmedBody = false
  }: {
    emptyBodyError: string;
    parseTrimmedBody?: boolean;
  }
): Promise<AdminJsonRequestBodyResult> => {
  const rawBody = await request.text();
  const trimmedBody = rawBody.trim();
  if (!trimmedBody) {
    return {
      ok: false,
      status: 400,
      error: emptyBodyError
    };
  }

  try {
    return {
      ok: true,
      body: JSON.parse(parseTrimmedBody ? trimmedBody : rawBody) as unknown
    };
  } catch {
    return {
      ok: false,
      status: 400,
      error: '请求体不是合法 JSON'
    };
  }
};

export const createAdminWriteQueue = (): (<T>(task: () => Promise<T>) => Promise<T>) => {
  let writeLock: Promise<void> = Promise.resolve();

  return async <T>(task: () => Promise<T>): Promise<T> => {
    const previousLock = writeLock;
    let releaseLock!: () => void;
    writeLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });

    await previousLock;
    try {
      return await task();
    } finally {
      releaseLock();
    }
  };
};

// settings 保存与 site-assets 上传共享同一写队列：上传阶段的旧文件回收依赖最新 site.json 引用快照，
// 分离队列会产生「保存引用 A 后，被并发上传按旧快照删除 A」的竞态。
export const withAdminSettingsWriteLock = createAdminWriteQueue();

/**
 * 回滚单个操作：**只对「备份仍存在」的操作删掉新文件**。
 *
 * 历史缺陷（ROB-04）：备份清理放在 `try` 里，清理失败会进入回滚；此时另一些备份
 * 已经被成功删除，回滚先 `rm` 掉刚写好的新文件、再 `rename(旧备份)` 找不到源，
 * 恢复失败被吞 → 该文件新旧两版都没了。这里把「备份是否还在」变成回滚的前置条件：
 * 备份不在了就保留新内容（有副本可读 > 两份都没有）。
 */
const rollbackAdminFileTransactionOperation = async <TId extends string>(
  operation: AdminFileTransactionOperation<TId>
): Promise<void> => {
  try {
    if (operation.backupCreated) {
      if (await fileExists(operation.backupPath)) {
        await rm(operation.filePath, { force: true });
        await rename(operation.backupPath, operation.filePath);
        return;
      }

      console.warn(
        `[astro-whono] 事务回滚时找不到备份，保留已写入的内容以避免丢失文件：${operation.filePath}`
      );
      return;
    }

    if (operation.committed && !operation.existed) {
      // 事务新建的文件：回滚 = 恢复「原本不存在」。
      await rm(operation.filePath, { force: true });
    }
  } catch (error) {
    // 回滚尽力而为：单个文件恢复失败不阻断其余文件，原始错误由调用方统一抛出。
    console.warn(`[astro-whono] 事务回滚恢复文件失败，已跳过：${operation.filePath}`, error);
  }
};

const rollbackAdminFileTransaction = async <TId extends string>(
  operations: readonly AdminFileTransactionOperation<TId>[]
): Promise<void> => {
  for (const operation of [...operations].reverse()) {
    await rollbackAdminFileTransactionOperation(operation);
    await rm(operation.tempPath, { force: true }).catch(() => {});
  }
};

/**
 * 事务提交成功后清理备份：`allSettled` + 只告警。
 *
 * 清理不属于事务本身——失败不能让调用方以为「没写进去」，更不能触发回滚。
 */
const cleanupAdminFileTransactionBackups = async <TId extends string>(
  operations: readonly AdminFileTransactionOperation<TId>[]
): Promise<void> => {
  const backups = operations
    .filter((operation) => operation.backupCreated)
    .map((operation) => operation.backupPath);
  if (backups.length === 0) return;

  const results = await Promise.allSettled(
    backups.map((backupPath) => rm(backupPath, { force: true }))
  );
  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') {
      console.warn(
        `[astro-whono] 事务已提交，但备份文件清理失败（不影响本次写入）：${backups[index]}`,
        result.reason
      );
    }
  }
};

export const persistAdminFileTransaction = async <TId extends string>(
  entries: readonly AdminFileTransactionEntry<TId>[],
  options: {
    beforeWrite?: () => Promise<void>;
  } = {}
): Promise<TId[]> => {
  if (entries.length === 0) return [];

  await options.beforeWrite?.();

  const operations: AdminFileTransactionOperation<TId>[] = [];
  try {
    for (const entry of entries) {
      const operation: AdminFileTransactionOperation<TId> = {
        ...entry,
        tempPath: createTransientFilePath(entry.filePath, 'tmp'),
        backupPath: createTransientFilePath(entry.filePath, 'bak'),
        existed: await fileExists(entry.filePath),
        committed: false,
        backupCreated: false
      };
      // 先登记再写：writeFile 半途失败（ENOSPC/EACCES）时，临时文件也要被回滚清掉。
      operations.push(operation);
      await writeFile(operation.tempPath, entry.content, 'utf8');
    }

    for (const operation of operations) {
      if (operation.existed) {
        await rename(operation.filePath, operation.backupPath);
        operation.backupCreated = true;
      }
      await rename(operation.tempPath, operation.filePath);
      operation.committed = true;
    }
  } catch (error) {
    await rollbackAdminFileTransaction(operations);
    throw error;
  }

  // 提交完成即事务成功；备份清理在 try 之外，失败只告警（见 cleanupAdminFileTransactionBackups）。
  await cleanupAdminFileTransactionBackups(operations);

  return operations.map((operation) => operation.id);
};
