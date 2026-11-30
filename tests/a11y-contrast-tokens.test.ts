import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 颜色 token 与地标的可访问性契约（WCAG 2.2 AA）。
 *
 * 深审计 A11Y-01/02/05/03 的复现方式都是「从 CSS 取颜色 → 算对比度」或「读组件标记」，
 * 浏览器里量出来的结论没法在 jsdom 里复现（不做布局、不算实际颜色），所以这里直接读源码：
 *
 * - A11Y-01：`--faint` 曾经亮 `#a8a29e`（2.50:1）/ 暗 `#737373`（3.67:1），142 条规则用它画
 *   日期行、页脚、目录标题、上一页/下一页标签、bits 日期与后台指标名，两套主题同时低于
 *   1.4.3 的 4.5:1；它还是 `--focus-ring: currentColor` 的取值来源，弹窗关闭按钮的焦点环
 *   因此只有 2.50:1（1.4.11 要求 3:1）。
 * - A11Y-05：标签红 `#d34` 硬编码在 `.intro__tag-link` / `.bit-tag--normal`，暗色只有 3.84:1，
 *   且不跟随主题强调色；站内其它标签（`.meta-line .tag`）本来就用 `--accent`。
 * - A11Y-03：主导航是 `<aside>` 里的裸 `<ul>`，全站没有 navigation landmark。
 *
 * 首页 `index.astro` 的 `homeHeadCriticalCss` 内联了同名 token 的**副本**，且在 global.css 之后
 * 输出（同优先级会覆盖真实样式）；只改 global.css 会让首页读出旧值，所以这里一并断言不漂移。
 */

const read = (relative: string) => readFile(path.join(process.cwd(), relative), 'utf8');

type Rgb = readonly [number, number, number];

/** 解析 `#rgb` / `#rrggbb`；token 里只允许这两种写法。 */
const parseHexColor = (value: string): Rgb => {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  const hex = match?.[1];
  if (!hex) throw new Error(`不是可解析的十六进制颜色：${value}`);
  const digits =
    hex.length === 3
      ? hex
          .split('')
          .map((char) => char + char)
          .join('')
      : hex;
  return [
    Number.parseInt(digits.slice(0, 2), 16),
    Number.parseInt(digits.slice(2, 4), 16),
    Number.parseInt(digits.slice(4, 6), 16)
  ];
};

const channelLuminance = (channel: number): number => {
  const ratio = channel / 255;
  return ratio <= 0.04045 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
};

const relativeLuminance = ([red, green, blue]: Rgb): number =>
  0.2126 * channelLuminance(red) + 0.7152 * channelLuminance(green) + 0.0722 * channelLuminance(blue);

/** WCAG 2.x 对比度公式：(较亮 + 0.05) / (较暗 + 0.05)。 */
const contrastRatio = (foreground: string, background: string): number => {
  const light = relativeLuminance(parseHexColor(foreground));
  const dark = relativeLuminance(parseHexColor(background));
  const [high, low] = light >= dark ? [light, dark] : [dark, light];
  return (high + 0.05) / (low + 0.05);
};

/** 正文级文字的 AA 门槛（1.4.3）；faint 也是次要文字，一视同仁。 */
const TEXT_MIN_CONTRAST = 4.5;
/** 非文字 UI 与焦点指示的门槛（1.4.11）。 */
const NON_TEXT_MIN_CONTRAST = 3;

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * 取某个选择器的第一条规则体。源码里的规则体不含嵌套 `{}`（媒体查询内的缩进规则也能命中），
 * 选择器按字面转义，`:root` 不会误命中 `:root[data-theme="dark"]`。
 */
const blockBody = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)[ \\t]*${escaped}\\s*\\{([^{}]*)\\}`, 'm').exec(stripComments(css));
  if (!match) throw new Error(`CSS 中找不到规则：${selector}`);
  // 分组必然参与匹配（空规则体时为空串）；`?? ''` 只为收窄 noUncheckedIndexedAccess。
  return match[1] ?? '';
};

/** 取规则体里某条声明的值；找不到时抛错，避免断言因为「空字符串 vs 空字符串」假通过。 */
const declaration = (block: string, property: string): string => {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|;)\\s*${escaped}\\s*:\\s*([^;]+)`).exec(stripComments(block));
  if (!match) throw new Error(`规则里找不到声明：${property}`);
  return (match[1] ?? '').trim();
};

/** 按书写顺序收集某个自定义属性的全部取值（用于发现「多处重复定义只改了一处」）。 */
const customPropertyValues = (css: string, property: string): string[] => {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`(?:^|[;{])\\s*${escaped}\\s*:\\s*([^;]+)`, 'g');
  const values: string[] = [];
  for (let match = matcher.exec(stripComments(css)); match; match = matcher.exec(stripComments(css))) {
    values.push((match[1] ?? '').trim());
  }
  return values;
};

type Theme = {
  name: string;
  /**
   * `--bg` 与两块「面板底」：faint/muted 文字实际会落在这些底色上。
   * 后台的 `--admin-surface*` / `--admin-control-bg*` / `--admin-status-*-bg` 都是
   * `--panel` 与 `--bg`（外加不高于 14% 的状态色）的 color-mix，落在同一区间，不必单列。
   * 注意 `--admin-surface-muted`（panel 掺 text）比面板更亮/更暗，只用于 --muted/--text 的
   * 行与表头；把 faint 文字放上去会掉到 4.5:1 以下，那种场合应改用 --muted。
   */
  surfaces: Record<string, string>;
  colors: Record<string, string>;
};

const COLOR_TOKENS = ['--text', '--muted', '--faint', '--accent'] as const;
const SURFACE_TOKENS = ['--bg', '--code-header-bg', '--code-content-bg'] as const;

const loadThemes = async (): Promise<Theme[]> => {
  const css = await read('src/styles/global.css');
  const parse = (name: string, selector: string): Theme => {
    const block = blockBody(css, selector);
    return {
      name,
      surfaces: Object.fromEntries(SURFACE_TOKENS.map((token) => [token, declaration(block, token)])),
      colors: Object.fromEntries(COLOR_TOKENS.map((token) => [token, declaration(block, token)]))
    };
  };
  return [parse('亮色', ':root'), parse('暗色', ':root[data-theme="dark"]')];
};

describe('A11Y-01 颜色 token 的对比度', () => {
  it('文字级 token 在页面底色、面板/代码块头、代码块内容底上都 ≥ 4.5:1', async () => {
    const failures: string[] = [];
    for (const theme of await loadThemes()) {
      for (const [token, color] of Object.entries(theme.colors)) {
        for (const [surfaceToken, surface] of Object.entries(theme.surfaces)) {
          const ratio = contrastRatio(color, surface);
          if (ratio < TEXT_MIN_CONTRAST) {
            failures.push(
              `${theme.name} ${token} ${color} on ${surfaceToken} ${surface} = ${ratio.toFixed(2)}:1`
            );
          }
        }
      }
    }
    // 汇总后一次性报错：改 token 时要看到「哪几档掉线」，而不是第一条就中断。
    expect(failures, `正文级对比度低于 ${TEXT_MIN_CONTRAST}:1`).toEqual([]);
  });

  it('窄屏暗色覆盖用同一组达标值（否则手机暗色主题仍是旧的浅灰）', async () => {
    const css = await read('src/styles/global.css');
    const narrowDark = blockBody(css, ':root[data-theme="dark"] body:not(.admin-page)');
    const desktopDark = blockBody(css, ':root[data-theme="dark"]');

    // 窄屏档只覆盖公开站点（body:not(.admin-page)），重复声明的 token 必须与桌面暗色一致。
    for (const token of ['--bg', '--text', '--muted', '--faint', '--border', '--accent'] as const) {
      expect(declaration(narrowDark, token), `窄屏暗色 ${token} 与桌面暗色不一致`).toBe(
        declaration(desktopDark, token)
      );
    }
  });

  it('焦点环颜色对相邻底色 ≥ 3:1（1.4.11）', async () => {
    const globalCss = await read('src/styles/global.css');
    const lightBlock = blockBody(globalCss, ':root');

    // 公开端焦点环继承文字色（`--focus-ring: 2px solid currentColor`）：faint 系元素的环就是 faint。
    expect(declaration(lightBlock, '--focus-ring')).toContain('currentColor');
    // 弹窗关闭按钮是审计实测的那一处：文字色 faint + 焦点环继承文字色。
    const closeButton = blockBody(globalCss, '[data-dialog-close]');
    expect(declaration(closeButton, 'color')).toBe('var(--faint)');
    expect(declaration(blockBody(globalCss, '[data-dialog-close]:focus-visible'), 'outline')).toContain(
      'var(--focus-ring)'
    );

    const failures: string[] = [];
    for (const theme of await loadThemes()) {
      const faint = theme.colors['--faint'];
      const accent = theme.colors['--accent'];
      if (!faint || !accent) throw new Error(`${theme.name} 缺少 --faint / --accent token`);
      const ringColors = { 'faint（currentColor 继承）': faint, accent };
      for (const [label, color] of Object.entries(ringColors)) {
        for (const [surfaceToken, surface] of Object.entries(theme.surfaces)) {
          const ratio = contrastRatio(color, surface);
          if (ratio < NON_TEXT_MIN_CONTRAST) {
            failures.push(`${theme.name} 焦点环 ${label} on ${surfaceToken} = ${ratio.toFixed(2)}:1`);
          }
        }
      }
    }
    expect(failures, `焦点环对比度低于 ${NON_TEXT_MIN_CONTRAST}:1`).toEqual([]);
  });

  it('审计点名的六处次要文字仍消费 --faint，而不是各自硬编码浅灰', async () => {
    const [listsCss, layoutCss, tocCss, bitCardCss, overviewCss] = await Promise.all([
      read('src/styles/components/lists.css'),
      read('src/styles/components/layout.css'),
      read('src/styles/components/article-toc.css'),
      read('src/styles/components/bit-card.css'),
      read('src/styles/components/admin/overview.css')
    ]);

    // 这几处是 A11Y-01 实测 2.50:1 / 3.67:1 的每页必现文本：日期行、页脚、目录标题、
    // 上/下一篇标签、bits 日期、后台指标名。留一处硬编码就会在下次改 token 时漏掉。
    const consumers: [string, string, string][] = [
      [listsCss, '.meta-line', '文章日期行'],
      [layoutCss, '.site-footer', '页脚版权/备案'],
      [tocCss, '.article-toc__title', '文章目录标题'],
      [layoutCss, '.prev-next__label', '上/下一篇标签'],
      [bitCardCss, '.bit-meta', 'bits 日期行'],
      [overviewCss, '.admin-site-overview__label', '后台指标名']
    ];
    for (const [css, selector, label] of consumers) {
      expect(declaration(blockBody(css, selector), 'color'), `${label}（${selector}）应使用 --faint`).toBe(
        'var(--faint)'
      );
    }
    // 搜索框占位符同属 1.4.3 范围，也走 token。
    expect(blockBody(listsCss, '.entry-search-panel input::placeholder')).toBeTruthy();
    expect(
      declaration(blockBody(listsCss, '.entry-search-panel input::placeholder'), 'color')
    ).toBe('var(--faint)');
  });
});

describe('首页首屏内联的 token 快照', () => {
  it('--faint / --bg / --text / --muted / --border / --accent 与 global.css 逐条一致', async () => {
    const [globalCss, indexPage] = await Promise.all([read('src/styles/global.css'), read('src/pages/index.astro')]);
    const snapshotMatch = /String\.raw`([\s\S]*?)`\s*\]\s*\.join/.exec(indexPage);
    const snapshot = snapshotMatch?.[1];
    if (!snapshot) throw new Error('未能在 index.astro 定位 homeHeadCriticalCss 的 String.raw 快照');

    // 两份文件都按「亮色 :root → 暗色 → 窄屏暗色」重复定义同一组 token；顺序与取值都必须一致，
    // 否则首页（快照在 global.css 之后输出）会单独读出旧值。
    for (const token of ['--bg', '--text', '--muted', '--faint', '--border', '--accent'] as const) {
      const source = customPropertyValues(globalCss, token);
      expect(source.length, `global.css 里 ${token} 的重复定义档数异常`).toBe(3);
      expect(customPropertyValues(snapshot, token), `首页快照的 ${token} 与 global.css 漂移`).toEqual(source);
    }
  });
});

describe('A11Y-05 标签红改用主题 token', () => {
  it('.intro__tag-link 与 .bit-tag--normal 都用 var(--accent)，不再硬编码 #d34', async () => {
    const [homeCss, bitCardCss] = await Promise.all([
      read('src/styles/home.css'),
      read('src/styles/components/bit-card.css')
    ]);

    for (const [file, css] of [
      ['src/styles/home.css', homeCss],
      ['src/styles/components/bit-card.css', bitCardCss]
    ] as const) {
      // 只看声明：注释里保留「旧值 #d34」的来历说明，不算硬编码。
      expect(stripComments(css), `${file} 不应再有硬编码的标签红 #d34`).not.toMatch(/#d34/i);
    }
    expect(declaration(blockBody(homeCss, '.intro__tag-link'), 'color')).toBe('var(--accent)');
    expect(declaration(blockBody(bitCardCss, '.bit-tag--normal'), 'color')).toBe('var(--accent)');

    // 换了承载 token 之后，tag 文字的达标由 --accent 自己负责：两套主题都要 ≥ 4.5:1。
    for (const theme of await loadThemes()) {
      const accent = theme.colors['--accent'];
      if (!accent) throw new Error(`${theme.name} 缺少 --accent token`);
      for (const [surfaceToken, surface] of Object.entries(theme.surfaces)) {
        const ratio = contrastRatio(accent, surface);
        expect(ratio, `${theme.name} --accent on ${surfaceToken} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          TEXT_MIN_CONTRAST
        );
      }
    }
  });
});

describe('A11Y-03 主导航 landmark', () => {
  it('主导航包在 <nav aria-label="站点导航"> 里，<ul> 语义与后台面板挂钩都保留', async () => {
    const astro = await read('src/components/sidebar/SidebarPublicNav.astro');

    expect(astro.match(/<nav\b/g) ?? [], '需要一个 navigation landmark').toHaveLength(1);
    expect(astro).toMatch(/<nav class="sidebar-nav" aria-label="站点导航">/);
    // 列表语义要留在 <ul> 上：`<nav>` 只是地标容器。
    expect(astro).toMatch(/<nav[^>]*>\s*<ul class="nav sidebar-public-nav"/);
    // data-admin-nav-panel 必须仍在 <ul> 上：admin-sidebar-nav-mode.ts 用这个属性量高度、
    // dev CSS 用 `[data-admin-nav-panel] > li` 找行；挪到 <nav> 上会同时打断两处。
    expect(astro).toMatch(/<ul class="nav sidebar-public-nav" data-admin-nav-panel=/);
  });

  it('地标容器不生成盒子（display: contents），不改版式', async () => {
    const layoutCss = await read('src/styles/components/layout.css');
    expect(declaration(blockBody(layoutCss, '.sidebar-nav'), 'display')).toBe('contents');

    // 窄屏顶栏把 `.nav` 直接放进侧栏网格（第 2 行、横跨两列）；display:contents 是这条落位成立的前提，
    // 换成普通块盒子会让导航掉进自动网格单元。这里连同落位一起钉住。
    expect(layoutCss).toMatch(/:where\(body:not\(\.admin-page\)\) \.nav \{[^}]*grid-row: 2;/);
  });

  it('侧栏 complementary 地标带名字', async () => {
    const sidebar = await read('src/components/Sidebar.astro');
    expect(sidebar).toContain('<aside id="site-sidebar" class="sidebar" aria-label="站点侧栏">');
  });
});
