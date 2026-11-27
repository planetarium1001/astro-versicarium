import { describe, expect, it } from 'vitest';
import {
  applyContentWriteConflict,
  buildContentWriteConflict,
  getConflictDialogCopy,
  isConflictResolved,
  resolveConflictBody,
  shouldBlockContentWrite
} from '../src/lib/admin-console/content-write-conflict';
import { getAdminContentFieldLabel } from '../src/lib/admin-console/content-copy';

type Values = Record<string, unknown>;

const getLabel = (key: string): string => getAdminContentFieldLabel(key, 'blog');

const buildConflict = (input: {
  base: Values;
  mine: Values;
  theirs: Values;
  baseBody?: string;
  mineBody?: string;
  theirsBody?: string;
  revision?: string;
}) =>
  buildContentWriteConflict({
    base: input.base,
    mine: input.mine,
    theirs: input.theirs,
    baseBody: input.baseBody ?? 'base body',
    mineBody: input.mineBody ?? 'base body',
    theirsBody: input.theirsBody ?? 'base body',
    bodyEnabled: true,
    getLabel,
    revision: input.revision ?? 'r-new'
  });

describe('三向 diff 分类', () => {
  it('分成 只有我改 / 只有磁盘改 / 双方都改', () => {
    const conflict = buildConflict({
      base: { title: 'T0', description: 'D0', seriesOrder: '1' },
      mine: { title: 'T1', description: 'D0', seriesOrder: '1' },
      theirs: { title: 'T0', description: 'D1', seriesOrder: '2' }
    });

    expect(conflict.fields.map((field) => [field.key, field.category])).toEqual([
      ['description', 'theirs-only'],
      ['seriesOrder', 'theirs-only'],
      ['title', 'mine-only']
    ]);
    expect(conflict.bothCount).toBe(0);
    expect(conflict.mineOnlyCount).toBe(1);
    expect(conflict.theirsOnlyCount).toBe(2);
  });

  it('双方都改的字段进 both，需要用户二选一', () => {
    const conflict = buildConflict({
      base: { title: 'T0' },
      mine: { title: 'T1' },
      theirs: { title: 'T2' }
    });
    expect(conflict.fields).toHaveLength(1);
    expect(conflict.fields[0]?.category).toBe('both');
    expect(conflict.bothCount).toBe(1);
  });

  it('draft 不参与字段合并，但发布状态变化会给出提示', () => {
    const conflict = buildConflict({
      base: { title: 'T0', draft: true },
      mine: { title: 'T1', draft: true },
      theirs: { title: 'T0', draft: false }
    });
    expect(conflict.fields.map((field) => field.key)).toEqual(['title']);
    expect(conflict.publishStateNotice).toBe('theirs-published');
  });

  it('正文也做三态分类：只有磁盘改了', () => {
    const conflict = buildConflict({
      base: { title: 'T0' },
      mine: { title: 'T0' },
      theirs: { title: 'T0' },
      baseBody: 'old',
      mineBody: 'old',
      theirsBody: 'new body'
    });
    expect(conflict.body?.category).toBe('theirs-only');
  });
});

describe('未解决时不发写请求', () => {
  it('有冲突对象就阻断保存/发布，解决（清空）后才放行', () => {
    const conflict = buildConflict({
      base: { title: 'T0' },
      mine: { title: 'T1' },
      theirs: { title: 'T0', description: 'D1' }
    });
    expect(isConflictResolved(conflict)).toBe(false);
    expect(shouldBlockContentWrite(conflict)).toBe(true);
    expect(shouldBlockContentWrite(null)).toBe(false);
    expect(isConflictResolved(null)).toBe(true);
  });
});

describe('R1 红线：磁盘改了 seriesOrder / updatedAt，我只改标题', () => {
  const base = {
    title: 'T0',
    seriesOrder: '1',
    updatedAt: '2026-11-01 10:00',
    description: 'D0'
  };
  // 我只改标题：seriesOrder / updatedAt / description 都保持打开页面时的旧值。
  const mine = { ...base, title: 'T1' };
  const theirs = {
    ...base,
    title: 'T0',
    seriesOrder: '5',
    updatedAt: '2026-11-20 09:30'
  };

  it('保留我的：磁盘改过的字段一律采用磁盘值，绝不写回旧值', () => {
    const conflict = buildConflict({ base, mine, theirs });
    const merged = applyContentWriteConflict(
      conflict,
      { values: mine, body: 'base body' },
      { choice: 'mine', intent: 'save', publishedAtMode: 'keep', nowText: '2026-11-27 16:42' }
    );

    expect(merged.values.title).toBe('T1');
    expect(merged.values.seriesOrder).toBe('5');
    expect(merged.values.updatedAt).toBe('2026-11-20 09:30');
    expect(merged.values.description).toBe('D0');
    // 旧值一个都不能出现在提交体里。
    expect(JSON.stringify(merged.values)).not.toContain('"1"');
    expect(JSON.stringify(merged.values)).not.toContain('2026-11-01 10:00');
  });

  it('采用磁盘：重放我的本地编辑后同样不会把旧值写回', () => {
    const conflict = buildConflict({ base, mine, theirs });
    const merged = applyContentWriteConflict(
      conflict,
      { values: mine, body: 'base body' },
      { choice: 'theirs', intent: 'save', publishedAtMode: 'keep', nowText: '2026-11-27 16:42' }
    );

    expect(merged.values.seriesOrder).toBe('5');
    expect(merged.values.updatedAt).toBe('2026-11-20 09:30');
    // 只有我改的标题仍然保留（重放我的编辑）。
    expect(merged.values.title).toBe('T1');
  });
});

describe('双方都改 + 正文二选一', () => {
  const base = { title: 'T0', draft: true };
  const mine = { title: 'T1', draft: true };
  const theirs = { title: 'T2', draft: true };

  it('保留我的：both 字段用我的值', () => {
    const conflict = buildConflict({ base, mine, theirs, baseBody: 'b', mineBody: 'my body', theirsBody: 'b' });
    const merged = applyContentWriteConflict(
      conflict,
      { values: mine, body: 'my body' },
      { choice: 'mine', intent: 'save', publishedAtMode: 'keep', nowText: 'now', theirsBody: 'b' }
    );
    expect(merged.values.title).toBe('T1');
    expect(merged.body).toBe('my body');
  });

  it('采用磁盘：both 字段与正文都用磁盘值', () => {
    const conflict = buildConflict({
      base,
      mine,
      theirs,
      baseBody: 'b',
      mineBody: 'my body',
      theirsBody: 'their body'
    });
    const merged = applyContentWriteConflict(
      conflict,
      { values: mine, body: 'my body' },
      { choice: 'theirs', intent: 'save', publishedAtMode: 'keep', nowText: 'now', theirsBody: 'their body' }
    );
    expect(merged.values.title).toBe('T2');
    expect(merged.body).toBe('their body');
    expect(
      resolveConflictBody(conflict, { mineBody: 'my body', theirsBody: 'their body', choice: 'theirs' })
    ).toBe('their body');
  });

  it('发布意图叠加：合并后 draft 归 false，正文 both 二选一不影响发布状态', () => {
    const conflict = buildConflict({ base, mine, theirs, baseBody: 'b', mineBody: 'my body', theirsBody: 'b' });
    const merged = applyContentWriteConflict(
      conflict,
      { values: mine, body: 'my body' },
      { choice: 'theirs', intent: 'publish', publishedAtMode: 'keep', nowText: 'now', theirsBody: 'b' }
    );
    expect(merged.values.draft).toBe(false);
  });

  it('转草稿意图：draft 归 true', () => {
    const conflict = buildConflict({ base, mine, theirs });
    const merged = applyContentWriteConflict(
      conflict,
      { values: mine, body: 'b' },
      { choice: 'mine', intent: 'unpublish', publishedAtMode: 'keep', nowText: 'now', theirsBody: 'b' }
    );
    expect(merged.values.draft).toBe(true);
  });
});

describe('冲突对话框文案', () => {
  it('两个整体选择与阻塞提示', () => {
    const copy = getConflictDialogCopy();
    expect(copy.keepMineLabel).toBe('保留我的');
    expect(copy.takeTheirsLabel).toBe('采用磁盘');
    expect(copy.publishStateNotice('theirs-published')).toContain('已发布');
    expect(copy.blockedHint).toContain('冲突');
  });
});
