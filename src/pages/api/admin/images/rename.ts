import type { APIRoute } from 'astro';
import {
  ADMIN_JSON_HEADERS,
  createAdminJsonErrorResponse,
  readAdminJsonRequestBody,
  validateAdminJsonWriteRequest
} from '../../../../lib/admin-console/admin-api';
import { AdminImageRenameError, renameAdminImage } from '../../../../lib/admin-console/image-rename';
import { isRecord } from '../../../../lib/is-record';

/**
 * 图片重命名。仅开发环境可用：生产构建下返回 404，避免静态站点暴露写接口。
 * Body `{ from: 'images/blog/<slug>/old.webp', to: 'new.webp' }`，返回
 * `{ ok: true, result: { from, to, fileName, rewritten: [{ file, count }], skipped: [{ file, count }] } }`。
 * 目标已存在时返回 409 且不做改动；改名成功后同步改写内容里的引用（见 image-rename.ts）。
 *
 * 与其它写接口一致：先校验 Content-Type 与来源（Origin/Referer 同源），
 * 再按上限读 JSON 请求体，避免任意网页跨站触发写盘。
 */

const DEV_ONLY_NOT_FOUND_RESPONSE = new Response('Not Found', { status: 404 });

// 静态构建按 GET 预渲染每个路由；补上与其它接口一致的 404 壳，
// 避免 router 告警与 4KB HTML 404 fallback。POST 的 DEV/TEST 守卫不变。
export const GET: APIRoute = async () => DEV_ONLY_NOT_FOUND_RESPONSE.clone();

export const POST: APIRoute = async ({ request, url }) => {
  if (!import.meta.env.DEV && !process.env.VITEST) {
    return DEV_ONLY_NOT_FOUND_RESPONSE.clone();
  }

  const requestError = validateAdminJsonWriteRequest(request, url, 'Admin image rename', '重命名');
  if (requestError) {
    return createAdminJsonErrorResponse(requestError.status, [requestError.error]);
  }

  const bodyResult = await readAdminJsonRequestBody(request, {
    emptyBodyError: '请求体为空，请提交 from 与 to'
  });
  if (!bodyResult.ok) {
    return createAdminJsonErrorResponse(bodyResult.status, [bodyResult.error]);
  }

  const body = isRecord(bodyResult.body) ? bodyResult.body : {};
  const from = typeof body.from === 'string' ? body.from : '';
  const to = typeof body.to === 'string' ? body.to : '';

  try {
    const result = await renameAdminImage({ from, to });
    return new Response(JSON.stringify({ ok: true, result }, null, 2), {
      headers: ADMIN_JSON_HEADERS
    });
  } catch (error) {
    if (error instanceof AdminImageRenameError) {
      return new Response(
        JSON.stringify({ ok: false, errors: [error.message], code: error.code }, null, 2),
        { status: error.status, headers: ADMIN_JSON_HEADERS }
      );
    }
    // 磁盘类异常不回显原始 message（含本地绝对路径），与其它写接口一致。
    return new Response(
      JSON.stringify({ ok: false, errors: ['图片重命名失败，请检查本地文件权限或日志'] }, null, 2),
      { status: 500, headers: ADMIN_JSON_HEADERS }
    );
  }
};
