import { describe, expect, it } from 'vitest';
import {
  buildScopedContentWriteInput,
  doesContentWriteScopeIncludeBody,
  mergeWriteResultIntoEditorState
} from '../src/components/admin/editor/shared/content-write-commit';

const frontmatter = { title: '旧标题', draft: true, seriesOrder: '' };
const latestValues = { title: '磁盘新标题', draft: false, seriesOrder: '3' };

describe('content write commit scope (ac-3 / ac-6)', () => {
  it('frontmatter-only 保存不覆写内存正文（防 R3 静默丢正文）', () => {
    const result = mergeWriteResultIntoEditorState({
      scope: 'frontmatter',
      latestValues,
      latestBody: '磁盘旧正文',
      frontmatter,
      body: '内存新正文'
    });

    // 字段值采用服务端最新值，正文保持内存里的未保存改动。
    expect(result.frontmatter).toEqual(latestValues);
    expect(result.baselineFrontmatter).toEqual(latestValues);
    expect(result.body).toBe('内存新正文');
    expect(result.baselineBody).toBe('内存新正文');
    expect(result.applied).toBe(true);
  });

  it('整条保存才用磁盘正文作为新基线', () => {
    const result = mergeWriteResultIntoEditorState({
      scope: 'all',
      latestValues,
      latestBody: '磁盘旧正文',
      frontmatter,
      body: '内存新正文'
    });

    expect(result.body).toBe('磁盘旧正文');
    expect(result.baselineBody).toBe('磁盘旧正文');
    expect(result.frontmatter).toEqual(latestValues);
  });

  it('响应没带最新值时保持内存值，不把对象写成 undefined', () => {
    const result = mergeWriteResultIntoEditorState({
      scope: 'frontmatter',
      latestValues: null,
      latestBody: null,
      frontmatter,
      body: '正文'
    });

    expect(result.applied).toBe(false);
    expect(result.frontmatter).toEqual(frontmatter);
    expect(result.frontmatter).not.toBe(frontmatter);
    expect(result.baselineFrontmatter).toEqual(frontmatter);
  });

  it('保存请求体按作用域裁剪：frontmatter 作用域没有 body 键', () => {
    const scoped = buildScopedContentWriteInput({
      scope: 'frontmatter',
      frontmatter,
      body: '内存新正文'
    });

    expect(scoped).toEqual({ frontmatter });
    expect('body' in scoped).toBe(false);
    expect(doesContentWriteScopeIncludeBody('frontmatter')).toBe(false);

    const full = buildScopedContentWriteInput({ scope: 'all', frontmatter, body: '内存新正文' });
    expect(full.body).toBe('内存新正文');
    expect(doesContentWriteScopeIncludeBody('all')).toBe(true);
  });
});
