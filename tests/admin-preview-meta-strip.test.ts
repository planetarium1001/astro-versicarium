import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ac-33：单篇编辑页的「页面信息预览」不再显示「归属」行。
 *
 * 仓库没有 @testing-library/svelte，这里按既有约定读源码做契约断言
 * （同 `admin-editor-publish-contract.test.ts`）：删掉的列、留下的六行都写死在一条条断言里，
 * 以后谁把归属行加回来会直接红。
 */
const STRIP = 'src/components/admin/editor/shared/PreviewMetaStrip.svelte';

const readStrip = async (): Promise<string> => readFile(path.join(process.cwd(), STRIP), 'utf8');

describe('单篇预览条：归属只在「修改信息」弹窗与侧栏（ac-33）', () => {
  it('预览条不再渲染归属行，也没有归属派生变量', async () => {
    const source = await readStrip();

    expect(source).not.toContain('归属');
    expect(source).not.toContain('hasOwnership');
    expect(source).not.toContain('内容系列：');
    expect(source).not.toContain('版本组：');
    // 归属字段不从预览条的 values 里派生：删行时一并删掉，避免 noUnusedLocals 报错。
    for (const field of ['series', 'seriesOrder', 'versionGroup', 'versionLabel']) {
      expect(source, `预览条不应再读 ${field}`).not.toContain(field);
    }
  });

  it('仍保留页面信息六行：标题 / 状态 / 公开地址 / 发布日期 / 摘要 / 分享图', async () => {
    const source = await readStrip();

    expect(source).toContain('data-admin-preview-meta');
    expect(source).toContain('aria-label="页面信息预览"');

    const rows = source.match(/class="admin-editor-preview-meta__row"/gu) ?? [];
    expect(rows).toHaveLength(6);

    const rowTokens = [
      'ADMIN_CONTENT_FIELD_COPY.title',
      '<dt>状态</dt>',
      '<dt>公开地址</dt>',
      '<dt>发布日期</dt>',
      'ADMIN_CONTENT_FIELD_COPY.description',
      'ADMIN_CONTENT_FIELD_COPY.ogImage'
    ];
    const indexes = rowTokens.map((token) => source.indexOf(token));
    rowTokens.forEach((token, index) => {
      expect(indexes[index], `缺少预览行：${token}`).toBeGreaterThan(-1);
    });
    // 六行按固定顺序排列（标题 → 状态 → 地址 → 日期 → 摘要 → 分享图）。
    expect([...indexes].sort((left, right) => left - right)).toEqual(indexes);
  });
});
