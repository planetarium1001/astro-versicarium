import type { APIRoute } from 'astro';
import {
  ADMIN_DEV_ONLY_NOT_FOUND,
  createAdminJsonErrorResponse,
  createAdminJsonSuccess,
  createAdminWriteQueue,
  validateAdminFormDataWriteRequest
} from '../../../../../lib/admin-console/admin-api';
import {
  requireDevOnly
} from '../../../../../lib/admin-console/security/dev-only';
import {
  AdminImageUploadError,
  uploadAdminContentFile
} from '../../../../../lib/admin-console/image-upload';
import {
  isAdminContentImageUploadCollectionKey
} from '../../../../../lib/admin-console/content-collections';

const withLock = createAdminWriteQueue();

// 静态构建按 GET 预渲染每个路由；补上与其它接口一致的 404 壳，
// 避免 router 告警与 4KB HTML 404 fallback。POST 的 DEV/TEST 守卫不变。
export const GET: APIRoute = () => ADMIN_DEV_ONLY_NOT_FOUND();

const handlePost: APIRoute = async ({ request, url }) => {
  const requestError = validateAdminFormDataWriteRequest(request, url, 'Admin Content files upload');
  if (requestError) return createAdminJsonErrorResponse(requestError.status, [requestError.error]);

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return createAdminJsonErrorResponse(400, ['上传请求不是合法 multipart/form-data']);
  }

  const collection = String(formData.get('collection') ?? '').trim();
  const entryId = String(formData.get('entryId') ?? '').trim();
  const file = formData.get('file');
  if (!isAdminContentImageUploadCollectionKey(collection)) {
    return createAdminJsonErrorResponse(400, ['当前 collection 不支持附件上传']);
  }
  if (!entryId) return createAdminJsonErrorResponse(400, ['上传请求缺少 entryId']);
  if (!(file instanceof File)) return createAdminJsonErrorResponse(400, ['上传请求缺少 file 文件']);

  return withLock(async () => {
    try {
      const result = await uploadAdminContentFile({ collection, entryId, file });
      return createAdminJsonSuccess(result);
    } catch (error) {
      if (error instanceof AdminImageUploadError) {
        return createAdminJsonErrorResponse(error.status, [error.message]);
      }
      return createAdminJsonErrorResponse(500, [error instanceof Error ? error.message : String(error)]);
    }
  });
};

export const POST: APIRoute = requireDevOnly(handlePost);
