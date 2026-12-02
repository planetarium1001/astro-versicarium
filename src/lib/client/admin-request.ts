/**
 * 管理端统一请求层：`/api/admin/**` 的浏览器端 fetch 唯一入口。
 *
 * 为什么需要这一层（审计 Q24）：后台曾有 20+ 处裸 `fetch()`，JSON 解析、错误体读取、
 * 加载态与取消语义各写一遍——有的只 `response.json()` 不看 HTTP 状态，有的 `catch`
 * 后把网络错误和服务端校验错误混成一句「请求失败」，`AbortSignal` 也只在个别入口传递。
 * 后台接口的响应契约其实是统一的（`{ ok, result | errors }`），把这些语义收在一处，
 * 调用方才能只关心「成功做什么、失败怎么展示」。
 *
 * 约定：
 * - HTTP 4xx/5xx **不抛错**：错误体要交给界面展示，抛错会丢响应状态与 `issues`；
 * - 只有网络失败、超时、调用方主动取消才抛 `AdminRequestError`；
 * - 默认 `cache: 'no-store'`（后台数据不读缓存）、`Accept: application/json`；
 * - `json` 与 `body` 二选一：`json` 自动序列化并设置 `Content-Type`，`body`（如 FormData）
 *   保持浏览器生成的 boundary，不覆盖 `Content-Type`；
 * - 默认 30s 超时；上传等长请求由调用方显式放宽 `timeoutMs`，`timeoutMs <= 0` 关闭超时。
 *
 * 该模块只依赖 `isRecord`，可在浏览器脚本、Svelte 岛与 Vitest 中直接使用，零 `node:*`。
 */

import { isRecord } from '../is-record';

/** 默认超时：正常的管理端 JSON 读写远低于这个时间，超时说明开发服务器已失联。 */
export const ADMIN_REQUEST_DEFAULT_TIMEOUT_MS = 30_000;

export type AdminRequestMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type AdminRequestOptions = {
  method?: AdminRequestMethod;
  headers?: HeadersInit;
  /** JSON 请求体；与 `body` 互斥。 */
  json?: unknown;
  /** 原始请求体（FormData / Blob 等）；与 `json` 互斥。 */
  body?: BodyInit | null;
  cache?: RequestCache;
  credentials?: RequestCredentials;
  redirect?: RequestRedirect;
  signal?: AbortSignal;
  /** 毫秒；<= 0 表示不设超时。默认 `ADMIN_REQUEST_DEFAULT_TIMEOUT_MS`。 */
  timeoutMs?: number;
};

export type AdminRequestResult = {
  response: Response;
  status: number;
  /** HTTP 2xx；服务端业务字段 `ok` 由调用方按各自 payload 契约断言。 */
  httpOk: boolean;
  /** JSON 解析结果；空响应为 `null`，非 JSON 响应保留文本。 */
  payload: unknown;
  /** 从错误体提取的错误文案（`errors[]` > `error` > `message`）。 */
  errors: string[];
  /** 可直接展示的错误文案：优先 `errors[0]`，HTTP 非 2xx 且无错误体时给出状态码。 */
  errorMessage: string | null;
};

export type AdminRequestErrorKind = 'aborted' | 'timeout' | 'network';

/** 传输层失败（网络 / 超时 / 取消）；HTTP 错误响应不经过这里。 */
export class AdminRequestError extends Error {
  readonly kind: AdminRequestErrorKind;

  constructor(kind: AdminRequestErrorKind, message: string, options: { cause?: unknown } = {}) {
    super(message, options);
    this.name = 'AdminRequestError';
    this.kind = kind;
  }
}

const collectStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

/**
 * 错误体提取的唯一实现：后台接口主要以 `{ errors: string[] }` 表达失败，
 * 少数旧接口用 `{ error }`，settings 接口用 `{ message }`，三者按顺序兼容。
 */
export const extractAdminPayloadErrors = (payload: unknown): string[] => {
  if (!isRecord(payload)) return [];

  const errors = collectStringArray(payload.errors);
  if (errors.length > 0) return errors;

  const singleError = typeof payload.error === 'string' ? payload.error.trim() : '';
  if (singleError) return [singleError];

  const message = typeof payload.message === 'string' ? payload.message.trim() : '';
  return message ? [message] : [];
};

export const isAdminPayloadOk = (payload: unknown): boolean =>
  isRecord(payload) && payload.ok === true;

/**
 * 读取响应体：空体返回 null；JSON 解析失败保留原文。
 *
 * 不用 `response.json()` 直接解析：后台 4xx 有时返回纯文本（生产构建的 `Not Found`），
 * 解析失败不能把「服务端说了什么」丢掉。
 */
const readAdminResponsePayload = async (response: Response): Promise<unknown> => {
  const text = await response.text();
  if (!text.trim()) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

const createAbortError = (kind: 'aborted' | 'timeout', timeoutMs: number, cause: unknown): AdminRequestError =>
  kind === 'timeout'
    ? new AdminRequestError('timeout', `请求超过 ${timeoutMs}ms 未响应`, { cause })
    : new AdminRequestError('aborted', '请求已取消', { cause });

/**
 * 发起管理端请求。
 *
 * 超时与调用方 `signal` 共用同一个内部 `AbortController`，但错误类型分开：
 * 调用方取消记 `aborted`，计时器触发记 `timeout`——两者的界面文案与重试策略不同。
 */
export const adminRequest = async (
  input: string | URL,
  options: AdminRequestOptions = {}
): Promise<AdminRequestResult> => {
  const {
    method = 'GET',
    headers,
    json,
    body,
    cache = 'no-store',
    credentials,
    redirect,
    signal,
    timeoutMs = ADMIN_REQUEST_DEFAULT_TIMEOUT_MS
  } = options;

  if (json !== undefined && body !== undefined) {
    throw new TypeError('adminRequest：json 与 body 不能同时传入');
  }

  if (signal?.aborted) {
    throw createAbortError('aborted', timeoutMs, signal.reason);
  }

  // 先构造请求头与请求体：序列化失败（如循环引用）属于调用方编程错误，
  // 此时还没有计时器与监听器，直接抛出即可，不会留下待触发的 abort。
  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has('accept')) requestHeaders.set('accept', 'application/json');

  let requestBody: BodyInit | null | undefined;
  if (json !== undefined) {
    if (!requestHeaders.has('content-type')) {
      requestHeaders.set('content-type', 'application/json; charset=utf-8');
    }
    requestBody = JSON.stringify(json);
  } else {
    requestBody = body;
  }

  const requestInit: RequestInit = {
    method,
    headers: requestHeaders,
    cache
  };
  if (requestBody !== undefined) requestInit.body = requestBody;
  if (credentials !== undefined) requestInit.credentials = credentials;
  if (redirect !== undefined) requestInit.redirect = redirect;

  const controller = new AbortController();
  const hasTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;
  let timedOut = false;
  let abortedByCaller = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const abortFromCaller = (): void => {
    abortedByCaller = true;
    controller.abort(signal?.reason);
  };

  if (signal) {
    signal.addEventListener('abort', abortFromCaller, { once: true });
  }
  if (hasTimeout) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }
  requestInit.signal = controller.signal;

  try {
    const response = await fetch(input, requestInit);
    const payload = await readAdminResponsePayload(response);
    const errors = extractAdminPayloadErrors(payload);

    return {
      response,
      status: response.status,
      httpOk: response.ok,
      payload,
      errors,
      errorMessage: errors[0] ?? (response.ok ? null : `请求失败（HTTP ${response.status}）`)
    };
  } catch (error) {
    // 先区分调用方取消：调用方取消时计时器即使随后触发，也不该显示成超时。
    if (abortedByCaller) throw createAbortError('aborted', timeoutMs, error);
    if (timedOut) throw createAbortError('timeout', timeoutMs, error);
    throw new AdminRequestError('network', '网络请求失败，请确认开发服务器在运行后重试', {
      cause: error
    });
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', abortFromCaller);
  }
};
