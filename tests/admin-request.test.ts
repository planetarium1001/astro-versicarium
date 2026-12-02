import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ADMIN_REQUEST_DEFAULT_TIMEOUT_MS,
  AdminRequestError,
  adminRequest,
  extractAdminPayloadErrors,
  isAdminPayloadOk
} from '../src/lib/client/admin-request';
import { fetchAdminImageJson } from '../src/scripts/admin-shared/image-client';
import { requestSettingsWrite } from '../src/scripts/admin-console/settings-transport';
import type { EditableSettings } from '../src/scripts/admin-console/form-codec/context';

/**
 * 管理端统一请求层（ac-13）。
 *
 * 这里断言的是「调用方依赖的语义」，不是 fetch 的调用细节：
 * HTTP 4xx/5xx 不抛错、错误体按 errors > error > message 提取、
 * 网络失败/超时/取消分别抛 `AdminRequestError` 且 kind 可区分。
 */

type FetchCall = [RequestInfo | URL, RequestInit | undefined];

const getFetchCall = (fetchMock: ReturnType<typeof vi.fn>): FetchCall => {
  const call = fetchMock.mock.calls[0];
  if (!call) throw new Error('fetch 未被调用');
  return call as FetchCall;
};

const createJsonResponse = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });

/** 模拟真实 fetch：请求被 abort 时以 AbortError 拒绝，而不是永远 pending。 */
const createAbortableFetch = () =>
  vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'));
      });
    })
  );

describe('adminRequest 响应语义', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('成功响应解析 JSON 并给出一致的默认请求参数', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse({ ok: true, result: { revision: 'r1' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await adminRequest('/api/admin/settings/');

    expect(result.httpOk).toBe(true);
    expect(result.status).toBe(200);
    expect(result.payload).toEqual({ ok: true, result: { revision: 'r1' } });
    expect(result.errors).toEqual([]);
    expect(result.errorMessage).toBeNull();
    expect(isAdminPayloadOk(result.payload)).toBe(true);

    const [, init] = getFetchCall(fetchMock);
    expect(init?.method).toBe('GET');
    expect(init?.cache).toBe('no-store');
    const headers = new Headers(init?.headers);
    expect(headers.get('accept')).toBe('application/json');
  });

  it('HTTP 400 不抛错，保留完整 errors 列表供界面展示', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(
      { ok: false, errors: ['标题不能为空', '日期格式无效'], issues: [{ path: 'title', message: '标题不能为空' }] },
      400
    ));
    vi.stubGlobal('fetch', fetchMock);

    const result = await adminRequest('/api/admin/content/entry/blog/demo', { method: 'POST', json: {} });

    expect(result.httpOk).toBe(false);
    expect(result.status).toBe(400);
    expect(result.errors).toEqual(['标题不能为空', '日期格式无效']);
    expect(result.errorMessage).toBe('标题不能为空');
  });

  it('旧接口的单字段错误体（error / message）与纯文本错误都能提取', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => createJsonResponse({ ok: false, error: '写入被拒绝' }, 409)));
    const errorPayload = await adminRequest('/api/admin/content/delete/');

    vi.stubGlobal('fetch', vi.fn(async () => createJsonResponse({ ok: false, message: 'settings 不可写' }, 423)));
    const messagePayload = await adminRequest('/api/admin/settings/');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })));
    const textPayload = await adminRequest('/api/admin/settings/');

    expect(errorPayload.errors).toEqual(['写入被拒绝']);
    expect(messagePayload.errors).toEqual(['settings 不可写']);
    expect(textPayload.payload).toBe('Not Found');
    expect(textPayload.errors).toEqual([]);
    expect(textPayload.errorMessage).toBe('请求失败（HTTP 404）');
  });

  it('空响应体返回 null 而不是解析失败', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));

    const result = await adminRequest('/api/admin/content/delete/');

    expect(result.httpOk).toBe(true);
    expect(result.payload).toBeNull();
    expect(result.errors).toEqual([]);
    expect(result.errorMessage).toBeNull();
  });

  it('JSON 请求体自动序列化并设置 Content-Type，FormData 不覆盖浏览器 boundary', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await adminRequest('/api/admin/settings/', { method: 'POST', json: { revision: 'r1' } });
    const [, jsonInit] = getFetchCall(fetchMock);
    const jsonHeaders = new Headers(jsonInit?.headers);
    expect(jsonHeaders.get('content-type')).toBe('application/json; charset=utf-8');
    expect(jsonInit?.body).toBe(JSON.stringify({ revision: 'r1' }));

    const formData = new FormData();
    formData.set('slot', 'png');
    fetchMock.mockClear();
    await adminRequest('/api/admin/site-assets/upload/', { method: 'POST', body: formData });
    const [, formInit] = getFetchCall(fetchMock);
    const formHeaders = new Headers(formInit?.headers);
    expect(formHeaders.has('content-type')).toBe(false);
    expect(formInit?.body).toBe(formData);
  });

  it('调用方自定义 Accept 不被默认值覆盖', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await adminRequest('/api/admin/settings/', { headers: { accept: 'application/vnd.test+json' } });

    const [, init] = getFetchCall(fetchMock);
    expect(new Headers(init?.headers).get('accept')).toBe('application/vnd.test+json');
  });

  it('json 与 body 同时传入是编程错误', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => createJsonResponse({ ok: true })));

    await expect(
      adminRequest('/api/admin/settings/', { json: {}, body: new FormData() })
    ).rejects.toThrow(/json 与 body 不能同时传入/);
  });

  it('请求体序列化失败时不启动计时器，也不发请求', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    await expect(
      adminRequest('/api/admin/settings/', { method: 'POST', json: circular })
    ).rejects.toThrow(TypeError);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('adminRequest 传输失败语义', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('网络失败抛 kind=network，并保留原始 cause', async () => {
    const networkError = new TypeError('Failed to fetch');
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw networkError;
    }));

    const error = await adminRequest('/api/admin/settings/').catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(AdminRequestError);
    expect(error).toMatchObject({ kind: 'network' });
    expect(error instanceof Error ? error.message : '').toContain('网络请求失败');
    expect((error as AdminRequestError).cause).toBe(networkError);
  });

  it('调用前已取消的 signal 直接拒绝，不再发请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    controller.abort();

    await expect(
      adminRequest('/api/admin/settings/', { signal: controller.signal })
    ).rejects.toMatchObject({ kind: 'aborted' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('请求中被调用方取消抛 kind=aborted，而不是 network', async () => {
    vi.stubGlobal('fetch', createAbortableFetch());
    const controller = new AbortController();
    const request = adminRequest('/api/admin/settings/', { signal: controller.signal });

    controller.abort();

    await expect(request).rejects.toMatchObject({ kind: 'aborted', message: '请求已取消' });
  });

  it('超时抛 kind=timeout 并清理计时器，与调用方取消可区分', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', createAbortableFetch());

    const request = expect(
      adminRequest('/api/admin/settings/', { timeoutMs: 50 })
    ).rejects.toMatchObject({ kind: 'timeout', message: '请求超过 50ms 未响应' });

    await vi.advanceTimersByTimeAsync(50);
    await request;

    expect(vi.getTimerCount()).toBe(0);
  });

  it('timeoutMs <= 0 关闭超时计时器', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async () => createJsonResponse({ ok: true })));

    const result = await adminRequest('/api/admin/settings/', { timeoutMs: 0 });

    expect(result.httpOk).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('默认超时常量是 30 秒', () => {
    expect(ADMIN_REQUEST_DEFAULT_TIMEOUT_MS).toBe(30_000);
  });
});

describe('错误体提取', () => {
  it('errors 数组优先，其次 error，再次 message', () => {
    expect(extractAdminPayloadErrors({ errors: ['甲', '乙'], error: '丙', message: '丁' })).toEqual(['甲', '乙']);
    expect(extractAdminPayloadErrors({ errors: [], error: '丙', message: '丁' })).toEqual(['丙']);
    expect(extractAdminPayloadErrors({ message: '丁' })).toEqual(['丁']);
  });

  it('过滤空白与非字符串项，非对象返回空数组', () => {
    expect(extractAdminPayloadErrors({ errors: ['  ', '有效', 3, null] })).toEqual(['有效']);
    expect(extractAdminPayloadErrors(null)).toEqual([]);
    expect(extractAdminPayloadErrors('Not Found')).toEqual([]);
  });

  it('isAdminPayloadOk 只认对象上的 ok === true', () => {
    expect(isAdminPayloadOk({ ok: true })).toBe(true);
    expect(isAdminPayloadOk({ ok: 'true' })).toBe(false);
    expect(isAdminPayloadOk({ ok: false, errors: ['x'] })).toBe(false);
    expect(isAdminPayloadOk(null)).toBe(false);
  });
});

describe('示范迁移的调用方保持行为', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('fetchAdminImageJson 成功时返回服务端 payload', async () => {
    const payload = { ok: true, result: { items: [], page: 1, totalPages: 1, totalCount: 0 } };
    vi.stubGlobal('fetch', vi.fn(async () => createJsonResponse(payload)));

    await expect(fetchAdminImageJson('/api/admin/images/list/')).resolves.toEqual(payload);
  });

  it('fetchAdminImageJson 优先展示服务端 errors，无错误体时带 HTTP 状态码', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => createJsonResponse(
      { ok: false, errors: ['图片列表响应格式无效'] },
      400
    )));
    await expect(fetchAdminImageJson('/api/admin/images/list/')).rejects.toThrow('图片列表响应格式无效');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })));
    await expect(fetchAdminImageJson('/api/admin/images/list/')).rejects.toThrow('图片接口请求失败（HTTP 404）');
  });

  it('requestSettingsWrite 用 JSON POST 发送快照并原样交回 response / payload', async () => {
    const payload = { ok: true, payload: { revision: 'r2', settings: {} } };
    const fetchMock = vi.fn(async () => createJsonResponse(payload));
    vi.stubGlobal('fetch', fetchMock);

    const result = await requestSettingsWrite({
      endpoint: '/api/admin/settings',
      currentUrl: 'http://localhost:4321/admin/theme/',
      revision: 'r1',
      settings: {} as EditableSettings,
      dryRun: true
    });

    expect(result.response.status).toBe(200);
    expect(result.payload).toEqual(payload);
    const [input, init] = getFetchCall(fetchMock);
    expect(String(input)).toBe('http://localhost:4321/api/admin/settings?dryRun=1');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json; charset=utf-8');
    expect(JSON.parse(String(init?.body))).toEqual({ revision: 'r1', settings: {} });
  });

  it('requestSettingsWrite 缺 revision 时直接失败，不发出请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(requestSettingsWrite({
      endpoint: '/api/admin/settings',
      currentUrl: 'http://localhost:4321/admin/theme/',
      revision: null,
      settings: {} as EditableSettings
    })).rejects.toThrow('missing-revision');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
