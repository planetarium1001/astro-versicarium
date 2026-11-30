/**
 * 「系列之间」排序的客户端行为（`content/blog/_series-order.json`）。
 *
 * 场景：普通文章列表的「内容系列」段。段头有一枚「调整系列顺序」开关；开启后每个系列条
 * 左侧出现拖拽把手，拖动 / 键盘重排系列条，点「保存系列顺序」显式提交（不随拖拽写盘）。
 *
 * 与 `order-mode.ts` 的分工（两者互不调用、互不继承）：
 * - `order-mode.ts` 负责「文章行」的次序：`_order.json` 全局手工序与成员 frontmatter `seriesOrder`；
 * - 本模块只负责「系列条」的次序：一个独立文件、一个独立 revision、一个独立保存按钮；
 * - 两者共用页面上**唯一**的 live region（`[data-admin-order-announcer]`），不新增第二处 aria-live。
 *
 * 契约（与 `content-series-order.ts` / SSR 组件一致）：
 * - 控件根：`[data-admin-series-order-controls]` + revision / endpoint / ready 属性；
 * - 系列条：`[data-admin-content-series-group="<slug>"]`（由 `AdminSeriesBand` / 集成层渲染）；
 * - 把手：从控件内的 `<template data-admin-series-order-grip-template>` 克隆，只存在开启态；
 * - 保存：`POST /api/admin/content/series-order/`，请求体 `{collection:'blog', revision, series:[…]}`；
 * - 409：服务端给出最新 `revision` + 权威 `series`，客户端直接重排并重新标基线，不需要额外 GET。
 */

/** 写入端点：单文件事务 + revision 409（实现见 `src/pages/api/admin/content/series-order.ts`）。 */
export const ADMIN_CONTENT_SERIES_ORDER_API_PATH = '/api/admin/content/series-order/';

export const ADMIN_CONTENT_SERIES_ORDER_COLLECTION = 'blog' as const;

/**
 * 全部可见文案与可访问名：中文只放 `.ts`（`.astro` 会被 `check:font-charset` 扫描，
 * 新增汉字会要求重建字体子集；本单元不扩字体产物）。
 */
export const ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY = {
  toggle: '调整系列顺序',
  toggleActive: '完成调整',
  hint: '拖动系列条左侧把手，或用键盘（空格拾起、上下方向键移动、再空格放下）调整系列之间的次序；点「保存系列顺序」写入 content/blog/_series-order.json，不影响文章的整体排序。',
  save: '保存系列顺序',
  undo: '撤销',
  clean: '系列次序未改动',
  counting: (total: number) => `共 ${total} 个系列`,
  dirty: (count: number) => `待保存 ${count} 个位移`,
  saving: '正在保存系列次序…',
  saved: '系列次序已保存，刷新后保持',
  undone: '已撤销未保存的系列次序调整',
  enter: (total: number) => `已进入系列顺序调整：共 ${total} 个系列，拖动把手或用键盘调整。`,
  exit: '已退出系列顺序调整',
  exitDirty: '已退出系列顺序调整，未保存的改动已撤销',
  cancel: '已取消系列次序调整',
  lifted: (name: string, index: number, total: number) =>
    `已拾起「${name}」，当前第 ${index} 个，共 ${total} 个。用上下方向键移动，空格放下，Esc 取消。`,
  moved: (index: number, total: number) => `第 ${index} 个，共 ${total} 个。`,
  dropped: (index: number, total: number) => `第 ${index} 个，共 ${total} 个；点「保存系列顺序」写入。`,
  failure: (message: string) => `保存系列顺序失败：${message}。次序尚未写入，可重试。`,
  conflict: '系列次序已在别处改动，已载入最新次序，请重新调整',
  conflictStale: '系列有增删且次序已在别处改动，请刷新页面后再调整系列次序',
  notReady: '系列次序数据未就绪，请刷新页面后重试',
  singleSeries: '只有一个系列，无需调整次序',
  gripTitle: '拖动调整系列顺序（可用空格拾起、上下方向键移动）',
  instructions: '按空格或回车拾起系列，用上下方向键移动，Home 与 End 到首尾，再按空格或回车放下，Esc 取消。',
  issuesTitle: '系列次序提示'
} as const;

/** 把手可访问名：`调整「后台体验演示」的系列顺序，当前第 2 个，共 3 个`。 */
export const getAdminContentSeriesOrderGripLabel = (input: {
  name: string;
  index: number;
  total: number;
}): string => `调整「${input.name}」的系列顺序，当前第 ${input.index} 个，共 ${input.total} 个`;

const CONTROLS_ATTR = 'data-admin-series-order-controls';
const REVISION_ATTR = 'data-admin-series-order-revision';
const ENDPOINT_ATTR = 'data-admin-series-order-endpoint';
const READY_ATTR = 'data-admin-series-order-ready';
const MODE_ATTR = 'data-admin-series-order-mode';
const BUSY_ATTR = 'data-admin-series-order-busy';
const LIFTED_ATTR = 'data-admin-series-order-lifted';
const DRAGGING_ATTR = 'data-admin-series-order-dragging';
const SERIES_GROUP_ATTR = 'data-admin-content-series-group';
const SERIES_GROUP_CLASS = 'admin-content-series--series-ordering';
const MODE_STORAGE_KEY = `admin-series-order-mode:${ADMIN_CONTENT_SERIES_ORDER_COLLECTION}`;

const SELECTORS = {
  controls: `[${CONTROLS_ATTR}]`,
  toggle: '[data-admin-series-order-toggle]',
  count: '[data-admin-series-order-count]',
  status: '[data-admin-series-order-status]',
  hint: '[data-admin-series-order-hint]',
  issues: '[data-admin-series-order-issues]',
  undo: '[data-admin-series-order-undo]',
  save: '[data-admin-series-order-save]',
  gripTemplate: '[data-admin-series-order-grip-template]',
  grip: '[data-admin-series-order-handle]',
  band: `[${SERIES_GROUP_ATTR}]`,
  bandName: '.admin-content-series-head__name',
  bandTitle: '.admin-content-series-head__title',
  bandSummary: 'summary',
  announcer: '[data-admin-order-announcer]'
} as const;

export type AdminContentSeriesOrderDirty = {
  dirty: boolean;
  /** 与基线相比「换了位置」的系列数（逐个位置比较，不是编辑距离）。 */
  movedCount: number;
  total: number;
};

/**
 * 脏态纯函数：与基线逐位比较。
 * 只比较到两条序列的公共长度；长度差单独计入 `movedCount`（理论上不会发生，防御异常 DOM）。
 */
export const computeAdminContentSeriesOrderDirty = ({
  baseline,
  current
}: {
  baseline: readonly string[];
  current: readonly string[];
}): AdminContentSeriesOrderDirty => {
  let movedCount = Math.abs(current.length - baseline.length);
  const common = Math.min(current.length, baseline.length);
  for (let index = 0; index < common; index += 1) {
    if (current[index] !== baseline[index]) movedCount += 1;
  }
  return { dirty: movedCount > 0, movedCount, total: current.length };
};

/** 把序列里 `from` 位置的元素移动到 `to`（越界自动收进首尾），返回新数组，不改入参。 */
export const moveAdminContentSeriesOrderItem = (
  order: readonly string[],
  from: number,
  to: number
): string[] => {
  if (order.length === 0) return [];
  if (from < 0 || from >= order.length) return order.slice();
  const clampedTo = Math.min(Math.max(to, 0), order.length - 1);
  if (clampedTo === from) return order.slice();
  const next = order.slice();
  const [item] = next.splice(from, 1);
  if (item === undefined) return order.slice();
  next.splice(clampedTo, 0, item);
  return next;
};

export type AdminContentSeriesOrderKeyAction =
  | 'lift'
  | 'drop'
  | 'cancel'
  | 'move-up'
  | 'move-down'
  | 'move-first'
  | 'move-last'
  | null;

/** 键盘归约纯函数：空格 / 回车拾起与放下，方向键移动，Home / End 到首尾，Esc 取消。 */
export const resolveAdminContentSeriesOrderKeyAction = ({
  key,
  isLifted,
  atStart,
  atEnd
}: {
  key: string;
  isLifted: boolean;
  atStart: boolean;
  atEnd: boolean;
}): AdminContentSeriesOrderKeyAction => {
  const isToggleKey = key === ' ' || key === 'Spacebar' || key === 'Enter';
  if (isToggleKey) return isLifted ? 'drop' : 'lift';
  if (key === 'Escape' || key === 'Esc') return isLifted ? 'cancel' : null;
  if (!isLifted) return null;
  if (key === 'ArrowUp') return atStart ? null : 'move-up';
  if (key === 'ArrowDown') return atEnd ? null : 'move-down';
  if (key === 'Home') return atStart ? null : 'move-first';
  if (key === 'End') return atEnd ? null : 'move-last';
  return null;
};

export type AdminContentSeriesOrderSaveRequest = {
  collection: typeof ADMIN_CONTENT_SERIES_ORDER_COLLECTION;
  revision: string;
  series: string[];
};

/** 保存请求体（唯一来源；测试直接断言它，避免「客户端字段名与服务端契约」漂移）。 */
export const buildAdminContentSeriesOrderSaveRequest = ({
  revision,
  series
}: {
  revision: string;
  series: readonly string[];
}): AdminContentSeriesOrderSaveRequest => ({
  collection: ADMIN_CONTENT_SERIES_ORDER_COLLECTION,
  revision,
  series: [...series]
});

export type AdminContentSeriesOrderStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

export type AdminContentSeriesOrderOptions = {
  /** 搜索控件的根（默认 `document`；测试可传一个容器）。 */
  root?: ParentNode;
  fetchImpl?: typeof fetch;
  documentImpl?: Document;
  windowImpl?: (Window & typeof globalThis) | null;
  storage?: AdminContentSeriesOrderStorage | null;
  /** 播报旁路：测试用来精确断言播报条数与文案，生产不传。 */
  onAnnounce?: (message: string) => void;
};

type AdminSeriesOrderResponsePayload = {
  ok?: unknown;
  errors?: unknown;
  result?: unknown;
  conflict?: unknown;
};

const isElement = (value: unknown): value is HTMLElement =>
  typeof value === 'object'
  && value !== null
  && (value as { nodeType?: number }).nodeType === 1;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readStringList = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null;
  const list: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    list.push(item);
  }
  return list;
};

const readErrorMessages = (payload: unknown): string => {
  if (!isRecord(payload)) return '';
  const errors = readStringList(payload.errors);
  return errors && errors.length > 0 ? errors.join('；') : '';
};

const getDragThreshold = (pointerType: string): number => (pointerType === 'touch' ? 10 : 6);

const isSameSlugList = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);

const isSameSlugSet = (left: readonly string[], right: readonly string[]): boolean => {
  if (left.length !== right.length) return false;
  const set = new Set(left);
  return right.every((slug) => set.has(slug));
};

type PendingPointer = {
  grip: HTMLElement;
  band: HTMLElement;
  pointerId: number | undefined;
  pointerType: string;
  startX: number;
  startY: number;
  snapshot: string[];
  dragging: boolean;
};

/**
 * 初始化系列间排序控件。没有控件根时是空操作（其它页面零代价）；返回 teardown（Astro 重放先解绑）。
 */
export const initAdminContentSeriesOrder = (
  options: AdminContentSeriesOrderOptions = {}
): (() => void) => {
  const doc = options.documentImpl ?? (typeof document === 'undefined' ? null : document);
  if (!doc) return () => {};
  const win = options.windowImpl ?? (typeof window === 'undefined' ? null : window);
  const scope: ParentNode = options.root ?? doc;
  const controls = (scope.querySelector(SELECTORS.controls)
    ?? (scope === doc ? null : doc.querySelector(SELECTORS.controls))) as HTMLElement | null;
  if (!controls) return () => {};

  const query = <T extends Element>(selector: string): T | null =>
    controls.querySelector<T>(selector);
  const toggle = query<HTMLElement>(SELECTORS.toggle);
  const countElement = query<HTMLElement>(SELECTORS.count);
  const statusElement = query<HTMLElement>(SELECTORS.status);
  const hintElement = query<HTMLElement>(SELECTORS.hint);
  const issuesElement = query<HTMLElement>(SELECTORS.issues);
  const undoButton = query<HTMLButtonElement>(SELECTORS.undo);
  const saveButton = query<HTMLButtonElement>(SELECTORS.save);
  const gripTemplate = query<HTMLTemplateElement>(SELECTORS.gripTemplate);
  const announcer = doc.querySelector<HTMLElement>(SELECTORS.announcer);
  const fetchImpl: typeof fetch = options.fetchImpl
    ?? (win?.fetch?.bind(win) as typeof fetch | undefined)
    ?? (globalThis.fetch as typeof fetch);

  let revision = (controls.getAttribute(REVISION_ATTR) ?? '').trim();
  const endpoint = (controls.getAttribute(ENDPOINT_ATTR) ?? '').trim()
    || ADMIN_CONTENT_SERIES_ORDER_API_PATH;
  const ready = controls.getAttribute(READY_ATTR) === 'true' && revision.length > 0;

  const storage: AdminContentSeriesOrderStorage | null = (() => {
    if (options.storage !== undefined) return options.storage;
    try {
      return (win?.sessionStorage as AdminContentSeriesOrderStorage | undefined) ?? null;
    } catch {
      return null;
    }
  })();

  let enabled = false;
  let busy = false;
  let baseline: string[] = [];
  let liftedBand: HTMLElement | null = null;
  let liftSnapshot: string[] = [];
  let pendingPointer: PendingPointer | null = null;
  let statusTimer: number | null = null;

  const setText = (element: HTMLElement | null, text: string): void => {
    if (!element || element.textContent === text) return;
    element.textContent = text;
  };

  /** 唯一 live region：与 order-mode 共用页面上已有的那个；重复文案先清空再写入。 */
  const announce = (message: string): void => {
    if (!message) return;
    if (announcer) {
      announcer.textContent = '';
      announcer.textContent = message;
    }
    options.onAnnounce?.(message);
  };

  const clearStatusTimer = (): void => {
    if (statusTimer === null) return;
    if (win?.clearTimeout) win.clearTimeout(statusTimer);
    else clearTimeout(statusTimer);
    statusTimer = null;
  };

  const hideStatus = (): void => {
    if (!statusElement) return;
    statusElement.hidden = true;
    statusElement.textContent = '';
    statusElement.dataset.state = 'idle';
  };

  const setStatus = (
    message: string,
    state: 'idle' | 'loading' | 'success' | 'error' = 'idle',
    clearAfterMs = 0
  ): void => {
    clearStatusTimer();
    if (statusElement) {
      statusElement.hidden = !message;
      statusElement.textContent = message;
      statusElement.dataset.state = state;
    }
    if (message && clearAfterMs > 0) {
      const clear = (): void => {
        statusTimer = null;
        hideStatus();
      };
      statusTimer = win?.setTimeout
        ? win.setTimeout(clear, clearAfterMs)
        : (setTimeout(clear, clearAfterMs) as unknown as number);
    }
  };

  /** `ol > li`：只取与第一条同一父节点的系列条，保证 insertBefore 不跨容器。 */
  const seriesBands = (): HTMLElement[] => {
    const bands = Array.from(scope.querySelectorAll(SELECTORS.band)).filter(isElement);
    if (bands.length === 0) return [];
    const parent = bands[0]!.parentElement;
    return bands.filter((band) => band.parentElement === parent);
  };

  const slugOf = (band: HTMLElement): string =>
    (band.getAttribute(SERIES_GROUP_ATTR) ?? '').trim();

  const nameOf = (band: HTMLElement): string =>
    band.querySelector(SELECTORS.bandName)?.textContent?.trim() || slugOf(band);

  const gripsOf = (): HTMLElement[] =>
    Array.from(scope.querySelectorAll(SELECTORS.grip)).filter(
      (element): element is HTMLElement => isElement(element) && Boolean(element.closest(SELECTORS.band))
    );

  const currentOrder = (): string[] =>
    seriesBands().map(slugOf).filter((slug) => slug.length > 0);

  const isDirty = (): boolean =>
    computeAdminContentSeriesOrderDirty({ baseline, current: currentOrder() }).dirty;

  const updateGripLabels = (): void => {
    const bands = seriesBands();
    const total = bands.length;
    bands.forEach((band, index) => {
      const slug = slugOf(band);
      const grip = band.querySelector<HTMLElement>(SELECTORS.grip);
      if (!grip || !slug) return;
      grip.setAttribute('aria-label', getAdminContentSeriesOrderGripLabel({
        name: nameOf(band),
        index: index + 1,
        total
      }));
      grip.setAttribute('data-admin-series-order-position', String(index + 1));
      grip.setAttribute('data-admin-series-order-total', String(total));
    });
  };

  /** 按 slug 次序重排系列条（只移动 DOM，不写盘）；`series` 里没有的条按现有相对次序补到末尾。 */
  const applyOrderToBands = (series: readonly string[]): void => {
    const bands = seriesBands();
    if (bands.length === 0) return;
    const parent = bands[0]!.parentElement;
    if (!parent) return;

    const remaining = new Map<string, HTMLElement>();
    for (const band of bands) remaining.set(slugOf(band), band);

    const ordered: HTMLElement[] = [];
    for (const slug of series) {
      const band = remaining.get(slug);
      if (!band) continue;
      ordered.push(band);
      remaining.delete(slug);
    }
    for (const band of bands) {
      const slug = slugOf(band);
      if (!remaining.has(slug)) continue;
      ordered.push(band);
      remaining.delete(slug);
    }

    const marker = doc.createComment('admin-series-order');
    parent.insertBefore(marker, bands[0]!);
    for (const band of ordered) parent.insertBefore(band, marker);
    marker.remove();
    updateGripLabels();
  };

  const createGrip = (): HTMLElement | null => {
    const templateSource = gripTemplate?.content?.firstElementChild;
    if (templateSource) {
      const clone = templateSource.cloneNode(true);
      return isElement(clone) ? clone : null;
    }
    // 兜底：组件模板缺失时仍然可拖（不依赖图标）。
    const fallback = doc.createElement('span');
    fallback.className = 'admin-series-order-grip';
    fallback.setAttribute('role', 'button');
    fallback.setAttribute('tabindex', '0');
    fallback.setAttribute('data-admin-series-order-handle', '');
    fallback.setAttribute('aria-describedby', 'admin-series-order-instructions');
    return fallback;
  };

  const mountGrips = (): void => {
    for (const band of seriesBands()) {
      if (!slugOf(band)) continue;
      if (band.querySelector(SELECTORS.grip)) continue;
      const grip = createGrip();
      if (!grip) continue;
      grip.setAttribute('title', ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.gripTitle);
      // 插进组头标题簇的第一个位置（不是 summary 的第一个子节点）：
      // summary 是 `justify-content: space-between` 的两列布局，插成第三个直接子节点会把
      // 标题挤到中间；标题簇本身是 flex，把手作为它的首项才与「内容系列 名称 标识」同行。
      const summary = band.querySelector(SELECTORS.bandSummary);
      const titleCluster = summary?.querySelector(SELECTORS.bandTitle) ?? null;
      if (titleCluster) titleCluster.insertBefore(grip, titleCluster.firstChild);
      else if (summary) summary.insertBefore(grip, summary.firstChild);
      else band.insertBefore(grip, band.firstChild);
      band.classList.add(SERIES_GROUP_CLASS);
    }
    updateGripLabels();
  };

  const clearLifted = (): void => {
    if (liftedBand) {
      liftedBand.removeAttribute(LIFTED_ATTR);
      const grip = liftedBand.querySelector<HTMLElement>(SELECTORS.grip);
      if (grip) grip.removeAttribute(LIFTED_ATTR);
    }
    liftedBand = null;
  };

  const unmountGrips = (): void => {
    for (const grip of gripsOf()) grip.remove();
    for (const band of seriesBands()) {
      band.classList.remove(SERIES_GROUP_CLASS);
      band.removeAttribute(LIFTED_ATTR);
      band.removeAttribute(DRAGGING_ATTR);
    }
    clearLifted();
  };

  const refresh = (): void => {
    const bands = seriesBands();
    const total = bands.length;
    const dirty = computeAdminContentSeriesOrderDirty({ baseline, current: currentOrder() });
    controls.setAttribute(MODE_ATTR, enabled ? 'on' : 'off');
    controls.setAttribute(BUSY_ATTR, busy ? 'true' : 'false');
    if (toggle) {
      toggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      setText(toggle, enabled
        ? ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.toggleActive
        : ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.toggle);
      const canToggle = ready && !busy && (total >= 2 || enabled);
      toggle.toggleAttribute('disabled', !canToggle);
    }
    if (hintElement) hintElement.hidden = !enabled;
    if (countElement) {
      setText(
        countElement,
        enabled
          ? (dirty.dirty
            ? ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.dirty(dirty.movedCount)
            : ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.clean)
          : ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.counting(total)
      );
    }
    const actionsDisabled = !enabled || busy || !dirty.dirty;
    if (undoButton) undoButton.disabled = actionsDisabled;
    if (saveButton) saveButton.disabled = actionsDisabled;
  };

  const renderIssues = (issues: readonly string[]): void => {
    if (!issuesElement) return;
    issuesElement.replaceChildren();
    for (const message of issues) {
      const item = doc.createElement('li');
      item.textContent = message;
      issuesElement.append(item);
    }
    issuesElement.hidden = issues.length === 0;
    issuesElement.setAttribute('aria-label', ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.issuesTitle);
  };

  const setEnabled = (next: boolean, { announceChange = true }: { announceChange?: boolean } = {}): void => {
    if (!ready || busy || next === enabled) return;
    if (next) {
      if (seriesBands().length < 2) return;
      baseline = currentOrder();
      enabled = true;
      mountGrips();
      storage?.setItem(MODE_STORAGE_KEY, '1');
      refresh();
      if (announceChange) announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.enter(baseline.length));
      return;
    }

    // 退出时丢弃未保存的改动：DOM 回到基线，避免「开关关了但列表还是脏的」。
    const wasDirty = isDirty();
    enabled = false;
    if (wasDirty) applyOrderToBands(baseline);
    unmountGrips();
    storage?.setItem(MODE_STORAGE_KEY, '0');
    hideStatus();
    refresh();
    if (announceChange) {
      announce(wasDirty
        ? ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.exitDirty
        : ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.exit);
    }
  };

  const moveBand = (band: HTMLElement, to: number): void => {
    const bands = seriesBands();
    const from = bands.indexOf(band);
    if (from < 0) return;
    const order = bands.map(slugOf);
    const next = moveAdminContentSeriesOrderItem(order, from, to);
    if (isSameSlugList(order, next)) return;
    applyOrderToBands(next);
    const grip = band.querySelector<HTMLElement>(SELECTORS.grip);
    grip?.focus?.();
    refresh();
  };

  const cancelDrag = (): void => {
    if (!pendingPointer) return;
    const { band, snapshot, grip, pointerId } = pendingPointer;
    band.removeAttribute(DRAGGING_ATTR);
    band.removeAttribute(LIFTED_ATTR);
    try {
      if (pointerId !== undefined) grip.releasePointerCapture?.(pointerId);
    } catch {
      // 指针捕获是增强项：jsdom / 老浏览器没有实现，忽略。
    }
    pendingPointer = null;
    applyOrderToBands(snapshot);
    refresh();
    announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.cancel);
  };

  const finishDrag = (): void => {
    if (!pendingPointer) return;
    const { band, dragging, grip, pointerId } = pendingPointer;
    try {
      if (pointerId !== undefined) grip.releasePointerCapture?.(pointerId);
    } catch {
      // 同上：没有指针捕获实现时忽略。
    }
    pendingPointer = null;
    band.removeAttribute(DRAGGING_ATTR);
    band.removeAttribute(LIFTED_ATTR);
    if (!dragging) {
      refresh();
      return;
    }
    const bands = seriesBands();
    const index = bands.indexOf(band);
    refresh();
    announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.dropped(index + 1, bands.length));
  };

  const readJsonPayload = async (response: Response): Promise<AdminSeriesOrderResponsePayload> => {
    try {
      const text = await response.text();
      const parsed = JSON.parse(text) as unknown;
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };

  const handleConflict = (payload: AdminSeriesOrderResponsePayload): void => {
    const conflict = isRecord(payload.conflict) ? payload.conflict : null;
    const nextRevision = conflict && typeof conflict.revision === 'string' ? conflict.revision : '';
    const nextSeries = conflict ? readStringList(conflict.series) : null;
    const nextIssues = conflict ? readStringList(conflict.issues) : null;
    if (nextRevision) {
      revision = nextRevision;
      controls.setAttribute(REVISION_ATTR, revision);
    }
    if (nextIssues) renderIssues(nextIssues);

    const sameSeriesSet = nextSeries !== null && isSameSlugSet(nextSeries, currentOrder());
    if (sameSeriesSet && nextSeries) {
      // 只有次序不同：直接载入权威次序、重标基线，作者可以继续调整。
      baseline = nextSeries.slice();
      applyOrderToBands(baseline);
      setStatus(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.conflict, 'error');
      announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.conflict);
    } else {
      // 系列有增删（页面已过期）：不伪造基线，只更新 revision，明确要求刷新。
      baseline = [];
      setStatus(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.conflictStale, 'error');
      announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.conflictStale);
    }
    refresh();
  };

  const save = async (): Promise<void> => {
    if (!ready || !enabled || busy) return;
    const series = currentOrder();
    if (series.length < 2) return;
    if (!isDirty()) return;
    busy = true;
    refresh();
    setStatus(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.saving, 'loading');
    announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.saving);

    const requestBody = buildAdminContentSeriesOrderSaveRequest({ revision, series });
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(requestBody),
        credentials: 'same-origin'
      });
      const payload = await readJsonPayload(response);

      if (response.status === 409) {
        handleConflict(payload);
        return;
      }

      const result = isRecord(payload.result) ? payload.result : null;
      const nextRevision = result && typeof result.revision === 'string' ? result.revision : '';
      const nextSeries = result ? readStringList(result.series) : null;
      const resultIssues = result ? readStringList(result.issues) : null;
      if (!response.ok || payload.ok !== true || !nextRevision || !nextSeries || nextSeries.length === 0) {
        const message = readErrorMessages(payload)
          || (response.ok ? '服务端返回的数据不完整' : `服务端返回 ${response.status}`);
        setStatus(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.failure(message), 'error');
        announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.failure(message));
        return;
      }

      revision = nextRevision;
      controls.setAttribute(REVISION_ATTR, revision);
      baseline = nextSeries.slice();
      applyOrderToBands(baseline);
      if (resultIssues) renderIssues(resultIssues);
      setStatus(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.saved, 'success', 8000);
      announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.saved);
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : '网络错误';
      setStatus(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.failure(message), 'error');
      announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.failure(message));
    } finally {
      busy = false;
      refresh();
    }
  };

  const undo = (): void => {
    if (!ready || !enabled || busy) return;
    applyOrderToBands(baseline);
    clearLifted();
    hideStatus();
    refresh();
    announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.undone);
  };

  const moveLiftedBand = (action: 'move-up' | 'move-down' | 'move-first' | 'move-last'): void => {
    if (!liftedBand) return;
    const bands = seriesBands();
    const from = bands.indexOf(liftedBand);
    if (from < 0) return;
    const to = action === 'move-up'
      ? from - 1
      : action === 'move-down'
        ? from + 1
        : action === 'move-first'
          ? 0
          : bands.length - 1;
    moveBand(liftedBand, to);
    const nextIndex = seriesBands().indexOf(liftedBand);
    announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.moved(nextIndex + 1, seriesBands().length));
  };

  /* ---- 事件处理 ---- */

  const findGrip = (target: EventTarget | null): HTMLElement | null => {
    if (!isElement(target)) return null;
    const grip = target.closest(SELECTORS.grip);
    return isElement(grip) ? grip : null;
  };

  const onControlsClick = (event: Event): void => {
    const target = event.target;
    if (!isElement(target)) return;
    if (target.closest(SELECTORS.toggle)) {
      setEnabled(!enabled);
      return;
    }
    if (target.closest(SELECTORS.save)) {
      void save();
      return;
    }
    if (target.closest(SELECTORS.undo)) undo();
  };

  const onPointerDown = (event: Event): void => {
    if (!enabled || busy) return;
    const pointerEvent = event as PointerEvent;
    const grip = findGrip(pointerEvent.target);
    if (!grip) return;
    if (typeof pointerEvent.button === 'number' && pointerEvent.button !== 0) return;
    if (pointerEvent.isPrimary === false) return;
    const band = grip.closest(SELECTORS.band);
    if (!isElement(band)) return;
    pointerEvent.preventDefault();
    grip.focus?.();
    const pointerId = typeof pointerEvent.pointerId === 'number' ? pointerEvent.pointerId : undefined;
    try {
      if (pointerId !== undefined) grip.setPointerCapture?.(pointerId);
    } catch {
      // 指针捕获是增强项：没有实现时拖拽仍然可用（move / up 监听在 document 上）。
    }
    pendingPointer = {
      grip,
      band,
      pointerId,
      pointerType: pointerEvent.pointerType || 'mouse',
      startX: pointerEvent.clientX,
      startY: pointerEvent.clientY,
      snapshot: currentOrder(),
      dragging: false
    };
  };

  const onPointerMove = (event: Event): void => {
    if (!pendingPointer || !enabled) return;
    const pointerEvent = event as PointerEvent;
    if (
      pendingPointer.pointerId !== undefined
      && typeof pointerEvent.pointerId === 'number'
      && pointerEvent.pointerId !== pendingPointer.pointerId
    ) {
      return;
    }
    const deltaX = pointerEvent.clientX - pendingPointer.startX;
    const deltaY = pointerEvent.clientY - pendingPointer.startY;
    if (!pendingPointer.dragging) {
      if (Math.hypot(deltaX, deltaY) < getDragThreshold(pendingPointer.pointerType)) return;
      pendingPointer.dragging = true;
      pendingPointer.band.setAttribute(DRAGGING_ATTR, 'true');
      pendingPointer.band.setAttribute(LIFTED_ATTR, 'true');
    }
    pointerEvent.preventDefault();
    const band = pendingPointer.band;
    const siblingBands = seriesBands().filter((candidate) => candidate !== band);
    const parent = band.parentElement;
    if (!parent) return;
    let anchor: HTMLElement | null = null;
    for (const sibling of siblingBands) {
      const rect = sibling.getBoundingClientRect();
      if (pointerEvent.clientY < rect.top + rect.height / 2) {
        anchor = sibling;
        break;
      }
    }
    if (anchor) {
      if (anchor.previousElementSibling !== band) parent.insertBefore(band, anchor);
      return;
    }
    const last = siblingBands[siblingBands.length - 1] ?? null;
    if (last && last.nextElementSibling !== band) {
      parent.insertBefore(band, last.nextElementSibling);
    }
  };

  const onPointerUp = (event: Event): void => {
    if (!pendingPointer) return;
    const pointerEvent = event as PointerEvent;
    if (
      pendingPointer.pointerId !== undefined
      && typeof pointerEvent.pointerId === 'number'
      && pointerEvent.pointerId !== pendingPointer.pointerId
    ) {
      return;
    }
    finishDrag();
  };

  const onPointerCancel = (): void => {
    cancelDrag();
  };

  const onKeyDown = (event: Event): void => {
    const keyboardEvent = event as KeyboardEvent;
    if (!enabled || busy) {
      if (pendingPointer) cancelDrag();
      return;
    }
    if ((keyboardEvent.key === 'Escape' || keyboardEvent.key === 'Esc') && pendingPointer) {
      keyboardEvent.preventDefault();
      cancelDrag();
      return;
    }
    const grip = findGrip(keyboardEvent.target);
    if (!grip) return;
    const band = grip.closest(SELECTORS.band);
    if (!isElement(band)) return;

    const bands = seriesBands();
    const index = bands.indexOf(band);
    const isLifted = liftedBand === band;
    const action = resolveAdminContentSeriesOrderKeyAction({
      key: keyboardEvent.key,
      isLifted,
      atStart: index <= 0,
      atEnd: index >= bands.length - 1
    });
    if (!action) return;
    keyboardEvent.preventDefault();

    if (action === 'lift') {
      liftedBand = band;
      liftSnapshot = currentOrder();
      band.setAttribute(LIFTED_ATTR, 'true');
      grip.setAttribute(LIFTED_ATTR, 'true');
      announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.lifted(nameOf(band), index + 1, bands.length));
      return;
    }

    if (action === 'drop') {
      const currentIndex = seriesBands().indexOf(band);
      clearLifted();
      refresh();
      announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.dropped(currentIndex + 1, bands.length));
      return;
    }

    if (action === 'cancel') {
      const draftSnapshot = liftSnapshot;
      clearLifted();
      applyOrderToBands(draftSnapshot);
      refresh();
      announce(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.cancel);
      return;
    }

    moveLiftedBand(action);
  };

  const onVisibilityChange = (): void => {
    if (doc.visibilityState === 'hidden' && pendingPointer) cancelDrag();
  };

  controls.addEventListener('click', onControlsClick);
  // 把手在系列条里（不在控件根内），pointerdown 必须挂在 document 上做事件委托。
  doc.addEventListener('pointerdown', onPointerDown);
  doc.addEventListener('pointermove', onPointerMove);
  doc.addEventListener('pointerup', onPointerUp);
  doc.addEventListener('pointercancel', onPointerCancel);
  doc.addEventListener('keydown', onKeyDown);
  doc.addEventListener('visibilitychange', onVisibilityChange);
  win?.addEventListener('blur', onPointerCancel);

  /* ---- 初始化 ---- */

  if (issuesElement) {
    issuesElement.setAttribute('aria-label', ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.issuesTitle);
    if (issuesElement.children.length === 0) issuesElement.hidden = true;
  }
  refresh();
  if (!ready) {
    setStatus(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.notReady, 'error');
  } else if (seriesBands().length < 2) {
    setStatus(ADMIN_CONTENT_SERIES_ORDER_CONTROLS_COPY.singleSeries, 'idle');
  } else if (storage?.getItem(MODE_STORAGE_KEY) === '1') {
    setEnabled(true, { announceChange: false });
  }

  return () => {
    controls.removeEventListener('click', onControlsClick);
    doc.removeEventListener('pointerdown', onPointerDown);
    doc.removeEventListener('pointermove', onPointerMove);
    doc.removeEventListener('pointerup', onPointerUp);
    doc.removeEventListener('pointercancel', onPointerCancel);
    doc.removeEventListener('keydown', onKeyDown);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    win?.removeEventListener('blur', onPointerCancel);
    clearStatusTimer();
    unmountGrips();
    pendingPointer = null;
    clearLifted();
    controls.setAttribute(MODE_ATTR, 'off');
    controls.removeAttribute(BUSY_ATTR);
    hideStatus();
  };
};

const CLEANUP_KEY = '__astroWhonoAdminSeriesOrderCleanup';
type WindowWithSeriesOrderCleanup = Window & { [CLEANUP_KEY]?: () => void };

const bootstrap = (): void => {
  const win = window as WindowWithSeriesOrderCleanup;
  win[CLEANUP_KEY]?.();
  win[CLEANUP_KEY] = initAdminContentSeriesOrder();
};

/** 供组件 `<script>` 调用的入口：先解绑上一次（Astro 页面重放 / HMR），再初始化。 */
export const bootstrapAdminSeriesOrder = (): void => {
  bootstrap();
};

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
}
