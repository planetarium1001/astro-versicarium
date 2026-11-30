import { describe, expect, it } from 'vitest';
import {
  BODY_DIRTY_FOOTER_TEXT,
  CONFLICT_ACTION_LABEL,
  getSaveSuccessKind,
  getWriteFailureText,
  getWriteFeedback,
  getWriteIssuesSummary,
  WRITE_FEEDBACK
} from '../src/lib/admin-console/content-write-feedback';

describe('单一 live region 文案表', () => {
  it('保存中/发布中常驻，成功 4 秒、发布 6 秒自动消失', () => {
    expect(getWriteFeedback('saving')).toEqual({ state: 'loading', text: '保存中…', autoClearMs: 0 });
    expect(getWriteFeedback('publishing').text).toBe('发布中…');
    expect(getWriteFeedback('saved')).toEqual({ state: 'ok', text: '已保存', autoClearMs: 4000 });
    expect(getWriteFeedback('published')).toEqual({ state: 'ok', text: '已发布', autoClearMs: 6000 });
    expect(getWriteFeedback('unpublished').text).toBe('已转为草稿');
  });

  it('无改动与失败：失败常驻不自动消失', () => {
    expect(getWriteFeedback('no-change')).toEqual({
      state: 'ready',
      text: '没有需要保存的改动',
      autoClearMs: 4000
    });
    expect(getWriteFeedback('save-failed').autoClearMs).toBe(0);
    expect(getWriteFeedback('publish-failed').autoClearMs).toBe(0);
    expect(getWriteFeedback('network-failed').autoClearMs).toBe(0);
    expect(getWriteFeedback('conflict')).toEqual({
      state: 'warn',
      text: '有外部修改待合并',
      autoClearMs: 0
    });
  });

  it('每种 kind 的 state 都在 StatusState 白名单里', () => {
    const allowed = new Set(['idle', 'loading', 'ready', 'ok', 'warn', 'error']);
    for (const entry of Object.values(WRITE_FEEDBACK)) {
      expect(allowed.has(entry.state)).toBe(true);
    }
  });

  it('已发布条目保存要提醒「重新构建后线上生效」', () => {
    expect(getSaveSuccessKind({ changed: true, publishState: 'published' })).toBe('saved-published');
    expect(getSaveSuccessKind({ changed: true, publishState: 'draft' })).toBe('saved');
    expect(getSaveSuccessKind({ changed: false, publishState: 'published' })).toBe('no-change');
    expect(getWriteFeedback('saved-published').text).toBe('已保存（重新构建后线上生效）');
  });
});

describe('失败原因与问题面板 summary', () => {
  it('失败原因接在固定前缀后面', () => {
    expect(getWriteFailureText('')).toBe('保存失败');
    expect(getWriteFailureText('  发布日期格式不合法 ')).toBe('保存失败：发布日期格式不合法');
    expect(getWriteFailureText('磁盘已变', 'publish-failed')).toBe('发布失败：磁盘已变');
  });

  it('summary 只用三种措辞（+ 无改动）', () => {
    expect(getWriteIssuesSummary({ errorCount: 2, issueCount: 0, changedFieldCount: 0 })).toBe('保存失败 2');
    expect(getWriteIssuesSummary({ errorCount: 0, issueCount: 3, changedFieldCount: 0 })).toBe('字段问题 3');
    expect(getWriteIssuesSummary({ errorCount: 0, issueCount: 0, changedFieldCount: 4 })).toBe('写入 4 项');
    expect(getWriteIssuesSummary({ errorCount: 0, issueCount: 0, changedFieldCount: 0 })).toBe('无改动');
  });

  it('正文边界与冲突文案是常量', () => {
    expect(BODY_DIRTY_FOOTER_TEXT).toBe('正文有未保存改动');
    expect(CONFLICT_ACTION_LABEL).toBe('解决冲突');
  });
});
