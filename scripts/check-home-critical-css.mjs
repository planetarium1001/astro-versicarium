#!/usr/bin/env node
/**
 * 首页 critical CSS 守护（FILES-02 + REUSE-04）。
 *
 * 快照已外移到 `src/styles/home-critical.css`：`src/pages/index.astro` 用 `?raw` 取回后
 * 仍然内联在 global.css 之后（`deferGlobalStyles={true}`）。它是一份「首屏真实生效样式」，
 * 与 src/styles 漂移就会出现只在首页复现的偏差。
 *
 * 旧版守护只比较 13 个断言点（:root token、壳层/侧栏/浮动列几何、窄屏顶栏），
 * 339 条声明里 96% 没有护栏。本脚本把它扩成集合断言：快照里的每条声明（`property: value`，
 * 空白归一）必须能在 `global.css ∪ layout.css` 找到同形声明；找不到的必须显式列入
 * `SNAPSHOT_ONLY_WHITELIST`，每条都写来源与理由。新增声明 → 要么改源样式，要么加白名单，
 * 不允许静默漂移。
 *
 * 集合断言只能抓「快照多写/写错」，抓不到「快照漏写」，所以旧版的单向检查继续保留：
 * 必须存在的首屏 token、必须删除的旧声明、窄屏顶栏逐条一致、窄屏导航去胶囊。
 *
 * 改完跑：node scripts/check-home-critical-css.mjs
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const CRITICAL_CSS = path.join(ROOT, 'src', 'styles', 'home-critical.css');
const GLOBAL_CSS = path.join(ROOT, 'src', 'styles', 'global.css');
const LAYOUT_CSS = path.join(ROOT, 'src', 'styles', 'components', 'layout.css');
const INDEX_PAGE = path.join(ROOT, 'src', 'pages', 'index.astro');

const read = (file) => readFileSync(file, 'utf8');

/**
 * 守护至少要覆盖的声明条数。快照外移前审计口径为 339 条（本解析器按 `;` 计数为 368，
 * 差额来自 @supports 归组与自定义属性写法），当前为 365 条（字体 role token 已改由页面生成）。
 * 低于该值说明快照被大面积删除，先确认是不是误删再下调。
 */
export const MIN_DECLARATIONS = 258;

/**
 * 快照独有声明白名单：这些声明在 `global.css ∪ layout.css` 里找不到同形声明，
 * 但首屏必须有（否则首页在 global.css 延迟加载期间会掉样式）。每条都写来源文件与理由；
 * 如果源样式改成同形声明或快照删除该声明，本守护会要求同步删除白名单条目。
 */
export const SNAPSHOT_ONLY_WHITELIST = [
  // 浮动列按钮尺寸：来自 article-toc.css 的浮动列几何，首屏浮动列常驻，缺了会先画成文档流里的裸按钮。
  {
    declaration: 'width: var(--rail-action-size)',
    reason: 'article-toc.css 的浮动列按钮尺寸，走 :root --rail-action-size；首屏浮动列常驻'
  },
  {
    declaration: 'height: var(--rail-action-size)',
    reason: 'article-toc.css 的浮动列按钮尺寸，走 :root --rail-action-size；首屏浮动列常驻'
  },

  // 首页列表（lists.css / home.css）：首页首屏就是条目列表，global.css 里的 @import 链不在集合比较范围内。
  { declaration: 'gap: 0', reason: 'lists.css 首页列表行距由条目 padding 提供，gap 必须为 0' },
  { declaration: 'margin-top: 16px', reason: 'home.css / lists.css 首屏列表与导语之间的间距' },
  { declaration: 'padding: 18px 0', reason: 'lists.css 列表条目的上下行距（= 正文边距的 2 倍）' },
  { declaration: 'color: inherit', reason: 'lists.css 整行可点条目继承文字色，避免链接默认色' },
  { declaration: 'border-radius: 14px', reason: 'lists.css 行卡片的圆角，悬停背景需要' },
  { declaration: 'padding: var(--card-pad)', reason: 'lists.css 行卡片的内边距 token' },
  { declaration: 'gap: 16px', reason: 'lists.css 条目行内标题与日期列的间距' },
  { declaration: 'height: 24px', reason: 'lists.css 分类/版本胶囊高度（与 --entry-pill-height 同档）' },
  { declaration: 'flex-shrink: 0', reason: 'lists.css 胶囊不随标题收缩' },

  // 行标题对齐公式（lists.css；契约见 tests/entry-title-alignment.test.ts）。
  { declaration: '--entry-title-font-size: 18px', reason: 'lists.css 首页行标题字号档位' },
  { declaration: '--entry-title-line-height: 1.75', reason: 'lists.css 行标题行高，参与胶囊对齐公式' },
  { declaration: '--entry-title-gap: 10px', reason: 'lists.css 标题与胶囊之间的间隙' },
  { declaration: '--entry-pill-height: 24px', reason: 'lists.css 胶囊高度，参与顶部偏移公式' },
  { declaration: 'flex: 0 0 var(--entry-title-gap, 10px)', reason: 'lists.css 标题间隙占位（首屏带 fallback 防变量未就绪）' },
  { declaration: 'width: var(--entry-title-gap, 10px)', reason: 'lists.css 标题间隙占位（首屏带 fallback 防变量未就绪）' },
  { declaration: 'white-space: pre', reason: 'lists.css 标题冒号保留空白，避免冒号错位' },
  { declaration: 'height: var(--entry-pill-height)', reason: 'lists.css 胶囊高度，与行标题第一行对齐' },
  {
    declaration: 'margin-top: calc( (var(--entry-title-font-size) * var(--entry-title-line-height) - var(--entry-pill-height)) / 2 )',
    reason: 'lists.css 胶囊顶部偏移公式：行盒高度减胶囊高度的一半（见 entry-title-alignment 契约）'
  },
  { declaration: 'font-size: 18px', reason: 'lists.css 首页条目标题字号' },
  { declaration: 'font-weight: 600', reason: 'lists.css 首页条目标题字重' },
  { declaration: 'margin: 10px 0 0', reason: 'lists.css 摘要与标题之间的间距' },
  { declaration: 'color: #666', reason: 'lists.css 摘要次要文字色（历史值，暂无对应 token）' },
  { declaration: 'line-height: 1.6', reason: 'lists.css 摘要行高，三行截断的行距基准' },
  { declaration: 'display: -webkit-box', reason: 'lists.css 摘要三行截断（-webkit-line-clamp 前缀族）' },
  { declaration: '-webkit-box-orient: vertical', reason: 'lists.css 摘要三行截断（-webkit-line-clamp 前缀族）' },
  { declaration: '-webkit-line-clamp: 3', reason: 'lists.css 摘要最多三行' },
  { declaration: 'line-clamp: 3', reason: 'lists.css 摘要最多三行（标准属性）' },

  // 元信息行点距（lists.css；契约见 tests/article-date-separator.test.ts）。
  { declaration: '--meta-line-sep-gap: 0.6em', reason: 'lists.css 元信息点距 token' },
  { declaration: '--meta-line-tag-gap: 0.65em', reason: 'lists.css tags 组内的胶囊间距 token' },
  { declaration: 'margin-top: 10px', reason: 'lists.css 元信息行与摘要之间的间距' },
  { declaration: 'margin-bottom: 12px', reason: 'lists.css 元信息行与下一条目之间的间距' },
  { declaration: 'gap: var(--meta-line-tag-gap)', reason: 'lists.css tags 组内胶囊间距' },
  { declaration: 'margin: 0 var(--meta-line-sep-gap)', reason: 'lists.css 独立日期分隔点的左右外边距' },
  { declaration: 'content: "·"', reason: 'lists.css 元信息分隔点内容' },
  { declaration: 'margin-left: var(--meta-line-sep-gap)', reason: 'lists.css tags 组前分隔点的左侧间距' },
  { declaration: 'margin-right: 0', reason: 'lists.css tags 组前分隔点不再叠加 flex gap' },
  { declaration: 'margin-top: 12px', reason: 'lists.css 条目内元信息行的上间距' },
  { declaration: 'margin-bottom: 8px', reason: 'lists.css 条目内元信息行的下间距' },

  // 窄屏列表条目：lists.css 的 900px 档行距。
  { declaration: 'padding: 16px 0', reason: 'lists.css 窄屏列表条目的上下行距' }
];

/** 选择器/值里的空白归一：`calc( a  + b )` 与换行写法都收敛成单空格。 */
export const normalizeValue = (value) => value.replace(/\s+/g, ' ').trim();

export const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** 容器型 at-rule：规则体里还能再套规则；其余 at-rule 不参与声明比较。 */
const CONTAINER_AT_RULE = /^@(?:media|supports|layer|container|scope)\b/;

/** 按 `;` 切声明，忽略括号内的分号（data URL、函数参数里的 `;` 不会误切）。 */
const splitDeclarations = (body) => {
  const chunks = [];
  let current = '';
  let parens = 0;
  for (const char of body) {
    if (char === '(') parens += 1;
    else if (char === ')') parens -= 1;
    if (char === ';' && parens === 0) {
      chunks.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
};

/**
 * 解析样式表里全部声明，保留选择器与所在 at-rule 链。
 * 声明形如 `{ property, value, selector, atRules }`，value 已做空白归一。
 */
export const parseDeclarations = (css) => {
  const declarations = [];
  const walk = (text, atRules) => {
    let cursor = 0;
    while (cursor < text.length) {
      const brace = text.indexOf('{', cursor);
      if (brace === -1) break;
      // 前导可能有 `@import ...;` 之类的无块 at-rule，从最后一个分号之后取选择器。
      const semicolon = text.lastIndexOf(';', brace);
      const preludeStart = semicolon >= cursor ? semicolon + 1 : cursor;
      const selector = normalizeValue(text.slice(preludeStart, brace));
      let depth = 0;
      let end = brace;
      for (; end < text.length; end += 1) {
        if (text[end] === '{') depth += 1;
        else if (text[end] === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const body = text.slice(brace + 1, end);
      if (CONTAINER_AT_RULE.test(selector)) {
        walk(body, [...atRules, selector]);
      } else {
        for (const chunk of splitDeclarations(body)) {
          const separator = chunk.indexOf(':');
          if (separator === -1) continue;
          const property = chunk.slice(0, separator).trim();
          const value = normalizeValue(chunk.slice(separator + 1));
          if (property && value) declarations.push({ selector, property, value, atRules });
        }
      }
      cursor = end + 1;
    }
  };
  walk(stripComments(css), []);
  return declarations;
};

/** 声明身份：只比较 `property: value`，选择器与所在 at-rule 不参与（与 REUSE-04 口径一致）。 */
export const declarationKey = ({ property, value }) => `${property}: ${value}`;

/**
 * 历史别名：快照写 `--pad-x: 29px`，global.css 的 `--pad-x` 是 `var(--public-content-padding-inline)`，
 * 真值是后者。旧版守护显式做过这层映射，集合断言继续保留。
 */
export const ALIASED_DECLARATIONS = {
  '--pad-x': (value) => `--public-content-padding-inline: ${value}`
};

/** 源样式（global.css ∪ layout.css）的声明身份集合。 */
export const sourceDeclarationKeys = (...sources) =>
  new Set(sources.flatMap((css) => parseDeclarations(css)).map(declarationKey));

/** 快照声明能否在源样式里找到同形声明（含 `--pad-x` 历史别名）。 */
export const isDeclarationCovered = (criticalDeclaration, sourceKeys) => {
  if (sourceKeys.has(declarationKey(criticalDeclaration))) return true;
  const alias = ALIASED_DECLARATIONS[criticalDeclaration.property];
  return Boolean(alias && sourceKeys.has(alias(criticalDeclaration.value)));
};

/**
 * 取某个选择器的规则体（第一条）。必须带 `m` 且允许前导空白：媒体查询内的规则是缩进的。
 */
const blockBody = (css, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)[ \\t]*${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(stripComments(css));
  return match ? match[1] : null;
};

const declaration = (block, property) => {
  if (!block) return null;
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|;)\\s*${escaped}\\s*:([^;]+)`, 'm').exec(block);
  return match ? normalizeValue(match[1]) : null;
};

/** 取媒体查询的块体（支持多个同名块，返回第一段，供 @supports 内层查找）。 */
const findMediaBlock = (css, query) => {
  const start = css.indexOf(query);
  if (start === -1) return null;
  let depth = 0;
  let index = css.indexOf('{', start);
  if (index === -1) return null;
  const bodyStart = index + 1;
  for (; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1;
    else if (css[index] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(bodyStart, index);
    }
  }
  return null;
};

/** 合并全文件里同名 @media 块的块体：layout.css 的窄屏档拆成多段。 */
const mergeMediaBlocks = (css, query) => {
  const merged = [];
  let cursor = 0;
  for (;;) {
    const start = css.indexOf(query, cursor);
    if (start === -1) return merged.join('\n');
    const bodyStart = css.indexOf('{', start);
    if (bodyStart === -1) return merged.join('\n');
    let depth = 0;
    let index = bodyStart;
    for (; index < css.length; index += 1) {
      if (css[index] === '{') depth += 1;
      else if (css[index] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    merged.push(css.slice(bodyStart + 1, index));
    cursor = index;
  }
};

/** 取媒体块内某选择器的全部声明，同名规则拆在多处时合并。 */
const mediaSelectorDeclarations = (block, selector) => {
  if (!block) return null;
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|\\n)[ \\t]*${escaped}\\s*\\{([^}]*)\\}`, 'g');
  const merged = {};
  let found = false;
  let match;
  while ((match = pattern.exec(block))) {
    found = true;
    splitDeclarations(stripComments(match[1])).forEach((entry) => {
      const index = entry.indexOf(':');
      if (index === -1) return;
      merged[entry.slice(0, index).trim()] = normalizeValue(entry.slice(index + 1));
    });
  }
  return found ? merged : null;
};

/**
 * 纯分析入口：不读文件，便于 tests/home-critical-css.test.ts 做正向/负向用例。
 * 返回 { problems, stats }；problems 为空表示通过。
 */
export const analyzeHomeCriticalCss = ({ criticalCss, globalCss, layoutCss, indexSource }) => {
  const problems = [];
  const criticalDeclarations = parseDeclarations(criticalCss);
  const sourceKeys = sourceDeclarationKeys(globalCss, layoutCss);
  const criticalKeys = new Set(criticalDeclarations.map(declarationKey));
  const whitelistKeys = new Set(SNAPSHOT_ONLY_WHITELIST.map((entry) => entry.declaration));

  // 1) 集合断言：快照声明集 ⊆ global.css ∪ layout.css（找不到的走白名单）。
  const snapshotOnly = new Set();
  let matchedOccurrences = 0;
  for (const criticalDeclaration of criticalDeclarations) {
    const key = declarationKey(criticalDeclaration);
    if (isDeclarationCovered(criticalDeclaration, sourceKeys)) {
      matchedOccurrences += 1;
      continue;
    }
    snapshotOnly.add(key);
    if (!whitelistKeys.has(key)) {
      problems.push(
        `快照独有声明未列入白名单：${key}（选择器 ${criticalDeclaration.selector}）。` +
          '请同步 src/styles 的真实样式，或在 SNAPSHOT_ONLY_WHITELIST 里加条目并写明理由。'
      );
    }
  }

  // 2) 白名单与真实差集必须一一对应：既不能有失效条目，也不能有重复/空理由条目。
  const whitelistSeen = new Set();
  for (const entry of SNAPSHOT_ONLY_WHITELIST) {
    if (whitelistSeen.has(entry.declaration)) {
      problems.push(`白名单重复条目：${entry.declaration}`);
    }
    whitelistSeen.add(entry.declaration);
    if (!entry.reason || !entry.reason.trim()) {
      problems.push(`白名单条目缺少理由：${entry.declaration}`);
    }
    if (!criticalKeys.has(entry.declaration)) {
      problems.push(`白名单条目已不在快照里：${entry.declaration}，请删除该条目。`);
    } else if (!snapshotOnly.has(entry.declaration)) {
      problems.push(
        `白名单条目已不必要：${entry.declaration} —— 已能在 global.css/layout.css 找到同形声明，请删除该条目。`
      );
    }
  }
  for (const key of snapshotOnly) {
    if (!whitelistKeys.has(key)) problems.push(`快照独有声明未列入白名单：${key}`);
  }

  if (criticalDeclarations.length < MIN_DECLARATIONS) {
    problems.push(
      `快照只剩 ${criticalDeclarations.length} 条声明（< ${MIN_DECLARATIONS}），疑似被大面积删除；` +
        '若是有意精简，请同步下调 MIN_DECLARATIONS 并在本文件写明理由。'
    );
  }

  // 3) 页面接线：必须用 ?raw 取回并照旧内联，不允许改成外部 link。
  const rawImport = /import\s+(\w+)\s+from\s+'\.\.\/styles\/home-critical\.css\?raw'/.exec(indexSource);
  if (!rawImport) {
    problems.push("src/pages/index.astro 必须以 `import <name> from '../styles/home-critical.css?raw'` 取回快照");
  }
  if (!/is:inline set:html=\{homeHeadCriticalCss\}/.test(indexSource)) {
    problems.push('src/pages/index.astro 必须把 homeHeadCriticalCss 内联进 <style slot="head" is:inline set:html>');
  }
  if (!indexSource.includes('deferGlobalStyles={true}')) {
    problems.push('src/pages/index.astro 的 BaseLayout 必须保持 deferGlobalStyles={true}（关键 CSS 内联的前提）');
  }
  if (/<link[^>]*home-critical\.css/.test(indexSource)) {
    problems.push('src/pages/index.astro 不允许把 home-critical.css 改成外部 <link>');
  }
  for (const role of ['readable', 'copy', 'brand']) {
    if (!indexSource.includes(`--font-${role}: \${homeCriticalFontStacks.${role}}`)) {
      problems.push(`src/pages/index.astro 缺少字体 role token 生成：--font-${role}`);
    }
  }
  const indexLineCount = indexSource.split('\n').length - 1;
  if (indexLineCount > 150) {
    problems.push(`src/pages/index.astro 有 ${indexLineCount} 行（> 150），critical CSS 外移后应保持精简`);
  }

  // 4) 必须删除的历史声明：两边都不能复活。
  const desktopCritical = criticalCss.split('@media')[0];
  const globalRoot = blockBody(globalCss, ':root');
  const criticalRoot = blockBody(desktopCritical, ':root');
  const layoutRoot = blockBody(layoutCss, ':root');
  const assertRemoved = (label, criticalValue, sourceValue) => {
    if (criticalValue !== null) problems.push(`快照仍保留应删除的 ${label}：${criticalValue}`);
    if (sourceValue !== null) problems.push(`src/styles 仍保留应删除的 ${label}：${sourceValue}`);
  };
  assertRemoved(':root --max', declaration(criticalRoot, '--max'), declaration(globalRoot, '--max'));
  assertRemoved(
    ':root --layout-shell-max-inline-size',
    declaration(criticalRoot, '--layout-shell-max-inline-size'),
    declaration(globalRoot, '--layout-shell-max-inline-size') ??
      declaration(layoutRoot, '--layout-shell-max-inline-size')
  );
  assertRemoved(
    '.shell max-width（快照/global.css）',
    declaration(blockBody(desktopCritical, '.shell'), 'max-width'),
    declaration(blockBody(layoutCss, '.shell'), 'max-width')
  );

  // 5) 首屏必须自带的 token：global.css 延迟加载时缺了会取不到值。
  ['--header-gap', '--quote-pad', '--public-content-padding-inline', '--article-readable-inline-size'].forEach(
    (token) => {
      if (declaration(criticalRoot, token) === null) {
        problems.push(`快照缺少首屏需要的 :root ${token}`);
      }
    }
  );

  // 6) 旧版 13 个断言点里的壳层/侧栏/浮动列几何：集合断言抓不到「漏写」，继续逐条比。
  const compare = (label, criticalValue, sourceValue, sourceFile) => {
    if (criticalValue === null) {
      problems.push(`快照缺少 ${label}`);
      return;
    }
    if (sourceValue === null) {
      problems.push(`${sourceFile} 中缺少可对比的 ${label}`);
      return;
    }
    if (criticalValue !== sourceValue) {
      problems.push(`${label} 漂移：首页快照 = "${criticalValue}"，${sourceFile} = "${sourceValue}"`);
    }
  };
  compare(
    '.shell grid-template-columns',
    declaration(blockBody(desktopCritical, '.shell'), 'grid-template-columns'),
    declaration(blockBody(layoutCss, '.shell'), 'grid-template-columns'),
    path.relative(ROOT, LAYOUT_CSS)
  );
  ['background', 'margin'].forEach((property) => {
    compare(
      `.divider ${property}`,
      declaration(blockBody(desktopCritical, '.divider'), property),
      declaration(blockBody(layoutCss, '.divider'), property),
      path.relative(ROOT, LAYOUT_CSS)
    );
  });
  ['padding', 'gap'].forEach((property) => {
    compare(
      `.sidebar ${property}`,
      declaration(blockBody(desktopCritical, '.sidebar'), property),
      declaration(blockBody(layoutCss, '.sidebar'), property),
      path.relative(ROOT, LAYOUT_CSS)
    );
  });
  [
    ['.sidebar__title', 'font-size'],
    ['.sidebar__quote', 'max-width'],
    ['.sidebar__quote', 'font-size'],
    ['.content__inner', 'margin-inline']
  ].forEach(([selector, property]) => {
    compare(
      `${selector} ${property}`,
      declaration(blockBody(desktopCritical, selector), property),
      declaration(blockBody(layoutCss, selector), property),
      path.relative(ROOT, LAYOUT_CSS)
    );
  });
  ['position', 'right', 'bottom', 'display', 'z-index'].forEach((property) => {
    compare(
      `.float-stack ${property}`,
      declaration(blockBody(desktopCritical, '.float-stack'), property),
      declaration(blockBody(layoutCss, '.float-stack'), property),
      path.relative(ROOT, LAYOUT_CSS)
    );
  });

  // 7) 窄屏导航两档尺寸必须与 layout.css 的断点逐字一致。
  const MOBILE_NAV_TIERS = [
    { query: '@media (max-width: 640px)', gap: '8px 8px', padding: '6px 7px', fontSize: '15px' },
    { query: '@media (max-width: 360px)', gap: '8px 6px', padding: '6px 6px', fontSize: '14px' }
  ];
  MOBILE_NAV_TIERS.forEach(({ query, gap, padding, fontSize }) => {
    const criticalBlock = findMediaBlock(criticalCss, query);
    if (!criticalBlock) {
      problems.push(`首页快照缺少 ${query} 档（layout.css 有对应档，会导致首页与其他页面不一致）`);
      return;
    }
    const navBlock = blockBody(criticalBlock, '.nav');
    const navLinkBlock = blockBody(criticalBlock, '.nav a');
    compare(`${query} .nav gap`, declaration(navBlock, 'gap'), gap, path.relative(ROOT, LAYOUT_CSS));
    compare(`${query} .nav a padding`, declaration(navLinkBlock, 'padding'), padding, path.relative(ROOT, LAYOUT_CSS));
    compare(
      `${query} .nav a font-size`,
      declaration(navLinkBlock, 'font-size'),
      fontSize,
      path.relative(ROOT, LAYOUT_CSS)
    );
  });

  // 8) 窄屏顶栏（侧栏/标题/导航/动作图标）必须与 layout.css 的窄屏档逐条一致。
  const MOBILE_QUERY = '@media (max-width: 900px)';
  const MOBILE_HEADER_SELECTORS = [
    ['.sidebar', ':where(body:not(.admin-page)) .sidebar'],
    ['.sidebar__title', ':where(body:not(.admin-page)) .sidebar__title'],
    ['.nav', ':where(body:not(.admin-page)) .nav'],
    ['.nav a', ':where(body:not(.admin-page)) .nav a'],
    ['.sidebar-actions', ':where(body:not(.admin-page)) .sidebar-actions']
  ];
  const criticalMobile = mergeMediaBlocks(criticalCss, MOBILE_QUERY);
  const layoutMobile = mergeMediaBlocks(layoutCss, MOBILE_QUERY);
  if (!criticalMobile || !layoutMobile) {
    problems.push(`快照或 layout.css 缺少 ${MOBILE_QUERY} 档，无法比较窄屏顶栏`);
  } else {
    MOBILE_HEADER_SELECTORS.forEach(([criticalSelector, sourceSelector]) => {
      const source = mediaSelectorDeclarations(layoutMobile, sourceSelector);
      if (!source) return;
      const criticalValues = mediaSelectorDeclarations(criticalMobile, criticalSelector);
      Object.entries(source).forEach(([property, value]) => {
        if (!criticalValues || !(property in criticalValues)) {
          problems.push(`快照缺少 ${MOBILE_QUERY} ${criticalSelector} 的 ${property}（layout.css = "${value}"）`);
          return;
        }
        if (criticalValues[property] !== value) {
          problems.push(
            `${MOBILE_QUERY} ${criticalSelector} ${property} 漂移：首页快照 = "${criticalValues[property]}"，` +
              `layout.css = "${value}"`
          );
        }
      });
    });
  }

  // 9) 窄屏导航去胶囊：单向比较查不出「快照多出的旧声明」，显式断言删除。
  const criticalMobileNavLink = mediaSelectorDeclarations(criticalMobile, '.nav a');
  ['border-radius', 'transform-origin'].forEach((property) => {
    if (criticalMobileNavLink && property in criticalMobileNavLink) {
      problems.push(`${MOBILE_QUERY} .nav a 快照仍保留应删除的 ${property}：${criticalMobileNavLink[property]}`);
    }
  });
  if (mediaSelectorDeclarations(criticalMobile, '.nav a[aria-current="page"]')) {
    problems.push(`${MOBILE_QUERY} 首页快照仍保留 .nav a[aria-current="page"] 覆盖，应删除并沿用 layout.css 的基础档`);
  }

  // 10) 页脚贴底依赖内容区底部不留内边距：快照漏了这条，首页页脚会比其它页面高出一截。
  compare(
    '.content padding-bottom',
    mediaSelectorDeclarations(criticalCss, '.content')?.['padding-bottom'] ?? null,
    mediaSelectorDeclarations(layoutCss, '.content')?.['padding-bottom'] ?? null,
    path.relative(ROOT, LAYOUT_CSS)
  );

  // 11) 首页快照永远不是后台页：混入 .admin- 规则说明快照被后台样式污染。
  if (/\.admin-/.test(stripComments(criticalCss))) {
    problems.push('首页快照不得包含 .admin- 规则（首屏永远不是后台页）');
  }

  return {
    problems,
    stats: {
      declarations: criticalDeclarations.length,
      uniqueDeclarations: criticalKeys.size,
      matchedOccurrences,
      matchedUnique: criticalKeys.size - snapshotOnly.size,
      snapshotOnly: snapshotOnly.size,
      whitelisted: SNAPSHOT_ONLY_WHITELIST.length
    }
  };
};

const main = () => {
  const { problems, stats } = analyzeHomeCriticalCss({
    criticalCss: read(CRITICAL_CSS),
    globalCss: read(GLOBAL_CSS),
    layoutCss: read(LAYOUT_CSS),
    indexSource: read(INDEX_PAGE)
  });

  if (problems.length > 0) {
    console.error('[check:home-critical-css] 首页首屏 critical CSS 与 src/styles 不一致：');
    problems.forEach((problem) => console.error(`  - ${problem}`));
    console.error('\n请同步 src/styles/home-critical.css 与源样式后重试。');
    process.exit(1);
  }

  console.log(
    `[check:home-critical-css] OK（${stats.declarations} 条声明 / ${stats.uniqueDeclarations} 条唯一：` +
      `${stats.matchedUnique} 条与 global.css/layout.css 同形，${stats.snapshotOnly} 条快照独有已白名单）`
  );
};

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) main();
