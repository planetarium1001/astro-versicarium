import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  countDefaultVisibleFrontmatterFields,
  getFrontmatterFieldLabel,
  getFrontmatterGroupForField,
  getFrontmatterGroupForIssuePath,
  getFrontmatterGroupIssueCounts,
  getFrontmatterLayout,
  getInitialFrontmatterGroupOpen,
  resolveFrontmatterGroups,
  summarizeFrontmatterGroup
} from '../src/lib/admin-console/frontmatter-layout';
import { getContentEditorAdapter } from '../src/components/admin/editor/shared/content-editor-adapters';

const baseBlogValues = (overrides: Record<string, unknown> = {}) => ({
  title: 'n5105 软路由 BIOS 设置',
  description: '',
  date: '2026-11-27',
  publishedAt: '',
  updatedAt: '',
  tagsText: '',
  draft: true,
  slug: '',
  versionGroup: '',
  versionLabel: '',
  versionName: '',
  versionSummary: '',
  versionOrder: '',
  series: '',
  seriesName: '',
  seriesOrder: '',
  ogImage: '',
  ogImageAlt: '',
  badge: '',
  ...overrides
});

const readSource = async (file: string): Promise<string> =>
  readFile(path.join(process.cwd(), file), 'utf8');

/**
 * 布局断言的 CSS 解析器：只认本文件用到的子集（选择器 + 声明 + @media 上下文），
 * 目的是让 ac-1 的「2 列」能被真实规则证明，而不是靠 toContain 的字面量。
 */
type CssRuleNode = {
  media: string | null;
  order: number;
  selectors: string[];
  declarations: Record<string, string>;
};

const normalizeCssText = (value: string): string => value.replace(/\s+/gu, ' ').trim();

const parseCssDeclarations = (block: string): Record<string, string> => {
  const declarations: Record<string, string> = {};
  for (const chunk of block.split(';')) {
    const separator = chunk.indexOf(':');
    if (separator === -1) continue;
    const property = normalizeCssText(chunk.slice(0, separator)).toLowerCase();
    const value = normalizeCssText(chunk.slice(separator + 1));
    if (property && value) declarations[property] = value;
  }
  return declarations;
};

const parseCssRules = (source: string): CssRuleNode[] => {
  const rules: CssRuleNode[] = [];
  let order = 0;

  const walk = (block: string, media: string | null): void => {
    let cursor = 0;
    let prelude = '';
    while (cursor < block.length) {
      const char = block[cursor] ?? '';
      if (char === ';') {
        prelude = '';
        cursor += 1;
        continue;
      }
      if (char !== '{') {
        prelude += char;
        cursor += 1;
        continue;
      }
      let depth = 1;
      let end = cursor + 1;
      while (end < block.length && depth > 0) {
        const next = block[end];
        if (next === '{') depth += 1;
        else if (next === '}') depth -= 1;
        end += 1;
      }
      const body = block.slice(cursor + 1, end - 1);
      const head = normalizeCssText(prelude);
      prelude = '';
      if (head.startsWith('@media')) {
        walk(body, head);
      } else if (head && !head.startsWith('@')) {
        order += 1;
        rules.push({
          media,
          order,
          selectors: head.split(',').map((selector) => normalizeCssText(selector)),
          declarations: parseCssDeclarations(body)
        });
      }
      cursor = end;
    }
  };

  walk(source.replace(/\/\*[\s\S]*?\*\//gu, ''), null);
  return rules;
};

type CssDeclaration = { value: string; order: number };

/** 取某选择器在某上下文里最后一次出现的声明（同特异度下后者生效）。 */
const readCssDeclaration = (
  rules: CssRuleNode[],
  selector: string,
  property: string,
  media: string | null
): CssDeclaration => {
  const matches = rules.filter(
    (rule) => rule.media === media && rule.selectors.includes(selector) && property in rule.declarations
  );
  const rule = matches.at(-1);
  const value = rule?.declarations[property];
  if (!rule || value === undefined) {
    throw new Error(`缺少声明：${selector} { ${property} } @ ${media ?? 'base'}`);
  }
  return { value, order: rule.order };
};

const compactCssValue = (value: string): string => normalizeCssText(value).replace(/\s*,\s*/gu, ',');

/** 按顶层逗号切分（跳过括号内的逗号）。 */
const splitCssList = (value: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of value) {
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map(compactCssValue).filter(Boolean);
};

/** 展开 `repeat(n, track)` 并按出现顺序返回轨道列表。 */
const readGridTracks = (value: string): string[] => {
  const tracks: string[] = [];
  for (const token of splitCssList(value)) {
    const repeat = /^repeat\(\s*(\d+)\s*,\s*(.+)\)$/u.exec(token);
    if (!repeat) {
      tracks.push(compactCssValue(token));
      continue;
    }
    const count = Number(repeat[1] ?? '0');
    const track = compactCssValue(repeat[2] ?? '');
    for (let index = 0; index < count; index += 1) tracks.push(track);
  }
  return tracks;
};

/** 把 `1 / -1` 之类的 grid-column 区间换算成覆盖的列数。 */
const resolveGridColumnSpan = (value: string, columnCount: number): number => {
  const [startText = '', endText = ''] = value.split('/').map((part) => normalizeCssText(part));
  const resolveLine = (line: string): number => {
    const numeric = Number(line);
    if (!Number.isInteger(numeric) || numeric === 0) throw new Error(`不支持的 grid-column 行号：${line}`);
    return numeric < 0 ? columnCount + 2 + numeric : numeric;
  };
  const start = resolveLine(startText);
  const end = endText === '' ? start + 1 : resolveLine(endText);
  return end - start;
};

/** 截出 `FrontmatterSidebar.svelte` 里某个分组分支（到该分组卡结束为止）。 */
const extractFrontmatterGroupBlock = (source: string, groupId: string): string => {
  const start = source.indexOf(`group.id === '${groupId}'`);
  if (start === -1) throw new Error(`未找到分组分支：${groupId}`);
  const end = source.indexOf('</AdminFieldGroup>', start);
  if (end === -1) throw new Error(`分组分支未闭合：${groupId}`);
  return source.slice(start, end);
};

const FIELD_WRAPPER_TAG_RE = /<(?:div|label)\s+class="admin-field[^"]*"/gu;

/** 字段控件所在容器的 class 串，用来判断它是否跨列。 */
const readFieldWrapperTag = (block: string, fieldName: string): string => {
  const fieldIndex = block.indexOf(`name="${fieldName}"`);
  if (fieldIndex === -1) throw new Error(`未找到字段：${fieldName}`);
  const wrappers = [...block.slice(0, fieldIndex).matchAll(FIELD_WRAPPER_TAG_RE)];
  const wrapper = wrappers.at(-1);
  if (!wrapper) throw new Error(`未找到字段容器：${fieldName}`);
  return wrapper[0];
};

describe('frontmatter layout groups (ac-1)', () => {
  it('首屏只展开「时间 / 展示」，归属与 SEO 收起；发布不再是独立分组', () => {
    const resolved = resolveFrontmatterGroups({ collection: 'blog', values: baseBlogValues() });

    // 发布状态只在页脚 radio 与时间组摘要里表达：组头不再单列一行「发布 / 已发布」。
    expect(resolved.groups.map((group) => group.id)).toEqual([
      'time',
      'display',
      'ownership',
      'seo'
    ]);
    expect(resolved.groups.filter((group) => group.open).map((group) => group.id)).toEqual([
      'time',
      'display'
    ]);
  });

  it('已有系列或版本组时「归属」自动展开（含 seriesName 为空的历史数据）', () => {
    const seriesOnly = getInitialFrontmatterGroupOpen('blog', baseBlogValues({ series: 'pc-build' }));
    expect(seriesOnly.ownership).toBe(true);

    const versionOnly = getInitialFrontmatterGroupOpen('blog', baseBlogValues({ versionGroup: 'theme-introduction' }));
    expect(versionOnly.ownership).toBe(true);

    const historical = getInitialFrontmatterGroupOpen('blog', baseBlogValues({ series: 'pc-build', seriesName: '' }));
    expect(historical.ownership).toBe(true);

    const none = getInitialFrontmatterGroupOpen('blog', baseBlogValues());
    expect(none.ownership).toBe(false);
    expect(none.seo).toBe(false);
  });

  it('只设了公开地址别名不展开 SEO 组，设了分享图才展开', () => {
    expect(getInitialFrontmatterGroupOpen('blog', baseBlogValues({ slug: 'custom-slug' })).seo).toBe(false);
    expect(getInitialFrontmatterGroupOpen('blog', baseBlogValues({ ogImage: './og.webp' })).seo).toBe(true);
  });

  it('默认展开区域内的字段数在「一屏可读完」预算内', () => {
    // 标题 + 时间 4（发布日期 / 详细时间 / 更新日期 / 条目时区）+ 展示 3 = 8；
    // 发布组退场后默认区少一行（发布状态在页脚 radio，不占正文预算）。
    // 有系列时归属自动展开（+8），这是「改版 / 换系列是高频动作」的显式代价，不是回归。
    expect(countDefaultVisibleFrontmatterFields('blog', baseBlogValues())).toBe(8);
    expect(countDefaultVisibleFrontmatterFields('blog', baseBlogValues({ series: 'pc-build' }))).toBe(16);
  });

  it('折叠态摘要给出作者需要的那一行结论', () => {
    const values = baseBlogValues({
      series: 'pc-build',
      seriesName: '折腾主机',
      seriesOrder: '3',
      draft: false,
      tagsText: '软路由, 网络',
      badge: '折腾'
    });

    expect(summarizeFrontmatterGroup({ collection: 'blog', groupId: 'ownership', values }))
      .toContain('内容系列 折腾主机（系列次序 3）');
    expect(summarizeFrontmatterGroup({ collection: 'blog', groupId: 'display', values }))
      .toContain('2 个标签');
    expect(summarizeFrontmatterGroup({ collection: 'blog', groupId: 'display', values }))
      .toContain('分类胶囊「折腾」');
    expect(summarizeFrontmatterGroup({ collection: 'blog', groupId: 'seo', values }))
      .toContain('公开地址别名默认');
    expect(summarizeFrontmatterGroup({ collection: 'blog', groupId: 'ownership', values: baseBlogValues() }))
      .toBe('未设置');
  });

  it('字段与 issue 路径都归到正确的组', () => {
    expect(getFrontmatterGroupForField('blog', 'date')).toBe('time');
    expect(getFrontmatterGroupForField('blog', 'timezone')).toBe('time');
    expect(getFrontmatterGroupForField('projects', 'timezone')).toBe('time');
    expect(getFrontmatterGroupForField('devlog', 'timezone')).toBe('time');
    expect(getFrontmatterGroupForField('blog', 'versionOrder')).toBe('ownership');
    expect(getFrontmatterGroupForField('blog', 'badge')).toBe('display');
    expect(getFrontmatterGroupForField('blog', 'slug')).toBe('seo');
    expect(getFrontmatterGroupForField('blog', 'title')).toBeNull();

    expect(getFrontmatterGroupForIssuePath('blog', 'tags[0]')).toBe('display');
    expect(getFrontmatterGroupForIssuePath('blog', 'seriesOrder')).toBe('ownership');

    const counts = getFrontmatterGroupIssueCounts('blog', [
      { path: 'tags[0]', message: 'x' },
      { path: 'series', message: 'y' },
      { path: 'unknownField', message: 'z' }
    ]);
    expect(counts.display).toBe(1);
    expect(counts.ownership).toBe(1);
    expect(counts.time).toBe(0);
  });

  it('标签文本与方向短语拆开渲染（方向不许只写进 title）', () => {
    expect(getFrontmatterFieldLabel('blog', 'versionOrder')).toEqual({
      text: '版本顺序 versionOrder',
      direction: '越大越新'
    });
    expect(getFrontmatterFieldLabel('blog', 'seriesOrder')).toEqual({
      text: '系列次序 seriesOrder',
      direction: '越小越靠前'
    });
    expect(getFrontmatterFieldLabel('blog', 'series')).toEqual({
      text: '内容系列 series',
      direction: ''
    });
    // 0.2.6：日期字段改名「发布日期」，并新增「条目时区」（ac-4）。
    expect(getFrontmatterFieldLabel('blog', 'date')).toEqual({
      text: '发布日期 date',
      direction: ''
    });
    expect(getFrontmatterFieldLabel('blog', 'timezone')).toEqual({
      text: '条目时区 timezone',
      direction: ''
    });
    expect(getFrontmatterFieldLabel('projects', 'slug')).toEqual({
      text: '项目标识 slug',
      direction: ''
    });
  });

  it('分组字段与编辑器的 issue 路径集合完全一致（防两处漂移）', () => {
    for (const collection of ['blog', 'projects', 'devlog'] as const) {
      const layout = getFrontmatterLayout(collection);
      const adapter = getContentEditorAdapter(collection);
      expect(layout, collection).not.toBeNull();

      const mapped = new Set([
        ...(layout?.pinnedFields ?? []),
        ...(layout?.groups.flatMap((group) => group.fields) ?? [])
      ]);

      // `draft` 是弹窗页脚 radio 的专属字段：发布组退场后，它既不该进分组字段，
      // 也不该出现在 issue 路径里，所以两侧检查都把它排除在外。
      const FOOTER_OWNED_FIELDS = new Set(['draft']);
      for (const issuePath of adapter.frontmatterIssuePaths) {
        if (FOOTER_OWNED_FIELDS.has(issuePath)) continue;
        expect(mapped.has(issuePath), `${collection}:${issuePath}`).toBe(true);
      }
      const notInAdapter = [...mapped].filter(
        (field) => !FOOTER_OWNED_FIELDS.has(field) && !adapter.frontmatterIssuePaths.has(field)
      );
      expect(notInAdapter, collection).toEqual([]);
    }
  });

  it('分组 open 只有 getInitialFrontmatterGroupOpen 一个来源（未加载 / 已加载都一样）', () => {
    const cases = [
      { label: '空表单（加载中 / 新建）', values: baseBlogValues({ title: '' }) },
      { label: '已加载：无系列无分享图', values: baseBlogValues() },
      { label: '已加载：有系列', values: baseBlogValues({ series: 'pc-build', seriesName: '折腾主机' }) },
      { label: '已加载：有版本组', values: baseBlogValues({ versionGroup: 'theme-introduction' }) },
      { label: '已加载：有分享图', values: baseBlogValues({ ogImage: './og.webp' }) },
      { label: '已加载：只设了 slug', values: baseBlogValues({ slug: 'custom-slug' }) }
    ];

    for (const { label, values } of cases) {
      const resolved = resolveFrontmatterGroups({ collection: 'blog', values });
      const initial = getInitialFrontmatterGroupOpen('blog', values);
      expect(
        Object.fromEntries(resolved.groups.map((group) => [group.id, group.open])),
        label
      ).toEqual({ ...initial });
      // 首屏（无用户操作）展开的组 = 布局默认；侧栏不再自己另算一份。
      expect(
        resolved.groups.filter((group) => group.open).map((group) => group.id),
        label
      ).toEqual(Object.keys(initial).filter((groupId) => initial[groupId as keyof typeof initial]));
    }
  });

  it('数据库分组顺序稳定：projects / devlog 各自有分组', () => {
    expect(resolveFrontmatterGroups({
      collection: 'projects',
      values: { title: 'P', date: '2026-11-27', draft: true, slug: 'p' }
    }).groups.map((group) => group.id)).toEqual(['time', 'display', 'seo']);

    expect(resolveFrontmatterGroups({
      collection: 'devlog',
      values: { title: 'D', date: '2026-11-27', draft: true, project: '博客', projectSlug: 'blog' }
    }).groups.map((group) => group.id)).toEqual(['time', 'display', 'ownership']);
  });
});

describe('frontmatter dialog CSS contract (ac-1)', () => {
  const FRONTMATTER_CSS = 'src/styles/components/admin/content/editor/frontmatter.css';
  const GROUPS_CSS = 'src/styles/components/admin/content/editor/frontmatter-groups.css';
  const SIDEBAR_SVELTE = 'src/components/admin/editor/frontmatter/FrontmatterSidebar.svelte';

  it('弹窗尺寸用 960px 与 dvh，且保留 vh 回退行', async () => {
    const css = await readSource(FRONTMATTER_CSS);

    expect(css).toContain('--admin-dialog-inline-size: min(960px, calc(100vw - 48px))');
    expect(css).toContain('--admin-dialog-block-size: min(960px, calc(100dvh - 48px))');
    expect(css).toMatch(/--admin-modal-max-height: min\(960px, calc\(100vh - 48px\)\)/u);
    expect(css).toContain('@import "./frontmatter-groups.css";');
    expect(css).toContain('@import "./frontmatter-combobox.css";');
    expect(css).toContain('@import "./date-field.css";');
    expect(css).not.toContain('calc(100vh - 36px)');
    expect(css).toContain('.admin-field__label-direction');
  });

  it('组体两列真的生效：列定义、跨列规则与 680px 单列回落互相一致', async () => {
    const css = await readSource(GROUPS_CSS);

    // 字面量仍在（`repeat(2, minmax(0, 1fr))`），但下面用解析后的规则证明它落在组体上并真的并排。
    expect(css).toContain('repeat(2, minmax(0, 1fr))');
    expect(css).toContain('@media (max-width: 680px)');
    expect(css).toContain('.admin-frontmatter-grid');
    expect(css).not.toContain('.admin-field-row');

    const rules = parseCssRules(css);
    const NARROW = '@media (max-width: 680px)';

    // 两列 = minmax(0, 1fr) ×2：轨道可收缩到 0，390px 单列时不会横向溢出。
    const gridColumns = readGridTracks(
      readCssDeclaration(rules, '.admin-frontmatter-grid', 'grid-template-columns', null).value
    );
    const bodyColumns = readGridTracks(
      readCssDeclaration(rules, '.admin-frontmatter-group__body', 'grid-template-columns', null).value
    );
    expect(gridColumns).toEqual(['minmax(0,1fr)', 'minmax(0,1fr)']);
    expect(bodyColumns).toEqual(['minmax(0,1fr)', 'minmax(0,1fr)']);
    expect(readCssDeclaration(rules, '.admin-frontmatter-group__body', 'display', null).value).toBe('grid');
    // 并排的短字段高度不同时不互相拉伸。
    expect(readCssDeclaration(rules, '.admin-frontmatter-group__body', 'align-items', null).value).toBe('start');
    expect(readCssDeclaration(rules, '.admin-frontmatter-group__body', 'min-width', null).value).toBe('0');

    // 跨列语义：`1 / -1` 必须正好盖满所在网格的全部列，列数变了也不会退化成半行。
    const spanTargets = [
      { selector: '.admin-frontmatter-group__body > .admin-field--span-2', columnCount: bodyColumns.length },
      { selector: '.admin-frontmatter-group__body > .admin-editor-frontmatter__note--wide', columnCount: bodyColumns.length },
      { selector: '.admin-frontmatter-group__body > :first-child', columnCount: bodyColumns.length },
      { selector: '.admin-frontmatter-grid > .admin-field--span-2', columnCount: gridColumns.length },
      { selector: '.admin-frontmatter-grid > .admin-frontmatter-group', columnCount: gridColumns.length }
    ];
    for (const { selector, columnCount } of spanTargets) {
      const gridColumn = readCssDeclaration(rules, selector, 'grid-column', null).value;
      expect(resolveGridColumnSpan(gridColumn, columnCount), `${selector} 的跨度应等于列数`).toBe(columnCount);
    }

    // 旧实现把组体所有直接子元素拉满（等价单列）：只允许显式跨列项与组首项占整行。
    // 博客域 6 轨的按值定宽 span 语义（⅔ / ½ / ⅓）也只允许加在组体直接子项上。
    const allowedBodyChildTargets = [
      '.admin-field--span-2',
      '.admin-field--two-thirds',
      '.admin-field--half',
      '.admin-field--third',
      '.admin-editor-frontmatter__note--wide',
      ':first-child'
    ];
    const bodyChildPrefix = '.admin-frontmatter-group__body >';
    for (const rule of rules) {
      if (rule.media !== null || !('grid-column' in rule.declarations)) continue;
      for (const selector of rule.selectors) {
        if (!selector.includes('.admin-frontmatter-group__body')) continue;
        expect(selector.startsWith(bodyChildPrefix), `${selector} 必须限定到组体的某个具体子项`).toBe(true);
        expect(allowedBodyChildTargets, selector).toContain(selector.slice(bodyChildPrefix.length).trim());
      }
    }

    // ≤680px（含 390px 手机）回落单列，且覆盖规则排在基础规则之后（同特异度靠顺序生效）。
    const narrowBody = readCssDeclaration(rules, '.admin-frontmatter-group__body', 'grid-template-columns', NARROW);
    const narrowGrid = readCssDeclaration(rules, '.admin-frontmatter-grid', 'grid-template-columns', NARROW);
    expect(readGridTracks(narrowBody.value)).toEqual(['minmax(0,1fr)']);
    expect(readGridTracks(narrowGrid.value)).toEqual(['minmax(0,1fr)']);
    expect(narrowBody.order).toBeGreaterThan(
      readCssDeclaration(rules, '.admin-frontmatter-group__body', 'grid-template-columns', null).order
    );
    expect(narrowGrid.order).toBeGreaterThan(
      readCssDeclaration(rules, '.admin-frontmatter-grid', 'grid-template-columns', null).order
    );
  });

  it('标记成不跨列的短字段相邻成对（两列才会真的并排，而不是各自整行）', async () => {
    const source = await readSource(SIDEBAR_SVELTE);

    const assertAdjacentPair = (block: string, left: string, right: string) => {
      const leftIndex = block.indexOf(`name="${left}"`);
      const rightIndex = block.indexOf(`name="${right}"`);
      expect(leftIndex, `${left} 应存在`).toBeGreaterThan(-1);
      expect(rightIndex, `${right} 应排在 ${left} 之后`).toBeGreaterThan(leftIndex);
      // 两者之间没有整行字段 → 在组体两列网格里落在同一行。
      expect(block.slice(leftIndex, rightIndex), `${left} → ${right} 之间不应夹整行字段`).not.toContain(
        'admin-field--span-2'
      );
    };

    const ownership = extractFrontmatterGroupBlock(source, 'ownership');
    // 系列次序 / 系列名称、版本顺序 / 版本号自己不能跨列，否则两列布局下永远各占整行。
    for (const field of ['seriesOrder', 'seriesName', 'versionOrder', 'versionLabel']) {
      expect(readFieldWrapperTag(ownership, field), `${field} 不应跨列`).not.toContain('admin-field--span-2');
      expect(readFieldWrapperTag(ownership, field), `${field} 应是 admin-field`).toContain('admin-field');
    }
    // 宽字段仍跨列（版本组 combobox 保持整行）。
    expect(readFieldWrapperTag(ownership, 'versionGroup'), 'versionGroup 应跨列').toContain('admin-field--span-2');
    assertAdjacentPair(ownership, 'seriesOrder', 'seriesName');
    assertAdjacentPair(ownership, 'versionOrder', 'versionLabel');

    const seo = extractFrontmatterGroupBlock(source, 'seo');
    for (const field of ['ogImage', 'ogImageAlt']) {
      expect(readFieldWrapperTag(seo, field), `${field} 不应跨列`).not.toContain('admin-field--span-2');
    }
    assertAdjacentPair(seo, 'ogImage', 'ogImageAlt');
  });

  it('命中盒收敛（label 盒宽=文字宽）不改动网格轨道与字段容器（ac-7）', async () => {
    const css = await readSource(FRONTMATTER_CSS);
    const rules = parseCssRules(css);
    const labelRule = '.admin-editor-frontmatter .admin-field > .admin-field__label';

    // F2 只收窄标签盒：盒宽收到文字宽，悬停/点击不再命中整行空白。
    expect(readCssDeclaration(rules, labelRule, 'justify-self', null).value).toBe('start');
    expect(readCssDeclaration(rules, labelRule, 'width', null).value).toBe('max-content');
    // 它不许碰列定义（2 列 / 6 轨的几何归 frontmatter-groups.css），也不许改字号字重口径。
    for (const property of ['grid-template-columns', 'grid-column', 'font-size', 'font-weight']) {
      expect(() => readCssDeclaration(rules, labelRule, property, null), property).toThrow();
    }
    // 字段容器仍是单轨网格：标签盒收敛不需要动轨道定义。
    expect(readCssDeclaration(rules, '.admin-editor-frontmatter .admin-field', 'grid-template-columns', null).value)
      .toBe('minmax(0, 1fr)');
    // 组头与行标题不同号不同重（既有契约）不受影响。
    expect(readCssDeclaration(rules, '.admin-editor-frontmatter .admin-field__label', 'line-height', null).value)
      .toBe('1.3');
  });

  it('时间组的 label 仍是组内 span（F2 只把 label[for] 换成 span，不改分组归属）', async () => {
    const source = await readSource(SIDEBAR_SVELTE);
    const time = extractFrontmatterGroupBlock(source, 'time');

    expect(time).toContain('id="admin-blog-date-label"');
    expect(time).toContain('id="admin-blog-published-at-label"');
    expect(time).toContain('id="admin-blog-updated-at-label"');
    // 控件仍由 AdminDateField / AdminDateTimeField 渲染（没有被换成原生 input）
    expect(time).toContain('AdminDateField');
    expect(time.match(/<AdminDateTimeField/g)).toHaveLength(2);
  });

  it('文章信息弹窗渲染两列分组，不再平铺 18 个字段', async () => {
    const source = await readSource(SIDEBAR_SVELTE);

    expect(source).toContain('admin-frontmatter-grid');
    expect(source).toContain('AdminFieldGroup');
    expect(source).not.toContain('admin-field-row');
  });
});
