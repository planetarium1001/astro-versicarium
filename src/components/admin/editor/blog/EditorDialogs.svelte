<script lang="ts">
import type { ComponentProps } from 'svelte';
import type {
  AdminContentBodyImageUploadCollectionKey,
  AdminContentWriteCollectionKey
} from '../../../../lib/admin-console/content-collections';
import type {
  AdminContentWorkspaceEditorValues
} from '../../../../lib/admin-console/content-editor-payload';
import type { AdminContentDialogOptions } from '../../../../lib/admin-console/content-series-options';
import type { WriteFeedbackState } from '../../../../lib/admin-console/content-write-feedback';
import type { AdminContentIssue } from '../shared/content-editor-client';
import ArticleInfoDialog from '../frontmatter/ArticleInfoDialog.svelte';
import GalleryInsertDialog from '../media-insert/GalleryInsertDialog.svelte';
import ImageInsertDialog from '../media-insert/ImageInsertDialog.svelte';
import type { MarkdownInsertPlacement } from '../markdown/markdown-tools';
import type { ImageBlockDraft } from '../media-insert/image-insert-helpers';
import type { GalleryBlockDraft } from '../media-insert/gallery-insert-helpers';
import PublishDialog from './PublishDialog.svelte';
import ConflictDialog from './ConflictDialog.svelte';

type Props = {
  frontmatter: AdminContentWorkspaceEditorValues;
  collection: AdminContentWriteCollectionKey;
  dialogTitle: string;
  fieldsAriaLabel: string;
  frontmatterOpen: boolean;
  /** 保存失败时要露出的组（来自面板状态机的一次性 reveal）。 */
  revealGroupId?: string | null;
  groupOpen?: Readonly<Record<string, boolean>>;
  relativePath: string;
  issues: readonly AdminContentIssue[];
  disabled: boolean;
  frontmatterDirty: boolean;
  canSave: boolean;
  slugPlaceholder: string;
  /** 信息弹窗的选择器数据（由编辑器页 SSR 从内容索引派生，零新增请求）。 */
  dialogOptions?: AdminContentDialogOptions | null;
  publicUrlPreview?: string;
  /** 弹窗内反馈：保存结果与「正文有未保存改动」边界。 */
  writeStatusText?: string;
  writeStatusState?: WriteFeedbackState;
  writeErrors?: readonly string[];
  bodyDirtyHint?: boolean;
  imageInsertOpen: boolean;
  galleryInsertOpen: boolean;
  imageUploadCollection?: AdminContentBodyImageUploadCollectionKey;
  imageEditDraft?: ImageBlockDraft | null;
  galleryEditDraft?: GalleryBlockDraft | null;
  imageInsertEnabled: boolean;
  galleryInsertEnabled: boolean;
  imageUploadEndpoint: string;
  entryId: string;
  publishDialog: ComponentProps<typeof PublishDialog>;
  conflictDialog: ComponentProps<typeof ConflictDialog>;
  onFrontmatterClose: () => void;
  onFrontmatterReset: () => void;
  onFrontmatterSave: () => void | Promise<void>;
  onImageClose: () => void;
  onImageInsert: (text: string, placement?: MarkdownInsertPlacement) => void;
  onGalleryClose: () => void;
  onGalleryInsert: (text: string, placement?: MarkdownInsertPlacement) => void;
  onGalleryRemove?: () => void;
};

let {
  frontmatter = $bindable(),
  collection,
  dialogTitle,
  fieldsAriaLabel,
  frontmatterOpen,
  revealGroupId = null,
  groupOpen = {},
  relativePath,
  issues,
  disabled,
  frontmatterDirty,
  canSave,
  slugPlaceholder,
  dialogOptions = null,
  publicUrlPreview = '',
  writeStatusText = '',
  writeStatusState = 'idle',
  writeErrors = [],
  bodyDirtyHint = false,
  imageInsertOpen,
  galleryInsertOpen,
  imageUploadCollection,
  imageEditDraft = null,
  galleryEditDraft = null,
  imageInsertEnabled,
  galleryInsertEnabled,
  imageUploadEndpoint,
  entryId,
  publishDialog,
  conflictDialog,
  onFrontmatterClose,
  onFrontmatterReset,
  onFrontmatterSave,
  onImageClose,
  onImageInsert,
  onGalleryClose,
  onGalleryInsert,
  onGalleryRemove
}: Props = $props();

let articleInfoDialog = $state<ArticleInfoDialog | null>(null);

export const captureReturnFocus = (trigger?: Element | null) => {
  articleInfoDialog?.captureReturnFocus(trigger);
};
</script>

<ArticleInfoDialog
  bind:this={articleInfoDialog}
  bind:value={frontmatter}
  {collection}
  {dialogTitle}
  {fieldsAriaLabel}
  open={frontmatterOpen}
  {revealGroupId}
  {groupOpen}
  {relativePath}
  {issues}
  {disabled}
  dirty={frontmatterDirty}
  {canSave}
  {slugPlaceholder}
  {publicUrlPreview}
  {writeStatusText}
  {writeStatusState}
  errors={writeErrors}
  {bodyDirtyHint}
  seriesOptions={dialogOptions?.series ?? []}
  versionGroupOptions={dialogOptions?.versionGroups ?? []}
  projectOptions={dialogOptions?.projects ?? []}
  onClose={onFrontmatterClose}
  onReset={onFrontmatterReset}
  onSave={onFrontmatterSave}
/>

<PublishDialog {...publishDialog} />

<ConflictDialog {...conflictDialog} />

{#if imageInsertEnabled}
  <ImageInsertDialog
    open={imageInsertOpen}
    editDraft={imageEditDraft}
    collection={imageUploadCollection ?? 'blog'}
    uploadEndpoint={imageUploadEndpoint}
    {entryId}
    {disabled}
    onClose={onImageClose}
    onInsert={onImageInsert}
  />
{/if}

{#if galleryInsertEnabled}
  <GalleryInsertDialog
    open={galleryInsertOpen}
    editDraft={galleryEditDraft}
    uploadEndpoint={imageUploadEndpoint}
    {entryId}
    {disabled}
    onClose={onGalleryClose}
    onInsert={onGalleryInsert}
    onRemove={onGalleryRemove}
  />
{/if}
