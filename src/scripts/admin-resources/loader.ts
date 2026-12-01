import { isRecord } from '../../lib/is-record';
import { getPayload, readPayloadError } from './format';
import { syncComboboxes, syncUrl, type ResourceComboboxes } from './filters';
import type { ResourcesRuntime } from './runtime';
import type { ListResult } from './types';

export type ResourceLoader = {
  load: () => Promise<void>;
};

/**
 * 列表加载：请求令牌防串台（快速切换筛选时丢弃旧响应）、成功后渲染四块
 * （目录树/面包屑/结果/组合框）并更新状态槽与 live region。
 */
export const createResourceLoader = (
  runtime: ResourcesRuntime,
  comboboxes: ResourceComboboxes
): ResourceLoader => {
  const load = async (): Promise<void> => {
    const { model, elements } = runtime;
    const { state } = model;
    const token = ++model.requestToken;
    runtime.setStatus('正在载入资源…', 'loading');
    runtime.syncControls();
    syncUrl(runtime);

    const params = new URLSearchParams();
    if (state.collection) params.set('collection', state.collection);
    if (state.versionGroup) params.set('versionGroup', state.versionGroup);
    if (state.entry) params.set('entry', state.entry);
    if (state.dir) params.set('dir', state.dir);
    if (state.ref) params.set('ref', state.ref);
    if (state.type) params.set('type', state.type);
    if (state.from) params.set('from', state.from);
    if (state.to) params.set('to', state.to);
    if (state.q) params.set('q', state.q);
    params.set('page', String(state.page));

    try {
      const response = await runtime.deps.fetch(`${runtime.endpoints.list}?${params.toString()}`, {
        headers: { accept: 'application/json' }
      });
      const payload = getPayload(await response.json());
      if (!response.ok || !payload || payload.ok !== true || !isRecord(payload.result)) {
        throw new Error(readPayloadError(payload, '资源列表加载失败'));
      }
      if (token !== model.requestToken) return;
      const result = payload.result as ListResult;
      model.lastResult = result;
      model.selectedPaths = new Set(
        [...model.selectedPaths].filter((path) => result.items.some((item) => item.path === path))
      );
      runtime.renderTree(result.tree);
      runtime.renderBreadcrumb(result.breadcrumb);
      runtime.renderItems(result);
      syncComboboxes(runtime, comboboxes);
      elements.summaryEl.textContent = `共 ${result.totalCount} 个资源 · 本页 ${result.items.length} 个 · 已选 ${model.selectedPaths.size} 个`;
      elements.pageEl.textContent = `${result.page} / ${result.totalPages}`;
      elements.prevEl.disabled = result.page <= 1;
      elements.nextEl.disabled = result.page >= result.totalPages;
      runtime.updateSelection();
      runtime.setStatus(
        result.totalCount > 0 ? `已载入 ${result.totalCount} 个资源` : '当前筛选下没有资源',
        'ok'
      );
    } catch (error) {
      if (token !== model.requestToken) return;
      elements.treeEl.replaceChildren();
      elements.breadcrumbEl.replaceChildren();
      elements.resultsEl.replaceChildren();
      elements.resultsEl.hidden = true;
      elements.emptyEl.hidden = false;
      runtime.setStatus(error instanceof Error ? error.message : '资源列表加载失败', 'error');
    }
  };

  return { load };
};
