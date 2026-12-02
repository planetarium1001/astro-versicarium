import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getAdminContentSeriesBadgeLabel,
  resolveAdminContentProjectVersionStates,
  resolveAdminContentVersionGroupStates
} from '../src/lib/admin-console/content-series';
import {
  ADMIN_CONTENT_SECTION_HINT_COPY,
  ADMIN_CONTENT_SERIES_ORDER_COPY,
  getAdminContentOrderUnitChipLabel,
  getAdminContentOrderUnitChipTitle,
  getAdminContentSeriesChipTitle,
  getAdminContentVersionChipLabel,
  getAdminContentVersionChipTitle
} from '../src/lib/admin-console/content-copy';

/**
 * ac-25：行内不再出现类型前缀（「版本组：」等），类型只由分区标题 / sr-only 类型词表达；
 * ac-26：行内元信息统一为 `.admin-content-chip` 基元，版本序号按升序（最早 = 第 1 版）；
 * ac-27：chip 可见文本 aria-hidden + sr-only 全句，删掉可见前缀后读屏仍能得知「这是版本组」；
 * ac-32：版本组不可拖（行内无把手），内容系列成员行可拖且保留「编辑 / 更多」，
 *        展开分组后每行「更多」面板默认不可见（不堆叠遮挡计数列）。
 *
 * 仓内没有 @testing-library/svelte：纯函数直接测，组件契约用源码断言（与既有测试同一约定）。
 */

const CONTENT_ROW_PATH = path.resolve('src/components/admin/content/ContentRow.astro');
const INDEX_PAGE_PATH = path.resolve('src/pages/admin/content/index.astro');
const SERIES_BAND_PATH = path.resolve('src/components/admin/content/AdminSeriesBand.astro');
const CONSOLE_CSS_PATH = path.resolve('src/styles/components/admin/content/console.css');

type VersionFixture = {
  id: string;
  versionGroup?: string | null;
  dateText: string;
  versionOrder?: number | null;
  versionLabel?: string | null;
  versionName?: string | null;
  title?: string;
};

const blogVersion = ({
  id,
  versionGroup = 'demo',
  dateText,
  versionOrder = null,
  versionLabel = null,
  versionName = null,
  title = id
}: VersionFixture) => ({
  id,
  versionGroup,
  title,
  versionLabel,
  versionName,
  date: new Date(`${dateText}T00:00:00+08:00`),
  versionOrder
});

const projectVersion = (input: {
  id: string;
  projectSlug: string;
  dateText: string;
  versionOrder?: number | null;
  versionLabel?: string | null;
}) => ({
  id: input.id,
  projectSlug: input.projectSlug,
  title: input.projectSlug,
  versionLabel: input.versionLabel ?? null,
  versionName: null,
  date: new Date(`${input.dateText}T00:00:00+08:00`),
  versionOrder: input.versionOrder ?? null
});

/** 取 index.astro 里某个组容器（`data-admin-content-*-group`）的整段 DOM 源码。 */
const sliceGroupBlock = (source: string, marker: string): string => {
  const start = source.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf('</details>', start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end + '</details>'.length);
};

/** 去掉注释后的源码：断言「不再出现某文案」时只看会渲染的部分，注释里的反例词不算。 */
const stripComments = (source: string): string => source
  .replace(/\{\/\*[\s\S]*?\*\/\}/gu, '')
  .replace(/\/\*[\s\S]*?\*\//gu, '')
  .replace(/<!--[\s\S]*?-->/gu, '')
  .replace(/^[ \t]*\/\/[^\n]*$/gmu, '');

/** 从 `<summary …>` 到 `</summary>` 的组头源码。 */
const sliceSummary = (groupBlock: string): string => {
  const start = groupBlock.indexOf('<summary class="admin-content-series-head">');
  expect(start).toBeGreaterThan(-1);
  const end = groupBlock.indexOf('</summary>', start);
  expect(end).toBeGreaterThan(start);
  return groupBlock.slice(start, end + '</summary>'.length);
};

describe('admin content chip: versionIndex 升序（ac-26）', () => {
  it('blog 版本组：最早 = 第 1 版，最新 = 第 N 版（与 isLatestVersion 并存）', () => {
    const items = [
      blogVersion({ id: 'demo-v1', dateText: '2026-11-24', versionLabel: 'v1.0', title: '演示：v1.0' }),
      blogVersion({ id: 'demo-v2', dateText: '2026-11-25', versionLabel: 'v2.0', title: '演示：v2.0' })
    ];

    const states = resolveAdminContentVersionGroupStates(items);

    expect(states.get('demo-v1')).toEqual({
      isLatestVersion: false,
      versionGroupSize: 2,
      versionIndex: 1
    });
    expect(states.get('demo-v2')).toEqual({
      isLatestVersion: true,
      versionGroupSize: 2,
      versionIndex: 2
    });
    // 升序序号与「最新版 = 组内最大序号」这条不变量一致，不需要组件侧再用布尔反推。
    expect(states.get('demo-v2')!.versionIndex).toBe(states.get('demo-v2')!.versionGroupSize);
  });

  it('三版本组按 versionOrder 升序编号：序号是 1/2/3，不是倒序索引', () => {
    const items = [
      blogVersion({ id: 'v3', dateText: '2026-01-01', versionOrder: 30 }),
      blogVersion({ id: 'v1', dateText: '2026-01-01', versionOrder: 10 }),
      blogVersion({ id: 'v2', dateText: '2026-01-01', versionOrder: 20 })
    ];

    const states = resolveAdminContentVersionGroupStates(items);

    expect(states.get('v1')!.versionIndex).toBe(1);
    expect(states.get('v2')!.versionIndex).toBe(2);
    expect(states.get('v3')!.versionIndex).toBe(3);
  });

  it('无版本组的条目 = 自身唯一版本，序号恒为 1', () => {
    const states = resolveAdminContentVersionGroupStates([
      blogVersion({ id: 'single-a', versionGroup: null, dateText: '2026-01-01' }),
      blogVersion({ id: 'single-b', versionGroup: null, dateText: '2026-02-01' })
    ]);

    expect(states.get('single-a')).toEqual({
      isLatestVersion: true,
      versionGroupSize: 1,
      versionIndex: 1
    });
    expect(states.get('single-b')).toEqual({
      isLatestVersion: true,
      versionGroupSize: 1,
      versionIndex: 1
    });
  });

  it('projects：多版本项目 v1.0 = 第 1/2 版，单版本项目 = 第 1/1 版', () => {
    const states = resolveAdminContentProjectVersionStates([
      projectVersion({ id: 'demo-v1', projectSlug: 'demo', dateText: '2026-01-01', versionLabel: 'v1.0.0' }),
      projectVersion({ id: 'demo-v2', projectSlug: 'demo', dateText: '2026-03-01', versionLabel: 'v2.0.0' }),
      projectVersion({ id: 'single', projectSlug: 'single', dateText: '2026-02-01' })
    ]);

    expect(states.get('demo-v1')).toEqual({
      isLatestVersion: false,
      versionGroupSize: 2,
      versionIndex: 1
    });
    expect(states.get('demo-v2')).toEqual({
      isLatestVersion: true,
      versionGroupSize: 2,
      versionIndex: 2
    });
    expect(states.get('single')).toEqual({
      isLatestVersion: true,
      versionGroupSize: 1,
      versionIndex: 1
    });
  });
});

describe('admin content chip: 文案与可访问名（ac-26 / ac-27）', () => {
  it('版本 chip 可见文案：`vX · 第 N/M 版 · 最新|历史`，没有版本号时省略首段', () => {
    expect(getAdminContentVersionChipLabel({
      versionLabel: 'v2.0',
      index: 2,
      total: 2,
      isLatest: true
    })).toBe('v2.0 · 第 2/2 版 · 最新');
    expect(getAdminContentVersionChipLabel({
      versionLabel: 'v1.0',
      index: 1,
      total: 2,
      isLatest: false
    })).toBe('v1.0 · 第 1/2 版 · 历史');
    // 单版本项目：没有版本号时不留空的 `·` 段。
    expect(getAdminContentVersionChipLabel({
      versionLabel: null,
      index: 1,
      total: 1,
      isLatest: true
    })).toBe('第 1/1 版 · 最新');
  });

  it('版本 chip 可访问名：含类型词「版本组」与「第几版，共几版」', () => {
    expect(getAdminContentVersionChipTitle({
      versionGroup: 'beta',
      versionLabel: 'v2.0',
      versionName: '修订',
      index: 2,
      total: 2,
      isLatest: true
    })).toBe('版本组 beta 修订 v2.0：最新版本，第 2 版，共 2 版');
    expect(getAdminContentVersionChipTitle({
      versionGroup: 'beta',
      versionLabel: 'v1.0',
      versionName: '修订',
      index: 1,
      total: 2,
      isLatest: false
    })).toBe('版本组 beta 修订 v1.0：历史版本，第 1 版，共 2 版');
  });

  it('系列 chip：可见文案沿用「系列名 · 第 N/M 篇」，可访问名补「内容系列」类型词', () => {
    expect(getAdminContentSeriesBadgeLabel({ name: '后台体验演示', index: 4, total: 4 }))
      .toBe('后台体验演示 · 第 4/4 篇');
    expect(getAdminContentSeriesChipTitle({
      series: 'admin-ux-demo',
      name: '后台体验演示',
      index: 4,
      total: 4
    })).toBe('内容系列后台体验演示：同系列第 4 篇，共 4 篇');
  });

  it('排序模式的聚合 chip：blog = 「N 个版本」，projects = 「项目标识：x · N 个版本」，单版本 = null', () => {
    const blogLabel = getAdminContentOrderUnitChipLabel({ memberCount: 2, hasVersionGroup: true });
    expect(blogLabel).toBe('2 个版本');
    expect(getAdminContentOrderUnitChipTitle({
      title: '版本组演示修订',
      memberCount: 2,
      hasVersionGroup: true
    })).toBe('版本组版本组演示修订：2 个版本，整组按一个单元排序');

    expect(getAdminContentOrderUnitChipLabel({
      memberCount: 3,
      projectSlug: 'versicarium'
    })).toBe('项目标识：versicarium · 3 个版本');
    // 单版本项目只显示项目标识；普通独立文章没有聚合信息。
    expect(getAdminContentOrderUnitChipLabel({ memberCount: 1, projectSlug: 'solo' }))
      .toBe('项目标识：solo');
    expect(getAdminContentOrderUnitChipLabel({ memberCount: 1 })).toBeNull();
  });
});

describe('admin content chip: ContentRow 源码契约（ac-25 / ac-26 / ac-27 / ac-32）', () => {
  it('行内不再出现类型前缀与旧徽标 class', async () => {
    const source = stripComments(await readFile(CONTENT_ROW_PATH, 'utf8'));

    expect(source).not.toContain('prefixLabel');
    expect(source).not.toContain('metaLabel');
    expect(source).not.toContain('admin-content-row-mark');
    // 旧版本号胶囊 / 旧前缀 class 都已删除，只剩 chip 基元。
    expect(source).not.toContain('"admin-content-row-version"');
    expect(source).not.toContain('admin-content-order-row-prefix');
    // 行内不得出现可见的「版本组：」；类型只由组头 sr-only 与 chip 可访问名表达。
    expect(source).not.toContain('版本组：');
  });

  it('title-row 顺序固定：标题 → 聚合 chip → 系列 chip → 版本 chip → 置顶 → 草稿 → 归档 → 源文件异常', async () => {
    const source = await readFile(CONTENT_ROW_PATH, 'utf8');
    const titleRowStart = source.indexOf('class="admin-content-item__title-row"');
    expect(titleRowStart).toBeGreaterThan(-1);
    const titleRow = source.slice(titleRowStart);

    const markers = [
      'data-admin-content-row-title',
      'data-admin-content-chip="unit"',
      'data-admin-content-chip="series"',
      'data-admin-content-chip="version"',
      'data-admin-content-chip="pin"',
      'data-admin-content-chip="draft"',
      'data-admin-content-chip="archive"',
      'class="admin-content-source-error"'
    ].map((marker) => {
      const index = titleRow.indexOf(marker);
      expect(index, `missing marker: ${marker}`).toBeGreaterThan(-1);
      return { marker, index };
    });

    const sorted = markers.slice().sort((left, right) => left.index - right.index);
    expect(sorted.map((entry) => entry.marker)).toEqual(markers.map((entry) => entry.marker));
  });

  it('chip 结构：可见短标签 aria-hidden + sr-only 全句（系列 / 版本各一枚）', async () => {
    const source = await readFile(CONTENT_ROW_PATH, 'utf8');

    // 系列 chip 是链接，指向系列筛选视图，data 属性与可访问名都保留。
    expect(source).toContain('class="admin-content-chip admin-content-chip--series"');
    expect(source).toContain('data-admin-content-row-series={item.series ?? undefined}');
    expect(source).toContain('href={seriesViewHref ?? undefined}');
    expect(source).toContain('<span class="admin-sr-only">{seriesChipTitle}</span>');
    expect(source).toContain('<span aria-hidden="true">{seriesBadgeLabel}</span>');

    // 版本 chip：一枚胶囊，可见文案 = getAdminContentVersionChipLabel（首段等宽），
    // 可访问名 = getAdminContentVersionChipTitle（含「版本组 + 第几版，共几版」）。
    expect(source).toContain('getAdminContentVersionChipLabel({');
    expect(source).toContain('getAdminContentVersionChipTitle({');
    expect(source).toContain('<span class="admin-sr-only">{versionChipTitle}</span>');
    expect(source).toContain('admin-content-chip__num');
    expect(source).toContain('data-admin-content-row-version-state={item.isLatestVersion ? \'latest\' : \'history\'}');
    // 「最新 / 历史」不再是独立徽标：旧的两枚并列写法已删除。
    expect(source).not.toContain('{item.isLatestVersion ? \'最新\' : \'历史\'}');
  });

  it('置顶 chip 常驻 DOM + hidden 切换（取消置顶后再置顶，徽标回得来）', async () => {
    const source = await readFile(CONTENT_ROW_PATH, 'utf8');

    expect(source).toContain('const showsPinChip = isOrderMode || isListMode');
    expect(source).toContain('data-admin-content-row-pin');
    expect(source).toContain('hidden={!isPinned}');
    // 草稿 / 归档同样只用 hidden 切换，不改 DOM 结构。
    expect(source).toContain('hidden={!item.isDraft}');
    expect(source).toContain('hidden={item.archive !== false}');
    // 旧写法（已置顶才进 DOM）必须消失。
    expect(source).not.toContain('isPinned && (isOrderMode || isListMode)');
  });

  it('排序模式的聚合信息走 unitChip（旧 prefixLabel / metaLabel 链路已删除）', async () => {
    const [contentRowSource, indexPageSource, contentSource] = await Promise.all([
      readFile(CONTENT_ROW_PATH, 'utf8'),
      readFile(INDEX_PAGE_PATH, 'utf8'),
      readFile(path.resolve('src/lib/admin-console/content.ts'), 'utf8')
    ]);

    expect(contentRowSource).toContain('unitChip?: { label: string; title: string } | null');
    expect(indexPageSource).toContain('unitChip={row.unitChip}');
    expect(indexPageSource).not.toContain('prefixLabel');
    expect(indexPageSource).not.toContain('metaLabel');
    // 日期列只放日期：聚合说明不再塞进 meta 段落。
    expect(indexPageSource).not.toContain('admin-content-order-row-meta');
    expect(contentSource).toContain('getAdminContentOrderUnitChipLabel(');
    expect(contentSource).toContain('getAdminContentOrderUnitChipTitle(');
    expect(contentSource).not.toContain('prefixLabel');
    expect(contentSource).not.toContain('metaLabel');
  });
});

describe('admin content chip: 组头同构（ac-25 / ac-27 / ac-13 / ac-15）', () => {
  // index.astro 里只剩两类组头（版本组 / 项目组）；内容系列段改为 AdminSeriesBand 组件，
  // 它的组头同构契约在下面的「系列段是可展开的折叠带」用例里单独覆盖。
  const GROUP_SPECS = [
    { kind: '版本组', marker: 'data-admin-content-version-group={group.versionGroup}' },
    { kind: '项目', marker: 'data-admin-content-project-group={group.projectSlug}' }
  ] as const;

  it('两处组头共用同一套 DOM：sr-only 类型词 + 名称 + slug + 计数 + 折叠摘要 + chevron', async () => {
    const source = await readFile(INDEX_PAGE_PATH, 'utf8');

    for (const spec of GROUP_SPECS) {
      const summary = sliceSummary(sliceGroupBlock(source, spec.marker));

      expect(summary, spec.kind).toContain('<span class="admin-content-series-head__title">');
      expect(summary, spec.kind).toContain('<span class="admin-sr-only">');
      expect(summary, spec.kind).toContain('class="admin-content-series-head__name"');
      expect(summary, spec.kind).toContain('<code class="admin-content-series-head__series">');
      expect(summary, spec.kind).toContain('class="admin-content-series-head__count"');
      expect(summary, spec.kind).toContain('class="admin-content-series-head__digest"');
      expect(summary, spec.kind).toContain('class="admin-content-series-head__chevron"');
      // ac-15：排序依据已上提到段头，组头不再逐组重复（连字段名都不出现）。
      expect(summary, spec.kind).not.toContain('admin-content-series-head__order-hint');
      expect(summary, spec.kind).not.toContain('versionOrder');
      // 三段都没有可见前缀元素（旧的 `__label` 与把前缀塞进 slug 的写法都删除）。
      expect(summary, spec.kind).not.toContain('admin-content-series-head__label');
      expect(summary, spec.kind).not.toContain('>版本组：<');
      expect(summary, spec.kind).not.toContain('>项目标识：<');
    }
  });

  it('sr-only 类型词按组类型给出，名称与 slug 是裸值，折叠摘要取 content-copy（ac-13）', async () => {
    const source = await readFile(INDEX_PAGE_PATH, 'utf8');

    const versionSummary = sliceSummary(sliceGroupBlock(source, GROUP_SPECS[0].marker));
    expect(versionSummary).toContain('<span class="admin-sr-only">{ADMIN_CONTENT_FIELD_COPY.versionGroup}：</span>');
    expect(versionSummary).toContain('<strong class="admin-content-series-head__name">{group.displayTitle}</strong>');
    expect(versionSummary).toContain('<code class="admin-content-series-head__series">{group.versionGroup}</code>');
    expect(versionSummary).toContain('{group.versionCount} 个版本');
    expect(versionSummary).toContain('{getAdminContentGroupDigestLabel(group.digest)}');
    expect(versionSummary).toContain('{getAdminContentGroupDigestTitle(group.digest)}');

    const projectSummary = sliceSummary(sliceGroupBlock(source, GROUP_SPECS[1].marker));
    expect(projectSummary).toContain('<span class="admin-sr-only">项目：</span>');
    expect(projectSummary).toContain('<code class="admin-content-series-head__series">{group.projectSlug}</code>');
    expect(projectSummary).not.toContain('{ADMIN_CONTENT_FIELD_COPY.projectSlug}：');
    expect(projectSummary).toContain('{getAdminContentGroupDigestLabel(group.digest)}');
  });

  it('段级排序依据每段一次、组头零次（ac-15）', async () => {
    const source = await readFile(INDEX_PAGE_PATH, 'utf8');

    expect(source).toContain('ADMIN_CONTENT_SECTION_HINT_COPY.series');
    expect(source).toContain('ADMIN_CONTENT_SECTION_HINT_COPY.versionGroup');
    expect(source).toContain('ADMIN_CONTENT_SECTION_HINT_COPY.project');
    for (const spec of GROUP_SPECS) {
      expect(sliceGroupBlock(source, spec.marker), spec.kind).not.toContain('ADMIN_CONTENT_SECTION_HINT_COPY');
    }

    // 可见文案里不出现字段名；字段名与比较方向只在 title。
    expect(ADMIN_CONTENT_SECTION_HINT_COPY.series).toBe('按阅读次序');
    expect(ADMIN_CONTENT_SECTION_HINT_COPY.versionGroup).toBe('按版本顺序');
    expect(ADMIN_CONTENT_SECTION_HINT_COPY.project).toBe('按版本顺序');
    expect(ADMIN_CONTENT_SECTION_HINT_COPY.versionGroupTitle).toContain('versionOrder');
    expect(ADMIN_CONTENT_SECTION_HINT_COPY.seriesTitle).toContain('seriesOrder');
  });

  it('项目段不再渲染子段头：项目计数与排序依据都收进模块头一次（层级去重）', async () => {
    const source = await readFile(INDEX_PAGE_PATH, 'utf8');

    // 不再有「项目」子段头：项目组折叠行直接跟在模块头下面，模块头已经写「项目」。
    expect(source).not.toContain('data-admin-content-subhead="project"');
    expect(source).not.toContain('admin-content-list-subhead__label">项目<');

    // 模块头计数换口径：项目段显示 N 个项目（projectGroups.length），其它集合仍是条目数。
    expect(source).toContain('? getAdminContentProjectCountLabel(projectGroups.length)');
    expect(source).toContain('? getAdminContentProjectCountTitle(projectGroups.length)');
    expect(source).toContain(': getAdminContentCountLabel(section.totalCount)');

    // 排序依据仍「每段一次」：项目段没有子段头，落点移到模块头；子段头里的旧落点不再存在。
    expect((source.match(/ADMIN_CONTENT_SECTION_HINT_COPY\.project(?!Title)/gu) ?? [])).toHaveLength(1);
    expect((source.match(/ADMIN_CONTENT_SECTION_HINT_COPY\.projectTitle/gu) ?? [])).toHaveLength(1);
    const hintIndex = source.indexOf('ADMIN_CONTENT_SECTION_HINT_COPY.project');
    const hintBlockStart = source.lastIndexOf('isProjectSection ?', hintIndex);
    expect(hintBlockStart).toBeGreaterThan(-1);
    const hintBlock = source.slice(hintBlockStart, hintIndex);
    expect(hintBlock).toContain('class="admin-content-module__hint"');

    // 项目组组头里继续零次（段级说明不回落成逐组重复）。
    const projectSummary = sliceSummary(
      sliceGroupBlock(source, 'data-admin-content-project-group={group.projectSlug}')
    );
    expect(projectSummary).not.toContain('ADMIN_CONTENT_SECTION_HINT_COPY');
  });

  it('系列段是可展开的折叠带：索引带退场，组头 / 成员行 / 每组保存条由 AdminSeriesBand 产出（ac-6 / ac-7 / ac-17）', async () => {
    const [source, bandSource] = await Promise.all([
      readFile(INDEX_PAGE_PATH, 'utf8'),
      readFile(SERIES_BAND_PATH, 'utf8')
    ]);
    const seriesStart = source.indexOf('data-admin-content-subhead="series"');
    const versionGroupStart = source.indexOf('data-admin-content-subhead="version-group"');
    expect(seriesStart).toBeGreaterThan(-1);
    expect(versionGroupStart).toBeGreaterThan(seriesStart);
    const seriesBlock = source.slice(seriesStart, versionGroupStart);

    // 页面只留段头：折叠容器的全部结构（组头 / 成员行 / 保存条）都由组件产出；
    // 页面里再内联一份就会出现两处成员行、两套保存控件。
    expect(seriesBlock).toContain('· {sectionSeriesGroups.length} 个系列');
    expect(seriesBlock).not.toContain('<details');
    expect(seriesBlock).not.toContain('<summary');
    expect(seriesBlock).not.toContain('data-admin-order-series-list');
    expect(seriesBlock).not.toContain('data-admin-order-actions');
    expect(seriesBlock).not.toContain('mode="series-list"');

    // 组件：一个系列一个折叠带，组头是原生 <summary>，默认折叠（不写 open）。
    expect(bandSource).toContain('data-admin-content-series-group={group.slug}');
    expect(bandSource).toContain('<details class="admin-content-series-details">');
    expect(bandSource).not.toMatch(/<details[^>]*\sopen[\s>]/u);
    expect(bandSource).toContain('<summary');
    expect(bandSource).toContain('admin-content-series-head admin-content-series-head--band');

    // 未保存徽标 + 保存条跟着折叠容器回到列表：徽标在本组组头里，保存条在本组 <details> 内。
    const bandMarkup = stripComments(bandSource);
    expect((bandMarkup.match(/data-admin-order-dirty/g) ?? [])).toHaveLength(1);
    expect((bandMarkup.match(/data-admin-order-actions="series"/g) ?? [])).toHaveLength(1);
    expect(bandSource).toContain('data-admin-order-actions-scope={group.slug}');
    // 页面级不出现徽标：徽标只在每个系列的组头里各一枚（无系列时整页 0 枚）。
    expect(source).not.toContain('data-admin-order-dirty');

    // 进入系列视图的入口仍在行内系列胶囊上（band 组头不再单设链接）：
    expect(bandSource).not.toContain('admin-content-series-band__link');
    const rowSource = await readFile(path.resolve('src/components/admin/content/ContentRow.astro'), 'utf8');
    expect(rowSource).toContain('getAdminContentSeriesViewHref(item.series)');
  });
});

describe('admin content chip: 拖拽与「更多」面板（ac-32）', () => {
  it('版本组小节不可拖：组内行是普通 list 行（无把手、无 mode）', async () => {
    const source = await readFile(INDEX_PAGE_PATH, 'utf8');
    const versionGroupBlock = sliceGroupBlock(
      source,
      'data-admin-content-version-group={group.versionGroup}'
    );

    expect(versionGroupBlock).toContain('<ContentRow item={item} pinned={getRowPinned(item)} />');
    expect(versionGroupBlock).not.toContain('data-admin-order-handle');
    expect(versionGroupBlock).not.toContain('mode="order"');
    expect(versionGroupBlock).not.toContain('mode="series"');
    expect(versionGroupBlock).not.toContain('mode="series-list"');
  });

  it('系列成员行改用 ContentRow mode="series-list"：把手 + 位次 + 行操作，展开行没有批量复选框（ac-6 / ac-7 / ac-32）', async () => {
    const [indexSource, contentRowSource, bandSource] = await Promise.all([
      readFile(INDEX_PAGE_PATH, 'utf8'),
      readFile(CONTENT_ROW_PATH, 'utf8'),
      readFile(SERIES_BAND_PATH, 'utf8')
    ]);
    const seriesBlock = indexSource.slice(
      indexSource.indexOf('data-admin-content-subhead="series"'),
      indexSource.indexOf('data-admin-content-subhead="version-group"')
    );

    // 列表里没有内联的系列成员行：成员行只在组件的展开区渲染一次。
    expect(seriesBlock).not.toContain('mode="series-list"');
    expect(seriesBlock).not.toContain('data-admin-order-unit');

    // 组件：group.rows 一行一个展示单元，位次 / order 键 / seriesOrder 落点全部由数据层给出。
    expect(bandSource).toContain('group.rows.map(');
    expect(bandSource).toContain('mode="series-list"');
    expect(bandSource).toContain('position={row.position}');
    expect(bandSource).toContain('positionTotal={group.total}');
    expect(bandSource).toContain('orderKey={row.key}');
    expect(bandSource).toContain('orderEntryId={row.entryId}');
    expect(bandSource).toContain('seriesOrder={row.seriesOrder}');
    // 展开行不渲染复选框：批量选择永远只覆盖顶层那一份，同一篇不会被勾两次。
    expect(bandSource).not.toContain('data-admin-content-bulk-entry');

    // 系列视图仍是一屏完整成员 + 常驻把手。
    expect(indexSource).toContain('mode="series"');
    expect(indexSource).toContain('position={row.position}');
    expect(indexSource).toContain('orderEntryId={row.entryId}');
    expect(indexSource).toContain('seriesOrder={row.seriesOrder}');

    // 把手与行操作由同一个组件按模式把关。
    expect(contentRowSource).toContain('const showsOrderControls = !isListMode');
    expect(contentRowSource).toContain('const showsRowActions = isListMode || isSeriesListMode');
    expect(contentRowSource).toContain('<AdminContentOrderGrip label={gripLabel} disabled={gripDisabled} />');
    const rowMarkup = stripComments(contentRowSource);
    expect(rowMarkup).toContain('编辑');
    expect(rowMarkup).toContain('更多</summary>');
    expect(rowMarkup).toContain('href={editHref}');
  });

  it('「更多」面板规则：details 关闭时显式 display:none（修展开分组后堆叠遮挡计数列）', async () => {
    const css = await readFile(CONSOLE_CSS_PATH, 'utf8');

    expect(css).toContain('.admin-content-item__more:not([open]) > .admin-content-more-panel {');
    const ruleStart = css.indexOf('.admin-content-item__more:not([open]) > .admin-content-more-panel {');
    const ruleEnd = css.indexOf('}', ruleStart);
    expect(css.slice(ruleStart, ruleEnd)).toContain('display: none;');
  });

  it('系列次序的显式保存控件：系列视图一套 + 每个系列带一套（按 unit scope 隔离，ac-13 / ac-17）', async () => {
    const [source, bandSource] = await Promise.all([
      readFile(INDEX_PAGE_PATH, 'utf8'),
      readFile(SERIES_BAND_PATH, 'utf8')
    ]);

    // 页面级只剩系列视图这一套：列表里每系列一套由组件产出，不再写进 index.astro。
    expect((source.match(/data-admin-order-actions="series"/g) ?? [])).toHaveLength(1);
    expect(source).not.toContain('data-admin-order-actions-scope={group.slug}');
    expect(source).toContain("data-admin-order-actions-scope={pageData.filterState.series ?? ''}");
    expect(source).toContain('data-admin-order-status');
    expect(source).toContain('data-admin-order-count');
    expect(source).toContain('data-admin-order-undo');
    expect(source).toContain('data-admin-order-save');
    expect(source).toContain('{ADMIN_CONTENT_SERIES_ORDER_COPY.undo}');
    expect(source).toContain('{ADMIN_CONTENT_SERIES_ORDER_COPY.save}');
    expect(ADMIN_CONTENT_SERIES_ORDER_COPY.undo).toBe('撤销');
    expect(ADMIN_CONTENT_SERIES_ORDER_COPY.save).toBe('保存次序');

    // 组件：每个系列带恰好一套，scope = 本系列 slug（多组并存时按 scope 解析，不串味）。
    const bandMarkup = stripComments(bandSource);
    expect((bandMarkup.match(/data-admin-order-actions="series"/g) ?? [])).toHaveLength(1);
    expect(bandSource).toContain('data-admin-order-actions-scope={group.slug}');
    expect(bandSource).toContain('{ADMIN_CONTENT_SERIES_ORDER_COPY.undo}');
    expect(bandSource).toContain('{ADMIN_CONTENT_SERIES_ORDER_COPY.save}');
    const bandListIndex = bandSource.indexOf('data-admin-order-series-list={group.slug}');
    const bandActionsIndex = bandSource.indexOf('data-admin-order-actions="series"');
    expect(bandListIndex).toBeGreaterThan(-1);
    expect(bandActionsIndex).toBeGreaterThan(bandListIndex);
    // 保存条在成员 <ol> 之后、<details> 之外：折叠态也能看到并点到（脏了才显示），
    // unit 的祖先只装得下本组（belongsToUnit ≤ 1）。
    expect(bandSource.indexOf('</details>')).toBeLessThan(bandActionsIndex);
    expect((bandMarkup.match(/data-admin-order-unit=/g) ?? [])).toHaveLength(1);

    // 系列视图：控件块在成员 <ol> 之后，且不在 <details> 里 → 折叠态也不会掉到 0×0。
    const listIndex = source.indexOf("data-admin-order-series-list={pageData.filterState.series ?? ''}");
    const actionsIndex = source.indexOf('data-admin-order-actions="series"');
    expect(listIndex).toBeGreaterThan(-1);
    expect(actionsIndex).toBeGreaterThan(listIndex);
    expect(source.slice(listIndex, actionsIndex)).not.toContain('<details');
  });
});
