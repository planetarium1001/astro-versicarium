import type { APIRoute } from 'astro';
import {
  createAdminJsonResponse,
  createAdminJsonSuccess
} from '../../../../lib/admin-console/admin-api';
import {
  requireDevOnly
} from '../../../../lib/admin-console/security/dev-only';
import {
  getAdminMediaListRequest,
  listAdminMediaItems
} from '../../../../lib/admin-console/media-index';

const handleGet: APIRoute = async ({ url }) => {
  try {
    const result = await listAdminMediaItems(getAdminMediaListRequest(url.searchParams));
    return createAdminJsonSuccess(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : '媒体列表读取失败';
    return createAdminJsonResponse({ ok: false, errors: [message] }, { status: 500 });
  }
};

export const GET: APIRoute = requireDevOnly(handleGet);
