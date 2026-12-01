<script lang="ts">
import type {
  AdminContentCollectionKey
} from '../../../../lib/admin-console/content-collections';
import type {
  AdminContentWorkspaceEditorValues
} from '../../../../lib/admin-console/content-editor-payload';
import type { BitsCardAuthorInput } from '../../../../lib/bits-card-view-model';
import {
  getAdminContentFieldLabel
} from '../../../../lib/admin-console/content-copy';
import {
  getFrontmatterFieldLabel,
  resolveFrontmatterGroups
} from '../../../../lib/admin-console/frontmatter-layout';
import {
  getAdminSeriesMemberPositionText,
  getAdminVersionGroupMemberPositionText
} from '../../../../lib/admin-console/content-series-options';
import type {
  AdminContentSeriesOption,
  AdminProjectOption,
  AdminVersionGroupOption
} from '../../../../lib/admin-console/content-series-options';
import { getAdminImageFieldPreviewSrc } from '../../../../lib/admin-console/image-params';
import {
  formatSiteNowDateTimeText,
  formatSiteTodayDateText,
  formatSiteTodayDateTimeText,
  getDateTimeFieldHint,
  getDateTimeInputErrorMessage
} from '../../../../lib/admin-console/datetime-field';
import {
  getEntryTimezoneHint,
  getEntryTimezoneInfo,
  getTimeZoneOptions,
  resolveEntryTimeZone
} from '../../../../lib/admin-console/date-field';
import { parseContentDateInput } from '../../../../utils/date-only';
import { getSiteTimezone } from '../../../../utils/site-timezone';
import AdminCombobox from './AdminCombobox.svelte';
import AdminDateField from './AdminDateField.svelte';
import AdminDateTimeField from './AdminDateTimeField.svelte';
import AdminFieldGroup from './AdminFieldGroup.svelte';
import AdminSeriesPicker from './AdminSeriesPicker.svelte';
import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';
import FrontmatterTagsInput from './FrontmatterTagsInput.svelte';
import type { ComboboxItem } from './combobox-keyboard';
import {
  isBitsEditorValues,
  isBlogEditorValues,
  isDevlogEditorValues,
  isProjectsEditorValues
} from '../shared/content-editor-adapters';
import {
  getFieldDescribedBy as getSharedFieldDescribedBy,
  getFieldIssueId as getSharedFieldIssueId
} from '../shared/field-issue-a11y';
import {
  frontmatterGroupDataKey,
  isUserFrontmatterGroupToggle,
  resolveFrontmatterGroupOpen,
  shouldResetFrontmatterGroupOpen,
  type FrontmatterPanelGroupState
} from '../shared/frontmatter-panel-state';

type AdminContentIssue = {
  path: string;
  message: string;
};

type Props = {
  value: AdminContentWorkspaceEditorValues;
  collection?: AdminContentCollectionKey;
  issues?: readonly AdminContentIssue[];
  disabled?: boolean;
  entryId?: string;
  showEntryId?: boolean;
  slugPlaceholder?: string;
  /** 解析后的公开地址（只读一行，来自 `defaultPublicSlug`）。 */
  publicUrlPreview?: string;
  /** blog 归属选择器的系列选项（SSR prop，零新增 fetch）。 */
  seriesOptions?: readonly AdminContentSeriesOption[];
  /** blog 版本组选择器。 */
  versionGroupOptions?: readonly AdminVersionGroupOption[];
  /** devlog 项目选择器。 */
  projectOptions?: readonly AdminProjectOption[];
  bitsDefaultAuthor?: BitsCardAuthorInput;
  ariaLabel?: string;
  fieldScope?: 'all' | 'bits-summary';
  /** 保存失败时要露出的组（一次性，不参与自动重开）。 */
  revealGroupId?: string | null;
  /** 初始展开覆盖（来自弹窗状态机）。 */
  groupOpen?: Readonly<Record<string, boolean>>;
  onEntryIdInput?: (value: string) => void;
  onDirty?: () => void;
};

let {
  value = $bindable(),
  collection = 'blog',
  issues = [],
  disabled = false,
  entryId = '',
  showEntryId = false,
  slugPlaceholder = '',
  publicUrlPreview = '',
  seriesOptions = [],
  versionGroupOptions = [],
  projectOptions = [],
  bitsDefaultAuthor = {},
  ariaLabel = '内容字段',
  fieldScope = 'all',
  revealGroupId = null,
  groupOpen = {},
  onEntryIdInput = () => {},
  onDirty = () => {}
}: Props = $props();

const getIssue = (path: string): string =>
  issues.find((issue) => issue.path === path)?.message ?? '';

const getIssueByPrefix = (prefix: string): string =>
  issues.find((issue) => issue.path.startsWith(prefix))?.message ?? '';

const FRONTMATTER_ISSUE_ID_SCOPE = 'admin-frontmatter';

const getFieldIssueId = (path: string): string =>
  getSharedFieldIssueId(FRONTMATTER_ISSUE_ID_SCOPE, path);

const getFieldDescribedBy = (
  path: string,
  issue = getIssue(path),
  extraIds: readonly string[] = []
): string | undefined => getSharedFieldDescribedBy(FRONTMATTER_ISSUE_ID_SCOPE, path, issue, extraIds);

const base = import.meta.env.BASE_URL ?? '/';

/** 字段标签：中文名 + 字段键，方向短语单独进 `.admin-field__label-direction`。 */
const getLabel = (field: string): { text: string; direction: string } =>
  getFrontmatterFieldLabel(collection, field);

const resolved = $derived(resolveFrontmatterGroups({ collection, values: value, issues }));
const groupById = $derived(new Map(resolved.groups.map((group) => [group.id, group] as const)));

// 分组展开：默认值只来自布局（`resolveFrontmatterGroups` → `getInitialFrontmatterGroupOpen`），
// 上层状态机可以一次性覆盖（保存失败 reveal），用户手动开合优先级最高。
const groupDefaults = $derived<FrontmatterPanelGroupState>(
  Object.fromEntries(resolved.groups.map((group) => [group.id, group.open] as const))
);
const groupOverrides = $derived<FrontmatterPanelGroupState>(groupOpen);

// 只记录「用户真的开合过」的组：`<details>` 的 toggle 对程序化写 open 也会触发，
// 把那些回写当用户操作会把默认展开冻死在第一次渲染那一刻（见 isUserFrontmatterGroupToggle）。
let manualGroupOpen = $state<Record<string, boolean>>({});
let lastGroupDataKey = '';

$effect(() => {
  const key = frontmatterGroupDataKey(collection, entryId);
  if (!shouldResetFrontmatterGroupOpen(lastGroupDataKey, key)) return;
  lastGroupDataKey = key;
  manualGroupOpen = {};
});

$effect(() => {
  if (!revealGroupId) return;
  if (manualGroupOpen[revealGroupId]) return;
  manualGroupOpen = { ...manualGroupOpen, [revealGroupId]: true };
});

const isGroupOpen = (groupId: string): boolean =>
  resolveFrontmatterGroupOpen({
    groupId,
    defaults: groupDefaults,
    overrides: groupOverrides,
    manual: manualGroupOpen
  });

const handleGroupToggle = (groupId: string, nextOpen: boolean) => {
  const isUserToggle = isUserFrontmatterGroupToggle({
    groupId,
    nextOpen,
    defaults: groupDefaults,
    overrides: groupOverrides,
    manual: manualGroupOpen
  });
  if (!isUserToggle) return;
  manualGroupOpen = { ...manualGroupOpen, [groupId]: nextOpen };
};

const getGroupIssues = (groupId: string): number => groupById.get(groupId)?.issueCount ?? 0;

/**
 * 时间字段一律按「条目时区」（缺省站点时区）取值与展示：后台可能在不等于站点时区的浏览器里打开，
 * 早先按浏览器本地时区生成 `...T...+08:00` 会把机器写法带进正文。
 */
const siteTimeZone = getSiteTimezone();
const timeZoneOptions = getTimeZoneOptions();
/** 条目时区的原始覆盖值（空串 = 跟随站点）；非法历史值也原样交给输入框让作者修正。 */
const rawEntryTimeZone = $derived.by(() => {
  const record = value as unknown as Record<string, unknown>;
  return typeof record.timezone === 'string' ? record.timezone : '';
});
const entryTimeZone = $derived(resolveEntryTimeZone(rawEntryTimeZone));
const entryTimeZoneInfo = $derived(getEntryTimezoneInfo(rawEntryTimeZone));
const entryTimeZoneHint = $derived(getEntryTimezoneHint());

/** 条目时区控件的 id 前缀：blog / projects / devlog 三个分支共用同一个字段块。 */
const timezoneFieldPrefix = $derived(
  collection === 'projects' ? 'admin-projects' : collection === 'devlog' ? 'admin-devlog' : 'admin-blog'
);

const updateEntryTimeZone = (next: string) => {
  (value as unknown as Record<string, unknown>).timezone = next;
  onDirty?.();
};

/** 日期类字段的人类口径说明：悬停提示、aria 描述与错误句同源。 */
const getDateTimeHint = (field: 'date' | 'publishedAt' | 'updatedAt'): string =>
  getDateTimeFieldHint(field, { timeZone: entryTimeZone });

const getPublishedAtSyncDate = (current: string): string =>
  parseContentDateInput(current, { timeZone: entryTimeZone })?.dateText ?? '';

const getEffectivePublishDateResult = (date: string, publishedAt: string) =>
  parseContentDateInput(publishedAt, { timeZone: entryTimeZone })
  ?? parseContentDateInput(date, { timeZone: entryTimeZone });

const getPublishedAtInputIssue = (current: string): string =>
  current.trim() && !parseContentDateInput(current, { timeZone: entryTimeZone })
    ? getDateTimeInputErrorMessage(entryTimeZone)
    : '';

const getUpdatedAtInputIssue = (current: string, date: string, publishedAt: string): string => {
  const trimmed = current.trim();
  if (!trimmed) return '';

  const result = parseContentDateInput(trimmed, { timeZone: entryTimeZone });
  if (!result) return getDateTimeInputErrorMessage(entryTimeZone);

  const publishDateResult = getEffectivePublishDateResult(date, publishedAt);
  return publishDateResult && result.date.valueOf() < publishDateResult.date.valueOf()
    ? '更新日期不能早于发布日期'
    : '';
};

const publishedAtSyncDate = $derived(
  isBlogEditorValues(value) ? getPublishedAtSyncDate(value.publishedAt) : ''
);
const publishedAtSyncMessage = $derived(
  isBlogEditorValues(value) && publishedAtSyncDate && value.date !== publishedAtSyncDate
    ? `发布日期 ${value.date || '（空）'} 与详细时间的日期 ${publishedAtSyncDate} 不一致，请确认`
    : ''
);
const publishedAtIssue = $derived(
  getIssue('publishedAt') || (isBlogEditorValues(value) ? getPublishedAtInputIssue(value.publishedAt) : '')
);
const updatedAtIssue = $derived(
  getIssue('updatedAt') || (isBlogEditorValues(value) ? getUpdatedAtInputIssue(value.updatedAt, value.date, value.publishedAt) : '')
);

const setPublishedAtNow = () => {
  if (!isBlogEditorValues(value)) return;
  const now = new Date();
  value.date = formatSiteTodayDateText(now, entryTimeZone);
  value.publishedAt = formatSiteNowDateTimeText(now, entryTimeZone);
  onDirty?.();
};

const setUpdatedAtToday = () => {
  if (!isBlogEditorValues(value)) return;
  // 只换日期；原文已有时刻时保留该时刻，避免一键操作静默丢掉精度。
  value.updatedAt = formatSiteTodayDateTimeText(value.updatedAt, new Date(), entryTimeZone);
  onDirty?.();
};

/** 系列：选中后由选择器写三键；「系列名称」默认只读，显式覆盖才可编辑。 */
const selectedSeriesOption = $derived(
  isBlogEditorValues(value)
    ? seriesOptions.find((option) => option.slug === value.series.trim()) ?? null
    : null
);
const seriesDisplayName = $derived(
  isBlogEditorValues(value)
    ? value.seriesName.trim() || selectedSeriesOption?.name || value.series.trim()
    : ''
);

/**
 * 位次提示只用成员真实次序（`seriesOrder` 是 10/20/30 编码，原文不是位次）。
 * 拿不到成员集合时留空：宁可少显示，不要显示错的「第 40 篇」。
 */
const seriesPositionText = $derived(
  isBlogEditorValues(value) && selectedSeriesOption
    ? getAdminSeriesMemberPositionText(selectedSeriesOption, value.seriesOrder)
    : ''
);

const selectedVersionGroupOption = $derived(
  isBlogEditorValues(value)
    ? (versionGroupOptions.find((option) => option.slug === value.versionGroup.trim()) ?? null)
    : null
);

const versionGroupPositionText = $derived(
  isBlogEditorValues(value) && selectedVersionGroupOption
    ? getAdminVersionGroupMemberPositionText(selectedVersionGroupOption, value.versionOrder)
    : ''
);

const handleSeriesChange = (patch: { series: string; seriesName: string; seriesOrder: string }) => {
  if (!isBlogEditorValues(value)) return;
  value.series = patch.series;
  value.seriesName = patch.seriesName;
  value.seriesOrder = patch.seriesOrder;
};

const versionGroupItems = $derived<ComboboxItem[]>(
  versionGroupOptions.map((option) => ({
    value: option.slug,
    label: option.slug,
    meta: option.latestDateText ? `最新 ${option.latestDateText} · ${option.versionCount} 个版本` : `${option.versionCount} 个版本`
  }))
);

const handleVersionGroupChange = (next: string) => {
  if (!isBlogEditorValues(value)) return;
  value.versionGroup = next;
  if (next && !value.versionOrder.trim()) {
    const option = versionGroupOptions.find((candidate) => candidate.slug === next);
    if (option) value.versionOrder = String(option.nextOrder);
  }
  onDirty?.();
};

/**
 * devlog 的「所属项目」：选中同时写显示名与稳定键（治两个自由字符串）。
 *
 * 注意必须是 `$derived.by`：`$derived(表达式)` 的值是表达式本身，传进去工厂函数会让
 * `projectItems` 等于函数 → AdminCombobox 里 `visibleItems.findIndex` 抛错 → devlog 编辑页
 * hydration 整岛降级（ac-1）。`versionGroupItems` 是数组字面量所以没这问题。
 */
const projectItems = $derived.by<ComboboxItem[]>(() => {
  const items: ComboboxItem[] = projectOptions.map((option) => ({
    value: option.slug,
    label: option.title,
    meta: option.latestDateText ? `项目标识 ${option.slug} · 最近 ${option.latestDateText}` : `项目标识 ${option.slug}`,
    keywords: option.slug
  }));
  if (isDevlogEditorValues(value)) {
    const currentSlug = value.projectSlug.trim();
    if (currentSlug && !items.some((item) => item.value === currentSlug)) {
      items.push({
        value: currentSlug,
        label: `历史值：${currentSlug}（不在项目列表）`,
        meta: value.project.trim() || undefined
      });
    }
  }
  return items;
});

const handleProjectChange = (next: string) => {
  if (!isDevlogEditorValues(value)) return;
  const option = projectOptions.find((candidate) => candidate.slug === next);
  value.projectSlug = next;
  value.project = option?.title ?? (next ? value.project.trim() : '');
  onDirty?.();
};

const resolvedPublicPath = $derived.by(() => {
  if (!isBlogEditorValues(value)) return '';
  // 作者写了别名就用别名拼路径；没写才回退到服务端算好的完整公开地址。
  // 两者不能直接相拼：publicUrlPreview 本身已经是 `/blog/<slug>/`，相拼会出 `/blog//blog/x//`。
  const slug = value.slug.trim();
  if (slug) return `/blog/${slug}/`;
  return publicUrlPreview || '/blog/（默认）/';
});

const bitsImagesIssue = $derived(getIssue('imagesText') || getIssueByPrefix('images['));
const bitsAuthorIssue = $derived(getIssue('authorName') || getIssue('authorAvatar'));
const bitsAuthorNameText = $derived(
  isBitsEditorValues(value)
    ? value.authorName.trim() || bitsDefaultAuthor.name?.trim() || '未设置'
    : ''
);
const bitsAuthorAvatarText = $derived(
  isBitsEditorValues(value)
    ? value.authorAvatar.trim() || bitsDefaultAuthor.avatar?.trim() || ''
    : ''
);
const bitsAuthorAvatarPreviewSrc = $derived(
  bitsAuthorAvatarText
    ? getAdminImageFieldPreviewSrc('page.bits.defaultAuthor.avatar', bitsAuthorAvatarText, base)
    : null
);
const bitsAuthorAvatarFallback = $derived(
  Array.from(bitsAuthorNameText.trim()).at(0)?.toUpperCase() ?? '?'
);
</script>

{#snippet entryTimezoneField()}
  <div class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('timezone'))}>
    <div class="admin-editor-frontmatter__label-row admin-editor-frontmatter__label-row--with-action">
      <span id={`${timezoneFieldPrefix}-timezone-label`} class="admin-field__label">{getLabel('timezone').text}</span>
      {#if rawEntryTimeZone.trim()}
        <button
          class="admin-editor-frontmatter__text-action"
          type="button"
          {disabled}
          onclick={() => updateEntryTimeZone('')}
        >跟随站点</button>
      {/if}
    </div>
    <div class="admin-editor-frontmatter__timezone">
      <input
        id={`${timezoneFieldPrefix}-timezone`}
        class="admin-field__control"
        name="timezone"
        type="text"
        list={`${timezoneFieldPrefix}-timezone-options`}
        value={rawEntryTimeZone}
        placeholder={`跟随站点（${siteTimeZone}）`}
        spellcheck="false"
        autocomplete="off"
        aria-labelledby={`${timezoneFieldPrefix}-timezone-label`}
        aria-invalid={getIssue('timezone') ? 'true' : undefined}
        aria-describedby={getFieldDescribedBy('timezone', getIssue('timezone'), [`${timezoneFieldPrefix}-timezone-hint`])}
        {disabled}
        oninput={(event) => updateEntryTimeZone(event.currentTarget.value)}
      />
      <datalist id={`${timezoneFieldPrefix}-timezone-options`}>
        {#each timeZoneOptions as zone (zone)}
          <option value={zone}></option>
        {/each}
      </datalist>
      <span
        class="admin-badge admin-editor-frontmatter__timezone-offset"
        data-tone="neutral"
        data-admin-entry-timezone={entryTimeZoneInfo.timeZoneLabel}
        title={`日期按 ${entryTimeZoneInfo.timeZoneLabel} 解释与回显`}
      >生效 {entryTimeZoneInfo.offsetLabel}</span>
    </div>
    <p id={`${timezoneFieldPrefix}-timezone-hint`} class="admin-frontmatter-group__hint">{entryTimeZoneHint}</p>
    <p id={getFieldIssueId('timezone')} class="admin-content-editor__error" hidden={!getIssue('timezone')}>{getIssue('timezone')}</p>
  </div>
{/snippet}

<aside
  class="admin-editor-frontmatter"
  data-frontmatter-collection={collection}
  aria-label={ariaLabel}
>
  {#if collection === 'blog' && isBlogEditorValues(value)}
    <div class="admin-editor-frontmatter__fields">
      <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('title'))}>
        <span class="admin-field__label">{getLabel('title').text}</span>
        <input
          class="admin-field__control"
          name="title"
          type="text"
          bind:value={value.title}
          aria-invalid={getIssue('title') ? 'true' : undefined}
          aria-describedby={getFieldDescribedBy('title')}
          {disabled}
        />
        <p id={getFieldIssueId('title')} class="admin-content-editor__error" hidden={!getIssue('title')}>{getIssue('title')}</p>
      </label>

      {#if showEntryId}
        <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('entryId'))}>
          <span class="admin-field__label">源文件名（决定目录名）</span>
          <input
            class="admin-field__control"
            name="entryId"
            type="text"
            value={entryId}
            spellcheck="false"
            aria-invalid={getIssue('entryId') ? 'true' : undefined}
            aria-describedby={getFieldDescribedBy('entryId')}
            {disabled}
            oninput={(event) => onEntryIdInput(event.currentTarget.value)}
          />
          <p id={getFieldIssueId('entryId')} class="admin-content-editor__error" hidden={!getIssue('entryId')}>{getIssue('entryId')}</p>
        </label>
      {/if}

      <div class="admin-frontmatter-grid">
        {#each resolved.groups as group (group.id)}
          <AdminFieldGroup
            id={group.id}
            title={group.title}
            titleEn={group.titleEn}
            summary={group.summary}
            issueCount={getGroupIssues(group.id)}
            open={isGroupOpen(group.id)}
            onToggle={(next) => handleGroupToggle(group.id, next)}
          >
            {#if group.id === 'time'}
              <div class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('date'))}>
                <!-- 用 span+aria-labelledby 而不是 label[for]：Chromium 会把 label 的 hover/click
                     转发给被标注控件，label 又被网格拉满整行，于是「悬停/点击标签文字」会点亮并触发
                     整行的日期控件。可访问名保持逐字不变（面访问名见 tests/admin-frontmatter-hover-contract）。 -->
                <span id="admin-blog-date-label" class="admin-field__label">{getLabel('date').text}</span>
                <AdminDateField
                  id="admin-blog-date"
                  bind:value={value.date}
                  {disabled}
                  invalid={Boolean(getIssue('date'))}
                  describedBy={getFieldDescribedBy('date', getIssue('date'), ['admin-blog-date-hint'])}
                  labelledBy="admin-blog-date-label"
                  timeZone={entryTimeZone}
                  onDirty={onDirty}
                />
                <p id="admin-blog-date-hint" class="admin-frontmatter-group__hint">{getDateTimeHint('date')}</p>
                <p id={getFieldIssueId('date')} class="admin-content-editor__error" hidden={!getIssue('date')}>{getIssue('date')}</p>
              </div>

              {@render entryTimezoneField()}

              <div class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(publishedAtIssue)}>
                <div class="admin-editor-frontmatter__label-row admin-editor-frontmatter__label-row--with-action">
                  <span class="admin-editor-frontmatter__label-help">
                    <span id="admin-blog-published-at-label" class="admin-field__label">{getLabel('publishedAt').text}（可选）</span>
                    <button
                      class="admin-editor-frontmatter__hint-trigger"
                      type="button"
                      aria-label="详细时间说明"
                      aria-describedby="admin-blog-published-at-tip"
                    >
                      <AdminEditorIcon name="info" size={13} strokeWidth={2} />
                    </button>
                    <span id="admin-blog-published-at-tip" class="admin-editor-frontmatter__tooltip" role="tooltip">
                      {getDateTimeHint('publishedAt')}
                    </span>
                  </span>
                  <button
                    class="admin-editor-frontmatter__text-action"
                    type="button"
                    onclick={setPublishedAtNow}
                    {disabled}
                  >
                    设为当前
                  </button>
                </div>
                <AdminDateTimeField
                  id="admin-blog-published-at"
                  name="publishedAt"
                  bind:value={value.publishedAt}
                  {disabled}
                  invalid={Boolean(publishedAtIssue)}
                  labelledBy="admin-blog-published-at-label"
                  ariaDescribedby={getFieldDescribedBy('publishedAt', publishedAtIssue, ['admin-blog-published-at-tip'])}
                  timeZone={entryTimeZone}
                  onDirty={onDirty}
                />
              </div>

              <p id={getFieldIssueId('publishedAt')} class="admin-editor-frontmatter__note admin-editor-frontmatter__note--error admin-editor-frontmatter__note--wide" hidden={!publishedAtIssue}>
                {publishedAtIssue}
              </p>
              <p class="admin-editor-frontmatter__note admin-editor-frontmatter__note--wide" hidden={!publishedAtSyncMessage}>
                {publishedAtSyncMessage}
              </p>

              <details class="admin-frontmatter-group__nested admin-field--span-2">
                <summary>{getLabel('updatedAt').text}（可选）</summary>
                <div class="admin-field admin-content-editor__field" class:is-invalid={Boolean(updatedAtIssue)}>
                  <div class="admin-editor-frontmatter__label-row admin-editor-frontmatter__label-row--with-action">
                    <span class="admin-editor-frontmatter__label-help">
                      <span id="admin-blog-updated-at-label" class="admin-field__label">{getLabel('updatedAt').text}</span>
                      <button
                        class="admin-editor-frontmatter__hint-trigger"
                        type="button"
                        aria-label="更新日期说明"
                        aria-describedby="admin-blog-updated-at-tip"
                      >
                        <AdminEditorIcon name="info" size={13} strokeWidth={2} />
                      </button>
                      <span id="admin-blog-updated-at-tip" class="admin-editor-frontmatter__tooltip" role="tooltip">
                        {getDateTimeHint('updatedAt')}
                      </span>
                    </span>
                    <button
                      class="admin-editor-frontmatter__text-action"
                      type="button"
                      onclick={setUpdatedAtToday}
                      {disabled}
                    >
                      设为今日
                    </button>
                  </div>
                  <AdminDateTimeField
                    id="admin-blog-updated-at"
                    name="updatedAt"
                    bind:value={value.updatedAt}
                    {disabled}
                    invalid={Boolean(updatedAtIssue)}
                    labelledBy="admin-blog-updated-at-label"
                    ariaDescribedby={getFieldDescribedBy('updatedAt', updatedAtIssue, ['admin-blog-updated-at-tip'])}
                    timeZone={entryTimeZone}
                    onDirty={onDirty}
                  />
                  <p id={getFieldIssueId('updatedAt')} class="admin-editor-frontmatter__note admin-editor-frontmatter__note--error" hidden={!updatedAtIssue}>
                    {updatedAtIssue}
                  </p>
                </div>
              </details>
            {:else if group.id === 'publish'}
              <!-- 发布组没有控件：状态由组头摘要与页脚 radio 表达，组体留空触发 `:empty` 过渡（ac-27）。 -->
            {:else if group.id === 'display'}
              <label class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('description'))}>
                <span class="admin-field__label">{getLabel('description').text}</span>
                <textarea
                  class="admin-field__control"
                  name="description"
                  bind:value={value.description}
                  rows="3"
                  aria-invalid={getIssue('description') ? 'true' : undefined}
                  aria-describedby={getFieldDescribedBy('description')}
                  {disabled}
                ></textarea>
                <p id={getFieldIssueId('description')} class="admin-content-editor__error" hidden={!getIssue('description')}>{getIssue('description')}</p>
              </label>

              <div class="admin-field admin-content-editor__field admin-field--two-thirds" class:is-invalid={Boolean(getIssue('tags'))}>
                <label class="admin-field__label" for="admin-blog-tags">{getLabel('tags').text}</label>
                <FrontmatterTagsInput
                  id="admin-blog-tags"
                  bind:value={value.tagsText}
                  {disabled}
                  invalid={Boolean(getIssue('tags'))}
                  ariaDescribedby={getFieldDescribedBy('tags')}
                  onDirty={onDirty}
                />
                <p id={getFieldIssueId('tags')} class="admin-content-editor__error" hidden={!getIssue('tags')}>{getIssue('tags')}</p>
              </div>

              <label class="admin-field admin-content-editor__field admin-field--third" class:is-invalid={Boolean(getIssue('badge'))}>
                <span class="admin-field__label" title="列表中的分类标签">{getLabel('badge').text}</span>
                <input
                  class="admin-field__control"
                  name="badge"
                  type="text"
                  bind:value={value.badge}
                  aria-invalid={getIssue('badge') ? 'true' : undefined}
                  aria-describedby={getFieldDescribedBy('badge')}
                  {disabled}
                />
                <p id={getFieldIssueId('badge')} class="admin-content-editor__error" hidden={!getIssue('badge')}>{getIssue('badge')}</p>
              </label>
            {:else if group.id === 'ownership'}
              <div class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('series') || getIssue('seriesName') || getIssue('seriesOrder'))}>
                <span class="admin-field__label">{getLabel('series').text}</span>
                <p class="admin-frontmatter-group__hint">同一主题下并列的独立文章，按次序阅读。</p>
                <AdminSeriesPicker
                  id="admin-blog-series"
                  options={seriesOptions}
                  series={value.series}
                  seriesName={value.seriesName}
                  seriesOrder={value.seriesOrder}
                  {disabled}
                  invalid={Boolean(getIssue('series') || getIssue('seriesName') || getIssue('seriesOrder'))}
                  describedBy={getFieldDescribedBy('series')}
                  allowClear
                  onChange={handleSeriesChange}
                  onDirty={onDirty}
                />
                <p id={getFieldIssueId('series')} class="admin-content-editor__error" hidden={!getIssue('series')}>{getIssue('series')}</p>
                <p id={getFieldIssueId('seriesName')} class="admin-content-editor__error" hidden={!getIssue('seriesName')}>{getIssue('seriesName')}</p>
                <p id={getFieldIssueId('seriesOrder')} class="admin-content-editor__error" hidden={!getIssue('seriesOrder')}>{getIssue('seriesOrder')}</p>
              </div>

              {#if value.series.trim()}
                <div class="admin-field admin-content-editor__field admin-field--half" class:is-invalid={Boolean(getIssue('seriesOrder'))}>
                  <span class="admin-field__label">
                    {getLabel('seriesOrder').text}
                    {#if getLabel('seriesOrder').direction}
                      <span class="admin-field__label-direction">（{getLabel('seriesOrder').direction}）</span>
                    {/if}
                  </span>
                  <input
                    class="admin-field__control"
                    name="seriesOrder"
                    type="number"
                    min="0"
                    step="1"
                    value={value.seriesOrder}
                    aria-invalid={getIssue('seriesOrder') ? 'true' : undefined}
                    aria-describedby={getFieldDescribedBy('seriesOrder')}
                    {disabled}
                    oninput={(event) => {
                      // 不用 bind:value：Svelte 会把 number 输入绑定成 number，而编辑器字段袋全是字符串。
                      value.seriesOrder = event.currentTarget.value;
                      onDirty?.();
                    }}
                  />
                  <p class="admin-frontmatter-group__hint">系列内的阅读次序，从 1 开始；留空排在该系列最后。{#if seriesPositionText}本条是{seriesPositionText}。{/if}</p>
                </div>

                <div class="admin-field admin-content-editor__field admin-field--half">
                  <span class="admin-field__label">{getLabel('seriesName').text}</span>
                  <div class="admin-frontmatter-group__readonly">{seriesDisplayName || '未设置'}</div>
                  <details class="admin-frontmatter-group__nested">
                    <summary>覆盖本条的系列名称</summary>
                    <input
                      class="admin-field__control"
                      name="seriesName"
                      type="text"
                      bind:value={value.seriesName}
                      placeholder={selectedSeriesOption?.name ?? ''}
                      aria-invalid={getIssue('seriesName') ? 'true' : undefined}
                      aria-describedby={getFieldDescribedBy('seriesName')}
                      {disabled}
                      oninput={onDirty}
                    />
                  </details>
                </div>
              {/if}

              <div class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('versionGroup'))}>
                <span class="admin-field__label">{getLabel('versionGroup').text}</span>
                <p class="admin-frontmatter-group__hint">同一篇文章的多个版本共用这个标识。</p>
                <AdminCombobox
                  id="admin-blog-version-group"
                  label="版本组"
                  items={versionGroupItems}
                  value={value.versionGroup}
                  {disabled}
                  invalid={Boolean(getIssue('versionGroup'))}
                  describedBy={getFieldDescribedBy('versionGroup')}
                  placeholder="搜索或选择版本组"
                  emptyText="没有任何版本组"
                  onChange={handleVersionGroupChange}
                />
                <p id={getFieldIssueId('versionGroup')} class="admin-content-editor__error" hidden={!getIssue('versionGroup')}>{getIssue('versionGroup')}</p>
                {#if versionGroupItems.length === 0}
                  <p class="admin-frontmatter-group__hint">要新建版本请用列表「更多 → 新建版本」；这里只选已有版本组。</p>
                {/if}
                <details class="admin-frontmatter-group__nested">
                  <summary>手动输入标识</summary>
                  <input
                    class="admin-field__control"
                    name="versionGroup"
                    type="text"
                    bind:value={value.versionGroup}
                    spellcheck="false"
                    placeholder="theme-introduction"
                    aria-invalid={getIssue('versionGroup') ? 'true' : undefined}
                    aria-describedby={getFieldDescribedBy('versionGroup')}
                    {disabled}
                    oninput={onDirty}
                  />
                </details>
              </div>

              <div class="admin-field admin-content-editor__field admin-field--third" class:is-invalid={Boolean(getIssue('versionOrder'))}>
                <span class="admin-field__label">
                  {getLabel('versionOrder').text}
                  {#if getLabel('versionOrder').direction}
                    <span class="admin-field__label-direction">（{getLabel('versionOrder').direction}）</span>
                  {/if}
                </span>
                <input
                  class="admin-field__control"
                  name="versionOrder"
                  type="number"
                  min="0"
                  step="1"
                  value={value.versionOrder}
                  aria-invalid={getIssue('versionOrder') ? 'true' : undefined}
                  aria-describedby={getFieldDescribedBy('versionOrder')}
                  {disabled}
                  oninput={(event) => {
                    value.versionOrder = event.currentTarget.value;
                    onDirty?.();
                  }}
                />
                <p class="admin-frontmatter-group__hint">同一天发布多个版本时使用：数字大的排在前面，成为最新版。留空按 0。{#if versionGroupPositionText}本条是{versionGroupPositionText}。{/if}</p>
                <p id={getFieldIssueId('versionOrder')} class="admin-content-editor__error" hidden={!getIssue('versionOrder')}>{getIssue('versionOrder')}</p>
              </div>

              <div class="admin-field admin-content-editor__field admin-field--third" class:is-invalid={Boolean(getIssue('versionLabel'))}>
                <span class="admin-field__label">{getLabel('versionLabel').text}</span>
                <input class="admin-field__control" name="versionLabel" type="text" bind:value={value.versionLabel} spellcheck="false" placeholder="v2.0.0" {disabled} />
                <p id={getFieldIssueId('versionLabel')} class="admin-content-editor__error" hidden={!getIssue('versionLabel')}>{getIssue('versionLabel')}</p>
              </div>

              <div class="admin-field admin-content-editor__field admin-field--third" class:is-invalid={Boolean(getIssue('versionName'))}>
                <span class="admin-field__label">{getLabel('versionName').text}</span>
                <input class="admin-field__control" name="versionName" type="text" bind:value={value.versionName} spellcheck="false" placeholder="稳定版" {disabled} />
                <p id={getFieldIssueId('versionName')} class="admin-content-editor__error" hidden={!getIssue('versionName')}>{getIssue('versionName')}</p>
              </div>

              <details class="admin-frontmatter-group__nested admin-field--span-2">
                <summary>{getLabel('versionSummary').text}（可选，显示在版本历史抽屉）</summary>
                <div class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('versionSummary'))}>
                  <textarea class="admin-field__control" name="versionSummary" rows="2" bind:value={value.versionSummary} {disabled}></textarea>
                  <p id={getFieldIssueId('versionSummary')} class="admin-content-editor__error" hidden={!getIssue('versionSummary')}>{getIssue('versionSummary')}</p>
                </div>
              </details>
            {:else if group.id === 'seo'}
              <div class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('slug'))}>
                <label class="admin-field__label" for="admin-blog-slug">{getLabel('slug').text}（可选）</label>
                <input
                  id="admin-blog-slug"
                  class="admin-field__control"
                  name="slug"
                  type="text"
                  bind:value={value.slug}
                  placeholder={slugPlaceholder}
                  spellcheck="false"
                  aria-invalid={getIssue('slug') ? 'true' : undefined}
                  aria-describedby={getFieldDescribedBy('slug')}
                  {disabled}
                />
                <p class="admin-frontmatter-group__hint">公开地址 <code>{resolvedPublicPath}</code></p>
                <p id={getFieldIssueId('slug')} class="admin-content-editor__error" hidden={!getIssue('slug')}>{getIssue('slug')}</p>
              </div>

              <label class="admin-field admin-content-editor__field admin-field--half" class:is-invalid={Boolean(getIssue('ogImage'))}>
                <span class="admin-field__label">{getLabel('ogImage').text}</span>
                <input
                  class="admin-field__control"
                  name="ogImage"
                  type="text"
                  bind:value={value.ogImage}
                  spellcheck="false"
                  placeholder="./images/og.webp 或 https://..."
                  aria-invalid={getIssue('ogImage') ? 'true' : undefined}
                  aria-describedby={getFieldDescribedBy('ogImage')}
                  {disabled}
                />
                <p id={getFieldIssueId('ogImage')} class="admin-content-editor__error" hidden={!getIssue('ogImage')}>{getIssue('ogImage')}</p>
              </label>

              <label class="admin-field admin-content-editor__field admin-field--half" class:is-invalid={Boolean(getIssue('ogImageAlt'))}>
                <span class="admin-field__label">{getLabel('ogImageAlt').text}</span>
                <input
                  class="admin-field__control"
                  name="ogImageAlt"
                  type="text"
                  bind:value={value.ogImageAlt}
                  spellcheck="false"
                  aria-invalid={getIssue('ogImageAlt') ? 'true' : undefined}
                  aria-describedby={getFieldDescribedBy('ogImageAlt')}
                  {disabled}
                />
                <p id={getFieldIssueId('ogImageAlt')} class="admin-content-editor__error" hidden={!getIssue('ogImageAlt')}>{getIssue('ogImageAlt')}</p>
              </label>
            {/if}
          </AdminFieldGroup>
        {/each}
      </div>
    </div>
  {:else if collection === 'bits' && isBitsEditorValues(value)}
    <div class="admin-editor-frontmatter__fields">
      <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('title'))}>
        <span class="admin-field__label">标题（可选）</span>
        <input
          class="admin-field__control"
          name="title"
          type="text"
          bind:value={value.title}
          aria-invalid={getIssue('title') ? 'true' : undefined}
          aria-describedby={getFieldDescribedBy('title')}
          oninput={onDirty}
          {disabled}
        />
        <p id={getFieldIssueId('title')} class="admin-content-editor__error" hidden={!getIssue('title')}>{getIssue('title')}</p>
      </label>

      {#if fieldScope !== 'bits-summary'}
        <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('date'))}>
          <span class="admin-field__label">发布时间</span>
          <input
            class="admin-field__control"
            name="date"
            type="text"
            bind:value={value.date}
            aria-invalid={getIssue('date') ? 'true' : undefined}
            aria-describedby={getFieldDescribedBy('date')}
            {disabled}
          />
          <p id={getFieldIssueId('date')} class="admin-content-editor__error" hidden={!getIssue('date')}>{getIssue('date')}</p>
        </label>
      {/if}

      {#if fieldScope !== 'bits-summary' || bitsAuthorIssue}
        <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('authorName'))}>
          <span class="admin-field__label">作者名（单条覆盖）</span>
          <input
            class="admin-field__control"
            name="authorName"
            type="text"
            bind:value={value.authorName}
            aria-invalid={getIssue('authorName') ? 'true' : undefined}
            aria-describedby={getFieldDescribedBy('authorName')}
            oninput={onDirty}
            {disabled}
          />
          <p id={getFieldIssueId('authorName')} class="admin-content-editor__error" hidden={!getIssue('authorName')}>{getIssue('authorName')}</p>
        </label>

        <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('authorAvatar'))}>
          <span class="admin-field__label">作者头像（单条覆盖）</span>
          <input
            class="admin-field__control"
            name="authorAvatar"
            type="text"
            bind:value={value.authorAvatar}
            placeholder="author/avatar.png"
            spellcheck="false"
            aria-invalid={getIssue('authorAvatar') ? 'true' : undefined}
            aria-describedby={getFieldDescribedBy('authorAvatar')}
            oninput={onDirty}
            {disabled}
          />
          <p id={getFieldIssueId('authorAvatar')} class="admin-content-editor__error" hidden={!getIssue('authorAvatar')}>{getIssue('authorAvatar')}</p>
        </label>
      {/if}

      <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('description'))}>
        <span class="admin-field__label">摘要</span>
        <textarea
          class="admin-field__control"
          name="description"
          bind:value={value.description}
          rows="3"
          aria-invalid={getIssue('description') ? 'true' : undefined}
          aria-describedby={getFieldDescribedBy('description')}
          oninput={onDirty}
          {disabled}
        ></textarea>
        <p id={getFieldIssueId('description')} class="admin-content-editor__error" hidden={!getIssue('description')}>{getIssue('description')}</p>
      </label>

      {#if fieldScope === 'bits-summary' && !bitsAuthorIssue}
        <div class="admin-field admin-content-editor__field">
          <span class="admin-field__label">作者（只读）</span>
          <div class="admin-editor-frontmatter__readonly-author" role="group" aria-label="作者（只读）">
            <span class="admin-editor-frontmatter__readonly-author-avatar" aria-hidden="true">
              {#if bitsAuthorAvatarPreviewSrc}
                <img src={bitsAuthorAvatarPreviewSrc} alt="" loading="lazy" decoding="async" />
              {:else}
                <span>{bitsAuthorAvatarFallback}</span>
              {/if}
            </span>
            <div class="admin-editor-frontmatter__readonly-author-copy">
              <strong class="admin-editor-frontmatter__readonly-author-name">{bitsAuthorNameText}</strong>
              <code class="admin-editor-frontmatter__readonly-author-path" title={bitsAuthorAvatarText || '未设置'}>
                {bitsAuthorAvatarText || '未设置'}
              </code>
            </div>
          </div>
        </div>
      {/if}

      {#if fieldScope !== 'bits-summary'}
        <div class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('tags'))}>
          <label class="admin-field__label" for="admin-bits-tags">标签</label>
          <FrontmatterTagsInput
            id="admin-bits-tags"
            bind:value={value.tagsText}
            {disabled}
            invalid={Boolean(getIssue('tags'))}
            ariaDescribedby={getFieldDescribedBy('tags')}
            onDirty={onDirty}
          />
          <p id={getFieldIssueId('tags')} class="admin-content-editor__error" hidden={!getIssue('tags')}>{getIssue('tags')}</p>
        </div>

        <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(bitsImagesIssue)}>
          <span class="admin-field__label">图片 JSON</span>
          <textarea
            class="admin-field__control"
            name="imagesText"
            bind:value={value.imagesText}
            rows="8"
            spellcheck="false"
            aria-invalid={bitsImagesIssue ? 'true' : undefined}
            aria-describedby={getFieldDescribedBy('imagesText', bitsImagesIssue)}
            {disabled}
          ></textarea>
          <p id={getFieldIssueId('imagesText')} class="admin-content-editor__error" hidden={!bitsImagesIssue}>{bitsImagesIssue}</p>
        </label>
      {/if}
    </div>
  {:else if collection === 'projects' && isProjectsEditorValues(value)}
    <div class="admin-editor-frontmatter__fields">
      <div class="admin-frontmatter-grid">
        {#each resolved.groups as group (group.id)}
          <AdminFieldGroup
            id={group.id}
            title={group.title}
            titleEn={group.titleEn}
            summary={group.summary}
            issueCount={getGroupIssues(group.id)}
            open={isGroupOpen(group.id)}
            onToggle={(next) => handleGroupToggle(group.id, next)}
          >
            {#if group.id === 'time'}
              <div class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('date'))}>
                <span id="admin-projects-date-label" class="admin-field__label">{getLabel('date').text}</span>
                <AdminDateField
                  id="admin-projects-date"
                  bind:value={value.date}
                  {disabled}
                  invalid={Boolean(getIssue('date'))}
                  describedBy={getFieldDescribedBy('date', getIssue('date'), ['admin-projects-date-hint'])}
                  labelledBy="admin-projects-date-label"
                  timeZone={entryTimeZone}
                  onDirty={onDirty}
                />
                <p id="admin-projects-date-hint" class="admin-frontmatter-group__hint">{getDateTimeHint('date')}</p>
                <p id={getFieldIssueId('date')} class="admin-content-editor__error" hidden={!getIssue('date')}>{getIssue('date')}</p>
              </div>

              {@render entryTimezoneField()}
            {:else if group.id === 'publish'}
              <!-- 同上：组体为空，`publish` 组只保留一行组头。 -->
            {:else if group.id === 'display'}
              <label class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('title'))}>
                <span class="admin-field__label">{getLabel('title').text}</span>
                <input class="admin-field__control" name="title" type="text" bind:value={value.title} oninput={onDirty} aria-invalid={getIssue('title') ? 'true' : undefined} {disabled} />
                <p id={getFieldIssueId('title')} class="admin-content-editor__error" hidden={!getIssue('title')}>{getIssue('title')}</p>
              </label>

              <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('subtitle'))}>
                <span class="admin-field__label">{getLabel('subtitle').text}（可选）</span>
                <input class="admin-field__control" name="subtitle" type="text" bind:value={value.subtitle} oninput={onDirty} {disabled} />
                <p id={getFieldIssueId('subtitle')} class="admin-content-editor__error" hidden={!getIssue('subtitle')}>{getIssue('subtitle')}</p>
              </label>

              <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('type'))}>
                <span class="admin-field__label">{getLabel('type').text}</span>
                <input class="admin-field__control" name="type" type="text" bind:value={value.type} oninput={onDirty} placeholder="开源 / 实验" {disabled} />
                <p id={getFieldIssueId('type')} class="admin-content-editor__error" hidden={!getIssue('type')}>{getIssue('type')}</p>
              </label>

              <label class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('description'))}>
                <span class="admin-field__label">{getLabel('description').text}</span>
                <textarea
                  class="admin-field__control"
                  name="description"
                  bind:value={value.description}
                  rows="3"
                  aria-invalid={getIssue('description') ? 'true' : undefined}
                  {disabled}
                ></textarea>
                <p id={getFieldIssueId('description')} class="admin-content-editor__error" hidden={!getIssue('description')}>{getIssue('description')}</p>
              </label>
            {:else if group.id === 'seo'}
              <label class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('slug'))}>
                <span class="admin-field__label">{getAdminContentFieldLabel('slug', 'projects')}（可选，发布后不要修改）</span>
                <input
                  class="admin-field__control"
                  name="slug"
                  type="text"
                  bind:value={value.slug}
                  spellcheck="false"
                  placeholder="content-workflow"
                  aria-invalid={getIssue('slug') ? 'true' : undefined}
                  aria-describedby={getFieldDescribedBy('slug')}
                  oninput={onDirty}
                  {disabled}
                />
                <p id={getFieldIssueId('slug')} class="admin-content-editor__error" hidden={!getIssue('slug')}>{getIssue('slug')}</p>
              </label>

              <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('icon'))}>
                <span class="admin-field__label">{getLabel('icon').text}（可选）</span>
                <input class="admin-field__control" name="icon" type="text" bind:value={value.icon} oninput={onDirty} placeholder="images/projects/demo/icon.webp" {disabled} />
                <p id={getFieldIssueId('icon')} class="admin-content-editor__error" hidden={!getIssue('icon')}>{getIssue('icon')}</p>
              </label>

              <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('image'))}>
                <span class="admin-field__label">{getLabel('image').text}（可选）</span>
                <input class="admin-field__control" name="image" type="text" bind:value={value.image} oninput={onDirty} placeholder="images/projects/demo/cover.webp" {disabled} />
                <p id={getFieldIssueId('image')} class="admin-content-editor__error" hidden={!getIssue('image')}>{getIssue('image')}</p>
              </label>
            {/if}
          </AdminFieldGroup>
        {/each}
      </div>
    </div>
  {:else if collection === 'devlog' && isDevlogEditorValues(value)}
    <div class="admin-editor-frontmatter__fields">
      <div class="admin-frontmatter-grid">
        {#each resolved.groups as group (group.id)}
          <AdminFieldGroup
            id={group.id}
            title={group.title}
            titleEn={group.titleEn}
            summary={group.summary}
            issueCount={getGroupIssues(group.id)}
            open={isGroupOpen(group.id)}
            onToggle={(next) => handleGroupToggle(group.id, next)}
          >
            {#if group.id === 'time'}
              <div class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('date'))}>
                <span id="admin-devlog-date-label" class="admin-field__label">{getLabel('date').text}</span>
                <AdminDateField
                  id="admin-devlog-date"
                  bind:value={value.date}
                  {disabled}
                  invalid={Boolean(getIssue('date'))}
                  describedBy={getFieldDescribedBy('date', getIssue('date'), ['admin-devlog-date-hint'])}
                  labelledBy="admin-devlog-date-label"
                  timeZone={entryTimeZone}
                  onDirty={onDirty}
                />
                <p id="admin-devlog-date-hint" class="admin-frontmatter-group__hint">{getDateTimeHint('date')}</p>
                <p id={getFieldIssueId('date')} class="admin-content-editor__error" hidden={!getIssue('date')}>{getIssue('date')}</p>
              </div>

              {@render entryTimezoneField()}
            {:else if group.id === 'publish'}
              <!-- 同上：组体为空，`publish` 组只保留一行组头。 -->
            {:else if group.id === 'display'}
              <label class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('title'))}>
                <span class="admin-field__label">{getLabel('title').text}</span>
                <input class="admin-field__control" name="title" type="text" bind:value={value.title} oninput={onDirty} aria-invalid={getIssue('title') ? 'true' : undefined} {disabled} />
                <p id={getFieldIssueId('title')} class="admin-content-editor__error" hidden={!getIssue('title')}>{getIssue('title')}</p>
              </label>

              <label class="admin-field admin-content-editor__field" class:is-invalid={Boolean(getIssue('kind'))}>
                <span class="admin-field__label">{getLabel('kind').text}（完全开放，如 feature / fix）</span>
                <input class="admin-field__control" name="kind" type="text" bind:value={value.kind} oninput={onDirty} {disabled} />
                <p id={getFieldIssueId('kind')} class="admin-content-editor__error" hidden={!getIssue('kind')}>{getIssue('kind')}</p>
              </label>

              <label class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('description'))}>
                <span class="admin-field__label">{getLabel('description').text}（可选，列表项截断显示）</span>
                <textarea
                  class="admin-field__control"
                  name="description"
                  bind:value={value.description}
                  rows="3"
                  aria-invalid={getIssue('description') ? 'true' : undefined}
                  {disabled}
                ></textarea>
                <p id={getFieldIssueId('description')} class="admin-content-editor__error" hidden={!getIssue('description')}>{getIssue('description')}</p>
              </label>
            {:else if group.id === 'ownership'}
              <div class="admin-field admin-content-editor__field admin-field--span-2" class:is-invalid={Boolean(getIssue('project') || getIssue('projectSlug'))}>
                <span class="admin-field__label">{getLabel('project').text}</span>
                <p class="admin-frontmatter-group__hint">选择项目会同时写入「{getLabel('project').text}」与「{getLabel('projectSlug').text}」，目录取项目标识。</p>
                <AdminCombobox
                  id="admin-devlog-project"
                  label={getAdminContentFieldLabel('project', 'devlog')}
                  items={projectItems}
                  value={value.projectSlug}
                  {disabled}
                  invalid={Boolean(getIssue('project') || getIssue('projectSlug'))}
                  describedBy={getFieldDescribedBy('projectSlug')}
                  placeholder="搜索或选择项目"
                  emptyText="没有可选项目"
                  onChange={handleProjectChange}
                />
                <p id={getFieldIssueId('project')} class="admin-content-editor__error" hidden={!getIssue('project')}>{getIssue('project')}</p>
                <p id={getFieldIssueId('projectSlug')} class="admin-content-editor__error" hidden={!getIssue('projectSlug')}>{getIssue('projectSlug')}</p>
              </div>

              <div class="admin-field admin-content-editor__field">
                <span class="admin-field__label">{getLabel('project').text}（显示名，只读）</span>
                <div class="admin-frontmatter-group__readonly">{value.project || '未设置'}</div>
              </div>

              <div class="admin-field admin-content-editor__field">
                <span class="admin-field__label">{getLabel('projectSlug').text}（只读）</span>
                <div class="admin-frontmatter-group__readonly">{value.projectSlug || '未设置'}</div>
              </div>
            {/if}
          </AdminFieldGroup>
        {/each}
      </div>
    </div>
  {/if}
</aside>
