import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildAdminContentSeriesOptions,
  buildAdminProjectOptions,
  buildAdminVersionGroupOptions,
  buildSeriesSelectionPatch,
  getAdminProjectOptionMeta,
  getAdminSeriesMemberPositionText,
  getAdminSeriesOptionMeta,
  getAdminVersionGroupMemberPositionText,
  getAdminVersionGroupOptionMeta,
  getSeriesSelectionHint,
  isAdminSeriesSlugValid
} from '../src/lib/admin-console/content-series-options';
import type { AdminContentSeriesOption } from '../src/lib/admin-console/content-series-options';

const seriesOption = (overrides: Partial<AdminContentSeriesOption> = {}): AdminContentSeriesOption => ({
  slug: 'pc-build',
  name: '折腾主机',
  memberCount: 5,
  latestDateText: '2026-11-05',
  nextOrder: 4,
  ...overrides
});

describe('content series / version group / project options (ac-5)', () => {
  it('按系列归并：成员数去重版本组、取最近日期、算下一个次序', () => {
    const options = buildAdminContentSeriesOptions([
      // 同一版本组的两篇只算一个成员，系列名取排序后第一个非空值。
      { id: 'a1', series: 'pc-build', seriesName: '折腾主机', seriesOrder: 2, seriesTotal: 3, date: new Date('2026-11-01T00:00:00Z'), versionGroup: 'pc-build-v1' },
      { id: 'a2', series: 'pc-build', seriesName: '', seriesOrder: 5, seriesTotal: 3, date: new Date('2026-11-05T00:00:00Z'), versionGroup: 'pc-build-v1' },
      { id: 'a3', series: 'pc-build', seriesName: '折腾主机', seriesOrder: 7, date: new Date('2026-10-20T00:00:00Z') }
    ]);

    expect(options).toHaveLength(1);
    expect(options[0]).toEqual({
      slug: 'pc-build',
      name: '折腾主机',
      memberCount: 3,
      latestDateText: '2026-11-05',
      nextOrder: 8,
      // 版本组去重后只剩两个成员次序；memberCount 取声明的 seriesTotal。
      memberOrders: [2, 7]
    });
  });

  it('缺省次序从 1 起；系列名为空时回退 slug', () => {
    const options = buildAdminContentSeriesOptions([
      { id: 'b1', series: 'no-order', seriesName: '', dateLabel: '2026-01-02' }
    ]);
    expect(options[0]?.nextOrder).toBe(1);
    expect(options[0]?.name).toBe('no-order');
    expect(options[0]?.latestDateText).toBe('2026-01-02');
    // 缺失的 seriesOrder 记为 null，位次计算时排在末位。
    expect(options[0]?.memberOrders).toEqual([null]);
  });

  it('版本组选项给出最新日期与版本数', () => {
    const options = buildAdminVersionGroupOptions([
      { id: 'v1', versionGroup: 'theme-introduction', versionOrder: 1, date: new Date('2026-10-01T00:00:00Z') },
      { id: 'v2', versionGroup: 'theme-introduction', versionOrder: 2, date: new Date('2026-11-05T00:00:00Z'), versionGroupSize: 2 }
    ]);

    expect(options).toEqual([
      {
        slug: 'theme-introduction',
        latestDateText: '2026-11-05',
        versionCount: 2,
        nextOrder: 3,
        memberOrders: [1, 2]
      }
    ]);
    expect(getAdminVersionGroupOptionMeta(options[0]!)).toBe('theme-introduction · 最新 2026-11-05 · 2 个版本');
  });

  it('项目选项按 projectSlug 归并并取标题', () => {
    const options = buildAdminProjectOptions([
      { id: 'p1', projectSlug: 'versicarium', title: 'Versicarium', dateLabel: '2026-09-01', isLatestVersion: true },
      { id: 'p2', projectSlug: 'versicarium', title: 'Versicarium v1', dateLabel: '2026-08-01' }
    ]);

    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ slug: 'versicarium', versionCount: 2 });
    expect(getAdminProjectOptionMeta(options[0]!)).toContain('versicarium');
    expect(getAdminSeriesOptionMeta(seriesOption())).toBe('pc-build · 5 篇 · 最近 2026-11-05');
  });
});

describe('series selection patch (ac-5)', () => {
  it('选中已有选项：换系列改名与次序，同系列保留现值', () => {
    const option = seriesOption({ slug: 'pc-build', name: '折腾主机', nextOrder: 4 });

    expect(buildSeriesSelectionPatch({
      current: { series: '', seriesName: '', seriesOrder: '' },
      change: { kind: 'option', option }
    })).toEqual({ series: 'pc-build', seriesName: '折腾主机', seriesOrder: '4' });

    // 同一个系列：作者手改过的次序与覆盖过的名字不能被选择器改回去。
    expect(buildSeriesSelectionPatch({
      current: { series: 'pc-build', seriesName: '自定义名字', seriesOrder: '9' },
      change: { kind: 'option', option }
    })).toEqual({ series: 'pc-build', seriesName: '自定义名字', seriesOrder: '9' });
  });

  it('选「不加入系列」清空三键', () => {
    expect(buildSeriesSelectionPatch({
      current: { series: 'pc-build', seriesName: '折腾主机', seriesOrder: '3' },
      change: { kind: 'clear' }
    })).toEqual({ series: '', seriesName: '', seriesOrder: '' });
  });

  it('新建系列：seriesOrder 从 1 开始，名称与 slug 都来自输入', () => {
    expect(buildSeriesSelectionPatch({
      current: { series: 'pc-build', seriesName: '折腾主机', seriesOrder: '3' },
      change: { kind: 'create', draft: { slug: ' n5105 ', name: ' N5105 折腾 ' } }
    })).toEqual({ series: 'n5105', seriesName: 'N5105 折腾', seriesOrder: '1' });
  });

  it('slug 校验与写入端同一规则', () => {
    expect(isAdminSeriesSlugValid('pc-build')).toBe(true);
    expect(isAdminSeriesSlugValid('中文系列')).toBe(true);
    expect(isAdminSeriesSlugValid('PC Build')).toBe(false);
    expect(isAdminSeriesSlugValid('')).toBe(false);
  });
});

describe('归属位次提示（ac-33：用成员真实序号，不再拿 seriesOrder 原文当位次）', () => {
  it('10/20/30 编码 → 第 1/3、2/3、3/3 篇', () => {
    const option = { memberCount: 3, memberOrders: [10, 20, 30] as const };
    expect(getSeriesSelectionHint(option, '10')).toBe('第 1/3 篇');
    expect(getSeriesSelectionHint(option, '20')).toBe('第 2/3 篇');
    expect(getSeriesSelectionHint(option, '30')).toBe('第 3/3 篇');
    // 演示系列：4 篇、seriesOrder 10/20/30/40；旧算法 Math.min(10, 4) 会把第 1 篇算成「第 4 篇」。
    expect(getSeriesSelectionHint({ memberCount: 4, memberOrders: [10, 20, 30, 40] }, '10'))
      .toBe('第 1/4 篇');
    expect(getSeriesSelectionHint({ memberCount: 4, memberOrders: [10, 20, 30, 40] }, '40'))
      .toBe('第 4/4 篇');
  });

  it('拿不到成员次序或位次不唯一时不猜（宁可少显示，不要算错）', () => {
    expect(getSeriesSelectionHint({ memberCount: 5 }, '4')).toBe('共 5 篇');
    expect(getSeriesSelectionHint({ memberCount: 5 }, '')).toBe('共 5 篇；次序留空排在该系列最后');
    // 同一次序被多个成员占用 → 位次不唯一。
    expect(getAdminSeriesMemberPositionText({ memberCount: 2, memberOrders: [10, 10] }, '10')).toBe('');
    // 超出成员集合的次序不换算成「第 N 篇」。
    expect(getAdminSeriesMemberPositionText({ memberCount: 3, memberOrders: [10, 20, 30] }, '40')).toBe('');
  });

  it('seriesOrder 缺失的成员排末位，位次仍按真实次序算', () => {
    const [option] = buildAdminContentSeriesOptions([
      { id: 's1', series: 'demo', seriesName: '演示', seriesOrder: 10, dateLabel: '2026-11-20' },
      { id: 's2', series: 'demo', seriesName: '演示', dateLabel: '2026-11-21' },
      { id: 's3', series: 'demo', seriesName: '演示', seriesOrder: 30, dateLabel: '2026-11-22' }
    ]);

    expect(option?.memberOrders).toEqual([10, 30, null]);
    expect(getAdminSeriesMemberPositionText(option!, '10')).toBe('第 1/3 篇');
    expect(getAdminSeriesMemberPositionText(option!, '30')).toBe('第 2/3 篇');
    // 缺失次序的那篇在末位：40 会排在它前面（第 3 位）。
    expect(getSeriesSelectionHint(option!, '40')).toBe('第 3/3 篇');
    expect(getSeriesSelectionHint(option!, '')).toContain('留空');
  });

  it('版本组位次给出真实第 N/M 版；拿不到同组成员时省略位次', () => {
    const option = { versionCount: 2, memberOrders: [1, 2] as const };
    expect(getAdminVersionGroupMemberPositionText(option, '1')).toBe('第 1/2 版');
    expect(getAdminVersionGroupMemberPositionText(option, '2')).toBe('第 2/2 版');
    // 旧选项没有 memberOrders：不显示位次。
    expect(getAdminVersionGroupMemberPositionText({ versionCount: 2 }, '2')).toBe('');
    // 有成员缺 versionOrder：排位不确定，同样省略。
    expect(getAdminVersionGroupMemberPositionText({ versionCount: 2, memberOrders: [null, 2] }, '2')).toBe('');
  });
});

describe('侧栏位次提示接线（ac-33）', () => {
  const SIDEBAR = 'src/components/admin/editor/frontmatter/FrontmatterSidebar.svelte';

  it('位次落在既有字段 hint 里，不在 seriesOrder↔seriesName / versionOrder↔versionLabel 之间加行', async () => {
    const source = await readFile(path.join(process.cwd(), SIDEBAR), 'utf8');

    expect(source).toContain('getAdminSeriesMemberPositionText');
    expect(source).toContain('getAdminVersionGroupMemberPositionText');
    expect(source).toContain('本条是{seriesPositionText}');
    expect(source).toContain('本条是{versionGroupPositionText}');

    const between = (start: string, end: string): string => {
      const startIndex = source.indexOf(start);
      const endIndex = source.indexOf(end);
      expect(startIndex, `缺少 ${start}`).toBeGreaterThan(-1);
      expect(endIndex, `缺少 ${end}`).toBeGreaterThan(startIndex);
      return source.slice(startIndex, endIndex);
    };

    // 系列位次跟着「系列次序」字段的既有 hint 走；两列相邻对之间不能被撑断。
    expect(between('name="seriesOrder"', 'name="seriesName"')).toContain('本条是{seriesPositionText}');
    // 版本组位次跟着「版本顺序」字段的既有 hint 走。
    expect(between('name="versionOrder"', 'name="versionLabel"')).toContain('本条是{versionGroupPositionText}');
    // 不新增字段容器。
    expect(source).not.toContain('name="seriesPosition"');
    expect(source).not.toContain('name="versionPosition"');
  });
});
