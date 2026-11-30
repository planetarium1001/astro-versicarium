<script lang="ts">
  import { ADMIN_CONTENT_FIELD_COPY } from '../../../../lib/admin-console/content-copy';
  import { derivePublishState, getPublishStateBadgeLabel } from '../../../../lib/admin-console/content-publish-checklist';

  type Props = {
    values: Record<string, unknown>;
    /** 与页面头「前台查看」逐字一致的地址。 */
    publicHref: string;
  };

  let { values, publicHref }: Props = $props();

  const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
  const publishState = $derived(derivePublishState(values as { draft?: boolean }));
  const title = $derived(text(values.title));
  const description = $derived(text(values.description));
  const dateText = $derived(text(values.publishedAt) || text(values.date));
  const updatedText = $derived(text(values.updatedAt));
  const ogImage = $derived(text(values.ogImage));
</script>

<section class="admin-editor-preview-meta" data-admin-preview-meta aria-label="页面信息预览">
  <h2 class="admin-sr-only">页面信息预览</h2>
  <p class="admin-editor-preview-meta__kicker">页面信息 · 来自未保存内容</p>
  <dl class="admin-editor-preview-meta__list">
    <div class="admin-editor-preview-meta__row">
      <dt>{ADMIN_CONTENT_FIELD_COPY.title}</dt>
      <dd data-state={title ? 'ok' : 'missing'}>{title || '（未填写标题）'}</dd>
    </div>
    <div class="admin-editor-preview-meta__row">
      <dt>状态</dt>
      <dd data-admin-preview-publish-state={publishState}>{getPublishStateBadgeLabel(publishState)}</dd>
    </div>
    <div class="admin-editor-preview-meta__row">
      <dt>公开地址</dt>
      <dd><code>{publicHref}</code></dd>
    </div>
    <div class="admin-editor-preview-meta__row">
      <dt>发布日期</dt>
      <dd>{dateText || '未设置'}{updatedText ? ` · 更新于 ${updatedText}` : ''}</dd>
    </div>
    <div class="admin-editor-preview-meta__row">
      <dt>{ADMIN_CONTENT_FIELD_COPY.description}</dt>
      <dd data-state={description ? 'ok' : 'missing'}>{description || '摘要：未填写'}</dd>
    </div>
    <div class="admin-editor-preview-meta__row">
      <dt>{ADMIN_CONTENT_FIELD_COPY.ogImage}</dt>
      <dd>
        {#if ogImage}
          <code>{ogImage}</code>
        {:else}
          未设置分享图（分享卡无大图）
        {/if}
      </dd>
    </div>
  </dl>
</section>
