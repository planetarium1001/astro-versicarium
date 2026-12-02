import { defineMiddleware } from 'astro:middleware';
import { resolveAdminApiGate } from './lib/admin-console/admin-api';
import {
  ADMIN_DEV_TOKEN_COOKIE,
  getAdminDevToken,
  isAdminDevPagePath
} from './lib/admin-console/security/dev-only';

/**
 * 后台接口的统一门禁：`/api/admin/**` 在生产构建（含静态预渲染）一律 404，
 * 只有 dev server 与 VITEST 放行。端点自身只保留业务分支。
 *
 * 静态站点的 `dist/api/admin/**` 仍是 9 字节 `Not Found`：构建期中间件先短路，
 * 与 0.2.2 逐端点返回 404 壳的产物字节一致。
 *
 * dev 下还给后台页面注入一次性 token cookie：`requireDevOnly` 对写接口要求
 * 「loopback + token」双条件。cookie 必须是 HttpOnly + SameSite=Strict——
 * HttpOnly 让同源脚本也读不到（避免 XSS 顺手拿走），SameSite=Strict 让
 * 跨站请求根本带不上；同源 fetch 默认 `credentials: 'same-origin'` 会自动携带。
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const gate = resolveAdminApiGate({
    pathname: context.url.pathname,
    dev: Boolean(import.meta.env.DEV),
    vitest: Boolean(process.env.VITEST)
  });
  if (gate) return gate;

  const isDevServer = Boolean(import.meta.env.DEV) && !process.env.VITEST;
  if (
    isDevServer
    && context.request.method === 'GET'
    && isAdminDevPagePath(context.url.pathname, import.meta.env.BASE_URL)
  ) {
    // 先让页面渲染/读取自己的 cookie，再刷新 token：dev server 重启后旧 cookie 失效，
    // 下一次页面导航会拿到新值；写接口侧对失效 token 返回可操作的“请刷新页面”文案。
    const response = await next();
    context.cookies.set(ADMIN_DEV_TOKEN_COOKIE, getAdminDevToken(), {
      httpOnly: true,
      sameSite: 'strict',
      path: '/'
    });
    return response;
  }

  return next();
});
