<script lang="ts">
import type { Snippet } from 'svelte';
import AdminEditorIcon from '../shared/AdminEditorIcon.svelte';

/**
 * 弹窗里的一个分组卡：原生 `<details>` / `<summary>`（本仓已有 7 处同款用法）。
 *
 * `<summary>` 里只放 phrasing 内容（图标 / 文案 / 徽标 / 摘要），不放 button 或 div：
 * 交互元素会污染可访问名并破坏 Enter / Space 语义。展开状态由调用方持有，
 * 用户手动开合通过 `onToggle` 通知，程序不再从 `$effect` 里改回去。
 *
 * 注意：`<details>` 在「程序化写 open」时也会触发 `toggle`（挂载、默认值随值变化都算），
 * 所以 `onToggle` 不能直接当用户操作写进状态；调用方必须用
 * `isUserFrontmatterGroupToggle` 过滤掉这类回写，否则默认展开会被冻在第一次渲染。
 */
type Props = {
  /** 'time' | 'publish' | 'display' | 'ownership' | 'seo' */
  id: string;
  title: string;
  titleEn?: string;
  summary?: string;
  /** 本组字段级问题数；> 0 时组头出现 `N 个问题`。 */
  issueCount?: number;
  open?: boolean;
  children: Snippet;
  onToggle?: (open: boolean) => void;
};

let {
  id,
  title,
  titleEn = '',
  summary = '',
  issueCount = 0,
  open = $bindable(false),
  children,
  onToggle = () => {}
}: Props = $props();

const summaryTitle = $derived(titleEn ? `${title} · ${titleEn}` : title);
</script>

<details
  class="admin-frontmatter-group"
  data-frontmatter-group={id}
  bind:open
  ontoggle={(event) => onToggle(event.currentTarget.open)}
>
  <summary class="admin-frontmatter-group__summary" data-frontmatter-group-summary title={summaryTitle}>
    <span class="admin-frontmatter-group__caret" aria-hidden="true">
      <AdminEditorIcon name="chevron-right" size={13} strokeWidth={2.2} />
    </span>
    <span class="admin-frontmatter-group__title" data-frontmatter-group-title>{title}</span>
    {#if summary}
      <span class="admin-frontmatter-group__digest" data-frontmatter-group-digest>{summary}</span>
    {/if}
    {#if issueCount > 0}
      <span class="admin-frontmatter-group__issues" data-frontmatter-group-issues={issueCount}>
        {issueCount} 个问题
      </span>
    {/if}
  </summary>
  <div class="admin-frontmatter-group__body">
    {@render children()}
  </div>
</details>
