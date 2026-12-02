import type { APIRoute } from 'astro';
import {
  AdminImageError,
  getAdminImageMetaRequest
} from '../../../../lib/admin-console/image-params';
import { getAdminImageMeta } from '../../../../lib/admin-console/image-shared';
import {
  createAdminJsonResponse,
  createAdminJsonSuccess
} from '../../../../lib/admin-console/admin-api';
import {
  requireDevOnly
} from '../../../../lib/admin-console/security/dev-only';

const handleGet: APIRoute = async ({ url }) => {
  try {
    const request = getAdminImageMetaRequest(url.searchParams);
    const result = await getAdminImageMeta(request);

    return createAdminJsonSuccess(result);
  } catch (error) {
    const status = error instanceof AdminImageError ? error.status : 500;
    const message = error instanceof Error ? error.message : '图片元数据读取失败';
    return createAdminJsonResponse({ ok: false, errors: [message] }, { status });
  }
};

export const GET: APIRoute = requireDevOnly(handleGet);
