#!/usr/bin/env node
/**
 * check-touch-targets：校验构建产物里交互元素的最终生效触控尺寸。
 * 取值受 CSS 规则顺序与同特异性覆盖影响，源文件声明不可信，必须解析 dist 产物。
 * 用法：`SITE_URL=... npm run build && node ./scripts/check-touch-targets.mjs`
 */

import { existsSync } from 'node:fs';
import { readFile, mkdtemp, cp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {
  collectDistStyleSources,
  collectOrderedDeclarations,
  normalizePseudoSelector,
  parsePx,
  toSelectorTable
} from './css-sources.mjs';

const ROOT = process.cwd();
const MIN_TAP_PX = 44;
// 后台控制台只在 DEV 下渲染，admin 样式**不进产物**（`dist` 里没有 `.admin-content-*` 规则），
// 所以后台上限只能从源样式按真实加载顺序解析；阈值取 WCAG 2.5.8（AA）的 24×24，
// 并对最高频的行内控件（置顶开关）单独要求 44（ac-29）。
const ADMIN_MIN_TAP_PX = 24;

// 有 hitOverlay 的目标视觉尺寸可以更小，有效热区以覆盖层为准。
const TARGETS = [
  { selector: '.pagination__link', property: 'min-height', note: '前端分页控件' },
  {
    selector: '.float-stack__button',
    property: 'width',
    note: '右下角浮动操作列（视觉 34px，与侧栏图标按钮统一，热区由覆盖层提供）',
    hitOverlay: { selector: '.float-stack__button::before', property: 'width' }
  },
  {
    selector: '.float-stack__button',
    property: 'height',
    note: '右下角浮动操作列（视觉 34px，与侧栏图标按钮统一，热区由覆盖层提供）',
    hitOverlay: { selector: '.float-stack__button::before', property: 'height' }
  },
  {
    selector: '.scope-pills__item',
    property: 'height',
    note: '一级胶囊（/archive/ 作用域 + /bits/ 年份，视觉 28px）',
    hitOverlay: { selector: '.scope-pills__item::after', property: 'height' }
  },
  {
    selector: '.entry-tag-option',
    property: 'min-height',
    note: 'tag dialog 选项（视觉 28px）',
    hitOverlay: { selector: '.entry-tag-option::before', property: 'height' }
  },
  {
    selector: '.entry-tag-chip__remove',
    property: 'height',
    note: '已选标签移除按钮（视觉 13px ×，热区由 ::after 覆盖层撑到 44px 高；宽度刻意留在胶囊内）',
    hitOverlay: { selector: '.entry-tag-chip__remove::after', property: 'height' }
  },
  {
    selector: '.bits-search-results__clear',
    property: 'min-height',
    note: 'bits「重置筛选」'
  },
  {
    selector: '.project-dialog__close',
    property: 'width',
    note: '弹窗关闭（视觉 32px，热区由 ::before 提供）',
    hitOverlay: { selector: '.project-dialog__close::before', property: 'width' }
  },
  {
    selector: '.project-dialog__close',
    property: 'height',
    note: '弹窗关闭（视觉 32px，热区由 ::before 提供）',
    hitOverlay: { selector: '.project-dialog__close::before', property: 'height' }
  }
];

/**
 * 后台 `.admin-content-*` 交互目标的源样式清单（ac-38）。
 *
 * `check:touch-targets` 改前对后台零命中：admin 样式只在 DEV 页面加载、不进 `dist`，
 * 产物里根本找不到这些选择器。这里按页面真实的样式加载顺序读源文件（`index.astro`：
 * shell.css 先、content/index.css 后），用同一套「声明 → 生效值」口径判尺寸。
 *
 * 尺寸口径：
 * - 直接声明 `inline-size` / `block-size` / `min-height` 等；或
 * - `::before` 覆盖层用负 `inset-inline` / `inset-block` 撑开（有效热区 = 视觉盒 + 2×偏移量）。
 * `exception` 是**显式**的允许项，必须写清理由，输出里会打印出来（不允许静默放过）。
 */
const ADMIN_TARGETS = [
  {
    selector: '.admin-content-pin-toggle',
    axis: 'inline',
    base: 'inline-size',
    note: '列表行内置顶开关（视觉 24px，热区由 ::before 覆盖层撑开）',
    overlay: { selector: '.admin-content-pin-toggle:before', inset: 'inset-inline' },
    min: MIN_TAP_PX
  },
  {
    selector: '.admin-content-pin-toggle',
    axis: 'block',
    base: 'block-size',
    note: '列表行内置顶开关（垂直方向）',
    overlay: { selector: '.admin-content-pin-toggle:before', inset: 'inset-block' },
    min: MIN_TAP_PX,
    exception: '行高 40px 是 ac-11 的硬约束；垂直热区刻意等于行高，避免与相邻行同名控件重叠误点（design.md §4）'
  },
  {
    selector: '.admin-content-filter-trigger',
    property: 'min-height',
    note: '筛选下拉触发器'
  },
  {
    selector: '.admin-content-bulk-trigger',
    property: 'min-height',
    note: '批量操作触发器'
  },
  {
    selector: '.admin-content-order-grip',
    axis: 'block',
    base: 'block-size',
    note: '排序拖拽把手（垂直）'
  },
  {
    selector: '.admin-content-order-grip',
    axis: 'inline',
    base: 'inline-size',
    note: '排序拖拽把手（水平）',
    exception: '拖拽把手不是点按目标；WCAG 2.5.8 对拖拽操作有豁免，窄闸门换来 40px 行内不挤压标题列'
  },
  // 修改信息弹窗的小图标按钮：视觉 16px，命中覆盖层 24px（coarse 44px 由 @media 提供）。
  {
    selector: '.admin-editor-frontmatter__hint-trigger::before',
    property: 'min-height',
    note: '弹窗字段帮助按钮命中覆盖层（垂直，视觉 16px）'
  },
  {
    selector: '.admin-editor-frontmatter__hint-trigger::before',
    property: 'min-width',
    note: '弹窗字段帮助按钮命中覆盖层（水平，视觉 16px）'
  },
  // 资源页：共享原语与行内控件，视觉 < 24px 的由覆盖层撑到 44px。
  {
    selector: '.admin-tree__toggle',
    axis: 'block',
    base: 'height',
    note: '资源树展开/收起（视觉 24px，覆盖层 10px）',
    overlay: { selector: '.admin-tree__toggle::before', inset: 'inset-block' }
  },
  {
    selector: '.admin-tree__toggle',
    axis: 'inline',
    base: 'width',
    note: '资源树展开/收起（水平，覆盖层 10px）',
    overlay: { selector: '.admin-tree__toggle::before', inset: 'inset-inline' }
  },
  {
    selector: '.admin-toolbar__segmented-item',
    axis: 'block',
    base: 'min-height',
    note: '资源页类型/视图分段项（视觉 26px，覆盖层 9px）',
    overlay: { selector: '.admin-toolbar__segmented-item::after', inset: 'inset-block' }
  },
  {
    selector: '.admin-tree__node',
    property: 'min-height',
    note: '资源树行（40px 行高）'
  },
  {
    selector: '.resources-row__open',
    axis: 'block',
    base: 'min-height',
    note: '资源列表行「详情」（视觉 24px，覆盖层 10px）',
    overlay: { selector: '.resources-row__open::before', inset: 'inset-block' }
  },
  {
    selector: '.resources-card__select-wrap',
    property: 'width',
    note: '资源卡片选择框命中盒'
  },
  {
    selector: '.resources-card__select-wrap',
    property: 'height',
    note: '资源卡片选择框命中盒'
  },
  {
    selector: '.admin-modal__close',
    axis: 'block',
    base: 'height',
    note: '资源页弹窗关闭按钮（视觉 30px，覆盖层 7px）',
    overlay: { selector: '.admin-modal__close::before', inset: 'inset-block' }
  },
  {
    selector: '.admin-modal__close',
    axis: 'inline',
    base: 'width',
    note: '资源页弹窗关闭按钮（水平，覆盖层 7px）',
    overlay: { selector: '.admin-modal__close::before', inset: 'inset-inline' }
  },
  // 修改信息弹窗的其它小图标目标（视觉 17/22px，覆盖层撑到 25/24px；coarse 由 @media 提供）。
  {
    selector: '.admin-frontmatter-tags-input__remove',
    axis: 'block',
    base: 'height',
    note: '标签移除按钮（视觉 17px，覆盖层 4px）',
    overlay: { selector: '.admin-frontmatter-tags-input__remove::before', inset: 'inset-block' }
  },
  {
    selector: '.admin-frontmatter-tags-input__remove',
    axis: 'inline',
    base: 'width',
    note: '标签移除按钮（水平，覆盖层 4px）',
    overlay: { selector: '.admin-frontmatter-tags-input__remove::before', inset: 'inset-inline' }
  },
  {
    selector: '.admin-combobox__toggle',
    axis: 'block',
    base: 'height',
    note: '下拉切换按钮（视觉 22px，覆盖层 1px）',
    overlay: { selector: '.admin-combobox__toggle::before', inset: 'inset-block' }
  },
  {
    selector: '.admin-combobox__toggle',
    axis: 'inline',
    base: 'width',
    note: '下拉切换按钮（水平，覆盖层 1px）',
    overlay: { selector: '.admin-combobox__toggle::before', inset: 'inset-inline' }
  }
];

// 后台内容的样式加载顺序（与 index.astro 的 stylesHref 一致）。
const ADMIN_STYLE_ENTRY = 'src/styles/components/admin/content/index.css';
const ADMIN_SHELL = 'src/styles/components/admin/shell.css';

// 解析 var() 链（--float-button-size → var(--tap-min-h) → 44px）。
// 不做这一步会把 `width: var(--float-button-size)` 误判为不可解析。
const resolveValue = (value, variables, depth = 0) => {
  const trimmed = value.replace(/\s*!important\s*$/, '').trim();
  if (depth > 8 || !trimmed.includes('var(')) return trimmed;
  return trimmed.replace(/var\((--[\w-]+)(?:\s*,\s*([^)]*))?\)/g, (_all, name, fallback) => {
    const next = variables.get(name) ?? fallback ?? '';
    return resolveValue(String(next), variables, depth + 1);
  });
};

// 按 @import 顺序递归展开后台样式的真实加载顺序（shell.css 先，index.css 的 @import 依次展开）。
const collectAdminStyleSources = async (root) => {
  const sources = [];
  const visited = new Set();
  const push = async (relativePath, baseDir = '.') => {
    const normalized = path.posix.normalize(path.posix.join(baseDir, relativePath));
    if (visited.has(normalized)) return null;
    const full = path.join(root, normalized);
    if (!existsSync(full)) return null;
    visited.add(normalized);
    const css = await readFile(full, 'utf8');
    sources.push({ label: normalized, css });
    const nextBase = path.posix.dirname(normalized);
    for (const match of css.matchAll(/@import\s+"([^"]+)";/g)) {
      await push(match[1], nextBase);
    }
    return css;
  };

  await push(ADMIN_SHELL);
  await push(ADMIN_STYLE_ENTRY);
  // 资源页在 dev 下额外加载 resources.css（shell.css 之后），与 index.astro 的 stylesHref 同序。
  await push('src/styles/components/admin/resources.css');
  return sources;
};

/**
 * 去掉 `@media` 块：后台段的断言目标是**基础态**尺寸。
 * 媒体查询里的粗指针规则（`@media (pointer: coarse)` 把把手放到 44px）若被当成生效值，
 * 会掩盖基础态的 24/28px，闸门就变成「永远通过」。
 */
const stripAtRuleBlocks = (css) => {
  let output = '';
  let index = 0;
  for (;;) {
    const at = css.indexOf('@media', index);
    if (at === -1) {
      output += css.slice(index);
      return output;
    }
    output += css.slice(index, at);
    let cursor = css.indexOf('{', at);
    if (cursor === -1) return output;
    cursor += 1;
    let level = 1;
    while (cursor < css.length && level > 0) {
      if (css[cursor] === '{') level += 1;
      else if (css[cursor] === '}') level -= 1;
      cursor += 1;
    }
    index = cursor;
  }
};

// 负偏移量 → 视觉盒两侧各外扩多少（`inset-block: -8px` → 8）。
const parseInsetOffset = (value) => {
  const tokens = value.trim().split(/\s+/);
  const first = tokens[0] ?? '';
  const negative = /^-\d+(\.\d+)?px$/.test(first) ? Number.parseFloat(first) : null;
  return negative === null ? null : Math.abs(negative);
};

const checkAdminTargets = async (root = ROOT) => {
  const sources = await collectAdminStyleSources(root);
  if (sources.length === 0) return { lines: [], problems: [] };

  // 注释必须先剥掉：`collectOrderedDeclarations` 不做注释处理，紧贴规则前的块注释
  // 会被并进选择器文本（产物 CSS 已无注释，所以只有源样式这条路会踩）。
  const ordered = collectOrderedDeclarations(
    sources.map((source) => ({
      ...source,
      css: stripAtRuleBlocks(source.css).replace(/\/\*[\s\S]*?\*\//g, ' ')
    }))
  );
  const bySelector = toSelectorTable(ordered);
  const variables = new Map();
  for (const { property, value } of ordered) {
    if (property.startsWith('--')) variables.set(property, value);
  }

  const lookup = (selector, property) => {
    const raw = bySelector.get(normalizePseudoSelector(selector))?.get(property);
    if (!raw) return null;
    const resolved = resolveValue(raw, variables);
    return { raw, resolved, px: parsePx(resolved) };
  };

  const problems = [];
  const lines = [`[check-touch-targets] 后台源样式 ${sources.length} 个（${sources.map((item) => item.label).join(' → ')}）`];

  for (const target of ADMIN_TARGETS) {
    const limit = target.min ?? ADMIN_MIN_TAP_PX;
    const note = `${target.note}·下限 ${limit}px`;
    if (target.property) {
      const found = lookup(target.selector, target.property);
      if (!found) {
        problems.push(`${target.selector} 未声明 ${target.property}（${note}）`);
        continue;
      }
      if (found.px === null) {
        problems.push(`${target.selector} 的 ${target.property} 无法解析为 px：${found.raw}`);
        continue;
      }
      if (found.px < limit && !target.exception) {
        problems.push(`${target.selector} 的 ${target.property} 生效值 ${found.px}px < ${limit}px（${note}）`);
        continue;
      }
      lines.push(`  ${target.selector} { ${target.property}: ${found.resolved} } = ${found.px}px（${note}${target.exception ? `；例外：${target.exception}` : ''}）`);
      continue;
    }

    const base = lookup(target.selector, target.base);
    if (!base || base.px === null) {
      problems.push(`${target.selector} 未声明可解析的 ${target.base}（${note}）`);
      continue;
    }
    let px = base.px;
    let via = `${target.base} ${base.resolved}`;
    if (target.overlay) {
      const overlay = lookup(target.overlay.selector, target.overlay.inset);
      const offset = overlay ? parseInsetOffset(overlay.resolved) : null;
      if (offset === null) {
        problems.push(`${target.overlay.selector} 的 ${target.overlay.inset} 无法解析为负偏移：${overlay?.raw ?? '未声明'}`);
        continue;
      }
      px = base.px + offset * 2;
      via = `${base.resolved} + 2×${offset}px 覆盖层`;
    }
    if (px < limit && !target.exception) {
      problems.push(`${target.selector} 的 ${target.axis} 有效热区 ${px}px < ${limit}px（${via}）`);
      continue;
    }
    lines.push(`  ${target.selector} ${target.axis} = ${px}px（${via}；${note}${target.exception ? `；例外：${target.exception}` : ''}）`);
  }

  return { lines, problems };
};

/* --self-test：内置负向自检。复制真实后台样式到临时目录，把两个点名的 24px 覆盖层
   改成 8px，断言 checkAdminTargets 会报红；再对真实 root 断言 0 问题。 */
const runSelfTest = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'touch-targets-'));
  const files = [
    'src/styles/components/admin/shell.css',
    'src/styles/components/admin/resources.css',
    'src/styles/components/admin/content/index.css',
    'src/styles/components/admin/content/base.css',
    'src/styles/components/admin/content/editor/frontmatter.css',
    'src/styles/components/admin/content/console.css',
    'src/styles/components/admin/content/order-mode.css'
  ];
  const failures = [];
  try {
    for (const relative of files) {
      const source = path.join(ROOT, relative);
      if (!existsSync(source)) continue;
      const target = path.join(dir, relative);
      await cp(source, target, { recursive: true });
    }
    const real = await checkAdminTargets(ROOT);
    if (real.problems.length > 0) failures.push(`真实仓库应通过，但有 ${real.problems.length} 项问题：${real.problems[0]}`);
    const frontmatter = path.join(dir, 'src/styles/components/admin/content/editor/frontmatter.css');
    await writeFile(frontmatter, (await readFile(frontmatter, 'utf8')).replace('min-height: 24px;', 'min-height: 8px;'), 'utf8');
    const degraded = await checkAdminTargets(dir);
    if (!degraded.problems.some((problem) => problem.includes('hint-trigger') || problem.includes('tags-input__remove'))) {
      failures.push('把 24px 覆盖层改成 8px 后，自检未报出对应目标（负向自检失效）');
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  if (failures.length > 0) {
    console.error('[check-touch-targets] 自检失败：');
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    return;
  }
  console.log('[check-touch-targets] 自检 OK（真实仓库通过；24px 覆盖层退化到 8px 时判红）');
};

const main = async () => {
  if (process.argv.includes('--self-test')) {
    await runSelfTest();
    process.exit(process.exitCode ?? 0);
  }
  // 后台段先跑：它只读源样式，不依赖 dist，产物缺失时也能给出后台结论。
  const admin = await checkAdminTargets();
  const sources = await collectDistStyleSources(ROOT);
  if (sources.length === 0) {
    if (admin.lines.length > 0) console.error(admin.lines.join('\n'));
    if (admin.problems.length > 0) {
      console.error('\n[check-touch-targets] 后台触控目标不达标：');
      for (const problem of admin.problems) console.error(`  - ${problem}`);
    }
    console.error('[check-touch-targets] 未找到 dist 产物，请先 `SITE_URL=... npm run build`。');
    process.exit(1);
  }

  const ordered = collectOrderedDeclarations(sources);
  const bySelector = toSelectorTable(ordered);

  // 自定义属性表（后出现的覆盖先出现的，等价于同特异性后者胜）
  const variables = new Map();
  for (const { property, value } of ordered) {
    if (property.startsWith('--')) variables.set(property, value);
  }

  const tapMin = resolveValue(variables.get('--tap-min-h') ?? '44px', variables);

  const problems = [];
  const lines = [
    `[check-touch-targets] 基于 ${sources.length} 个样式源（含 html 内联样式）`,
    `[check-touch-targets] --tap-min-h = ${tapMin}`
  ];

  for (const { selector, property, note, hitOverlay } of TARGETS) {
    const effective = hitOverlay ?? { selector, property };
    const raw = bySelector.get(normalizePseudoSelector(effective.selector))?.get(effective.property);
    if (!raw) {
      problems.push(`${selector} 未声明 ${property}（${note}）→ 无法保证 ${MIN_TAP_PX}px 触控目标`);
      continue;
    }
    const resolved = resolveValue(raw, variables);
    const px = parsePx(resolved);
    if (px === null) {
      problems.push(`${selector} 的 ${property} 无法解析为 px：${raw}`);
      continue;
    }
    if (px < MIN_TAP_PX) {
      problems.push(`${selector} 的 ${property} 生效值是 ${px}px < ${MIN_TAP_PX}px（${note}）`);
      continue;
    }
    lines.push(`  ${selector} { ${property}: ${resolved} } = ${px}px（${note}）`);
  }

  const allProblems = [...problems, ...admin.problems];
  const allLines = [...lines, ...admin.lines];

  if (allProblems.length > 0) {
    console.error(allLines.join('\n'));
    console.error('\n[check-touch-targets] 以下触控目标不达标：');
    for (const problem of allProblems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  console.log(allLines.join('\n'));
  console.log(`[check-touch-targets] OK（前台 ${TARGETS.length} 项 >= ${MIN_TAP_PX}px；后台 ${ADMIN_TARGETS.length} 项 >= 各自下限）`);
};

await main();
