<script lang="ts">
import type {
  AdminBlogEditorValues,
  AdminDevlogEditorValues,
  AdminProjectsEditorValues
} from '../../../../lib/admin-console/content-editor-payload';
import {
  ADMIN_CONTENT_COLLECTION_COPY,
  ADMIN_CONTENT_CREATE_ORDER_COPY
} from '../../../../lib/admin-console/content-copy';
import type {
  AdminContentSeriesOption,
  AdminProjectOption
} from '../../../../lib/admin-console/content-series-options';
import {
  BLOG_PUBLIC_SLUG_RE,
  buildContentEntryId,
  contentSourceEntryIdToPublicEntryId,
  flattenEntryIdToSlug,
  slugifyEntryTitle
} from '../../../../utils/slug-rules';
import { getTodayDateText } from '../../../../lib/admin-console/date-field';
import { createModalDialogFocusController } from '../../../../scripts/admin-console/modal-dialog-focus';
import { bindModalScrollLock } from '../../../../scripts/admin-console/modal-scroll-binding';
import { bindModalBackgroundInert } from '../../../../scripts/admin-console/modal-background-inert';
import { createContentEntry } from '../shared/content-editor-client';
import AdminCombobox from './AdminCombobox.svelte';
import AdminDateField from './AdminDateField.svelte';
import AdminSeriesPicker from './AdminSeriesPicker.svelte';
import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';
import type { ComboboxItem } from './combobox-keyboard';

/**
 * 新建条目弹窗：每个集合只问 3 个输入 + 2 行派生预览。
 *
 * 为什么不复用信息弹窗：新建只关心「标题 / 日期 / 归属」，编辑要 18 个字段；
 * 复用会把「创建一次性问 18 项」继续绑在那个 778 行组件上。两套弹窗共用行为层
 * （焦点陷阱 + 滚动锁 + `.admin-modal` 壳）而不是第三份实现。
 *
 * 草稿：无开关，固定 `draft:true`（服务端 `content-create.ts` 同样强制）。
 */
type Props = {
  open: boolean;
  collection: 'blog' | 'projects' | 'devlog';
  /** blog 归属选择器的系列选项（SSR prop，零新增 fetch）。 */
  seriesOptions?: readonly AdminContentSeriesOption[];
  /** devlog 归属选择器（必选）。 */
  projectOptions?: readonly AdminProjectOption[];
  createEndpoint: string;
  base?: string;
  onClose: () => void;
  onCreated: (editHref: string) => void;
};

let {
  open,
  collection,
  seriesOptions = [],
  projectOptions = [],
  createEndpoint,
  base = '/',
  onClose,
  onCreated
}: Props = $props();

type CreateIssue = { path: string; message: string };

let panelEl = $state<HTMLElement | null>(null);
let titleInputEl = $state<HTMLInputElement | null>(null);
let title = $state('');
let date = $state(getTodayDateText());
let seriesPatch = $state({ series: '', seriesName: '', seriesOrder: '' });
/**
 * 顺序落位失败的可见提示（ac-4）：条目已经建好，但 `_order.json` 的位次没写进去。
 * 出现时必须先让作者看见再进编辑页，否则「新条目排在末尾」没有任何解释。
 */
let orderWarning = $state('');
let pendingEditHref = $state('');
let projectSlug = $state('');
let projectTitle = $state('');
let entryIdEdited = $state(false);
let entryIdInput = $state('');
let busy = $state(false);
let issues = $state<CreateIssue[]>([]);
let errors = $state<string[]>([]);

const dialogTitle = $derived(ADMIN_CONTENT_COLLECTION_COPY[collection].createLabel);
const collectionLabel = $derived(ADMIN_CONTENT_COLLECTION_COPY[collection].label);

const getIssue = (path: string): string => issues.find((issue) => issue.path === path)?.message ?? '';

const derivedEntryId = $derived.by(() => {
  if (entryIdEdited && entryIdInput.trim()) return entryIdInput.trim();
  const trimmedTitle = title.trim();
  if (!trimmedTitle) return '';
  const parsed = /^(\d{4})-(\d{2})-(\d{2})$/u.test(date.trim())
    ? new Date(`${date.trim()}T00:00:00Z`)
    : new Date();
  return buildContentEntryId(Number.isNaN(parsed.valueOf()) ? new Date() : parsed, trimmedTitle);
});

const resolvedProjectSlug = $derived(
  collection === 'devlog' ? projectSlug : ''
);

const resolvedEntryId = $derived(
  collection === 'devlog' && resolvedProjectSlug
    ? `${slugifyEntryTitle(resolvedProjectSlug)}/${derivedEntryId}`
    : derivedEntryId
);

const derivedSourcePath = $derived(
  resolvedEntryId
    ? collection === 'devlog'
      ? `content/devlog/${resolvedEntryId}/`
      : `content/${collection}/${resolvedEntryId}/`
    : collection === 'devlog'
      ? 'content/devlog/<项目标识>/<源文件名>/'
      : `content/${collection}/<源文件名>/`
);

const defaultPublicSlug = $derived(
  resolvedEntryId ? flattenEntryIdToSlug(contentSourceEntryIdToPublicEntryId(resolvedEntryId)) : ''
);

const derivedPublicPath = $derived.by(() => {
  if (collection === 'blog') return defaultPublicSlug ? `/blog/${defaultPublicSlug}/` : '源文件名生成后显示';
  if (collection === 'projects') {
    const slug = projectSlug.trim();
    return slug && BLOG_PUBLIC_SLUG_RE.test(slug) ? `/projects/#${slug}` : `源文件名生成后显示`;
  }
  return '开发日志没有公开详情页';
});

const persistentFieldCount = $derived(collection === 'blog' ? 3 : 3);

const projectItems = $derived<ComboboxItem[]>(projectOptions.map((option) => ({
  value: option.slug,
  label: option.title,
  meta: `项目标识 ${option.slug}`,
  keywords: option.slug
})));

const canSubmit = $derived(
  !busy
  && title.trim().length > 0
  && resolvedEntryId.length > 0
  && (collection !== 'devlog' || Boolean(resolvedProjectSlug))
);

const withBase = (href: string): string => (base === '/' ? href : `${base.replace(/\/$/u, '')}${href}`);

const resetForm = () => {
  title = '';
  date = getTodayDateText();
  seriesPatch = { series: '', seriesName: '', seriesOrder: '' };
  projectSlug = '';
  projectTitle = '';
  entryIdEdited = false;
  entryIdInput = '';
  issues = [];
  errors = [];
  orderWarning = '';
  pendingEditHref = '';
  busy = false;
};

const closeDialog = () => {
  if (busy) return;
  orderWarning = '';
  pendingEditHref = '';
  onClose();
  dialogFocus.restoreFocus();
};

/** 顺序落位失败后作者确认：这时才重置表单并进编辑页（提示不静默消失）。 */
const confirmCreatedAfterWarning = () => {
  const href = pendingEditHref;
  resetForm();
  if (href) onCreated(href);
};

const handleProjectChange = (next: string) => {
  const option = projectOptions.find((candidate) => candidate.slug === next);
  projectSlug = next;
  projectTitle = option?.title ?? '';
};

const handleSeriesChange = (patch: { series: string; seriesName: string; seriesOrder: string }) => {
  seriesPatch = patch;
};

const buildBlogFrontmatter = (): AdminBlogEditorValues => ({
  title: title.trim(),
  description: '',
  date: date.trim(),
  publishedAt: '',
  updatedAt: '',
  timezone: '',
  tagsText: '',
  draft: true,
  slug: '',
  versionGroup: '',
  versionLabel: '',
  versionName: '',
  versionSummary: '',
  versionOrder: '',
  series: seriesPatch.series,
  seriesName: seriesPatch.seriesName,
  seriesOrder: seriesPatch.seriesOrder,
  ogImage: '',
  ogImageAlt: '',
  badge: ''
});

const buildProjectsFrontmatter = (): AdminProjectsEditorValues => ({
  title: title.trim(),
  subtitle: '',
  description: '',
  type: '',
  icon: '',
  image: '',
  slug: projectSlug.trim(),
  date: date.trim(),
  timezone: '',
  draft: true
});

const buildDevlogFrontmatter = (): AdminDevlogEditorValues => ({
  title: title.trim(),
  date: date.trim(),
  project: projectTitle || projectSlug,
  projectSlug: resolvedProjectSlug,
  kind: '',
  description: '',
  timezone: '',
  draft: true
});

const submit = async () => {
  if (!canSubmit) return;
  busy = true;
  issues = [];
  errors = [];

  try {
    const outcome = collection === 'blog'
      ? await createContentEntry({
        endpoint: createEndpoint,
        collection: 'blog',
        entryId: resolvedEntryId,
        frontmatter: buildBlogFrontmatter()
      })
      : collection === 'projects'
        ? await createContentEntry({
          endpoint: createEndpoint,
          collection: 'projects',
          entryId: resolvedEntryId,
          frontmatter: buildProjectsFrontmatter()
        })
        : await createContentEntry({
          endpoint: createEndpoint,
          collection: 'devlog',
          entryId: resolvedEntryId,
          frontmatter: buildDevlogFrontmatter()
        });

    if (!outcome.responseOk || !outcome.payloadOk || !outcome.editHref) {
      issues = outcome.issues;
      errors = outcome.errors;
      return;
    }

    const href = outcome.editHref;
    const warning = outcome.result?.orderWarning ?? '';
    if (warning) {
      // 条目已创建成功，只是顺序位次没写进 `_order.json`：先让作者看见，再决定进编辑页。
      orderWarning = warning;
      pendingEditHref = href;
      return;
    }
    resetForm();
    onCreated(href);
  } catch {
    errors = ['创建请求失败，请稍后重试'];
  } finally {
    busy = false;
  }
};

const handleKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Enter' && event.target === titleInputEl) {
    event.preventDefault();
    void submit();
  }
};

const dialogFocus = createModalDialogFocusController({
  getDialog: () => panelEl,
  getInitialFocus: () => panelEl?.querySelector<HTMLElement>('[data-create-title]') ?? null,
  onClose: closeDialog
});

export const captureReturnFocus = (trigger?: Element | null) => {
  dialogFocus.captureReturnFocus(trigger);
};

$effect(() => {
  if (!open) return;
  dialogFocus.focusInitial();
  document.addEventListener('keydown', dialogFocus.handleKeydown);
  return () => {
    document.removeEventListener('keydown', dialogFocus.handleKeydown);
  };
});

$effect(() => {
  const panel = panelEl;
  if (!panel) return;
  return bindModalScrollLock(panel);
});

$effect(() => {
  if (!open) return;
  const panel = panelEl;
  if (!panel) return;
  return bindModalBackgroundInert(panel);
});

$effect(() => {
  if (open) return;
  resetForm();
});
</script>

{#if open}
  <div class="admin-modal admin-create-entry-dialog" role="presentation" data-create-dialog={collection}>
    <button
      class="admin-modal__backdrop"
      type="button"
      tabindex="-1"
      aria-hidden="true"
      aria-label={`关闭${dialogTitle}`}
      onclick={closeDialog}
    ></button>
    <div
      bind:this={panelEl}
      class="admin-modal__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-create-entry-title"
      tabindex="-1"
    >
      <header class="admin-modal__head">
        <div class="admin-editor-frontmatter-popover__title-wrap">
          <span class="admin-editor-frontmatter-popover__icon" aria-hidden="true">
            <AdminEditorIcon name="plus" size={16} strokeWidth={2} />
          </span>
          <div class="admin-editor-frontmatter-popover__title-copy">
            <h3 id="admin-create-entry-title" class="admin-modal__title admin-content-section-title">{dialogTitle}</h3>
            <span class="admin-editor-frontmatter-popover__source-path">新建{collectionLabel}条目 · 固定为草稿</span>
          </div>
        </div>
        <button
          class="admin-btn admin-btn--ghost admin-btn--compact admin-btn--icon"
          type="button"
          aria-label={`关闭${dialogTitle}`}
          {busy}
          onclick={closeDialog}
        >
          <AdminEditorIcon name="close" size={16} strokeWidth={2} />
        </button>
      </header>

      <div class="admin-modal__body">
        <div class="admin-frontmatter-grid" data-create-fields={persistentFieldCount}>
          <label class="admin-field admin-content-editor__field admin-field--span-2" data-create-field>
            <span class="admin-field__label">标题</span>
            <input
              bind:this={titleInputEl}
              bind:value={title}
              data-create-title
              class="admin-field__control"
              type="text"
              placeholder={`新建${collectionLabel}的标题`}
              disabled={busy}
              aria-invalid={getIssue('title') ? 'true' : undefined}
              onkeydown={handleKeydown}
            />
            <p class="admin-content-editor__error" hidden={!getIssue('title')}>{getIssue('title')}</p>
          </label>

          <div class="admin-field admin-content-editor__field" data-create-field>
            <span class="admin-field__label">发布日期</span>
            <div data-create-date>
              <AdminDateField
                id="admin-create-date"
                bind:value={date}
                disabled={busy}
                invalid={Boolean(getIssue('date'))}
              />
            </div>
            <p class="admin-content-editor__error" hidden={!getIssue('date')}>{getIssue('date')}</p>
          </div>

          {#if collection === 'blog'}
            <div class="admin-field admin-content-editor__field" data-create-field>
              <span class="admin-field__label">内容系列</span>
              <div data-create-series>
                <AdminSeriesPicker
                  id="admin-create-series"
                  options={seriesOptions}
                  series={seriesPatch.series}
                  seriesName={seriesPatch.seriesName}
                  seriesOrder={seriesPatch.seriesOrder}
                  disabled={busy}
                  allowClear
                  onChange={handleSeriesChange}
                />
              </div>
              <p class="admin-content-editor__error" hidden={!getIssue('series')}>{getIssue('series')}</p>
            </div>
          {:else if collection === 'devlog'}
            <div class="admin-field admin-content-editor__field admin-field--span-2" data-create-field>
              <span class="admin-field__label">所属项目（必选）</span>
              <div data-create-project>
                <AdminCombobox
                  id="admin-create-project"
                  label="所属项目"
                  items={projectItems}
                  value={projectSlug}
                  disabled={busy || projectItems.length === 0}
                  invalid={Boolean(getIssue('projectSlug') || getIssue('project'))}
                  placeholder={projectItems.length === 0 ? '没有可选项目，请先创建项目' : '搜索或选择项目'}
                  emptyText="没有可选项目"
                  onChange={handleProjectChange}
                />
              </div>
              {#if projectItems.length === 0}
                <p class="admin-frontmatter-group__hint">
                  先创建一个项目：<a href={withBase('/admin/content/projects/')}>去内容区「项目」新建</a>
                </p>
              {/if}
              <p class="admin-content-editor__error" hidden={!getIssue('projectSlug')}>{getIssue('projectSlug')}</p>
            </div>
          {:else}
            <label class="admin-field admin-content-editor__field" data-create-field>
              <span class="admin-field__label">项目标识（可选，发布后不要修改）</span>
              <input
                class="admin-field__control"
                type="text"
                bind:value={projectSlug}
                spellcheck="false"
                placeholder="content-workflow"
                disabled={busy}
                aria-invalid={getIssue('slug') ? 'true' : undefined}
              />
              <p class="admin-content-editor__error" hidden={!getIssue('slug')}>{getIssue('slug')}</p>
            </label>
          {/if}

          <div class="admin-field admin-content-editor__field admin-field--span-2">
            <span class="admin-field__label">派生预览（只读）</span>
            <dl class="admin-create-entry-dialog__derived">
              <div>
                <dt>源目录</dt>
                <dd data-create-derived-source><code>{derivedSourcePath}</code></dd>
              </div>
              <div>
                <dt>公开地址</dt>
                <dd data-create-derived-public><code>{derivedPublicPath}</code></dd>
              </div>
            </dl>
            <details class="admin-frontmatter-group__nested">
              <summary>手动改源目录名</summary>
              <input
                class="admin-field__control"
                type="text"
                value={entryIdEdited ? entryIdInput : derivedEntryId}
                spellcheck="false"
                disabled={busy}
                oninput={(event) => {
                  entryIdEdited = true;
                  entryIdInput = event.currentTarget.value;
                }}
              />
              <p class="admin-frontmatter-group__hint">改的是磁盘目录名，公开地址仍由「公开地址别名」决定。</p>
            </details>
          </div>
        </div>

        {#if errors.length > 0}
          <div class="admin-modal__feedback" data-create-errors>
            <p class="admin-dialog-feedback__alert" role="alert">创建失败 · 共 {errors.length} 项</p>
            <ul>
              {#each errors as error}
                <li>{error}</li>
              {/each}
            </ul>
          </div>
        {/if}
        {#if issues.length > 0}
          <div class="admin-modal__feedback" role="alert">
            <p class="admin-dialog-feedback__alert">共 {issues.length} 项需要修正</p>
            <ul>
              {#each issues as issue}
                <li>{issue.message}</li>
              {/each}
            </ul>
          </div>
        {/if}
        {#if orderWarning}
          <div class="admin-modal__feedback" data-create-order-warning>
            <p class="admin-dialog-feedback__alert" role="status">
              {ADMIN_CONTENT_CREATE_ORDER_COPY.warningTitle}
            </p>
            <p>{orderWarning}</p>
            <button
              class="admin-btn admin-btn--secondary admin-btn--compact"
              type="button"
              data-create-order-warning-confirm
              onclick={confirmCreatedAfterWarning}
            >{ADMIN_CONTENT_CREATE_ORDER_COPY.warningConfirm}</button>
          </div>
        {:else}
          <p class="admin-frontmatter-group__hint">
            新建条目一律先是草稿；创建后进入编辑页继续写正文，写完在编辑页点「发布」。
          </p>
        {/if}
      </div>

      <footer class="admin-modal__actions admin-create-entry-dialog__actions">
        <button class="admin-btn admin-btn--ghost admin-btn--compact" type="button" onclick={closeDialog} disabled={busy}>
          取消
        </button>
        <button
          class="admin-btn admin-btn--primary admin-btn--compact"
          type="button"
          onclick={() => void submit()}
          disabled={!canSubmit}
        >
          {busy ? '正在创建…' : '创建'}
        </button>
      </footer>
    </div>
  </div>
{/if}
