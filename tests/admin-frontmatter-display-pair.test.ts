import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * 「展示」组 tags / badge 成对字段等高（ac-5）。
 *
 * 背景：tags 是 chips 输入、badge 是单行 input，两者在 ⅔ + ⅓ 两列里并排时
 * 控件高度差 9px（40px vs 31px），右列下沿会空出一截。
 * 修法不动网格（⅔ / ⅓ 仍是既有 span 语义），只把这两个控件统一到同一 min-height：
 * 胶囊盒的内容高 = 22px 胶囊 + 6px×2 内边距 + 1px×2 边框 = 36px。
 *
 * 仓内没有浏览器渲染测试环境（与既有测试同一约定），这里断言 CSS / 源码契约本身；
 * 真实浏览器几何由 Lead 在 verify 阶段取证（`evidence:ui-display-grid`）。
 */

const readSource = async (file: string): Promise<string> =>
  readFile(path.join(process.cwd(), file), 'utf8');

const FRONTMATTER_CSS = 'src/styles/components/admin/content/editor/frontmatter.css';
const SIDEBAR_SVELTE = 'src/components/admin/editor/frontmatter/FrontmatterSidebar.svelte';

type CssRule = {
  media: string | null;
  selectors: string[];
  declarations: Record<string, string>;
  order: number;
};

const normalizeText = (value: string): string => value.replace(/\s+/gu, ' ').trim();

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
      const value = normalizeText(chunk.slice(separator + 1));
      if (property && value) declarations[property] = value;
    }
    return declarations;
  };

  const walk = (text: string, media: string | null) => {
    let index = 0;
    while (index < text.length) {
      const open = text.indexOf('{', index);
      if (open === -1) break;
      const prelude = normalizeText(text.slice(index, open));
      let depth = 1;
      let cursor = open + 1;
      while (cursor < text.length && depth > 0) {
        if (text[cursor] === '{') depth += 1;
        else if (text[cursor] === '}') depth -= 1;
        cursor += 1;
      }
      const body = text.slice(open + 1, cursor - 1);
      if (prelude.startsWith('@media')) {
        walk(body, prelude);
      } else if (prelude.startsWith('@')) {
        // @import / @supports 等：不参与断言
      } else {
        rules.push({
          media,
          selectors: prelude
            .split(',')
            .map(normalizeText)
            .filter(Boolean),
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

const findRule = (
  rules: CssRule[],
  predicate: (rule: CssRule) => boolean,
  media: string | null = null
): CssRule | undefined => rules.filter((rule) => rule.media === media && predicate(rule)).at(-1);

const DISPLAY_GROUP_PREFIX =
  ".admin-editor-frontmatter[data-frontmatter-collection='blog'] " +
  ".admin-frontmatter-group[data-frontmatter-group='display'] " +
  '.admin-frontmatter-group__body';
const TAGS_CONTROL_SELECTOR = `${DISPLAY_GROUP_PREFIX} > .admin-field--two-thirds > .admin-frontmatter-tags-input`;
const BADGE_CONTROL_SELECTOR = `${DISPLAY_GROUP_PREFIX} > .admin-field--third > .admin-field__control`;

/** 截出 `FrontmatterSidebar.svelte` 里某个分组分支（到该分组卡结束为止）。 */
const extractFrontmatterGroupBlock = (source: string, groupId: string): string => {
  const start = source.indexOf(`group.id === '${groupId}'`);
  if (start === -1) throw new Error(`未找到分组分支：${groupId}`);
  const end = source.indexOf('</AdminFieldGroup>', start);
  if (end === -1) throw new Error(`分组分支未闭合：${groupId}`);
  return source.slice(start, end);
};

// 只认字段容器本身：`admin-field__label` 这类 BEM 子元素不是容器（否则 tags 的 label 会顶替 div）。
const FIELD_WRAPPER_TAG_RE = /<(?:div|label)\s+class="admin-field(?:\s[^"]*)?"/gu;

/** 字段控件所在容器的 class 串，用来判断它落在哪一列（tags 是组件，只有 id 标记）。 */
const readFieldWrapperTag = (block: string, marker: string): string => {
  const fieldIndex = block.indexOf(marker);
  if (fieldIndex === -1) throw new Error(`未找到字段标记：${marker}`);
  const wrappers = [...block.slice(0, fieldIndex).matchAll(FIELD_WRAPPER_TAG_RE)];
  const wrapper = wrappers.at(-1);
  if (!wrapper) throw new Error(`未找到字段容器：${marker}`);
  return wrapper[0];
};

describe('展示组 tags / badge 等高（ac-5）', () => {
  it('两个控件挂在同一条 min-height 上，且用现有 ⅔ / ⅓ 网格选择器限定到展示组', async () => {
    const rules = parseCssRules(await readSource(FRONTMATTER_CSS));

    const pairRule = findRule(
      rules,
      (rule) =>
        rule.selectors.includes(TAGS_CONTROL_SELECTOR) && rule.selectors.includes(BADGE_CONTROL_SELECTOR)
    );
    expect(pairRule, '缺少 tags / badge 共用的等高规则').toBeTruthy();
    // 同一条声明同时压在两个控件上：以后改高度不会只改一边。
    expect(pairRule?.declarations['min-height']).toBe('36px');
  });

  it('只覆盖「展示」组：其余成对字段仍是 31px 口径，chips 胶囊尺寸没有被压扁', async () => {
    const rules = parseCssRules(await readSource(FRONTMATTER_CSS));

    // frontmatter 密度口径：其它组（版本三件、分享图两张等）继续用 31px。
    expect(
      findRule(rules, (rule) => rule.selectors.includes('.admin-editor-frontmatter .admin-field__control'))
        ?.declarations['min-height']
    ).toBe('31px');

    // 没有把 ⅓ 单行控件整体抬高的规则（versionOrder / versionLabel / versionName 不跟着变）。
    const unscopedThirdsRule = findRule(
      rules,
      (rule) =>
        Boolean(rule.declarations['min-height']) &&
        rule.selectors.some(
          (selector) =>
            selector.endsWith('> .admin-field--third > .admin-field__control') &&
            !selector.includes("[data-frontmatter-group='display']")
        )
    );
    expect(unscopedThirdsRule, '不等高规则不允许外溢到其它组的 ⅓ 字段').toBeUndefined();

    // 展示组之外的 tags 盒（bits 编辑器）保持 40px 宽松档，不被顺手改掉。
    expect(
      findRule(rules, (rule) => rule.selectors.includes('.admin-editor-frontmatter .admin-frontmatter-tags-input'))
        ?.declarations['min-height']
    ).toBe('40px');

    // 等高不是靠压扁胶囊换来的：胶囊 22px、容器内边距 6px 8px 保持原样。
    expect(
      findRule(rules, (rule) => rule.selectors.includes('.admin-frontmatter-tags-input__item'))
        ?.declarations['min-height']
    ).toBe('22px');
    expect(
      findRule(rules, (rule) => rule.selectors.includes('.admin-editor-frontmatter .admin-frontmatter-tags-input'))
        ?.declarations.padding
    ).toBe('6px 8px');
  });

  it('网格仍是既有两列成对：tags ⅔、badge ⅓ 相邻（中间不夹整行字段）', async () => {
    const display = extractFrontmatterGroupBlock(await readSource(SIDEBAR_SVELTE), 'display');

    const tagsWrapper = readFieldWrapperTag(display, 'id="admin-blog-tags"');
    const badgeWrapper = readFieldWrapperTag(display, 'name="badge"');
    expect(tagsWrapper).toContain('admin-field--two-thirds');
    expect(badgeWrapper).toContain('admin-field--third');
    // ⅔ + ⅓ = 一整行：中间夹整行字段会把 badge 挤到下一行，等高就失去意义。
    const tagsIndex = display.indexOf('id="admin-blog-tags"');
    const badgeIndex = display.indexOf('name="badge"');
    expect(badgeIndex).toBeGreaterThan(tagsIndex);
    expect(display.slice(tagsIndex, badgeIndex)).not.toContain('admin-field--span-2');
    expect(display.slice(tagsIndex, badgeIndex)).not.toContain('admin-field--half');
  });
});
