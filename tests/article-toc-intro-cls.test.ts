import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * PERF-01：文章页目录入场不得改布局（首访 CLS 0.33 → < 0.01）。
 *
 * 入场曾是「首绘按收起态渲染（`<html data-toc-intro>`）→ 600ms 后撤掉 → `.shell` 的
 * `grid-template-columns` 走 520ms 过渡」，正文因此整体重排：1440×900 实测 CLS 0.3325、
 * 15 次 layout-shift，`prose` 高度 1392→1471px。入场是首访用户必然经历的动画，
 * 不能靠「少触发」兜住，只能不让它参与布局。
 *
 * 现在的契约：
 * 1. `data-toc-intro` 期间只淡入目录（标题 / 列表的 opacity / visibility），
 *    以及样式允许的把手线段形变（绝对定位在 14×14 的 glyph 里，不改盒模型）；
 * 2. 列宽、目录列内边距、栅格列都不再受入场态影响 —— 撤属性那一刻没有任何盒模型变化，
 *    因此不需要 `transition: none` 之类的补丁；
 * 3. `article-toc.ts` 撤属性后不再重新校准高亮（布局没变，无需重算）。
 *
 * jsdom 不做布局，所以这里读源码做契约断言（与 layout-contract.test.ts 同一手法）。
 */

const SRC = process.cwd();
const TOC_CSS = 'src/styles/components/article-toc.css';
const LAYOUT_CSS = 'src/styles/components/layout.css';
const ARTICLE_LAYOUT = 'src/layouts/ArticleLayout.astro';
const TOC_SCRIPT = 'src/scripts/article-toc.ts';

const read = (relative: string) => readFile(path.join(SRC, relative), 'utf8');
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * 取 CSS 里的「选择器 + 规则体」。
 * `@media` 的前导会并进紧随其后的选择器，这样媒体块里的规则也能单独断言。
 */
const cssBlocks = (css: string) =>
  Array.from(stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g), (match) => ({
    selector: (match[1] ?? '').trim(),
    body: match[2] ?? ''
  }));

/** 规则体里声明的属性名（含 `--custom-property`）。 */
const declaredProperties = (body: string) =>
  Array.from(body.matchAll(/(?:^|;)\s*([a-z-]+)\s*:/gi), (match) => (match[1] ?? '').toLowerCase());

const INTRO_SELECTOR = "data-toc-intro='true'";

describe('PERF-01：目录入场只淡入，不改布局', () => {
  it('入场态不再参与列宽：收起列宽只由 data-toc-collapsed 驱动', async () => {
    const toc = await read(TOC_CSS);
    const blocks = cssBlocks(toc);
    const introBlocks = blocks.filter((block) => block.selector.includes(INTRO_SELECTOR));
    expect(introBlocks.length, '入场态仍需保留（淡入标题与列表），不能整体删掉').toBeGreaterThan(0);

    // 任何入场规则都不得声明目录列宽
    for (const block of introBlocks) {
      expect(block.selector).not.toMatch(/--article-toc-column/);
      expect(block.body).not.toMatch(/--article-toc-column/);
    }

    // 只有「手动收起」可以把列宽压到把手宽 —— 入场态一度复用同一行，是 CLS 的根因
    const collapseRules = blocks.filter((block) =>
      /--article-toc-column\s*:\s*var\(--article-toc-handle-column\)/.test(block.body)
    );
    expect(collapseRules.length, '需要一条把列宽压到把手宽的收起规则').toBeGreaterThan(0);
    for (const rule of collapseRules) {
      expect(rule.selector).toContain("data-toc-collapsed='true'");
      expect(rule.selector, '入场态不得复用收起态的列宽').not.toContain(INTRO_SELECTOR);
    }
  });

  it('入场规则只做可见性 / 形变：不出现任何盒模型或栅格声明', async () => {
    const toc = await read(TOC_CSS);
    const introBlocks = cssBlocks(toc).filter((block) => block.selector.includes(INTRO_SELECTOR));
    expect(introBlocks.length).toBeGreaterThan(0);

    // 绝对定位在 14×14 `.article-toc__glyph` 里的三条线段，改 width/height 不动布局
    const ANIMATION_PROPERTIES = new Set(['opacity', 'visibility', 'transition', 'transform', 'width', 'height']);
    for (const block of introBlocks) {
      for (const property of declaredProperties(block.body)) {
        expect(
          ANIMATION_PROPERTIES.has(property),
          `入场规则「${block.selector}」声明了 ${property}：入场不得改布局（会触发 CLS）`
        ).toBe(true);
        if (property === 'width' || property === 'height') {
          expect(block.selector, '只有把手线段可以在入场里改尺寸').toMatch(/\.article-toc__bar/);
        }
      }
    }

    // 上面「线段改尺寸不动布局」的前提：glyph 是固定 14×14 的盒子，线段绝对定位在它中间
    const glyph = /^\.article-toc__glyph\s*\{([^}]*)\}/m.exec(toc)?.[1] ?? '';
    expect(glyph, '需要 .article-toc__glyph 的固定尺寸盒').toMatch(/width:\s*14px/);
    expect(glyph).toMatch(/height:\s*14px/);
    const bar = /^\.article-toc__bar\s*\{([^}]*)\}/m.exec(toc)?.[1] ?? '';
    expect(bar).toMatch(/position:\s*absolute/);
  });

  it('入场不再改目录列的内边距（撤属性时把手不横跳）', async () => {
    const toc = await read(TOC_CSS);

    // 旧写法给入场态单独的 padding，撤属性时第 4 列内所有可见元素横移一段
    expect(toc).not.toMatch(/:root\[data-toc-intro='true'\] \.article-toc--rail\s*\{/);

    const rail = /^\.article-toc--rail\s*\{([^}]*)\}/m.exec(toc)?.[1] ?? '';
    expect(rail, '需要 .article-toc--rail 规则').not.toBe('');
    expect(rail).toMatch(/padding:\s*var\(--sidebar-padding-block\) 0 40px 0/);
  });

  it('入场仍保留淡入（标题 + 列表），不是直接渲染', async () => {
    const toc = await read(TOC_CSS);
    expect(toc).toMatch(/:root\[data-toc-intro='true'\] \.article-toc__title\s*\{[^}]*opacity:\s*0/);
    expect(toc).toMatch(/:root\[data-toc-intro='true'\] \.article-toc__rail-body\s*\{[^}]*opacity:\s*0/);
  });

  it('layout.css 不为入场开任何布局过渡（`.shell` 列宽过渡只服务阅读模式）', async () => {
    const layout = stripComments(await read(LAYOUT_CSS));
    expect(layout, '入场态不属于壳层布局：layout.css 不应出现 data-toc-intro').not.toMatch(/data-toc-intro/);
    // 列宽过渡仍在（手动收起 / 阅读模式要用），但只挂在 body.immersive-page 上
    expect(layout).toMatch(
      /body\.immersive-page \.shell\s*\{[^}]*transition:\s*grid-template-columns 520ms/
    );
  });
});

describe('PERF-01：入场的脚本侧契约', () => {
  it('<head> 内联脚本首绘前只写状态属性，不写列宽变量', async () => {
    const source = await read(ARTICLE_LAYOUT);
    const inlineScripts = Array.from(
      source.matchAll(/<script is:inline>([\s\S]*?)<\/script>/g),
      (match) => match[1] ?? ''
    );
    const introScript = inlineScripts.find((code) => code.includes('dataset.tocIntro'));
    expect(introScript, 'ArticleLayout 必须仍在内联脚本里打入场态').toBeTruthy();

    // 只打状态位：写列宽/内联样式会把布局拖进首绘路径
    expect(introScript).not.toMatch(/--article-toc-column|setProperty|\.style\b/);

    // 手动收起过就保持收起；减轻动效时不打入场态；隐私模式读不到偏好按展开态渲染
    expect(introScript).toContain("window.localStorage.getItem('astro-whono:toc-collapsed') === '1'");
    expect(introScript).toMatch(/if \(!reduceMotion\) root\.dataset\.tocIntro = 'true';/);
  });

  it('撤掉入场态只删属性：不改布局，因此不再重新校准高亮', async () => {
    const script = stripComments(await read(TOC_SCRIPT));
    const introBlock =
      /if \(rootEl\.dataset\.tocIntro === 'true'\) \{([\s\S]*?)\n  \}/.exec(script)?.[1] ?? '';
    expect(introBlock, 'article-toc.ts 必须保留入场态收尾').not.toBe('');

    expect(introBlock).toContain('delete rootEl.dataset.tocIntro');
    // 旧写法在撤属性后再 setTimeout(requestUpdate, 600)：那是为「列宽展开后重算高亮」准备的，
    // 入场不改布局后这条重排只会白烧一次 rAF。
    expect(introBlock).not.toMatch(/requestUpdate/);
    expect(introBlock).not.toMatch(/style\.|setProperty|--article-toc-column/);
  });
});
