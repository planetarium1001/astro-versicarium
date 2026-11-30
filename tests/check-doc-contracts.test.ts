/**
 * `check-doc-contracts` 的 CHANGELOG 契约口径（DOCS-02）。
 *
 * 契约只校验 CHANGELOG 的**最新一段**：`## [Unreleased]` 有实际内容时取它，只有占位句时
 * 回退到最新的 `## [x.y.z]` 段。整文件子串匹配会让已发布旧段与「该功能已下线」这类否定句
 * 冒充当前行为（门禁假绿），所以这里按黑盒方式把脚本放到临时目录里跑，只替换 CHANGELOG.md。
 *
 * 脚本是带顶层 `await main()` 的 CLI，因此不 import：
 * 复制脚本与真实 `docs/admin.md`，用子进程跑，断言退出码与错误文案。
 */
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const SCRIPT = path.join(ROOT, 'scripts', 'check-doc-contracts.mjs');
const PLACEHOLDER = '暂无未发布变更。';

let tempRoot: string;
let batchNeedles: string[];

const runScript = (cwd: string) => {
  const result = spawnSync(process.execPath, ['scripts/check-doc-contracts.mjs'], {
    cwd,
    encoding: 'utf8'
  });
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
};

const runInTemp = async (changelog: string) => {
  await writeFile(path.join(tempRoot, 'CHANGELOG.md'), changelog, 'utf8');
  return runScript(tempRoot);
};

/** 从脚本源码里读本批 needle，避免测试跟着批次手抄一遍关键词。 */
const readBatchNeedles = (source: string): string[] => {
  const contractStart = source.indexOf("file: 'CHANGELOG.md'");
  expect(contractStart).toBeGreaterThan(-1);
  const matched = source.slice(contractStart).match(/needles: \[([\s\S]*?)\]/);
  expect(matched).not.toBeNull();
  const needlesBlock = matched?.[1];
  if (!needlesBlock) throw new Error('check-doc-contracts.mjs 的 CHANGELOG 契约缺少 needles 列表');
  return [...needlesBlock.matchAll(/'([^']+)'/g)]
    .map((item) => item[1])
    .filter((needle): needle is string => needle !== undefined);
};

const changelog = (...sections: string[]) => ['# Changelog', '', ...sections, ''].join('\n');

beforeAll(async () => {
  batchNeedles = readBatchNeedles(await readFile(SCRIPT, 'utf8'));
  expect(batchNeedles.length).toBeGreaterThan(0);

  tempRoot = await mkdtemp(path.join(tmpdir(), 'doc-contracts-'));
  await mkdir(path.join(tempRoot, 'scripts'), { recursive: true });
  await mkdir(path.join(tempRoot, 'docs'), { recursive: true });
  await cp(SCRIPT, path.join(tempRoot, 'scripts', 'check-doc-contracts.mjs'));
  await cp(path.join(ROOT, 'docs', 'admin.md'), path.join(tempRoot, 'docs', 'admin.md'));
});

afterAll(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

describe('check-doc-contracts 的 CHANGELOG 取段', () => {
  it('本仓库的真实文档是绿的（契约整体可运行）', () => {
    const result = runScript(ROOT);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
  });

  it('[Unreleased] 有实际内容时只校验该段', async () => {
    const result = await runInTemp(
      changelog(`## [Unreleased]`, `### Fixed`, '', `- 本批写了 ${batchNeedles.join('、')}。`)
    );
    expect(result).toMatchObject({ code: 0 });
    expect(result.stdout).toContain('条行为契约');
  });

  it('[Unreleased] 只有占位句时回退到最新版本段', async () => {
    const result = await runInTemp(
      changelog(
        `## [Unreleased]`,
        PLACEHOLDER,
        `## [0.2.2] - 2026-11-30`,
        `- 最新批次写了 ${batchNeedles.join('、')}。`,
        `## [0.2.1] - 2026-11-30`,
        '- 旧段。'
      )
    );
    expect(result.code).toBe(0);
  });

  it('关键词只出现在已发布旧段时判失败（不再对整文件做 includes）', async () => {
    const result = await runInTemp(
      changelog(
        `## [Unreleased]`,
        PLACEHOLDER,
        `## [0.2.2] - 2026-11-30`,
        '- 本批只写了无关的描述。',
        `## [0.2.1] - 2026-11-30`,
        `- 旧段里写着 ${batchNeedles.join('、')}。`
      )
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('最新一段');
    for (const needle of batchNeedles) expect(result.stderr).toContain(needle);
  });

  it('[Unreleased] 有内容时不会用版本段兜底', async () => {
    const result = await runInTemp(
      changelog(
        `## [Unreleased]`,
        `### Fixed`,
        '',
        `- 只提了 ${batchNeedles[0]}。`,
        `## [0.2.2] - 2026-11-30`,
        `- ${batchNeedles.join('、')} 全在这里。`
      )
    );
    expect(result.code).toBe(1);
    for (const needle of batchNeedles.slice(1)) expect(result.stderr).toContain(needle);
    expect(result.stderr).not.toContain(`「${batchNeedles[0]}」`);
  });

  it('既没有 [Unreleased] 内容也没有版本段时判失败，并提示补段落', async () => {
    const result = await runInTemp(changelog(`## [Unreleased]`, PLACEHOLDER));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('没有可校验的最新一段');
  });

  it('注释掉的段落不算内容，仍回退到版本段', async () => {
    const result = await runInTemp(
      changelog(
        `## [Unreleased]`,
        '<!-- 待发布 -->',
        PLACEHOLDER,
        `## [0.2.2] - 2026-11-30`,
        `- ${batchNeedles.join('、')}`
      )
    );
    expect(result.code).toBe(0);
  });
});
