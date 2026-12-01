import { defineMiddleware } from 'astro:middleware';
import { resolveAdminApiGate } from './lib/admin-console/admin-api';

/**
 * 后台接口的统一门禁：`/api/admin/**` 在生产构建（含静态预渲染）一律 404，
 * 只有 dev server 与 VITEST 放行。端点自身只保留业务分支。
 *
 * 静态站点的 `dist/api/admin/**` 仍是 9 字节 `Not Found`：构建期中间件先短路，
 * 与 0.2.2 逐端点返回 404 壳的产物字节一致。
 */
export const onRequest = defineMiddleware((context, next) => {
  const gate = resolveAdminApiGate({
    pathname: context.url.pathname,
    dev: Boolean(import.meta.env.DEV),
    vitest: Boolean(process.env.VITEST)
  });
  return gate ?? next();
});
