import { ADMIN_CONTENT_COLLECTION_COPY } from './content-copy';

export type AdminContentCollectionKey = 'blog' | 'projects' | 'bits' | 'devlog' | 'about';

/** 支持手工排序的内容区：`_order.json` 只有 blog / projects 两张表。 */
export type AdminContentManualOrderCollection = 'blog' | 'projects';

type AdminContentFixedPageCapability = {
  entryId: 'index';
  sourcePath: string;
};

type AdminContentCollectionCapability = {
  collection: AdminContentCollectionKey;
  label: string;
  consoleSectionHref: string;
  fixedPage: AdminContentFixedPageCapability | null;
  visible: boolean;
  // 条目 API 的写盘能力；编辑器 UI 是否暴露仍由 writable 控制
  entryWritable: boolean;
  writable: boolean;
  exportable: boolean;
  deletable: boolean;
  draftStatus: boolean;
  create: boolean;
  multiEntry: boolean;
  articleFilters: boolean;
  pagination: boolean;
  /** 手工排序载体：blog / projects 为 `_order.json`；其余 null（没有手工序）。 */
  manualOrder: AdminContentManualOrderCollection | null;
  bodySearch: boolean;
  bodyImageUpload: boolean;
  imageUpload: boolean;
  imagePicker: boolean;
  readonlyReason: string | null;
  deleteUnsupportedReason: string | null;
};

export const ADMIN_CONTENT_COLLECTION_KEYS = [
  'blog',
  'projects',
  'bits',
  'devlog',
  'about'
] as const satisfies readonly AdminContentCollectionKey[];

const ADMIN_CONTENT_COLLECTION_CAPABILITIES = {
  blog: {
    collection: 'blog',
    label: ADMIN_CONTENT_COLLECTION_COPY.blog.label,
    consoleSectionHref: '/blog/',
    fixedPage: null,
    visible: true,
    entryWritable: true,
    writable: true,
    exportable: true,
    deletable: true,
    draftStatus: true,
    create: true,
    multiEntry: true,
    articleFilters: true,
    pagination: true,
    manualOrder: 'blog',
    bodySearch: true,
    bodyImageUpload: true,
    imageUpload: true,
    imagePicker: false,
    readonlyReason: null,
    deleteUnsupportedReason: null
  },
  projects: {
    collection: 'projects',
    label: ADMIN_CONTENT_COLLECTION_COPY.projects.label,
    consoleSectionHref: '/projects/',
    fixedPage: null,
    visible: true,
    entryWritable: true,
    writable: true,
    exportable: true,
    deletable: true,
    draftStatus: true,
    create: true,
    multiEntry: true,
    articleFilters: true,
    pagination: true,
    manualOrder: 'projects',
    bodySearch: true,
    bodyImageUpload: true,
    imageUpload: true,
    imagePicker: true,
    readonlyReason: null,
    deleteUnsupportedReason: null
  },
  bits: {
    collection: 'bits',
    label: ADMIN_CONTENT_COLLECTION_COPY.bits.label,
    consoleSectionHref: '/bits/',
    fixedPage: null,
    visible: true,
    entryWritable: true,
    writable: true,
    exportable: true,
    deletable: true,
    draftStatus: true,
    create: true,
    multiEntry: true,
    articleFilters: true,
    pagination: true,
    manualOrder: null,
    bodySearch: true,
    bodyImageUpload: false,
    imageUpload: true,
    imagePicker: true,
    readonlyReason: null,
    deleteUnsupportedReason: null
  },
  devlog: {
    collection: 'devlog',
    label: ADMIN_CONTENT_COLLECTION_COPY.devlog.label,
    consoleSectionHref: '/devlog/',
    fixedPage: null,
    visible: true,
    entryWritable: true,
    writable: true,
    exportable: true,
    deletable: true,
    draftStatus: true,
    create: true,
    multiEntry: true,
    articleFilters: true,
    pagination: true,
    manualOrder: null,
    bodySearch: true,
    bodyImageUpload: true,
    imageUpload: true,
    imagePicker: true,
    readonlyReason: null,
    deleteUnsupportedReason: null
  },
  about: {
    collection: 'about',
    label: ADMIN_CONTENT_COLLECTION_COPY.about.label,
    consoleSectionHref: '/about/',
    fixedPage: {
      entryId: 'index',
      sourcePath: 'content/about/index.md'
    },
    visible: true,
    entryWritable: true,
    writable: true,
    exportable: true,
    deletable: false,
    draftStatus: false,
    create: false,
    multiEntry: false,
    articleFilters: false,
    pagination: false,
    manualOrder: null,
    bodySearch: true,
    bodyImageUpload: false,
    imageUpload: false,
    imagePicker: false,
    readonlyReason: null,
    deleteUnsupportedReason: '关于页是固定单页，不能在这里删除'
  }
} as const satisfies Record<AdminContentCollectionKey, AdminContentCollectionCapability>;

type CollectionKeysWithCapability<Capability extends keyof AdminContentCollectionCapability> = {
  [Collection in AdminContentCollectionKey]:
    (typeof ADMIN_CONTENT_COLLECTION_CAPABILITIES)[Collection][Capability] extends true
      ? Collection
      : never;
}[AdminContentCollectionKey];

export type AdminContentWriteCollectionKey = CollectionKeysWithCapability<'writable'>;
export type AdminContentEntryWriteCollectionKey = CollectionKeysWithCapability<'entryWritable'>;
export type AdminContentBodyImageUploadCollectionKey = CollectionKeysWithCapability<'bodyImageUpload'>;
export type AdminContentImageUploadCollectionKey = CollectionKeysWithCapability<'imageUpload'>;
export type AdminContentDeletableCollectionKey = CollectionKeysWithCapability<'deletable'>;
export type AdminContentExportableCollectionKey = CollectionKeysWithCapability<'exportable'>;
type AdminContentDraftStatusCollectionKey = CollectionKeysWithCapability<'draftStatus'>;
export type AdminContentCreatableCollectionKey = CollectionKeysWithCapability<'create'>;
export const ADMIN_CONTENT_WRITE_COLLECTION_KEYS = ADMIN_CONTENT_COLLECTION_KEYS
  .filter((collection): collection is AdminContentWriteCollectionKey =>
    ADMIN_CONTENT_COLLECTION_CAPABILITIES[collection].writable);

export const ADMIN_CONTENT_ENTRY_WRITE_COLLECTION_KEYS = ADMIN_CONTENT_COLLECTION_KEYS
  .filter((collection): collection is AdminContentEntryWriteCollectionKey =>
    ADMIN_CONTENT_COLLECTION_CAPABILITIES[collection].entryWritable);

export const ADMIN_CONTENT_BODY_IMAGE_UPLOAD_COLLECTION_KEYS = ADMIN_CONTENT_COLLECTION_KEYS
  .filter((collection): collection is AdminContentBodyImageUploadCollectionKey =>
    ADMIN_CONTENT_COLLECTION_CAPABILITIES[collection].bodyImageUpload);

export const ADMIN_CONTENT_IMAGE_UPLOAD_COLLECTION_KEYS = ADMIN_CONTENT_COLLECTION_KEYS
  .filter((collection): collection is AdminContentImageUploadCollectionKey =>
    ADMIN_CONTENT_COLLECTION_CAPABILITIES[collection].imageUpload);

export const ADMIN_CONTENT_DELETABLE_COLLECTION_KEYS = ADMIN_CONTENT_COLLECTION_KEYS
  .filter((collection): collection is AdminContentDeletableCollectionKey =>
    ADMIN_CONTENT_COLLECTION_CAPABILITIES[collection].deletable);

export const ADMIN_CONTENT_EXPORTABLE_COLLECTION_KEYS = ADMIN_CONTENT_COLLECTION_KEYS
  .filter((collection): collection is AdminContentExportableCollectionKey =>
    ADMIN_CONTENT_COLLECTION_CAPABILITIES[collection].exportable);

export const ADMIN_CONTENT_CREATABLE_COLLECTION_KEYS = ADMIN_CONTENT_COLLECTION_KEYS
  .filter((collection): collection is AdminContentCreatableCollectionKey =>
    ADMIN_CONTENT_COLLECTION_CAPABILITIES[collection].create);

export const getAdminContentCollectionCapability = (
  collection: AdminContentCollectionKey
): AdminContentCollectionCapability =>
  ADMIN_CONTENT_COLLECTION_CAPABILITIES[collection];

export const getAdminContentFixedPageCapability = (
  collection: AdminContentCollectionKey
): AdminContentFixedPageCapability | null =>
  getAdminContentCollectionCapability(collection).fixedPage;

export const isAdminContentCollectionKey = (value: string): value is AdminContentCollectionKey =>
  (ADMIN_CONTENT_COLLECTION_KEYS as readonly string[]).includes(value);

export const isAdminContentWriteCollectionKey = (value: string): value is AdminContentWriteCollectionKey =>
  isAdminContentCollectionKey(value) && getAdminContentCollectionCapability(value).writable;

export const isAdminContentEntryWriteCollectionKey = (value: string): value is AdminContentEntryWriteCollectionKey =>
  isAdminContentCollectionKey(value) && getAdminContentCollectionCapability(value).entryWritable;

export const isAdminContentBodyImageUploadCollectionKey = (value: string): value is AdminContentBodyImageUploadCollectionKey =>
  isAdminContentCollectionKey(value) && getAdminContentCollectionCapability(value).bodyImageUpload;

export const isAdminContentImageUploadCollectionKey = (value: string): value is AdminContentImageUploadCollectionKey =>
  isAdminContentCollectionKey(value) && getAdminContentCollectionCapability(value).imageUpload;

export const isAdminContentDeletableCollectionKey = (value: string): value is AdminContentDeletableCollectionKey =>
  isAdminContentCollectionKey(value) && getAdminContentCollectionCapability(value).deletable;

export const isAdminContentExportableCollectionKey = (value: string): value is AdminContentExportableCollectionKey =>
  isAdminContentCollectionKey(value) && getAdminContentCollectionCapability(value).exportable;

export const isAdminContentDraftStatusCollectionKey = (value: string): value is AdminContentDraftStatusCollectionKey =>
  isAdminContentCollectionKey(value) && getAdminContentCollectionCapability(value).draftStatus;

export const isAdminContentCreatableCollectionKey = (value: string): value is AdminContentCreatableCollectionKey =>
  isAdminContentCollectionKey(value) && getAdminContentCollectionCapability(value).create;

/** 手工排序载体：blog / projects 返回集合名，其余 null；`_order.json` 由此决定渲染入口。 */
export const getAdminContentManualOrderCollection = (
  collection: AdminContentCollectionKey
): AdminContentManualOrderCollection | null =>
  getAdminContentCollectionCapability(collection).manualOrder;

export const isAdminContentManualOrderCollection = (
  value: string
): value is AdminContentManualOrderCollection =>
  value === 'blog' || value === 'projects';
