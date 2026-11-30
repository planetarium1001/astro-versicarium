<script lang="ts">
import {
  buildSeriesSelectionPatch,
  getAdminSeriesOptionMeta,
  getSeriesSelectionHint,
  isAdminSeriesSlugValid,
  type AdminContentSeriesOption
} from '../../../../lib/admin-console/content-series-options';
import { slugifyEntryTitle } from '../../../../utils/slug-rules';
import AdminCombobox from './AdminCombobox.svelte';
import type { ComboboxItem } from './combobox-keyboard';

/**
 * 内容系列选择器：combobox + 末项「＋ 新建系列…」的内联表单（不弹二级窗）。
 *
 * 选中规则在 `content-series-options.ts` 的 `buildSeriesSelectionPatch`（表驱动可测）：
 * 换系列才改名称与次序，同一个系列保留作者手改过的值，避免选择器静默覆盖。
 */
type Props = {
  id: string;
  options: readonly AdminContentSeriesOption[];
  series: string;
  seriesName: string;
  seriesOrder: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  /** 编辑态 true：首项是「不加入系列」。 */
  allowClear?: boolean;
  onChange: (patch: { series: string; seriesName: string; seriesOrder: string }) => void;
  onDirty?: () => void;
};

let {
  id,
  options,
  series,
  seriesName,
  seriesOrder,
  disabled = false,
  invalid = false,
  describedBy,
  allowClear = false,
  onChange,
  onDirty = () => {}
}: Props = $props();

let creating = $state(false);
let createName = $state('');
let createError = $state('');

const createFormId = $derived(`${id}-create-form`);
const createSlug = $derived(slugifyEntryTitle(createName));
const createSlugValid = $derived(isAdminSeriesSlugValid(createSlug));

const items = $derived<ComboboxItem[]>([
  ...(allowClear ? [{ value: '', label: '不加入系列' }] : []),
  ...options.map((option) => ({
    value: option.slug,
    label: option.name,
    meta: getAdminSeriesOptionMeta(option),
    keywords: option.slug
  }))
]);

const selectedOption = $derived(options.find((option) => option.slug === series) ?? null);
const hintText = $derived(
  selectedOption ? getSeriesSelectionHint(selectedOption, seriesOrder) : ''
);

const handleChange = (next: string) => {
  const option = options.find((candidate) => candidate.slug === next);
  const patch = option
    ? buildSeriesSelectionPatch({
      current: { series, seriesName, seriesOrder },
      change: { kind: 'option', option }
    })
    : buildSeriesSelectionPatch({
      current: { series, seriesName, seriesOrder },
      change: { kind: 'clear' }
    });
  onChange(patch);
  onDirty();
};

const startCreate = () => {
  creating = true;
  createName = '';
  createError = '';
};

const cancelCreate = () => {
  creating = false;
  createName = '';
  createError = '';
};

const submitCreate = () => {
  const name = createName.trim();
  if (!name) {
    createError = '系列名称不能为空';
    return;
  }
  if (!createSlugValid) {
    createError = '系列标识必须是 kebab-case（允许中文）';
    return;
  }
  const patch = buildSeriesSelectionPatch({
    current: { series, seriesName, seriesOrder },
    change: { kind: 'create', draft: { slug: createSlug, name } }
  });
  creating = false;
  createName = '';
  createError = '';
  onChange(patch);
  onDirty();
};
</script>

<div class="admin-series-picker">
  <AdminCombobox
    {id}
    label="内容系列"
    {items}
    value={series}
    {disabled}
    {invalid}
    {describedBy}
    placeholder="搜索或选择系列"
    emptyText="没有匹配的系列"
    createLabel="＋ 新建系列…"
    onChange={handleChange}
    onCreateRequest={startCreate}
  />

  {#if creating}
    <div id={createFormId} class="admin-combobox__create-form">
      <label class="admin-field">
        <span class="admin-field__label">系列名称</span>
        <input
          class="admin-field__control"
          type="text"
          bind:value={createName}
          placeholder="折腾主机"
          spellcheck="false"
          aria-invalid={createError ? 'true' : undefined}
          {disabled}
        />
      </label>
      <p class="admin-frontmatter-group__hint">
        系列标识：<code>{createSlug || '—'}</code>
        {#if createName.trim() && !createSlugValid}（不是合法的 kebab-case）{/if}
      </p>
      {#if createError}
        <p class="admin-content-editor__error" role="alert">{createError}</p>
      {/if}
      <div class="admin-combobox__create-actions">
        <button class="admin-btn admin-btn--ghost admin-btn--compact" type="button" onclick={cancelCreate}>
          取消
        </button>
        <button
          class="admin-btn admin-btn--primary admin-btn--compact"
          type="button"
          {disabled}
          onclick={submitCreate}
        >
          加入并创建
        </button>
      </div>
    </div>
  {/if}

  {#if hintText}
    <p class="admin-series-picker__hint" data-series-hint>{hintText}</p>
  {/if}
</div>
