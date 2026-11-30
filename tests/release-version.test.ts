import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkReleaseVersion } from '../scripts/check-release-version.mjs';

/**
 * 发布版本一致性门禁的回归测试：正例（仓库当前事实）必须绿，反例（任一来源漂移）必须红。
 * 反例用临时目录构造最小文件集，不依赖真实仓库当前版本号。
 */

const writeProject = (root: string, version: string, override: Partial<Record<string, string>> = {}) => {
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ version }, null, 2),
    '.release-please-manifest.json': JSON.stringify({ '.': version }, null, 2),
    'CHANGELOG.md': `# Changelog\n\n## [Unreleased]\n\n暂无未发布变更。\n\n## [${version}] - 2026-12-01\n\n- 说明\n`,
    'docs/agents/facts.md': [
      '# 基本事实台账',
      '',
      '| 项 | 值 | 来源 |',
      '|---|---|---|',
      `| 主题版本 | \`${version}\` | \`package.json\` |`,
      `| 版本清单 | \`{".": "${version}"}\` | \`.release-please-manifest.json\` |`,
      `| 最新变更记录 | \`[${version}] - 2026-12-01\` | \`CHANGELOG.md\` |`,
      ''
    ].join('\n'),
    'content/projects/versicarium/index.md': `---\nversionLabel: "${version}"\n---\n`,
    'content/blog/2026-10-22-theme-introduction/index.md': `---\nversionLabel: ${version}\n---\n`
  };
  for (const [relative, content] of Object.entries({ ...files, ...override })) {
    if (content === null || content === undefined) continue;
    const target = path.join(root, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
};

const tempProject = (version: string, override: Partial<Record<string, string>> = {}) => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-version-'));
  writeProject(root, version, override);
  return root;
};

describe('check-release-version', () => {
  it('仓库当前事实五处一致', () => {
    const result = checkReleaseVersion(process.cwd());
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('manifest 漂移会失败', () => {
    const root = tempProject('1.2.3', {
      '.release-please-manifest.json': JSON.stringify({ '.': '1.2.4' })
    });
    const result = checkReleaseVersion(root);
    expect(result.ok).toBe(false);
    expect(result.problems.join('\n')).toContain('release-please-manifest');
  });

  it('CHANGELOG 最新段漂移会失败', () => {
    const root = tempProject('1.2.3', {
      'CHANGELOG.md': '# Changelog\n\n## [1.2.2] - 2026-11-30\n\n- 旧\n'
    });
    const result = checkReleaseVersion(root);
    expect(result.ok).toBe(false);
    expect(result.problems.join('\n')).toContain('CHANGELOG');
  });

  it('facts.md 三行漂移会失败', () => {
    const root = tempProject('1.2.3', {
      'docs/agents/facts.md': '| 主题版本 | `1.2.2` | `package.json` |\n'
    });
    const result = checkReleaseVersion(root);
    expect(result.ok).toBe(false);
    expect(result.problems.join('\n')).toContain('facts.md');
  });

  it('content 版本标签漂移会失败', () => {
    const root = tempProject('1.2.3', {
      'content/blog/2026-10-22-theme-introduction/index.md': '---\nversionLabel: 1.2.2\n---\n'
    });
    const result = checkReleaseVersion(root);
    expect(result.ok).toBe(false);
    expect(result.problems.join('\n')).toContain('versionLabel');
  });
});
