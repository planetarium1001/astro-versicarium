import type {
  AdminBlogEditorValues,
  AdminDevlogEditorValues,
  AdminProjectsEditorValues
} from '../../../../lib/admin-console/content-editor-payload';
import type { EditorOutlineBlogSourceItem } from '../markdown/editor-outline-helpers';
import type { AdminContentDialogOptions } from '../../../../lib/admin-console/content-series-options';

/** 列表型集合（blog / projects / devlog）共用同一套工作区壳层。 */
type ListWorkspaceEditorValues =
  | AdminBlogEditorValues
  | AdminProjectsEditorValues
  | AdminDevlogEditorValues;

type BaseListEditorShellProps = {
  collection: 'blog' | 'projects' | 'devlog';
  endpoint: string;
  exportEndpoint: string;
  deleteEndpoint: string;
  previewEndpoint: string;
  imageUploadEndpoint: string;
  returnHref: string;
  entryId: string;
  relativePath: string;
  defaultPublicSlug: string;
  revision: string;
  initialArticleInfoOpen?: boolean;
  /**
   * 前台地址（含 base 前缀）。页头「前台查看」与发布回执共用它，
   * 由 `AdminContentEditPage.astro` 用 `getAdminContentEntryPublicPath` 算好注入。
   */
  publicHref?: string | undefined;
  /** 信息弹窗的系列 / 版本组 / 项目选项（编辑器页 SSR 从内容索引导出）。 */
  dialogOptions?: AdminContentDialogOptions | null | undefined;
};

export type BlogEditorShellProps = BaseListEditorShellProps & {
  initialFrontmatter: ListWorkspaceEditorValues;
  initialBody: string;
  BlogOutlineItems?: EditorOutlineBlogSourceItem[];
};
