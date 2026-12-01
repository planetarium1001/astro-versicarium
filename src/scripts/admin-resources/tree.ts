import type { ResourcesRuntime } from './runtime';
import type { Breadcrumb, State, TreeNode } from './types';

/** 目录树节点是否命中当前筛选（用于高亮与祖先自动展开）。 */
export const isTreeNodeActive = (state: State, node: TreeNode): boolean => {
  if (node.kind === 'collection') return state.collection === node.collection && !state.versionGroup && !state.entry && !state.dir;
  if (node.kind === 'versionGroup') return state.collection === node.collection && state.versionGroup === node.versionGroup && !state.entry && !state.dir;
  if (node.kind === 'shared') return state.collection === node.collection && state.entry === '_shared' && !state.dir;
  if (node.kind === 'version') return state.entry === node.entryId && state.dir === '';
  return state.entry === node.entryId && state.dir === node.directory;
};

const hasActiveDescendant = (state: State, node: TreeNode): boolean =>
  node.children.some((child) => isTreeNodeActive(state, child) || hasActiveDescendant(state, child));

const createToggle = (node: TreeNode, group: HTMLElement, expanded: boolean): HTMLElement => {
  if (node.children.length === 0) {
    const placeholder = document.createElement('span');
    placeholder.className = 'admin-tree__toggle admin-tree__toggle--placeholder';
    return placeholder;
  }

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'admin-tree__toggle';
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.setAttribute('aria-label', `${expanded ? '收起' : '展开'}${node.label}`);
  // 展开/收起是树内的键盘行为（←/→），按钮只作视觉/指针入口：移出 Tab 序并让读屏
  // 以 treeitem 为准（否则 treeitem 的可访问名会被「收起 <节点名>」污染）。
  toggle.tabIndex = -1;
  toggle.setAttribute('aria-hidden', 'true');
  const chevron = document.createElement('span');
  chevron.className = 'admin-tree__chevron';
  chevron.setAttribute('aria-hidden', 'true');
  toggle.append(chevron);
  toggle.addEventListener('click', () => {
    const next = group.dataset.collapsed !== 'true';
    group.dataset.collapsed = String(next);
    toggle.setAttribute('aria-expanded', String(!next));
    toggle.setAttribute('aria-label', `${next ? '展开' : '收起'}${node.label}`);
  });
  return toggle;
};

/** 点击目录节点：把节点身份翻译成筛选项，再统一走 `navigate` 重载。 */
const selectTreeNode = (runtime: ResourcesRuntime, node: TreeNode): void => {
  runtime.navigate({
    collection: node.collection,
    versionGroup: node.kind === 'collection' || node.kind === 'shared' ? '' : node.versionGroup,
    entry: node.kind === 'versionGroup' || node.kind === 'collection' ? '' : node.entryId,
    dir: node.kind === 'directory' ? node.directory : '',
    page: 1
  });
};

const createTreeRow = (
  label: string,
  active: boolean,
  attributes: Record<string, string>
): { row: HTMLElement; node: HTMLButtonElement } => {
  const row = document.createElement('div');
  row.className = 'admin-tree__row';
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'admin-tree__node';
  for (const [name, value] of Object.entries(attributes)) node.dataset[name] = value;
  node.dataset.active = String(active);
  node.setAttribute('aria-current', active ? 'true' : 'false');
  const labelEl = document.createElement('span');
  labelEl.className = 'admin-tree__label';
  labelEl.textContent = label;
  node.append(labelEl);
  return { row, node };
};

const treeNodeButton = (treeItem: HTMLElement): HTMLButtonElement | null =>
  treeItem.querySelector<HTMLButtonElement>(':scope > .admin-tree__row > .admin-tree__node');

const visibleTreeItems = (treeEl: HTMLElement): HTMLElement[] =>
  Array.from(treeEl.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter(
    // jsdom 没有布局（offsetParent 恒 null），用折叠祖先判定可见性；真实浏览器里折叠子树是 display:none。
    (item) => !item.parentElement?.closest('li[data-collapsed="true"]')
  );

/** roving tabindex：目录树是单一 Tab 停靠点，方向键在树内移动焦点（WAI-ARIA tree 模式）。 */
const syncTreeTabStops = (treeEl: HTMLElement, active?: HTMLElement | null): void => {
  const items = visibleTreeItems(treeEl);
  if (items.length === 0) return;
  const current = active && items.includes(active) ? active : items.find((item) => item.getAttribute('aria-selected') === 'true') ?? items[0];
  // 所有节点按钮默认退出 Tab 序（含被折叠隐藏的子树），只留当前项一个停靠点。
  for (const button of treeEl.querySelectorAll<HTMLButtonElement>('.admin-tree__node')) {
    button.tabIndex = -1;
  }
  for (const toggle of treeEl.querySelectorAll<HTMLButtonElement>('button.admin-tree__toggle')) {
    toggle.tabIndex = -1;
  }
  const currentButton = current ? treeNodeButton(current) : null;
  if (currentButton) currentButton.tabIndex = 0;
};

const focusTreeItem = (treeEl: HTMLElement, item: HTMLElement): void => {
  const button = treeNodeButton(item);
  if (!button) return;
  syncTreeTabStops(treeEl, item);
  button.focus({ preventScroll: false });
};

const handleTreeKeydown = (treeEl: HTMLElement, event: KeyboardEvent): void => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const button = target.closest<HTMLButtonElement>('.admin-tree__node');
  if (!button) return;
  const item = button.closest<HTMLElement>('[role="treeitem"]');
  if (!item) return;
  const items = visibleTreeItems(treeEl);
  const index = items.indexOf(item);
  if (index < 0) return;
  const collapsed = item.getAttribute('aria-expanded') === 'false';
  const toggle = item.querySelector<HTMLButtonElement>(':scope > .admin-tree__row > .admin-tree__toggle[aria-expanded]');
  switch (event.key) {
    case 'ArrowDown': {
      event.preventDefault();
      const next = items[index + 1];
      if (next) focusTreeItem(treeEl, next);
      return;
    }
    case 'ArrowUp': {
      event.preventDefault();
      const previous = items[index - 1];
      if (previous) focusTreeItem(treeEl, previous);
      return;
    }
    case 'Home':
      event.preventDefault();
      if (items[0]) focusTreeItem(treeEl, items[0]);
      return;
    case 'End': {
      event.preventDefault();
      const last = items[items.length - 1];
      if (last) focusTreeItem(treeEl, last);
      return;
    }
    case 'ArrowRight': {
      event.preventDefault();
      if (collapsed && toggle) {
        toggle.click();
        return;
      }
      const next = items[index + 1];
      if (!next) return;
      const parentItem = next.closest('[role="group"]')?.closest('[role="treeitem"]');
      if (parentItem === item) focusTreeItem(treeEl, next);
      return;
    }
    case 'ArrowLeft': {
      event.preventDefault();
      if (item.getAttribute('aria-expanded') === 'true') {
        toggle?.click();
        return;
      }
      const parent = item.parentElement?.closest<HTMLElement>('[role="treeitem"]');
      if (parent) focusTreeItem(treeEl, parent);
      return;
    }
    default:
      return;
  }
};

const bindTreeKeyboard = (treeEl: HTMLElement): void => {
  if (treeEl.dataset.keyboardBound === 'true') return;
  treeEl.dataset.keyboardBound = 'true';
  treeEl.addEventListener('keydown', (event) => handleTreeKeydown(treeEl, event));
  treeEl.addEventListener('focusin', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLElement>('[role="treeitem"]');
    if (button) syncTreeTabStops(treeEl, button);
  });
};

export const renderResourceTree = (runtime: ResourcesRuntime, nodes: readonly TreeNode[]): void => {
  const { treeEl } = runtime.elements;
  const { state } = runtime.model;
  treeEl.replaceChildren();

  if (nodes.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'admin-tree__empty';
    empty.textContent = '还没有资源目录';
    treeEl.append(empty);
    return;
  }

  const renderList = (items: readonly TreeNode[], depth: number): HTMLUListElement => {
    const currentList = document.createElement('ul');
    currentList.className = depth > 0 ? 'admin-tree__list admin-tree__children' : 'admin-tree__list';
    currentList.setAttribute('role', depth > 0 ? 'group' : 'tree');
    if (depth === 0) currentList.setAttribute('aria-label', '资源目录');
    for (const node of items) {
      const item = document.createElement('li');
      item.className = 'admin-tree__group';
      item.setAttribute('role', 'treeitem');
      item.setAttribute('aria-level', String(depth + 1));
      item.setAttribute('aria-label', node.label);
      // 默认只展开第一级；当前筛选路径上的祖先自动展开，避免选中项被折叠隐藏。
      const expanded = depth === 0 || hasActiveDescendant(state, node);
      item.dataset.collapsed = String(node.children.length > 0 && !expanded);
      if (node.children.length > 0) item.setAttribute('aria-expanded', String(expanded));
      const active = isTreeNodeActive(state, node);
      item.setAttribute('aria-selected', String(active));
      const { row, node: button } = createTreeRow(node.label, active, { kind: node.kind });
      const count = document.createElement('span');
      count.className = 'admin-tree__count';
      count.textContent = String(node.count);
      button.append(count);
      button.addEventListener('click', () => selectTreeNode(runtime, node));
      row.append(createToggle(node, item, expanded), button);
      item.append(row);
      if (node.children.length > 0) item.append(renderList(node.children, depth + 1));
      currentList.append(item);
    }
    return currentList;
  };

  const rootList = renderList(nodes, 0);
  // 「全部资源」永远是第一行：没有选中任何目录时它就是当前目录。
  const allActive = !state.collection && !state.versionGroup && !state.entry && !state.dir;
  const allItem = document.createElement('li');
  allItem.className = 'admin-tree__group';
  allItem.setAttribute('role', 'treeitem');
  allItem.setAttribute('aria-level', '1');
  allItem.setAttribute('aria-label', '全部资源');
  allItem.setAttribute('aria-selected', String(allActive));
  const allPlaceholder = document.createElement('span');
  allPlaceholder.className = 'admin-tree__toggle admin-tree__toggle--placeholder';
  const { row: allRow, node: allButton } = createTreeRow('全部资源', allActive, { kind: 'all' });
  allButton.addEventListener('click', () => {
    runtime.navigate({ collection: '', versionGroup: '', entry: '', dir: '', page: 1 });
  });
  allRow.append(allPlaceholder, allButton);
  allItem.append(allRow);
  rootList.prepend(allItem);
  treeEl.append(rootList);
  bindTreeKeyboard(treeEl);
  syncTreeTabStops(treeEl);
};

export const renderResourceBreadcrumb = (runtime: ResourcesRuntime, items: readonly Breadcrumb[]): void => {
  const { breadcrumbEl } = runtime.elements;
  breadcrumbEl.replaceChildren();
  items.forEach((item, index) => {
    if (index > 0) {
      const sep = document.createElement('span');
      sep.className = 'resources-breadcrumb__sep';
      sep.textContent = '/';
      sep.setAttribute('aria-hidden', 'true');
      breadcrumbEl.append(sep);
    }
    if (index === items.length - 1) {
      const current = document.createElement('span');
      current.className = 'resources-breadcrumb__current';
      current.setAttribute('aria-current', 'page');
      current.textContent = item.label;
      breadcrumbEl.append(current);
      return;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'resources-breadcrumb__link';
    button.textContent = item.label;
    button.addEventListener('click', () => {
      runtime.navigate({
        collection: item.filters.collection ?? '',
        versionGroup: item.filters.versionGroup ?? '',
        entry: item.filters.entry ?? '',
        dir: item.filters.directory ?? '',
        page: 1
      });
    });
    breadcrumbEl.append(button);
  });
};
