#!/usr/bin/env node
/**
 * 资源页视觉量化门禁（RESOURCE-B1 / ac-11）。
 *
 * 后台控制台样式只在 DEV 加载、不进产物，所以 `check:touch-targets` / `check:layout-geometry`
 * 这两条基于 dist 的门禁看不到资源页；量化约束只能在源码层守：
 * - 字号只允许后台三档 token（`--admin-text-2xs` / `-xs` / `-sm`）；
 * - 圆角只允许共享圆角 token / 4px / 999px；
 * - 焦点只能用 `--admin-focus-ring` / `--admin-focus-shadow`，不许再出现危险色环；
 * - 结构线只允许 1px；断点只允许 900 / 560 / 444；触摸端必须有 `pointer: coarse` 覆盖；
 * - 不许再用 `100vh` 定高（嵌套滚动）与硬编码阴影；
 * - `resources.css` 只能是页面样式：共享原语（工具条/树/空态/分页）必须在 `shell.css`。
 *
 * 门禁必须跑负向自检：坏样例必须被判红，否则本脚本不算有效门禁。
 *
 * 用法：node ./scripts/check-admin-console-style.mjs [--self-test]
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const RESOURCES_CSS = 'src/styles/components/admin/resources.css';
const SHELL_CSS = 'src/styles/components/admin/shell.css';
const RESOURCES_PAGE = 'src/pages/admin/resources/index.astro';

const ALLOWED_FONT_SIZE = /^var\(--admin-text-(?:2xs|xs|sm)\)$/;
const ALLOWED_RADIUS = new Set([
  '0',
  '4px',
  '999px',
  '50%',
  'inherit',
  'var(--admin-control-radius)',
  'var(--admin-row-radius)',
  'var(--admin-panel-radius)'
]);
const ALLOWED_BREAKPOINTS = new Set(['900', '560', '444']);
const SHARED_PRIMITIVES = [
  '.admin-toolbar',
  '.admin-tree',
  '.admin-empty',
  '.admin-pagination'
];

const lineNumber = (source, index) => source.slice(0, index).split(/\r\n|\r|\n/u).length;

const eachMatch = (source, pattern, visit) => {
  for (const match of source.matchAll(pattern)) {
    visit(match, lineNumber(source, match.index ?? 0));
  }
};

/** 逐条量化规则；返回问题列表（空数组 = 通过）。 */
export const collectProblems = (sources) => {
  const problems = [];
  const { resourcesCss, shellCss, pageAstro } = sources;

  // 1) 字号：只允许三档 token。
  eachMatch(resourcesCss, /(?:^|[;{\s])font-size\s*:\s*([^;}]+)/gm, (match, line) => {
    const value = match[1].trim();
    if (!ALLOWED_FONT_SIZE.test(value)) {
      problems.push(`${RESOURCES_CSS}:${line} 字号必须是 --admin-text-2xs/xs/sm 之一，实际为 ${value}`);
    }
  });

  // 2) 圆角：只允许共享 token / 4px / 999px。
  eachMatch(resourcesCss, /(?:^|[;{\s])border-radius\s*:\s*([^;}]+)/gm, (match, line) => {
    const value = match[1].trim().replace(/\s+/g, ' ');
    if (!ALLOWED_RADIUS.has(value)) {
      problems.push(`${RESOURCES_CSS}:${line} 圆角不在允许集合内：${value}`);
    }
  });

  // 3) 焦点：不许用危险色环；必须用焦点 token；:focus 只能是 :focus-visible。
  if (resourcesCss.includes('--admin-field-invalid-ring')) {
    problems.push(`${RESOURCES_CSS} 仍用 --admin-field-invalid-ring 做焦点/选中环（危险色），必须换 --admin-focus-ring`);
  }
  if (!/--admin-focus-(?:ring|shadow)/.test(resourcesCss)) {
    problems.push(`${RESOURCES_CSS} 没有引用 --admin-focus-ring/-shadow（焦点态必须走共享 token）`);
  }
  eachMatch(resourcesCss, /:focus(?!-visible|-within)[\w-]*/g, (_match, line) => {
    problems.push(`${RESOURCES_CSS}:${line} 用了裸 :focus，必须用 :focus-visible（鼠标点击不亮焦点环）`);
  });

  // 4) 触摸端：必须有 pointer: coarse 覆盖。
  if (!/@media\s*\(pointer:\s*coarse\)/.test(resourcesCss)) {
    problems.push(`${RESOURCES_CSS} 缺少 @media (pointer: coarse)：触摸端 44px 热区无法落地`);
  }

  // 5) 断点：只允许 900 / 560 / 444。
  eachMatch(resourcesCss, /@media\s*\(max-width:\s*(\d+)px\)/g, (match, line) => {
    if (!ALLOWED_BREAKPOINTS.has(match[1])) {
      problems.push(`${RESOURCES_CSS}:${line} 断点 ${match[1]}px 不在 900/560/444 之内`);
    }
  });

  // 6) 结构线只允许 1px（1.5/2/3px 会让「1px 线档」失真）。
  eachMatch(resourcesCss, /(?:^|[;{\s])(?:border(?:-[a-z]+)*|outline(?:-[a-z]+)*)\s*:\s*([^;}]+)/gm, (match, line) => {
    if (/\b(?:1\.5|2|3)px\b/.test(match[1])) {
      problems.push(`${RESOURCES_CSS}:${line} 结构线不是 1px 档：${match[1].trim()}`);
    }
  });

  // 7) 不许用视口高度定死容器（U05 前的嵌套滚动根因）。
  if (/\b100(?:d|s)?vh\b/.test(resourcesCss)) {
    problems.push(`${RESOURCES_CSS} 仍使用 100vh 定高（嵌套滚动的根因），结果区必须跟随文档流`);
  }

  // 8) 阴影不许硬编码颜色（必须 token / color-mix）。
  eachMatch(resourcesCss, /(?:^|[;{\s])box-shadow\s*:\s*([^;}]+)/gm, (match, line) => {
    if (/(?:rgb|rgba)\(|#[0-9a-f]{3,8}\b/i.test(match[1])) {
      problems.push(`${RESOURCES_CSS}:${line} box-shadow 硬编码颜色：${match[1].trim()}`);
    }
  });

  // 9) 共享原语必须定义在 shell.css，资源页只做页面样式（作为子选择器引用是允许的）。
  const hasDefinition = (source, selector) =>
    new RegExp(`(?:^|\\})\\s*${selector.replace('.', '\\.')}(?:\\s*,[^{}]*)?\\s*\\{`, 'm').test(source);
  for (const selector of SHARED_PRIMITIVES) {
    if (!hasDefinition(shellCss, selector)) {
      problems.push(`${SHELL_CSS} 缺少共享原语 ${selector}（资源页重设计依赖它）`);
    }
    if (hasDefinition(resourcesCss, selector)) {
      problems.push(`${RESOURCES_CSS} 又定义了共享原语 ${selector}；共享原语只能放在 shell.css`);
    }
  }

  // 10) CSS 加载方式：资源页不得再用顶层样式 import（生产会链接页面级后台 CSS）。
  if (/import\s+['"][^'"]*resources\.css['"]/.test(pageAstro)) {
    problems.push(`${RESOURCES_PAGE} 仍在顶层 import resources.css；必须改 ?url + isDev + stylesHref`);
  }
  if (!/resources\.css\?url/.test(pageAstro)) {
    problems.push(`${RESOURCES_PAGE} 没有通过 ?url 读取 resources.css`);
  }
  if (!/stylesHref=/.test(pageAstro)) {
    problems.push(`${RESOURCES_PAGE} 没有把样式交给 AdminLayout stylesHref（DEV-only 加载）`);
  }

  // 11) 页面结构契约：三个弹窗必须是 .admin-modal、树要有 h2、分隔条要有 aria 值。
  const modalCount = (pageAstro.match(/class="[^"]*admin-modal[^"]*"/g) ?? []).length;
  if (modalCount < 3) {
    problems.push(`${RESOURCES_PAGE} 三个弹窗（上传/导入/详情）必须使用 .admin-modal（当前 ${modalCount} 处）`);
  }
  if (!/<h2[^>]*class="[^"]*admin-tree__title/.test(pageAstro)) {
    problems.push(`${RESOURCES_PAGE} 目录面板缺少 h2 分区标题（admin-tree__title）`);
  }
  if (!/aria-valuemin=/.test(pageAstro) || !/aria-valuemax=/.test(pageAstro) || !/aria-valuenow=/.test(pageAstro)) {
    problems.push(`${RESOURCES_PAGE} 目录分隔条缺少 aria-valuemin/max/now`);
  }
  if (pageAstro.includes('resources-intro')) {
    problems.push(`${RESOURCES_PAGE} 仍在用 resources-intro 说明带（应并入工具条）`);
  }

  return problems;
};

/** 负向自检：坏样例必须判红，好样例必须通过。 */
const runSelfTest = () => {
  const goodCss = `
.resources-card { font-size: var(--admin-text-sm); border-radius: var(--admin-panel-radius); border: 1px solid var(--admin-border); }
.resources-card:focus-visible { box-shadow: var(--admin-focus-ring); }
.resources-card { box-shadow: var(--admin-focus-ring); }
@media (max-width: 900px) { .resources-card { padding: 0; } }
@media (pointer: coarse) { .resources-card { min-height: 44px; } }
`;
  const goodShell = '.admin-toolbar { gap: 8px; }\n.admin-tree { gap: 0; }\n.admin-empty { margin: 0; }\n.admin-pagination { display: flex; }\n';
  const goodPage = `---\nconst h = (await import('...resources.css?url')).default;\n---\n<AdminLayout stylesHref={h}><h2 class="admin-tree__title"></h2>
<dialog class="admin-modal"></dialog><dialog class="admin-modal"></dialog><dialog class="admin-modal"></dialog>
<div role="separator" aria-valuemin="1" aria-valuemax="2" aria-valuenow="3"></div></AdminLayout>`;

  const goodProblems = collectProblems({ resourcesCss: goodCss, shellCss: goodShell, pageAstro: goodPage });
  if (goodProblems.length > 0) {
    console.error('[check-admin-console-style] 自检失败：合法样例被判红');
    for (const problem of goodProblems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  const badCases = [
    ['.resources-x { font-size: 12px; }', 'font-size'],
    ['.resources-x { border-radius: 9px; }', 'border-radius'],
    ['.resources-x { box-shadow: 0 0 0 2px var(--admin-field-invalid-ring); }', 'invalid-ring'],
    ['.resources-x:focus { outline: 1px solid; }', ':focus'],
    ['.resources-x { border-bottom: 2px solid; }', 'border'],
    ['.resources-x { height: 100vh; }', '100vh'],
    ['.resources-x { box-shadow: 0 2px 8px rgb(0 0 0 / 20%); }', 'box-shadow'],
    ['@media (max-width: 980px) { .resources-x { padding: 0; } }', '断点'],
    ['', null]
  ];
  let badDetected = 0;
  for (const [badCss, label] of badCases) {
    if (label === null) {
      const problems = collectProblems({
        resourcesCss: '.resources-x { font-size: var(--admin-text-sm); box-shadow: var(--admin-focus-ring); }\n@media (max-width: 900px) {}\n@media (pointer: coarse) {}',
        shellCss: goodShell,
        pageAstro: goodPage
      });
      if (problems.length === 0) {
        badDetected += 1;
        continue;
      }
      console.error('[check-admin-console-style] 自检失败：缺少 pointer: coarse 的样例没有被判红');
      process.exit(1);
    }
    const problems = collectProblems({
      resourcesCss: `${badCss}\n@media (max-width: 900px) {}\n@media (pointer: coarse) {}\n.resources-y:focus-visible { box-shadow: var(--admin-focus-ring); }`,
      shellCss: goodShell,
      pageAstro: goodPage
    });
    if (problems.length > 0) badDetected += 1;
    else {
      console.error(`[check-admin-console-style] 自检失败：坏样例未被判红（${label}）：${badCss}`);
      process.exit(1);
    }
  }

  console.log(`[check-admin-console-style] 自检 OK（好样例通过；${badDetected} 类坏样例全部判红）`);
};

const main = async () => {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
    return;
  }

  const [resourcesCss, shellCss, pageAstro] = await Promise.all([
    readFile(path.join(ROOT, RESOURCES_CSS), 'utf8'),
    readFile(path.join(ROOT, SHELL_CSS), 'utf8'),
    readFile(path.join(ROOT, RESOURCES_PAGE), 'utf8')
  ]);

  runSelfTest();

  const problems = collectProblems({ resourcesCss, shellCss, pageAstro });
  if (problems.length > 0) {
    console.error(`[check-admin-console-style] 资源页视觉不达标（${problems.length} 项）：`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log('[check-admin-console-style] OK（字号/圆角/焦点环/线档/断点/触摸端/共享原语/CSS 加载/弹窗结构全部成立）');
};

await main();
