import type { APIRoute } from 'astro';
import {
  createAdminEntryResolutionErrorResponse,
  createAdminJsonErrorResponse,
  createAdminJsonResponse,
  createAdminJsonSuccess,
  isAdminDryRunRequest,
  persistAdminFileTransaction,
  readAdminJsonRequestBody,
  validateAdminJsonWriteRequest
} from '../../../../lib/admin-console/admin-api';
import {
  requireDevOnly
} from '../../../../lib/admin-console/security/dev-only';
import {
  ADMIN_CONTENT_COLLECTION_KEYS,
  isAdminContentCollectionKey,
  isAdminContentEntryWriteCollectionKey,
  type AdminContentEntryWriteCollectionKey
} from '../../../../lib/admin-console/content-collections';
import type { AdminContentValidationIssue } from '../../../../lib/admin-console/content-entry-contract';
import {
  getAdminContentReadOnlyReason,
  loadAdminContentSourceState
} from '../../../../lib/admin-console/content-entry-source';
import {
  buildAdminContentEntryEditorPayloadFromState,
  readAdminContentEntryEditorPayload
} from '../../../../lib/admin-console/content-editor-payload';
import {
  applyAdminContentWritePlan,
  buildAdminContentWritePlanFromState
} from '../../../../lib/admin-console/content-write-plan';
import { withAdminContentWriteLock } from '../../../../lib/admin-console/content-write-lock';
import { isRecord } from '../../../../lib/is-record';

type WriteInput = {
  collection?: AdminContentEntryWriteCollectionKey;
  entryId?: string;
  revision?: string;
  frontmatterInput?: unknown;
  bodyInput?: string;
  errors: string[];
  issues: AdminContentValidationIssue[];
};

const hasOwn = (value: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

/** 有 frontmatter 字段袋的集合（about 是纯正文集合）。 */
const isFrontmatterWriteCollection = (
  collection: string
): collection is 'blog' | 'projects' | 'bits' | 'devlog' =>
  collection === 'blog' || collection === 'projects' || collection === 'bits' || collection === 'devlog';

const extractWriteInput = (body: unknown): WriteInput => {
  if (!isRecord(body)) {
    return {
      errors: ['请求体必须是 JSON 对象'],
      issues: [{ path: 'body', message: '请求体必须是 JSON 对象' }]
    };
  }

  const errors: string[] = [];
  const issues: AdminContentValidationIssue[] = [];
  let collection: AdminContentEntryWriteCollectionKey | undefined;
  const rawCollection = typeof body.collection === 'string' ? body.collection.trim() : '';
  const entryId = typeof body.entryId === 'string' ? body.entryId.trim() : undefined;
  const revision = typeof body.revision === 'string' ? body.revision.trim() : undefined;
  const hasFrontmatter = hasOwn(body, 'frontmatter');
  const hasBody = hasOwn(body, 'body');

  if (!rawCollection) {
    const message = '请求体缺少 collection';
    errors.push(message);
    issues.push({ path: 'collection', message });
  } else if (!isAdminContentCollectionKey(rawCollection)) {
    const message = `不支持的 content collection：${rawCollection}；仅支持 ${ADMIN_CONTENT_COLLECTION_KEYS.join(' / ')}`;
    errors.push(message);
    issues.push({ path: 'collection', message });
  } else if (!isAdminContentEntryWriteCollectionKey(rawCollection)) {
    const message = getAdminContentReadOnlyReason(rawCollection) ?? `当前 collection 暂不支持写盘：${rawCollection}`;
    errors.push(message);
    issues.push({ path: 'collection', message });
  } else {
    collection = rawCollection;
  }

  if (!entryId) {
    const message = '请求体缺少 entryId';
    errors.push(message);
    issues.push({ path: 'entryId', message });
  }

  if (!revision) {
    const message = '请求体缺少 revision';
    errors.push(message);
    issues.push({ path: 'revision', message });
  }

  if (rawCollection === 'about' && !hasBody) {
    const message = 'about 保存请求缺少 body 字段';
    errors.push(message);
    issues.push({ path: 'body', message });
  }

  if (isFrontmatterWriteCollection(rawCollection) && !hasFrontmatter) {
    const message = '请求体缺少 frontmatter 字段';
    errors.push(message);
    issues.push({ path: 'frontmatter', message });
  } else if (isFrontmatterWriteCollection(rawCollection) && !isRecord(body.frontmatter)) {
    const message = 'frontmatter 必须是对象';
    errors.push(message);
    issues.push({ path: 'frontmatter', message });
  }

  if (hasBody && typeof body.body !== 'string') {
    const message = 'body 必须是 Markdown 字符串';
    errors.push(message);
    issues.push({ path: 'body', message });
  }

  return {
    ...(collection ? { collection } : {}),
    ...(entryId ? { entryId } : {}),
    ...(revision ? { revision } : {}),
    ...(hasFrontmatter ? { frontmatterInput: body.frontmatter } : {}),
    ...(hasBody && typeof body.body === 'string' ? { bodyInput: body.body } : {}),
    errors,
    issues
  };
};

class AdminContentRevisionConflictError extends Error {
  latestPayload: Awaited<ReturnType<typeof readAdminContentEntryEditorPayload>>;

  constructor(latestPayload: Awaited<ReturnType<typeof readAdminContentEntryEditorPayload>>) {
    super('Admin content entry revision conflict');
    this.latestPayload = latestPayload;
  }
}

const createRevisionConflictResponse = (
  payload: Awaited<ReturnType<typeof readAdminContentEntryEditorPayload>>
): Response =>
  createAdminJsonResponse(
    {
      ok: false,
      errors: ['检测到内容文件已在外部更新，已拒绝覆盖，请刷新当前条目后再保存'],
      payload
    },
    { status: 409 }
  );

const handleGet: APIRoute = async ({ url }) => {
  const collection = url.searchParams.get('collection')?.trim() ?? '';
  const entryId = url.searchParams.get('entryId')?.trim() ?? '';

  if (!collection) {
    return createAdminJsonErrorResponse(400, ['查询参数缺少 collection'], [{ path: 'collection', message: '查询参数缺少 collection' }]);
  }

  if (!isAdminContentCollectionKey(collection)) {
    return createAdminJsonErrorResponse(
      400,
      [`不支持的 content collection：${collection}；仅支持 ${ADMIN_CONTENT_COLLECTION_KEYS.join(' / ')}`],
      [{ path: 'collection', message: `不支持的 content collection：${collection}` }]
    );
  }

  if (!isAdminContentEntryWriteCollectionKey(collection)) {
    const message = getAdminContentReadOnlyReason(collection) ?? `当前 collection 暂不支持写盘：${collection}`;
    return createAdminJsonErrorResponse(
      400,
      [message],
      [{ path: 'collection', message }]
    );
  }

  if (!entryId) {
    return createAdminJsonErrorResponse(400, ['查询参数缺少 entryId'], [{ path: 'entryId', message: '查询参数缺少 entryId' }]);
  }

  try {
    const payload = await readAdminContentEntryEditorPayload(collection, entryId);
    return createAdminJsonResponse({ ok: true, payload });
  } catch (error) {
    const errorResponse = createAdminEntryResolutionErrorResponse(error);
    if (errorResponse) return errorResponse;
    throw error;
  }
};

const handlePost: APIRoute = async ({ request, url }) => {
  const requestError = validateAdminJsonWriteRequest(request, url, 'Content Console entry');
  if (requestError) {
    return createAdminJsonErrorResponse(requestError.status, [requestError.error]);
  }

  const bodyResult = await readAdminJsonRequestBody(request, {
    emptyBodyError: '请求体为空，请确认已发送 JSON 字符串'
  });
  if (!bodyResult.ok) {
    return createAdminJsonErrorResponse(bodyResult.status, [bodyResult.error]);
  }

  const { collection, entryId, revision, frontmatterInput, bodyInput, errors, issues } = extractWriteInput(bodyResult.body);
  if (errors.length > 0 || !collection || !entryId || !revision) {
    return createAdminJsonErrorResponse(400, errors, issues);
  }

  const isDryRun = isAdminDryRunRequest(url);

  return withAdminContentWriteLock(async () => {
    let currentPayload: Awaited<ReturnType<typeof readAdminContentEntryEditorPayload>>;
    let currentState: Awaited<ReturnType<typeof loadAdminContentSourceState>>;
    try {
      currentState = await loadAdminContentSourceState(collection, entryId);
      currentPayload = buildAdminContentEntryEditorPayloadFromState(currentState);
    } catch (error) {
      const errorResponse = createAdminEntryResolutionErrorResponse(error);
      if (errorResponse) return errorResponse;
      throw error;
    }

    if (currentPayload.revision !== revision) {
      return createRevisionConflictResponse(currentPayload);
    }

    let plan: Awaited<ReturnType<typeof buildAdminContentWritePlanFromState>>;
    try {
      plan = await buildAdminContentWritePlanFromState(currentState, frontmatterInput, bodyInput);
    } catch (error) {
      const errorResponse = createAdminEntryResolutionErrorResponse(error);
      if (errorResponse) return errorResponse;
      throw error;
    }

    if (plan.issues.length > 0) {
      return createAdminJsonErrorResponse(400, Array.from(new Set(plan.issues.map((issue) => issue.message))), plan.issues);
    }

    const result = {
      changed: plan.changedFields.length > 0,
      written: false,
      changedFields: plan.changedFields,
      relativePath: currentPayload.relativePath
    };

    if (isDryRun) {
      return createAdminJsonSuccess(result, { extra: { dryRun: true } });
    }

    if (plan.changedFields.length === 0) {
      return createAdminJsonSuccess(result, { extra: { payload: currentPayload } });
    }

    try {
      const nextSourceText = applyAdminContentWritePlan(plan.state, plan.patches, plan.bodyText);
      await persistAdminFileTransaction([
        {
          id: 'entry',
          filePath: plan.state.sourcePath,
          content: nextSourceText
        }
      ], {
        beforeWrite: async () => {
          const latestPayloadBeforeWrite = await readAdminContentEntryEditorPayload(collection, entryId);
          if (latestPayloadBeforeWrite.revision !== revision) {
            throw new AdminContentRevisionConflictError(latestPayloadBeforeWrite);
          }
        }
      });
      const latestPayload = await readAdminContentEntryEditorPayload(collection, entryId);

      return createAdminJsonSuccess(
        { ...result, written: true },
        { extra: { payload: latestPayload } }
      );
    } catch (error) {
      if (error instanceof AdminContentRevisionConflictError) {
        return createRevisionConflictResponse(error.latestPayload);
      }

      console.error('[astro-whono] Failed to persist admin content entry:', error);
      return createAdminJsonResponse(
        {
          ok: false,
          errors: ['写入内容文件失败，请检查本地文件权限或日志'],
          result
        },
        { status: 500 }
      );
    }
  });
};

export const GET: APIRoute = requireDevOnly(handleGet);
export const POST: APIRoute = requireDevOnly(handlePost);
