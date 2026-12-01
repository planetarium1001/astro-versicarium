import type { ResourcesDeps, ResourcesElements, ResourcesEndpoints } from './dom';
import type {
  Breadcrumb,
  ListResult,
  MediaItem,
  ResourcesModel,
  State,
  StatusState,
  TreeNode
} from './types';

export type SetStatus = (message: string, state?: StatusState) => void;

/**
 * 资源库共享运行期：状态（`model`）与 DOM（`elements`）只在这里持有一次，
 * 各视图模块（树/列表/详情/批量/上传导入/筛选）通过这些回调互相调用，
 * 避免把 `load`、`openDetail` 等互相引用的函数层层传参。
 */
export type ResourcesRuntime = {
  deps: ResourcesDeps;
  root: HTMLElement;
  elements: ResourcesElements;
  endpoints: ResourcesEndpoints;
  model: ResourcesModel;
  setStatus: SetStatus;
  openDialog: (dialog: HTMLDialogElement) => void;
  /** 更新筛选状态并从服务端重新加载（分页 / 搜索 / 目录点击共用）。 */
  navigate: (patch: Partial<State>) => void;
  load: () => Promise<void>;
  updateSelection: () => void;
  openDetail: (item: MediaItem) => void;
  renderItems: (result: ListResult) => void;
  syncControls: () => void;
  syncComboboxes: () => void;
  renderTree: (nodes: readonly TreeNode[]) => void;
  renderBreadcrumb: (items: readonly Breadcrumb[]) => void;
};

export const createResourcesModel = (state: State): ResourcesModel => ({
  state,
  lastResult: null,
  selectedPaths: new Set<string>(),
  requestToken: 0,
  searchTimer: null
});
