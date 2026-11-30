#!/usr/bin/env node
/**
 * 公开端 import 边界门禁（ARCH-01）。
 *
 * 背景：公开三页（首页 / 文章 / 归档）的渲染闭包曾带 11 个后台模块、2,609 行后台代码：
 * `admin-console/theme-shared` barrel + 校验栈（validate/canonicalize/compatibility/change-preview）
 * + 图标/路由表（AdminIcon 163 行、routes 84、admin-icon-names 41） + ui-prefs 存储键 68 行。
 * 公开页只需要两个首页导语常量，却因为 barrel 的语义求值把整条后台校验链拖进构建。
 *
 * 本门禁用 **import 图**（TypeScript AST 解析 astro frontmatter / `<script>` / ts / mjs，
 * 解析相对路径与 `@/` 别名，跳过 `?raw` / `?url` 资源导入），而不是对源码做 grep：
 *
 * 口径 A（门禁，≤300 行）：公开 UI 层（pages / components / layouts / scripts）直接依赖的
 *   admin 模块（`src/lib/admin-console/**` + `src/components/admin/**`）行数。`src/lib/theme-settings.ts`
 *   与 `src/lib/settings/**` 是 settings 门面边界：门禁不在其中继续统计 admin 模块（那里的残留是
 *   ARCH-02 的范围，由口径 B 单独计量）。允许清单只有图标/导航表三个模块，任何新增后台依赖直接红。
 *
 * 口径 B（报告 + 上限 2,600 行）：完整传递闭包（含 settings 门面内部）的 admin 模块行数。
 *   unit 02 的 settings 门面经 `settings/read.ts` → `theme-shared/change-preview` 与
 *   `settings/editor.ts` → canonicalize 等仍带后台校验栈；这个数字必须可见且不许增长，
 *   不能靠缩小口径把耦合藏起来。
 *
 * 另有 public-chrome 中性层三条硬规则（graph 解析）：
 *   - 不得 import `node:*`；
 *   - 不得 import `src/lib/theme-settings.ts`；
 *   - 不得 import `theme-shared/validate|canonicalize|compatibility|change-preview` 或任何后台模块。
 *
 * 门禁自带负向样例自检（`importBoundarySelfTest`）：>300 行、barrel、node:*、theme-settings、
 * theme-shared 校验栈、后台模块每类违规都必须能失败，否则脚本自身判红。
 *
 * 独立运行：node scripts/check-import-boundary.mjs
 * （注册进 `npm run check` 由 unit 07 负责。）
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

/** 审计基线：ARCH-01 迁移前公开三页闭包里的 admin 模块总行数（audit-ARCH-LAYER）。 */
export const AUDIT_BASELINE_ADMIN_LINES = 2609;
/** 口径 A：公开 UI 层 admin 模块行数上限。 */
export const MAX_PUBLIC_UI_ADMIN_LINES = 300;
/** 口径 B：完整闭包 admin 模块行数上限（settings 门面残留许可见、不许增长）。 */
export const MAX_FULL_CLOSURE_ADMIN_LINES = 2600;

/** 三个公开页：首页 / 文章 / 归档。 */
export const PUBLIC_PAGES = [
  'src/pages/index.astro',
  'src/pages/blog/[slug].astro',
  'src/pages/archive/index.astro'
];

/** admin 模块目录：公开端不得直接依赖这两处（允许清单例外）。 */
export const ADMIN_DIR_PREFIXES = ['src/lib/admin-console/', 'src/components/admin/'];

/** settings 门面：公开端读设置的公共入口，口径 A 在此停止下钻。 */
export const SETTINGS_BOUNDARY_FILES = ['src/lib/theme-settings.ts'];
export const SETTINGS_BOUNDARY_PREFIXES = ['src/lib/settings/'];

/** 公开 UI 层允许直接依赖的 admin 模块：只有图标与后台导航表，含行数上限一起守。 */
export const ALLOWED_PUBLIC_UI_ADMIN_MODULES = [
  'src/components/admin/AdminIcon.astro',
  'src/lib/admin-console/routes.ts',
  'src/lib/admin-console/admin-icon-names.ts'
];

/** public-chrome 中性层目录与它必须遵守的规则 id。 */
export const PUBLIC_CHROME_DIR = 'src/lib/public-chrome/';
export const PUBLIC_CHROME_FORBIDDEN_RULE_IDS = [
  'node-builtin',
  'theme-settings',
  'theme-shared-validation',
  'admin-console'
];

const THEME_SHARED_VALIDATION_PATH = /^src\/lib\/admin-console\/theme-shared\/(?:validate|canonicalize|compatibility|change-preview)\.ts$/;

const toPosix = (value) => value.split(path.sep).join('/');

export const isAdminModule = (relativePath) =>
  ADMIN_DIR_PREFIXES.some((prefix) => relativePath.startsWith(prefix));

export const isSettingsBoundary = (relativePath) =>
  SETTINGS_BOUNDARY_FILES.includes(relativePath) ||
  SETTINGS_BOUNDARY_PREFIXES.some((prefix) => relativePath.startsWith(prefix));

// 行数口径与审计基准一致：按换行切分计数（文件尾换行也计入一行），
// 这样审计基线 2,609 → 当前工作树 2,631 → 迁移后两层的数字可逐项对账。
const countLines = (source) => (source === '' ? 0 : source.split('\n').length);

const fileSystemFromDisk = (root) => ({
  readFile: (relativePath) => readFileSync(path.join(root, ...relativePath.split('/')), 'utf8'),
  fileExists: (relativePath) => {
    try {
      return statSync(path.join(root, ...relativePath.split('/'))).isFile();
    } catch {
      return false;
    }
  },
  listFiles: (relativeDir) => {
    const collected = [];
    const walk = (relative) => {
      let entries;
      try {
        entries = readdirSync(path.join(root, ...relative.split('/')), { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const child = `${relative.replace(/\/$/, '')}/${entry.name}`;
        if (entry.isDirectory()) walk(child);
        else if (entry.isFile()) collected.push(child);
      }
    };
    walk(relativeDir);
    return collected.sort();
  }
});

const fileSystemFromMemory = (files) => {
  const has = (relativePath) => Object.prototype.hasOwnProperty.call(files, relativePath);
  return {
    readFile: (relativePath) => (has(relativePath) ? files[relativePath] : ''),
    fileExists: has,
    listFiles: (relativeDir) => Object.keys(files).filter((file) => file.startsWith(relativeDir)).sort()
  };
};

const normalizeRelativePath = (value) => {
  const segments = [];
  for (const segment of value.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  return segments.join('/');
};

const isAssetSpecifier = (specifier) =>
  /[?#]/.test(specifier) || /\.(?:css|scss|sass|less|pcss)(?:$)/i.test(specifier);

/**
 * 解析单条 import/export 说明符到仓内相对路径；外部包、`node:*`、`astro:*` 返回 null。
 * `@/` 是 astro.config 的 src 别名（tsconfig paths 同口径）。
 */
export const resolveImport = (specifier, fromFile, fileSystem) => {
  if (isAssetSpecifier(specifier)) return null;
  if (!specifier.startsWith('.') && !specifier.startsWith('@/')) return null;
  const base = specifier.startsWith('@/')
    ? normalizeRelativePath(`src/${specifier.slice(2)}`)
    : normalizeRelativePath(`${fromFile.slice(0, fromFile.lastIndexOf('/'))}/${specifier}`);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.astro`,
    `${base}.mjs`,
    `${base}.js`,
    `${base}.svelte`,
    `${base}/index.ts`,
    `${base}/index.astro`
  ];
  return candidates.find((candidate) => fileSystem.fileExists(candidate)) ?? null;
};

const extractAstroSegments = (source) => {
  const segments = [];
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source);
  if (frontmatter) segments.push(frontmatter[1]);
  const scriptPattern = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of source.matchAll(scriptPattern)) segments.push(match[1]);
  return segments;
};

const extractSvelteSegments = (source) => {
  const segments = [];
  const scriptPattern = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of source.matchAll(scriptPattern)) segments.push(match[1]);
  return segments;
};

const collectSegmentImports = (segment, filePath) => {
  const sourceFile = ts.createSourceFile(
    filePath,
    segment,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS
  );
  const imports = [];
  const push = (specifier, kind) => {
    if (typeof specifier !== 'string' || specifier.length === 0) return;
    imports.push({ specifier, kind, dynamic: kind === 'dynamic', asset: isAssetSpecifier(specifier) });
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const moduleSpecifier = node.moduleSpecifier;
      if (moduleSpecifier && ts.isStringLiteral(moduleSpecifier)) {
        push(moduleSpecifier.text, ts.isImportDeclaration(node) ? 'import' : 'export');
      }
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      push(node.arguments[0].text, 'dynamic');
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return imports;
};

/**
 * 解析一个模块的 import 图边：只认模块语句（静态 import / export 转发 / 动态 import），
 * `.astro` / `.svelte` 只解析 frontmatter/`<script>` 段，模板文本里的同名文本不算。
 */
export const parseSourceImports = (source, filePath) => {
  const segments = filePath.endsWith('.astro')
    ? extractAstroSegments(source)
    : filePath.endsWith('.svelte')
      ? extractSvelteSegments(source)
      : [source];
  return segments.flatMap((segment) => collectSegmentImports(segment, filePath));
};

/**
 * 从入口页构建静态 import 图（跟随静态 import / export 转发，不跟随动态 import 与资源导入）。
 * 返回 Map<仓内相对路径, { imports, dependencies }>。
 */
export const collectImportGraph = ({ entries, fileSystem }) => {
  const modules = new Map();
  const pending = [...entries];
  while (pending.length > 0) {
    const relativePath = pending.pop();
    if (modules.has(relativePath) || !fileSystem.fileExists(relativePath)) continue;
    const imports = parseSourceImports(fileSystem.readFile(relativePath), relativePath);
    const dependencies = imports
      .filter((item) => !item.dynamic && !item.asset)
      .map((item) => ({ ...item, resolved: resolveImport(item.specifier, relativePath, fileSystem) }))
      .filter((item) => item.resolved !== null);
    modules.set(relativePath, { imports, dependencies });
    for (const dependency of dependencies) {
      if (!modules.has(dependency.resolved)) pending.push(dependency.resolved);
    }
  }
  return modules;
};

/** 口径 A：从入口出发、在 settings 门面停止下钻的公开 UI 闭包。 */
const collectPublicUiClosure = (entry, modules) => {
  const reachable = new Set();
  const pending = [entry];
  while (pending.length > 0) {
    const relativePath = pending.pop();
    if (reachable.has(relativePath) || !modules.has(relativePath)) continue;
    reachable.add(relativePath);
    if (isSettingsBoundary(relativePath)) continue;
    for (const dependency of modules.get(relativePath).dependencies) {
      if (!reachable.has(dependency.resolved)) pending.push(dependency.resolved);
    }
  }
  return reachable;
};

const sumLines = (fileSystem, modules) =>
  modules.reduce((total, relativePath) => total + countLines(fileSystem.readFile(relativePath)), 0);
/**
 * public-chrome 中性层三条硬规则：graph 解析每个文件，命中即记违规。
 * 该目录允许依赖纯类型/纯数据的 `src/lib/settings/schema.ts` 之类中性模块，但不得 import
 * node 内置、theme-settings 门面、theme-shared 校验栈或任何后台模块。
 */
export const scanPublicChrome = ({ fileSystem }) => {
  const files = fileSystem
    .listFiles(PUBLIC_CHROME_DIR)
    .filter((relativePath) => /\.(?:ts|mjs|js)$/.test(relativePath));
  const violations = [];
  for (const relativePath of files) {
    for (const item of parseSourceImports(fileSystem.readFile(relativePath), relativePath)) {
      const resolved = item.asset ? null : resolveImport(item.specifier, relativePath, fileSystem);
      const record = (rule) => violations.push({ file: relativePath, specifier: item.specifier, rule });
      if (item.specifier.startsWith('node:')) record('node-builtin');
      if (resolved === 'src/lib/theme-settings.ts') record('theme-settings');
      if (resolved && THEME_SHARED_VALIDATION_PATH.test(resolved)) record('theme-shared-validation');
      if (resolved && isAdminModule(resolved)) record('admin-console');
    }
  }
  return { dir: PUBLIC_CHROME_DIR, files, violations };
};

/**
 * 分析公开端 import 边界，返回可直接断言的报告。
 *
 * @param {{ root?: string, pages?: string[], files?: Record<string, string> }} [options]
 *   `files` 用于自检/测试注入的内存文件系统；日常运行读真实仓库。
 */
export const analyzeImportBoundary = (options = {}) => {
  const root = options.root ?? process.cwd();
  const pages = options.pages ?? PUBLIC_PAGES;
  const fileSystem = options.files
    ? fileSystemFromMemory(options.files)
    : fileSystemFromDisk(root);
  const graph = collectImportGraph({ entries: pages, fileSystem });
  const fullClosureModules = [...graph.keys()];
  const fullAdminModules = fullClosureModules.filter(isAdminModule).sort();
  const fullAdminLines = sumLines(fileSystem, fullAdminModules);

  const pageReports = pages.map((entry) => {
    const reachable = collectPublicUiClosure(entry, graph);
    const adminModules = [...reachable].filter(isAdminModule).sort();
    return {
      entry,
      moduleCount: reachable.size,
      adminModules,
      adminLines: sumLines(fileSystem, adminModules)
    };
  });

  const publicChrome = scanPublicChrome({ fileSystem });
  const publicUiForbiddenEdges = [];
  for (const [relativePath, module] of graph) {
    if (isAdminModule(relativePath) || isSettingsBoundary(relativePath)) continue;
    for (const item of module.dependencies) {
      if (!isAdminModule(item.resolved)) continue;
      if (ALLOWED_PUBLIC_UI_ADMIN_MODULES.includes(item.resolved)) continue;
      publicUiForbiddenEdges.push({ importer: relativePath, specifier: item.specifier, resolved: item.resolved });
    }
  }

  const failures = [];
  for (const page of pageReports) {
    if (!graph.has(page.entry)) {
      failures.push(`${page.entry}: 公开入口不存在或无法解析（import 图未收录）`);
      continue;
    }
    if (page.adminLines > MAX_PUBLIC_UI_ADMIN_LINES) {
      failures.push(
        `${page.entry}: 公开 UI 层 admin 闭包 ${page.adminLines} 行 > ${MAX_PUBLIC_UI_ADMIN_LINES} 行`
      );
    }
    const unexpected = page.adminModules.filter(
      (relativePath) => !ALLOWED_PUBLIC_UI_ADMIN_MODULES.includes(relativePath)
    );
    if (unexpected.length > 0) {
      failures.push(`${page.entry}: 公开 UI 层出现未允许的后台模块 ${unexpected.join(', ')}`);
    }
  }
  if (publicUiForbiddenEdges.length > 0) {
    failures.push(
      `公开 UI 层直接 import 后台模块：${publicUiForbiddenEdges
        .map((edge) => `${edge.importer} → ${edge.specifier}`)
        .join('; ')}`
    );
  }
  if (publicChrome.files.length === 0) {
    failures.push(`缺少中性层 ${PUBLIC_CHROME_DIR}（公开端常量/存储键必须搬到这里）`);
  }
  for (const violation of publicChrome.violations) {
    failures.push(
      `public-chrome 违反 ${violation.rule}：${violation.file} → ${violation.specifier}`
    );
  }
  if (fullAdminLines > MAX_FULL_CLOSURE_ADMIN_LINES) {
    failures.push(
      `完整闭包 admin 模块 ${fullAdminLines} 行 > ${MAX_FULL_CLOSURE_ADMIN_LINES} 行（settings 门面残留不得增长）`
    );
  }

  return {
    ok: failures.length === 0,
    failures,
    pages: pageReports,
    fullClosure: {
      modules: fullClosureModules.length,
      adminModules: fullAdminModules,
      adminLines: fullAdminLines
    },
    publicUiForbiddenEdges,
    publicChrome,
    thresholds: {
      auditBaselineAdminLines: AUDIT_BASELINE_ADMIN_LINES,
      maxPublicUiAdminLines: MAX_PUBLIC_UI_ADMIN_LINES,
      maxFullClosureAdminLines: MAX_FULL_CLOSURE_ADMIN_LINES
    }
  };
};

/**
 * 门禁自检：用内存文件系统复现每类违规，断言「该失败的一定失败、合规的不误杀」。
 * 任何一项自检结果与预期不符，脚本整体判红（防止门禁退化成正向摆设）。
 */
export const importBoundarySelfTest = () => {
  const cases = [];
  const run = (name, files, expectedOk, expectedFailure = null) => {
    const report = analyzeImportBoundary({ root: '/fixture', files, pages: ['src/pages/index.astro'] });
    const failureMatched =
      expectedFailure === null || report.failures.some((failure) => failure.includes(expectedFailure));
    cases.push({
      name,
      expectedOk,
      expectedFailure,
      actualOk: report.ok,
      ok: report.ok === expectedOk && failureMatched,
      failures: report.failures
    });
  };

  const compliantFiles = {
    'src/pages/index.astro':
      '---\nimport "../lib/public-chrome/home-intro-links";\nimport { getThemeSettings } from "../lib/theme-settings";\n---\n',
    'src/lib/public-chrome/home-intro-links.ts': 'export const HOME_INTRO_LINK_DEFAULT = ["archive"];\n',
    'src/lib/theme-settings.ts': "export { getThemeSettings } from './settings/read';\n",
    'src/lib/settings/read.ts':
      "import '../admin-console/theme-shared/change-preview';\nexport const getThemeSettings = () => ({});\n",
    'src/lib/admin-console/theme-shared/change-preview.ts':
      "import './validate';\nexport const getAdminThemeSettingsGroupFileName = () => '';\n",
    'src/lib/admin-console/theme-shared/validate.ts': 'export const validate = 1;\n'
  };
  run('合规：公开 UI 只用中性层，settings 门面内部残留单独计量', compliantFiles, true);

  run(
    '负向：把 AdminIcon 等后台模块引回公开 UI 层导致 Layer1 >300 行',
    {
      'src/pages/index.astro':
        "---\nimport '../components/admin/AdminIcon.astro';\nimport '../lib/admin-console/extra';\n---\n",
      'src/components/admin/AdminIcon.astro': 'x\n'.repeat(200),
      'src/lib/admin-console/extra.ts': 'export const extra = 1;\n'.repeat(150)
    },
    false,
    '公开 UI 层 admin 闭包'
  );

  run(
    '负向：settings 门面把 full closure 人为抬高到 >2,600 行',
    {
      ...compliantFiles,
      'src/lib/settings/read.ts':
        "import '../admin-console/theme-shared/change-preview';\nimport '../admin-console/theme-shared/big';\nexport const getThemeSettings = () => ({});\n",
      'src/lib/admin-console/theme-shared/big.ts': 'export const big = 1;\n'.repeat(2700)
    },
    false,
    '完整闭包 admin 模块'
  );

  run(
    '负向：公开 UI import theme-shared barrel',
    {
      'src/pages/index.astro': "---\nimport '../lib/admin-console/theme-shared';\n---\n",
      'src/lib/public-chrome/keep.ts': 'export const keep = 1;\n',
      'src/lib/admin-console/theme-shared.ts': "export { validate } from './theme-shared/validate';\n",
      'src/lib/admin-console/theme-shared/validate.ts': 'export const validate = 1;\n'
    },
    false,
    'theme-shared.ts'
  );

  run(
    '负向：public-chrome import node:*',
    {
      'src/pages/index.astro': "---\nimport '../lib/public-chrome/with-node';\n---\n",
      'src/lib/public-chrome/with-node.ts': "import { readFileSync } from 'node:fs';\nexport const value = 1;\n"
    },
    false,
    'node-builtin'
  );

  run(
    '负向：public-chrome import theme-settings',
    {
      'src/pages/index.astro': "---\nimport '../lib/public-chrome/with-settings';\n---\n",
      'src/lib/public-chrome/with-settings.ts':
        "import '../../lib/theme-settings';\nexport const value = 1;\n",
      'src/lib/theme-settings.ts': "export { getThemeSettings } from './settings/read';\n",
      'src/lib/settings/read.ts': 'export const getThemeSettings = () => ({});\n'
    },
    false,
    'theme-settings'
  );

  run(
    '负向：public-chrome import theme-shared 校验栈',
    {
      'src/pages/index.astro': "---\nimport '../lib/public-chrome/with-validate';\n---\n",
      'src/lib/public-chrome/with-validate.ts':
        "import '../admin-console/theme-shared/validate';\nexport const value = 1;\n",
      'src/lib/admin-console/theme-shared/validate.ts': 'export const validate = 1;\n'
    },
    false,
    'theme-shared-validation'
  );

  run(
    '负向：public-chrome import 后台模块',
    {
      'src/pages/index.astro': "---\nimport '../lib/public-chrome/with-routes';\n---\n",
      'src/lib/public-chrome/with-routes.ts':
        "import '../admin-console/routes';\nexport const value = 1;\n",
      'src/lib/admin-console/routes.ts': 'export const ADMIN_ROUTES = [];\n'
    },
    false,
    'admin-console'
  );

  return { ok: cases.every((entry) => entry.ok), cases };
};

const formatNumber = (value) => value.toLocaleString('en-US');

const main = () => {
  const selfTest = importBoundarySelfTest();
  if (!selfTest.ok) {
    console.error('[check-import-boundary] 门禁自检失败（负向样例没有被检出）：');
    for (const entry of selfTest.cases.filter((item) => !item.ok)) {
      console.error(`  - ${entry.name}：expected ${entry.expectedOk ? 'pass' : 'fail'}，actual ${entry.actualOk ? 'pass' : 'fail'}`);
      for (const failure of entry.failures) console.error(`      ${failure}`);
    }
    process.exit(1);
  }

  const report = analyzeImportBoundary();
  console.log(
    `[check-import-boundary] 审计基线 ${formatNumber(AUDIT_BASELINE_ADMIN_LINES)} 行 → 门禁口径上限 ${formatNumber(MAX_PUBLIC_UI_ADMIN_LINES)} 行`
  );
  for (const page of report.pages) {
    console.log(`  - ${page.entry}: 公开 UI 层 admin 闭包 ${formatNumber(page.adminLines)} 行 / ${page.moduleCount} 模块`);
  }
  console.log(
    `  完整闭包（含 settings 门面内部）：${formatNumber(report.fullClosure.adminLines)} 行 / ${report.fullClosure.modules} 模块（上限 ${formatNumber(MAX_FULL_CLOSURE_ADMIN_LINES)}，settings 门面残留见 ARCH-02）`
  );
  console.log('  公开 UI 层允许的后台模块：');
  for (const relativePath of ALLOWED_PUBLIC_UI_ADMIN_MODULES) {
    console.log(`    · ${relativePath}`);
  }

  if (report.failures.length > 0) {
    console.error('[check-import-boundary] 公开端 import 边界违规：');
    for (const failure of report.failures) console.error(`  - ${failure}`);
    console.error('\n公开端常量/存储键请改放 src/lib/public-chrome/，并保持 settings 门面之外无后台依赖。');
    process.exit(1);
  }

  console.log(
    `[check-import-boundary] OK（公开 UI 层 admin 闭包 ≤ ${formatNumber(MAX_PUBLIC_UI_ADMIN_LINES)} 行；自检 ${selfTest.cases.length} 例全过）`
  );
};

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) main();
