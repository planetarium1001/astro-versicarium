/**
 * 后台手工排序的写盘链路：`_order.json` 保存 / 恢复、置顶开关、系列次序显式保存。
 *
 * 从 `order-mode.ts` 的巨型闭包里拆出「一次写请求」的全部流程：
 * - `apply` / `reset` / `pin` / `unpin-all` 四类请求与服务端权威顺序回写（`applyServerState`）；
 * - 系列「保存次序」：整组 ×10 重编号、只 PATCH 变化成员、失败整组回快照；
 * - 成功 / 409 / 失败的可见提示与回执记录（写盘互斥用环境里的 `flags.busy`）。
 *
 * 所有 DOM 选择与状态刷新都委托 core（`order-mode-core.ts`）与 pin（`order-mode-pin.ts`）；
 * 请求体构造 / 响应解析在 `order-mode-requests.ts`（纯函数）。导入不产生副作用。
 */

import {
  ADMIN_CONTENT_ORDER_COPY,
  ADMIN_CONTENT_SERIES_ORDER_COPY
} from '../../lib/admin-console/content-copy';
import { ORDER_ATTRS, ORDER_SELECTORS, isElement } from './order-mode-dom';
import {
  buildAdminContentOrderApplyRequest,
  buildAdminContentOrderResetRequest,
  buildAdminContentPinRequest,
  buildAdminContentSeriesOrderFrontmatter,
  buildAdminContentSeriesSavePlan,
  buildAdminContentUnpinAllRequest,
  readAdminContentOrderResponse
} from './order-mode-requests';
import {
  ADMIN_CONTENT_ORDER_MANUAL_SCOPE,
  readAdminContentOrderState,
  writeAdminContentOrderState
} from './order-mode-status';
import type { AdminContentOrderState } from './order-mode-status';
import type { createOrderModeCore } from './order-mode-core';
import type { createOrderModeEnvironment } from './order-mode-session';
import type { createOrderModeMotion } from './order-mode-motion';
import type { createOrderModePin } from './order-mode-pin';

type OrderModeEnv = NonNullable<ReturnType<typeof createOrderModeEnvironment>>;
type OrderModeCore = ReturnType<typeof createOrderModeCore>;
type OrderModeMotion = ReturnType<typeof createOrderModeMotion>;
type OrderModePin = ReturnType<typeof createOrderModePin>;

const { ORDER_ACTIONS_SCOPE_ATTR, ORDER_SYNCING_ATTR } = ORDER_ATTRS;

/**
 * 建立写盘链路。
 *
 * @param env 环境（端点 / 集合 / 场景标记 / 写盘互斥）。
 * @param core 单元与行选择、状态控件、回执。
 * @param motion 权威顺序回写后的 FLIP 与视口保持。
 * @param pin 列表页置顶布局（保存成功后同步行级强调 / 置顶区）。
 */
export const createOrderModeSave = (
  env: OrderModeEnv,
  core: OrderModeCore,
  motion: OrderModeMotion,
  pin: OrderModePin
) => {
  const {
    root,
    doc,
    win,
    collection,
    orderEndpoint,
    entryEndpoint,
    fetchImpl,
    isManualMode,
    barControls,
    flags
  } = env;
  const {
    itemsOf,
    keyOf,
    isPinnedItem,
    sequenceOf,
    applyOrder,
    renumber,
    units,
    orderUnits,
    seriesSlugOf,
    statusScopeOf,
    captureBaseline,
    baselineOf,
    refreshControls,
    refreshUnitActions,
    seriesActionsOf,
    setUnitStatus,
    setBarStatus,
    clearBarStatus,
    announce,
    rememberOrderStatus,
    setVisibleStatus
  } = core;
  const { reorderWithFlip, preserveViewport } = motion;
  const { syncListPinLayout, updatePinButtons } = pin;
  /** 与拆分前的局部函数同名：`_order.json` 快照的读 / 写。 */
  const readJsonState = readAdminContentOrderState;
  const writeJsonState = writeAdminContentOrderState;

  let resetConfirmTimer: number | null = null;

  /* ---- 写盘 ---- */

  const postJson = async (endpoint: string, body: unknown): Promise<Response> =>
    fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });

  /** 重排期间写 `data-admin-order-syncing`（CSS 关掉行的过渡），下一帧移除。 */
  const releaseSyncing = (unit: HTMLElement): void => {
    if (!win?.requestAnimationFrame) {
      unit.removeAttribute(ORDER_SYNCING_ATTR);
      return;
    }
    win.requestAnimationFrame(() => unit.removeAttribute(ORDER_SYNCING_ATTR));
  };

  /**
   * 服务端权威顺序回写（保存成功 / 409 / 恢复按日期）：
   * ① 目标序列与当前 DOM 完全一致 → 一个 DOM 写都不做（保存后抖动的直接原因就是旧实现无条件 appendChild）；
   * ② 置顶段只在真的不同时同步行属性（否则下一次保存会提交过期置顶段）；
   * ③ 顺序变了才重排：最小移动 + syncing（禁过渡）+ 保持滚动与焦点。
   */
  const applyServerState = (next: {
    revision: string;
    pinned: readonly string[];
    order: readonly string[];
    /** 服务端回传的自愈信息（ac-35）：写盘后仍然引用已删条目的键。 */
    issues?: readonly string[];
  }): void => {
    const current = readJsonState(root);
    if (!current) return;
    const state: AdminContentOrderState = {
      revision: next.revision || current.revision,
      pinned: [...next.pinned],
      order: [...next.order],
      dates: current.dates,
      // ac-35 的失效键是服务端自愈信息，客户端只透传：写回时丢掉它会让提示在下次保存后消失。
      ...(next.issues
        ? { issues: [...next.issues] }
        : current.issues ? { issues: [...current.issues] } : {})
    };
    writeJsonState(root, state);
    const pinnedSet = new Set(state.pinned);
    const targetKeys = [...state.pinned, ...state.order];
    const active = isElement(doc.activeElement) ? doc.activeElement : null;
    const scrollY = win?.scrollY ?? 0;
    // 只有 `_order.json` 单元按全局顺序重排；系列容器的次序由 seriesOrder 决定，不能被订单键覆盖。
    for (const unit of orderUnits()) {
      const currentKeys = sequenceOf(unit);
      const sameOrder = currentKeys.length === targetKeys.length
        && currentKeys.every((key, index) => key === targetKeys[index]);
      for (const item of itemsOf(unit)) {
        const shouldPin = pinnedSet.has(keyOf(item));
        // 行内「置顶」chip 与行属性必须一起同步：排序模式没有行内开关按钮，
        // 只靠 updatePinButtons 的话，「恢复按日期」/409 之后 chip 会一直停在旧状态。
        const chip = item.querySelector(ORDER_SELECTORS.pinBadge);
        if (chip instanceof HTMLElement) chip.hidden = !shouldPin;
        if (isPinnedItem(item) === shouldPin) continue;
        if (shouldPin) item.setAttribute('data-order-pinned', 'true');
        else item.removeAttribute('data-order-pinned');
      }
      if (sameOrder) continue;
      unit.setAttribute(ORDER_SYNCING_ATTR, 'true');
      applyOrder(unit, targetKeys);
      renumber(unit);
      releaseSyncing(unit);
    }
    preserveViewport(scrollY, active);
    // 只重取 `_order.json` 单元的基线：普通列表里点一次置顶也会走到这里，
    // 若无条件 captureBaseline() 会把各系列容器**未保存**的拖拽结果误判成已保存。
    captureBaseline(orderUnits());
    refreshControls();
    // 置顶区 / 行级强调 / 单元控件都依赖权威 pinned 段：回写之后统一重排一次（普通列表）。
    syncListPinLayout();
  };

  const saveOrder = async (): Promise<void> => {
    // `_order.json` 的保存只属于排序模式（吸底条上的「保存」）。
    // 守卫必须显式写 `isManualMode`：列表页现在也有系列 unit（折叠带），
    // 若靠「非系列模式」放行，一个没解析到 unit 的保存按钮就会把系列成员当成全局序写盘。
    if (flags.busy || !isManualMode) return;
    const state = readJsonState(root);
    if (!state || !orderEndpoint) return;
    const [unit] = units();
    if (!unit) return;
    const items = itemsOf(unit);
    const pinned = items.filter(isPinnedItem).map(keyOf);
    const order = items.filter((item) => !isPinnedItem(item)).map(keyOf);

    flags.busy = true;
    setBarStatus('正在保存…', 'loading');
    refreshControls();
    try {
      const response = await postJson(
        orderEndpoint,
        buildAdminContentOrderApplyRequest({ collection, state, pinned, order })
      );
      const result = await readAdminContentOrderResponse(response);
      if (result.kind === 'saved') {
        applyServerState(result);
        setBarStatus(ADMIN_CONTENT_ORDER_COPY.saved, 'success');
        rememberOrderStatus(ADMIN_CONTENT_ORDER_MANUAL_SCOPE, 'success', ADMIN_CONTENT_ORDER_COPY.saved);
        announce(ADMIN_CONTENT_ORDER_COPY.saved);
      } else if (result.kind === 'conflict') {
        applyServerState(result);
        setBarStatus(result.message, 'error');
        rememberOrderStatus(ADMIN_CONTENT_ORDER_MANUAL_SCOPE, 'error', result.message);
        announce(result.message);
      } else {
        // 失败不回滚 DOM：回滚会丢掉作者的排列，保留可重试。
        const message = `${result.message}。顺序尚未写入，可重试。`;
        setBarStatus(message, 'error');
        rememberOrderStatus(ADMIN_CONTENT_ORDER_MANUAL_SCOPE, 'error', message);
        announce(message);
      }
    } catch (error) {
      const message = `保存失败：${error instanceof Error ? error.message : String(error)}。顺序尚未写入，可重试。`;
      setBarStatus(message, 'error');
      rememberOrderStatus(ADMIN_CONTENT_ORDER_MANUAL_SCOPE, 'error', message);
      announce(message);
    } finally {
      flags.busy = false;
      refreshControls();
    }
  };

  const resetOrder = async (): Promise<void> => {
    if (flags.busy || !barControls.reset) return;
    const resetButton = barControls.reset;
    const state = readJsonState(root);
    if (!state || !orderEndpoint) return;
    if (resetButton.getAttribute('data-order-confirm') !== 'pending') {
      const unitCount = itemsOf(units()[0] ?? root).length;
      resetButton.setAttribute('data-order-confirm', 'pending');
      setBarStatus(ADMIN_CONTENT_ORDER_COPY.resetConfirm(unitCount), 'idle');
      announce(ADMIN_CONTENT_ORDER_COPY.resetConfirm(unitCount));
      resetConfirmTimer = win?.setTimeout
        ? win.setTimeout(() => {
          resetButton.removeAttribute('data-order-confirm');
          clearBarStatus();
          resetConfirmTimer = null;
        }, 10_000)
        : null;
      return;
    }
    resetButton.removeAttribute('data-order-confirm');
    if (resetConfirmTimer !== null && win) win.clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
    flags.busy = true;
    setBarStatus('正在恢复…', 'loading');
    refreshControls();
    try {
      const response = await postJson(
        orderEndpoint,
        buildAdminContentOrderResetRequest({ collection, state })
      );
      const result = await readAdminContentOrderResponse(response);
      if (result.kind === 'saved') {
        applyServerState(result);
        setBarStatus('已恢复按日期排序', 'success');
        announce('已恢复按日期排序');
      } else if (result.kind === 'conflict') {
        applyServerState(result);
        setBarStatus(result.message, 'error');
        announce(result.message);
      } else {
        setBarStatus(`${result.message}。可重试。`, 'error');
        announce(`${result.message}。可重试。`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setBarStatus(`恢复失败：${message}。可重试。`, 'error');
      announce(`恢复失败：${message}。可重试。`);
    } finally {
      flags.busy = false;
      refreshControls();
    }
  };

  const savePinToggle = async (button: HTMLElement): Promise<void> => {
    if (flags.busy) return;
    const state = readJsonState(root);
    if (!state || !orderEndpoint) return;
    const key = button.getAttribute('data-order-key') ?? '';
    const request = buildAdminContentPinRequest({ collection, state, key });
    if (!request) return;
    const willPin = !state.pinned.includes(key);
    const title = button.getAttribute('data-order-title') ?? key;
    flags.busy = true;
    refreshControls();
    try {
      const response = await postJson(orderEndpoint, request);
      const result = await readAdminContentOrderResponse(response);
      if (result.kind === 'saved') {
        applyServerState(result);
        updatePinButtons();
        const message = willPin ? `已置顶「${title}」` : `已取消置顶「${title}」`;
        // ac-33：成功也要有一处**可见**提示（改前只有 1×1px 的 sr-only 播报）。
        setVisibleStatus('ok', message);
        announce(message);
      } else if (result.kind === 'conflict') {
        applyServerState(result);
        updatePinButtons();
        setBarStatus(result.message, 'error');
        // 409 同时给可见横幅：吸底条只在排序模式存在，普通列表没有它。
        setVisibleStatus('warn', result.message);
        announce(result.message);
      } else {
        setBarStatus(`${result.message}。可重试。`, 'error');
        setVisibleStatus('error', `置顶失败：${result.message}。可重试。`);
        announce(`${result.message}。可重试。`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setBarStatus(`置顶失败：${message}。可重试。`, 'error');
      // 网络失败：改前页面视觉零变化，作者只能以为「点了没用」。
      setVisibleStatus('error', `置顶失败：${message}。可重试。`);
      announce(`置顶失败：${message}。可重试。`);
    } finally {
      flags.busy = false;
      refreshControls();
    }
  };

  /** 一键取消全部置顶（ac-34）：pinned 全部按日期插回 order 段，手工顺序保留。 */
  const unpinAll = async (): Promise<void> => {
    if (flags.busy) return;
    const state = readJsonState(root);
    if (!state || !orderEndpoint) return;
    const request = buildAdminContentUnpinAllRequest({ collection, state });
    if (!request) return;
    const count = state.pinned.length;
    flags.busy = true;
    refreshControls();
    try {
      const response = await postJson(orderEndpoint, request);
      const result = await readAdminContentOrderResponse(response);
      if (result.kind === 'saved') {
        applyServerState(result);
        updatePinButtons();
        const message = `已取消 ${count} 篇置顶（手工顺序保留）`;
        setVisibleStatus('ok', message);
        announce(message);
      } else if (result.kind === 'conflict') {
        applyServerState(result);
        updatePinButtons();
        setVisibleStatus('warn', result.message);
        announce(result.message);
      } else {
        setVisibleStatus('error', `取消置顶失败：${result.message}。可重试。`);
        announce(`取消置顶失败：${result.message}。可重试。`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setVisibleStatus('error', `取消置顶失败：${message}。可重试。`);
      announce(`取消置顶失败：${message}。可重试。`);
    } finally {
      flags.busy = false;
      refreshControls();
    }
  };

  /**
   * 系列容器：把 DOM 位次写成 seriesOrder（1-based ×10），只 patch **确有变化** 的成员。
   *
   * 显式保存（ac-30 / ac-31）：
   * - 不在放下时调用，只由「保存次序」按钮触发；
   * - 失败**不回滚到页面基线**：回到点保存那一刻的顺序（本地排列保留、脏标记保留、可重试）；
   * - 成功只重置**本组**基线（旧实现调全量 captureBaseline，会把别的系列的未保存基线一起清掉）。
   */
  const saveSeriesOrder = async (unit: HTMLElement): Promise<void> => {
    const seriesSlug = seriesSlugOf(unit);
    if (flags.busy || isManualMode || !seriesSlug) return;
    const statusScope = statusScopeOf(unit);
    if (!entryEndpoint) {
      const message = ADMIN_CONTENT_SERIES_ORDER_COPY.failure('系列保存端点未就绪，请刷新页面后重试');
      setUnitStatus(unit, message, 'error');
      rememberOrderStatus(statusScope, 'error', message);
      announce(message);
      return;
    }
    const items = itemsOf(unit);
    const members = items.map((item) => ({
      entryId: item.getAttribute('data-order-entry-id') ?? '',
      seriesOrder: Number.parseInt(item.getAttribute('data-order-series-order') ?? '', 10) || null
    })).filter((member) => member.entryId.length > 0);
    const plan = buildAdminContentSeriesSavePlan({
      members,
      keys: sequenceOf(unit),
      baseline: baselineOf(unit)
    });
    if (plan.changedCount === 0 || plan.dirty === 0) {
      // 次序没变（或目标值与磁盘值已经一致）：一个请求都不发。
      setUnitStatus(unit, '', 'idle');
      refreshUnitActions(unit);
      announce(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
      return;
    }

    // 保存前快照：失败时整组回到这一份（不是页面初始 baseline）。
    const snapshot = sequenceOf(unit);
    const orderSnapshot = new Map(
      items.map((item) => [item, item.getAttribute('data-order-series-order')] as const)
    );
    const copy = ADMIN_CONTENT_SERIES_ORDER_COPY;
    flags.busy = true;
    setUnitStatus(unit, copy.saving, 'loading');
    refreshControls();
    try {
      let written = 0;
      for (const change of plan.changed) {
        const getResponse = await fetchImpl(
          `${entryEndpoint}?collection=blog&entryId=${encodeURIComponent(change.entryId)}`
        );
        const getBody = await getResponse.json().catch(() => null) as
          | { ok?: boolean; payload?: { revision?: string; values?: Record<string, unknown> } }
          | null;
        const payload = getBody?.payload;
        if (!getResponse.ok || !payload?.revision || !payload.values) {
          throw new Error('读取条目失败，请刷新后重试');
        }
        const postResponse = await postJson(entryEndpoint, {
          collection: 'blog',
          entryId: change.entryId,
          revision: payload.revision,
          frontmatter: buildAdminContentSeriesOrderFrontmatter(payload.values, change.seriesOrder)
        });
        const postBody = await postResponse.json().catch(() => null) as { ok?: boolean; errors?: unknown } | null;
        if (!postResponse.ok || postBody?.ok !== true) {
          const errors = Array.isArray(postBody?.errors)
            ? postBody.errors.filter((item): item is string => typeof item === 'string')
            : [];
          throw new Error(errors.join('；') || '保存系列次序失败');
        }
        written += 1;
        setUnitStatus(unit, `${copy.saving}（${written}/${plan.changedCount}）`, 'loading');
      }

      for (const item of items) {
        if (!item.isConnected) continue;
        const entryId = item.getAttribute('data-order-entry-id') ?? '';
        const assigned = plan.values.find((value) => value.entryId === entryId);
        if (assigned) item.setAttribute('data-order-series-order', String(assigned.seriesOrder));
      }
      captureBaseline([unit]);
      setUnitStatus(unit, copy.saved, 'success');
      rememberOrderStatus(statusScope, 'success', copy.saved);
      announce(copy.saved);
    } catch (error) {
      // 整组回到保存前快照：部分写入时也不能把作者的排列改掉（重试是幂等的）。
      reorderWithFlip(unit, () => applyOrder(unit, snapshot));
      for (const [item, value] of orderSnapshot) {
        if (!item.isConnected) continue;
        if (value === null) item.removeAttribute('data-order-series-order');
        else item.setAttribute('data-order-series-order', value);
      }
      renumber(unit);
      const message = copy.failure(error instanceof Error ? error.message : String(error));
      setUnitStatus(unit, message, 'error');
      rememberOrderStatus(statusScope, 'error', message);
      announce(message);
    } finally {
      flags.busy = false;
      refreshControls();
    }
  };

  /* ---- 点击委派与按钮 ---- */

  /** actions 块 → 所属 unit（按 scope 属性优先，其次按解析结果同一节点）。 */
  const unitOfActions = (actions: HTMLElement): HTMLElement | null => {
    const scope = actions.getAttribute(ORDER_ACTIONS_SCOPE_ATTR)?.trim() ?? '';
    const candidates = units();
    if (scope) {
      const byScope = candidates.find((unit) => seriesSlugOf(unit) === scope);
      if (byScope) return byScope;
    }
    const byResolve = candidates.find((unit) => seriesActionsOf(unit)?.container === actions);
    if (byResolve) return byResolve;
    // `?series=` 视图只有一个可拖单元，scope 可能为空：唯一候选即答案。
    return !isManualMode && candidates.length === 1 ? candidates[0] ?? null : null;
  };

  /** 撤销只回**本组**基线（旧实现遍历全部单元 + 全量 captureBaseline，会串味其它系列）。 */
  const undoSeriesUnit = (unit: HTMLElement): void => {
    if (flags.busy) return;
    const saved = baselineOf(unit);
    if (!saved) return;
    reorderWithFlip(unit, () => applyOrder(unit, saved));
    renumber(unit);
    refreshControls();
    setUnitStatus(unit, '', 'idle');
    announce(ADMIN_CONTENT_SERIES_ORDER_COPY.clean);
  };

  const undoAllUnits = (): void => {
    if (flags.busy) return;
    const targets = units();
    for (const unit of targets) {
      const saved = baselineOf(unit);
      if (!saved) continue;
      reorderWithFlip(unit, () => applyOrder(unit, saved));
    }
    for (const unit of targets) renumber(unit);
    refreshControls();
    clearBarStatus();
    announce('已撤销全部调整');
  };

  /** teardown：清掉「恢复按日期」的二次确认计时器。 */
  const teardownSave = (): void => {
    if (resetConfirmTimer !== null && win) win.clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
  };

  return {
    saveOrder,
    resetOrder,
    savePinToggle,
    unpinAll,
    saveSeriesOrder,
    undoSeriesUnit,
    undoAllUnits,
    unitOfActions,
    applyServerState,
    teardownSave
  };
};
