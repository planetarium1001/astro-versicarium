import type { APIRoute } from 'astro';
import {
  AdminImageError,
  getAdminImageListRequest
} from '../../../../lib/admin-console/image-params';
import { listAdminImageItems } from '../../../../lib/admin-console/image-shared';
import {
  createAdminImageCloudError,
  AdminImageUploadError,
  logAdminImageCloudError,
  toAdminImageErrorPayload
} from '../../../../lib/admin-console/image-upload-error';
import { isAdminImageCloudStorageEnabled } from '../../../../lib/admin-console/image-cloud-storage';
import {
  createAdminJsonResponse,
  createAdminJsonSuccess,
  withAdminDevOnly
} from '../../../../lib/admin-console/admin-api';

const handleGet: APIRoute = async ({ url }) => {
  try {
    const request = getAdminImageListRequest(url.searchParams);
    const result = await listAdminImageItems(request);
    return createAdminJsonSuccess(result);
  } catch (error) {
    if (error instanceof AdminImageUploadError) {
      logAdminImageCloudError('list', error);
      return createAdminJsonResponse(toAdminImageErrorPayload(error), { status: error.status });
    }
    if (error instanceof AdminImageError) {
      return createAdminJsonResponse({ ok: false, errors: [error.message] }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : '图片列表读取失败';
    if (isAdminImageCloudStorageEnabled()) {
      const cloudError = createAdminImageCloudError('cloud_unknown', 'failed_known', error);
      logAdminImageCloudError('list', cloudError);
      return createAdminJsonResponse(toAdminImageErrorPayload(cloudError), { status: cloudError.status });
    }
    return createAdminJsonResponse({ ok: false, errors: [message] }, { status: 500 });
  }
};

export const GET: APIRoute = withAdminDevOnly(handleGet);
