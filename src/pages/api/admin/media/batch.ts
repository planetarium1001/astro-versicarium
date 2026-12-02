import type { APIRoute } from 'astro';
import {
  ADMIN_DEV_ONLY_NOT_FOUND,
  createAdminJsonErrorResponse,
  createAdminJsonResponse,
  readAdminJsonRequestBody,
  validateAdminJsonWriteRequest
} from '../../../../lib/admin-console/admin-api';
import {
  requireDevOnly
} from '../../../../lib/admin-console/security/dev-only';
import {
  AdminMediaBatchError,
  runAdminMediaBatch,
  type AdminMediaBatchAction,
  type AdminMediaBatchItemInput
} from '../../../../lib/admin-console/media-batch';
import { isRecord } from '../../../../lib/is-record';

// 静态构建按 GET 预渲染每个路由；补上与其它接口一致的 404 壳，
// 避免 router 告警与 4KB HTML 404 fallback。POST 的 DEV/TEST 守卫不变。
export const GET: APIRoute = () => ADMIN_DEV_ONLY_NOT_FOUND();

const readItems = (value: unknown): AdminMediaBatchItemInput[] | null => {
  if (!Array.isArray(value)) return null;
  return value
    .filter(isRecord)
    .map((item) => ({
      path: typeof item.path === 'string' ? item.path : '',
      ...(typeof item.name === 'string' ? { name: item.name } : {}),
      ...(typeof item.to === 'string' ? { to: item.to } : {})
    }));
};

const handlePost: APIRoute = async ({ request, url }) => {
  const requestError = validateAdminJsonWriteRequest(request, url, 'Admin media batch');
  if (requestError) {
    return createAdminJsonErrorResponse(requestError.status, [requestError.error]);
  }

  const bodyResult = await readAdminJsonRequestBody(request, {
    emptyBodyError: '请求体为空，请提交 action 与 items'
  });
  if (!bodyResult.ok) {
    return createAdminJsonErrorResponse(bodyResult.status, [bodyResult.error]);
  }

  const body = isRecord(bodyResult.body) ? bodyResult.body : {};
  const action = typeof body.action === 'string' ? body.action as AdminMediaBatchAction : 'rename';
  const items = readItems(body.items);
  if (!items) {
    return createAdminJsonErrorResponse(400, ['items 必须是数组']);
  }

  // 逐个文件串行、整体在内容写锁内完成：锁与内容保存共用（见 media-batch.ts），
  // 这里不再自建队列，避免两条队列各写一份 content/**。
  try {
    const result = await runAdminMediaBatch({ action, items });
    return createAdminJsonResponse({ ok: result.ok, result });
  } catch (error) {
    if (error instanceof AdminMediaBatchError) {
      return createAdminJsonResponse(
        { ok: false, errors: [error.message], code: error.code },
        { status: error.status }
      );
    }
    const message = error instanceof Error ? error.message : '批量操作失败';
    return createAdminJsonResponse({ ok: false, errors: [message] }, { status: 500 });
  }
};

export const POST: APIRoute = requireDevOnly(handlePost);
