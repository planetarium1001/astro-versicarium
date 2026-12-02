import type { APIRoute } from 'astro';
import {
  createAdminEntryResolutionErrorResponse,
  createAdminJsonErrorResponse,
  createAdminJsonSuccess,
  readAdminJsonRequestBody,
  validateAdminJsonWriteRequest
} from '../../../../lib/admin-console/admin-api';
import {
  createAdminMethodNotAllowedRoute,
  requireDevOnly
} from '../../../../lib/admin-console/security/dev-only';
import {
  ADMIN_CONTENT_COLLECTION_KEYS,
  isAdminContentCollectionKey,
  isAdminContentWriteCollectionKey,
  type AdminContentWriteCollectionKey
} from '../../../../lib/admin-console/content-collections';
import type { AdminContentValidationIssue } from '../../../../lib/admin-console/content-entry-contract';
import { getAdminContentReadOnlyReason } from '../../../../lib/admin-console/content-entry-source';
import { renderAdminMarkdownPreview } from '../../../../lib/admin-console/preview';
import { isRecord } from '../../../../lib/is-record';

type PreviewInput = {
  collection?: AdminContentWriteCollectionKey;
  entryId?: string;
  source?: string;
  errors: string[];
  issues: AdminContentValidationIssue[];
};

const extractPreviewInput = (body: unknown): PreviewInput => {
  if (!isRecord(body)) {
    return {
      errors: ['请求体必须是 JSON 对象'],
      issues: [{ path: 'body', message: '请求体必须是 JSON 对象' }]
    };
  }

  const errors: string[] = [];
  const issues: AdminContentValidationIssue[] = [];
  const rawCollection = typeof body.collection === 'string' ? body.collection.trim() : '';
  let collection: AdminContentWriteCollectionKey | undefined;
  let entryId: string | undefined;
  let source: string | undefined;

  if (!rawCollection) {
    const message = '请求体缺少 collection';
    errors.push(message);
    issues.push({ path: 'collection', message });
  } else if (!isAdminContentCollectionKey(rawCollection)) {
    const message = `不支持的 content collection：${rawCollection}；仅支持 ${ADMIN_CONTENT_COLLECTION_KEYS.join(' / ')}`;
    errors.push(message);
    issues.push({ path: 'collection', message });
  } else if (!isAdminContentWriteCollectionKey(rawCollection)) {
    const message = getAdminContentReadOnlyReason(rawCollection) ?? `当前 collection 暂不支持预览：${rawCollection}`;
    errors.push(message);
    issues.push({ path: 'collection', message });
  } else {
    collection = rawCollection;
  }

  if (typeof body.source !== 'string') {
    const message = 'source 必须是 Markdown 字符串';
    errors.push(message);
    issues.push({ path: 'source', message });
  } else {
    source = body.source;
  }

  if ('entryId' in body && typeof body.entryId !== 'undefined') {
    if (typeof body.entryId !== 'string' || !body.entryId.trim()) {
      const message = 'entryId 必须是非空字符串';
      errors.push(message);
      issues.push({ path: 'entryId', message });
    } else {
      entryId = body.entryId.trim();
    }
  }

  if (rawCollection === 'about') {
    if (!entryId) {
      const message = 'about 预览必须提供固定 entryId：index';
      errors.push(message);
      issues.push({ path: 'entryId', message });
    } else if (entryId !== 'index') {
      const message = 'about 预览仅支持固定 entryId：index';
      errors.push(message);
      issues.push({ path: 'entryId', message });
    }
  }

  return {
    ...(collection ? { collection } : {}),
    ...(entryId ? { entryId } : {}),
    ...(source !== undefined ? { source } : {}),
    errors,
    issues
  };
};

export const GET: APIRoute = createAdminMethodNotAllowedRoute();

const handlePost: APIRoute = async ({ request, url }) => {
  const requestError = validateAdminJsonWriteRequest(request, url, 'Content Console', '预览');
  if (requestError) {
    return createAdminJsonErrorResponse(requestError.status, [requestError.error]);
  }

  const bodyResult = await readAdminJsonRequestBody(request, {
    emptyBodyError: '请求体为空，请确认已发送 JSON 字符串'
  });
  if (!bodyResult.ok) {
    return createAdminJsonErrorResponse(bodyResult.status, [bodyResult.error]);
  }

  const { collection, entryId, source, errors, issues } = extractPreviewInput(bodyResult.body);
  if (errors.length > 0 || !collection || source === undefined) {
    return createAdminJsonErrorResponse(400, errors, issues);
  }

  try {
    const result = await renderAdminMarkdownPreview({
      collection,
      ...(entryId ? { entryId } : {}),
      source
    });
    return createAdminJsonSuccess(result);
  } catch (error) {
    const errorResponse = createAdminEntryResolutionErrorResponse(error);
    if (errorResponse) return errorResponse;

    console.error('[astro-whono] Failed to render admin content preview:', error);
    return createAdminJsonErrorResponse(500, ['预览渲染失败，请检查 Markdown 内容或查看本地日志']);
  }
};

export const POST: APIRoute = requireDevOnly(handlePost);
