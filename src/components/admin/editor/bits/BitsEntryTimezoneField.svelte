<script lang="ts">
import type { AdminBitsEditorValues } from '../../../../lib/admin-console/content-editor-payload';
import {
  getBitsTimeZoneFieldState,
  getBitsTimeZoneOptions
} from '../../../../lib/admin-console/bits/entry-timezone';
import type { AdminContentIssue } from '../shared/content-editor-client';
import { getFieldDescribedBy, getFieldIssueId } from '../shared/field-issue-a11y';

type Props = {
  value: AdminBitsEditorValues;
  issues?: readonly AdminContentIssue[];
  disabled?: boolean;
  onDirty?: () => void;
};

let {
  value = $bindable(),
  issues = [],
  disabled = false,
  onDirty
}: Props = $props();

const INPUT_ID = 'admin-bits-timezone';
const OPTIONS_ID = 'admin-bits-timezone-options';
const HINT_ID = 'admin-bits-timezone-hint';
const ISSUE_SCOPE = 'admin-bits-timezone';

/**
 * 候选清单只在初始化时算一次：常用项置顶 + 浏览器支持的完整 IANA 清单，
 * 与站点设置页、blog 时间组共用 `utils/timezone.ts` 的同一份，不另外维护时区表。
 */
const timeZoneOptions = getBitsTimeZoneOptions();
const timeZoneState = $derived(getBitsTimeZoneFieldState(value.timezone));
const timeZoneIssue = $derived(issues.find((issue) => issue.path === 'timezone')?.message ?? '');

const updateTimeZone = (next: string) => {
  value = { ...value, timezone: next };
  onDirty?.();
};

/** 清空 = 跟随站点：写盘计划看到空值就把 frontmatter 的 timezone 行删掉。 */
const followSiteTimeZone = () => {
  updateTimeZone('');
};
</script>

<section class="admin-bits-publish admin-bits-publish--timezone" aria-label="条目时区">
  <div class="admin-bits-publish-timezone-row">
    <label class="admin-bits-publish-field__label" for={INPUT_ID}>时区</label>
    <input
      id={INPUT_ID}
      class="admin-field__control admin-bits-publish-timezone-control"
      name="timezone"
      type="text"
      list={OPTIONS_ID}
      value={timeZoneState.raw}
      placeholder={timeZoneState.placeholder}
      spellcheck="false"
      autocomplete="off"
      aria-invalid={timeZoneIssue ? 'true' : undefined}
      aria-describedby={getFieldDescribedBy(ISSUE_SCOPE, 'timezone', timeZoneIssue, [HINT_ID])}
      {disabled}
      oninput={(event) => updateTimeZone(event.currentTarget.value)}
    />
    <datalist id={OPTIONS_ID}>
      {#each timeZoneOptions as zone (zone)}
        <option value={zone}></option>
      {/each}
    </datalist>
    <span
      class="admin-badge admin-editor-frontmatter__timezone-offset"
      data-tone="neutral"
      data-admin-entry-timezone={timeZoneState.effectiveTimeZone}
      title={`日期按 ${timeZoneState.effectiveTimeZone} 解释与回显`}
    >生效 {timeZoneState.offsetLabel}</span>
    {#if timeZoneState.raw.trim()}
      <button
        class="admin-editor-frontmatter__text-action"
        type="button"
        title="删除这一条动态的时区覆盖，改回跟随站点时区"
        {disabled}
        onclick={followSiteTimeZone}
      >跟随站点</button>
    {/if}
  </div>
  <p id={HINT_ID} class="admin-frontmatter-group__hint">{timeZoneState.hintText}</p>
  <p
    id={getFieldIssueId(ISSUE_SCOPE, 'timezone')}
    class="admin-content-editor__error"
    hidden={!timeZoneIssue}
  >{timeZoneIssue}</p>
</section>
