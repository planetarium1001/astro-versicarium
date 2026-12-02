import { describe, expect, it, vi } from 'vitest';
import {
  ADMIN_DEV_TOKEN_COOKIE,
  ADMIN_DEV_TOKEN_HEADER,
  createAdminDevOnlyNotFoundRoute,
  createAdminMethodNotAllowedRoute,
  getAdminDevToken,
  isAdminDevPagePath,
  isAllowlistedClientAddress,
  isLoopbackClientAddress,
  readAdminDevToken,
  readCookieValue,
  requireDevOnly,
  resolveAdminDevGuard
} from '../src/lib/admin-console/security/dev-only';

/**
 * dev-only 守卫（ac-9 / 审计 Q05、Q14、SEC-05）：
 * 生产 404 → Vitest 逃生舱 → dev 下 loopback 必选 → 写请求再校验一次性 token。
 */

const createRequest = (url: string, init: RequestInit = {}): Request => new Request(url, init);

const createDevContext = (
  url: string,
  init: RequestInit,
  clientAddress: string
): Parameters<Awaited<ReturnType<typeof requireDevOnly>>>[0] =>
  ({
    request: createRequest(url, init),
    clientAddress
  }) as never;

const createHandler = () =>
  vi.fn(async () => new Response(JSON.stringify({ ok: true, result: { written: true } }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  }));

describe('admin security: dev-only 守卫决策（纯函数）', () => {
  const expectedToken = 'test-token-value';

  it('生产构建一律 404，不读取请求事实', () => {
    const decision = resolveAdminDevGuard({
      dev: false,
      test: false,
      method: 'GET',
      loopback: true,
      providedToken: expectedToken,
      expectedToken
    });

    expect(decision).toMatchObject({ allowed: false, status: 404, reason: 'production' });
  });

  it('Vitest 逃生舱：测试进程放行，不要求 loopback/token', () => {
    expect(resolveAdminDevGuard({
      dev: true,
      test: true,
      method: 'POST',
      loopback: false,
      providedToken: '',
      expectedToken
    })).toEqual({ allowed: true, mode: 'test' });
  });

  it('dev 下非 loopback 的读/写请求都被拒绝', () => {
    const decision = resolveAdminDevGuard({
      dev: true,
      test: false,
      method: 'POST',
      loopback: false,
      providedToken: '',
      expectedToken
    });

    expect(decision).toMatchObject({ allowed: false, status: 403, reason: 'non-loopback' });

    expect(resolveAdminDevGuard({
      dev: true,
      test: false,
      method: 'GET',
      loopback: false,
      providedToken: '',
      expectedToken
    })).toMatchObject({ allowed: false, status: 403, reason: 'non-loopback' });
  });

  it('dev 下 loopback 但写请求缺 token / token 错误时被拒绝', () => {
    expect(resolveAdminDevGuard({
      dev: true,
      test: false,
      method: 'POST',
      loopback: true,
      providedToken: '',
      expectedToken
    })).toMatchObject({ allowed: false, status: 403, reason: 'missing-token' });

    expect(resolveAdminDevGuard({
      dev: true,
      test: false,
      method: 'POST',
      loopback: true,
      providedToken: `${expectedToken}-stale`,
      expectedToken
    })).toMatchObject({ allowed: false, status: 403, reason: 'invalid-token' });
  });

  it('dev 下 loopback + 正确 token 的写请求通过；读请求只要求 loopback', () => {
    expect(resolveAdminDevGuard({
      dev: true,
      test: false,
      method: 'post',
      loopback: true,
      providedToken: expectedToken,
      expectedToken
    })).toEqual({ allowed: true, mode: 'development' });

    expect(resolveAdminDevGuard({
      dev: true,
      test: false,
      method: 'GET',
      loopback: true,
      providedToken: '',
      expectedToken
    })).toEqual({ allowed: true, mode: 'development' });
  });

  it('loopback 判定覆盖 IPv4 / IPv6 / IPv4-mapped IPv6', () => {
    for (const address of ['127.0.0.1', '127.1.2.3', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1', '::ffff:7f00:1']) {
      expect(isLoopbackClientAddress(address), address).toBe(true);
    }
    for (const address of ['', null, undefined, '192.168.1.10', '10.0.0.1', '173.18.0.1', '127.0.0.999', 'evil.example']) {
      expect(isLoopbackClientAddress(address), String(address)).toBe(false);
    }
  });

  it('token 读取：显式头优先，其次 cookie', () => {
    const viaHeader = createRequest('http://127.0.0.1:4321/api/admin/content/create', {
      method: 'POST',
      headers: { [ADMIN_DEV_TOKEN_HEADER]: 'from-header' }
    });
    expect(readAdminDevToken(viaHeader)).toBe('from-header');

    const viaCookie = createRequest('http://127.0.0.1:4321/api/admin/content/create', {
      method: 'POST',
      headers: {
        cookie: `theme=dark; ${ADMIN_DEV_TOKEN_COOKIE}=from-cookie; other=1`
      }
    });
    expect(readAdminDevToken(viaCookie)).toBe('from-cookie');

    const both = createRequest('http://127.0.0.1:4321/api/admin/content/create', {
      method: 'POST',
      headers: {
        [ADMIN_DEV_TOKEN_HEADER]: 'from-header',
        cookie: `${ADMIN_DEV_TOKEN_COOKIE}=from-cookie`
      }
    });
    expect(readAdminDevToken(both)).toBe('from-header');

    expect(readCookieValue('a=1; b=2', 'b')).toBe('2');
    expect(readCookieValue('', 'b')).toBe('');
    expect(readCookieValue(null, 'b')).toBe('');
  });

  it('后台页面判定只认 /admin 前缀，不误伤 API 与相似前缀', () => {
    expect(isAdminDevPagePath('/admin')).toBe(true);
    expect(isAdminDevPagePath('/admin/')).toBe(true);
    expect(isAdminDevPagePath('/admin/content/')).toBe(true);
    expect(isAdminDevPagePath('/api/admin/content/create')).toBe(false);
    expect(isAdminDevPagePath('/adminx')).toBe(false);
    expect(isAdminDevPagePath('/blog/admin')).toBe(false);
    // 子路径部署：先剥 base 再判定。
    expect(isAdminDevPagePath('/astro-versicarium/admin/theme/', '/astro-versicarium/')).toBe(true);
    expect(isAdminDevPagePath('/astro-versicarium/blog/', '/astro-versicarium/')).toBe(false);
  });

  it('进程 token 非空且同进程稳定（dev server 重启才换）', () => {
    const first = getAdminDevToken();
    expect(first.length).toBeGreaterThanOrEqual(16);
    expect(getAdminDevToken()).toBe(first);
  });
});

describe('admin security: requireDevOnly 路由包装器', () => {
  const token = 'test-token-value';
  const writeUrl = 'http://127.0.0.1:4321/api/admin/content/create';
  const environment = () => ({ dev: true, test: false, token });

  it('生产环境短路返回 9 字节 Not Found，不调用业务 handler', async () => {
    const handler = createHandler();
    const wrapped = requireDevOnly(handler, {
      environment: () => ({ dev: false, test: false, token })
    });

    const response = await wrapped({ request: createRequest(writeUrl, { method: 'POST' }) } as never);

    expect(handler).not.toHaveBeenCalled();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Not Found');
  });

  it('测试环境直接透传业务 handler（既有单测的精简 context 也要能用）', async () => {
    const handler = createHandler();
    const wrapped = requireDevOnly(handler, {
      environment: () => ({ dev: true, test: true, token })
    });

    const response = await wrapped({ url: new URL(writeUrl) } as never);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
  });

  it('dev 下非 loopback 的写请求被拒绝（哪怕带了 token）', async () => {
    const handler = createHandler();
    const wrapped = requireDevOnly(handler, { environment });

    const response = await wrapped(createDevContext(writeUrl, {
      method: 'POST',
      headers: {
        origin: 'http://127.0.0.1:4321',
        'content-type': 'application/json',
        [ADMIN_DEV_TOKEN_HEADER]: token
      }
    }, '192.168.1.10'));

    expect(handler).not.toHaveBeenCalled();
    expect(response.status).toBe(403);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.errors[0]).toContain('本机回环');
  });

  it('dev 下 loopback + 正确 token 的写请求通过', async () => {
    const handler = createHandler();
    const wrapped = requireDevOnly(handler, { environment });

    const response = await wrapped(createDevContext(writeUrl, {
      method: 'POST',
      headers: {
        origin: 'http://127.0.0.1:4321',
        'content-type': 'application/json',
        [ADMIN_DEV_TOKEN_HEADER]: token
      }
    }, '127.0.0.1'));

    expect(handler).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
  });

  it('dev 下 token 走中间件注入的 HttpOnly cookie 也能通过', async () => {
    const handler = createHandler();
    const wrapped = requireDevOnly(handler, { environment });

    const response = await wrapped(createDevContext(writeUrl, {
      method: 'POST',
      headers: {
        origin: 'http://127.0.0.1:4321',
        'content-type': 'application/json',
        cookie: `${ADMIN_DEV_TOKEN_COOKIE}=${token}`
      }
    }, '::1'));

    expect(handler).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
  });

  it('dev 下 loopback 写请求缺 token 返回 403 且提示刷新页面', async () => {
    const handler = createHandler();
    const wrapped = requireDevOnly(handler, { environment });

    const response = await wrapped(createDevContext(writeUrl, {
      method: 'POST',
      headers: { origin: 'http://127.0.0.1:4321', 'content-type': 'application/json' }
    }, '127.0.0.1'));

    expect(handler).not.toHaveBeenCalled();
    expect(response.status).toBe(403);
    const payload = JSON.parse(await response.text());
    expect(payload.errors[0]).toContain('刷新后台页面');
  });

  it('dev 下读请求只要求 loopback，不要求 token', async () => {
    const handler = createHandler();
    const wrapped = requireDevOnly(handler, { environment });

    const response = await wrapped(createDevContext('http://127.0.0.1:4321/api/admin/images/list', {
      method: 'GET'
    }, '127.0.0.1'));

    expect(handler).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
  });

  it('POST-only 路由的 GET 壳在 dev 下是 405 + allow，生产是 404', async () => {
    const readOnly = createAdminMethodNotAllowedRoute('POST');
    // 该壳没有注入口，按真实运行环境判断；Vitest 下走测试逃生舱 → 405。
    const response = await readOnly({ url: new URL(writeUrl) } as never);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');

    const hiddenGet = createAdminDevOnlyNotFoundRoute();
    const hiddenResponse = await hiddenGet({ url: new URL(writeUrl) } as never);
    expect(hiddenResponse.status).toBe(404);
    expect(await hiddenResponse.text()).toBe('Not Found');
  });
});

describe('dev server 局域网预览：ASTRO_WHONO_ADMIN_DEV_ALLOW', () => {
  it('IPv4 / CIDR / 通配三种写法都能命中，未知来源不命中', () => {
    expect(isAllowlistedClientAddress('192.0.2.10', '192.0.2.10')).toBe(true);
    expect(isAllowlistedClientAddress('192.0.2.10', '10.0.0.1')).toBe(false);
    expect(isAllowlistedClientAddress('192.0.2.10', '192.0.2.0/24')).toBe(true);
    expect(isAllowlistedClientAddress('198.51.100.5', '192.0.2.0/24')).toBe(false);
    expect(isAllowlistedClientAddress('192.0.2.10', '*')).toBe(true);
    expect(isAllowlistedClientAddress('192.0.2.10', '10.0.0.0/8, 192.0.2.0/24')).toBe(true);
    // IPv4-mapped IPv6 与空配置
    expect(isAllowlistedClientAddress('::ffff:192.0.2.10', '192.0.2.0/24')).toBe(true);
    expect(isAllowlistedClientAddress('192.0.2.10', '')).toBe(false);
    // 非法配置不误放行
    expect(isAllowlistedClientAddress('192.0.2.10', '192.0.2.0/99')).toBe(false);
    expect(isAllowlistedClientAddress('192.0.2.10', 'not-an-ip')).toBe(false);
  });

  it('命中 allowlist 的非回环请求放行，但写请求仍然要求 token', () => {
    const base = {
      dev: true,
      test: false,
      loopback: false,
      allowlisted: true,
      method: 'GET',
      providedToken: '',
      expectedToken: 'token-abc'
    };

    expect(resolveAdminDevGuard(base)).toMatchObject({ allowed: true, mode: 'development' });

    // 写请求缺 token 仍然 403：allowlist 只解决「来源」，不代替鉴权。
    expect(resolveAdminDevGuard({ ...base, method: 'POST' }))
      .toMatchObject({ allowed: false, status: 403, reason: 'missing-token' });
    expect(resolveAdminDevGuard({ ...base, method: 'POST', providedToken: 'token-abc' }))
      .toMatchObject({ allowed: true, mode: 'development' });
  });

  it('未配置 allowlist 时非回环请求仍被挡住（默认口径不变）', () => {
    expect(resolveAdminDevGuard({
      dev: true,
      test: false,
      loopback: false,
      allowlisted: false,
      method: 'GET',
      providedToken: 'token-abc',
      expectedToken: 'token-abc'
    })).toMatchObject({ allowed: false, status: 403, reason: 'non-loopback' });
  });
});
