/**
 * 列表页「行内归属快捷操作」的客户端接线（单元 05 / ac-23）。
 *
 * 做的事只有三件：
 * 1. 事件委托 `[data-admin-content-membership-trigger]`（`ContentRow` 已由单元 02 留好挂点），
 *    点开后先 GET 一次 entry 端点拿 `revision` + `values`，再把状态交给弹窗；
 * 2. 挂载一次 `AdminMembershipDialog` 并长期保留（关闭后不销毁 → 未提交的选择不丢）；
 * 3. 写成功后就地刷新那一行（系列徽标 / 版本组标记 / 置顶态），不整页刷新。
 *
 * 写盘全部复用既有端点，payload 组装与结果解析在 `content-membership.ts`：
 * - 归属（系列 / 版本组）→ entry 端点 frontmatter-only patch；
 * - 新建版本 → create-version 端点；
 * - 置顶 / 取消置顶 → order 端点（revision 取页面里的 `_order.json` 快照）。
 *
 * 选项数据：优先用调用方注入的 `dialogOptions`；其次读页面里的
 * `[data-admin-content-options]` JSON（列表页 SSR 可把 `pageData.dialogOptions` 放进去）。
 * 两者都没有时降级为「只能新建系列」——不猜测、不另开接口。
 */

import { mount, unmount } from 'svelte';
import { ADMIN_CONTENT_CREATE_VERSION_API_PATH } from '../../lib/admin-console/admin-api-paths';
import {
  ADMIN_CONTENT_MEMBERSHIP_COPY,
  buildAdminContentMembershipCreateVersionPlan,
  buildAdminContentMembershipPinPlan,
  buildAdminContentMembershipPlan,
  describeAdminContentMembershipRowUpdate,
  readAdminContentMembershipTriggerData,
  readAdminContentOrderSnapshot,
  submitAdminContentMembershipPlan,
  type AdminContentMembershipDialogController,
  type AdminContentMembershipDialogOutcome,
  type AdminContentMembershipDialogState,
  type AdminContentMembershipEndpoints,
  type AdminContentMembershipEntryState,
  type AdminContentMembershipRowUpdate,
  type AdminContentMembershipSelection
} from '../../lib/admin-console/content-membership';
import {
  EMPTY_ADMIN_CONTENT_DIALOG_OPTIONS,
  type AdminContentDialogOptions
} from '../../lib/admin-console/content-series-options';
import {
  getPayloadEditorPayload,
  isPayloadOk,
  parseResponseBody
} from '../../scripts/admin-content/entry-transport';
import { dispatchAdminContentStatus } from '../../components/admin/editor/list-actions/content-action-status-events';
import { createWithBase } from '../../utils/format';
import type { AdminContentOrderState } from '../../scripts/admin-content/order-mode';
import AdminMembershipDialog from '../../components/admin/editor/list-actions/AdminMembershipDialog.svelte';

const SELECTORS = {
  root: '[data-admin-content-root]',
  trigger: '[data-admin-content-membership-trigger]',
  row: '[data-admin-content-item]',
  pin: '[data-admin-content-pin]',
  pinBadge: '[data-admin-content-row-pin]',
  seriesBadge: '[data-admin-content-row-series]',
  titleRow: '.admin-content-item__title-row',
  draftBadge: '[data-admin-content-row-draft]',
  announcer: '[data-admin-order-announcer]',
  options: '[data-admin-content-options]',
  dialogRoot: 'data-admin-membership-dialog-root'
} as const;

const ENTRY_ENDPOINT_ATTR = 'data-admin-entry-endpoint';
const ORDER_ENDPOINT_ATTR = 'data-admin-order-endpoint';
const ORDER_STATE_ATTR = 'data-admin-order-state';
const ROW_UPDATED_ATTR = 'data-admin-content-membership-updated';
const ROW_VERSION_GROUP_ATTR = 'data-admin-content-row-version-group';

const base = import.meta.env.BASE_URL ?? '/';
const withBase = createWithBase(base);

const isElement = (value: unknown): value is HTMLElement =>
  typeof value === 'object'
  && value !== null
  && (value as { nodeType?: number }).nodeType === 1;

const readJson = (raw: string | null): unknown => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

/** 页面里的弹窗选项 JSON（与 `pageData.dialogOptions` 同形）；缺失时返回空选项。 */
export const readAdminContentDialogOptions = (
  documentRoot: Document = document
): AdminContentDialogOptions => {
  const element = documentRoot.querySelector(SELECTORS.options);
  const parsed = readJson(element?.getAttribute('data-admin-content-options') ?? element?.textContent ?? null);
  if (!parsed || typeof parsed !== 'object') return EMPTY_ADMIN_CONTENT_DIALOG_OPTIONS;
  const record = parsed as Record<string, unknown>;
  const readList = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
  return {
    series: readList(record.series),
    versionGroups: readList(record.versionGroups),
    projects: readList(record.projects)
  };
};

/** 系列视图链接（admin-content 的纯路由，不引服务端模块）。 */
const getSeriesViewHref = (series: string): string =>
  `/admin/content/?${new URLSearchParams({ collection: 'blog', series }).toString()}`;

export type AdminContentMembershipBindOptions = {
  root?: ParentNode;
  documentImpl?: Document;
  windowImpl?: (Window & typeof globalThis) | null;
  fetchImpl?: typeof fetch;
  /** 弹窗选项（列表页 SSR 传入）；缺省时读 `[data-admin-content-options]`。 */
  dialogOptions?: AdminContentDialogOptions;
  entryEndpoint?: string;
  orderEndpoint?: string;
  createVersionEndpoint?: string;
  /** 弹窗挂载点（测试可指定），缺省 append 到 body。 */
  mountTarget?: HTMLElement;
  /** 播报旁路：测试用来断言文案，生产不传。 */
  onAnnounce?: (message: string) => void;
};

type MembershipTarget = {
  state: AdminContentMembershipEntryState;
  title: string;
  row: HTMLElement | null;
  pinKey: string;
  pinned: boolean;
  order: AdminContentOrderState | null;
  dialogOptions: AdminContentDialogOptions;
};

/**
 * 绑定行内归属快捷操作。返回 teardown（Astro 页面重放时先解绑）。
 * 没有内容根节点时是空操作，公开端不付出任何代价。
 */
export const initAdminContentMembership = (
  options: AdminContentMembershipBindOptions = {}
): (() => void) => {
  const doc = options.documentImpl ?? (typeof document === 'undefined' ? null : document);
  const win = options.windowImpl ?? (typeof window === 'undefined' ? null : window);
  if (!doc) return () => {};
  const searchRoot = options.root ?? doc;
  const root = (isElement(searchRoot) && searchRoot.matches(SELECTORS.root)
    ? searchRoot
    : (searchRoot as ParentNode).querySelector?.(SELECTORS.root) ?? null) as HTMLElement | null;
  if (!root) return () => {};

  const fetchImpl: typeof fetch = options.fetchImpl
    ?? (win?.fetch?.bind(win) as typeof fetch | undefined)
    ?? (globalThis.fetch as typeof fetch);
  const entryEndpoint = options.entryEndpoint ?? root.getAttribute(ENTRY_ENDPOINT_ATTR) ?? '';
  const orderEndpoint = options.orderEndpoint ?? root.getAttribute(ORDER_ENDPOINT_ATTR) ?? '';
  const createVersionEndpoint = options.createVersionEndpoint
    ?? withBase(ADMIN_CONTENT_CREATE_VERSION_API_PATH);
  const endpoints: AdminContentMembershipEndpoints = {
    entry: entryEndpoint,
    order: orderEndpoint,
    createVersion: createVersionEndpoint
  };
  const dialogOptions = options.dialogOptions ?? readAdminContentDialogOptions(doc);

  let target: MembershipTarget | null = null;
  let dialogController: AdminContentMembershipDialogController | null = null;

  const announce = (message: string): void => {
    if (!message) return;
    const announcer = root.querySelector(SELECTORS.announcer);
    if (announcer) {
      announcer.textContent = '';
      announcer.textContent = message;
    }
    options.onAnnounce?.(message);
  };

  const setStatus = (state: 'ok' | 'error', text: string): void => {
    dispatchAdminContentStatus(state, text, { autoClear: state === 'ok' });
  };

  const getOrderSnapshot = (): AdminContentOrderState | null =>
    readAdminContentOrderSnapshot(root.getAttribute(ORDER_STATE_ATTR));

  const writeOrderSnapshot = (next: {
    revision: string;
    pinned: readonly string[];
    order: readonly string[];
  }): void => {
    const current = getOrderSnapshot();
    if (!current) return;
    root.setAttribute(
      ORDER_STATE_ATTR,
      JSON.stringify({
        revision: next.revision || current.revision,
        pinned: [...next.pinned],
        order: [...next.order],
        dates: current.dates
      })
    );
  };

  const fetchEntryState = async (
    collection: 'blog' | 'projects',
    entryId: string
  ): Promise<AdminContentMembershipEntryState | null> => {
    if (!entryEndpoint) return null;
    const url = `${entryEndpoint}?collection=${encodeURIComponent(collection)}&entryId=${encodeURIComponent(entryId)}`;
    try {
      const response = await fetchImpl(url);
      const payload = await parseResponseBody(response);
      if (!response.ok || !isPayloadOk(payload)) return null;
      const editorPayload = getPayloadEditorPayload(payload);
      if (!editorPayload || !editorPayload.revision) return null;
      return {
        collection,
        entryId,
        revision: editorPayload.revision,
        values: editorPayload.values as unknown as Record<string, unknown>
      };
    } catch {
      return null;
    }
  };

  /**
   * 系列 chip 的内容：可见短标签 `aria-hidden` + sr-only 全句，与 `ContentRow.astro` 的
   * `.admin-content-chip--series` 结构逐字一致（ac-26/ac-27）。写回时只能重建这两段，
   * 不能直接写 `textContent`，否则会抹掉读屏句子并把 chip 降级成裸文本。
   */
  const setSeriesChipContent = (
    anchor: HTMLAnchorElement,
    update: { badge: string; title: string }
  ): void => {
    const srOnly = doc.createElement('span');
    srOnly.className = 'admin-sr-only';
    srOnly.textContent = update.title;
    const visible = doc.createElement('span');
    visible.setAttribute('aria-hidden', 'true');
    visible.textContent = update.badge;
    anchor.replaceChildren(srOnly, visible);
  };

  /** 写成功后刷新该行：系列 chip / 版本组标记 / 置顶态，不整页刷新。 */
  const applyRowUpdate = (row: HTMLElement, update: AdminContentMembershipRowUpdate): void => {
    row.setAttribute(ROW_UPDATED_ATTR, 'true');

    if (update.series !== undefined) {
      const existing = row.querySelector(SELECTORS.seriesBadge);
      if (update.series === null) {
        existing?.remove();
      } else if (existing instanceof HTMLAnchorElement) {
        const anchor = existing;
        anchor.className = 'admin-content-chip admin-content-chip--series';
        anchor.title = update.series.title;
        anchor.setAttribute('href', withBase(getSeriesViewHref(update.series.slug)));
        anchor.setAttribute('data-admin-content-row-series', update.series.slug);
        setSeriesChipContent(anchor, update.series);
      } else {
        const anchor = doc.createElement('a');
        anchor.className = 'admin-content-chip admin-content-chip--series';
        anchor.setAttribute('href', withBase(getSeriesViewHref(update.series.slug)));
        anchor.setAttribute('data-admin-content-chip', 'series');
        anchor.setAttribute('data-admin-content-row-series', update.series.slug);
        anchor.title = update.series.title;
        setSeriesChipContent(anchor, update.series);
        const titleRow = row.querySelector(SELECTORS.titleRow);
        const reference = row.querySelector(SELECTORS.pinBadge) ?? row.querySelector(SELECTORS.draftBadge);
        if (titleRow) titleRow.insertBefore(anchor, reference);
      }
    }

    if (update.versionGroup !== undefined) {
      if (update.versionGroup === null) row.removeAttribute(ROW_VERSION_GROUP_ATTR);
      else row.setAttribute(ROW_VERSION_GROUP_ATTR, update.versionGroup);
    }
  };

  /**
   * 置顶态同步：同一 `_order.json` 键可能对应多行（版本组的每个版本文档共享一个键），
   * 与排序模式的 `updatePinButtons` 同语义——按数据键更新所有行，而不只是被点的那一行。
   */
  const applyPinState = (isPinned: boolean): void => {
    const key = target?.pinKey ?? '';
    if (!key) return;
    root.querySelectorAll(SELECTORS.pin).forEach((element) => {
      if (!isElement(element)) return;
      if ((element.getAttribute('data-order-key') ?? '') !== key) return;
      element.setAttribute('data-pinned', isPinned ? 'true' : 'false');
      element.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
      element.setAttribute('title', isPinned ? '取消置顶，按日期插回' : '置顶到列表最前');
      const label = element.getAttribute('data-order-title') ?? target?.title ?? '';
      element.setAttribute('aria-label', `${isPinned ? '取消置顶' : '置顶'} ${label}`);
      const row = element.closest(SELECTORS.row);
      const badge = row?.querySelector(SELECTORS.pinBadge);
      if (badge instanceof HTMLElement) badge.hidden = !isPinned;
    });
  };

  const onApply = async (
    selection: AdminContentMembershipSelection
  ): Promise<AdminContentMembershipDialogOutcome> => {
    if (!target) return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
    const planResult = buildAdminContentMembershipPlan({
      state: target.state,
      selection,
      seriesOptions: target.dialogOptions.series,
      versionGroupOptions: target.dialogOptions.versionGroups
    });
    if (!planResult.ok) {
      setStatus('error', planResult.message);
      return { ok: false, message: planResult.message };
    }

    const result = await submitAdminContentMembershipPlan({
      plan: planResult.plan,
      endpoints,
      fetchImpl
    });
    if (!result.ok) {
      setStatus('error', result.message);
      return { ok: false, message: result.message };
    }

    if (result.kind === 'frontmatter') {
      target.state = { ...target.state, revision: result.revision, values: result.nextValues };
      const update = describeAdminContentMembershipRowUpdate({
        plan: planResult.plan,
        seriesOptions: target.dialogOptions.series
      });
      if (update && target.row) applyRowUpdate(target.row, update);
      announce(result.summary);
      setStatus('ok', result.summary);
      return { ok: true, message: result.summary, nextValues: result.nextValues };
    }

    return { ok: true, message: result.summary };
  };

  const onTogglePin = async (): Promise<AdminContentMembershipDialogOutcome> => {
    if (!target) return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
    if (!target.order) {
      return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinNoSnapshot };
    }
    const planResult = buildAdminContentMembershipPinPlan({
      state: target.state,
      title: target.title,
      key: target.pinKey,
      order: target.order
    });
    if (!planResult.ok) {
      setStatus('error', planResult.message);
      return { ok: false, message: planResult.message };
    }

    const result = await submitAdminContentMembershipPlan({
      plan: planResult.plan,
      endpoints,
      fetchImpl
    });
    if (!result.ok) {
      setStatus('error', result.message);
      return { ok: false, message: result.message };
    }
    if (result.kind !== 'pin') {
      return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
    }

    writeOrderSnapshot({
      revision: result.revision,
      pinned: result.pinnedKeys,
      order: result.orderKeys
    });
    target = {
      ...target,
      pinned: result.pinned,
      order: getOrderSnapshot()
    };
    applyPinState(result.pinned);
    announce(result.summary);
    setStatus('ok', result.summary);
    return { ok: true, message: result.summary, pinned: result.pinned };
  };

  const onCreateVersion = async (): Promise<AdminContentMembershipDialogOutcome> => {
    if (!target) return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
    const planResult = buildAdminContentMembershipCreateVersionPlan({ state: target.state });
    if (!planResult.ok) {
      setStatus('error', planResult.message);
      return { ok: false, message: planResult.message };
    }

    const result = await submitAdminContentMembershipPlan({
      plan: planResult.plan,
      endpoints,
      fetchImpl
    });
    if (!result.ok) {
      setStatus('error', result.message);
      return { ok: false, message: result.message };
    }
    if (result.kind !== 'create-version') {
      return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
    }

    announce(result.summary);
    setStatus('ok', result.summary);
    // 新建版本后编辑页是唯一有意义的落点（与列表「更多 → 新建版本」一致）。
    win?.location?.assign?.(withBase(result.editHref));
    return { ok: true, message: result.summary };
  };

  const dialogRoot = options.mountTarget ?? doc.createElement('div');
  if (!options.mountTarget) {
    dialogRoot.setAttribute(SELECTORS.dialogRoot, '');
    doc.body.appendChild(dialogRoot);
  }
  const dialogApp = mount(AdminMembershipDialog, {
    target: dialogRoot,
    props: {
      onController: (controller: AdminContentMembershipDialogController) => {
        dialogController = controller;
      },
      onApply,
      onCreateVersion,
      onTogglePin
    }
  });

  const openMembership = async (trigger: HTMLElement): Promise<void> => {
    const data = readAdminContentMembershipTriggerData({
      collection: trigger.dataset.collection,
      entryId: trigger.dataset.entryId,
      entryTitle: trigger.dataset.entryTitle
    });
    if (!data) {
      setStatus('error', '缺少条目信息，请刷新页面后重试');
      return;
    }

    const row = trigger.closest(SELECTORS.row);
    const pinButton = row?.querySelector(SELECTORS.pin) ?? null;
    const pinKey = pinButton?.getAttribute('data-order-key')?.trim() ?? '';
    const pinned = pinButton?.getAttribute('data-pinned') === 'true';
    const order = pinKey ? getOrderSnapshot() : null;

    setStatus('ok', '正在读取归属信息…');
    const state = await fetchEntryState(data.collection, data.entryId);
    if (!state) {
      setStatus('error', '读取条目失败，请刷新页面后重试');
      return;
    }

    target = {
      state,
      title: data.title,
      row: isElement(row) ? row : null,
      pinKey,
      pinned,
      order,
      dialogOptions
    };

    const dialogState: AdminContentMembershipDialogState = {
      collection: data.collection,
      entryId: data.entryId,
      title: data.title,
      revision: state.revision,
      values: state.values,
      seriesOptions: dialogOptions.series,
      versionGroupOptions: dialogOptions.versionGroups,
      pinAvailable: data.collection === 'blog' && Boolean(pinKey) && Boolean(order),
      pinned
    };
    dialogController?.open(dialogState);
  };

  const onClick = (event: MouseEvent): void => {
    const eventTarget = event.target;
    if (!isElement(eventTarget)) return;
    const trigger = eventTarget.closest(SELECTORS.trigger);
    if (!(trigger instanceof HTMLElement) || !root.contains(trigger)) return;
    event.preventDefault();
    // 触发按钮在「更多」菜单里：点开弹窗后收起菜单，避免两层浮层叠在一起。
    const details = trigger.closest('details');
    if (details instanceof HTMLDetailsElement) details.open = false;
    void openMembership(trigger);
  };

  doc.addEventListener('click', onClick);

  return () => {
    doc.removeEventListener('click', onClick);
    unmount(dialogApp);
    if (!options.mountTarget) dialogRoot.remove();
    target = null;
    dialogController = null;
  };
};

const CLEANUP_KEY = '__astroWhonoAdminContentMembershipCleanup';
type WindowWithMembershipCleanup = Window & { [CLEANUP_KEY]?: () => void };

const bootstrap = (): void => {
  const win = window as WindowWithMembershipCleanup;
  win[CLEANUP_KEY]?.();
  win[CLEANUP_KEY] = initAdminContentMembership();
};

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
}
