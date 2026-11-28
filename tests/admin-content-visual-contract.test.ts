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
