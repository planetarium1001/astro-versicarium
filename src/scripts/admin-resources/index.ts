import { bindResourceBatchActions } from './batch';
import { bindResourceDetailActions } from './detail';
import { bindResourceUploadActions, openAdminDialog } from './dialogs';
import { queryResourcesElements, readResourcesEndpoints, resolveResourcesDeps, type ResourcesDeps } from './dom';
import {
  bindResourceFilterEvents,
  createResourceComboboxes,
  readResourceState,
  syncComboboxes,
  syncControls
} from './filters';
import { bindResourcesLayout } from './layout';
import { renderResourceItems, updateResourceSelection } from './list';
import { createResourceLoader } from './loader';
import { createResourcesModel, type ResourcesRuntime } from './runtime';
import { renderResourceBreadcrumb, renderResourceTree } from './tree';
import { openResourceDetail } from './detail';
import type { StatusState } from './types';

export type InitResourcesDeps = Partial<ResourcesDeps>;

/**
 * 资源库页的入口：`initResources(root, deps)`。
 *
 * - `deps` 可注入 document/fetch/prompt/confirm/localStorage/history，单测用假 root + 假 deps
 *   直接断言行为（旧实现零导出，测试只能读源码做字符串断言）；
 * - 返回 teardown：移除 `document`/`window` 级监听与搜索定时器；
 * - DOM 查询全部经 `requireElement`，缺失时抛出可读诊断（不再有 39 处 `querySelector(...)!`）。
 */
export const initResources = (root: HTMLElement, depsOverride: InitResourcesDeps = {}): (() => void) => {
  const deps = resolveResourcesDeps(depsOverride);
  const elements = queryResourcesElements(root, deps.document);
  const endpoints = readResourcesEndpoints(root);
  const model = createResourcesModel(readResourceState(deps));

  // 状态元素在 AdminShell 的 status slot 里，不在资源 section 内；缺失时只告警一次。
  let statusMissingWarned = false;
  const setStatus = (message: string, state: StatusState = 'idle'): void => {
    if (elements.statusLive) elements.statusLive.textContent = message;
    if (!elements.status) {
      if (!statusMissingWarned) {
        statusMissingWarned = true;
        console.warn('未找到 [data-admin-resources-status] 状态元素，资源库状态不会显示。');
      }
      return;
    }
    elements.status.textContent = message;
    elements.status.dataset.state = state;
  };

  const runtime: ResourcesRuntime = {
    deps,
    root,
    elements,
    endpoints,
    model,
    setStatus,
    openDialog: openAdminDialog,
    navigate: (patch) => {
      runtime.model.state = { ...runtime.model.state, ...patch };
      void runtime.load();
    },
    load: async () => {},
    updateSelection: () => {},
    openDetail: () => {},
    renderItems: () => {},
    syncControls: () => {},
    syncComboboxes: () => {},
    renderTree: () => {},
    renderBreadcrumb: () => {}
  };

  const comboboxes = createResourceComboboxes(runtime);

  runtime.syncControls = () => syncControls(runtime);
  runtime.syncComboboxes = () => syncComboboxes(runtime, comboboxes);
  runtime.renderTree = (nodes) => renderResourceTree(runtime, nodes);
  runtime.renderBreadcrumb = (items) => renderResourceBreadcrumb(runtime, items);
  runtime.renderItems = (result) => renderResourceItems(runtime, result);
  runtime.updateSelection = () => updateResourceSelection(runtime);
  runtime.openDetail = (item) => openResourceDetail(runtime, item);
  runtime.load = createResourceLoader(runtime, comboboxes).load;

  const teardowns: Array<() => void> = [
    () => comboboxes.versionGroup.destroy(),
    () => comboboxes.entry.destroy(),
    () => comboboxes.directory.destroy()
  ];
  teardowns.push(bindResourcesLayout(runtime));
  bindResourceFilterEvents(runtime);
  bindResourceBatchActions(runtime);
  teardowns.push(bindResourceUploadActions(runtime));
  teardowns.push(bindResourceDetailActions(runtime));

  void runtime.load();

  return () => {
    for (const teardown of teardowns) teardown();
    if (model.searchTimer !== null) {
      deps.window.clearTimeout(model.searchTimer);
      model.searchTimer = null;
    }
  };
};

/** 页面脚本入口：import 即执行，但只在页面存在资源库根节点时初始化。 */
const bootstrap = (): void => {
  const root = document.querySelector<HTMLElement>('[data-admin-resources-root]');
  if (!root) return;
  initResources(root);
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
