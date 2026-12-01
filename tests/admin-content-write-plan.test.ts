import { describe, expect, it } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setupAdminContentWriteFixture } from './admin-content-write-fixture';

/**
 * ac-3：条目时区参与写盘计划的 diff 判定。
 *
 * 这一层不经过 HTTP：直接拿磁盘源状态 + 编辑器 payload 交给
 * `buildAdminContentWritePlanFromState`，断言「写回 / 删除 / 无 diff」的补丁级契约。
 *
 * 站点时区在测试环境是 site.json 的 Asia/Shanghai（`SITE_TIMEZONE` 未设置）。
 */

const SITE_TIME_ZONE = 'Asia/Shanghai';

const writeEntry = async (
  root: string,
  collection: 'blog' | 'projects' | 'devlog',
  entryId: string,
  lines: readonly string[]
): Promise<string> => {
  const directory = path.join(root, 'content', collection, ...entryId.split('/'));
  await mkdir(directory, { recursive: true });
  const filePath = path.join(directory, 'index.md');
  await writeFile(filePath, lines.join('\n'), 'utf8');
  return filePath;
};

type PatchLike = { path: readonly string[]; action: 'set' | 'delete'; value?: unknown };

const findPatch = (patches: readonly PatchLike[], field: string): PatchLike | undefined =>
  patches.find((patch) => patch.path.length === 1 && patch.path[0] === field);

describe('条目时区写盘计划：blog（ac-3）', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  const planFor = async (entryId: string, patch: Record<string, unknown> = {}) => {
    const { loadAdminContentSourceState } = await import('../src/lib/admin-console/content-entry-source');
    const { buildAdminContentWritePlanFromState } = await import('../src/lib/admin-console/content-write-plan');
    const { buildAdminContentEntryEditorPayloadFromState } = await import('../src/lib/admin-console/content-editor-payload');

    const state = await loadAdminContentSourceState('blog', entryId);
    const payload = buildAdminContentEntryEditorPayloadFromState(state);
    if (payload.collection !== 'blog') throw new Error('Expected blog payload');
    const values = { ...payload.values, ...patch };
    const plan = await buildAdminContentWritePlanFromState(state, values, state.bodyText);
    return { state, values, plan };
  };

  it('已有覆盖且没改动：不产生任何补丁（打开再保存零 diff）', async () => {
    await writeEntry(getTempRoot(), 'blog', 'plan-tz-blog', [
      '---',
      'title: Plan TZ Blog',
      'date: 2026-12-01',
      'publishedAt: 2026-12-01 10:00',
      'updatedAt: 2026-12-02 09:00',
      'timezone: Asia/Tokyo',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { plan } = await planFor('plan-tz-blog');

    expect(plan.issues).toEqual([]);
    expect(plan.changedFields).toEqual([]);
    expect(plan.patches).toEqual([]);
  });

  it('新增覆盖：写 timezone 补丁，日期文本一个都不动（只追加自动时间字段）', async () => {
    const filePath = await writeEntry(getTempRoot(), 'blog', 'plan-add-tz-blog', [
      '---',
      'title: Plan Add TZ Blog',
      'date: 2026-12-01',
      'publishedAt: 2026-12-01 10:00',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);
    const before = await writeFileSafe(filePath);

    const { plan } = await planFor('plan-add-tz-blog', { timezone: 'America/New_York' });

    expect(plan.issues).toEqual([]);
    expect(plan.changedFields).toEqual(['timezone', 'updatedAt', 'updateCount']);
    expect(findPatch(plan.patches, 'timezone')).toEqual({
      path: ['timezone'],
      value: 'America/New_York',
      action: 'set'
    });
    expect(findPatch(plan.patches, 'date')).toBeUndefined();
    expect(findPatch(plan.patches, 'publishedAt')).toBeUndefined();
    expect(before).toContain('date: 2026-12-01');
  });

  it('切回跟随站点：delete timezone 补丁，日期不变', async () => {
    await writeEntry(getTempRoot(), 'blog', 'plan-clear-tz-blog', [
      '---',
      'title: Plan Clear TZ Blog',
      'date: 2026-12-01',
      'timezone: Asia/Tokyo',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { plan } = await planFor('plan-clear-tz-blog', { timezone: '' });

    expect(plan.issues).toEqual([]);
    expect(plan.changedFields).toContain('timezone');
    expect(findPatch(plan.patches, 'timezone')).toEqual({ path: ['timezone'], action: 'delete' });
    expect(findPatch(plan.patches, 'date')).toBeUndefined();
  });

  it('覆盖值等于站点时区：不写该字段（当前无值时零补丁）', async () => {
    await writeEntry(getTempRoot(), 'blog', 'plan-site-tz-blog', [
      '---',
      'title: Plan Site TZ Blog',
      'date: 2026-12-01',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { plan } = await planFor('plan-site-tz-blog', { timezone: SITE_TIME_ZONE });

    expect(plan.issues).toEqual([]);
    expect(plan.changedFields).toEqual([]);
    expect(findPatch(plan.patches, 'timezone')).toBeUndefined();
  });

  it('磁盘上冗余的「等于站点时区」值会被清理：首次保存删除，之后零 diff', async () => {
    await writeEntry(getTempRoot(), 'blog', 'plan-redundant-tz-blog', [
      '---',
      'title: Plan Redundant TZ Blog',
      'date: 2026-12-01',
      'timezone: Asia/Shanghai',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { plan } = await planFor('plan-redundant-tz-blog');

    expect(plan.issues).toEqual([]);
    expect(findPatch(plan.patches, 'timezone')).toEqual({ path: ['timezone'], action: 'delete' });
    expect(plan.changedFields).toContain('timezone');
  });

  it('非法时区：字段级 issue，不产生任何补丁', async () => {
    await writeEntry(getTempRoot(), 'blog', 'plan-bad-tz-blog', [
      '---',
      'title: Plan Bad TZ Blog',
      'date: 2026-12-01',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { plan } = await planFor('plan-bad-tz-blog', { timezone: 'Mars/Olympus' });

    expect(plan.patches).toEqual([]);
    expect(plan.issues).toEqual([
      expect.objectContaining({ path: 'timezone', message: expect.stringContaining('IANA') })
    ]);
  });

  it('旧 ISO 日期写法按条目时区归一（一次性规范化，之后零 diff）', async () => {
    await writeEntry(getTempRoot(), 'blog', 'plan-legacy-tz-blog', [
      '---',
      'title: Plan Legacy TZ Blog',
      'date: 2026-12-01T03:30:00Z',
      'timezone: America/New_York',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { plan } = await planFor('plan-legacy-tz-blog');

    expect(plan.issues).toEqual([]);
    expect(findPatch(plan.patches, 'date')).toEqual({
      path: ['date'],
      value: '2026-11-30',
      action: 'set'
    });
    expect(plan.changedFields).toContain('date');
  });
});

describe('条目时区写盘计划：projects / devlog（ac-3）', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  const planFor = async (
    collection: 'projects' | 'devlog',
    entryId: string,
    patch: Record<string, unknown> = {}
  ) => {
    const { loadAdminContentSourceState } = await import('../src/lib/admin-console/content-entry-source');
    const { buildAdminContentWritePlanFromState } = await import('../src/lib/admin-console/content-write-plan');
    const { buildAdminContentEntryEditorPayloadFromState } = await import('../src/lib/admin-console/content-editor-payload');

    const state = await loadAdminContentSourceState(collection, entryId);
    const payload = buildAdminContentEntryEditorPayloadFromState(state);
    const values = { ...payload.values, ...patch };
    const plan = await buildAdminContentWritePlanFromState(state, values, state.bodyText);
    return { state, values, plan };
  };

  it('projects：没有覆盖时零补丁；覆盖值不会重写日期原文', async () => {
    await writeEntry(getTempRoot(), 'projects', 'plan-tz-project', [
      '---',
      'title: Plan TZ Project',
      'date: 2026-02-01T23:30',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const untouched = await planFor('projects', 'plan-tz-project');
    expect(untouched.plan.patches).toEqual([]);

    const withTz = await planFor('projects', 'plan-tz-project', { timezone: 'America/New_York' });
    expect(withTz.plan.issues).toEqual([]);
    expect(findPatch(withTz.plan.patches, 'timezone')).toEqual({
      path: ['timezone'],
      value: 'America/New_York',
      action: 'set'
    });
    // 无偏移写法在同一时区下解释 → 时间点没变 → 保留原文。
    expect(findPatch(withTz.plan.patches, 'date')).toBeUndefined();
    expect(withTz.plan.changedFields).toEqual(['timezone', 'updatedAt', 'updateCount']);
  });

  it('projects：切回跟随站点删除 timezone，日期仍保留原文', async () => {
    await writeEntry(getTempRoot(), 'projects', 'plan-clear-tz-project', [
      '---',
      'title: Plan Clear TZ Project',
      'date: 2026-02-01T23:30',
      'timezone: America/New_York',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { plan } = await planFor('projects', 'plan-clear-tz-project', { timezone: '' });

    expect(findPatch(plan.patches, 'timezone')).toEqual({ path: ['timezone'], action: 'delete' });
    expect(findPatch(plan.patches, 'date')).toBeUndefined();
  });

  it('devlog：覆盖可写可删，非法值被拒绝', async () => {
    await writeEntry(getTempRoot(), 'devlog', 'plan-tz-devlog', [
      '---',
      'title: Plan TZ Devlog',
      'date: 2026-02-01',
      'project: Demo Project',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const withTz = await planFor('devlog', 'plan-tz-devlog', { timezone: 'Europe/London' });
    expect(findPatch(withTz.plan.patches, 'timezone')).toEqual({
      path: ['timezone'],
      value: 'Europe/London',
      action: 'set'
    });

    const invalid = await planFor('devlog', 'plan-tz-devlog', { timezone: 'Asia/Shangai' });
    expect(invalid.plan.patches).toEqual([]);
    expect(invalid.plan.issues).toEqual([
      expect.objectContaining({ path: 'timezone' })
    ]);
  });

  it('devlog：清空覆盖后保存会删除磁盘上的 timezone', async () => {
    await writeEntry(getTempRoot(), 'devlog', 'plan-clear-tz-devlog', [
      '---',
      'title: Plan Clear TZ Devlog',
      'date: 2026-02-01',
      'project: Demo Project',
      'timezone: Europe/London',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { plan } = await planFor('devlog', 'plan-clear-tz-devlog', { timezone: '' });
    expect(findPatch(plan.patches, 'timezone')).toEqual({ path: ['timezone'], action: 'delete' });
    expect(findPatch(plan.patches, 'date')).toBeUndefined();
  });
});

/** 读文件内容（plan 级测试只需要原文，声明成独立小工具便于上面的断言复用）。 */
const writeFileSafe = async (filePath: string): Promise<string> => {
  const { readFile } = await import('node:fs/promises');
  return readFile(filePath, 'utf8');
};
