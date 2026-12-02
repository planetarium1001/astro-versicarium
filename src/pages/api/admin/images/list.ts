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
  createAdminJsonErrorResponse,
  createAdminJsonResponse,
  createAdminJsonSuccess
} from '../../../../lib/admin-console/admin-api';
import {
  requireDevOnly
} from '../../../../lib/admin-console/security/dev-only';
import {
  isAdminProjectRelativePathSafe,
  resolveAdminProjectPath
} from '../../../../lib/admin-console/security/path-boundary';

const handleGet: APIRoute = async ({ url }) => {
  try {
    const request = getAdminImageListRequest(url.searchParams);
    // `dir` 只做前缀收敛（如 public/images/bits），`public/../..` 仍会保留下来；
    // 前缀不是边界，这里统一按项目根做 containment（审计 Q04）。
    if (request.directory && !resolveAdminProjectPath(request.directory).ok) {
      return createAdminJsonErrorResponse(400, ['dir 必须是项目根内的相对路径']);
    }
    const listed = await listAdminImageItems(request);
    // 兜底：即使扫描侧回归，也不把项目根之外的相对路径回显给浏览器。
    const items = listed.items.filter((item) => isAdminProjectRelativePathSafe(item.path));
    const result = items.length === listed.items.length
      ? listed
      : { ...listed, items, totalCount: Math.max(0, listed.totalCount - (listed.items.length - items.length)) };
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

export const GET: APIRoute = requireDevOnly(handleGet);
