/**
 * 文档事实台账 ↔ 代码/配置的机械校验。
 *
 * 每条断言对应 DOCS-VERIFY 里的一条「文档说 A、事实是 B」类缺陷，目的是让文档再写错时
 * 直接红在 `npm test`，而不是靠人肉复核：
 * - DOCS-01：快照站点地址必须与 `ci.yml` 的 `env.SITE_URL` 同源；
 * - DOCS-03：CHANGELOG 不把仓库外的 `research/*` 当交付证据；
 * - DOCS-04：`after-label` / `before-label` 的语义与 `src/lib/entry-display.ts` 一致；
 * - DOCS-05：`check:touch-targets` 另读后台源样式，文档不能再说「只读 dist/」；
 * - DOCS-06：`check-deployment-base` 的第三类检测（缺部署 base）写进了四处文档；
 * - DOCS-07：`docs/agents/facts.md` 的字体清单对着 `tools/font-manifest.json` 校验；
 * - DOCS-08：Node 版本门槛的实际失败点（EBADENGINE 只是警告）；
 * - DOCS-09：项目 frontmatter 的 `versions[]` / `versionOrder` 在使用文档里有说明。
 */
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ENTRY_VERSION_NAME_MODE,
  ENTRY_VERSION_NAME_MODES,
  ENTRY_VERSION_NAME_MODE_OPTIONS
} from '../src/lib/entry-display';

const ROOT = process.cwd();
const read = (relativePath: string) => readFile(path.join(ROOT, relativePath), 'utf8');
const exists = (relativePath: string) => existsSync(path.join(ROOT, relativePath));
const NUMBER = (value: number) => value.toLocaleString('en-US');

const CI_WORKFLOW = '.github/workflows/ci.yml';

const readCiSiteUrl = async (): Promise<string> => {
  const workflow = await read(CI_WORKFLOW);
  const matched = workflow.match(/^\s*SITE_URL:\s*(\S+)\s*$/m);
  expect(matched).not.toBeNull();
  const siteUrl = matched?.[1];
  if (!siteUrl) throw new Error(`${CI_WORKFLOW} 里缺少 SITE_URL`);
  return siteUrl;
};

const collectSiteUrlTokens = (text: string) =>
  [...text.matchAll(/SITE_URL=([^\s`]+)/g)]
    .map((item) => item[1])
    .filter((token): token is string => token !== undefined && !token.includes('<'));

/** 取 `## <heading>` 段的正文，到下一个 `## ` 为止。 */
const sliceSection = (text: string, heading: string) => {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === heading);
  if (start === -1) return null;
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break;
    body.push(line);
  }
  return body.join('\n');
};

describe('DOCS-01 快照站点地址与 CI 同源', () => {
  it('ci.yml 的站点地址是 github.io（文档与快照都按它对齐）', async () => {
    expect(await readCiSiteUrl()).toBe('https://planetarium1001.github.io');
  });

  it('development.md 说快照按 CI 地址生成，不再写 example.com', async () => {
    const siteUrl = await readCiSiteUrl();
    const development = await read('docs/developers/development.md');
    expect(development).toContain(`快照按 \`${siteUrl}\` 生成`);
    expect(development).not.toContain('快照按 `https://example.com` 生成');
  });

  it('维护者命令里的 SITE_URL 都取 CI 地址（占位符除外）', async () => {
    const siteUrl = await readCiSiteUrl();
    for (const file of [
      'docs/agents/tasks.md',
      'docs/developers/deploy.md',
      'docs/developers/development.md'
    ]) {
      const tokens = collectSiteUrlTokens(await read(file));
      expect(tokens.length, `${file} 至少给出一条 SITE_URL 命令`).toBeGreaterThan(0);
      for (const token of tokens) expect(`${file}: ${token}`).toBe(`${file}: ${siteUrl}`);
    }
  });

  it('已提交的 HTML 快照的 canonical 都用 CI 地址', async () => {
    const siteUrl = await readCiSiteUrl();
    const origin = new URL(siteUrl).origin;
    const fixtures = (await readdir(path.join(ROOT, 'tests/fixtures'))).filter((name) => name.endsWith('.html'));
    expect(fixtures.length).toBeGreaterThanOrEqual(6);

    let checked = 0;
    for (const fixture of fixtures) {
      const html = await read(path.join('tests/fixtures', fixture));
      const canonical = html.match(/rel="canonical" href="([^"]+)"/);
      const canonicalUrl = canonical?.[1];
      if (!canonicalUrl) continue;
      checked += 1;
      expect(new URL(canonicalUrl).origin, `tests/fixtures/${fixture}`).toBe(origin);
    }
    expect(checked).toBeGreaterThanOrEqual(6);
  });
});

describe('DOCS-03 CHANGELOG 只引用仓库内可查的证据', () => {
  it('不再出现仓库外的 research/ 路径', async () => {
    expect(await read('CHANGELOG.md')).not.toContain('research/');
  });

  it('引用的性能预算脚本与复现命令都真实存在', async () => {
    const changelog = await read('CHANGELOG.md');
    expect(changelog).toContain('`scripts/check-perf-budget.mjs`');
    expect(exists('scripts/check-perf-budget.mjs')).toBe(true);
    expect(changelog).toContain('`npm run audit:prod`');
    const packageJson = JSON.parse(await read('package.json')) as { scripts: Record<string, string> };
    expect(packageJson.scripts['audit:prod']).toBeTruthy();
  });
});

describe('DOCS-04 after-label / before-label 语义', () => {
  it('代码里 before-label 在版本号前、after-label 在版本号后', () => {
    expect([...ENTRY_VERSION_NAME_MODES]).toEqual(['hidden', 'before-label', 'after-label']);
    expect(DEFAULT_ENTRY_VERSION_NAME_MODE).toBe('hidden');

    const labels = new Map(ENTRY_VERSION_NAME_MODE_OPTIONS.map((option) => [option.id, option.label]));
    const before = labels.get('before-label') as string;
    const after = labels.get('after-label') as string;
    // 选项文案是「分类 · 标题 [· 版本名称] · 版本号」，按字符位置判断版本名称落在哪侧。
    expect(before.indexOf('版本名称')).toBeLessThan(before.indexOf('版本号'));
    expect(after.indexOf('版本名称')).toBeGreaterThan(after.indexOf('版本号'));
  });

  it('settings.md 的取值与语义一一对应', async () => {
    const settings = await read('docs/settings.md');
    const body = sliceSection(settings, '## 条目版本');
    expect(body).not.toBeNull();
    expect(body).toContain('不显示（`hidden`）');
    expect(body).toContain('标题后（`before-label`');
    expect(body).toContain('版本号后（`after-label`');
  });
});

describe('DOCS-05 touch-targets 的输入不只 dist/', () => {
  it('脚本确实从后台源样式入口解析', async () => {
    const script = await read('scripts/check-touch-targets.mjs');
    expect(script).toContain('src/styles/components/admin/content/index.css');
  });

  it('development.md 不再声称四个产物守卫只读 dist/', async () => {
    const development = await read('docs/developers/development.md');
    expect(development).not.toContain('四个产物守卫只读');
    expect(development).toContain('src/styles/components/admin/content/index.css');
    expect(development).toContain('后台源样式');
  });
});

describe('DOCS-06 缺部署 base 的第三类检测写进了文档', () => {
  it('脚本的错误文案就是文档里用的说法', async () => {
    expect(await read('scripts/check-deployment-base.mjs')).toContain('缺部署 base');
  });

  it('四处文档都补上第三类', async () => {
    for (const file of [
      'README.md',
      'docs/deploy.md',
      'docs/developers/deploy.md',
      'docs/developers/development.md'
    ]) {
      expect(await read(file), file).toContain('缺部署 base');
    }
  });
});

describe('DOCS-07 facts.md 的字体清单以 manifest 为准', () => {
  it('面数、字节数、生成时间与 tools/font-manifest.json 一致', async () => {
    const manifest = JSON.parse(await read('tools/font-manifest.json')) as {
      generatedAt: string;
      faces: Array<{ bytes: number; tier?: string; dlc?: boolean }>;
      summary: { baseBytes: number; dlcBytes: number; totalBytes: number; baseFaces: number; dlcFaces: number };
    };
    const { summary } = manifest;
    const facts = await read('docs/agents/facts.md');

    expect(facts).toContain(`${summary.baseFaces} 个 WOFF2，${NUMBER(summary.baseBytes)} 字节`);
    expect(facts).toContain(`${summary.dlcFaces} 个 WOFF2，${NUMBER(summary.dlcBytes)} 字节`);
    expect(facts).toContain(
      `${summary.baseFaces + summary.dlcFaces} 个 WOFF2，${NUMBER(summary.totalBytes)} 字节`
    );
    expect(facts).toContain(manifest.generatedAt);

    const dlcFaces = manifest.faces.filter((face) => face.dlc === true || face.tier === 'dlc');
    const maxDlcBytes = Math.max(...dlcFaces.map((face) => face.bytes));
    expect(dlcFaces).toHaveLength(summary.dlcFaces);
    expect(facts).toContain(`${NUMBER(maxDlcBytes)} 字节`);
  });

  it('development.md 指向 facts.md 作为唯一数字台账', async () => {
    const development = await read('docs/developers/development.md');
    expect(development).toContain('facts.md');
    expect(development).toContain('tools/font-manifest.json');
    expect(development).toContain('tests/docs-facts.test.ts');
  });
});

describe('DOCS-08 Node 版本门槛的实际失败点', () => {
  it('install.md 说的是 EBADENGINE 警告 + astro 启动被拒', async () => {
    const install = await read('docs/install.md');
    expect(install).toContain('EBADENGINE');
    expect(install).not.toContain('版本过低时安装依赖会失败');
    expect(install).toContain('npm run dev');
  });

  it('仓库确实没有 engine-strict（没有 .npmrc、package.json 无该键）', async () => {
    expect(exists('.npmrc')).toBe(false);
    const packageJson = await read('package.json');
    expect(packageJson).not.toContain('engine-strict');
    const parsed = JSON.parse(packageJson) as { engines: Record<string, string> };
    expect(parsed.engines.node).toBe('>=22.12.0');
  });
});

describe('DOCS-09 项目 frontmatter 的 versions[] / versionOrder', () => {
  it('使用文档补上了历史版本数组与排序键', async () => {
    const content = await read('docs/content.md');
    expect(content).toContain('`versions[]`');
    expect(content).toContain('`versionOrder`');
    expect(content).toContain('`versionSummary`');
    expect(content).toContain('developers/content.md#projects');
  });

  it('开发文档的锚点与 schema 都存在', async () => {
    expect(await read('docs/developers/content.md')).toContain('## projects');
    const schema = await read('src/content.config.ts');
    expect(schema).toContain('versionOrder: orderRule.optional()');
    expect(schema).toContain('versions: z');
    expect(schema).toContain('versions requires versionLabel');
  });
});
