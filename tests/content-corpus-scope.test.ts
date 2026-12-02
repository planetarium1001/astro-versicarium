/**
 * `check-content-corpus` 的「示例内容」规则作用域。
 *
 * 这条守卫的用途是让主题仓库自己的示例内容保持单一演示口径（不演示版本组、用内容系列）；
 * 真实站点用版本组是受支持的功能，不该被它拦下。判据是 `theme.json` 的 `repository`
 * 与本仓 `origin` 是否同一个仓库——主题源仓库是自引用，站点实例指向别处。
 *
 * 这里跑真实脚本而不是复制逻辑：脚本自带 `--root`，用临时目录构造两个仓库形态即可。
 */
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const SCRIPT = path.join(process.cwd(), 'scripts', 'check-content-corpus.mjs');

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

/** 造一个最小可校验的站点：五个集合各一条，blog 里故意带版本组字段。 */
const createSite = async (options: { repository: string; remote?: string }): Promise<string> => {
  const dir = await mkdtemp(path.join(tmpdir(), 'corpus-scope-'));
  tempDirs.push(dir);
  const collections = ['blog', 'bits', 'projects', 'devlog'] as const;
  for (const collection of collections) {
    const id = collection === 'blog' ? '2026-01-02-post' : `2026-01-0${collection === 'bits' ? 3 : collection === 'projects' ? 4 : 5}-${collection}`;
    const entryDir = path.join(dir, 'content', collection, id);
    await mkdir(entryDir, { recursive: true });
    const lines = [
      '---',
      'title: 测试条目',
      'description: 用于校验示例内容规则作用域的临时条目。',
      'date: 2026-01-02',
      'draft: false'
    ];
    if (collection === 'blog') {
      // 版本组字段：主题源仓库里必须报错，站点实例里必须放行。
      lines.push('versionGroup: demo-group', 'versionLabel: "1.0.0"');
    }
    if (collection === 'projects') {
      lines.push('slug: demo-project', 'versionLabel: "1.0.0"');
    }
    lines.push('---', '', '正文一段，用来满足语料校验的最小长度要求，内容本身不参与断言。', '');
    await writeFile(path.join(entryDir, 'index.md'), `${lines.join('\n')}\n`, 'utf8');
  }
  await mkdir(path.join(dir, 'content', 'about'), { recursive: true });
  await writeFile(
    path.join(dir, 'content', 'about', 'index.md'),
    `关于页正文。${'这是一段足够长的说明文字，用来通过关于页的正文长度校验。'.repeat(8)}\n`,
    'utf8'
  );
  await writeFile(
    path.join(dir, 'theme.json'),
    `${JSON.stringify({ repository: options.repository, branch: 'main', commit: 'abc1234' }, null, 2)}\n`,
    'utf8'
  );
  if (options.remote) {
    await run('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    await run('git', ['remote', 'add', 'origin', options.remote], { cwd: dir });
  }
  return dir;
};

const runCorpus = async (dir: string): Promise<{ code: number; output: string }> => {
  try {
    const { stdout, stderr } = await run('node', [SCRIPT, '--root', dir], { encoding: 'utf8' });
    return { code: 0, output: `${stdout}${stderr}` };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    return { code: failure.code ?? 1, output: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
};

describe('repo-identity：示例口径规则的统一判据', () => {
  it('归一化能识别 https / ssh / 带 .git 后缀的同仓地址', async () => {
    const { isThemeSourceRepo } = await import('../scripts/lib/repo-identity.mjs');
    const dir = await createSite({
      repository: 'https://github.com/example/theme.git',
      remote: 'git@github.com:example/theme'
    });
    expect(isThemeSourceRepo(dir)).toBe(true);
  });

  it('没有 theme.json 时按站点实例处理', async () => {
    const { isThemeSourceRepo } = await import('../scripts/lib/repo-identity.mjs');
    const dir = await mkdtemp(path.join(tmpdir(), 'identity-none-'));
    tempDirs.push(dir);
    expect(isThemeSourceRepo(dir)).toBe(false);
  });
});

describe('check-content-corpus 的示例内容规则只在主题源仓库生效', () => {
  it('theme.json 的 repository 与本仓 origin 相同 → 是主题源仓库，版本组字段被拦下', async () => {
    const dir = await createSite({
      repository: 'https://github.com/example/theme',
      remote: 'git@github.com:example/theme.git'
    });
    const result = await runCorpus(dir);
    expect(result.code).toBe(1);
    expect(result.output).toContain('示例内容不再演示 versionGroup');
  });

  it('theme.json 指向主题仓库、origin 是站点自己的仓库 → 站点实例，版本组字段放行', async () => {
    const dir = await createSite({
      repository: 'https://github.com/example/theme',
      remote: 'git@github.com:example/my-site.git'
    });
    const result = await runCorpus(dir);
    expect(result.output).not.toContain('示例内容不再演示');
    expect(result.code).toBe(0);
  });

  it('没有 git 远端时按站点实例处理，不误报示例内容规则', async () => {
    const dir = await createSite({ repository: 'https://github.com/example/theme' });
    const result = await runCorpus(dir);
    expect(result.output).not.toContain('示例内容不再演示');
    expect(result.code).toBe(0);
  });
});
