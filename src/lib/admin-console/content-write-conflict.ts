/**
 * 409 冲突：三向比较（base = 打开页面时的磁盘值，mine = 内存里的编辑，theirs = 409 响应里的磁盘最新值），
 * 产出「整体二选一（采用磁盘 / 保留我的）+ 字段级只读 diff」。
 *
 * 关键契约（R1 红线）：
 * - 冲突未解决前**不得发写请求**（`shouldBlockContentWrite`）；
 * - 解决后提交值里「只有磁盘改了」的字段一律采用磁盘值，绝不把我这边的旧值写回
 *   （`seriesOrder` / `updatedAt` 就是最典型的受害者）；
 * - `draft` 不参与字段合并：走磁盘值，发布/转草稿意图优先（发布状态只能由显式动作改变）。
 *
 * 纯函数：不读 DOM、不发请求，node 可直接测。
 */

import type { PublishIntent } from './content-publish-checklist';
import { buildPublishValues } from './content-publish-checklist';

export type ConflictChoice = 'mine' | 'theirs';

export type ConflictFieldCategory = 'mine-only' | 'theirs-only' | 'both';

export type ConflictField = {
  key: string;
  /** 中文标签由调用方注入（`editorAdapter.getWriteFieldLabel`），纯函数不 import 文案表。 */
  label: string;
  category: ConflictFieldCategory;
  baseText: string;
  mineText: string;
  theirsText: string;
};

export type ConflictBody = {
  category: ConflictFieldCategory | 'same';
  mineChars: number;
  theirsChars: number;
  mineLines: number;
  theirsLines: number;
};

export type ContentWriteConflict = {
  /** 磁盘最新 revision：解决后用它提交（不是旧的 currentRevision）。 */
  revision: string;
  fields: readonly ConflictField[];
  body: ConflictBody | null;
  publishStateNotice: 'none' | 'theirs-published' | 'theirs-draft';
  /** `both` 类字段数量（整体二选一时一次解决）。 */
  bothCount: number;
  mineOnlyCount: number;
  theirsOnlyCount: number;
};

export type BuildContentWriteConflictInput = {
  base: Record<string, unknown>;
  mine: Record<string, unknown>;
  theirs: Record<string, unknown>;
  baseBody: string;
  mineBody: string;
  theirsBody: string;
  bodyEnabled: boolean;
  getLabel: (key: string) => string;
  revision: string;
};

const CONFLICT_EXCLUDED_KEYS: ReadonlySet<string> = new Set(['draft']);

const text = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  return JSON.stringify(value) ?? '';
};

const isSame = (left: unknown, right: unknown): boolean =>
  text(left) === text(right);

const countLines = (body: string): number => (body.length === 0 ? 0 : body.split(/\r\n|\r|\n/u).length);

export const buildContentWriteConflict = ({
  base,
  mine,
  theirs,
  baseBody,
  mineBody,
  theirsBody,
  bodyEnabled,
  getLabel,
  revision
}: BuildContentWriteConflictInput): ContentWriteConflict => {
  const keys = [...new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])]
    .filter((key) => !CONFLICT_EXCLUDED_KEYS.has(key))
    .sort();

  const fields: ConflictField[] = [];
  for (const key of keys) {
    const mineChanged = !isSame(mine[key], base[key]);
    const theirsChanged = !isSame(theirs[key], base[key]);
    if (!mineChanged && !theirsChanged) continue;
    fields.push({
      key,
      label: getLabel(key),
      category: mineChanged && theirsChanged ? 'both' : mineChanged ? 'mine-only' : 'theirs-only',
      baseText: text(base[key]),
      mineText: text(mine[key]),
      theirsText: text(theirs[key])
    });
  }

  let body: ConflictBody | null = null;
  if (bodyEnabled) {
    const mineChanged = mineBody !== baseBody;
    const theirsChanged = theirsBody !== baseBody;
    body = {
      category: mineChanged && theirsChanged
        ? 'both'
        : mineChanged
          ? 'mine-only'
          : theirsChanged
            ? 'theirs-only'
            : 'same',
      mineChars: mineBody.length,
      theirsChars: theirsBody.length,
      mineLines: countLines(mineBody),
      theirsLines: countLines(theirsBody)
    };
  }

  const publishStateChanged = (theirs.draft === true) !== (base.draft === true);
  const publishStateNotice = !publishStateChanged
    ? 'none'
    : theirs.draft === true
      ? 'theirs-draft'
      : 'theirs-published';

  return {
    revision,
    fields,
    body,
    publishStateNotice,
    bothCount: fields.filter((field) => field.category === 'both').length,
    mineOnlyCount: fields.filter((field) => field.category === 'mine-only').length,
    theirsOnlyCount: fields.filter((field) => field.category === 'theirs-only').length
  };
};

/** 整体二选一时一次解决全部字段：只要冲突对象存在就仍需用户显式选择。 */
export const isConflictResolved = (conflict: ContentWriteConflict | null): boolean =>
  conflict === null;

/** 冲突未解决前，所有保存入口（保存 / 发布 / 弹窗保存 / 快捷键）都必须被拦下。 */
export const shouldBlockContentWrite = (conflict: ContentWriteConflict | null): boolean =>
  conflict !== null;

export const getConflictFieldValue = (
  field: ConflictField,
  choice: ConflictChoice
): string => (field.category === 'mine-only'
  ? field.mineText
  : field.category === 'theirs-only'
    ? field.theirsText
    : choice === 'mine'
      ? field.mineText
      : field.theirsText);

/**
 * 应用冲突：产出可提交的 `values` / `body`。
 *
 * - `choice='take-theirs'`（采用磁盘）：整体采用磁盘值，再用我改过的字段覆盖（重放我的本地编辑）；
 * - `choice='keep-mine'`（保留我的）：双方都改的字段用我的值，只有磁盘改的字段仍用磁盘值。
 *
 * 两种选择都不会让「磁盘改了、我没改」的字段回到旧值——这就是 R1 的落地方式。
 */
export const applyContentWriteConflict = (
  conflict: ContentWriteConflict,
  mine: { values: Record<string, unknown>; body: string },
  options: {
    choice: ConflictChoice;
    intent: PublishIntent | 'save';
    publishedAtMode: 'keep' | 'now';
    nowText: string;
    /** 磁盘最新正文（409 响应里的 `bodyText`）。 */
    theirsBody?: string;
  }
): { values: Record<string, unknown>; body: string } => {
  const values: Record<string, unknown> = { ...mine.values };

  for (const field of conflict.fields) {
    // 只有我改的：保留我的；只有磁盘改的：一律采用磁盘（绝不写回旧值）；
    // 双方都改的：按整体二选一。
    const useMine = field.category === 'mine-only'
      || (field.category === 'both' && options.choice === 'mine');
    values[field.key] = useMine ? field.mineText : field.theirsText;
  }

  const body = resolveConflictBody(conflict, {
    mineBody: mine.body,
    theirsBody: options.theirsBody ?? mine.body,
    choice: options.choice
  });

  const withIntent = options.intent === 'save'
    ? values
    : buildPublishValues(
        values as Record<string, unknown> & { draft?: boolean; publishedAt?: unknown },
        {
          intent: options.intent,
          publishedAtMode: options.publishedAtMode,
          nowText: options.nowText
        }
      );

  return { values: withIntent, body };
};

/**
 * 冲突解决后要落盘的完整目标：正文也要按二选一规则合并。
 * `mine.body` 与 `theirs.body` 都要传进来，本函数是 `applyContentWriteConflict` 的正文部分。
 */
export const resolveConflictBody = (
  conflict: ContentWriteConflict,
  input: { mineBody: string; theirsBody: string; choice: ConflictChoice }
): string => {
  if (!conflict.body || conflict.body.category === 'same') return input.mineBody;
  if (conflict.body.category === 'mine-only') return input.mineBody;
  if (conflict.body.category === 'theirs-only') return input.theirsBody;
  return input.choice === 'mine' ? input.mineBody : input.theirsBody;
};

export const getConflictDialogCopy = () => ({
  title: '检测到外部修改',
  intro: (revisionShort: string) =>
    `另一个窗口/编辑器保存过这个文件（revision ${revisionShort}）。冲突未解决前不会写盘。`,
  bothSectionTitle: '双方都改了（二选一）',
  mineOnlySectionTitle: '只有我改了（保留我的）',
  theirsOnlySectionTitle: '只有磁盘改了（采用磁盘）',
  bodySectionTitle: '正文',
  keepMineLabel: '保留我的',
  keepMineHint: '双方都改的字段用我的值，磁盘上新增的改动一律保留。',
  takeTheirsLabel: '采用磁盘',
  takeTheirsHint: '以磁盘为准，把我改过的字段重放到磁盘最新版之上。',
  applyLabel: '应用并保存',
  reloadLabel: '放弃我的改动并载入磁盘',
  publishStateNotice: (state: 'theirs-published' | 'theirs-draft') =>
    `磁盘上的发布状态已变为「${state === 'theirs-published' ? '已发布' : '草稿'}」，已采用磁盘状态。`,
  blockedHint: '先解决冲突才能保存或发布。'
});
