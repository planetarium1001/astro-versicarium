import type { APIRoute } from 'astro';
import {
  ADMIN_JSON_HEADERS,
  createAdminJsonErrorResponse,
  isAdminDryRunRequest,
  readAdminJsonRequestBody,
  validateAdminJsonWriteRequest
} from '../../../../lib/admin-console/admin-api';
import {
  AdminContentSeriesOrderConflictError,
  AdminContentSeriesOrderValidationError,
  applyAdminContentSeriesOrderChange,
  describeAdminContentSeriesOrderIssues,
  parseAdminContentSeriesOrderRequest,
  type AdminContentSeriesOrderChangeResult,
  type AdminContentSeriesOrderState
} from '../../../../lib/admin-console/content-series-order';
import { withAdminContentWriteLock } from '../../../../lib/admin-console/content-write-lock';

/**
 * `POST /api/admin/content/series-order/`：`content/blog/_series-order.json` 的唯一写入口。
 *
 * 这里只做 HTTP：DEV 门禁 → 同源/JSON 校验 → 请求体结构 → 写锁 → 调 lib → 响应码。
 * 系列次序语义（现存系列全排列、未列出追加、失效 slug 过滤）、revision 指纹与单文件事务
 * 都在 `content-series-order.ts`；本路由不碰 `_order.json`，也不碰任何条目 frontmatter。
 *
 * 鉴权说明：仓库目前没有 `assertAdminDevOnly()`，本路由与既有 admin 写接口一致（零鉴权，
 * 只靠 DEV 门禁与同源校验）；统一鉴权归任务 `20261126-03`。
 */

const DEV_ONLY_NOT_FOUND_RESPONSE = new Response('Not Found', { status: 404 });

/**
 * GET 静态壳：与兄弟 POST-only 路由（`order.ts` / `create-version.ts` / `import.ts`）一致，
 * 生产构建里恒 404。这样即使部署平台把该路径当页面处理，也不会出现 HTML 回退。
 */
export const GET: APIRoute = async () => DEV_ONLY_NOT_FOUND_RESPONSE.clone();

const JSON_HEADERS = ADMIN_JSON_HEADERS;

const CONFLICT_ERROR = '系列次序已在其他窗口或文件中改动，已拒绝覆盖，请刷新最新次序后重试';
const WRITE_ERROR = '写入系列次序文件失败，请检查本地文件权限或日志';

const createConflictResponse = (state: AdminContentSeriesOrderState): Response =>
  new Response(
    JSON.stringify(
      {
        ok: false,
        errors: [CONFLICT_ERROR],
        // 最新权威次序：客户端据此重排、把计数归零，不需要再发一次 GET。
        conflict: {
          collection: 'blog',
          revision: state.revision,
          series: state.series,
          issues: describeAdminContentSeriesOrderIssues(state.issues, state.problem)
        }
      },
      null,
      2
    ),
    { status: 409, headers: JSON_HEADERS }
  );

export const POST: APIRoute = async ({ request, url }) => {
  if (!import.meta.env.DEV && !process.env.VITEST) {
    return DEV_ONLY_NOT_FOUND_RESPONSE.clone();
  }

  const requestError = validateAdminJsonWriteRequest(request, url, 'Content Console series order');
  if (requestError) {
    return createAdminJsonErrorResponse(requestError.status, [requestError.error]);
  }

  const bodyResult = await readAdminJsonRequestBody(request, {
    emptyBodyError: '请求体为空，请确认已发送 JSON 字符串'
  });
  if (!bodyResult.ok) {
    return createAdminJsonErrorResponse(bodyResult.status, [bodyResult.error]);
  }

  const parsed = parseAdminContentSeriesOrderRequest(bodyResult.body);
  if (!parsed.request) {
    return createAdminJsonErrorResponse(400, parsed.errors);
  }

  const isDryRun = isAdminDryRunRequest(url);

  return withAdminContentWriteLock(async () => {
    let result: AdminContentSeriesOrderChangeResult;
    try {
      result = await applyAdminContentSeriesOrderChange(parsed.request!, { dryRun: isDryRun });
    } catch (error) {
      if (error instanceof AdminContentSeriesOrderConflictError) {
        return createConflictResponse(error.state);
      }
      if (error instanceof AdminContentSeriesOrderValidationError) {
        return createAdminJsonErrorResponse(400, [error.message]);
      }
      console.error('[astro-whono] Failed to persist admin content series order:', error);
      return new Response(
        JSON.stringify({ ok: false, errors: [WRITE_ERROR] }, null, 2),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    return new Response(
      JSON.stringify(
        isDryRun
          ? { ok: true, dryRun: true, result }
          : { ok: true, result },
        null,
        2
      ),
      { headers: JSON_HEADERS }
    );
  });
};
