#!/usr/bin/env node
/**
 * 发布版本一致性门禁（0.2.3 起）。
 *
 * 0.2.2 及以前没有任何门禁断言「package.json == release-please manifest == CHANGELOG 最新段
 * == docs/agents/facts.md == content 版本标签」；版本 bump 靠人肉对照，漏一处会让公开页、
 * 事实台账与发布清单互相矛盾。本脚本把五处事实收敛成一条可机械执行的检查：
 *
 * - package.json `version`
 * - .release-please-manifest.json `"."`
 * - CHANGELOG.md 最新版本段标题 `## [<version>] - YYYY-MM-DD`
 * - docs/agents/facts.md 的「主题版本 / 版本清单 / 最新变更记录」三行
 * - content/projects/versicarium/index.md 的 `versionLabel`（0.2.6 起示例内容是单版本，文章侧不再有版本标签事实源）
 *
 * 用法：`node scripts/check-release-version.mjs`；失败时逐条打印问题并以 1 退出。
 * 测试见 `tests/release-version.test.ts`（用临时目录构造不一致样例）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isThemeSourceRepo } from './lib/repo-identity.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');

const read = (root, relative) => readFileSync(path.join(root, relative), 'utf8');

const versionTag = (version) => `[${version}]`;

/**
 * @param {string} root 仓库根
 * @returns {{ ok: boolean, version: string | null, problems: string[], checks: Array<{ file: string, expected: string, actual: string }> }}
 */
/**
 * @param {string} root 待校验仓库根
 * @param {{ themeSource?: boolean }} [options]
 *   `themeSource` 显式指定是否按主题源仓库校验；缺省用 repo-identity 判据。
 *   测试里用临时目录构造仓库时没有 git 远端，需要显式传 true 才能验证示例内容分支。
 */
export const checkReleaseVersion = (root = DEFAULT_ROOT, options = {}) => {
  /** @type {string[]} */
  const problems = [];
  /** @type {Array<{ file: string, expected: string, actual: string }>} */
  const checks = [];

  let pkg;
  try {
    pkg = JSON.parse(read(root, 'package.json'));
  } catch {
    return { ok: false, version: null, problems: ['package.json 不存在或无法解析'], checks };
  }
  const version = String(pkg.version ?? '').trim();
  if (!version) {
    return { ok: false, version: null, problems: ['package.json 缺少 version'], checks };
  }

  const expect = (file, expected, actual, parse) => {
    const ok = parse(expected) === parse(actual);
    checks.push({ file, expected, actual });
    if (!ok) problems.push(`${file}: 期望 ${expected}，实际 ${actual}`);
  };

  let manifest;
  try {
    manifest = JSON.parse(read(root, '.release-please-manifest.json'));
  } catch {
    problems.push('.release-please-manifest.json 不存在或无法解析');
  }
  if (manifest) {
    expect('.release-please-manifest.json 的 "."', version, String(manifest['.'] ?? ''), (value) => value);
  }

  const changelog = read(root, 'CHANGELOG.md');
  const headings = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})$/gmu)].map(
    (match) => ({ version: match[1], date: match[2] })
  );
  if (headings.length === 0) {
    problems.push('CHANGELOG.md 没有 `## [x.y.z] - YYYY-MM-DD` 段');
  } else {
    expect('CHANGELOG.md 最新版本段', version, headings[0].version, (value) => value);
    const date = headings[0].date;
    const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));
    checks.push({ file: 'CHANGELOG.md 最新段日期', expected: 'YYYY-MM-DD', actual: date });
    if (!dateValid) problems.push(`CHANGELOG.md 最新段日期不合法：${date}`);
  }

  const facts = read(root, 'docs/agents/facts.md');
  const factsVersion = facts.match(/^\| 主题版本 \| `([^`]+)` \|/mu)?.[1] ?? '';
  const factsManifest = facts.match(/^\| 版本清单 \| `\{"\.": "([^"]+)"\}` \|/mu)?.[1] ?? '';
  const factsChangelog = facts.match(/^\| 最新变更记录 \| `\[([^\]]+)\] - ([^`]+)` \|/mu);
  expect('docs/agents/facts.md 主题版本', version, factsVersion, (value) => value);
  expect('docs/agents/facts.md 版本清单', version, factsManifest, (value) => value);
  expect('docs/agents/facts.md 最新变更记录版本', version, factsChangelog?.[1] ?? '', (value) => value);
  if (factsChangelog && headings[0]) {
    expect('docs/agents/facts.md 最新变更日期', headings[0].date, factsChangelog[2], (value) => value);
  }

  {
    // 示例内容的事实源只在主题源仓库成立：站点有自己的项目卡与版本号，
    // 不能要求它的 `content/projects/versicarium` 跟着主题版本走。
    const relative = 'content/projects/versicarium/index.md';
    const isThemeSource = options.themeSource ?? isThemeSourceRepo(root);
    if (isThemeSource) {
      const text = read(root, relative);
      const label = text.match(/^versionLabel:\s*"?([^"\n]+)"?\s*$/mu)?.[1]?.trim() ?? '';
      expect(`${relative} 的 versionLabel`, version, label, (value) => value);
    }
  }

  return { ok: problems.length === 0, version, problems, checks };
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkReleaseVersion();
  if (!result.ok) {
    console.error('[check-release-version] FAIL');
    for (const problem of result.problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log(`[check-release-version] OK：${result.version} 在 5 处事实来源一致`);
  for (const check of result.checks) {
    console.log(`  ✓ ${check.file}: ${check.actual}`);
  }
}
