/**
 * 文档事实台账 ↔ 代码/配置的机械校验。
 *
 * 每条断言对应一条「文档说 A、事实是 B」类缺陷，目的是让文档再写错时直接红在
 * `npm test`，而不是靠人肉复核：
 * - DOCS-01：快照站点地址必须与 `ci.yml` 的 `env.SITE_URL` 同源；
 * - DOCS-03：CHANGELOG 不把仓库外的 `research/*` 当交付证据；
 * - DOCS-04：`after-label` / `before-label` 的语义与 `src/lib/entry-display.ts` 一致；
 * - DOCS-05：`check:touch-targets` 另读后台源样式，文档不能再说「只读 dist/」；
 * - DOCS-06：`check-deployment-base` 的第三类检测（缺部署 base）写进了双语根文档与三处 docs；
 * - DOCS-07：`docs/agents/facts.md` 的字体清单对着 `tools/font-manifest.json` 校验；
 * - DOCS-08：Node 版本门槛的实际失败点（EBADENGINE 只是警告）与文档字面版本；
 * - DOCS-09：项目 frontmatter 的 `versions[]` / `versionOrder` 在使用文档里有说明；
 * - DOCS-10：facts.md 的版本事实与 `package.json` / `.release-please-manifest.json` 一致；
 * - DOCS-11：facts.md 的命令数量、`check` 链与 `verify` 步数与 `package.json` 一致；
 * - DOCS-12：0.2.6 的时区、居中、`align` 与摘要清洗口径写进了开发/Agent 文档；
 * - DOCS-13：后台五个路由与 facts.md 的表格一致；
 * - DOCS-14：内容集合、`timezone` 字段与日期写法数量与 `src/content.config.ts` / `date-only.ts` 一致；
 * - DOCS-15：`docs/developers/**` 与 `docs/agents/**` 的相对链接都能解析；
 * - DOCS-16：工作流数量、0.2.6 新增测试文件在文档里都能查到；
 * - DOCS-17：双语根文档 `README.md` 与 `README.zh-CN.md` 均存在且包含语言切换链接。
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

import { isThemeSourceRepo } from '../scripts/lib/repo-identity.mjs';

/** 示例内容/品牌资产的断言只在主题源仓库成立；站点实例用自己的内容与资产。 */
const THEME_SOURCE_REPO = isThemeSourceRepo();

const ROOT = process.cwd();
const read = (relativePath: string) => readFile(path.join(ROOT, relativePath), 'utf8');
const exists = (relativePath: string) => existsSync(path.join(ROOT, relativePath));
const NUMBER = (value: number) => value.toLocaleString('en-US');

const CI_WORKFLOW = '.github/workflows/ci.yml';
const DOCS_AGENTS_FACTS = 'docs/agents/facts.md';
const DOCS_DEV = [
  'docs/developers/README.md',
  'docs/developers/admin.md',
  'docs/developers/architecture-admin-subsystem.md',
  'docs/developers/architecture.md',
  'docs/developers/content.md',
  'docs/developers/dependencies.md',
  'docs/developers/deploy.md',
  'docs/developers/development.md',
  'docs/developers/favicon.md',
  'docs/developers/provenance.md',
  'docs/developers/release.md'
];
const DOCS_AGENT_FILES = [
  'docs/agents/README.md',
  'docs/agents/facts.md',
  'docs/agents/rules.md',
  'docs/agents/tasks.md',
  'docs/agents/view-stats.md'
];
/** 0.2.6 新增的测试文件：facts.md 与开发文档都必须能指到它们。 */
const NEW_0_2_6_TESTS = [
  'tests/site-timezone.test.ts',
  'tests/admin-theme-timezone.test.ts',
  'tests/content-entry-timezone.test.ts',
  'tests/display-date-entry-timezone.test.ts',
  'tests/archive-entry-timezone.test.ts',
  'tests/admin-content-entry-timezone.test.ts',
  'tests/admin-content-write-plan.test.ts',
  'tests/admin-frontmatter-field-copy.test.ts',
  'tests/markdown-center-directive.test.ts',
  'tests/markdown-raw-html-align.test.ts',
  'tests/excerpt-entities.test.ts'
];

const readJson = async <T>(relativePath: string): Promise<T> =>
  JSON.parse(await read(relativePath)) as T;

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

/** 把 `a && b && c` 形式的 npm script 拆成单条命令。 */
const splitScriptChain = (script: string): string[] =>
  script.split('&&').map((part) => part.trim()).filter((part) => part.length > 0);

/** `npm run check:svelte` → `check:svelte`；不是 npm run 形式时返回 null。 */
const readNpmRunName = (command: string): string | null =>
  /^npm run ([\w:-]+)(?:\s|$)/.exec(command)?.[1] ?? null;

/** 从源码里取 `CONST = [ 'a', 'b' ] as const` 的字符串项。 */
const readStringArray = (source: string, constName: string): string[] => {
  const matched = new RegExp(`${constName}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*(?:as const)?`).exec(source);
  if (!matched) throw new Error(`找不到 ${constName}`);
  return [...(matched[1] ?? '').matchAll(/'([^']+)'/g)].map((item) => item[1] as string);
};

const collectRelativeLinks = (markdown: string): string[] =>
  [...markdown.matchAll(/\[[^\]]*]\(([^)]+)\)/g)]
    .map((item) => (item[1] ?? '').trim())
    .filter((target) => target.length > 0)
    .filter((target) => !/^(?:https?:|mailto:)/i.test(target))
    .filter((target) => !target.includes('<'))
    .filter((target) => !target.startsWith('#'));

/** 递归收集目录下的 Markdown 文件，返回相对仓库根的 POSIX 路径。 */
const collectMarkdownFiles = async (relativeDirectory: string): Promise<string[]> => {
  const entries = await readdir(path.join(ROOT, relativeDirectory), { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const relativePath = path.posix.join(relativeDirectory, entry.name);
    if (entry.isDirectory()) files.push(...(await collectMarkdownFiles(relativePath)));
    else if (entry.name.endsWith('.md')) files.push(relativePath);
  }
  return files;
};

/**
 * 文档里以「Node 要求」身份出现的版本字面量。
 * 只取 Node.js / Node / engines.node / facts 表「Node 要求」这类上下文，
 * 不把 `.nvmrc` 的建议版本（24.22.1）或工作流回退的 `24` 当成版本门槛。
 */
const NODE_REQUIREMENT_PATTERNS = [
  /Node\.js\s+(?:>=?\s*)?v?`?(\d+\.\d+\.\d+)\+?(?:\s+(?:or\s+higher|and\s+above))?/giu,
  /Node\s+(?:>=?\s*)?v?`?(\d+\.\d+\.\d+)\+?(?:\s+(?:or\s+higher|and\s+above))?/giu,
  /engines\.node[^\n]*?>=?\s*`?(\d+\.\d+\.\d+)/gu,
  /Node(?:(?:\.js)?\s+requirement|\s*要求)[^\n]*?>=?\s*`?(\d+\.\d+\.\d+)/giu
];

const collectNodeRequirementVersions = (markdown: string): string[] =>
  NODE_REQUIREMENT_PATTERNS.flatMap((pattern) =>
    [...markdown.matchAll(pattern)].map((matched) => matched[1] as string)
  );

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

  it.runIf(THEME_SOURCE_REPO)('已提交的 HTML 快照的 canonical 都用 CI 地址', async () => {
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

  it.runIf(THEME_SOURCE_REPO)('四处文档都补上第三类', async () => {
    for (const file of [
      'README.zh-CN.md',
      'docs/deploy.md',
      'docs/developers/deploy.md',
      'docs/developers/development.md'
    ]) {
      expect(await read(file), file).toContain('缺部署 base');
    }
    expect((await read('README.md')).toLowerCase(), 'README.md').toContain('missing deployment base');
  });
});

describe('DOCS-07 facts.md 的字体清单以 manifest 为准', () => {
  it.runIf(THEME_SOURCE_REPO)('面数、字节数、生成时间与 tools/font-manifest.json 一致', async () => {
    const manifest = await readJson<{
      generatedAt: string;
      faces: Array<{ bytes: number; tier?: string; dlc?: boolean }>;
      summary: { baseBytes: number; dlcBytes: number; totalBytes: number; baseFaces: number; dlcFaces: number };
    }>('tools/font-manifest.json');
    const { summary } = manifest;
    const facts = await read(DOCS_AGENTS_FACTS);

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

  it.runIf(THEME_SOURCE_REPO)('base 档位与源字体家族与 manifest 的统计一致', async () => {
    const manifest = await readJson<{
      summary: { byTier: Record<string, { bytes: number; faces: number }>; byFont: Record<string, unknown> };
    }>('tools/font-manifest.json');
    const facts = await read(DOCS_AGENTS_FACTS);
    const tierText = ['core', 'mid', 'display', 'meta', 'latin']
      .map((tier) => {
        const entry = manifest.summary.byTier[tier];
        if (!entry) throw new Error(`manifest 缺少 ${tier} 档位`);
        return `${tier} ${entry.faces} 面 ${NUMBER(entry.bytes)} 字节`;
      })
      .join('、');
    expect(facts).toContain(tierText);
    for (const fontId of Object.keys(manifest.summary.byFont)) expect(facts).toContain(`\`${fontId}\``);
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
    expect(parsed.engines.node).toBe('>=22.23.4');
  });

  it.runIf(THEME_SOURCE_REPO)('README 与 docs 的 Node 版本字面量都等于 engines.node 的下限', async () => {
    const packageJson = await readJson<{ engines: { node: string } }>('package.json');
    const lowerBound = /^>=\s*(\d+\.\d+\.\d+)$/u.exec(packageJson.engines.node)?.[1];
    if (!lowerBound) {
      throw new Error(`package.json 的 engines.node 应为 >=x.y.z，实际是 ${packageJson.engines.node}`);
    }

    // 至少覆盖使用入口与事实台账；删除门槛句会先让「必须有字面量」的断言变红。
    const requiredDocs = [
      'README.md',
      'README.zh-CN.md',
      'docs/install.md',
      'docs/agents/facts.md',
      'docs/developers/development.md'
    ];
    const files = [
      'README.md',
      ...(exists('README.zh-CN.md') ? ['README.zh-CN.md'] : []),
      ...(await collectMarkdownFiles('docs'))
    ];
    const found = new Map<string, string[]>();
    for (const file of files) {
      const versions = collectNodeRequirementVersions(await read(file));
      if (versions.length > 0) found.set(file, versions);
    }

    for (const file of requiredDocs) {
      expect(found.has(file), `${file} 应写出 Node.js ${lowerBound} 门槛`).toBe(true);
    }

    let checked = 0;
    for (const [file, versions] of found) {
      for (const version of versions) {
        checked += 1;
        expect(version, `${file} 的 Node 版本字面量应等于 engines.node 下限 ${lowerBound}`).toBe(lowerBound);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(requiredDocs.length);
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

describe('DOCS-10 facts.md 的版本事实与仓库一致', () => {
  it('package.json 与 release-please manifest 同版本', async () => {
    const packageJson = await readJson<{ version: string }>('package.json');
    const manifest = await readJson<Record<string, string>>('.release-please-manifest.json');
    expect(manifest['.']).toBe(packageJson.version);
  });

  it('facts.md 的三行版本事实与 package.json 一致', async () => {
    const packageJson = await readJson<{ version: string }>('package.json');
    const facts = await read(DOCS_AGENTS_FACTS);

    const version = facts.match(/^\| 主题版本 \| `([^`]+)` \|/mu)?.[1] ?? '';
    const manifestValue = facts.match(/^\| 版本清单 \| `\{"\.": "([^"]+)"\}` \|/mu)?.[1] ?? '';
    const changelog = facts.match(/^\| 最新变更记录 \| `\[([^\]]+)\] - ([^`]+)` \|/mu);

    expect(version).toBe(packageJson.version);
    expect(manifestValue).toBe(packageJson.version);
    expect(changelog?.[1]).toBe(packageJson.version);
    expect(changelog?.[2]).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  });

  it('check:release-version 的注释与 facts.md 都写明五处来源', async () => {
    const script = await read('scripts/check-release-version.mjs');
    expect(script).toContain('docs/agents/facts.md');
    expect(await read(DOCS_AGENTS_FACTS)).toContain('五处');
  });
});

describe('DOCS-11 facts.md 的命令链与 package.json 一致', () => {
  it('script 总数与 facts.md 一致', async () => {
    const packageJson = await readJson<{ scripts: Record<string, string> }>('package.json');
    const count = Object.keys(packageJson.scripts).length;
    expect(await read(DOCS_AGENTS_FACTS)).toContain(`共 ${count} 个 script`);
  });

  it('check 链是 astro check + 16 个守卫，且每条都写进 facts.md', async () => {
    const packageJson = await readJson<{ scripts: Record<string, string> }>('package.json');
    const parts = splitScriptChain(packageJson.scripts.check ?? '');
    expect(parts[0]).toBe('astro check');
    const guards = parts.slice(1).map(readNpmRunName);
    expect(guards.every((name) => name !== null)).toBe(true);
    expect(guards).toHaveLength(16);

    const facts = await read(DOCS_AGENTS_FACTS);
    expect(facts).toContain(`\`astro check\` 与 ${guards.length} 个守卫脚本`);
    for (const guard of guards) expect(facts).toContain(`\`npm run ${guard}\``);
  });

  it('verify 是十步，含 test:islands', async () => {
    const packageJson = await readJson<{ scripts: Record<string, string> }>('package.json');
    const steps = splitScriptChain(packageJson.scripts.verify ?? '');
    expect(steps).toHaveLength(10);
    const names = steps.map(readNpmRunName);
    expect(names).toContain('test:islands');

    const facts = await read(DOCS_AGENTS_FACTS);
    expect(facts).toContain('## verify 十步');
    for (const name of names) expect(facts).toContain(`\`npm run ${name}`);
    expect(await read('docs/developers/development.md')).toContain('## verify 的十个步骤');
  });
});

describe('DOCS-12 0.2.6 的时区、居中与摘要口径写进文档', () => {
  it('站点时区优先级只在一处实现，facts.md 与内容文档都写明', async () => {
    const siteTimezone = await read('src/utils/site-timezone.ts');
    expect(siteTimezone).toContain('SITE_TIMEZONE');
    expect(siteTimezone).toContain('site.json');

    const facts = await read(DOCS_AGENTS_FACTS);
    expect(facts).toContain('`SITE_TIMEZONE` > `src/data/settings/site.json` 的 `timezone` > `site.config.mjs`');
    const content = await read('docs/developers/content.md');
    expect(content).toContain('`SITE_TIMEZONE` >');
    expect(content).toContain('getEntryTimezone');
  });

  it('条目时区字段与错误文案在文档与源码里一致', async () => {
    const entryTimezone = await read('src/lib/entry-timezone.ts');
    const message = 'timezone 必须是 IANA 时区（示例：Asia/Shanghai）';
    expect(entryTimezone).toContain('必须是 IANA 时区（示例：Asia/Shanghai）');

    const facts = await read(DOCS_AGENTS_FACTS);
    expect(facts).toContain(message);
    expect(facts).toContain('getEntryTimezone');
    const content = await read('docs/developers/content.md');
    expect(content).toContain(message);
    expect(content).toContain('条目生效时区');
  });

  it('居中指令、align 值域与摘要清洗写进文档', async () => {
    const pipeline = await read('src/plugins/markdown-pipeline.mjs');
    expect(pipeline).toContain('remark-center-directive');
    const sanitize = await read('src/plugins/sanitize-schema.mjs');
    const alignValues = readStringArray(sanitize, 'ALIGN_VALUES');
    const alignText = alignValues.join('|');
    expect(alignText).toBe('center|left|right');
    const excerpt = await read('src/utils/excerpt.ts');
    expect(excerpt).toContain('cleanMarkdownToText');

    const facts = await read(DOCS_AGENTS_FACTS);
    const content = await read('docs/developers/content.md');
    for (const doc of [facts, content]) {
      expect(doc).toContain('`:::center`');
      expect(doc).toContain(`center|left|right`);
      expect(doc).toContain('cleanMarkdownToText');
    }
    expect(content).toContain('`md-center`');
  });
});

describe('DOCS-13 后台路由与 facts.md 一致', () => {
  it('五个路由的 href 与侧栏名都写进 facts.md', async () => {
    const routes = await read('src/lib/admin-console/routes.ts');
    const pairs = [...routes.matchAll(/href:\s*'([^']+)',\s*\n\s*label:[^\n]*\n\s*sidebarLabel:\s*'([^']+)'/gu)]
      .map((matched) => ({ href: matched[1] as string, label: matched[2] as string }));
    expect(pairs).toHaveLength(5);

    const facts = await read(DOCS_AGENTS_FACTS);
    for (const { href, label } of pairs) expect(facts).toContain(`| ${label} | \`${href}\` |`);
  });
});

describe('DOCS-14 内容集合、timezone 与日期写法数量', () => {
  it('五个集合与 timezone 字段在文档与 schema 里一致', async () => {
    const schema = await read('src/content.config.ts');
    for (const collection of ['blog', 'projects', 'bits', 'devlog', 'about']) {
      expect(schema).toContain(`const ${collection} = defineCollection`);
    }
    expect(schema).toContain('timezone: timezoneRule');
    expect(schema).toContain('const baseFields');

    const facts = await read(DOCS_AGENTS_FACTS);
    for (const collection of ['blog', 'projects', 'bits', 'devlog', 'about']) {
      expect(facts).toContain(`\`${collection}\``);
    }
    expect(facts).toContain('| `timezone` |');
    const content = await read('docs/developers/content.md');
    for (const collection of ['blog', 'bits', 'projects', 'devlog']) {
      const start = content.indexOf(`## ${collection}`);
      expect(start, `docs/developers/content.md 缺少 ## ${collection}`).toBeGreaterThanOrEqual(0);
      const next = content.indexOf('## ', start + 1);
      const section = next === -1 ? content.slice(start) : content.slice(start, next);
      expect(section).toContain('| `timezone` |');
    }
  });

  it('日期写法数量与 SUPPORTED_CONTENT_DATE_FORMATS 一致', async () => {
    const dateOnly = await read('src/utils/date-only.ts');
    const formats = readStringArray(dateOnly, 'SUPPORTED_CONTENT_DATE_FORMATS');
    expect(formats.length).toBeGreaterThan(0);
    const facts = await read(DOCS_AGENTS_FACTS);
    expect(facts).toContain(`${formats.length} 种`);
    const content = await read('docs/developers/content.md');
    expect(content).toContain(`共 ${formats.length} 种`);
  });
});

describe('DOCS-15 开发/Agent 文档的相对链接可解析', () => {
  it('docs/developers 与 docs/agents 的链接目标都存在', async () => {
    const files = [...DOCS_DEV, ...DOCS_AGENT_FILES];
    let checked = 0;
    for (const file of files) {
      const markdown = await read(file);
      for (const target of collectRelativeLinks(markdown)) {
        const relativeTarget = target.split('#')[0] ?? '';
        if (!relativeTarget) continue;
        const resolved = path.resolve(path.dirname(path.join(ROOT, file)), relativeTarget);
        checked += 1;
        expect(existsSync(resolved), `${file} 的链接 ${target} 不存在`).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('DOCS-16 工作流数量与 0.2.6 新增测试位置', () => {
  it.runIf(THEME_SOURCE_REPO)('六个工作流都写进部署文档', async () => {
    const workflows = (await readdir(path.join(ROOT, '.github/workflows'))).filter((name) => name.endsWith('.yml'));
    expect(workflows).toHaveLength(6);
    const deploy = await read('docs/developers/deploy.md');
    expect(deploy).toContain('六个工作流');
    for (const workflow of workflows) expect(deploy).toContain(`\`${workflow}\``);
  });

  it('0.2.6 新增的测试文件存在且写进文档', async () => {
    const facts = await read(DOCS_AGENTS_FACTS);
    const development = await read('docs/developers/development.md');
    for (const testFile of NEW_0_2_6_TESTS) {
      expect(exists(testFile), `${testFile} 不存在`).toBe(true);
      expect(`${facts}\n${development}`).toContain(testFile);
    }
  });
});

describe('DOCS-17 双语根文档互链契约', () => {
  it.runIf(THEME_SOURCE_REPO)('README.md 与 README.zh-CN.md 均存在且包含语言切换链接', async () => {
    const switcher = '[English](./README.md) | [简体中文](./README.zh-CN.md)';
    for (const file of ['README.md', 'README.zh-CN.md']) {
      expect(exists(file), `${file} 应存在`).toBe(true);
      expect(await read(file), `${file} 应包含语言切换链接`).toContain(switcher);
    }
  });
});
