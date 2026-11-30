import { SHARED_ENTRY_ID } from './format';
import type { ResourcesRuntime } from './runtime';
import type { Breadcrumb, State, TreeNode } from './types';

/** 目录树节点是否命中当前筛选（用于高亮与祖先自动展开）。 */
export const isTreeNodeActive = (state: State, node: TreeNode): boolean => {
  if (node.kind === 'collection') return state.collection === node.collection && !state.versionGroup && !state.entry && !state.dir;
  if (node.kind === 'versionGroup') return state.collection === node.collection && state.versionGroup === node.versionGroup && !state.entry && !state.dir;
  if (node.kind === 'shared') return state.collection === node.collection && state.entry === SHARED_ENTRY_ID && !state.dir;
  if (node.kind === 'version') return state.entry === node.entryId && state.dir === '';
  return state.entry === node.entryId && state.dir === node.directory;
};

const hasActiveDescendant = (state: State, node: TreeNode): boolean =>
  node.children.some((child) => isTreeNodeActive(state, child) || hasActiveDescendant(state, child));

const createToggle = (node: TreeNode, group: HTMLElement, expanded: boolean): HTMLElement => {
  if (node.children.length === 0) {
    const placeholder = document.createElement('span');
    placeholder.className = 'resources-tree__toggle resources-tree__toggle--placeholder';
    return placeholder;
  }

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'resources-tree__toggle';
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.setAttribute('aria-label', `${expanded ? '收起' : '展开'}${node.label}`);
  const chevron = document.createElement('span');
  chevron.className = 'resources-tree__chevron';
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

export const renderResourceTree = (runtime: ResourcesRuntime, nodes: readonly TreeNode[]): void => {
  const { treeEl } = runtime.elements;
  const { state } = runtime.model;
  treeEl.replaceChildren();
  const allRow = document.createElement('div');
  allRow.className = 'resources-tree__row';
  const allPlaceholder = document.createElement('span');
  allPlaceholder.className = 'resources-tree__toggle resources-tree__toggle--placeholder';
  const allButton = document.createElement('button');
  allButton.type = 'button';
  allButton.className = 'resources-tree__node';
  allButton.dataset.kind = 'all';
  allButton.dataset.active = String(!state.collection);
  allButton.innerHTML = '<span class="resources-tree__swatch"></span><span class="resources-tree__label">全部资源</span>';
  allButton.addEventListener('click', () => {
    runtime.navigate({ collection: '', versionGroup: '', entry: '', dir: '', page: 1 });
  });
  allRow.append(allPlaceholder, allButton);
  treeEl.append(allRow);

  if (nodes.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'resources-tree__empty';
    empty.textContent = '还没有资源目录';
    treeEl.append(empty);
    return;
  }

  const renderList = (items: readonly TreeNode[], depth: number): HTMLUListElement => {
    const list = document.createElement('ul');
    list.className = 'resources-tree__list';
    if (depth > 0) list.classList.add('resources-tree__children');
    for (const node of items) {
      const item = document.createElement('li');
      item.className = 'resources-tree__group';
      // 默认只展开第一级；当前筛选路径上的祖先自动展开，避免选中项被折叠隐藏。
      const expanded = depth === 0 || hasActiveDescendant(state, node);
      item.dataset.collapsed = String(node.children.length > 0 && !expanded);
      const row = document.createElement('div');
      row.className = 'resources-tree__row';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'resources-tree__node';
      button.dataset.kind = node.kind;
      const active = isTreeNodeActive(state, node);
      button.dataset.active = String(active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
      const swatch = document.createElement('span');
      swatch.className = 'resources-tree__swatch';
      const label = document.createElement('span');
      label.className = 'resources-tree__label';
      label.textContent = node.label;
      const count = document.createElement('span');
      count.className = 'resources-tree__count';
      count.textContent = String(node.count);
      button.append(swatch, label, count);
      button.addEventListener('click', () => selectTreeNode(runtime, node));
      row.append(createToggle(node, item, expanded), button);
      item.append(row);
      if (node.children.length > 0) item.append(renderList(node.children, depth + 1));
      list.append(item);
    }
    return list;
  };

  treeEl.append(renderList(nodes, 0));
};

export const renderResourceBreadcrumb = (runtime: ResourcesRuntime, items: readonly Breadcrumb[]): void => {
  const { breadcrumbEl } = runtime.elements;
  breadcrumbEl.replaceChildren();
  items.forEach((item, index) => {
    if (index > 0) {
      const sep = document.createElement('span');
      sep.className = 'resources-breadcrumb__sep';
      sep.textContent = '/';
      breadcrumbEl.append(sep);
    }
    if (index === items.length - 1) {
      const current = document.createElement('span');
      current.className = 'resources-breadcrumb__current';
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
