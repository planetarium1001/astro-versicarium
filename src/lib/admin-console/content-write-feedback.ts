/**
 * 写入反馈的单一文案表：页头唯一 `role="status"` 的文案与自动消失时间都从这里取。
 *
 * 为什么集中：状态条、问题面板、发布对话框、本地备份恢复都描述同一次写入，
 * 文案散在四个组件里必然漂移（现状 `EditorActionMenu` 与 `EditorFooterActions`
 * 各有一个同文案 live region）。这里只放常量与纯查表函数。
 */

export type WriteFeedbackState = 'idle' | 'loading' | 'ready' | 'ok' | 'warn' | 'error';

export type WriteFeedbackKind =
  | 'saving'
  | 'publishing'
  | 'unpublishing'
  | 'saved'
  | 'saved-published'
  | 'no-change'
  | 'published'
  | 'unpublished'
  | 'save-failed'
  | 'publish-failed'
  | 'conflict'
  | 'network-failed'
  | 'backup-restored';

export type WriteFeedbackEntry = {
  state: WriteFeedbackState;
  text: string;
  /** 0 = 常驻，不自动消失（失败、冲突、待保存的恢复态）。 */
  autoClearMs: number;
};

export const WRITE_FEEDBACK_AUTO_CLEAR_MS = {
  saved: 4000,
  published: 6000,
  persistent: 0,
  restored: 0
} as const;

export const WRITE_FEEDBACK: Readonly<Record<WriteFeedbackKind, WriteFeedbackEntry>> = {
  saving: { state: 'loading', text: '保存中…', autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.persistent },
  publishing: { state: 'loading', text: '发布中…', autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.persistent },
  unpublishing: { state: 'loading', text: '转为草稿中…', autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.persistent },
  saved: { state: 'ok', text: '已保存', autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.saved },
  'saved-published': {
    state: 'ok',
    text: '已保存（重新构建后线上生效）',
    autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.saved
  },
  'no-change': { state: 'ready', text: '没有需要保存的改动', autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.saved },
  published: { state: 'ok', text: '已发布', autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.published },
  unpublished: { state: 'ok', text: '已转为草稿', autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.published },
  'save-failed': { state: 'error', text: '保存失败', autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.persistent },
  'publish-failed': { state: 'error', text: '发布失败', autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.persistent },
  conflict: {
    state: 'warn',
    text: '有外部修改待合并',
    autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.persistent
  },
  'network-failed': {
    state: 'error',
    text: '保存失败，请稍后重试',
    autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.persistent
  },
  'backup-restored': {
    state: 'warn',
    text: '已恢复上次未保存内容（尚未保存）',
    autoClearMs: WRITE_FEEDBACK_AUTO_CLEAR_MS.restored
  }
};

export const getWriteFeedback = (kind: WriteFeedbackKind): WriteFeedbackEntry => WRITE_FEEDBACK[kind];

/** 失败原因：状态条只给一句，详情进问题面板。 */
export const getWriteFailureText = (
  reason: string | null | undefined,
  kind: 'save-failed' | 'publish-failed' = 'save-failed'
): string => {
  const base = WRITE_FEEDBACK[kind].text;
  const trimmed = reason?.trim() ?? '';
  return trimmed ? `${base}：${trimmed}` : base;
};

/** 保存成功后的文案：已发布条目的保存要提醒「需重新构建」。 */
export const getSaveSuccessKind = (input: {
  changed: boolean;
  publishState: 'draft' | 'published';
}): WriteFeedbackKind => {
  if (!input.changed) return 'no-change';
  return input.publishState === 'published' ? 'saved-published' : 'saved';
};

/** 问题面板 / 写入结果的 summary 文案（≤3 种，跟现有措辞对齐）。 */
export const getWriteIssuesSummary = (input: {
  errorCount: number;
  issueCount: number;
  changedFieldCount: number;
}): string => {
  if (input.errorCount > 0) return `保存失败 ${input.errorCount}`;
  if (input.issueCount > 0) return `字段问题 ${input.issueCount}`;
  if (input.changedFieldCount > 0) return `写入 ${input.changedFieldCount} 项`;
  return '无改动';
};

/** 正文有未保存改动时页脚常驻的那句话（弹窗只写 frontmatter，必须明示边界）。 */
export const BODY_DIRTY_FOOTER_TEXT = '正文有未保存改动';

/** 冲突未解决时所有保存入口的按钮文案（文案常量取自 content-copy 的「发布」对偶）。 */
export const CONFLICT_ACTION_LABEL = '解决冲突';
