import type { AdminContentIssue, AdminContentWriteResult } from '../shared/content-editor-client';
import type { StatusState } from '../shared/editor-shell-helpers';
import type { PublishedAtMode, PublishIntent, PublishReceipt } from '../../../../lib/admin-console/content-publish-checklist';
import type { ConflictChoice, ContentWriteConflict } from '../../../../lib/admin-console/content-write-conflict';

export type EditorShellConflictTheirs = {
  values: Record<string, unknown>;
  body: string;
  revision: string;
};

/**
 * EditorShell（blog/projects/devlog 共用壳）的可变状态。
 *
 * 纯 `.ts` 控制器只能写对象属性，不能给组件的 `let x = $state()` 赋值；因此把
 * 「写盘/发布/冲突/备份/弹窗」这些会影响多项行为的字段收进一个 `$state` 对象，
 * 组件创建它、控制器直接改它，模板照常深度响应式。
 */
export type EditorShellState<TValues extends object> = {
  busy: boolean;
  previewBusy: boolean;
  statusState: StatusState;
  statusText: string;
  errors: string[];
  issues: AdminContentIssue[];
  writeResult: AdminContentWriteResult | null;
  previewHtml: string;
  previewWarnings: string[];
  previewError: string;
  frontmatter: TValues;
  baselineFrontmatter: TValues;
  baselineBody: string;
  body: string;
  currentRevision: string;
  imageInsertOpen: boolean;
  galleryInsertOpen: boolean;
  editingImageBlock: { range: unknown; draft: unknown } | null;
  editingGalleryBlock: { range: unknown; draft: unknown } | null;
  publishDialogOpen: boolean;
  publishIntent: PublishIntent;
  publishedAtMode: PublishedAtMode;
  publishError: string;
  publishReceipt: PublishReceipt | null;
  lastSavedAtText: string;
  conflict: ContentWriteConflict | null;
  conflictDialogOpen: boolean;
  conflictChoice: ConflictChoice;
  conflictError: string;
  pendingPublishIntent: PublishIntent | null;
  conflictTheirs: EditorShellConflictTheirs | null;
  backupHint: { savedAtText: string; stale: boolean } | null;
};
