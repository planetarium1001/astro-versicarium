import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ac-34：视觉层级与响应式只能靠源码契约判读（仓内没有浏览器测试环境）：
 * - chip 字号 token 严格小于行标题 token，组头名称 ≥ chip 且 ≤ 行标题；
 * - `.admin-content-chip` 无 `text-transform: uppercase`、无新字距、无硬编码字号；
 * - 560px 断点里普通列表行 / 排序行 / 系列成员行都有「标题独占一行」的 `grid-template-areas`。
 * 真实浏览器的 computed style 数值由 Lead 在 verify 阶段取证（`evidence:visual-audit`）。
 */

const STYLE_DIR = path.resolve('src/styles/components/admin');
const CONSOLE_CSS_PATH = path.join(STYLE_DIR, 'content/console.css');
const ORDER_MODE_CSS_PATH = path.join(STYLE_DIR, 'content/order-mode.css');
const SHELL_CSS_PATH = path.join(STYLE_DIR, 'shell.css');

type ParsedRule = {
  /** 选择器原文（多选择器规则按逗号拆成多条，各自保留）。 */
  selectors: string[];
  /** 声明体原文。 */
  body: string;
  /** 外层媒体查询链（`@media …` 原文），空数组表示顶层。 */
  media: string[];
};

/** 最小 CSS 解析：按花括号配对切出规则，保留媒体查询上下文（不处理嵌套选择器语法）。 */
const parseCssRules = (rawCss: string): ParsedRule[] => {
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//gu, '');
  const rules: ParsedRule[] = [];
  let index = 0;

  const skipWhitespace = (): void => {
    while (index < css.length && /\s/u.test(css[index]!)) index += 1;
  };

  const readBlock = (media: string[]): void => {
    for (;;) {
      skipWhitespace();
      if (index >= css.length) return;
      if (css[index] === '}') {
        index += 1;
        return;
      }

      const open = css.indexOf('{', index);
      if (open === -1) return;
      const selectorText = css.slice(index, open).trim();
      index = open + 1;

      if (selectorText.startsWith('@media')) {
        readBlock([...media, selectorText]);
        continue;
      }

      let depth = 1;
      let cursor = index;
      while (cursor < css.length && depth > 0) {
        if (css[cursor] === '{') depth += 1;
        else if (css[cursor] === '}') depth -= 1;
        cursor += 1;
      }
      const body = css.slice(index, cursor - 1);
      index = cursor;

      rules.push({
        selectors: selectorText.split(',').map((selector) => selector.trim()).filter(Boolean),
        body,
        media
      });
    }
  };

  readBlock([]);
  return rules;
};

const declarationsOf = (body: string): Map<string, string> => {
  const declarations = new Map<string, string>();
  for (const chunk of body.split(';')) {
    const colon = chunk.indexOf(':');
    if (colon === -1) continue;
    const property = chunk.slice(0, colon).trim();
    const value = chunk.slice(colon + 1).trim();
    if (property && value) declarations.set(property, value);
  }
  return declarations;
};

const findRules = (rules: ParsedRule[], selector: string): ParsedRule[] =>
  rules.filter((rule) => rule.selectors.includes(selector));

const getDeclaration = (rules: ParsedRule[], selector: string, property: string): string => {
  const matches = findRules(rules, selector);
  expect(matches.length, `missing selector: ${selector}`).toBeGreaterThan(0);
  const values = matches
    .map((rule) => declarationsOf(rule.body).get(property))
    .filter((value): value is string => value !== undefined);
  expect(values.length, `missing declaration: ${selector} { ${property} }`).toBeGreaterThan(0);
  return values[values.length - 1]!;
};

/** 从 `var(--token)` 取出 token 名。 */
const tokenOf = (value: string): string => {
  const match = /^var\((--[a-z0-9-]+)\)$/u.exec(value.trim());
  expect(match, `expected a single var(--token), got: ${value}`).not.toBeNull();
  return match![1]!;
};

/** 从 shell.css 读出字号 token 的 px 值（rem 按 16px 折算）。 */
const readFontTokenPx = (shellCss: string, token: string): number => {
  const match = new RegExp(`${token}:\\s*([0-9.]+)rem;`, 'u').exec(shellCss);
  expect(match, `missing font token: ${token}`).not.toBeNull();
  return Number.parseFloat(match![1]!) * 16;
};

describe('admin content visual contract: chip 与标题的层级（ac-26 / ac-34）', () => {
  it('chip 基元规格唯一：单一字号 token、无 uppercase、无字距、单一圆角与内距', async () => {
    const css = await readFile(CONSOLE_CSS_PATH, 'utf8');
    const rules = parseCssRules(css);

    expect(getDeclaration(rules, '.admin-content-chip', 'font-size')).toBe('var(--admin-text-2xs)');
    expect(getDeclaration(rules, '.admin-content-chip', 'font-weight')).toBe('500');
    expect(getDeclaration(rules, '.admin-content-chip', 'letter-spacing')).toBe('0');
    expect(getDeclaration(rules, '.admin-content-chip', 'text-transform')).toBe('none');
    expect(getDeclaration(rules, '.admin-content-chip', 'min-block-size')).toBe('18px');
    expect(getDeclaration(rules, '.admin-content-chip', 'padding')).toBe('0 6px');
    expect(getDeclaration(rules, '.admin-content-chip', 'border-radius')).toBe('4px');
    expect(getDeclaration(rules, '.admin-content-chip', 'gap')).toBe('3px');
    expect(getDeclaration(rules, '.admin-content-chip', 'white-space')).toBe('nowrap');

    // chip 常驻 DOM + hidden 切换：作者样式的 display 必须给 [hidden] 让路。
    expect(getDeclaration(rules, '.admin-content-chip[hidden]', 'display')).toBe('none');

    // 五类变体 + 版本号等宽段都在同一个基元上，不再各写一套胶囊。
    for (const variant of ['--series', '--version', '--unit', '--pin', '--draft']) {
      const selector = `.admin-content-chip${variant}`;
      expect(findRules(rules, selector).length, selector).toBeGreaterThan(0);
    }
    expect(getDeclaration(rules, '.admin-content-chip__num', 'font-family')).toBe('var(--admin-font-mono)');
  });

  it('chip 字号 token 严格小于行标题 token；组头名称 ≥ chip 且 ≤ 行标题', async () => {
    const [consoleCss, shellCss] = await Promise.all([
      readFile(CONSOLE_CSS_PATH, 'utf8'),
      readFile(SHELL_CSS_PATH, 'utf8')
    ]);
    const rules = parseCssRules(consoleCss);

    const chipToken = tokenOf(getDeclaration(rules, '.admin-content-chip', 'font-size'));
    const titleToken = tokenOf(getDeclaration(rules, '.admin-content-row-title', 'font-size'));
    const groupNameToken = tokenOf(getDeclaration(rules, '.admin-content-series-head__name', 'font-size'));

    const chipPx = readFontTokenPx(shellCss, chipToken);
    const titlePx = readFontTokenPx(shellCss, titleToken);
    const groupNamePx = readFontTokenPx(shellCss, groupNameToken);

    // 行标题 = --admin-text-sm / 500 / var(--text)，是行内唯一「主体」。
    expect(getDeclaration(rules, '.admin-content-row-title', 'font-weight')).toBe('500');
    expect(getDeclaration(rules, '.admin-content-row-title', 'color')).toBe('var(--text)');

    expect(chipPx).toBeLessThan(titlePx);
    expect(groupNamePx).toBeGreaterThanOrEqual(chipPx);
    expect(groupNamePx).toBeLessThanOrEqual(titlePx);

    // 组头名称不再与行标题「同号同重」：12px/600 vs 13px/500。
    const groupNameWeight = getDeclaration(rules, '.admin-content-series-head__name', 'font-weight');
    const titleWeight = getDeclaration(rules, '.admin-content-row-title', 'font-weight');
    expect(groupNameWeight).toBe('600');
    expect(
      groupNamePx === titlePx && groupNameWeight === titleWeight,
      '组头名称不得与行标题同号同重（层级倒挂）'
    ).toBe(false);

    // 旧徽标把字号硬编码成 11px —— 这类写法必须绝迹。
    expect(consoleCss).not.toContain('font-size: 11px');
  });

  it('日期列不再 uppercase / 加字距（项目 slug 不能被顶成全大写）', async () => {
    const css = await readFile(CONSOLE_CSS_PATH, 'utf8');
    const rules = parseCssRules(css);

    expect(getDeclaration(rules, '.admin-content-row-meta', 'text-transform')).toBe('none');
    expect(getDeclaration(rules, '.admin-content-row-meta', 'letter-spacing')).toBe('0');
    expect(findRules(rules, '.admin-content-row-meta').length).toBeGreaterThan(0);
    // 日期列只放日期：不再有 uppercase 的「N 个版本」补充说明。
    expect(getDeclaration(rules, '.admin-content-row-meta span', 'flex')).toBe('0 0 auto');
  });

  it('旧 id 类名（row-mark / row-version / 前缀 / 组头 label）在 console.css 里已全部删除', async () => {
    const css = await readFile(CONSOLE_CSS_PATH, 'utf8');
    const rules = parseCssRules(css);
    const allSelectors = rules.flatMap((rule) => rule.selectors);

    for (const legacy of [
      '.admin-content-row-mark',
      '.admin-content-row-mark--latest',
      '.admin-content-row-mark--history',
      '.admin-content-row-mark--series',
      '.admin-content-row-mark--pin',
      '.admin-content-row-mark--draft',
      '.admin-content-row-mark--archive',
      '.admin-content-row-version',
      '.admin-content-order-row-prefix',
      '.admin-content-series-head__label'
    ]) {
      expect(allSelectors, `legacy selector still defined: ${legacy}`).not.toContain(legacy);
    }
  });

  it('chip 只有 console.css 一个来源：order-mode.css 不得另起一套 chip 基元', async () => {
    const [consoleCss, orderModeCss] = await Promise.all([
      readFile(CONSOLE_CSS_PATH, 'utf8'),
      readFile(ORDER_MODE_CSS_PATH, 'utf8')
    ]);
    const consoleSelectors = parseCssRules(consoleCss).flatMap((rule) => rule.selectors);
    const orderModeSelectors = parseCssRules(orderModeCss).flatMap((rule) => rule.selectors);

    expect(consoleSelectors).toContain('.admin-content-chip');
    // 排序模式的样式表只负责拖拽 / 横幅 / 吸底条，不得再定义 chip 或旧的纯文字徽标。
    expect(orderModeSelectors.filter((selector) => selector.includes('admin-content-chip'))).toEqual([]);
  });
});

describe('admin content visual contract: 560px 断点的行布局（ac-34）', () => {
  const NARROW_MEDIA = '@media (max-width: 560px)';

  const narrowRules = (css: string): ParsedRule[] =>
    parseCssRules(css).filter((rule) => rule.media.includes(NARROW_MEDIA));

  const getGridAreas = (rules: ParsedRule[], selector: string): string => {
    const rule = rules.find((candidate) => candidate.selectors.includes(selector));
    expect(rule, `missing 560px rule for ${selector}`).toBeDefined();
    const value = declarationsOf(rule!.body).get('grid-template-areas');
    expect(value, `missing grid-template-areas in 560px rule for ${selector}`).toBeDefined();
    return value!;
  };

  it('普通列表行：标题独占一行（"check meta" / "title title" / "actions actions"）', async () => {
    const rules = narrowRules(await readFile(CONSOLE_CSS_PATH, 'utf8'));
    const areas = getGridAreas(rules, '.admin-content-item');

    // 标题必须占满整行（同一行里只有 title），不允许和日期 / 操作挤在一起。
    expect(areas).toContain('"title title"');
    expect(areas).not.toContain('"check title');
    // 标题行内部再换行：标题独占一行，chip 换到下一行。
    // 取值看「最后一条声明」——同特异度规则按出现顺序覆盖，收尾块必须排在基础规则之后才生效。
    const declaredValue = (selector: string, property: string): string | undefined => rules
      .filter((rule) => rule.selectors.includes(selector))
      .map((rule) => declarationsOf(rule.body).get(property))
      .filter((value): value is string => value !== undefined)
      .at(-1);

    expect(declaredValue('.admin-content-item__title-row', 'flex-wrap')).toBe('wrap');
    expect(declaredValue('.admin-content-item__title-row .admin-content-row-title', 'flex'))
      .toBe('1 1 100%');
    // 窄屏标题不再 nowrap + ellipsis（那会把标题截成 2–3 字）。
    expect(declaredValue('.admin-content-item__title-row .admin-content-row-title', 'white-space'))
      .toBe('normal');
  });

  it('排序行与系列成员行：把手 / 位次 / 日期 同行，标题独占一行', async () => {
    const rules = narrowRules(await readFile(CONSOLE_CSS_PATH, 'utf8'));

    for (const selector of ['.admin-content-item--order', '.admin-content-item--series-list']) {
      const areas = getGridAreas(rules, selector);
      expect(areas, selector).toContain('"grip position meta"');
      expect(areas, selector).toContain('"title title title"');
    }
  });

  it('窄屏不引入横向溢出源：标题行与 chip 都允许换行 / 收缩', async () => {
    const css = await readFile(CONSOLE_CSS_PATH, 'utf8');
    const rules = parseCssRules(css);

    // chip 自身不换行，但允许在 title-row 的 flex 流里整体换行（flex-wrap: wrap）。
    expect(getDeclaration(rules, '.admin-content-chip', 'white-space')).toBe('nowrap');
    const titleRowRules = findRules(rules, '.admin-content-item__title-row')
      .filter((rule) => rule.media.length === 0);
    expect(titleRowRules).toHaveLength(1);
    const baseDeclarations = declarationsOf(titleRowRules[0]!.body);
    expect(baseDeclarations.get('min-width')).toBe('0');
    // 旧基线的 nowrap 是 390px 下标题被压成 2–3 字的根因：窄屏必须覆盖它。
    expect(css).toContain('flex-wrap: wrap');
  });
});

describe('拖拽浮层克隆行的栅格兜底（空色块回归）', () => {
  it('系列成员行的 grid-template-columns 给 --admin-content-action-inline-size 兜底值', async () => {
    // 浮层克隆行挂在 <body> 下，拿不到 .admin-content-module 上的自定义属性；
    // 没有兜底时整条栅格声明失效 → 克隆行塌成单列 → 被 42px 高 + overflow:hidden 裁掉，
    // 表现就是「浮起来的是一个纯色框，里面没有文字」。
    const consoleCss = await readFile(CONSOLE_CSS_PATH, 'utf8');
    expect(consoleCss).toContain('var(--admin-content-action-inline-size, 86px)');
  });
});

/**
 * 阶段 1「列表几何包」的源码契约（ac-8/9/10/11/12/14/18）。
 * 真实几何由 fenced 浏览器实测取证（1440/768/561/560/390 五档）；这里锁的是
 * 「一旦被改回去就必然打红」的那几行声明，避免下一个人顺手把 max-content / 竖线 / 12px 写回来。
 */
describe('admin content visual contract: 列表分组几何包（ac-8..ac-18）', () => {
  /** 按媒体查询链取声明（null = 只在顶层规则里找）。 */
  const declarationIn = (
    rules: ParsedRule[],
    selector: string,
    property: string,
    media: string | null = null
  ): string | undefined => {
    const matches = rules.filter((rule) => rule.selectors.includes(selector)
      && (media === null ? rule.media.length === 0 : rule.media.includes(media)));
    const values = matches
      .map((rule) => declarationsOf(rule.body).get(property))
      .filter((value): value is string => value !== undefined);
    return values.at(-1);
  };
  const normalized = (value: string | undefined): string => (value ?? '').replace(/\s+/gu, ' ').trim();
  const NARROW = '@media (max-width: 560px)';

  it('ac-10 日期列固定 64px：三处栅格 + 拖拽浮层克隆行都不再是 max-content', async () => {
    const rules = parseCssRules(await readFile(CONSOLE_CSS_PATH, 'utf8'));

    // 普通列表行：复选框 16 / 日期 64 / 标题 1fr / 行操作 max-content。
    expect(normalized(declarationIn(rules, '.admin-content-item', 'grid-template-columns')))
      .toBe('16px 64px minmax(0, 1fr) max-content');
    // 排序行：把手 20 / 位次 28 / 日期 64 / 标题 1fr。
    expect(normalized(declarationIn(rules, '.admin-content-item--order', 'grid-template-columns')))
      .toBe('20px 28px 64px minmax(0, 1fr)');
    // 系列成员行：日期 64 + 行操作列（兜底 86px 必须保留，浮层克隆行靠它不塌）。
    expect(normalized(declarationIn(rules, '.admin-content-item--series-list', 'grid-template-columns')))
      .toBe('20px 28px 64px minmax(0, 1fr) var(--admin-content-action-inline-size, 86px)');
    // 浮层克隆行：order-mode.css 的 `.admin-content-drag-ghost .admin-content-item` 在这三列里
    // 把日期写回 max-content；console.css 用高特异度把它钉回 64px（否则浮层日期列会抖 4.37px）。
    expect(normalized(declarationIn(rules, '.admin-content-drag-ghost .admin-content-item.admin-content-item--order', 'grid-template-columns')))
      .toBe('20px 64px minmax(0, 1fr)');
  });

  it('ac-9 分组范围不再有竖线、成员行缩进归零（列轴与独立行同一条）', async () => {
    const rules = parseCssRules(await readFile(CONSOLE_CSS_PATH, 'utf8'));

    expect(normalized(declarationIn(rules, '.admin-content-series-versions', 'border-left'))).toBe('0');
    expect(normalized(declarationIn(rules, '.admin-content-series-versions', 'margin'))).toBe('0');
    expect(normalized(declarationIn(rules, '.admin-content-series-versions', 'padding'))).toBe('0');
    // 窄屏也不许再把缩进加回来（改前 560 块里有一份 margin-inline-start 覆盖）。
    expect(declarationIn(rules, '.admin-content-series-versions', 'margin-inline-start', NARROW)).toBeUndefined();
    expect(declarationIn(rules, '.admin-content-series-versions', 'padding-inline-start', NARROW)).toBeUndefined();
    expect(declarationIn(rules, '.admin-content-series-versions', 'border-left-width', NARROW)).toBeUndefined();
  });

  it('ac-11 行高归一：细指针下把手 28px → 26px（42px 行 → 40px），粗指针命中区不动', async () => {
    const rules = parseCssRules(await readFile(CONSOLE_CSS_PATH, 'utf8'));
    const FINE = '@media (pointer: fine)';

    for (const selector of [
      '.admin-content-item--order .admin-content-order-grip',
      '.admin-content-item--series-list .admin-content-order-grip'
    ]) {
      expect(normalized(declarationIn(rules, selector, 'block-size', FINE)), selector).toBe('26px');
    }
    // 粗指针的 44px 命中区只由 order-mode.css 提供，这里不得插一脚。
    expect(rules.some((rule) => rule.media.includes('@media (pointer: coarse)')
      && rule.selectors.includes('.admin-content-order-grip')
      && declarationsOf(rule.body).get('block-size') === '26px')).toBe(false);
  });

  it('ac-12 版本组组头吸顶：sticky + top:0 + 不透明底 + z-index 低于侧栏 40', async () => {
    const rules = parseCssRules(await readFile(CONSOLE_CSS_PATH, 'utf8'));

    expect(normalized(declarationIn(rules, '.admin-content-series-head', 'position'))).toBe('sticky');
    expect(normalized(declarationIn(rules, '.admin-content-series-head', 'inset-block-start'))).toBe('0');
    const zIndex = Number(normalized(declarationIn(rules, '.admin-content-series-head', 'z-index')));
    expect(Number.isFinite(zIndex), '组头 z-index 必须是数字').toBe(true);
    expect(zIndex).toBeLessThan(40); // layout.css body.admin-page .sidebar { z-index: 40 }
    expect(zIndex).toBeGreaterThan(0);
    // 吸顶必须有底：透明底会让下一行从组头底下透出来。
    // 视觉统一后组头不再用「浅面色容器」表达层级，吸顶底改为不透明的页面面色
    // （--admin-surface 是 panel/bg 的不透明混色），只为遮住下一行。
    const background = normalized(declarationIn(rules, '.admin-content-series-head', 'background'));
    expect(background).toBe('var(--bg)');
  });

  it('ac-14 组头名称 13px（--admin-text-sm）+ 40px 行盒，容器去底色/圆角改虚线行分隔', async () => {
    const [consoleCss, shellCss] = await Promise.all([
      readFile(CONSOLE_CSS_PATH, 'utf8'),
      readFile(SHELL_CSS_PATH, 'utf8')
    ]);
    const rules = parseCssRules(consoleCss);

    const nameToken = tokenOf(getDeclaration(rules, '.admin-content-series-head__name', 'font-size'));
    expect(nameToken).toBe('--admin-text-sm');
    expect(readFontTokenPx(shellCss, nameToken)).toBe(13);
    // 组头名与行标题同 line-height（1.4），两者行盒一致才能让段标题→首行的净空
    // 与原生分组对齐（ac-1）；组头高度由 min-block-size: 40px 保证，不再靠收紧行高。
    const lineHeight = Number(normalized(declarationIn(rules, '.admin-content-series-head__name', 'line-height')));
    expect(lineHeight).toBe(1.4);

    // ac-4 容器统一：40px 行高（padding 0 + 居中），行分隔由 1px 装饰虚线提供，
    // 不再叠 --admin-surface-soft 面底与 4px 圆角（卡片感来源）。
    // 组头不画分隔线（首行顶部无线，与独立文章段一致）；行线由成员行与组容器收口线承担。
    expect(declarationIn(rules, '.admin-content-series-head', 'border-block-end')).toBeUndefined();
    expect(normalized(declarationIn(rules, '.admin-content-series', 'border-block-end')))
      .toBe('1px dashed var(--admin-row-divider)');
    expect(normalized(declarationIn(rules, '.admin-content-item', 'border-bottom')))
      .toBe('1px dashed var(--admin-row-divider)');
    expect(normalized(declarationIn(rules, '.admin-content-series-versions > .admin-content-item:last-child', 'border-bottom')))
      .toBe('0');
    expect(normalized(declarationIn(rules, '.admin-content-series-head', 'min-block-size'))).toBe('40px');
    expect(normalized(declarationIn(rules, '.admin-content-series-head', 'padding')))
      .toBe('0 var(--admin-row-table-padding-inline)');
    expect(normalized(declarationIn(rules, '.admin-content-series-head', 'border-radius'))).toBe('0');
    expect(normalized(declarationIn(rules, '.admin-content-series-head', 'align-items'))).toBe('center');
  });

  it('ac-1 段标题与原生段头同族：subhead 13/600 + 20/10 内距（首项 top 12px）', async () => {
    const rules = parseCssRules(await readFile(CONSOLE_CSS_PATH, 'utf8'));

    expect(getDeclaration(rules, '.admin-content-list-subhead', 'font-size')).toBe('var(--admin-text-sm)');
    expect(normalized(declarationIn(rules, '.admin-content-list-subhead', 'font-weight'))).toBe('600');
    expect(normalized(declarationIn(rules, '.admin-content-list-subhead', 'line-height'))).toBe('1.4');
    expect(normalized(declarationIn(rules, '.admin-content-list-subhead', 'letter-spacing'))).toBe('0');
    expect(normalized(declarationIn(rules, '.admin-content-list-subhead', 'align-items'))).toBe('center');
    expect(normalized(declarationIn(rules, '.admin-content-list-subhead', 'padding')))
      .toBe('20px var(--admin-row-table-padding-inline) 10px');
    expect(normalized(declarationIn(rules, '.admin-content-list-subhead:first-child', 'padding-top'))).toBe('12px');

    // 计数跟在 hint 之后，不贴右端（段头右侧没有按钮槽）。
    expect(declarationIn(rules, '.admin-content-list-subhead__count', 'margin-inline-start')).toBeUndefined();
  });

  it('ac-3 三级字号 + 紧凑文字按钮 .admin-btn--inline（24px / 12px / 无边框 / coarse 44px）', async () => {
    const rules = parseCssRules(await readFile(CONSOLE_CSS_PATH, 'utf8'));

    expect(getDeclaration(rules, '.admin-btn--inline', 'block-size')).toBe('24px');
    expect(getDeclaration(rules, '.admin-btn--inline', 'font-size')).toBe('var(--admin-text-xs)');
    expect(getDeclaration(rules, '.admin-btn--inline', 'line-height')).toBe('1.2');
    expect(getDeclaration(rules, '.admin-btn--inline', 'padding-inline')).toBe('6px');
    expect(getDeclaration(rules, '.admin-btn--inline', 'border')).toBe('0');
    expect(getDeclaration(rules, '.admin-btn--inline', 'background')).toBe('transparent');
    expect(getDeclaration(rules, '.admin-btn--inline', 'color')).toBe('var(--muted)');
    expect(getDeclaration(rules, '.admin-btn--inline', 'border-radius')).toBe('4px');
    // 保存类只换文字色，不填底（避免与「新建」抢视觉）。
    expect(getDeclaration(rules, '.admin-btn--inline.admin-btn--accent', 'color')).toBe('var(--accent)');
    // 触摸端：文字式按钮没有额外覆盖层，直接给 44px 盒。
    expect(normalized(declarationIn(rules, '.admin-btn--inline', 'min-block-size', '@media (pointer: coarse)'))).toBe('44px');

    // 元信息仍 11px（--admin-text-2xs）：段标题 13 / 元信息 11 / 按钮 12 三档。
    expect(getDeclaration(rules, '.admin-content-row-meta', 'font-size')).toBe('var(--admin-text-2xs)');
    expect(getDeclaration(rules, '.admin-content-list-subhead__hint', 'font-size')).toBe('var(--admin-text-2xs)');
    expect(getDeclaration(rules, '.admin-content-list-subhead__count', 'font-size')).toBe('var(--admin-text-2xs)');
    expect(getDeclaration(rules, '.admin-content-series-head__series', 'font-size')).toBe('var(--admin-text-2xs)');
    expect(getDeclaration(rules, '.admin-content-series-head__count', 'font-size')).toBe('var(--admin-text-2xs)');
    // 项目段模块头里的段级排序依据与 subhead hint 同档，不能继承 h3 的 13px。
    expect(getDeclaration(rules, '.admin-content-module__hint', 'font-size')).toBe('var(--admin-text-2xs)');
  });

  it('ac-18 窄屏组头不折行：基线对齐 + 摘要可收缩 + 电话宽度让计数/滑块让位', async () => {
    const rules = parseCssRules(await readFile(CONSOLE_CSS_PATH, 'utf8'));

    expect(normalized(declarationIn(rules, '.admin-content-series-head', 'align-items', NARROW))).toBe('baseline');
    // 摘要允许收缩（否则 flex 会先整块换行，组头 40.25 → 57.19）。
    expect(normalized(declarationIn(rules, '.admin-content-series-head__meta', 'min-width', NARROW))).toBe('0');
    expect(normalized(declarationIn(rules, '.admin-content-series-head__digest', 'min-inline-size', NARROW))).toBe('0');
    // 窄屏（折叠 + 展开）都不再显示 slug：展开态保留 slug 会让 561–390 的组头折成 2–3 行。
    expect(normalized(declarationIn(rules, '.admin-content-series-head__series', 'display', NARROW))).toBe('none');
    const PHONE = '@media (max-width: 444px)';
    expect(normalized(declarationIn(rules, '.admin-content-series-head', 'flex-wrap', PHONE))).toBe('nowrap');
    expect(normalized(declarationIn(rules, '.admin-content-series-head__count', 'display', PHONE))).toBe('none');
  });
});

/**
 * ac-36 / ac-37：地基 token。
 *
 * - ac-36 `--admin-text-muted` 改前被引用 13 次、0 次定义 → 12 处 `color` 静默失效（继承父级）。
 *   现在必须定义，且弱文字对比度 ≥ 4.5:1（浅 / 深两套主题都要）。
 * - ac-37 结构线（分区 / 段头 / 组头边界）只允许**一档**色值，且对比度 ≥ 3:1；
 *   装饰性行分隔用另一档，因此列表区 1px 线共 **2 档**，不再是改前的 4 档。
 */
describe('admin content visual contract: 地基 token（ac-36 / ac-37）', () => {
  const hexToRgb = (hex: string): [number, number, number] => [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16)
  ];

  const relativeLuminance = (rgb: [number, number, number]): number => {
    const [r, g, b] = rgb.map((channel) => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  const contrastRatio = (left: string, right: string): number => {
    const a = relativeLuminance(hexToRgb(left));
    const b = relativeLuminance(hexToRgb(right));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };

  /** 取某个 token 在 global.css 里最后一条定义（后出现覆盖前面 → 与层叠一致）。 */
  const readGlobalToken = (css: string, name: string): string => {
    const matches = Array.from(css.matchAll(new RegExp(`\\s${name}:\\s*(#[0-9a-fA-F]{6});`, 'gu')));
    expect(matches.length).toBeGreaterThan(0);
    return matches.at(-1)![1]!;
  };

  it('ac-36 `--admin-text-muted` 已定义，指向 --muted（双主题对比度 ≥ 4.5:1）', async () => {
    const shellCss = await readFile(SHELL_CSS_PATH, 'utf8');
    const definition = /--admin-text-muted:\s*var\((--[\w-]+)\);/u.exec(shellCss);
    expect(definition, '--admin-text-muted 必须定义（改前 13 处引用 / 0 处定义）').not.toBeNull();
    expect(definition![1]).toBe('--muted');

    const globalCss = await readFile(path.resolve('src/styles/global.css'), 'utf8');
    const bg = readGlobalToken(globalCss, '--bg');
    const muted = readGlobalToken(globalCss, '--muted');
    expect(contrastRatio(muted, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('ac-37 结构线只有一档且对比度 ≥ 3:1：--admin-border-strong = border 56% + text 44%', async () => {
    const shellCss = await readFile(SHELL_CSS_PATH, 'utf8');
    const declaration = /--admin-border-strong:\s*color-mix\(in srgb, var\(--border\)\s*(\d+)%,\s*var\(--text\)\s*(\d+)%\);/u
      .exec(shellCss);
    expect(declaration, '--admin-border-strong 必须是 border/text 的 color-mix').not.toBeNull();
    const borderPercent = Number(declaration![1]);
    const textPercent = Number(declaration![2]);
    expect(borderPercent + textPercent).toBe(100);
    // 改前 72% → 浅色 2.16:1 / 深色 2.99:1，都不达 3:1。
    expect(borderPercent).toBeLessThanOrEqual(56);

    const globalCss = await readFile(path.resolve('src/styles/global.css'), 'utf8');
    const mix = (a: string, b: string, percentOfA: number): string => {
      const left = hexToRgb(a);
      const right = hexToRgb(b);
      const mixed = left.map((channel, index) =>
        Math.round((channel * percentOfA) / 100 + (right[index]! * (100 - percentOfA)) / 100));
      return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
    };
    const lightLine = mix(readGlobalToken(globalCss, '--border'), readGlobalToken(globalCss, '--text'), borderPercent);
    expect(contrastRatio(lightLine, readGlobalToken(globalCss, '--bg'))).toBeGreaterThanOrEqual(3);
  });

  it('ac-37 列表区 1px 线只剩两档：结构线 --admin-border-strong / 装饰线 --admin-border', async () => {
    const [consoleCss, orderModeCss] = await Promise.all([
      readFile(CONSOLE_CSS_PATH, 'utf8'),
      readFile(ORDER_MODE_CSS_PATH, 'utf8')
    ]);
    const rules = parseCssRules(`${consoleCss}\n${orderModeCss}`);
    const collapse = (value: string): string => value.trim().replace(/\s+/gu, ' ');

    /** 所有 1px 实的边框声明值（去掉 1px / solid / dashed 前缀，只看颜色表达式）。 */
    const lineValues = new Set<string>();
    for (const rule of rules) {
      for (const match of rule.body.matchAll(/(?:border|border-[a-z-]+):\s*1px\s+(?:solid|dashed)\s+([^;]+);/gu)) {
        lineValues.add(collapse(match[1] ?? ''));
      }
    }
    // 三档：结构线（--admin-border-strong）/ 装饰线（--admin-border）/ 行细线（--admin-row-divider）。
    // 行细线是带透明度的 68% 混色，专用于列表行间虚线：虚线只做行节奏，不抢标题。
    const structural = lineValues.has('var(--admin-border-strong)');
    const decorative = lineValues.has('var(--admin-border)');
    const rowDivider = lineValues.has('var(--admin-row-divider)');
    expect(structural, '结构线档缺失').toBe(true);
    expect(decorative, '装饰线档缺失').toBe(true);
    expect(rowDivider, '行细线档缺失').toBe(true);
    // 不许再出现 --border 的百分比混色：那正是改前 4 档（68/72/82/85%）的来源。
    for (const value of lineValues) {
      expect(value).not.toMatch(/color-mix\(in srgb, var\(--border\)/u);
    }
  });
});
