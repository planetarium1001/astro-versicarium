<script lang="ts">
import {
  composeDateTimeText,
  describeInstant,
  getDateTimeInputErrorMessage,
  splitDateTimeText
} from '../../../../lib/admin-console/datetime-field';
import { getEntryTimezoneInfo } from '../../../../lib/admin-console/date-field';
import AdminDateField from './AdminDateField.svelte';
import AdminTimeField from './AdminTimeField.svelte';

/**
 * 后台日期时间字段：自建日期 + 时间控件（不再渲染原生 `<input type="date|time">`），
 * 按条目时区（缺省站点时区）解释与回显，并显式标注生效时区与偏移。
 *
 * 为什么保留「精确编辑」：历史内容里有 `2026-11-09T03:44:53Z` 这类机器写法，
 * 直接把原文塞进控件会让作者看不见它；这里让原文当唯一事实来源，
 * 控件只负责按条目时区展示，作者真的改动控件时才写回 `YYYY-MM-DD HH:mm` 文本。
 */
type Props = {
  /** 日期控件 id，同时派生时间控件与提示的 id。 */
  id: string;
  /** frontmatter 字段名（publishedAt / updatedAt），用作精确编辑框的 name。 */
  name: string;
  /** frontmatter 原文；作者改动控件后写回站点时区字面量。 */
  value: string;
  disabled?: boolean;
  invalid?: boolean;
  ariaDescribedby?: string | undefined;
  /**
   * 外层字段标签（`<span class="admin-field__label" id=…>`）的 id。
   * 用 aria-labelledby 取代 `<label for>`：Chromium 会把 label 的 hover/click 转发给
   * 被标注控件，而这一行的标签在控件上方 29px，「悬停标签点亮控件」就是那么来的。
   */
  labelledBy?: string | undefined;
  /** 条目时区（IANA）；空串 = 跟随站点时区。解释、回显与快捷项都用它。 */
  timeZone?: string | undefined;
  onDirty?: (() => void) | undefined;
};

let {
  id,
  name,
  value = $bindable(''),
  disabled = false,
  invalid = false,
  ariaDescribedby,
  labelledBy,
  timeZone = '',
  onDirty
}: Props = $props();

const timezone = $derived(getEntryTimezoneInfo(timeZone));
const effectiveTimeZone = $derived(timezone.timeZoneLabel);

const split = $derived(splitDateTimeText(value, { timeZone: effectiveTimeZone }));
const description = $derived(describeInstant(value, { timeZone: effectiveTimeZone }));
// 字段为空时没有可解析的偏移，退回到「此刻」的站点时区偏移，徽标始终能显示 +08:00 这类信息。
const offsetText = $derived(description?.offsetText ?? timezone.offsetText);
const utcHintText = $derived(
  description?.isUtcLiteral
    ? `原文 ${value.trim()} 是 UTC 写法，上面的控件按 ${timezone.timeZoneLabel} 显示为 ${description.localDateTimeText}。`
    : ''
);

const timeId = $derived(`${id}-time`);
// 注意不能派生成 `${id}-label`：外层字段标签（publishedAt / updatedAt）已经占用那个 id，
// 重名会让 aria-labelledby 把同一段文字念两遍（实测可访问名变成「详细时间 publishedAt（可选） 详细时间 publishedAt（可选）」）。
const dateLabelId = $derived(`${id}-date-label`);
const timeLabelId = $derived(`${timeId}-label`);
const dateLabelledBy = $derived(labelledBy ? `${labelledBy} ${dateLabelId}` : dateLabelId);
const exactId = $derived(`${id}-exact`);
const exactErrorId = $derived(`${id}-exact-error`);
const utcHintId = $derived(`${id}-utc`);

// 精确编辑框是本地草稿：只有解析成功才写回 value，避免把半截文本写进 frontmatter。
let committedValue = $state(value);
let exactText = $state(value);
let exactError = $state('');

$effect(() => {
  if (value === committedValue) return;
  committedValue = value;
  exactText = value;
  exactError = '';
});

const commitValue = (nextText: string) => {
  if (nextText === value) return;
  value = nextText;
  committedValue = nextText;
  exactText = nextText;
  onDirty?.();
};

const handleDateChange = (nextDate: string) => {
  if (!nextDate) {
    // 清空日期 = 清空整个时间字段（时间脱离日期没有意义）。
    commitValue('');
    return;
  }
  commitValue(composeDateTimeText(nextDate, splitDateTimeText(value, { timeZone: effectiveTimeZone })?.time ?? ''));
};

const handleTimeChange = (nextTime: string) => {
  const dateText = splitDateTimeText(value, { timeZone: effectiveTimeZone })?.date ?? '';
  if (!dateText) return;
  commitValue(composeDateTimeText(dateText, nextTime));
};

const commitExactText = () => {
  const trimmed = exactText.trim();
  if (!trimmed) {
    exactError = '';
    commitValue('');
    return;
  }
  if (!splitDateTimeText(trimmed, { timeZone: effectiveTimeZone })) {
    // 解析失败不写回：保留上一个有效值，并明确告诉作者这行没有生效。
    exactError = `未写入：${getDateTimeInputErrorMessage(effectiveTimeZone)}`;
    return;
  }
  exactError = '';
  commitValue(trimmed);
};
</script>

<div class="admin-editor-frontmatter__datetime-grid">
  <div class="admin-field" class:is-invalid={invalid}>
    <span id={dateLabelId} class="admin-field__label">日期</span>
    <AdminDateField
      {id}
      value={split?.date ?? ''}
      {disabled}
      {invalid}
      describedBy={ariaDescribedby}
      labelledBy={dateLabelledBy}
      placeholder="选择日期"
      timeZone={effectiveTimeZone}
      onDirty={onDirty}
      onChange={handleDateChange}
    />
  </div>

  <div class="admin-field" class:is-invalid={invalid}>
    <span id={timeLabelId} class="admin-field__label">时间（可留空）</span>
    <AdminTimeField
      id={timeId}
      value={split?.time ?? ''}
      disabled={disabled || !split?.date}
      {invalid}
      describedBy={ariaDescribedby}
      labelledBy={timeLabelId}
      timeZone={effectiveTimeZone}
      onDirty={onDirty}
      onChange={handleTimeChange}
    />
  </div>
</div>

<span class="admin-badge" data-tone="neutral" title="日期按这个条目时区解释与回显">
  时区 {timezone.timeZoneLabel} UTC{offsetText}
</span>

{#if utcHintText}
  <p id={utcHintId}>{utcHintText}</p>
{/if}

<details class="admin-frontmatter-group__nested">
  <summary class="admin-editor-frontmatter__text-action">精确编辑（可粘贴任意受支持写法）</summary>
  <input
    id={exactId}
    class="admin-field__control"
    name={name}
    type="text"
    bind:value={exactText}
    spellcheck="false"
    autocomplete="off"
    placeholder="2026-11-09 14:30"
    aria-invalid={exactError ? 'true' : undefined}
    aria-describedby={exactError ? exactErrorId : utcHintText ? utcHintId : undefined}
    {disabled}
    onchange={commitExactText}
    onblur={commitExactText}
  />
  <p id={exactErrorId} class="admin-content-editor__error" hidden={!exactError}>{exactError}</p>
</details>
