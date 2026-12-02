import { describe, expect, it } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AdminContentIndexItem } from '../src/lib/admin-console/content';
import {
  buildAdminContentSeriesView,
  getAdminContentSeriesViewHref
} from '../src/lib/admin-console/content';
import { buildBlogSeriesIndexFromGroups, type BlogSeriesEntry } from '../src/lib/blog-series';
import {
  ADMIN_CONTENT_SECTION_HINT_COPY,
  ADMIN_CONTENT_SERIES_BAND_COPY,
  getAdminContentSeriesBadgeTitle,
  getAdminContentSeriesIndexMetaLabel
} from '../src/lib/admin-console/content-copy';
import {
  buildAdminContentSeriesOrderFrontmatter,
  computeAdminContentSeriesOrderAssignments
} from '../src/scripts/admin-content/order-mode-requests';

/**
 * ac-12：系列筛选视图（`?collection=blog&series=<slug>`）拖拽写 `seriesOrder`，
 * 全组按位次 ×10 重编号（1-based：10/20/30…），写盘只 PATCH `seriesOrder`（entry 端点），
 * 公开端系列序号与后台位次同源。
 */

const CONTENT_ROW_PATH = path.resolve('src/components/admin/content/ContentRow.astro');
const INDEX_PAGE_PATH = path.resolve('src/pages/admin/content/index.astro');
const SERIES_BAND_PATH = path.resolve('src/components/admin/content/AdminSeriesBand.astro');
const CONSOLE_CSS_PATH = path.resolve('src/styles/components/admin/content/console.css');

/**
 * 拆分后的引擎是同目录的一组模块：源码级契约（端点边界 / 负向断言）按目录拼接读取，
 * 覆盖与原单文件等价且更宽（任一子模块出现禁止片段都会让断言失败）。
 */
const readOrderModeSources = async (): Promise<string> => {
  const dir = path.resolve('src/scripts/admin-content');
  const names = (await readdir(dir))
    .filter((name) => /^order-mode.*\.ts$/u.test(name))
    .sort();
  const parts = await Promise.all(names.map((name) => readFile(path.join(dir, name), 'utf8')));
  return parts.join('\n');
};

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
    const source = await readOrderModeSources();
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

  it('版本组不出现把手：组内行按普通列表渲染，排序依据在段头说明一次（ac-15 / ac-16）', async () => {
    const source = await readFile(INDEX_PAGE_PATH, 'utf8');

    // 段级一次：版本组段头给出「按版本顺序」，字段名与比较方向只放在 title。
    expect(source).toContain('data-admin-content-subhead="version-group"');
    expect(source).toContain('ADMIN_CONTENT_SECTION_HINT_COPY.versionGroup');
    expect(source).toContain('ADMIN_CONTENT_SECTION_HINT_COPY.versionGroupTitle');
    expect(ADMIN_CONTENT_SECTION_HINT_COPY.versionGroup).toBe('按版本顺序');
    expect(ADMIN_CONTENT_SECTION_HINT_COPY.versionGroupTitle).toContain('versionOrder');

    // 组头不再逐组重复排序依据。
    const versionGroupBlockStart = source.indexOf('data-admin-content-version-group={group.versionGroup}');
    expect(versionGroupBlockStart).toBeGreaterThan(-1);
    const versionGroupBlock = source.slice(
      versionGroupBlockStart,
      source.indexOf('</details>', versionGroupBlockStart)
    );
    expect(versionGroupBlock).not.toContain('versionOrder');
    expect(versionGroupBlock).not.toContain('admin-content-series-head__order-hint');

    // 组内版本行是普通 ContentRow（没有 mode="order" / mode="series"）。
    expect(source).not.toContain('<ContentRow item={item} mode="order" position={row.position} pinned={getRowPinned(item)}');
    expect(versionGroupBlock).toContain('<ContentRow item={item} pinned={getRowPinned(item)} />');
  });
});

describe('admin content series layer in list（列表里的「内容系列」小节）', () => {
  const readIndexSource = (): Promise<string> => readFile(INDEX_PAGE_PATH, 'utf8');

  it('blog 段每个系列渲染一个可展开的折叠带（AdminSeriesBand）：组头含 sr-only 类型词 / 名称 / 标识 / 元信息，默认折叠（ac-6 / ac-7 / ac-9）', async () => {
    const [source, bandSource] = await Promise.all([
      readIndexSource(),
      readFile(SERIES_BAND_PATH, 'utf8')
    ]);

    // 小节头：内容系列 + N 个系列 + 段级排序依据（段头仍由页面渲染一次）。
    expect(source).toContain('data-admin-content-subhead="series"');
    expect(source).toContain('{ADMIN_CONTENT_FIELD_COPY.series}');
    expect(source).toContain('· {sectionSeriesGroups.length} 个系列');

    const seriesSubheadIndex = source.indexOf('data-admin-content-subhead="series"');
    const versionGroupSubheadIndex = source.indexOf('data-admin-content-subhead="version-group"');
    expect(seriesSubheadIndex).toBeGreaterThan(-1);
    expect(versionGroupSubheadIndex).toBeGreaterThan(seriesSubheadIndex);
    const seriesBlock = source.slice(seriesSubheadIndex, versionGroupSubheadIndex);

    // 页面只留段头：折叠容器的 DOM 只在组件里产出一次（成员已在独立文章 / 版本组段渲染过，
    // 展开区是「允许重复」的投影，所以模板绝不能再多渲染一份）。
    expect(seriesBlock).not.toContain('<details');
    expect(seriesBlock).not.toContain('<summary');
    expect(seriesBlock).not.toContain('mode="series-list"');
    expect(seriesBlock).not.toContain('data-admin-order-series-list');

    // 折叠带 = <li data-admin-content-series-group> > <details>（默认折叠，不写 open）> <summary>。
    expect(bandSource).toContain('data-admin-content-series-group={group.slug}');
    expect(bandSource).toContain('<details class="admin-content-series-details">');
    expect(bandSource).not.toMatch(/<details[^>]*\sopen[\s>]/u);
    expect(bandSource).toContain('class="admin-content-series-head admin-content-series-head--band"');

    // 组头：sr-only 类型词（可见类型由「内容系列」小节头承担，组头不再重复一枚可见标签）
    // + 名称 + 常显 mono slug + 元信息 + chevron，与版本组组头同构。
    // 0.2.1：组头不再有「调整阅读次序」链接；系列视图入口由成员行/列表行的系列胶囊承担
    // （ContentRow 的 getAdminContentSeriesViewHref(item.series)）。
    expect(bandSource).toContain('<span class="admin-sr-only">{ADMIN_CONTENT_SERIES_BAND_COPY.kind}</span>');
    expect(bandSource).not.toContain('admin-content-series-band__kind');
    expect(bandSource).toContain('<strong class="admin-content-series-head__name">{group.name}</strong>');
    expect(bandSource).toContain('admin-content-series-band__slug');
    expect(bandSource).toContain('getAdminContentSeriesIndexMetaLabel(');
    expect(bandSource).not.toContain('admin-content-series-band__link');
    expect(bandSource).not.toContain('调整阅读次序');
    expect(bandSource).toContain('class="admin-content-series-head__chevron"');
    // 折叠态默认：脏徽标初始 hidden，只有本组拖过才由客户端显示。
    expect(bandSource).toContain('data-admin-order-dirty');

    // ac-7：系列视图链接必须同时携带 collection 与 series 两个参数（单 series 会静默退化成总览页）。
    // 链接已从组头移到行内系列胶囊：ContentRow 用它渲染 href。
    expect(getAdminContentSeriesViewHref('admin-ux-demo'))
      .toBe('/admin/content/?collection=blog&series=admin-ux-demo');
  });

  it('层级去重：可见「内容系列」只由小节头表达，组头类型词只在 sr-only / title 里出现', async () => {
    const [source, bandSource] = await Promise.all([
      readIndexSource(),
      readFile(SERIES_BAND_PATH, 'utf8')
    ]);

    // 小节头保留：可见层级名恰好一处。
    expect(source).toContain('data-admin-content-subhead="series"');
    expect(source).toContain('<span class="admin-content-list-subhead__label">{ADMIN_CONTENT_FIELD_COPY.series}</span>');
    // 组头不再有可见类型标签：只剩下 sr-only 类型词与 title 里的类型前缀。
    expect(bandSource).not.toContain('admin-content-series-band__kind');
    expect(bandSource).not.toMatch(/>内容系列</u);
    expect(bandSource).toContain('<span class="admin-sr-only">{ADMIN_CONTENT_SERIES_BAND_COPY.kind}</span>');
    expect(ADMIN_CONTENT_SERIES_BAND_COPY.kind).toBe('内容系列');
    expect(ADMIN_CONTENT_SERIES_BAND_COPY.summaryTitle('后台体验演示', 4)).toContain('内容系列「后台体验演示」');
  });

  it('「内容系列」段头只保留 label → hint → count：没有系列间排序控件（ac-2）', async () => {
    const source = await readIndexSource();
    const seriesSubheadIndex = source.indexOf('data-admin-content-subhead="series"');
    expect(seriesSubheadIndex).toBeGreaterThan(-1);
    const bandIndex = source.indexOf('<AdminSeriesBand', seriesSubheadIndex);
    expect(bandIndex).toBeGreaterThan(seriesSubheadIndex);
    const subheadBlock = source.slice(seriesSubheadIndex, bandIndex);

    // 子节点顺序：label → hint → count；段头右侧不再有按钮槽或按钮。
    const order = [
      'admin-content-list-subhead__label',
      'admin-content-list-subhead__hint',
      'admin-content-list-subhead__count'
    ];
    const positions = order.map((needle) => subheadBlock.indexOf(needle));
    expect(positions.every((position) => position > -1)).toBe(true);
    expect(positions).toEqual([...positions].sort((left, right) => left - right));
    expect(subheadBlock.indexOf('</li>')).toBeGreaterThan(positions.at(-1)!);

    // 系列间排序已下线：页面不再渲染控件，也不再读取 seriesOrder 快照。
    expect(subheadBlock).not.toContain('admin-content-list-subhead__actions');
    expect(subheadBlock).not.toContain('data-admin-series-order-controls');
    expect(source).not.toContain('AdminSeriesOrderControls');
    expect(source).not.toContain('pageData.seriesOrder');
    expect(source).not.toContain('pageData.seriesOrderIssues');
  });

  it('内容系列折叠带结构不变：每带唯一 order unit + 原生 details/summary（ac-2 结构零回归）', async () => {
    const bandSource = await readFile(SERIES_BAND_PATH, 'utf8');
    const markup = bandSource.replace(/\{\/\*[\s\S]*?\*\/\}/gu, '');
    expect((markup.match(/data-admin-order-unit=\{/gu) ?? [])).toHaveLength(1);
    expect(markup).toContain('data-admin-content-series-group={group.slug}');
    expect(markup).toContain('<details class="admin-content-series-details">');
    expect(markup).toContain('<summary');
    expect(markup).toContain('class="admin-content-series-head admin-content-series-head--band"');
  });

  it('折叠带的可访问性：summary 是原生折叠控件（可聚焦 / Enter·Space / aria-expanded），chevron 随开合旋转（ac-9）', async () => {
    const [bandSource, consoleCss] = await Promise.all([
      readFile(SERIES_BAND_PATH, 'utf8'),
      readFile(CONSOLE_CSS_PATH, 'utf8')
    ]);

    const summaryStart = bandSource.indexOf('<summary');
    expect(summaryStart).toBeGreaterThan(-1);
    const summaryTag = bandSource.slice(summaryStart, bandSource.indexOf('>', summaryStart) + 1);
    // 不给 summary 抢 tabindex / aria-hidden：原生 summary 自带可聚焦与 aria-expanded 语义。
    expect(summaryTag).not.toContain('tabindex');
    expect(summaryTag).not.toContain('aria-hidden');
    expect(summaryTag).not.toContain('role=');
    // 说明文案走 title（折叠态是默认态，组头自己承担可发现性）。
    expect(summaryTag).toContain('title={ADMIN_CONTENT_SERIES_BAND_COPY.summaryTitle(');

    // 组头与版本组共用 `.admin-content-series-head` 几何 → chevron 旋转规则直接复用。
    expect(consoleCss).toContain('.admin-content-series-details[open] > .admin-content-series-head .admin-content-series-head__chevron');
    expect(consoleCss).toContain('transform: rotate(180deg)');
    // 组头键盘焦点可见（既有实现，系列带复用同一个类即可拿到）。
    expect(consoleCss).toContain('.admin-content-series-head:focus-visible');
  });

  it('索引带元信息文案：几篇 · 最新日期 · 几篇草稿（ac-13 / ac-16）', () => {
    expect(getAdminContentSeriesIndexMetaLabel({ total: 4, latestDateLabel: '2026-11-23', draftCount: 0 }))
      .toBe('4 篇 · 最新 2026-11-23');
    expect(getAdminContentSeriesIndexMetaLabel({ total: 4, latestDateLabel: '2026-11-23', draftCount: 2 }))
      .toBe('4 篇 · 最新 2026-11-23 · 2 篇草稿');
    // 全员无日期时不留悬空的「最新」。
    expect(getAdminContentSeriesIndexMetaLabel({ total: 3, latestDateLabel: null, draftCount: 0 }))
      .toBe('3 篇');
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

  it('系列视图 / 系列带成员行的标题直达编辑页，排序模式标题保持纯文本（ac-6）', async () => {
    const source = await readFile(CONTENT_ROW_PATH, 'utf8');

    // 判定单一来源：list 与「系列」两模式（series / series-list）共用同一枚编辑链接。
    expect(source).toContain("const isSeriesMode = mode === 'series' || mode === 'series-list'");
    expect(source).toContain('const showsTitleLink = isListMode || isSeriesMode');
    expect(source).toContain('showsTitleLink ? (');
    // order 模式是「展示单元」（可能聚合一个版本组），明确不在链接分支里。
    const titleLinkDeclaration = /const showsTitleLink = ([^;]+);/u.exec(source)?.[1] ?? '';
    expect(titleLinkDeclaration).toBe('isListMode || isSeriesMode');

    // 链接分支复用列表行的锚点契约（class / data 钩子 / 编辑 href）。
    const linkBranch = /showsTitleLink \? \(([\s\S]*?)\) : \(/u.exec(source)?.[1] ?? '';
    expect(linkBranch).toContain('<a class="admin-content-row-title"');
    expect(linkBranch).toContain('href={entryTitleHref}');
    expect(linkBranch).toContain('data-admin-content-row-title');

    // 纯文本分支只剩 order 模式：标题渲染节点恰好两处（一枚链接 + 一枚 span），
    // 且 span 必须排在链接分支之后（= 三元表达式的 else 分支）。
    expect(source).toContain('<span class="admin-content-row-title" data-admin-content-row-title>{item.title}</span>');
    expect((source.match(/<span class="admin-content-row-title"/gu) ?? [])).toHaveLength(1);
    expect((source.match(/<a class="admin-content-row-title"/gu) ?? [])).toHaveLength(1);
    expect(source.indexOf('showsTitleLink ? ('))
      .toBeLessThan(source.indexOf('<span class="admin-content-row-title"'));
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
