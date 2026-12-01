import type { MediaItem } from './types';

/**
 * 资源库脚本的运行期依赖：全部显式注入，`initResources(root, deps)` 因此可以在
 * 单测里用假 document/fetch/prompt 调用，而不必读源码做字符串断言。
 */
export type ResourcesDeps = {
  document: Document;
  window: Window;
  fetch: typeof fetch;
  prompt: (message?: string, defaultValue?: string) => string | null;
  confirm: (message: string) => boolean;
  localStorage: Storage;
  history: History;
};

export type ResourcesEndpoints = {
  list: string;
  batch: string;
  imageUpload: string;
  fileUpload: string;
  export: string;
  import: string;
  text: string;
};

export type ResourcesElements = {
  status: HTMLElement | null;
  statusLive: HTMLElement | null;
  treeEl: HTMLElement;
  breadcrumbEl: HTMLElement;
  searchEl: HTMLInputElement;
  /** 工具条里的「筛选」`<summary>`（原生 details 负责展开/收起）。 */
  filterToggle: HTMLElement;
  filtersEl: HTMLFormElement;
  collectionEl: HTMLSelectElement;
  referenceEl: HTMLSelectElement;
  fromEl: HTMLInputElement;
  toEl: HTMLInputElement;
  selectionEl: HTMLElement;
  selectedCountEl: HTMLElement;
  resultsEl: HTMLElement;
  emptyEl: HTMLElement;
  summaryEl: HTMLElement;
  pageEl: HTMLElement;
  prevEl: HTMLButtonElement;
  nextEl: HTMLButtonElement;
  uploadDialog: HTMLDialogElement;
  uploadForm: HTMLFormElement;
  uploadTarget: HTMLElement;
  importDialog: HTMLDialogElement;
  importForm: HTMLFormElement;
  detailDialog: HTMLDialogElement;
  layoutEl: HTMLElement;
  treeToggleEl: HTMLButtonElement;
  treeToggleLabelEl: HTMLElement;
  resizerEl: HTMLElement;
  mainEl: HTMLElement;
};

/** 浏览器全局依赖的默认实现；单测只覆盖需要的那几项。 */
export const resolveResourcesDeps = (overrides: Partial<ResourcesDeps> = {}): ResourcesDeps => {
  const view = overrides.window ?? window;
  return {
    document: overrides.document ?? document,
    window: view,
    fetch: overrides.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    prompt: overrides.prompt ?? ((message, defaultValue) => view.prompt(message, defaultValue)),
    confirm: overrides.confirm ?? ((message) => view.confirm(message)),
    localStorage: overrides.localStorage ?? view.localStorage,
    history: overrides.history ?? view.history
  };
};

export const readResourcesEndpoints = (root: HTMLElement): ResourcesEndpoints => ({
  list: root.dataset.listEndpoint ?? '',
  batch: root.dataset.batchEndpoint ?? '',
  imageUpload: root.dataset.imageUploadEndpoint ?? '',
  fileUpload: root.dataset.fileUploadEndpoint ?? '',
  export: root.dataset.exportEndpoint ?? '',
  import: root.dataset.importEndpoint ?? '',
  text: root.dataset.textEndpoint ?? ''
});

/**
 * 非空元素查询：替换 39 处 `querySelector(...)!`，缺失时给出可读诊断，
 * 而不是在后续 `addEventListener` 上抛 `Cannot read properties of null`。
 */
export const requireElement = <T extends Element>(
  parent: ParentNode,
  selector: string,
  label: string
): T => {
  const element = parent.querySelector<T>(selector);
  if (!element) {
    throw new Error(`资源库缺少必需元素：${label}（选择器 ${selector}）`);
  }
  return element;
};

export const queryResourcesElements = (root: HTMLElement, doc: Document): ResourcesElements => {
  const filtersEl = requireElement<HTMLFormElement>(root, '[data-resources-filters]', '筛选表单');
  return {
    // 状态元素在 AdminShell 的 status slot 里，不在资源 section 内；必须从 document 查询。
    status: doc.querySelector<HTMLElement>('[data-admin-resources-status]'),
    statusLive: doc.querySelector<HTMLElement>('#admin-resources-status-live'),
    treeEl: requireElement(root, '[data-resources-tree]', '目录树'),
    breadcrumbEl: requireElement(root, '[data-resources-breadcrumb]', '面包屑'),
    searchEl: requireElement(root, '[data-resources-search]', '搜索框'),
    filterToggle: requireElement(root, '[data-resources-filter-toggle]', '筛选开关'),
    filtersEl,
    collectionEl: requireElement(filtersEl, '[name="collection"]', '集合筛选'),
    referenceEl: requireElement(filtersEl, '[name="ref"]', '引用状态筛选'),
    fromEl: requireElement(filtersEl, '[name="from"]', '起始日期'),
    toEl: requireElement(filtersEl, '[name="to"]', '结束日期'),
    selectionEl: requireElement(root, '[data-resources-selection]', '批量选择栏'),
    selectedCountEl: requireElement(root, '[data-resources-selected-count]', '已选计数'),
    resultsEl: requireElement(root, '[data-resources-results]', '结果列表'),
    emptyEl: requireElement(root, '[data-resources-empty]', '空状态'),
    summaryEl: requireElement(root, '[data-resources-summary]', '结果摘要'),
    pageEl: requireElement(root, '[data-resources-page]', '页码'),
    prevEl: requireElement(root, '[data-resources-prev]', '上一页'),
    nextEl: requireElement(root, '[data-resources-next]', '下一页'),
    uploadDialog: requireElement(root, '[data-resources-upload-dialog]', '上传弹窗'),
    uploadForm: requireElement(root, '[data-resources-upload-form]', '上传表单'),
    uploadTarget: requireElement(root, '[data-resources-upload-target]', '上传目标'),
    importDialog: requireElement(root, '[data-resources-import-dialog]', '导入弹窗'),
    importForm: requireElement(root, '[data-resources-import-form]', '导入表单'),
    detailDialog: requireElement(root, '[data-resources-detail]', '详情弹窗'),
    layoutEl: requireElement(root, '[data-resources-layout]', '布局容器'),
    treeToggleEl: requireElement(root, '[data-resources-tree-toggle]', '目录折叠按钮'),
    treeToggleLabelEl: requireElement(root, '[data-resources-tree-toggle-label]', '目录折叠文案'),
    resizerEl: requireElement(root, '[data-resources-resizer]', '目录分割条'),
    mainEl: requireElement(root, '.resources-main', '资源主区')
  };
};

/** 详情/批量操作里重复出现的「当前详情条目」。 */
export const selectCurrentDetailItem = (
  dialog: HTMLDialogElement,
  lastResult: { items: MediaItem[] } | null
): MediaItem | null => lastResult?.items.find((item) => item.path === dialog.dataset.path) ?? null;
