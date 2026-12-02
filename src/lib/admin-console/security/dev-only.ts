import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { APIContext, APIRoute } from 'astro';
import {
  ADMIN_DEV_ONLY_NOT_FOUND,
  ADMIN_METHOD_NOT_ALLOWED,
  createAdminJsonErrorResponse
} from '../admin-api';

/**
 * 管理端 dev-only 守卫的唯一实现（审计 Q05/Q14、SEC-05）。
 *
 * 现状与缺口：
 * - 生产构建下 `/api/admin/**` 一律 9 字节 404（中间件 + 端点双保险），这部分不变；
 * - dev server 里此前只校验同源 Origin/Referer。Origin 是客户端可控字符串，
 *   `curl -H 'Origin: http://localhost:4321'` 就能重放，所以它只是 CSRF 防护，不是认证。
 *
 * 这里补上「loopback + 一次性 token」双条件：
 * - loopback：请求必须来自本机回环地址，挡住 `astro dev --host` 暴露到局域网时被远程写入；
 * - token：dev server 启动时生成一次，中间件在后台页面响应上写 HttpOnly + SameSite=Strict
 *   cookie（见 `src/middleware.ts`），同源 fetch 自动携带。跨站页面既读不到 cookie
 *   （HttpOnly + 跨源不可读），普通跨站请求也不会被浏览器带上（SameSite=Strict）。
 *
 * `process.env.VITEST` 保留逃生舱：大量既有单测直接 import 路由 handler 调 POST，
 * 没有浏览器上下文可以拿 cookie；只在测试进程放行，生产构建与真实 dev server 都走完整检查。
 *
 * 例外通道 `ASTRO_WHONO_ADMIN_DEV_ALLOW`：本机回环是默认口径，但把 dev server 起在
 * 局域网（`--host 0.0.0.0`）给别的设备看预览时，客户端地址不是回环，预览与保存会被这条
 * 规则拦掉。显式列出可信来源（IPv4 / IPv4 CIDR / `*`）才放行，且写请求**仍然校验 token**——
 * 所以它不是把门打开，而是把「可信客户端」从回环扩到指定的网段。
 */

/** 写请求显式携带的 token 头（给 curl / 脚本用；浏览器走 cookie）。 */
export const ADMIN_DEV_TOKEN_HEADER = 'x-admin-dev-token';
/** 中间件注入浏览器的单会话 token cookie。 */
export const ADMIN_DEV_TOKEN_COOKIE = 'astro-whono-admin-dev-token';
/** 手动联调时可用环境变量固定 token，省去从浏览器复制 cookie。 */
export const ADMIN_DEV_TOKEN_ENV = 'ASTRO_WHONO_ADMIN_DEV_TOKEN';
/** 额外可信来源：逗号分隔的 IPv4 / IPv4 CIDR / `*`，用于局域网预览。 */
export const ADMIN_DEV_ALLOW_ENV = 'ASTRO_WHONO_ADMIN_DEV_ALLOW';

const ADMIN_DEV_TOKEN_GLOBAL_KEY = '__astroWhonoAdminDevToken' as const;
const SAFE_HTTP_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

type AdminDevTokenGlobal = typeof globalThis & {
  [ADMIN_DEV_TOKEN_GLOBAL_KEY]?: string;
};

const tokenGlobal = globalThis as AdminDevTokenGlobal;

/**
 * token 落在 `globalThis` 而不是模块变量：dev 下 Vite 按模块图热更新，
 * 文件被重新求值时模块级变量会重置，已经打开的后台页会突然 403；
 * 全局槽位在同一 dev server 进程内稳定，只有重启进程才换新 token。
 */
const createAdminDevToken = (): string => {
  const override = String(process.env[ADMIN_DEV_TOKEN_ENV] ?? '').trim();
  return override || randomBytes(32).toString('base64url');
};

/** 当前 dev server 进程的一次性 token；未生成时惰性生成并缓存。 */
export const getAdminDevToken = (): string => {
  const override = String(process.env[ADMIN_DEV_TOKEN_ENV] ?? '').trim();
  if (override) return override;
  const cached = tokenGlobal[ADMIN_DEV_TOKEN_GLOBAL_KEY];
  if (cached) return cached;
  const token = createAdminDevToken();
  tokenGlobal[ADMIN_DEV_TOKEN_GLOBAL_KEY] = token;
  return token;
};

/** 从 Cookie 头里取指定名字的值；`document.cookie` 之外的原始头解析，便于纯函数测试。 */
export const readCookieValue = (cookieHeader: string | null | undefined, name: string): string => {
  const raw = String(cookieHeader ?? '').trim();
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const separatorIndex = part.indexOf('=');
    if (separatorIndex < 0) continue;
    if (part.slice(0, separatorIndex).trim() !== name) continue;
    return part.slice(separatorIndex + 1).trim();
  }
  return '';
};

/** 浏览器写请求的 token 来源：显式头优先，其次中间件注入的 cookie。 */
export const readAdminDevToken = (request: Request): string =>
  (request.headers.get(ADMIN_DEV_TOKEN_HEADER) ?? '').trim()
  || readCookieValue(request.headers.get('cookie'), ADMIN_DEV_TOKEN_COOKIE);

const isIpv4Loopback = (value: string): boolean => {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!match) return false;
  const octets = match.slice(1).map((octet) => Number(octet));
  return octets.every((octet) => octet >= 0 && octet <= 255) && octets[0] === 127;
};

/**
 * 判断 `context.clientAddress` 是否回环。
 *
 * Node 在不同监听方式下给出的地址形态不同：IPv4 (`127.0.0.1`)、IPv6 (`::1`)、
 * IPv4-mapped IPv6 (`::ffff:127.0.0.1` / `::ffff:7f00:1`)。三种都按回环处理，
 * 否则 `localhost` 解析成 IPv6 时整站后台会被误拒。
 */
export const isLoopbackClientAddress = (address: string | null | undefined): boolean => {
  const value = String(address ?? '').trim().toLowerCase();
  if (!value) return false;
  if (value === '::1' || value === '0:0:0:0:0:0:0:1' || value === 'localhost') return true;

  if (value.startsWith('::ffff:')) {
    const mapped = value.slice('::ffff:'.length);
    if (isIpv4Loopback(mapped)) return true;
    // IPv4-mapped 的十六进制形式：::ffff:7f00:1 对应 127.0.0.1（首段 0x7f00-0x7fff）。
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (!hexMatch) return false;
    const highWord = Number.parseInt(hexMatch[1] ?? '', 16);
    return highWord >= 0x7f00 && highWord <= 0x7fff;
  }

  // 去掉 IPv6 zone id（fe80::1%en0 这类），只保留地址本体再判断。
  return isIpv4Loopback(value.split('%')[0] ?? value);
};

/** 把 IPv4 点分地址解析成 32 位整数；非法时返回 null。 */
const parseIpv4 = (value: string): number | null => {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value.trim());
  if (!match) return null;
  const octets = match.slice(1).map((octet) => Number(octet));
  if (octets.some((octet) => octet < 0 || octet > 255)) return null;
  const [a, b, c, d] = octets as [number, number, number, number];
  return ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
};

/**
 * 判断客户端地址是否命中 `ASTRO_WHONO_ADMIN_DEV_ALLOW` 列出的可信来源。
 *
 * 只支持三种写法，够用且不容易写错：`*`（任意来源）、单个 IPv4、IPv4 CIDR（`192.168.1.0/24`）。
 * IPv6 与主机名不在这里展开：局域网预览走的是 IPv4，写复杂规则反而不好审。
 */
export const isAllowlistedClientAddress = (
  address: string | null | undefined,
  spec: string | null | undefined
): boolean => {
  const entries = String(spec ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) return false;

  const raw = String(address ?? '').trim().toLowerCase();
  if (!raw) return false;
  // IPv4-mapped IPv6（`::ffff:192.168.1.5`）按后面的 IPv4 判断。
  const ipv4Text = raw.startsWith('::ffff:') ? raw.slice('::ffff:'.length) : raw;
  const target = parseIpv4(ipv4Text);

  for (const entry of entries) {
    if (entry === '*') return true;
    if (entry.includes('/')) {
      const [network, maskText] = entry.split('/', 2) as [string, string];
      const mask = Number(maskText);
      const base = parseIpv4(network);
      if (base === null || target === null) continue;
      if (!Number.isInteger(mask) || mask < 0 || mask > 32) continue;
      if (mask === 0) return true;
      const shift = 32 - mask;
      // 用无符号右移掩码：结果两侧都是 uint32，`>>> 0` 收掉符号位。
      if ((base >>> shift) === (target >>> shift)) return true;
      continue;
    }
    if (target !== null && parseIpv4(entry) === target) return true;
  }
  return false;
};

const isSafeHttpMethod = (method: string): boolean =>
  SAFE_HTTP_METHODS.has(method.trim().toUpperCase());

const tokensMatch = (provided: string, expected: string): boolean => {
  if (!provided || !expected) return false;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(providedBuffer, expectedBuffer);
};

export type AdminDevGuardFacts = {
  /** `import.meta.env.DEV`：真实 dev server（含 SSR 路由）。 */
  dev: boolean;
  /** `process.env.VITEST`：单测逃生舱，只在测试进程生效。 */
  test: boolean;
  method: string;
  /** 请求来源是否回环；生产构建阶段无需探测，直接 false。 */
  loopback: boolean;
  /** 请求来源是否命中 `ASTRO_WHONO_ADMIN_DEV_ALLOW`；缺省 false。 */
  allowlisted?: boolean;
  /** 请求携带的 token（头或 cookie）。 */
  providedToken: string;
  /** 当前进程签发的一次性 token。 */
  expectedToken: string;
};

export type AdminDevGuardDenialReason =
  | 'production'
  | 'non-loopback'
  | 'missing-token'
  | 'invalid-token';

export type AdminDevGuardDecision =
  | { allowed: true; mode: 'development' | 'test' }
  | {
      allowed: false;
      /** 生产 404 与 dev 403 分开，前者保持既有 9 字节壳契约。 */
      status: 404 | 403;
      reason: AdminDevGuardDenialReason;
      error: string;
    };

/**
 * 纯函数守卫：把「dev/test/loopback/token」四个事实收敛成一个决定。
 *
 * 顺序即语义：生产 404 → 测试放行 → 非可信来源 403 → 写请求校验 token。
 * 「可信来源」= 回环，或显式命中 `ASTRO_WHONO_ADMIN_DEV_ALLOW`（局域网预览用）。
 * 读请求（GET/HEAD/OPTIONS）只要求 dev + 可信来源；写请求额外要求 token。
 */
export const resolveAdminDevGuard = (facts: AdminDevGuardFacts): AdminDevGuardDecision => {
  if (!facts.dev && !facts.test) {
    return {
      allowed: false,
      status: 404,
      reason: 'production',
      error: 'Not Found'
    };
  }

  // 单测逃生舱放在 loopback 之前：Vitest 里没有真实 socket，按设计不模拟网络来源。
  if (facts.test) return { allowed: true, mode: 'test' };

  if (!facts.loopback && !facts.allowlisted) {
    return {
      allowed: false,
      status: 403,
      reason: 'non-loopback',
      error:
        '后台接口只允许本机回环地址访问：请用 http://localhost / 127.0.0.1 打开开发服务器；'
        + '需要在局域网预览时，给 dev server 设置 ASTRO_WHONO_ADMIN_DEV_ALLOW=<可信网段>（如 192.168.1.0/24）。'
    };
  }

  if (!isSafeHttpMethod(facts.method)) {
    if (!facts.providedToken) {
      return {
        allowed: false,
        status: 403,
        reason: 'missing-token',
        error: '写请求缺少开发 token：请刷新后台页面（由 dev server 注入一次性 cookie）后重试。'
      };
    }
    if (!tokensMatch(facts.providedToken, facts.expectedToken)) {
      return {
        allowed: false,
        status: 403,
        reason: 'invalid-token',
        error: '开发 token 已失效：请刷新后台页面；dev server 重启后 token 会重新签发。'
      };
    }
  }

  return { allowed: true, mode: 'development' };
};

const readClientAddress = (context: APIContext): string => {
  try {
    return context.clientAddress;
  } catch {
    // 静态预渲染没有 clientAddress；这条路径在 dev=false 时不会走到，兜底避免抛错。
    return '';
  }
};

/** 当前进程配置的可信来源（局域网预览用）；未设置时为空串。 */
export const getAdminDevAllowSpec = (): string =>
  String(process.env[ADMIN_DEV_ALLOW_ENV] ?? '').trim();

export type RequireDevOnlyEnvironment = {
  dev: boolean;
  test: boolean;
  token: string;
};

export type RequireDevOnlyOptions = {
  /** 测试注入；默认每次请求重新读运行环境（dev server 热更新后仍准确）。 */
  environment?: () => Partial<RequireDevOnlyEnvironment>;
};

/** 把守卫接到单个 route handler 上：`export const POST = requireDevOnly(handlePost)`。 */
export const requireDevOnly = (
  handler: APIRoute,
  options: RequireDevOnlyOptions = {}
): APIRoute => async (context) => {
  const injected = options.environment?.();
  const dev = injected?.dev ?? Boolean(import.meta.env.DEV);
  const test = injected?.test ?? Boolean(process.env.VITEST);

  // 生产构建：不碰 context.request/clientAddress（静态预渲染的 context 只有 url），
  // 直接返回 9 字节 404 壳，保持既有产物契约。
  if (!dev && !test) return ADMIN_DEV_ONLY_NOT_FOUND();

  // 单测逃生舱：既有用例大量直接 `GET({ url })` / `POST({ request, url })` 调用 handler，
  // 不构造完整 APIContext；测试模式下不进 token/loopback 分支。
  if (test) return handler(context);

  const expectedToken = injected?.token ?? getAdminDevToken();
  const clientAddress = readClientAddress(context);
  const loopback = isLoopbackClientAddress(clientAddress);
  const allowlisted = isAllowlistedClientAddress(clientAddress, process.env[ADMIN_DEV_ALLOW_ENV]);
  const decision = resolveAdminDevGuard({
    dev,
    test,
    method: context.request.method,
    loopback,
    allowlisted,
    providedToken: readAdminDevToken(context.request),
    expectedToken
  });

  if (decision.allowed) return handler(context);
  if (decision.status === 404) return ADMIN_DEV_ONLY_NOT_FOUND();
  return createAdminJsonErrorResponse(decision.status, [decision.error]);
};

/** GET 静态壳：生产构建预渲染 404，dev 下也返回 404（GET 没有语义）。 */
export const createAdminDevOnlyNotFoundRoute = (): APIRoute =>
  requireDevOnly(() => ADMIN_DEV_ONLY_NOT_FOUND());

/** POST-only 路由的 GET 壳：dev 下 405 + allow，生产构建 404。 */
export const createAdminMethodNotAllowedRoute = (allow = 'POST'): APIRoute =>
  requireDevOnly(() => ADMIN_METHOD_NOT_ALLOWED(allow));

/**
 * 后台页面路径判定（middleware 用）：把部署 base 剥掉后看是否 `/admin` 或 `/admin/**`。
 * 只对页面 GET 生效，排除 `/api/admin/**` 与静态资源。
 */
export const isAdminDevPagePath = (pathname: string, base = '/'): boolean => {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  const basePath = String(base ?? '/').trim().replace(/^\/+|\/+$/g, '');
  const prefixedBase = basePath ? `/${basePath}` : '';
  const relative = prefixedBase
    && (normalized === prefixedBase || normalized.startsWith(`${prefixedBase}/`))
    ? normalized.slice(prefixedBase.length) || '/'
    : normalized;
  if (relative.startsWith('/api/')) return false;
  return relative === '/admin' || relative.startsWith('/admin/');
};
