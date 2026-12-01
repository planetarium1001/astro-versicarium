/**
 * 普通列表的置顶区：把 `_order.json` 的置顶单元**移动**到列表顶部的「置顶」分区。
 *
 * 从 `order-mode.ts` 的巨型闭包里拆出「列表页置顶布局」这一层：
 * - 每个展示单元恰好一枚置顶控件（版本组的控件必须在 `<details>` 之外，ac-30 / ac-31）；
 * - 行级置顶强调与行内 chip（ac-28 / ac-32）；
 * - 置顶区 subhead、失效置顶键提示（ac-35）、分区计数重算；
 * - 全部动作用最小移动，保留滚动位置与焦点（保存后不抖）。
 *
 * `_order.json` 的写盘在 `order-mode-save.ts`：这里只读快照并落 DOM。导入不产生副作用。
 */

import { ORDER_ATTRS, ORDER_SELECTORS, isElement, setText } from './order-mode-dom';
import { readAdminContentOrderState } from './order-mode-status';
import type { AdminContentOrderState } from './order-mode-status';
import type { createOrderModeEnvironment } from './order-mode-session';
import type { createOrderModeMotion } from './order-mode-motion';

type OrderModeEnv = NonNullable<ReturnType<typeof createOrderModeEnvironment>>;
type OrderModeMotion = ReturnType<typeof createOrderModeMotion>;

const {
  ORDER_LIST_SELECTOR,
  ORDER_PINNED_COUNT_ATTR,
  ORDER_PINNED_ROW_ATTR,
  ORDER_PINNED_SECTION_ATTR,
  ORDER_PINNED_SECTION_VALUE,
  ORDER_PIN_ISSUE_ATTR,
  ORDER_PIN_LABEL_ATTR,
  ORDER_PIN_ORIGIN_ATTR,
  ORDER_SERIES_PIN_ATTR,
  ORDER_SUBHEAD_ATTR,
  ORDER_SUBHEAD_COUNT_BASE_ATTR,
  ORDER_UNPIN_ALL_ATTR,
  ORDER_VERSION_GROUP_ATTR,
  ORDER_VERSION_GROUP_KEY_PREFIX
} = ORDER_ATTRS;

/** 当前列表排序态（SSR 写在列表根节点上）：`manual` / `recent` / `title`。 */
const CONTENT_SORT_ATTR = 'data-admin-content-sort';
const CONTENT_SORT_MANUAL = 'manual';
/** 非 manual 排序时置顶控件被锁定的标记（控件自身 + 根节点各一份，便于断言与 HMR 解锁）。 */
const PIN_SORT_LOCKED_ATTR = 'data-admin-pin-sort-locked';
/** 排序锁定提示的标记：可见文案挂在列表上方，别让用户以为控件坏了。 */
const PIN_SORT_HINT_ATTR = 'data-admin-pin-sort-hint';
const PIN_SORT_LOCK_TITLE = '先切回「默认顺序」再置顶';
const PIN_SORT_LOCK_HINT = '当前按标题 / 发布日期排序，置顶暂不可用；切回「默认顺序」后可调整置顶。';

/**
 * 建立列表页置顶布局。
 *
 * @param env 环境（根 / 文档 / 窗口 / `isListPinMode`）。
 * @param motion 视口保持（重排后恢复滚动与焦点）。
 */
export const createOrderModePin = (env: OrderModeEnv, motion: OrderModeMotion) => {
  const { root, doc, win, isListPinMode } = env;
  const { preserveViewport } = motion;
  /** 与拆分前的局部函数同名：只读 `_order.json` 快照，不写盘。 */
  const readJsonState = readAdminContentOrderState;
  /**
   * 普通列表的排序锁定：`?sort=title|recent` 时服务端已排好序，置顶同步（按 `pinned + order`
   * 名次整体重排）不能插手，否则浏览器里的顺序会被还原成 `sort=manual`，排序控件形同虚设。
   * 缺属性（旧 SSR / HMR 快照）按 manual 处理，保持置顶行为不变。
   */
  const contentSort = (root.getAttribute(CONTENT_SORT_ATTR) ?? '').trim() || CONTENT_SORT_MANUAL;
  const isSortLocked = isListPinMode && contentSort !== CONTENT_SORT_MANUAL;

  /* ---- 置顶区与展示单元控件（ac-30 / ac-31 / ac-32 / ac-34 / ac-35） ----
     列表页的置顶不是「另一个页面」：`_order.json` 的每个键就是一个展示单元，置顶单元
     被**移动**（不是再渲染一份）到列表顶部的「置顶」分区下——重渲染会让同一行出现第 2 次，
     直接把「21 行 → 14 行」的去重复成果还回去。
     全部动作都只碰 DOM，不加 `data-admin-order-unit`（`applyServerState` 会按 `_order.json`
     静默重排 unit 并记成基线，加错属性会让保存按钮静默失效）。 */

  /**
   * 普通列表（非排序模式、非单系列视图）：行内置顶开关与置顶区只在这里存在。
   *
   * ac-10：判据**不能**是「页面上有没有系列 unit」——列表里的每个系列折叠带都是系列 unit，
   * 用它当门会让「列表里出现系列」直接关掉整套置顶（实测 `[data-admin-pinned-section]` 1→0、
   * `[data-admin-unpin-all]` 1→0、`[data-admin-content-pinned]` 3→0）。见 {@link isSeriesViewMode}。
   */

  /** 版本组组名（`<summary>` 里的 `__name`）：整组控件的可访问名用它，而不是第一个成员的标题。 */
  const groupHeadingOf = (group: HTMLElement): string =>
    group.querySelector('[class*="admin-content-series-head__name"]')?.textContent?.trim() ?? '';

  /**
   * 展示单元定位：`_order.json` 的键 → 列表顶层的 `<li>`（DOM 移动的对象就是它）。
   * - `versionGroup:<x>`：版本组外壳 `<li>`（整组 + 成员 `<details>` 一起走，仍是同一个实例）；
   * - `slug:<y>`：那一篇文章行（`.admin-content-item`）。
   */
  const listPinUnits = (): Map<string, HTMLElement> => {
    const map = new Map<string, HTMLElement>();
    for (const group of Array.from(root.querySelectorAll<HTMLElement>(`[${ORDER_VERSION_GROUP_ATTR}]`))) {
      const name = group.getAttribute(ORDER_VERSION_GROUP_ATTR)?.trim() ?? '';
      if (!name) continue;
      if (!group.parentElement?.matches(ORDER_LIST_SELECTOR)) continue;
      map.set(`${ORDER_VERSION_GROUP_KEY_PREFIX}${name}`, group);
    }
    for (const button of Array.from(root.querySelectorAll<HTMLElement>(ORDER_SELECTORS.pin))) {
      const key = button.getAttribute('data-order-key')?.trim() ?? '';
      if (!key || map.has(key)) continue;
      const row = button.closest<HTMLElement>('.admin-content-item');
      if (row?.parentElement?.matches(ORDER_LIST_SELECTOR)) map.set(key, row);
    }
    return map;
  };

  const directChildWithAttr = (parent: Element, attr: string): HTMLElement | null => {
    for (const child of Array.from(parent.children)) {
      if (child.hasAttribute(attr)) return child as HTMLElement;
    }
    return null;
  };

  const unitKeyOfElement = (unit: HTMLElement): string => {
    const group = unit.getAttribute(ORDER_VERSION_GROUP_ATTR)?.trim() ?? '';
    if (group && !unit.matches('.admin-content-item')) return `${ORDER_VERSION_GROUP_KEY_PREFIX}${group}`;
    const button = unit.querySelector(ORDER_SELECTORS.pin);
    return button?.getAttribute('data-order-key')?.trim() ?? '';
  };

  /**
   * 单元的原分区（`standalone` / `series` / `version-group`…）：只在第一次同步时从 DOM 上读一次并记住。
   * 之后单元可能已经被搬到置顶区（甚至搬回来），从当前兄弟节点反推会得到错的答案。
   */
  const pinOriginOf = (unit: HTMLElement): string => {
    const recorded = unit.getAttribute(ORDER_PIN_ORIGIN_ATTR);
    if (recorded !== null) return recorded;
    let node: Element | null = unit.previousElementSibling;
    while (node) {
      const kind = node.getAttribute(ORDER_SUBHEAD_ATTR)?.trim() ?? '';
      if (kind && kind !== ORDER_PINNED_SECTION_VALUE) {
        unit.setAttribute(ORDER_PIN_ORIGIN_ATTR, kind);
        return kind;
      }
      node = node.previousElementSibling;
    }
    unit.setAttribute(ORDER_PIN_ORIGIN_ATTR, '');
    return '';
  };

  /** 最小移动重排：已就位的节点一个 DOM 写都不做（保存后不抖、焦点不丢）。 */
  const applyMinimalOrder = (container: Element, ordered: readonly Element[]): void => {
    let cursor: Element | null = container.firstElementChild;
    for (const node of ordered) {
      if (node === cursor) {
        cursor = cursor.nextElementSibling;
        continue;
      }
      container.insertBefore(node, cursor);
    }
  };

  /**
   * 分区计数跟着单元移动走：置顶单元被搬到置顶区后，「独立文章 · 10 篇」下面只剩 9 行。
   * 只在 SSR 原始数字上减一次（记在 subhead 上），分页截断的口径不受影响。
   */
  const syncSectionCounts = (
    list: Element,
    units: Map<string, HTMLElement>,
    pinned: ReadonlySet<string>
  ): void => {
    const movedOut = new Map<string, number>();
    for (const [key, unit] of units) {
      if (unit.parentElement !== list || !pinned.has(key)) continue;
      const kind = pinOriginOf(unit);
      if (!kind) continue;
      movedOut.set(kind, (movedOut.get(kind) ?? 0) + 1);
    }
    for (const child of Array.from(list.children) as HTMLElement[]) {
      const kind = child.getAttribute(ORDER_SUBHEAD_ATTR)?.trim() ?? '';
      if (!kind || kind === ORDER_PINNED_SECTION_VALUE) continue;
      const count = child.querySelector('.admin-content-list-subhead__count');
      if (!(count instanceof HTMLElement)) continue;
      if (!child.hasAttribute(ORDER_SUBHEAD_COUNT_BASE_ATTR)) {
        const base = /\d+/u.exec(count.textContent ?? '');
        if (!base) continue;
        child.setAttribute(ORDER_SUBHEAD_COUNT_BASE_ATTR, base[0]);
      }
      const base = Number.parseInt(child.getAttribute(ORDER_SUBHEAD_COUNT_BASE_ATTR) ?? '', 10);
      if (!Number.isFinite(base)) continue;
      const next = Math.max(0, base - (movedOut.get(kind) ?? 0));
      setText(count, (count.textContent ?? '').replace(/\d+/u, String(next)));
    }
  };

  const pinnedSectionOf = (list: Element): HTMLElement | null =>
    directChildWithAttr(list, ORDER_PINNED_SECTION_ATTR);

  const ensureSeriesPinHost = (group: HTMLElement): HTMLElement => {
    const existing = directChildWithAttr(group, ORDER_SERIES_PIN_ATTR);
    if (existing) return existing;
    const host = doc!.createElement('div');
    host.className = 'admin-content-series-pin';
    host.setAttribute(ORDER_SERIES_PIN_ATTR, '');
    const label = doc!.createElement('span');
    label.className = 'admin-content-series-pin__label';
    label.setAttribute(ORDER_PIN_LABEL_ATTR, '');
    label.textContent = '置顶';
    host.appendChild(label);
    // 控件行必须落在 `</details>` 之后：留在折叠壳里时 rect 恒为 0×0（ac-31）。
    group.appendChild(host);
    return host;
  };

  /** 控件的可访问名 / 标题 / 可见文字：整组控件用组名，行内控件用文章标题。 */
  const setPinButtonCopy = (button: HTMLElement, title: string): void => {
    const isPinned = button.getAttribute('aria-pressed') === 'true';
    const action = isPinned ? '取消置顶' : '置顶';
    if (title) button.setAttribute('data-order-title', title);
    const name = title || button.getAttribute('data-order-title') || '';
    button.setAttribute('aria-label', `${action} ${name}`.trim());
    button.setAttribute('title', isPinned ? '取消置顶，按日期插回' : '置顶到列表最前');
    const srOnly = button.querySelector('.admin-sr-only');
    if (srOnly instanceof HTMLElement) setText(srOnly, action);
    const host = button.closest(`[${ORDER_SERIES_PIN_ATTR}]`);
    const label = host?.querySelector(`[${ORDER_PIN_LABEL_ATTR}]`);
    if (label instanceof HTMLElement) label.textContent = action;
  };

  /**
   * 一个展示单元恰好一枚置顶控件（ac-30）+ 控件不在 `<details>` 内（ac-31）。
   * 版本组改前是「1 个键 2 枚按钮、且 2 枚都在折叠壳里（rect 0×0）」：这里把第一枚移到组外壳
   * `<li>` 里、删掉同键的其余几枚，并把可访问名换成组名。
   */
  const syncUnitPinControls = (): void => {
    if (!isListPinMode || isSortLocked) return;
    for (const group of Array.from(root.querySelectorAll<HTMLElement>(`[${ORDER_VERSION_GROUP_ATTR}]`))) {
      const details = group.querySelector('details');
      if (!details) continue;
      const buttons = Array.from(details.querySelectorAll<HTMLElement>(ORDER_SELECTORS.pin));
      const [primary, ...duplicates] = buttons;
      if (!primary) continue;
      for (const duplicate of duplicates) duplicate.remove();
      const host = ensureSeriesPinHost(group);
      // 控件排在文字之前（图标 + 「整组置顶」读起来是一个按钮）。
      if (primary.parentElement !== host) host.insertBefore(primary, host.firstElementChild);
      setPinButtonCopy(primary, groupHeadingOf(group));
    }
  };

  /** 行级置顶视觉标记 + 行内「置顶」chip：按 `_order.json` 的 pinned 段逐行同步（ac-28 / ac-32）。 */
  const syncPinRows = (): void => {
    if (!isListPinMode || isSortLocked) return;
    const state = readJsonState(root);
    const pinned = new Set(state?.pinned ?? []);
    const groupKeyOf = (row: HTMLElement): string => {
      const group = row.closest(`[${ORDER_VERSION_GROUP_ATTR}]`);
      const name = group?.getAttribute(ORDER_VERSION_GROUP_ATTR)?.trim() ?? '';
      return name ? `${ORDER_VERSION_GROUP_KEY_PREFIX}${name}` : '';
    };
    const pinKeyOfRow = (row: HTMLElement): string => {
      const button = row.querySelector(ORDER_SELECTORS.pin)
        ?? row.closest(`[${ORDER_VERSION_GROUP_ATTR}]`)?.querySelector(ORDER_SELECTORS.pin);
      return button?.getAttribute('data-order-key')?.trim() || groupKeyOf(row);
    };
    for (const row of Array.from(root.querySelectorAll<HTMLElement>(ORDER_SELECTORS.row))) {
      const key = pinKeyOfRow(row);
      if (!key) continue;
      const isPinned = pinned.has(key);
      if (isPinned) row.setAttribute(ORDER_PINNED_ROW_ATTR, 'true');
      else row.removeAttribute(ORDER_PINNED_ROW_ATTR);
      const chip = row.querySelector(ORDER_SELECTORS.pinBadge);
      if (chip instanceof HTMLElement) chip.hidden = !isPinned;
    }
    // 版本组外壳也参与行级强调（置顶的是整组，组头必须看得出来）。
    for (const group of Array.from(root.querySelectorAll<HTMLElement>(`[${ORDER_VERSION_GROUP_ATTR}]`))) {
      const name = group.getAttribute(ORDER_VERSION_GROUP_ATTR)?.trim() ?? '';
      if (!name) continue;
      if (pinned.has(`${ORDER_VERSION_GROUP_KEY_PREFIX}${name}`)) {
        group.setAttribute(ORDER_PINNED_ROW_ATTR, 'true');
      } else {
        group.removeAttribute(ORDER_PINNED_ROW_ATTR);
      }
    }
    // 整组控件的可见文字 / 图标状态跟随 pinned（图标填充由 CSS 的 [aria-pressed] 规则负责）。
    for (const button of Array.from(root.querySelectorAll<HTMLElement>(`[${ORDER_SERIES_PIN_ATTR}] ${ORDER_SELECTORS.pin}`))) {
      const key = button.getAttribute('data-order-key')?.trim() ?? '';
      const isPinned = pinned.has(key);
      button.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
      button.setAttribute('data-pinned', isPinned ? 'true' : 'false');
      const host = button.closest(`[${ORDER_SERIES_PIN_ATTR}]`);
      setPinButtonCopy(button, host?.closest(`[${ORDER_VERSION_GROUP_ATTR}]`)
        ? groupHeadingOf(host!.closest(`[${ORDER_VERSION_GROUP_ATTR}]`) as HTMLElement)
        : '');
    }
  };

  const createPinnedSection = (): HTMLElement => {
    const section = doc!.createElement('li');
    section.className = 'admin-content-list-subhead admin-content-list-subhead--pinned';
    section.setAttribute('data-admin-content-subhead', ORDER_PINNED_SECTION_VALUE);
    section.setAttribute(ORDER_PINNED_SECTION_ATTR, '');

    const label = doc!.createElement('span');
    label.className = 'admin-content-list-subhead__label';
    label.textContent = '置顶';

    const issue = doc!.createElement('span');
    issue.className = 'admin-content-list-subhead__hint admin-content-pinned-issue';
    issue.setAttribute(ORDER_PIN_ISSUE_ATTR, '');
    issue.hidden = true;

    const count = doc!.createElement('span');
    count.className = 'admin-content-list-subhead__count';
    count.setAttribute(ORDER_PINNED_COUNT_ATTR, '');
    count.textContent = '· 0 篇';

    const unpinAll = doc!.createElement('button');
    unpinAll.type = 'button';
    unpinAll.className = 'admin-btn admin-btn--ghost admin-btn--compact admin-content-unpin-all';
    unpinAll.setAttribute(ORDER_UNPIN_ALL_ATTR, '');
    unpinAll.textContent = '全部取消置顶';

    section.append(label, issue, count, unpinAll);
    return section;
  };

  const syncPinnedSectionCopy = (
    section: HTMLElement,
    count: number,
    issues: readonly string[]
  ): void => {
    const countElement = section.querySelector<HTMLElement>(`[${ORDER_PINNED_COUNT_ATTR}]`);
    if (countElement) setText(countElement, `· ${count} 篇`);
    const issueElement = section.querySelector<HTMLElement>(`[${ORDER_PIN_ISSUE_ATTR}]`);
    if (issueElement instanceof HTMLElement) {
      const message = issues.length > 0
        ? `${issues.length} 条置顶指向的条目已不存在（${issues.join('、')}）`
        : '';
      setText(issueElement, message);
      issueElement.hidden = message.length === 0;
      if (message) issueElement.setAttribute('title', issues.join('、'));
      else issueElement.removeAttribute('title');
    }
    const unpinAll = section.querySelector<HTMLElement>(`[${ORDER_UNPIN_ALL_ATTR}]`);
    if (unpinAll instanceof HTMLElement) unpinAll.hidden = count === 0;
  };

  /**
   * 失效置顶键（ac-35）：SSR 写进 `data-admin-order-state.issues` 的是**权威口径**
   * （`readAdminContentOrderState().issues.unknownKeys`，元素是 `_order.json` 的原始键，
   * 如 `versionGroup:gone` / `slug:2026-01-01-deleted`）。
   * `pinned` 本身已被自愈过滤成「只剩现存键」，所以客户端无法反推失效键，只能消费这个字段。
   *
   * 旧快照（没有 `issues` 字段）才兜底「pinned 键在 DOM 里找不到单元」，且只在整个集合都在
   * 这一页上时启用：筛选 / 分页会让「置顶项不在本页」看起来像「已删除」——最典型的假警报。
   * 两个标记都由 SSR 条件渲染：有筛选时筛选器上有 `__count`，多页时才有 `.admin-content-pagination`。
   */
  const pinIssuesOf = (
    state: AdminContentOrderState,
    units: ReadonlyMap<string, HTMLElement>
  ): string[] => {
    if (state.issues !== undefined) return [...state.issues];
    const pagesWholeCollection = !root.querySelector('.admin-content-filter-summary__count')
      && !root.querySelector('.admin-content-pagination');
    return pagesWholeCollection ? state.pinned.filter((key) => !units.has(key)) : [];
  };

  /**
   * 置顶区（ac-32）：pinned 段里的单元移动到列表顶部的新 subhead 之下。
   * 单元 = `_order.json` 的键：`versionGroup:` 走整个组外壳（同一个 `<details>` 实例），
   * `slug:` 走那一行；**只移动、不复制**，所以列表总行数不变。
   *
   * 取消置顶要把单元放回原分区，所以这里不是「只往顶部搬」，而是每次按权威序列整体重建：
   * ① 置顶区（有置顶或失效提示时才存在）；② 原有分区（standalone / series / version-group）
   * 按各自 subhead 的次序，段内单元按 `pinned + order` 的名次排；索引带等静态节点保持原序。
   * 采用最小移动（对已就位的节点一个 DOM 写都不做），并保留滚动位置与焦点。
   */
  const syncPinnedSection = (): void => {
    if (!isListPinMode || isSortLocked) return;
    const state = readJsonState(root);
    if (!state) return;
    const units = listPinUnits();
    if (units.size === 0) return;
    const issues = pinIssuesOf(state, units);
    const pinnedSet = new Set(state.pinned);
    const rank = new Map<string, number>();
    for (const key of [...state.pinned, ...state.order]) {
      if (!rank.has(key)) rank.set(key, rank.size);
    }
    const unitElements = new Set(units.values());

    const active = isElement(doc!.activeElement) ? doc!.activeElement : null;
    const scrollY = win?.scrollY ?? 0;
    const lists = new Set<HTMLElement>();
    for (const unit of units.values()) {
      const parent = unit.parentElement;
      if (parent) lists.add(parent);
    }
    let issueAssigned = false;
    for (const list of lists) {
      const listIssues = issueAssigned ? [] : [...issues];
      if (listIssues.length > 0) issueAssigned = true;
      const pinnedUnits = state.pinned
        .map((key) => units.get(key))
        .filter((unit): unit is HTMLElement => Boolean(unit) && unit!.parentElement === list);
      const section = pinnedSectionOf(list);
      const showSection = pinnedUnits.length > 0 || listIssues.length > 0;
      if (section && !showSection) section.remove();
      const target = showSection ? section ?? createPinnedSection() : null;
      if (target) syncPinnedSectionCopy(target, pinnedUnits.length, listIssues);

      // 非置顶单元按「原分区」归拢：分区只在第一次同步时记一次（此后单元可能已不在原位）。
      // 必须在任何 DOM 移动之前把所有单元的原分区都记下来——置顶单元马上就要被搬走。
      for (const unit of units.values()) {
        if (unit.parentElement !== list) continue;
        pinOriginOf(unit);
      }
      const byKind = new Map<string, HTMLElement[]>();
      const loose: HTMLElement[] = [];
      for (const [key, unit] of units) {
        if (unit.parentElement !== list) continue;
        if (pinnedSet.has(key)) continue;
        const kind = pinOriginOf(unit);
        if (!kind) {
          loose.push(unit);
          continue;
        }
        const bucket = byKind.get(kind) ?? [];
        bucket.push(unit);
        byKind.set(kind, bucket);
      }
      for (const bucket of byKind.values()) {
        bucket.sort((left, right) => {
          const leftRank = rank.get(unitKeyOfElement(left)) ?? Number.MAX_SAFE_INTEGER;
          const rightRank = rank.get(unitKeyOfElement(right)) ?? Number.MAX_SAFE_INTEGER;
          return leftRank - rightRank;
        });
      }
      loose.sort((left, right) => {
        const leftRank = rank.get(unitKeyOfElement(left)) ?? Number.MAX_SAFE_INTEGER;
        const rightRank = rank.get(unitKeyOfElement(right)) ?? Number.MAX_SAFE_INTEGER;
        return leftRank - rightRank;
      });

      const ordered: HTMLElement[] = [];
      if (target) {
        ordered.push(target);
        for (const unit of pinnedUnits) ordered.push(unit);
      }
      for (const child of Array.from(list.children) as HTMLElement[]) {
        if (target && child === target) continue;
        if (unitElements.has(child)) continue;
        ordered.push(child);
        const kind = child.getAttribute(ORDER_SUBHEAD_ATTR)?.trim() ?? '';
        // 置顶区自己的单元已经在上面排过，不能重复插入。
        for (const unit of (kind === ORDER_PINNED_SECTION_VALUE ? [] : byKind.get(kind) ?? [])) {
          ordered.push(unit);
        }
      }
      // 没有分区归属的单元（单段列表）落到末尾，仍按权威名次排。
      for (const unit of loose) ordered.push(unit);
      // 索引带等静态节点已经全部在 ordered 里；剩下的单元不可能漏（都归了类或有 loose 兜底）。
      applyMinimalOrder(list, ordered);
      syncSectionCounts(list, units, pinnedSet);
    }
    preserveViewport(scrollY, active);
  };

  /** 非 manual 排序的可见提示：放在第一个列表上方，只建一次（HMR / 重复同步幂等）。 */
  const ensurePinSortHint = (): void => {
    if (root.querySelector(`[${PIN_SORT_HINT_ATTR}]`)) return;
    const hint = doc!.createElement('p');
    hint.className = 'admin-content-list-subhead__hint admin-content-pin-sort-hint';
    hint.setAttribute(PIN_SORT_HINT_ATTR, '');
    hint.textContent = PIN_SORT_LOCK_HINT;
    const list = root.querySelector(ORDER_LIST_SELECTOR);
    if (list) list.before(hint);
    else root.append(hint);
  };

  const removePinSortHint = (): void => {
    for (const hint of Array.from(root.querySelectorAll(`[${PIN_SORT_HINT_ATTR}]`))) hint.remove();
  };

  /**
   * 非 manual 排序：置顶布局整体停用——不搬行、不建置顶区、控件禁用 + 可见提示。
   * 这里绝不做按 `_order.json` 的重排：那正是把服务端排序改回手工顺序的根因。
   */
  const lockPinControlsForSort = (): void => {
    ensurePinSortHint();
    root.setAttribute(PIN_SORT_LOCKED_ATTR, 'true');
    for (const button of Array.from(root.querySelectorAll<HTMLElement>(ORDER_SELECTORS.pin))) {
      button.setAttribute(PIN_SORT_LOCKED_ATTR, 'true');
      button.setAttribute('title', PIN_SORT_LOCK_TITLE);
      button.setAttribute('aria-label', PIN_SORT_LOCK_TITLE);
      // 用 hidden + aria-disabled，而不是只靠原生 disabled：order-mode-core 的 refreshControls
      // 会在非 busy 时 `toggleAttribute('disabled', false)`，把这里设的原生 disabled 清掉。
      button.hidden = true;
      button.setAttribute('aria-disabled', 'true');
    }
    // 非 manual 排序下置顶不参与布局：行级强调 / 徽标一并收掉，避免与排序结果自相矛盾。
    for (const row of Array.from(root.querySelectorAll<HTMLElement>(ORDER_SELECTORS.row))) {
      row.removeAttribute(ORDER_PINNED_ROW_ATTR);
      const chip = row.querySelector(ORDER_SELECTORS.pinBadge);
      if (chip instanceof HTMLElement) chip.hidden = true;
    }
    // 旧排序态下客户端可能已经建过置顶区：残留的置顶分区会再次打乱顺序，直接清掉。
    for (const section of Array.from(root.querySelectorAll(`[${ORDER_PINNED_SECTION_ATTR}]`))) section.remove();
  };

  /** 回到 manual：解除锁定并恢复控件文案；置顶区与搬移由后续正常同步重新建立。 */
  const unlockPinControlsForSort = (): void => {
    removePinSortHint();
    root.removeAttribute(PIN_SORT_LOCKED_ATTR);
    const lockedButtons = Array.from(
      root.querySelectorAll<HTMLElement>(`${ORDER_SELECTORS.pin}[${PIN_SORT_LOCKED_ATTR}]`)
    );
    for (const button of lockedButtons) {
      button.removeAttribute(PIN_SORT_LOCKED_ATTR);
      button.removeAttribute('aria-disabled');
      button.hidden = false;
      if (button.matches('button')) (button as HTMLButtonElement).disabled = false;
      const isPinned = button.getAttribute('aria-pressed') === 'true';
      button.setAttribute('title', isPinned ? '取消置顶，按日期插回' : '置顶到列表最前');
      button.setAttribute(
        'aria-label',
        `${isPinned ? '取消置顶' : '置顶'} ${button.getAttribute('data-order-title') ?? button.getAttribute('data-order-key') ?? ''}`.trim()
      );
    }
  };

  /** 列表页的置顶布局一次同步：单元控件合并 → 行级视觉 → 置顶区。 */
  const syncListPinLayout = (): void => {
    if (!isListPinMode) return;
    if (isSortLocked) {
      lockPinControlsForSort();
      return;
    }
    unlockPinControlsForSort();
    syncUnitPinControls();
    syncPinRows();
    syncPinnedSection();
  };

  const updatePinButtons = (): void => {
    if (isSortLocked) {
      lockPinControlsForSort();
      return;
    }
    const state = readJsonState(root);
    const pinned = new Set(state?.pinned ?? []);
    root.querySelectorAll(ORDER_SELECTORS.pin).forEach((element) => {
      if (!isElement(element)) return;
      const key = element.getAttribute('data-order-key') ?? '';
      const isPinned = pinned.has(key);
      element.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
      element.setAttribute('data-pinned', isPinned ? 'true' : 'false');
      element.setAttribute('title', isPinned ? '取消置顶，按日期插回' : '置顶到列表最前');
      element.setAttribute('aria-label', `${isPinned ? '取消置顶' : '置顶'} ${element.getAttribute('data-order-title') ?? key}`);
      const badge = element.closest(ORDER_SELECTORS.row)?.querySelector(ORDER_SELECTORS.pinBadge);
      if (badge instanceof HTMLElement) badge.hidden = !isPinned;
    });
  };

  return { syncListPinLayout, updatePinButtons };
};
