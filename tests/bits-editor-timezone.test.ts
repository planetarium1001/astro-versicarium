import { describe, expect, it } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setupAdminContentWriteFixture } from './admin-content-write-fixture';

/**
 * bits（动态）条目时区：可编辑选择器与写回规则（ac-7）。
 *
 * 口径与 blog / projects / devlog 共用 `date-field.ts`：
 * - 只有「合法覆盖且不等于站点时区」才写 frontmatter `timezone`；
 * - 切回跟随站点（清空 / 选站点时区）删除该键；
 * - 未改动保存不产生 diff；
 * - 非法 IANA 给字段级 issue，不产生任何补丁。
 *
 * 这一层不经过 HTTP：直接拿磁盘源状态 + 编辑器 payload 交给
 * `buildAdminContentWritePlanFromState`，断言补丁级契约（与 tests/admin-content-write-plan.test.ts 同口径）。
 * 站点时区在测试环境是 site.json 的 Asia/Shanghai（`SITE_TIMEZONE` 未设置）。
 */

const SITE_TIME_ZONE = 'Asia/Shanghai';

type PatchLike = { path: readonly string[]; action: 'set' | 'delete'; value?: unknown };

const findPatch = (patches: readonly PatchLike[], field: string): PatchLike | undefined =>
  patches.find((patch) => patch.path.length === 1 && patch.path[0] === field);

const bitsSource = (lines: readonly string[]): string => [
  '---',
  ...lines,
  '---',
  '',
  'Bits 正文。',
  ''
].join('\n');

const writeBitsEntry = async (
  root: string,
  entryId: string,
  lines: readonly string[]
): Promise<string> => {
  const directory = path.join(root, 'content', 'bits', ...entryId.split('/'));
  await mkdir(directory, { recursive: true });
  const filePath = path.join(directory, 'index.md');
  await writeFile(filePath, bitsSource(lines), 'utf8');
  return filePath;
};

const BASE_LINES = [
  'title: TZ Bit',
  'date: 2026-12-01T09:30:00+08:00',
  'tags:',
  '  - 日常',
  'draft: false'
] as const;

describe('bits 条目时区：写回计划（ac-7）', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  const planFor = async (
    entryId: string,
    patch: Record<string, unknown> = {}
  ) => {
    const { loadAdminContentSourceState } = await import('../src/lib/admin-console/content-entry-source');
    const { buildAdminContentEntryEditorPayloadFromState } = await import('../src/lib/admin-console/content-editor-payload');
    const { buildAdminContentWritePlanFromState } = await import('../src/lib/admin-console/content-write-plan');

    const state = await loadAdminContentSourceState('bits', entryId);
    const payload = buildAdminContentEntryEditorPayloadFromState(state);
    if (payload.collection !== 'bits') throw new Error('Expected bits payload');
    const values = { ...payload.values, ...patch };
    return buildAdminContentWritePlanFromState(state, values, state.bodyText);
  };

  it('已有覆盖且没改动：不产生任何补丁（打开再保存零 diff）', async () => {
    await writeBitsEntry(getTempRoot(), 'tz-bits-stable', [...BASE_LINES, 'timezone: Asia/Tokyo']);

    const plan = await planFor('tz-bits-stable');

    expect(plan.issues).toEqual([]);
    expect(plan.changedFields).toEqual([]);
    expect(plan.patches).toEqual([]);
  });

  it('新增覆盖：写 timezone 补丁，日期与其它字段一个都不动', async () => {
    await writeBitsEntry(getTempRoot(), 'tz-bits-add', BASE_LINES);

    const plan = await planFor('tz-bits-add', { timezone: 'America/New_York' });

    expect(plan.issues).toEqual([]);
    expect(plan.changedFields).toEqual(['timezone']);
    expect(findPatch(plan.patches, 'timezone')).toEqual({
      path: ['timezone'],
      value: 'America/New_York',
      action: 'set'
    });
    expect(findPatch(plan.patches, 'date')).toBeUndefined();

    const { applyAdminContentWritePlan } = await import('../src/lib/admin-console/content-write-plan');
    const nextSource = applyAdminContentWritePlan(
      { sourceText: bitsSource(BASE_LINES) },
      plan.patches,
      plan.bodyText
    );
    expect(nextSource).toContain('timezone: America/New_York');
  });

  it('切回跟随站点（清空）：delete timezone 补丁，日期不变', async () => {
    await writeBitsEntry(getTempRoot(), 'tz-bits-clear', [...BASE_LINES, 'timezone: Asia/Tokyo']);

    const plan = await planFor('tz-bits-clear', { timezone: '' });

    expect(plan.issues).toEqual([]);
    expect(plan.changedFields).toContain('timezone');
    expect(findPatch(plan.patches, 'timezone')).toEqual({ path: ['timezone'], action: 'delete' });
    expect(findPatch(plan.patches, 'date')).toBeUndefined();

    const { applyAdminContentWritePlan } = await import('../src/lib/admin-console/content-write-plan');
    const nextSource = applyAdminContentWritePlan(
      { sourceText: bitsSource([...BASE_LINES, 'timezone: Asia/Tokyo']) },
      plan.patches,
      plan.bodyText
    );
    expect(nextSource).not.toContain('timezone:');
  });

  it('显式选中站点时区也按跟随站点处理：不写该字段并清理冗余覆盖', async () => {
    await writeBitsEntry(getTempRoot(), 'tz-bits-site', [...BASE_LINES, 'timezone: Asia/Tokyo']);

    const plan = await planFor('tz-bits-site', { timezone: SITE_TIME_ZONE });

    expect(plan.issues).toEqual([]);
    expect(findPatch(plan.patches, 'timezone')).toEqual({ path: ['timezone'], action: 'delete' });
  });

  it('磁盘上冗余的「等于站点时区」值会被清理：首次保存删除，之后零 diff', async () => {
    await writeBitsEntry(getTempRoot(), 'tz-bits-redundant', [...BASE_LINES, 'timezone: Asia/Shanghai']);

    const plan = await planFor('tz-bits-redundant');

    expect(plan.issues).toEqual([]);
    expect(findPatch(plan.patches, 'timezone')).toEqual({ path: ['timezone'], action: 'delete' });
    expect(plan.changedFields).toEqual(['timezone']);
  });

  it('没有覆盖时选站点时区：不产生补丁', async () => {
    await writeBitsEntry(getTempRoot(), 'tz-bits-follow', BASE_LINES);

    const plan = await planFor('tz-bits-follow', { timezone: SITE_TIME_ZONE });

    expect(plan.issues).toEqual([]);
    expect(plan.changedFields).toEqual([]);
    expect(plan.patches).toEqual([]);
  });

  it('非法 IANA 值：timezone 字段级 issue，不产生任何补丁', async () => {
    await writeBitsEntry(getTempRoot(), 'tz-bits-invalid', BASE_LINES);

    const plan = await planFor('tz-bits-invalid', { timezone: 'Mars/Olympus' });

    expect(plan.patches).toEqual([]);
    expect(plan.changedFields).toEqual([]);
    expect(plan.issues).toEqual([
      expect.objectContaining({ path: 'timezone', message: expect.stringContaining('IANA') })
    ]);
    expect(plan.issues[0]?.message).toBe('timezone 必须是 IANA 时区（示例：Asia/Shanghai）');
  });
});

describe('bits 条目时区：纯函数与候选清单（ac-7）', () => {
  it('写盘解析：覆盖 / 跟随站点 / 非法值三种结果', async () => {
    const { resolveBitsTimeZoneWrite } = await import('../src/lib/admin-console/bits/entry-timezone');

    expect(resolveBitsTimeZoneWrite('Europe/London')).toEqual({
      written: 'Europe/London',
      timeZone: 'Europe/London',
      issue: null
    });
    expect(resolveBitsTimeZoneWrite(` ${SITE_TIME_ZONE} `).written).toBeUndefined();
    expect(resolveBitsTimeZoneWrite('').written).toBeUndefined();
    expect(resolveBitsTimeZoneWrite(undefined).written).toBeUndefined();

    const invalid = resolveBitsTimeZoneWrite('Mars/Olympus');
    expect(invalid.written).toBeUndefined();
    // 非法值不参与日期解释，回退站点时区，由 issue 提醒作者修正。
    expect(invalid.timeZone).toBe(SITE_TIME_ZONE);
    expect(invalid.issue).toEqual({
      path: 'timezone',
      message: 'timezone 必须是 IANA 时区（示例：Asia/Shanghai）'
    });
  });

  it('控件状态：非法历史值原样回显，但生效时区回退站点', async () => {
    const { getBitsTimeZoneFieldState } = await import('../src/lib/admin-console/bits/entry-timezone');

    const override = getBitsTimeZoneFieldState('Asia/Tokyo');
    expect(override.raw).toBe('Asia/Tokyo');
    expect(override.effectiveTimeZone).toBe('Asia/Tokyo');
    expect(override.placeholder).toBe(`跟随站点（${SITE_TIME_ZONE}）`);
    expect(override.hintText).toContain(SITE_TIME_ZONE);

    const invalid = getBitsTimeZoneFieldState('Mars/Olympus');
    expect(invalid.raw).toBe('Mars/Olympus');
    expect(invalid.effectiveTimeZone).toBe(SITE_TIME_ZONE);

    const followSite = getBitsTimeZoneFieldState('');
    expect(followSite.raw).toBe('');
    expect(followSite.effectiveTimeZone).toBe(SITE_TIME_ZONE);
  });

  it('候选清单：常用项置顶、去重且都是合法 IANA', async () => {
    const { getBitsTimeZoneOptions } = await import('../src/lib/admin-console/bits/entry-timezone');
    const { isValidIanaTimeZone } = await import('../src/utils/timezone');

    const options = getBitsTimeZoneOptions();

    expect(options[0]).toBe('Asia/Shanghai');
    for (const zone of ['Asia/Tokyo', 'UTC', 'Europe/London', 'America/New_York']) {
      expect(options).toContain(zone);
    }
    expect(new Set(options).size).toBe(options.length);
    expect(options.every((zone) => isValidIanaTimeZone(zone))).toBe(true);
  });
});

describe('bits 时区控件接线（ac-7）', () => {
  const readSource = async (file: string): Promise<string> =>
    readFile(path.join(process.cwd(), file), 'utf8');

  it('时间条下方渲染可搜索的时区控件，且能清空回跟随站点', async () => {
    const workspace = await readSource('src/components/admin/editor/bits/BitsEditorWorkspace.svelte');
    const field = await readSource('src/components/admin/editor/bits/BitsEntryTimezoneField.svelte');

    expect(workspace).toContain('<BitsEntryTimezoneField');
    expect(workspace).toContain('resolveBitsTimeZone');
    expect(field).toContain('name="timezone"');
    expect(field).toContain('datalist');
    expect(field).toContain('getBitsTimeZoneOptions');
    expect(field).toContain('getBitsTimeZoneFieldState');
    expect(field).toContain('跟随站点');
    // 控件只收集输入：写回 / 删除 / 非法值判断都由写盘计划的纯函数决定。
    expect(field).not.toContain('resolveBitsTimeZoneWrite');
  });
});
