import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * 修改信息弹窗的「悬停 / 命中区 / 浮层 / 触摸」契约（U04 / ac-7）。
 *
 * 这里断言的是**契约本身**（选择器 + 声明 + 组件接线），因为缺陷全是 CSS 层与属性层的：
 * D1 ⓘ 16×16 无覆盖层 + tooltip 闪现；D2 `<label for>` 把 hover/click 转发到 29px 外的控件；
 * D3 浮层只量一次锚点；D4 触摸端 hover 无门禁。
 * 真实浏览器里的数值验收（抖动跳变 ≤4、滚动间距 0–8px 等）由 Playwright 证据承担
 * （scratch/research/dialog-flicker/report.md §7.3）。
 */

const readSource = async (file: string): Promise<string> =>
  readFile(path.join(process.cwd(), file), 'utf8');

const FRONTMATTER_CSS = 'src/styles/components/admin/content/editor/frontmatter.css';
const DATE_FIELD_CSS = 'src/styles/components/admin/content/editor/date-field.css';
const SIDEBAR_SVELTE = 'src/components/admin/editor/frontmatter/FrontmatterSidebar.svelte';
const DATETIME_FIELD_SVELTE = 'src/components/admin/editor/frontmatter/AdminDateTimeField.svelte';
const DATE_FIELD_SVELTE = 'src/components/admin/editor/frontmatter/AdminDateField.svelte';
const TIME_FIELD_SVELTE = 'src/components/admin/editor/frontmatter/AdminTimeField.svelte';

type CssRule = {
  /** 所在的 @media 条件（null = 顶层）。 */
  media: string | null;
  selectors: string[];
  declarations: Record<string, string>;
  order: number;
};

/** 极简 CSS 解析：只收集顶层与 @media 一层的规则（本仓样式最深就是一层）。 */
const parseCssRules = (css: string): CssRule[] => {
  const rules: CssRule[] = [];
  let order = 0;
  const stripComments = css.replace(/\/\*[\s\S]*?\*\//gu, '');

  const readDeclarations = (block: string): Record<string, string> => {
    const declarations: Record<string, string> = {};
    for (const chunk of block.split(';')) {
      const separator = chunk.indexOf(':');
      if (separator === -1) continue;
      const property = chunk.slice(0, separator).trim().toLowerCase();
      const value = chunk.slice(separator + 1).replace(/\s+/gu, ' ').trim();
      if (property) declarations[property] = value;
    }
    return declarations;
  };

  const walk = (text: string, media: string | null) => {
    let index = 0;
    while (index < text.length) {
      const open = text.indexOf('{', index);
      if (open === -1) break;
      const prelude = text.slice(index, open).trim();
      // 找配对的右花括号
      let depth = 1;
      let cursor = open + 1;
      while (cursor < text.length && depth > 0) {
        if (text[cursor] === '{') depth += 1;
        else if (text[cursor] === '}') depth -= 1;
        cursor += 1;
      }
      const body = text.slice(open + 1, cursor - 1);
      if (prelude.startsWith('@media')) {
        walk(body, prelude.replace(/\s+/gu, ' '));
      } else if (prelude.startsWith('@')) {
        // @import / @supports 等：不参与断言
      } else {
        rules.push({
          media,
          selectors: prelude.split(',').map((selector) => selector.replace(/\s+/gu, ' ').trim()).filter(Boolean),
          declarations: readDeclarations(body),
          order: order++
        });
      }
      index = cursor;
    }
  };

  walk(stripComments, null);
  return rules;
};

/** 取「选择器列表里正好含这个选择器」的最后一条规则（同特异度靠顺序生效）。 */
const findRule = (rules: CssRule[], selector: string, media: string | null = null): CssRule | undefined =>
  rules.filter((rule) => rule.media === media && rule.selectors.includes(selector)).at(-1);

const readCssDeclaration = (
  rules: CssRule[],
  selector: string,
  property: string,
  media: string | null = null
): string | undefined => findRule(rules, selector, media)?.declarations[property];

const TOUCH_MEDIA = '@media (pointer: coarse)';
const TAP_MIN = 44;

describe('D1：ⓘ 帮助按钮的命中区与 tooltip 驻留延迟', () => {
  it('ⓘ 视觉仍是 16×16，但用 ::before 覆盖层把命中区撑到 ≥24×24（coarse 到 44）', async () => {
    const rules = parseCssRules(await readSource(FRONTMATTER_CSS));
    const trigger = '.admin-editor-frontmatter__hint-trigger';
    const overlay = `${trigger}::before`;

    // 视觉尺寸不动（1px 线档 / 组头行标题口径都不受影响）
    expect(readCssDeclaration(rules, trigger, 'width')).toBe('16px');
    expect(readCssDeclaration(rules, trigger, 'height')).toBe('16px');
    // 覆盖层需要定位父级
    expect(readCssDeclaration(rules, trigger, 'position')).toBe('relative');

    const base = findRule(rules, overlay);
    expect(base, '缺少 ⓘ 命中覆盖层').toBeTruthy();
    expect(base?.declarations.content).toBe("''");
    expect(base?.declarations.position).toBe('absolute');
    expect(base?.declarations['min-width'] ?? base?.declarations.width).toBe('24px');
    expect(base?.declarations['min-height'] ?? base?.declarations.height).toBe('24px');

    const coarse = findRule(rules, overlay, TOUCH_MEDIA);
    expect(coarse, '粗指针下覆盖层应到 44px').toBeTruthy();
    // 允许直接写 44px，也允许走项目 token `var(--admin-tap-min, 44px)`
    const coarseMinWidth = coarse?.declarations['min-width'] ?? coarse?.declarations.width ?? '';
    const coarseMinHeight = coarse?.declarations['min-height'] ?? coarse?.declarations.height ?? '';
    expect(coarseMinWidth).toMatch(new RegExp(`${TAP_MIN}px`, 'u'));
    expect(coarseMinHeight).toMatch(new RegExp(`${TAP_MIN}px`, 'u'));
  });

  it('tooltip 悬停出现需要驻留 ≥160ms（focus-visible 仍立即出现）', async () => {
    const rules = parseCssRules(await readSource(FRONTMATTER_CSS));
    const tooltip = '.admin-editor-frontmatter__tooltip';
    const hoverSelector = '.admin-editor-frontmatter__hint-trigger:hover + .admin-editor-frontmatter__tooltip';
    const focusSelector = '.admin-editor-frontmatter__hint-trigger:focus-visible + .admin-editor-frontmatter__tooltip';

    // 鼠标路径的显示规则带 [data-input] 门禁（D4），延迟就写在它上面
    const hoverRule = findRule(rules, `:root:not([data-input="touch"]) ${hoverSelector}`);
    expect(hoverRule, '缺少 hover 显示规则').toBeTruthy();
    const hoverDelays = (hoverRule?.declarations['transition-delay'] ?? '').split(',').map((value) => value.trim());
    expect(hoverDelays.length, 'transition-delay 应按 opacity/transform/visibility 三段给出').toBe(3);
    // 前两段（opacity / transform）必须 ≥160ms：路过 ⓘ 不再闪光
    for (const delay of hoverDelays.slice(0, 2)) {
      const ms = Number.parseFloat(delay);
      expect(ms, `驻留延迟 ${delay} 应 ≥160ms`).toBeGreaterThanOrEqual(160);
    }
    // 基线 transition 仍要在（否则延迟没有作用对象）
    expect(readCssDeclaration(rules, tooltip, 'transition')).toContain('opacity 90ms');
    expect(readCssDeclaration(rules, tooltip, 'transition')).toContain('visibility 0s linear 90ms');

    const focusRule = findRule(rules, focusSelector);
    expect(focusRule, '缺少 focus-visible 显示规则').toBeTruthy();
    expect(focusRule?.declarations['transition-delay']).toBe('0s');
  });

  it('tooltip 保持 pointer-events: none（不做「可悬停大面板」，否则会吃掉下方日期控件的命中）', async () => {
    const rules = parseCssRules(await readSource(FRONTMATTER_CSS));

    expect(readCssDeclaration(rules, '.admin-editor-frontmatter__tooltip', 'pointer-events')).toBe('none');
    expect(readCssDeclaration(rules, '.admin-editor-frontmatter__tooltip', 'visibility')).toBe('hidden');
    expect(readCssDeclaration(rules, '.admin-editor-frontmatter__tooltip', 'opacity')).toBe('0');
  });

  it('D4：hover 显示的 tooltip 在触摸输入模态下被门禁（:focus-visible 不受影响）', async () => {
    const rules = parseCssRules(await readSource(FRONTMATTER_CSS));
    const gatedHover = ':root:not([data-input="touch"]) .admin-editor-frontmatter__hint-trigger:hover + .admin-editor-frontmatter__tooltip';

    expect(findRule(rules, gatedHover), 'hover 规则缺少 [data-input] 门禁').toBeTruthy();
    // 未门禁的旧规则必须已经不存在（同特异度下会绕过门禁）
    expect(
      findRule(rules, '.admin-editor-frontmatter__hint-trigger:hover + .admin-editor-frontmatter__tooltip')
    ).toBeUndefined();
  });
});

describe('D2：label 命中盒收敛 + 自定义控件不再用 <label for> 转发', () => {
  it('字段标签的盒子按内容收缩，不再被 grid 拉满整行（900px/542px → 文字宽）', async () => {
    const rules = parseCssRules(await readSource(FRONTMATTER_CSS));
    const selector = '.admin-editor-frontmatter .admin-field > .admin-field__label';

    expect(readCssDeclaration(rules, selector, 'justify-self')).toBe('start');
    expect(readCssDeclaration(rules, selector, 'width')).toBe('max-content');
    // 只改标签盒，不碰网格轨道（列定义仍归 frontmatter-groups.css）
    expect(readCssDeclaration(rules, selector, 'grid-template-columns')).toBeUndefined();
  });

  it('自定义日期/时间控件不再用 <label for>（转发会让 hover/click 命中 29px 外的控件）', async () => {
    const sidebar = await readSource(SIDEBAR_SVELTE);
    for (const id of [
      'admin-blog-date',
      'admin-blog-published-at',
      'admin-blog-updated-at',
      'admin-projects-date',
      'admin-devlog-date'
    ]) {
      expect(sidebar, `${id} 仍在用 label[for]`).not.toContain(`for="${id}"`);
    }

    const datetime = await readSource(DATETIME_FIELD_SVELTE);
    expect(datetime).not.toContain('for={id}');
    expect(datetime).not.toContain('for={timeId}');
  });

  it('改由 <span id> + aria-labelledby 提供可访问名（名字与 0.2.3 逐字一致）', async () => {
    const sidebar = await readSource(SIDEBAR_SVELTE);
    // [label span id, 该 span 里必须保持的文案表达式]
    // 文案一律走 getLabel(...)，渲染结果与 0.2.3 逐字一致（Playwright ax 断言见 u04/ax-names.mjs）
    const expectedLabels: Array<[string, string]> = [
      ['admin-blog-date-label', "{getLabel('date').text}</span>"],
      ['admin-blog-published-at-label', "{getLabel('publishedAt').text}（可选）</span>"],
      ['admin-blog-updated-at-label', "{getLabel('updatedAt').text}</span>"],
      ['admin-projects-date-label', "{getLabel('date').text}</span>"],
      ['admin-devlog-date-label', "{getLabel('date').text}</span>"]
    ];
    for (const [id, copy] of expectedLabels) {
      expect(sidebar, `缺少 label span：${id}`).toContain(`id="${id}" class="admin-field__label">${copy}`);
      // 组件侧必须收到 labelledBy，否则控件会失去可访问名
      expect(sidebar, `${id} 未接线到控件`).toMatch(new RegExp(`labelledBy="${id}"`, 'u'));
    }

    const datetime = await readSource(DATETIME_FIELD_SVELTE);
    expect(datetime).toContain('labelledBy');
    // 内层「日期」标签的 id 必须与外层字段标签区分开，否则 aria-labelledby 会把同一段念两遍
    // （实测缺陷：可访问名变成「详细时间 publishedAt（可选） 详细时间 publishedAt（可选）」）。
    expect(datetime).toContain('const dateLabelId = $derived(`${id}-date-label`);');
    expect(datetime).toContain('const timeLabelId = $derived(`${timeId}-label`);');
  });
});

describe('D3：浮层锚点跟随滚动/resize + 按实测高度定位', () => {
  it('日期控件用 placeAnchoredPopover 定位，并在打开期间监听 scroll(capture)/resize', async () => {
    const source = await readSource(DATE_FIELD_SVELTE);

    expect(source).toContain('placeAnchoredPopover');
    expect(source).toContain("addEventListener('scroll'");
    expect(source).toContain("addEventListener('resize'");
    // 捕获阶段：弹窗 body 是内部滚动容器，不捕获就收不到
    expect(source).toMatch(/addEventListener\('scroll'[\s\S]{0,120}true\)/u);
    // 高度必须是实测的：先渲染再量，不再用硬编码 340
    expect(source).not.toContain('popoverHeight = 340');
    expect(source).toContain('popoverEl?.getBoundingClientRect');
  });

  it('时间快捷菜单用 placeAnchoredMenu 定位，并同样跟随滚动/resize', async () => {
    const source = await readSource(TIME_FIELD_SVELTE);

    expect(source).toContain('placeAnchoredMenu');
    expect(source).toContain("addEventListener('scroll'");
    expect(source).toContain("addEventListener('resize'");
  });

  it('浮层仍是 position: fixed + z-index（弹窗 body overflow 会裁切 absolute）', async () => {
    const rules = parseCssRules(await readSource(DATE_FIELD_CSS));
    for (const selector of ['.admin-date-field__popover', '.admin-time-field__popover']) {
      expect(readCssDeclaration(rules, selector, 'position'), selector).toBe('fixed');
      expect(readCssDeclaration(rules, selector, 'z-index'), selector).toContain('--admin-z-date-field');
    }
  });

  it('纯函数模块导出了两套定位入口', async () => {
    const source = await readSource('src/lib/admin-console/date-field-position.ts');

    expect(source).toContain('export const placeAnchoredPopover');
    expect(source).toContain('export const placeAnchoredMenu');
  });
});
