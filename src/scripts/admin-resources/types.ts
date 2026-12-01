export type ResourceKind = 'image' | 'file';
export type ReferenceStatus = 'referenced' | 'unreferenced' | 'orphan';
export type ViewMode = 'grid' | 'list';
export type StatusState = 'idle' | 'ok' | 'error' | 'loading';

export type FilterOption = {
  value: string;
  label: string;
  count: number;
  collection?: string;
  versionGroup?: string;
  entryId?: string;
};

export type MediaItem = {
  path: string;
  origin: 'content' | 'public';
  kind: ResourceKind;
  fileName: string;
  mimeType: string | null;
  size: number;
  mtimeMs: number | null;
  collection: string;
  versionGroup: string;
  versionGroupLabel: string;
  version: string;
  versionLabel: string;
  entryId: string;
  entryLabel: string;
  hasVersionGroup: boolean;
  entryExists: boolean;
  directory: string;
  referenceCount: number;
  referenced: boolean;
  referenceStatus: ReferenceStatus;
  previewSrc: string | null;
};

export type TreeNode = {
  id: string;
  kind: 'collection' | 'versionGroup' | 'version' | 'directory' | 'shared';
  label: string;
  count: number;
  imageCount: number;
  fileCount: number;
  orphanCount: number;
  collection: string;
  versionGroup: string;
  version: string;
  entryId: string;
  directory: string;
  children: TreeNode[];
};

export type Breadcrumb = {
  id: string;
  label: string;
  filters: {
    collection?: string;
    versionGroup?: string;
    entry?: string;
    directory?: string;
  };
};

export type ListResult = {
  items: MediaItem[];
  page: number;
  totalPages: number;
  totalCount: number;
  tree: TreeNode[];
  breadcrumb: Breadcrumb[];
  options?: {
    versionGroups?: FilterOption[];
    versions?: FilterOption[];
    directories?: FilterOption[];
  };
};

export type State = {
  collection: string;
  versionGroup: string;
  entry: string;
  dir: string;
  ref: '' | ReferenceStatus;
  type: '' | ResourceKind;
  from: string;
  to: string;
  q: string;
  page: number;
  view: ViewMode;
};

export type ResourcesModel = {
  state: State;
  lastResult: ListResult | null;
  selectedPaths: Set<string>;
  requestToken: number;
  searchTimer: number | null;
};
