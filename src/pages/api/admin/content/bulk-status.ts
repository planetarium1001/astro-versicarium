import type { APIRoute } from 'astro';
import {
  createAdminJsonErrorResponse,
  createAdminJsonResponse,
  readAdminJsonRequestBody,
  validateAdminJsonWriteRequest
} from '../../../../lib/admin-console/admin-api';
import {
  createAdminMethodNotAllowedRoute,
  requireDevOnly
} from '../../../../lib/admin-console/security/dev-only';
import {
  createAdminContentBulkSummary,
  readAdminContentBulkEntriesInput
} from '../../../../lib/admin-console/content-bulk';
import { patchAdminContentDraftStatusBulk } from '../../../../lib/admin-console/content-bulk-status';
import { isRecord } from '../../../../lib/is-record';


export const GET: APIRoute = createAdminMethodNotAllowedRoute();

const handlePost: APIRoute = async ({ request, url }) => {
  const requestError = validateAdminJsonWriteRequest(request, url, 'Content Console bulk status', '批量更新');
  if (requestError) {
    return createAdminJsonErrorResponse(requestError.status, [requestError.error]);
  }

  const bodyResult = await readAdminJsonRequestBody(request, {
    emptyBodyError: '请求体为空，请确认已发送 JSON 字符串'
  });
  if (!bodyResult.ok) {
    return createAdminJsonErrorResponse(bodyResult.status, [bodyResult.error]);
  }

  if (!isRecord(bodyResult.body) || typeof bodyResult.body.targetDraft !== 'boolean') {
    return createAdminJsonErrorResponse(400, ['请求体缺少 targetDraft 布尔值'], [
      { path: 'targetDraft', message: '请求体缺少 targetDraft 布尔值' }
    ]);
  }

  const entriesResult = readAdminContentBulkEntriesInput(bodyResult.body);
  if (!entriesResult.ok) {
    return createAdminJsonErrorResponse(400, entriesResult.errors, entriesResult.issues);
  }

  const results = await patchAdminContentDraftStatusBulk(entriesResult.entries, bodyResult.body.targetDraft);
  return createAdminJsonResponse({
    ok: true,
    summary: createAdminContentBulkSummary(entriesResult.requested, results),
    results
  });
};

export const POST: APIRoute = requireDevOnly(handlePost);
