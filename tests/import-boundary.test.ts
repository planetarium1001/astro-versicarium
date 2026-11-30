import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ALLOWED_PUBLIC_UI_ADMIN_MODULES,
  AUDIT_BASELINE_ADMIN_LINES,
  MAX_FULL_CLOSURE_ADMIN_LINES,
  MAX_PUBLIC_UI_ADMIN_LINES,
  PUBLIC_CHROME_FORBIDDEN_RULE_IDS,
  analyzeImportBoundary,
  importBoundarySelfTest,
  parseSourceImports
} from '../scripts/check-import-boundary.mjs';

/**
 * ARCH-01 公开端 import 边界门禁的自验证。
 *
 * 背景：公开三页（首页 / 文章 / 归档）的渲染闭包曾带 11 个后台模块、2,609 行后台代码
 * （`theme-shared` barrel + 校验栈 + 图标/路由表 + ui-prefs 存储键），后台任意改动都可能打断公开构建，
 * 而 `docs/developers/architecture.md` 还写着「`components/admin/` 只被后台页面引用」。
 *
 * 这里断言的是 `scripts/check-import-boundary.mjs` 的 import 图口径，不是源码文本 grep：
 * 1. 公开 UI 层（pages/components/layouts/scripts）的 admin 模块闭包 ≤300 行，且只允许图标/导航表；
 * 2. 完整传递闭包（含 settings 门面内部）单列计量并设上限：settings 门面经 `settings/read.ts`、
 *    `settings/editor.ts` 仍 import 后台校验栈，属 ARCH-02 范围的残留，本单元写域不含 settings/**；
 * 3. public-chrome 中性层三条硬规则：无 `node:*`、无 `theme-settings`、无 theme-shared 校验栈/后台模块；
 * 4. 门禁必须能失败：脚本自带负向样例（超 300、barrel、node、theme-settings、校验栈）且逐例自检。
 */

const ROOT = process.cwd();

const specifiersOf = (source: string, file = 'src/pages/demo.astro') =>
  parseSourceImports(source, file).map((item) => item.specifier);

describe('公开端 import 边界：门禁口径与度量', () => {
  it('三个公开页的公开 UI 层 admin 闭包 ≤300 行，且只允许图标/导航表', () => {
    const report = analyzeImportBoundary({ root: ROOT });

    expect(report.failures, report.failures.join('\n')).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.pages).toHaveLength(3);
    for (const page of report.pages) {
      expect(page.moduleCount, `${page.entry} 闭包模块数`).toBeGreaterThan(20);
      expect(
        page.adminLines,
        `${page.entry} 公开 UI 层 admin 闭包 ${page.adminLines} 行`
      ).toBeLessThanOrEqual(MAX_PUBLIC_UI_ADMIN_LINES);
      expect([...page.adminModules].sort()).toEqual([...ALLOWED_PUBLIC_UI_ADMIN_MODULES].sort());
    }

    // 度量口径本身：审计基线 2,609 行，门禁上限 300 行，改后必须比基线低一个数量级。
    expect(AUDIT_BASELINE_ADMIN_LINES).toBe(2609);
    expect(MAX_PUBLIC_UI_ADMIN_LINES).toBe(300);
    expect(report.pages[0]!.adminLines).toBeLessThan(AUDIT_BASELINE_ADMIN_LINES / 8);
  });

  it('完整闭包（含 settings 门面内部）单列计量：settings 层残留可见且有上限', () => {
    const report = analyzeImportBoundary({ root: ROOT });

    // settings 门面（theme-settings.ts → settings/read|editor）仍把后台校验栈带进完整闭包；
    // 门禁把它单独打印并设上限，避免「口径缩小后闭包继续膨胀」被藏起来。
    expect(report.fullClosure.adminLines).toBeGreaterThan(report.pages[0]!.adminLines);
    expect(report.fullClosure.adminLines).toBeLessThanOrEqual(MAX_FULL_CLOSURE_ADMIN_LINES);
    expect(report.fullClosure.adminModules).toContain('src/lib/admin-console/theme-shared/validate.ts');
  });

  it('公开 UI 层不再 import 后台主题控制台 barrel / 校验栈 / ui-prefs', () => {
    const report = analyzeImportBoundary({ root: ROOT });

    expect(report.publicUiForbiddenEdges).toEqual([]);
  });

  it('public-chrome 中性层存在且不违反三条硬规则', () => {
    const report = analyzeImportBoundary({ root: ROOT });

    expect(report.publicChrome.files.length).toBeGreaterThanOrEqual(3);
    expect(report.publicChrome.violations).toEqual([]);
    expect(PUBLIC_CHROME_FORBIDDEN_RULE_IDS).toEqual(
      expect.arrayContaining(['node-builtin', 'theme-settings', 'theme-shared-validation', 'admin-console'])
    );
  });
});

describe('公开端 import 边界：门禁必须能失败（负向样例自检）', () => {
  it('每类违规都有可复现的负向样例，且正例不被误杀', () => {
    const selfTest = importBoundarySelfTest();

    expect(selfTest.ok, JSON.stringify(selfTest.cases, null, 2)).toBe(true);
    const names = selfTest.cases.map((entry) => entry.name).join('\n');
    for (const marker of ['Layer1 >300', 'full closure', 'barrel', 'node:*', 'theme-settings', 'theme-shared 校验栈']) {
      expect(names).toContain(marker);
    }
    expect(selfTest.cases.some((entry) => entry.expectedOk && entry.actualOk)).toBe(true);
  });
});

describe('公开端 import 边界：解析基于语法而非 grep', () => {
  it('静态 import / type import / export 转发 / 副作用 import / 动态 import / asset 都能区分', () => {
    const source = `---
import A from './a';
import type { BType } from './b';
export { C } from './c';
import './side-effect';
const lazy = await import('./d');
import href from './e.css?url';
---
<div>import { fake } from './should-not-count';</div>`;

    const imports = parseSourceImports(source, 'src/pages/demo.astro');
    const staticSpecifiers = imports.filter((item) => !item.dynamic && !item.asset).map((item) => item.specifier);
    const dynamicSpecifiers = imports.filter((item) => item.dynamic).map((item) => item.specifier);
    const assetSpecifiers = imports.filter((item) => item.asset).map((item) => item.specifier);

    expect(staticSpecifiers).toEqual(['./a', './b', './c', './side-effect']);
    expect(dynamicSpecifiers).toEqual(['./d']);
    expect(assetSpecifiers).toEqual(['./e.css?url']);
    // 模板里的同名文本不属于模块图：这是「import 图解析」与 grep 的分界
    expect(specifiersOf(source)).not.toContain('./should-not-count');
  });
});

describe('公开端 import 边界：脚本可独立执行', () => {
  it('node scripts/check-import-boundary.mjs exit 0，并打印审计基线与现值', () => {
    const output = execFileSync(process.execPath, [path.join('scripts', 'check-import-boundary.mjs')], {
      cwd: ROOT,
      encoding: 'utf8'
    });

    expect(output).toContain('OK');
    expect(output).toContain('2,609');
    expect(output).toMatch(/公开 UI 层 admin 闭包/);
    // 两层指标都必须可读：Layer 1 现值 + 完整闭包现值/上限
    expect(output).toMatch(/完整闭包.*2,499/);
    expect(output).toMatch(/上限 2,600/);
  });
});
