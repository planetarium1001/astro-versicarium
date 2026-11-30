import { describe, expect, it, vi } from 'vitest';

import {
  ADMIN_DEV_ONLY_NOT_FOUND_BODY,
  ADMIN_JSON_HEADERS,
  createAdminDevOnlyNotFoundRoute,
  createAdminJsonErrorResponse,
  createAdminJsonResponse,
  createAdminJsonSuccess,
  createAdminMethodNotAllowedRoute,
  resolveAdminApiGate,
  withAdminDevOnly
} from '../src/lib/admin-console/admin-api';

const createContext = (pathname = '/api/admin/content/create') =>
  ({ url: new URL(`http://localhost:4321${pathname}`) }) as never;

describe('/api/admin 中间件闸门', () => {
  it('dev 与 VITEST 环境放行，生产环境只拦 /api/admin 前缀', () => {
    expect(resolveAdminApiGate({ pathname: '/api/admin', dev: true, vitest: false })).toBeNull();
    expect(resolveAdminApiGate({ pathname: '/api/admin/content/create', dev: false, vitest: true })).toBeNull();
    expect(resolveAdminApiGate({ pathname: '/blog', dev: false, vitest: false })).toBeNull();
    expect(resolveAdminApiGate({ pathname: '/api/admin-backup', dev: false, vitest: false })).toBeNull();
    expect(resolveAdminApiGate({ pathname: '/api/adminx/content', dev: false, vitest: false })).toBeNull();
  });

  it('生产环境返回 9 字节 Not Found 壳，覆盖带与不带结尾斜杠的路径', async () => {
    for (const pathname of ['/api/admin', '/api/admin/', '/api/admin/content/create/', '/api/admin/preview']) {
      const response = resolveAdminApiGate({ pathname, dev: false, vitest: false });
      expect(response, pathname).not.toBeNull();
      expect(response?.status).toBe(404);
      expect(await response?.text()).toBe(ADMIN_DEV_ONLY_NOT_FOUND_BODY);
      expect(ADMIN_DEV_ONLY_NOT_FOUND_BODY).toHaveLength(9);
    }
  });
});

describe('admin-api 端点包装器', () => {
  it('withAdminDevOnly 在生产环境短路，不调用业务 handler', async () => {
    const handler = vi.fn(async () => createAdminJsonSuccess({ written: true }));
    const wrapped = withAdminDevOnly(handler, { isAllowed: () => false });

    const response = await wrapped(createContext());

    expect(handler).not.toHaveBeenCalled();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Not Found');
  });

  it('withAdminDevOnly 在放行环境透传给业务 handler', async () => {
    const handler = vi.fn(async () => createAdminJsonSuccess({ written: true }));
    const wrapped = withAdminDevOnly(handler, { isAllowed: () => true });

    const response = await wrapped(createContext());

    expect(handler).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(JSON.parse(await response.text())).toEqual({ ok: true, result: { written: true } });
  });

  it('GET 壳在放行环境是 405 + allow，在非放行环境是 404', async () => {
    const allowed = createAdminMethodNotAllowedRoute();
    const denied = createAdminDevOnlyNotFoundRoute();

    expect((await allowed(createContext())).status).toBe(405);

    const response404 = await denied(createContext());
    expect(response404.status).toBe(404);
    expect(await response404.text()).toBe('Not Found');
  });
});

describe('admin-api JSON 响应约定', () => {
  it('成功响应保持 2 空格缩进、ok:true 与 no-store', async () => {
    const response = createAdminJsonSuccess({ changed: true }, { extra: { payload: { revision: 'r1' } } });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(ADMIN_JSON_HEADERS['content-type']);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(text).toBe('{\n  "ok": true,\n  "result": {\n    "changed": true\n  },\n  "payload": {\n    "revision": "r1"\n  }\n}');
    expect(JSON.parse(text)).toEqual({ ok: true, result: { changed: true }, payload: { revision: 'r1' } });
  });

  it('错误响应不带 issues 字段，带 issues 时保持既有形状', async () => {
    const withoutIssues = createAdminJsonErrorResponse(400, ['请求体缺少 collection']);
    expect(JSON.parse(await withoutIssues.text())).toEqual({
      ok: false,
      errors: ['请求体缺少 collection']
    });

    const withIssues = createAdminJsonErrorResponse(400, ['bad'], [{ path: 'collection', message: 'bad' }]);
    expect(JSON.parse(await withIssues.text())).toEqual({
      ok: false,
      errors: ['bad'],
      issues: [{ path: 'collection', message: 'bad' }]
    });

    const explicitStatus = createAdminJsonResponse({ ok: false }, { status: 409 });
    expect(explicitStatus.status).toBe(409);
  });
});
