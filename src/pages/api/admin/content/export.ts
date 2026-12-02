import type { APIRoute } from 'astro';
import {
  createAdminEntryResolutionErrorResponse,
  createAdminJsonErrorResponse
} from '../../../../lib/admin-console/admin-api';
import {
  requireDevOnly
} from '../../../../lib/admin-console/security/dev-only';
import {
  ADMIN_CONTENT_COLLECTION_KEYS,
  getAdminContentCollectionCapability,
  isAdminContentCollectionKey,
  isAdminContentExportableCollectionKey
} from '../../../../lib/admin-console/content-collections';
import {
  createAdminContentSourceDownloadHeaders,
  readAdminContentSourceDownload
} from '../../../../lib/admin-console/content-export';
import {
  AdminContentArchiveError,
  createAdminContentArchiveHeaders,
  readAdminContentEntryArchive
} from '../../../../lib/admin-console/content-archive';

const createArchiveErrorResponse = (error: unknown): Response | null => {
  if (!(error instanceof AdminContentArchiveError)) return null;
  return createAdminJsonErrorResponse(error.status, [error.message]);
};

const handleGet: APIRoute = async ({ url }) => {
  const collection = url.searchParams.get('collection')?.trim() ?? '';
  const entryId = url.searchParams.get('entryId')?.trim() ?? '';
  // 旧行为默认导出 markdown；format=archive 才导出整个条目目录 zip。
  const format = url.searchParams.get('format')?.trim().toLowerCase() ?? '';
  const isArchive = format === 'archive';

  if (!collection) {
    return createAdminJsonErrorResponse(400, ['查询参数缺少 collection']);
  }

  if (!isAdminContentCollectionKey(collection)) {
    return createAdminJsonErrorResponse(
      400,
      [`不支持的 content collection：${collection}；仅支持 ${ADMIN_CONTENT_COLLECTION_KEYS.join(' / ')}`]
    );
  }

  if (!isAdminContentExportableCollectionKey(collection)) {
    return createAdminJsonErrorResponse(
      400,
      [getAdminContentCollectionCapability(collection).readonlyReason ?? `当前 collection 暂不支持导出：${collection}`]
    );
  }

  if (!entryId) {
    return createAdminJsonErrorResponse(400, ['查询参数缺少 entryId']);
  }

  try {
    if (isArchive) {
      const archive = await readAdminContentEntryArchive(collection, entryId);
      return new Response(archive.buffer as unknown as BodyInit, {
        headers: createAdminContentArchiveHeaders(archive.fileName)
      });
    }

    const download = await readAdminContentSourceDownload(collection, entryId);
    return new Response(download.sourceText, {
      headers: createAdminContentSourceDownloadHeaders(download.fileName, download.contentType)
    });
  } catch (error) {
    const archiveErrorResponse = createArchiveErrorResponse(error);
    if (archiveErrorResponse) return archiveErrorResponse;
    const errorResponse = createAdminEntryResolutionErrorResponse(error, { includeIssues: false });
    if (errorResponse) return errorResponse;
    throw error;
  }
};

export const GET: APIRoute = requireDevOnly(handleGet);
