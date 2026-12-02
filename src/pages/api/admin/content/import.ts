import type { APIRoute } from 'astro';
import {
  ADMIN_DEV_ONLY_NOT_FOUND,
  createAdminJsonErrorResponse,
  createAdminJsonSuccess,
  createAdminWriteQueue,
  validateAdminFormDataWriteRequest
} from '../../../../lib/admin-console/admin-api';
import {
  requireDevOnly
} from '../../../../lib/admin-console/security/dev-only';
import {
  AdminContentArchiveError,
  importAdminContentEntryArchive
} from '../../../../lib/admin-console/content-archive';

const withLock = createAdminWriteQueue();

// 静态构建按 GET 预渲染每个路由；补上与其它接口一致的 404 壳，
// 避免 router 告警与 4KB HTML 404 fallback。POST 的 DEV/TEST 守卫不变。
export const GET: APIRoute = () => ADMIN_DEV_ONLY_NOT_FOUND();

const handlePost: APIRoute = async ({ request, url }) => {
  const requestError = validateAdminFormDataWriteRequest(request, url, 'Admin content import');
  if (requestError) return createAdminJsonErrorResponse(requestError.status, [requestError.error]);

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return createAdminJsonErrorResponse(400, ['导入请求不是合法 multipart/form-data']);
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return createAdminJsonErrorResponse(400, ['导入请求缺少 file 文件']);
  }

  return withLock(async () => {
    try {
      const result = await importAdminContentEntryArchive(file);
      return createAdminJsonSuccess(result);
    } catch (error) {
      if (error instanceof AdminContentArchiveError) {
        return createAdminJsonErrorResponse(error.status, [error.message]);
      }
      return createAdminJsonErrorResponse(500, [error instanceof Error ? error.message : String(error)]);
    }
  });
};

export const POST: APIRoute = requireDevOnly(handlePost);
