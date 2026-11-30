import type { ResourcesDeps, } from './dom';
import type { ResourcesRuntime } from './runtime';
import type { State } from './types';
import { ResourceCombobox } from './combobox';

const VIEW_STORAGE_KEY = 'astro-whono:resources-view';

export const readResourceState = (deps: Pick<ResourcesDeps, 'window' | 'localStorage'>): State => {
  const { localStorage } = deps;
  const params = new URLSearchParams(deps.window.location.search);
  const type = params.get('type');
  return {
    collection: params.get('collection') ?? '',
    // 兼容旧的 `?series=` 深链：媒体库以前把「版本组」叫 series，改名后旧链接继续可用。
    versionGroup: params.get('versionGroup') ?? params.get('series') ?? '',
    entry: params.get('entry') ?? params.get('version') ?? '',
    dir: params.get('dir') ?? '',
    ref: (params.get('ref') ?? '') as State['ref'],
    type: type === 'image' || type === 'file' ? type : '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    q: params.get('q') ?? '',
    page: Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1),
    view: localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'grid'
  };
};

const syncUrl = (runtime: ResourcesRuntime): void => {
  const { state } = runtime.model;
  const url = new URL(runtime.deps.window.location.href);
  const keys: Array<[string, string]> = [
    ['collection', state.collection],
    ['versionGroup', state.versionGroup],
    ['entry', state.entry],
    ['dir', state.dir],
    ['ref', state.ref],
    ['type', state.type],
    ['from', state.from],
    ['to', state.to],
    ['q', state.q],
    ['page', state.page > 1 ? String(state.page) : '']
  ];
  for (const [key, value] of keys) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  url.searchParams.delete('version');
  // 旧参数不再回写，避免同一个筛选在地址栏出现两套键。
  url.searchParams.delete('series');
  runtime.deps.history.replaceState(null, '', `${url.pathname}${url.search}`);
};

const syncControls = (runtime: ResourcesRuntime): void => {
  const { root, elements } = runtime;
  const { state } = runtime.model;
  elements.collectionEl.value = state.collection;
  elements.referenceEl.value = state.ref;
  elements.fromEl.value = state.from;
  elements.toEl.value = state.to;
  elements.searchEl.value = state.q;
  root.querySelectorAll<HTMLElement>('[data-resources-type]').forEach((button) => {
    const active = (button.dataset.resourcesType ?? '') === state.type;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  root.querySelectorAll<HTMLElement>('[data-resources-view]').forEach((button) => {
    const active = (button.dataset.resourcesView ?? 'grid') === state.view;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  elements.resultsEl.dataset.view = state.view;
};

export type ResourceComboboxes = {
  versionGroup: ResourceCombobox;
  entry: ResourceCombobox;
  directory: ResourceCombobox;
};

export const syncComboboxes = (runtime: ResourcesRuntime, comboboxes: ResourceComboboxes): void => {
  const options = runtime.model.lastResult?.options;
  const { state } = runtime.model;
  const versionGroupOptions = (options?.versionGroups ?? []).filter((option) =>
    !state.collection || option.collection === state.collection
  );
  const entryOptions = (options?.versions ?? []).filter((option) =>
    (!state.collection || option.collection === state.collection)
    && (!state.versionGroup || option.versionGroup === state.versionGroup)
  );
  const directoryOptions = (options?.directories ?? []).filter((option) =>
    (!state.entry || option.entryId === state.entry)
  );
  comboboxes.versionGroup.setOptions(versionGroupOptions, state.versionGroup);
  comboboxes.entry.setOptions(entryOptions, state.entry);
  comboboxes.directory.setOptions(directoryOptions, state.dir);
};

export const createResourceComboboxes = (runtime: ResourcesRuntime): ResourceComboboxes => {
  const { root } = runtime;
  const queryCombobox = (name: string): HTMLElement => {
    const element = root.querySelector<HTMLElement>(`[data-resources-combobox="${name}"]`);
    if (!element) throw new Error(`资源库缺少${name}组合框`);
    return element;
  };
  return {
    versionGroup: new ResourceCombobox(queryCombobox('versionGroup'), '版本组', (option) => {
      runtime.navigate({
        collection: option?.collection ?? runtime.model.state.collection,
        versionGroup: option?.value ?? '',
        entry: '',
        dir: '',
        page: 1
      });
    }),
    entry: new ResourceCombobox(queryCombobox('entry'), '版本', (option) => {
      runtime.navigate({
        collection: option?.collection ?? runtime.model.state.collection,
        versionGroup: option?.versionGroup ?? runtime.model.state.versionGroup,
        entry: option?.value ?? '',
        dir: '',
        page: 1
      });
    }),
    directory: new ResourceCombobox(queryCombobox('dir'), '目录', (option) => {
      runtime.navigate({
        collection: option?.collection ?? runtime.model.state.collection,
        versionGroup: option?.versionGroup ?? runtime.model.state.versionGroup,
        entry: option?.entryId ?? runtime.model.state.entry,
        dir: option?.value ?? '',
        page: 1
      });
    })
  };
};

/** 筛选/搜索/分页/视图切换的事件绑定；`syncControls` 在加载流程里调用。 */
export const bindResourceFilterEvents = (runtime: ResourcesRuntime): void => {
  const { root, elements } = runtime;
  const view = runtime.deps.window;

  elements.filterToggle.addEventListener('click', () => {
    const expanded = elements.filterToggle.getAttribute('aria-expanded') === 'true';
    elements.filterToggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
    elements.filtersEl.hidden = expanded;
  });

  elements.collectionEl.addEventListener('change', () => {
    runtime.navigate({ collection: elements.collectionEl.value, versionGroup: '', entry: '', dir: '', page: 1 });
  });
  elements.referenceEl.addEventListener('change', () => {
    runtime.navigate({ ref: elements.referenceEl.value as State['ref'], page: 1 });
  });
  elements.filtersEl.addEventListener('submit', (event) => {
    event.preventDefault();
    runtime.navigate({ from: elements.fromEl.value, to: elements.toEl.value, page: 1 });
  });
  root.querySelectorAll<HTMLElement>('[data-resources-reset]').forEach((button) => {
    button.addEventListener('click', () => {
      runtime.navigate({
        collection: '',
        versionGroup: '',
        entry: '',
        dir: '',
        ref: '',
        type: '',
        from: '',
        to: '',
        q: '',
        page: 1
      });
    });
  });
  root.querySelectorAll<HTMLElement>('[data-resources-type]').forEach((button) => {
    button.addEventListener('click', () => {
      runtime.navigate({ type: (button.dataset.resourcesType ?? '') as State['type'], page: 1 });
    });
  });
  root.querySelectorAll<HTMLElement>('[data-resources-view]').forEach((button) => {
    button.addEventListener('click', () => {
      runtime.model.state.view = (button.dataset.resourcesView ?? 'grid') === 'list' ? 'list' : 'grid';
      runtime.deps.localStorage.setItem(VIEW_STORAGE_KEY, runtime.model.state.view);
      runtime.syncControls();
      if (runtime.model.lastResult) runtime.renderItems(runtime.model.lastResult);
    });
  });
  elements.searchEl.addEventListener('input', () => {
    const { model } = runtime;
    if (model.searchTimer !== null) view.clearTimeout(model.searchTimer);
    model.searchTimer = view.setTimeout(() => {
      runtime.navigate({ q: elements.searchEl.value.trim(), page: 1 });
    }, 240);
  });
  elements.prevEl.addEventListener('click', () => {
    const lastResult = runtime.model.lastResult;
    if (!lastResult || lastResult.page <= 1) return;
    runtime.navigate({ page: lastResult.page - 1 });
  });
  elements.nextEl.addEventListener('click', () => {
    const lastResult = runtime.model.lastResult;
    if (!lastResult || lastResult.page >= lastResult.totalPages) return;
    runtime.navigate({ page: lastResult.page + 1 });
  });
  root.querySelector<HTMLElement>('[data-resources-refresh]')?.addEventListener('click', () => {
    void runtime.load();
  });
};

export { syncControls, syncUrl };
