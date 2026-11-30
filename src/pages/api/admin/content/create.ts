import { access } from 'node:fs/promises';
import type { APIRoute } from 'astro';
import {
  ADMIN_JSON_HEADERS,
  isAdminDryRunRequest,
  persistAdminFileTransaction,
  readAdminJsonRequestBody,
  validateAdminJsonWriteRequest
} from '../../../../lib/admin-console/admin-api';
import {
  ADMIN_CONTENT_COLLECTION_KEYS,
  isAdminContentCollectionKey,
  isAdminContentCreatableCollectionKey,
  type AdminContentCreatableCollectionKey
} from '../../../../lib/admin-console/content-collections';
import {
  applyAdminContentCreateOrderPosition,
  buildAdminContentCreatePlan,
  ensureAdminContentCreateParentDirectory,
  readAdminContentCreatedEditorPayload
} from '../../../../lib/admin-console/content-create';
import { ADMIN_CONTENT_CREATE_ORDER_COPY } from '../../../../lib/admin-console/content-copy';
import type { AdminContentValidationIssue } from '../../../../lib/admin-console/content-entry-contract';
import {
  AdminContentEntryResolutionError
} from '../../../../lib/admin-console/content-entry-source';
import { withAdminContentWriteLock } from '../../../../lib/admin-console/content-write-lock';
import { isRecord } from '../../../../lib/is-record';

type CreateInput = {
  collection?: AdminContentCreatableCollectionKey;
  entryId?: string;
  frontmatter?: unknown;
  errors: string[];
  issues: AdminContentValidationIssue[];
};

const JSON_HEADERS = ADMIN_JSON_HEADERS;
const DEV_ONLY_NOT_FOUND_RESPONSE = new Response('Not Found', { status: 404 });
const METHOD_NOT_ALLOWED_RESPONSE = new Response('Method Not Allowed', {
  status: 405,
  headers: {
    allow: 'POST',
    'cache-control': 'no-store'
  }
});

const hasOwn = (value: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

const createJsonErrorResponse = (
  status: number,
  errors: readonly string[],
  issues: readonly AdminContentValidationIssue[] = []
): Response =>
  new Response(
    JSON.stringify(
      {
        ok: false,
        errors,
        ...(issues.length > 0 ? { issues } : {})
      },
      null,
      2
    ),
    {
      status,
      headers: JSON_HEADERS
    }
  );

const extractCreateInput = (body: unknown): CreateInput => {
  if (!isRecord(body)) {
    return {
      errors: ['请求体必须是 JSON 对象'],
      issues: [{ path: 'body', message: '请求体必须是 JSON 对象' }]
    };
  }

  const errors: string[] = [];
  const issues: AdminContentValidationIssue[] = [];
  const rawCollection = typeof body.collection === 'string' ? body.collection.trim() : '';
  const entryId = typeof body.entryId === 'string' ? body.entryId.trim() : undefined;
  const hasEntryId = hasOwn(body, 'entryId');
  const hasFrontmatter = hasOwn(body, 'frontmatter');
  let collection: AdminContentCreatableCollectionKey | undefined;

  if (!rawCollection) {
    const message = '请求体缺少 collection';
    errors.push(message);
    issues.push({ path: 'collection', message });
  } else if (!isAdminContentCollectionKey(rawCollection)) {
    const message = `不支持的 content collection：${rawCollection}；仅支持 ${ADMIN_CONTENT_COLLECTION_KEYS.join(' / ')}`;
    errors.push(message);
    issues.push({ path: 'collection', message });
  } else if (!isAdminContentCreatableCollectionKey(rawCollection)) {
    const message = `当前 collection 暂不支持新增：${rawCollection}`;
    errors.push(message);
    issues.push({ path: 'collection', message });
  } else {
    collection = rawCollection;
  }

  if (collection === 'blog' && !entryId) {
    const message = '请求体缺少 entryId';
    errors.push(message);
    issues.push({ path: 'entryId', message });
  } else if (collection === 'bits' && hasEntryId) {
    const message = 'bits 新增由 date 派生 entryId，不接收手动 entryId';
    errors.push(message);
    issues.push({ path: 'entryId', message });
  }

  if (!hasFrontmatter) {
    const message = '请求体缺少 frontmatter 字段';
    errors.push(message);
    issues.push({ path: 'frontmatter', message });
  } else if (!isRecord(body.frontmatter)) {
    const message = 'frontmatter 必须是对象';
    errors.push(message);
    issues.push({ path: 'frontmatter', message });
  }

  return {
    ...(collection ? { collection } : {}),
    ...(entryId ? { entryId } : {}),
    ...(hasFrontmatter ? { frontmatter: body.frontmatter } : {}),
    errors,
    issues
  };
};

const createEntryResolutionErrorResponse = (error: unknown): Response | null => {
  if (!(error instanceof AdminContentEntryResolutionError)) return null;

  return createJsonErrorResponse(
    400,
    [error.message],
    [{ path: 'entryId', message: error.message }]
  );
};

const fileExists = async (filePath: string): Promise<boolean> => {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
};

export const GET: APIRoute = async () => {
  if (!import.meta.env.DEV && !process.env.VITEST) {
    return DEV_ONLY_NOT_FOUND_RESPONSE.clone();
  }

  return METHOD_NOT_ALLOWED_RESPONSE.clone();
};

export const POST: APIRoute = async ({ request, url }) => {
  if (!import.meta.env.DEV && !process.env.VITEST) {
    return DEV_ONLY_NOT_FOUND_RESPONSE.clone();
  }

  const requestError = validateAdminJsonWriteRequest(request, url, 'Content Console create', '新增');
  if (requestError) {
    return createJsonErrorResponse(requestError.status, [requestError.error]);
  }

  const bodyResult = await readAdminJsonRequestBody(request, {
    emptyBodyError: '请求体为空，请确认已发送 JSON 字符串'
  });
  if (!bodyResult.ok) {
    return createJsonErrorResponse(bodyResult.status, [bodyResult.error]);
  }

  const { collection, entryId, frontmatter, errors, issues } = extractCreateInput(bodyResult.body);
  if (errors.length > 0 || !collection) {
    return createJsonErrorResponse(400, errors, issues);
  }

  const isDryRun = isAdminDryRunRequest(url);

  return withAdminContentWriteLock(async () => {
    let plan: Awaited<ReturnType<typeof buildAdminContentCreatePlan>>;
    try {
      plan = collection === 'bits'
        ? await buildAdminContentCreatePlan({ collection, frontmatter })
        : await buildAdminContentCreatePlan({ collection, entryId: entryId ?? '', frontmatter });
    } catch (error) {
      const errorResponse = createEntryResolutionErrorResponse(error);
      if (errorResponse) return errorResponse;
      throw error;
    }

    if (plan.issues.length > 0) {
      return createJsonErrorResponse(400, Array.from(new Set(plan.issues.map((issue) => issue.message))), plan.issues);
    }

    const result = {
      changed: true,
      written: false,
      changedFields: ['entry'],
      relativePath: plan.relativePath,
      editHref: plan.editHref
    };

    if (isDryRun) {
      return new Response(JSON.stringify({ ok: true, dryRun: true, result }, null, 2), {
        headers: JSON_HEADERS
      });
    }

    try {
      await persistAdminFileTransaction([
        {
          id: 'entry',
          filePath: plan.sourcePath,
          content: plan.sourceText
        }
      ], {
        beforeWrite: async () => {
          if (await fileExists(plan.sourcePath)) {
            throw new AdminContentEntryResolutionError('invalid-entry-id', `源文件已存在：${plan.relativePath}`);
          }
          await ensureAdminContentCreateParentDirectory(plan);
        }
      });
      const created = await readAdminContentCreatedEditorPayload(plan);

      // ac-9 / ac-4：新建条目按日期算位写 `_order.json`；顺序写失败不影响新建本身（下次保存排序自愈）。
      //
      // 失败时**必须**回传可见提示：`_order.json` 一旦被物化成全量，不在表里的新条目会落到
      // unlisted（= 列表末尾），而作者在界面上看不到任何原因。只 `console.warn` 等于静默坏。
      let orderPosition: { key: string; index: number } | null = null;
      let orderWarning: string | null = null;
      try {
        orderPosition = await applyAdminContentCreateOrderPosition({
          collection,
          entryId: plan.entryId
        });
      } catch (orderError) {
        console.warn('[astro-whono] Failed to place new admin content entry in _order.json:', orderError);
        orderWarning = ADMIN_CONTENT_CREATE_ORDER_COPY.warning(
          orderError instanceof Error ? orderError.message : String(orderError)
        );
      }

      return new Response(
        JSON.stringify(
          {
            ok: true,
            result: {
              ...result,
              written: true,
              ...(orderPosition ? { orderPosition } : {}),
              ...(orderWarning ? { orderWarning } : {})
            },
            payload: created.payload,
            editHref: created.editHref
          },
          null,
          2
        ),
        { headers: JSON_HEADERS }
      );
    } catch (error) {
      const errorResponse = createEntryResolutionErrorResponse(error);
      if (errorResponse) return errorResponse;

      console.error('[astro-whono] Failed to create admin content entry:', error);
      return createJsonErrorResponse(500, ['新增内容文件失败，请检查本地文件权限或日志']);
    }
  });
};
