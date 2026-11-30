<script lang="ts">
import { onMount, tick } from 'svelte';
import type {
  AdminBitsEditorValues,
  AdminContentEditorPayload,
  AdminBlogEditorValues,
  AdminDevlogEditorValues,
  AdminProjectsEditorValues
} from '../../../../lib/admin-console/content-editor-payload';
import {
  isAdminContentDeletableCollectionKey,
  type AdminContentDeletableCollectionKey
} from '../../../../lib/admin-console/content-delete-contract';
import type { BitsCardAuthorInput } from '../../../../lib/bits-card-view-model';
import {
  getPayloadDeleteResult,
  getPayloadEditorPayload,
  getPayloadErrors,
  getPayloadIssues,
  isPayloadOk,
  parseResponseBody,
  type AdminContentIssue
} from '../../../../scripts/admin-content/entry-transport';
import {
  closeClosestAdminDetailsMenu,
  initAdminDetailsMenus
} from '../../../../scripts/admin-content/details-menu';
import { createWithBase } from '../../../../utils/format';
import { flattenEntryIdToSlug } from '../../../../utils/slug-rules';
import {
  ADMIN_CONTENT_ACTION_COPY,
  ADMIN_CONTENT_COLLECTION_COPY
} from '../../../../lib/admin-console/content-copy';
import {
  EMPTY_ADMIN_CONTENT_DIALOG_OPTIONS,
  type AdminContentDialogOptions
} from '../../../../lib/admin-console/content-series-options';
import ArticleInfoDialog from '../frontmatter/ArticleInfoDialog.svelte';
import AdminCreateEntryDialog from '../frontmatter/AdminCreateEntryDialog.svelte';
import {
  CONTENT_LIST_ACTION_FEEDBACK_DELETED,
  CONTENT_LIST_ACTION_FEEDBACK_SAVED,
  storeContentListActionFeedback,
  takeContentListActionFeedback,
  type ContentListActionFeedback
} from '../shared/content-list-feedback';
import type { AdminStatusFeedbackOptions, StatusState } from './content-action-feedback';
import { dispatchAdminContentStatus } from './content-action-status-events';
import {
  clearFrontmatterDialogStatus,
  createFrontmatterDialogStatus,
  setFrontmatterDialogStatus,
  type FrontmatterDialogStatus
} from '../shared/frontmatter-panel-state';
import { saveContentEntry } from '../shared/content-editor-client';
import { isBitsEditorValues, isBlogEditorValues } from '../shared/content-editor-adapters';

type ContentInfoCollection = Extract<
  AdminContentDeletableCollectionKey,
  'blog' | 'projects' | 'bits' | 'devlog'
>;
type ContentInfoFrontmatter =
  | AdminBlogEditorValues
  | AdminProjectsEditorValues
  | AdminBitsEditorValues
  | AdminDevlogEditorValues;
type ContentInfoPayload = Extract<AdminContentEditorPayload, { collection: ContentInfoCollection }>;

/**
 * 新建触发属性。不要加入 `data-admin-content-bits-create-action`：bits 由
 * BitsCreateAction.svelte 独占，两套 document 级 click 处理器匹配同一属性时会同时弹窗。
 */
const CREATE_TRIGGER_SELECTOR = [
  '[data-admin-content-create-action]',
  '[data-admin-content-projects-create-action]',
  '[data-admin-content-devlog-create-action]'
].join(', ');

/** SSR 会给所有 create 按钮写 `disabled`，这里要按集合分别解除。 */
const ALL_CREATE_TRIGGER_SELECTOR = [
  CREATE_TRIGGER_SELECTOR,
  '[data-admin-content-bits-create-action]'
].join(', ');

type Props = {
  base?: string;
  endpoint: string;
  createEndpoint: string;
  createVersionEndpoint: string;
  deleteEndpoint: string;
  bitsDefaultAuthor?: BitsCardAuthorInput;
  /** SSR 预计算的系列 / 版本组 / 项目选项（零新增 fetch）。 */
  dialogOptions?: AdminContentDialogOptions;
};

let {
  base = '/',
  endpoint,
  createEndpoint,
  createVersionEndpoint,
  deleteEndpoint,
  bitsDefaultAuthor = {},
  dialogOptions = EMPTY_ADMIN_CONTENT_DIALOG_OPTIONS
}: Props = $props();

let dialog = $state<ArticleInfoDialog | null>(null);
let createDialog = $state<AdminCreateEntryDialog | null>(null);
let open = $state(false);
let createOpen = $state(false);
let createCollection = $state<'blog' | 'projects' | 'devlog'>('blog');
/**
 * 弹窗内状态行：值来自同一个 setStatus，避免「状态只在背景条里」。
 * 文案与状态必须成对归位——只 dispatch 背景条不清这里，成功加载后弹窗会一直留着「正在加载」。
 */
let dialogStatus = $state<FrontmatterDialogStatus>(createFrontmatterDialogStatus());
let busy = $state(false);
let loadingEntry = $state(false);
let loadRequestId = 0;
let selectedCollection = $state<ContentInfoCollection>('blog');
let selectedEntryId = $state('');
let selectedDefaultPublicSlug = $state('');
let revision = $state('');
let baselineFrontmatter = $state<ContentInfoFrontmatter | null>(null);
let frontmatter = $state<ContentInfoFrontmatter | null>(null);
let issues = $state<AdminContentIssue[]>([]);
let errors = $state<string[]>([]);

const createEmptyBlogFrontmatter = (): AdminBlogEditorValues => ({
  title: '',
  description: '',
  date: '',
  publishedAt: '',
  updatedAt: '',
  tagsText: '',
  draft: false,
  slug: '',
  versionGroup: '',
  versionLabel: '',
  versionName: '',
  versionSummary: '',
  versionOrder: '',
  series: '',
  seriesName: '',
  seriesOrder: '',
  ogImage: '',
  ogImageAlt: '',
  badge: ''
});

const createEmptyProjectsFrontmatter = (): AdminProjectsEditorValues => ({
  title: '',
  subtitle: '',
  description: '',
  type: '',
  icon: '',
  image: '',
  slug: '',
  date: '',
  draft: false
});

const createEmptyDevlogFrontmatter = (): AdminDevlogEditorValues => ({
  title: '',
  date: '',
  project: '',
  projectSlug: '',
  kind: '',
  description: '',
  draft: false
});

const createEmptyBitsFrontmatter = (): AdminBitsEditorValues => ({
  title: '',
  description: '',
  date: '',
  tagsText: '',
  draft: false,
  authorName: '',
  authorAvatar: '',
  imagesText: ''
});

const createEmptyInfoFrontmatter = (collection: ContentInfoCollection): ContentInfoFrontmatter => {
  if (collection === 'bits') return createEmptyBitsFrontmatter();
  if (collection === 'projects') return createEmptyProjectsFrontmatter();
  if (collection === 'devlog') return createEmptyDevlogFrontmatter();
  return createEmptyBlogFrontmatter();
};

const cloneInfoFrontmatter = <Values extends ContentInfoFrontmatter>(value: Values): Values => ({ ...value });

const isEqualInfoFrontmatter = (
  left: ContentInfoFrontmatter | null,
  right: ContentInfoFrontmatter | null
): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

const isContentInfoCollection = (value: string): value is ContentInfoCollection =>
  value === 'blog' || value === 'projects' || value === 'bits' || value === 'devlog';

const dirty = $derived(!isEqualInfoFrontmatter(frontmatter, baselineFrontmatter));
const canSave = $derived(Boolean(frontmatter) && !busy && dirty);
const withBase = $derived(createWithBase(base));

const getEditSlugPlaceholder = (): string => {
  const fallbackSlug = selectedEntryId ? flattenEntryIdToSlug(selectedEntryId) : '';
  const defaultSlug = selectedDefaultPublicSlug || fallbackSlug;
  return defaultSlug ? `留空使用默认：${defaultSlug}` : '';
};

const slugPlaceholder = $derived(getEditSlugPlaceholder());

const clearStatus = () => {
  dispatchAdminContentStatus('idle', '');
  dialogStatus = clearFrontmatterDialogStatus();
};
const setStatus = (
  state: StatusState,
  text: string,
  options: AdminStatusFeedbackOptions = {}
) => {
  dispatchAdminContentStatus(state, text, options);
  dialogStatus = setFrontmatterDialogStatus(state, text);
};

const buildEntryEndpoint = (collection: AdminContentDeletableCollectionKey, entryId: string): string => {
  const url = new URL(endpoint, window.location.href);
  url.searchParams.set('collection', collection);
  url.searchParams.set('entryId', entryId);
  return url.toString();
};

const reloadContentList = (feedback: ContentListActionFeedback) => {
  storeContentListActionFeedback(feedback);
  window.location.reload();
};

const closeDialog = () => {
  if (loadingEntry) {
    loadRequestId += 1;
    loadingEntry = false;
    busy = false;
    clearStatus();
  }
  open = false;
  closeInfoTruncated();
};

const openCreateDialog = async (trigger: HTMLElement, collection: ContentInfoCollection) => {
  if (busy) {
    errors = [];
    setStatus('warn', '操作进行中');
    return;
  }
  // bits 新建由 BitsCreateAction 独占（见文件头注释），这里只接 blog / projects / devlog。
  if (collection === 'bits') return;

  open = false;
  createOpen = false;
  createCollection = collection;
  clearStatus();

  await tick();
  createDialog?.captureReturnFocus(trigger);
  createOpen = true;
};

const handleEntryCreated = (editHref: string) => {
  createOpen = false;
  setStatus('ok', '已创建草稿，正在打开编辑页…');
  window.location.assign(withBase(editHref));
};

const handleCreateDialogClose = () => {
  createOpen = false;
  clearStatus();
};

/** 打开 / 关闭信息弹窗时重置上一次的字段级 / 非字段级状态（含状态行文案与色调）。 */
const closeInfoTruncated = () => {
  dialogStatus = clearFrontmatterDialogStatus();
};

const resetToBaseline = () => {
  if (!baselineFrontmatter) return;
  frontmatter = cloneInfoFrontmatter(baselineFrontmatter);
  issues = [];
  errors = [];
  setStatus('ready', '已还原信息', { autoClear: true });
};

const closeActionMenu = (trigger: HTMLElement) => {
  closeClosestAdminDetailsMenu(trigger, '.admin-content-item__more');
};

const getRowTitle = (trigger: HTMLElement, entryId: string): string => {
  const row = trigger.closest<HTMLElement>('[data-admin-content-item]');
  return row?.querySelector<HTMLElement>('[data-admin-content-row-title]')?.textContent?.trim() || entryId;
};

const getRowCollectionLabel = (trigger: HTMLElement): string =>
  trigger
    .closest<HTMLElement>('.admin-content-module')
    ?.querySelector<HTMLElement>('.admin-content-module__head h3 span')
    ?.textContent
    ?.trim()
  || '该分类';

const getDeletePayload = (
  payload: unknown,
  collection: AdminContentDeletableCollectionKey,
  entryId: string
): AdminContentEditorPayload | null => {
  const entryPayload = getPayloadEditorPayload(payload);
  if (!entryPayload || entryPayload.collection !== collection || entryPayload.entryId !== entryId) return null;
  if (typeof entryPayload.revision !== 'string' || typeof entryPayload.relativePath !== 'string') return null;
  return entryPayload;
};

const getInfoPayload = (
  payload: unknown,
  collection: ContentInfoCollection,
  entryId: string
): ContentInfoPayload | null => {
  const entryPayload = getPayloadEditorPayload(payload);
  if (!entryPayload || entryPayload.collection !== collection || entryPayload.entryId !== entryId) return null;
  if (!isBlogEditorValues(entryPayload.values) && !isBitsEditorValues(entryPayload.values)) return null;
  return entryPayload;
};

const openEditor = async (collection: ContentInfoCollection, entryId: string, trigger: HTMLElement) => {
  const requestId = loadRequestId + 1;
  loadRequestId = requestId;
  busy = true;
  loadingEntry = true;
  open = false;
  createOpen = false;
  selectedCollection = collection;
  selectedEntryId = entryId;
  selectedDefaultPublicSlug = '';
  revision = '';
  baselineFrontmatter = null;
  frontmatter = createEmptyInfoFrontmatter(collection);
  issues = [];
  errors = [];
  setStatus('loading', '正在加载');

  await tick();
  if (requestId !== loadRequestId) return;
  dialog?.captureReturnFocus(trigger);
  open = true;

  try {
    const response = await fetch(buildEntryEndpoint(collection, entryId), {
      method: 'GET',
      headers: {
        Accept: 'application/json'
      },
      cache: 'no-store'
    });

    const payload = await parseResponseBody(response);
    const entryPayload = getInfoPayload(payload, collection, entryId);
    if (requestId !== loadRequestId) return;

    if (!response.ok || !isPayloadOk(payload) || !entryPayload) {
      const payloadErrors = getPayloadErrors(payload);
      errors = payloadErrors;
      issues = getPayloadIssues(payload);
      loadingEntry = false;
      open = false;
      frontmatter = null;
      setStatus('error', payloadErrors.length > 0 ? '加载失败' : '加载失败，可进入编辑页处理');
      return;
    }

    revision = entryPayload.revision;
    selectedDefaultPublicSlug = entryPayload.defaultPublicSlug;
    baselineFrontmatter = cloneInfoFrontmatter(entryPayload.values);
    frontmatter = cloneInfoFrontmatter(entryPayload.values);
    loadingEntry = false;
    await tick();
    if (requestId !== loadRequestId) return;
    clearStatus();
  } catch {
    if (requestId !== loadRequestId) return;
    errors = [];
    loadingEntry = false;
    open = false;
    frontmatter = null;
    setStatus('error', '加载失败，请稍后重试');
  } finally {
    if (requestId === loadRequestId) {
      loadingEntry = false;
      busy = false;
    }
  }
};

const saveEditor = async () => {
  if (!frontmatter || !selectedEntryId || busy) return;
  const collection = selectedCollection;

  busy = true;
  issues = [];
  errors = [];
  setStatus('loading', '正在保存');

  try {
    const saveCollection = collection === 'blog' && isBlogEditorValues(frontmatter)
      ? 'blog'
      : collection === 'bits' && isBitsEditorValues(frontmatter)
        ? 'bits'
        : null;
    const saveOutcome = saveCollection
      ? await saveContentEntry({
        endpoint,
        collection: saveCollection,
        entryId: selectedEntryId,
        revision,
        frontmatter
      })
      : null;

    if (!saveOutcome) {
      errors = [];
      setStatus('error', '保存响应异常，请检查开发日志');
      return;
    }

    if (saveOutcome.revision && saveOutcome.responseOk) revision = saveOutcome.revision;

    if (!saveOutcome.responseOk || !saveOutcome.payloadOk) {
      issues = saveOutcome.issues;
      const payloadErrors = saveOutcome.errors;
      errors = payloadErrors;
      const state = saveOutcome.status === 409 ? 'warn' : 'error';
      const conflictText = '文件已被别处修改，可重新载入后再保存';
      const fallbackText = saveOutcome.status === 409 ? conflictText : '保存失败，请检查当前表单与磁盘状态';
      setStatus(state, payloadErrors.length > 0 ? (saveOutcome.status === 409 ? conflictText : '保存失败') : fallbackText);
      return;
    }

    const result = saveOutcome.result;
    const latestValues = saveOutcome.latestValues;
    let nextFrontmatter: ContentInfoFrontmatter | null = null;
    if (collection === 'blog' && isBlogEditorValues(latestValues)) {
      nextFrontmatter = latestValues;
    } else if (collection === 'bits' && isBitsEditorValues(latestValues)) {
      nextFrontmatter = latestValues;
    }

    if (!result || !nextFrontmatter) {
      errors = [];
      setStatus('error', '保存响应异常，请检查开发日志');
      return;
    }

    baselineFrontmatter = cloneInfoFrontmatter(nextFrontmatter);
    frontmatter = cloneInfoFrontmatter(nextFrontmatter);
    if (saveOutcome.revision) revision = saveOutcome.revision;
    if (result.changed) {
      reloadContentList(CONTENT_LIST_ACTION_FEEDBACK_SAVED);
      return;
    }
    setStatus('ready', '没有需要保存的改动', { autoClear: true });
  } catch {
    errors = [];
    setStatus('error', '保存请求失败，请稍后重试');
  } finally {
    busy = false;
  }
};

const saveDialog = () => {
  void saveEditor();
};

const deleteEntry = async (trigger: HTMLElement) => {
  if (busy) {
    errors = [];
    setStatus('warn', '操作进行中');
    return;
  }

  const rawCollection = trigger.dataset.collection?.trim() ?? '';
  const entryId = trigger.dataset.entryId?.trim() ?? '';
  const expectedRelativePath = trigger.dataset.relativePath?.trim() ?? '';

  if (!isAdminContentDeletableCollectionKey(rawCollection) || !entryId || !expectedRelativePath) {
    errors = [];
    setStatus('error', '删除信息不完整，请刷新后重试');
    return;
  }

  busy = true;
  errors = [];
  issues = [];
  setStatus('loading', '正在确认删除');

  try {
    // 列表中的 revision 可能已经过期，确认前先读取一次最新文件状态。
    const loadResponse = await fetch(buildEntryEndpoint(rawCollection, entryId), {
      method: 'GET',
      headers: {
        Accept: 'application/json'
      },
      cache: 'no-store'
    });
    const loadPayload = await parseResponseBody(loadResponse);
    const entryPayload = getDeletePayload(loadPayload, rawCollection, entryId);

    if (!loadResponse.ok || !isPayloadOk(loadPayload) || !entryPayload) {
      const payloadErrors = getPayloadErrors(loadPayload);
      errors = payloadErrors;
      issues = getPayloadIssues(loadPayload);
      setStatus('error', payloadErrors.length > 0 ? '删除确认失败' : '删除确认失败，请刷新后重试');
      return;
    }

    if (entryPayload.relativePath !== expectedRelativePath) {
      errors = [];
      setStatus('warn', '列表已过期，请刷新后再删除');
      return;
    }

    const title = getRowTitle(trigger, entryId);
    const confirmed = window.confirm([
      `确认删除《${title}》？`,
      '',
      `类型：${getRowCollectionLabel(trigger)}`,
      `源文件：${entryPayload.relativePath}`,
      '',
      '文件会移到 .trash/content/，之后可从回收站手动恢复。'
    ].join('\n'));

    if (!confirmed) {
      setStatus('ready', '已取消删除', { autoClear: true });
      return;
    }

    setStatus('loading', '正在删除');
    const deleteResponse = await fetch(deleteEndpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json; charset=utf-8'
      },
      cache: 'no-store',
      body: JSON.stringify({
        collection: rawCollection,
        entryId,
        revision: entryPayload.revision,
        expectedRelativePath: entryPayload.relativePath
      })
    });
    const deletePayload = await parseResponseBody(deleteResponse);

    if (!deleteResponse.ok || !isPayloadOk(deletePayload)) {
      const payloadErrors = getPayloadErrors(deletePayload);
      errors = payloadErrors;
      issues = getPayloadIssues(deletePayload);
      const state = deleteResponse.status === 409 ? 'warn' : 'error';
      const conflictText = '文件已被别处修改，请刷新后再删除';
      const fallbackText = deleteResponse.status === 409 ? conflictText : '删除失败，请检查控制台日志';
      setStatus(state, payloadErrors.length > 0 ? (deleteResponse.status === 409 ? conflictText : '删除失败') : fallbackText);
      return;
    }

    const result = getPayloadDeleteResult(deletePayload);
    if (!result || !result.deleted || !result.trashedPath) {
      errors = [];
      setStatus('error', '删除响应异常，请检查开发日志');
      return;
    }

    reloadContentList(CONTENT_LIST_ACTION_FEEDBACK_DELETED);
  } catch {
    errors = [];
    setStatus('error', '删除请求失败，请稍后重试');
  } finally {
    busy = false;
  }
};

const handleClick = (event: MouseEvent) => {
  if (!(event.target instanceof Element)) return;

  const createTrigger = event.target.closest<HTMLElement>(CREATE_TRIGGER_SELECTOR);
  if (createTrigger) {
    event.preventDefault();
    const requestedCollection = createTrigger.dataset.createCollection?.trim() ?? 'blog';
    void openCreateDialog(
      createTrigger,
      isContentInfoCollection(requestedCollection) ? requestedCollection : 'blog'
    );
    return;
  }

  const createVersionTrigger = event.target.closest<HTMLElement>('[data-admin-content-create-version-action]');
  if (createVersionTrigger) {
    event.preventDefault();
    const entryId = (createVersionTrigger.dataset.entryId ?? '').trim();
    if (!entryId) return;
    if (!window.confirm('以该条目所属版本组的最新版为模板，新建一个草稿版本？')) return;
    void (async () => {
      try {
        const response = await fetch(createVersionEndpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ entryId })
        });
        const payload = await response.json() as {
          ok?: boolean;
          errors?: string[];
          result?: { editHref?: string };
        };
        if (!response.ok || !payload.ok || !payload.result?.editHref) {
          dispatchAdminContentStatus('error', payload.errors?.[0] ?? '新建版本失败：请稍后重试');
          return;
        }
        window.location.assign(createWithBase(base)(payload.result.editHref));
      } catch (error) {
        dispatchAdminContentStatus('error', error instanceof Error ? error.message : '新建版本失败');
      }
    })();
    return;
  }

  const deleteTrigger = event.target.closest<HTMLElement>('[data-admin-content-delete-action]');
  if (deleteTrigger) {
    event.preventDefault();
    closeActionMenu(deleteTrigger);
    void deleteEntry(deleteTrigger);
    return;
  }

  const trigger = event.target.closest<HTMLElement>('[data-admin-content-info-action]');
  if (!trigger) return;

  const collection = trigger.dataset.collection?.trim() ?? '';
  const entryId = trigger.dataset.entryId?.trim() ?? '';
  if (!isContentInfoCollection(collection) || !entryId) return;

  event.preventDefault();
  closeActionMenu(trigger);
  void openEditor(collection, entryId, trigger);
};

onMount(() => {
  const feedback = takeContentListActionFeedback();
  if (feedback === CONTENT_LIST_ACTION_FEEDBACK_SAVED) {
    setStatus('ok', '已保存', { autoClear: true });
  } else if (feedback === CONTENT_LIST_ACTION_FEEDBACK_DELETED) {
    setStatus('ok', '已移到回收站', { autoClear: true });
  }
});

$effect(() => {
  document.querySelectorAll<HTMLButtonElement>(ALL_CREATE_TRIGGER_SELECTOR).forEach((button) => {
    button.disabled = busy;
  });
  document.querySelectorAll<HTMLButtonElement>('[data-admin-content-delete-action]').forEach((button) => {
    button.disabled = busy;
  });
});

$effect(() => {
  const cleanupDetailsMenus = initAdminDetailsMenus({
    selector: '.admin-content-item__more'
  });
  document.addEventListener('click', handleClick);
  return () => {
    cleanupDetailsMenus();
    document.removeEventListener('click', handleClick);
  };
});
</script>

{#if frontmatter}
  <ArticleInfoDialog
    bind:this={dialog}
    bind:value={frontmatter}
    collection={selectedCollection}
    {open}
    {issues}
    {errors}
    statusState={dialogStatus.state}
    statusText={open ? dialogStatus.text : ''}
    disabled={busy}
    loading={loadingEntry}
    {dirty}
    {canSave}
    entryId={selectedEntryId}
    {slugPlaceholder}
    publicUrlPreview={selectedDefaultPublicSlug}
    dialogTitle={ADMIN_CONTENT_COLLECTION_COPY[selectedCollection].infoDialogTitle}
    fieldsAriaLabel={ADMIN_CONTENT_COLLECTION_COPY[selectedCollection].fieldsAriaLabel}
    {bitsDefaultAuthor}
    fieldScope={selectedCollection === 'bits' ? 'bits-summary' : 'all'}
    seriesOptions={dialogOptions.series}
    versionGroupOptions={dialogOptions.versionGroups}
    projectOptions={dialogOptions.projects}
    saveLabel={ADMIN_CONTENT_ACTION_COPY.saveInfo}
    onClose={closeDialog}
    onReset={resetToBaseline}
    onSave={saveDialog}
  />
{/if}

{#if createOpen}
  <AdminCreateEntryDialog
    bind:this={createDialog}
    open={createOpen}
    collection={createCollection}
    seriesOptions={dialogOptions.series}
    projectOptions={dialogOptions.projects}
    {createEndpoint}
    {base}
    onClose={handleCreateDialogClose}
    onCreated={handleEntryCreated}
  />
{/if}

{#if errors.length > 0 && !open}
  <div class="admin-content-action-errors" role="alert">
    {#each errors as error}
      <p>{error}</p>
    {/each}
  </div>
{/if}
