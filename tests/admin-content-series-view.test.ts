import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AdminContentIndexItem } from '../src/lib/admin-console/content';
import {
  buildAdminContentSeriesView,
  getAdminContentSeriesViewHref
} from '../src/lib/admin-console/content';
import { buildBlogSeriesIndexFromGroups, type BlogSeriesEntry } from '../src/lib/blog-series';
import { getAdminContentSeriesBadgeTitle } from '../src/lib/admin-console/content-copy';
import {
  buildAdminContentSeriesOrderFrontmatter,
  computeAdminContentSeriesOrderAssignments
} from '../src/scripts/admin-content/order-mode';

/**
 * ac-12：系列筛选视图（`?collection=blog&series=<slug>`）拖拽写 `seriesOrder`，
 * 全组按位次 ×10 重编号（1-based：10/20/30…），写盘只 PATCH `seriesOrder`（entry 端点），
 * 公开端系列序号与后台位次同源。
 */

const CONTENT_ROW_PATH = path.resolve('src/components/admin/content/ContentRow.astro');
const INDEX_PAGE_PATH = path.resolve('src/pages/admin/content/index.astro');
const ORDER_MODE_PATH = path.resolve('src/scripts/admin-content/order-mode.ts');

const SERIES = 'theme-build-notes';

const createItem = (overrides: Partial<AdminContentIndexItem> & { id: string }): AdminContentIndexItem => {
  const { id, ...rest } = overrides;
  return {
  collection: 'blog',
  collectionLabel: '文章',
  publicEntryId: id,
  title: id,
  slug: id,
  relativePath: `content/blog/${id}/index.md`,
  publicHref: `/blog/${id}/`,
  isDraft: false,
  archive: null,
  date: new Date('2026-01-01T00:00:00.000Z'),
  dateLabel: '2026-01-01',
  year: 2026,
  tags: [],
  project: null,
  projectSlug: null,
  versionGroup: null,
  versionLabel: null,
  versionName: null,
  versionOrder: null,
  versionGroupSize: 1,
  isLatestVersion: true,
  versionIndex: 1,
  orderKey: `slug:${overrides.id}`,
  series: SERIES,
  seriesName: '主题搭建手记',
  seriesOrder: null,
  seriesIndex: null,
  seriesTotal: null,
  searchHaystack: '',
  readonlyReason: null,
  sourceError: null,
  ...rest,
  // id 由入参决定，避免「先写 id 再被 spread 覆盖」的重复键。
  id
  };
};

describe('admin content series view: 重编号算法（ac-12）', () => {
  it('按目标顺序 ×10 重编号：1-based，10/20/30…', () => {
    const { values, changed } = computeAdminContentSeriesOrderAssignments([
      { entryId: 'first', seriesOrder: 10 },
      { entryId: 'second', seriesOrder: 20 },
      { entryId: 'third', seriesOrder: 30 }
    ]);
    expect(values).toEqual([
      { entryId: 'first', seriesOrder: 10 },
      { entryId: 'second', seriesOrder: 20 },
      { entryId: 'third', seriesOrder: 30 }
    ]);
    expect(changed).toEqual([]);
  });

  it('把第三篇拖到最前：整组重编号，只交回变化成员', () => {
    const members = [
      { entryId: 'third', seriesOrder: 30 },
      { entryId: 'first', seriesOrder: 10 },
      { entryId: 'second', seriesOrder: 20 }
    ];
    const { values, changed } = computeAdminContentSeriesOrderAssignments(members);
    expect(values.map((value) => value.seriesOrder)).toEqual([10, 20, 30]);
    expect(values.map((value) => value.entryId)).toEqual(['third', 'first', 'second']);
    // 三个成员的值全部变化（30→10、10→20、20→30）。
    expect(changed).toHaveLength(3);

    // 已经是目标顺序时再保存 = 零变化，避免无意义写盘。
    expect(
      computeAdminContentSeriesOrderAssignments(values).changed
    ).toEqual([]);
  });

  it('缺失 / 重复 / 非 10 倍的旧值都会被规范成 10/20/30', () => {
    const { values } = computeAdminContentSeriesOrderAssignments([
      { entryId: 'a', seriesOrder: null },
      { entryId: 'b', seriesOrder: 7 },
      { entryId: 'c', seriesOrder: 7 }
    ]);
    expect(values).toEqual([
      { entryId: 'a', seriesOrder: 10 },
      { entryId: 'b', seriesOrder: 20 },
      { entryId: 'c', seriesOrder: 30 }
    ]);
  });

  it('写盘 payload 只改 seriesOrder：其余 frontmatter 字段原样带回', () => {
    const values = {
      title: '收尾：把变量收敛',
      date: '2026-11-05',
      slug: 'theme-build-notes-wrap-up',
      series: SERIES,
      seriesName: '主题搭建手记',
      seriesOrder: '30',
      tagsText: '',
      draft: false
    };
    const next = buildAdminContentSeriesOrderFrontmatter(values, 10);
    expect(next.seriesOrder).toBe('10');
    const changedKeys = Object.keys(next).filter(
      (key) => JSON.stringify(next[key]) !== JSON.stringify((values as Record<string, unknown>)[key])
    );
    expect(changedKeys).toEqual(['seriesOrder']);
    expect(next).not.toHaveProperty('body');
    expect(next.date).toBe('2026-11-05');
    expect(next.title).toBe('收尾：把变量收敛');
  });

  it('entry 端点只接收 frontmatter（不整条写正文）', async () => {
    const source = await readFile(ORDER_MODE_PATH, 'utf8');
    expect(source).toContain('buildAdminContentSeriesOrderFrontmatter(payload.values, change.seriesOrder)');
    expect(source).toContain('collection: \'blog\'');
    expect(source).toContain('revision: payload.revision');
    // 系列保存不发送 body 字段（正文完全不参与）。
    expect(source).not.toContain('body: payload');
  });
});

describe('admin content series view: 行数据与公开端同源（ac-12）', () => {
  it('成员按 seriesOrder → date 升序排列，版本组只占一行，entryId 取代表条目', () => {
    const items = [
      createItem({ id: 'wrap-up', title: '收尾', seriesOrder: 30, date: new Date('2026-11-05'), dateLabel: '2026-11-05' }),
      createItem({ id: 'from-zero', title: '从零开始', seriesOrder: 10, date: new Date('2026-10-24'), dateLabel: '2026-10-24' }),
      createItem({ id: 'layout-v1', title: '再谈布局 V1', seriesOrder: 20, date: new Date('2026-10-28'), dateLabel: '2026-10-28', versionGroup: 'layout', orderKey: 'versionGroup:layout' }),
      createItem({ id: 'layout-v2', title: '再谈布局 V2', seriesOrder: 20, date: new Date('2026-10-30'), dateLabel: '2026-10-30', versionGroup: 'layout', orderKey: 'versionGroup:layout' })
    ];
    const view = buildAdminContentSeriesView({ items, slug: SERIES });
    expect(view).not.toBeNull();
    expect(view!.slug).toBe(SERIES);
    expect(view!.name).toBe('主题搭建手记');
    expect(view!.rows.map((row) => row.entryId)).toEqual(['from-zero', 'layout-v2', 'wrap-up']);
    expect(view!.rows.map((row) => row.position)).toEqual([1, 2, 3]);
    expect(view!.rows.map((row) => row.seriesOrder)).toEqual([10, 20, 30]);
    // 版本组只占一行：layout 的两个版本不会重复占两行。
    expect(view!.rows.filter((row) => row.key === 'versionGroup:layout')).toHaveLength(1);
  });

  it('未知系列返回 null（列表页据此渲染空态）', () => {
    expect(buildAdminContentSeriesView({ items: [], slug: SERIES })).toBeNull();
    expect(buildAdminContentSeriesView({ items: [], slug: '  ' })).toBeNull();
  });

  it('公开端系列索引与后台视图同一套排序：重编号后序号同步', () => {
    const desiredOrder = ['third', 'first', 'second'];
    const assignments = computeAdminContentSeriesOrderAssignments(
      desiredOrder.map((entryId) => ({ entryId, seriesOrder: null }))
    );
    const orderByEntryId = new Map(
      assignments.values.map((value) => [value.entryId, value.seriesOrder])
    );

    const entries: BlogSeriesEntry[] = ['first', 'second', 'third'].map((id) => ({
      id,
      data: {
        title: id,
        date: new Date('2026-01-01T00:00:00.000Z'),
        dateText: '2026-01-01',
        series: SERIES,
        seriesName: '主题搭建手记',
        ...(orderByEntryId.has(id) ? { seriesOrder: orderByEntryId.get(id)! } : {})
      }
    }));
    const groups = entries.map((entry) => ({
      versionGroupKey: `single:${entry.id}`,
      canonicalPath: '',
      latest: entry
    }));

    const index = buildBlogSeriesIndexFromGroups(entries, groups);
    const series = index.get(SERIES);
    expect(series).toBeDefined();
    expect(series!.members.map((member) => member.entryId)).toEqual(desiredOrder);
    expect(series!.members.map((member) => member.index)).toEqual([1, 2, 3]);
    expect(series!.total).toBe(3);
  });

  it('系列徽标 title 与 URL 契约：`同系列第 N 篇，共 M 篇` + `?collection=blog&series=<slug>`', () => {
    expect(getAdminContentSeriesBadgeTitle({ index: 3, total: 5 })).toBe('同系列第 3 篇，共 5 篇');
    expect(getAdminContentSeriesViewHref(SERIES))
      .toBe('/admin/content/?collection=blog&series=theme-build-notes');
  });
});

describe('admin content series view: 视图与组件契约（ac-12 / ac-16）', () => {
  it('ContentRow 的系列徽标是进入系列视图的链接，排序把手只在 order / series 模式出现', async () => {
    const source = await readFile(CONTENT_ROW_PATH, 'utf8');
    expect(source).toContain('getAdminContentSeriesViewHref(item.series)');
    expect(source).toContain('seriesChipTitle');
    expect(source).toContain("const showsOrderControls = !isListMode");
    expect(source).toContain('<AdminContentOrderGrip label={gripLabel} disabled={gripDisabled} />');
    expect(source).toContain("mode = 'list'");
    expect(source).toContain('positionTotal');
  });

  it('系列视图常驻把手（不需 order=manual），拖拽写 seriesOrder', async () => {
    const source = await readFile(INDEX_PAGE_PATH, 'utf8');
    expect(source).toContain('data-admin-order-series');
    expect(source).toContain('mode="series"');
    expect(source).toContain('seriesOrder={row.seriesOrder}');
    expect(source).toContain('data-admin-order-unit="blog"');
  });

  it('版本组不出现把手：组内行按普通列表渲染，组头明示按版本顺序（ac-16）', async () => {
    const source = await readFile(INDEX_PAGE_PATH, 'utf8');
    // 版本组组头直言排序依据，作者不会去找把手。
    expect(source).toContain('按版本顺序（date → versionOrder）');
    // 组内版本行是普通 ContentRow（没有 mode="order" / mode="series"）。
    expect(source).not.toContain('<ContentRow item={item} mode="order" position={row.position} pinned={getRowPinned(item)}');
    expect(source).toContain('<ContentRow item={item} pinned={getRowPinned(item)} />');
  });
});

describe('admin content series layer in list（列表里的「内容系列」小节）', () => {
  const readIndexSource = (): Promise<string> => readFile(INDEX_PAGE_PATH, 'utf8');

  it('blog 段渲染「内容系列」小节：每系列一个 <details>，成员 <ol> 带系列容器标记与 aria-label', async () => {
    const source = await readIndexSource();

    // 小节头：内容系列 + N 个系列。
    expect(source).toContain('data-admin-content-subhead="series"');
    expect(source).toContain('{ADMIN_CONTENT_FIELD_COPY.series}');
    expect(source).toContain('· {sectionSeriesGroups.length} 个系列');

    const seriesSubheadIndex = source.indexOf('data-admin-content-subhead="series"');
    const versionGroupSubheadIndex = source.indexOf('data-admin-content-subhead="version-group"');
    expect(seriesSubheadIndex).toBeGreaterThan(-1);
    expect(versionGroupSubheadIndex).toBeGreaterThan(seriesSubheadIndex);
    const seriesBlock = source.slice(seriesSubheadIndex, versionGroupSubheadIndex);

    // 每个系列一个原生 <details> + <summary> 组头：系列名 + slug + 「N 篇」+ 阅读次序提示。
    expect(seriesBlock).toContain('data-admin-content-series-group={group.slug}');
    expect(seriesBlock).toContain('<details class="admin-content-series-details">');
    expect(seriesBlock).toContain('<summary class="admin-content-series-head">');
    expect(seriesBlock).toContain('{group.name}');
    expect(seriesBlock).toContain('{group.slug}');
    expect(seriesBlock).toContain('{group.total} 篇');
    expect(seriesBlock).toContain('按阅读次序（seriesOrder）');

    // 成员行：成员 <ol> 有 aria-label，且每个容器带 slug（客户端据此一个系列一个 drag session）。
    expect(seriesBlock).toContain('aria-label={`${group.name}系列成员`}');
    expect(seriesBlock).toContain('data-admin-order-series-list={group.slug}');
    expect(seriesBlock).toContain('mode="series-list"');
    expect(seriesBlock).toContain('position={row.position}');
    expect(seriesBlock).toContain('orderKey={row.key}');
    expect(seriesBlock).toContain('orderEntryId={row.entryId}');
    expect(seriesBlock).toContain('seriesOrder={row.seriesOrder}');
  });

  it('系列小节放在「独立文章」之后、「版本组」之前，且只在 blog 段渲染（两段计数口径不变）', async () => {
    const source = await readIndexSource();

    const standaloneIndex = source.indexOf('data-admin-content-subhead="standalone"');
    const seriesIndex = source.indexOf('data-admin-content-subhead="series"');
    const versionGroupIndex = source.indexOf('data-admin-content-subhead="version-group"');
    expect(standaloneIndex).toBeGreaterThan(-1);
    expect(seriesIndex).toBeGreaterThan(standaloneIndex);
    expect(versionGroupIndex).toBeGreaterThan(seriesIndex);

    // 系列层只挂在 blog 段；projects / bits 等段照旧。
    expect(source).toContain('const getSectionSeriesGroups = (');
    expect(source).toContain("collection === 'blog' ? groups : []");
    expect(source).toContain('const sectionSeriesGroups = getSectionSeriesGroups(');
    // 「独立文章」「版本组」两段的原有计数文案仍在（不改语义的口径 B）。
    expect(source).toContain('· {standaloneSection.count} 篇');
    expect(source).toContain('· {versionGroupSection.count} 个版本组');
  });

  it('ContentRow 的 series-list 模式：保留行操作（编辑 / 更多）并渲染把手', async () => {
    const source = await readFile(CONTENT_ROW_PATH, 'utf8');

    expect(source).toContain("mode?: 'list' | 'order' | 'series' | 'series-list'");
    expect(source).toContain('const showsRowActions = isListMode || isSeriesListMode');
    expect(source).toContain('showsRowActions ? (');
    expect(source).toContain("isSeriesListMode && 'admin-content-item--series-list'");
    // series 与 series-list 共用同一套拖拽标记；单系列视图行为不变。
    expect(source).toContain("const isSeriesMode = mode === 'series' || mode === 'series-list'");
    expect(source).toContain("showsOrderControls && !isSeriesListMode && 'admin-content-item--order'");
  });

  it('回归：?series= 单系列视图与排序模式的渲染契约不受列表系列层影响', async () => {
    const source = await readIndexSource();

    // 单系列视图仍是 root 上的 data-admin-order-series + mode="series"。
    expect(source).toContain('data-admin-order-series={isSeriesView ? pageData.filterState.series : undefined}');
    expect(source).toContain('mode="series"');
    // 排序模式仍是一行一个展示单元，不出现 series-list。
    const orderRowsBlockStart = source.indexOf('orderRows.map((row) => (');
    expect(orderRowsBlockStart).toBeGreaterThan(-1);
    const orderRowsBlock = source.slice(orderRowsBlockStart, orderRowsBlockStart + 900);
    expect(orderRowsBlock).toContain('mode="order"');
    expect(orderRowsBlock).not.toContain('series-list');
  });
});
