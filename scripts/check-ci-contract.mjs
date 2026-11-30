import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* check-ci-contract：离线断言 CI 契约（ac-11 / PERF-BUILD-02 + PERF-BUILD-07）。
   只读 .github/workflows/*.yml，不联网、不跑 action。

   为什么要有这个脚本：workflow 的触发器与步骤是「配置」，改错了不会在本地任何门禁里红，
   只会在下一次推送时静默多跑/少跑。这里把它变成可执行的断言：

   1. font.yml：workflow_dispatch + pull_request types:[labeled] 触发，带 font-rebuild 标签守卫；
      真的装了 Node/Python、npm ci、跑 font:build（--skip-fetch 且 --force），
      用 git diff --exit-code 逐个比对「重建会变」的产物，并用 font:check 单独校验清单
      （tools/font-manifest.json 不能进 diff：generatedAt / pythonToolchain 每次重建都会变）；
      比对步骤本身不能被绕过（continue-on-error、|| true、写死路径都要判失败）；
   2. ci.yml：push/pull_request 不再含 demo（部署归 pages.yml）、有 concurrency、
      有 paths-ignore；且 paths-ignore 不能把 content/** 的 markdown 一起跳过；
   3. pages.yml 仍负责 demo 部署：从 ci.yml 摘掉 demo 不会让 demo 不再发布。

   YAML 用自己的最小解析器（只支持这两类 workflow 用到的子集），不引第三方依赖：
   package.json 不在本单元的写域内，运行期依赖也不该为检查脚本增加。 */

const ROOT = process.cwd();
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');

const FONT_WORKFLOW = '.github/workflows/font.yml';
const CI_WORKFLOW = '.github/workflows/ci.yml';
const PAGES_WORKFLOW = '.github/workflows/pages.yml';

/** font.yml 必须逐字节比对的产物路径（改了字体管线就必须一起提交）。 */
const FONT_ARTIFACTS = [
  'public/fonts',
  'tools/charset-roles.json',
  'tools/charset-common.txt',
  'tools/charset-common.sha256',
  'src/styles/fonts.generated.css',
  'src/styles/fonts.dlc.generated.css'
];

/** 不能进 git diff 的产物：每次重建都会重写 generatedAt（+ 首次新增 pythonToolchain）。 */
const FONT_DIFF_FORBIDDEN = ['tools/font-manifest.json'];

// ---------------------------------------------------------------------------
// 最小 YAML 解析器（mapping / sequence / 标量 / 流式数组 / 块标量 / 注释）
// ---------------------------------------------------------------------------

const QUOTES = ['"', "'"];

/** 去掉行尾注释：引号外的 `#`（且前面是空白或行首）才是注释。 */
const stripComment = (text) => {
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (QUOTES.includes(char)) {
      quote = char;
      continue;
    }
    if (char === '#' && (index === 0 || /\s/.test(text[index - 1]))) {
      return text.slice(0, index).trimEnd();
    }
  }
  return text.trimEnd();
};

const unquote = (text) => {
  const trimmed = text.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if (first === last && QUOTES.includes(first)) return trimmed.slice(1, -1);
  }
  return trimmed;
};

const parseScalar = (text) => {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner === '') return [];
    return inner.split(',').map((item) => parseScalar(item));
  }
  const plain = unquote(trimmed);
  if (plain === 'true') return true;
  if (plain === 'false') return false;
  if (plain === 'null' || plain === '~') return null;
  return plain;
};

const KEY_PATTERN = /^([A-Za-z0-9_."'@/-]+(?:\s+[A-Za-z0-9_."'@/-]+)*):(?:\s+(.*))?$/;

/**
 * 解析一小段 YAML 子集。
 * @param {string} text
 * @returns {Record<string, unknown>}
 */
export const parseYaml = (text) => {
  const rawLines = text.split(/\r?\n/);
  /** @type {{ indent: number, content: string, raw: string }[]} */
  const lines = rawLines.map((raw) => {
    const indent = raw.length - raw.trimStart().length;
    return { indent, raw, content: stripComment(raw.trimStart()) };
  });

  // 空行与整行注释都不进结构（块标量内部另算：那里用原始行，注释是内容）。
  const isIgnorable = (line) => line.content.trim() === '';

  /** 跳过空行与整行注释。 */
  const skipNoise = (index) => {
    let cursor = index;
    while (cursor < lines.length && isIgnorable(lines[cursor])) cursor += 1;
    return cursor;
  };

  const isSequenceLine = (line) => line.content === '-' || line.content.startsWith('- ');

  /** 块标量：收集所有比父级缩进更深的原始行，去掉公共缩进。 */
  const readBlockScalar = (index, parentIndent) => {
    const collected = [];
    let cursor = index;
    let blockIndent = null;
    while (cursor < lines.length) {
      const line = lines[cursor];
      const isBlankLine = line.raw.trim() === '';
      if (!isBlankLine && line.indent <= parentIndent) break;
      if (!isBlankLine && blockIndent === null) blockIndent = line.indent;
      collected.push(isBlankLine ? '' : line.raw.slice(blockIndent ?? line.indent));
      cursor += 1;
    }
    // 末尾的空行不属于块内容
    while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop();
    return [collected.join('\n'), cursor];
  };

  /**
   * @param {number} index
   * @param {number} indent
   * @returns {[unknown, number]}
   */
  const parseNode = (index, indent) => {
    const start = skipNoise(index);
    if (start >= lines.length) return [null, start];
    const first = lines[start];
    if (first.indent < indent) return [null, start];
    if (isSequenceLine(first)) return parseSequence(start, first.indent);
    return parseMapping(start, first.indent);
  };

  /**
   * @param {number} index
   * @param {number} indent
   * @returns {[unknown[], number]}
   */
  const parseSequence = (index, indent) => {
    const items = [];
    let cursor = index;
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (isIgnorable(line)) {
        cursor += 1;
        continue;
      }
      if (line.indent !== indent || !isSequenceLine(line)) break;
      const afterDash = line.content === '-' ? '' : line.content.slice(2);
      const contentIndent = indent + 2 + (afterDash.length - afterDash.trimStart().length);
      const itemContent = afterDash.trimStart();
      if (itemContent === '') {
        const [value, next] = parseNode(cursor + 1, contentIndent);
        items.push(value);
        cursor = next;
        continue;
      }
      const keyMatch = KEY_PATTERN.exec(itemContent);
      if (keyMatch) {
        // 序列项是 mapping：把这一行还原成 mapping 的首行，再解析到缩进回退为止。
        lines[cursor] = { indent: contentIndent, content: itemContent, raw: lines[cursor].raw };
        const [value, next] = parseMapping(cursor, contentIndent);
        items.push(value);
        cursor = next;
        continue;
      }
      items.push(parseScalar(itemContent));
      cursor += 1;
    }
    return [items, cursor];
  };

  /**
   * @param {number} index
   * @param {number} indent
   * @returns {[Record<string, unknown>, number]}
   */
  const parseMapping = (index, indent) => {
    /** @type {Record<string, unknown>} */
    const result = {};
    let cursor = index;
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (isIgnorable(line)) {
        cursor += 1;
        continue;
      }
      if (line.indent < indent) break;
      if (line.indent > indent) break;
      if (isSequenceLine(line)) break;
      const match = KEY_PATTERN.exec(line.content);
      if (!match) break;
      const key = unquote(match[1]);
      const inline = match[2] ?? '';
      if (inline === '|' || inline === '|-' || inline === '>' || inline === '>-') {
        const [value, next] = readBlockScalar(cursor + 1, indent);
        result[key] = value;
        cursor = next;
        continue;
      }
      if (inline === '') {
        const next = skipNoise(cursor + 1);
        if (next < lines.length && lines[next].indent > indent) {
          const [value, after] = parseNode(next, lines[next].indent);
          result[key] = value;
          cursor = after;
          continue;
        }
        if (next < lines.length && lines[next].indent === indent && isSequenceLine(lines[next])) {
          const [value, after] = parseSequence(next, indent);
          result[key] = value;
          cursor = after;
          continue;
        }
        result[key] = null;
        cursor += 1;
        continue;
      }
      result[key] = parseScalar(inline);
      cursor += 1;
    }
    return [result, cursor];
  };

  const [value] = parseNode(0, 0);
  return value ?? {};
};

// ---------------------------------------------------------------------------
// 取值助手（键名里有 '-'，统一走数组路径）
// ---------------------------------------------------------------------------

const at = (node, ...keys) => {
  let current = node;
  for (const key of keys) {
    if (current === null || typeof current !== 'object') return undefined;
    current = current[key];
  }
  return current;
};

const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const asArray = (value) => (Array.isArray(value) ? value : []);
const jobsOf = (doc) => Object.entries(asObject(at(doc, 'jobs')));
const stepsOf = (job) => asArray(at(job, 'steps'));
const allSteps = (doc) => jobsOf(doc).flatMap(([, job]) => stepsOf(job));
const stepRuns = (job) => stepsOf(job).map((step) => String(at(step, 'run') ?? '')).filter(Boolean);
const stepUses = (job) =>
  stepsOf(job)
    .map((step) => String(at(step, 'uses') ?? ''))
    .filter(Boolean);
const jobRuns = (doc) => jobsOf(doc).flatMap(([, job]) => stepRuns(job));
const allUses = (doc) => allSteps(doc).map((step) => String(at(step, 'uses') ?? '')).filter(Boolean);

/**
 * 从 bash 块里取 `name=( ... )` 数组的元素（按行 + 空白切分，去引号、去行尾注释）。
 * 返回 null 表示这个块里没有该数组。
 * @param {string} runText
 * @param {string} [name]
 * @returns {string[] | null}
 */
const extractBashArray = (runText, name = 'paths') => {
  const start = runText.search(new RegExp(`(^|\\n)\\s*${name}=\\(`));
  if (start === -1) return null;
  const open = runText.indexOf('(', start);
  const close = runText.indexOf(')', open);
  if (open === -1 || close === -1) return null;
  return runText
    .slice(open + 1, close)
    .split('\n')
    .map((line) => line.replace(/\s+#.*$/, '').trim())
    .flatMap((line) => line.split(/\s+/))
    .map((token) => token.replace(/^['"]|['"]$/g, ''))
    .filter((token) => token.length > 0 && !token.startsWith('#'));
};

// ---------------------------------------------------------------------------
// 契约：font.yml
// ---------------------------------------------------------------------------

/**
 * @param {Record<string, unknown>} doc
 * @returns {string[]} 问题列表（空数组 = 通过）
 */
export const collectFontContractProblems = (doc) => {
  const problems = [];
  const triggers = asObject(at(doc, 'on'));

  if (!('workflow_dispatch' in triggers)) {
    problems.push('on 缺少 workflow_dispatch（维护者要能手动重建）');
  }
  const prTypes = asArray(at(triggers, 'pull_request', 'types')).map(String);
  if (!prTypes.includes('labeled')) {
    problems.push('on.pull_request.types 必须包含 labeled（用 font-rebuild 标签触发）');
  }
  if ('push' in triggers) {
    problems.push('on 不应包含 push：字体重建只在手动或 font-rebuild 标签时跑');
  }

  const jobs = jobsOf(doc);
  if (jobs.length === 0) problems.push('缺少 jobs');

  for (const [jobId, job] of jobs) {
    if (at(job, 'continue-on-error') === true) {
      problems.push(`job ${jobId} 不能 continue-on-error（会让重建/比对失败静默变绿）`);
    }
  }

  const guardedJobs = jobs.filter(([, job]) => {
    const condition = String(at(job, 'if') ?? '');
    return condition.includes('font-rebuild') && condition.includes('workflow_dispatch');
  });
  if (guardedJobs.length === 0) {
    problems.push('没有任何 job 用 if 守卫 font-rebuild 标签 + workflow_dispatch（labeled 事件对任何标签都会触发）');
  }

  const runs = jobRuns(doc);
  const uses = allUses(doc);

  if (!uses.some((uses) => uses.startsWith('actions/setup-node'))) problems.push('缺少 actions/setup-node 步骤');
  if (!uses.some((uses) => uses.startsWith('actions/setup-python'))) {
    problems.push('缺少 actions/setup-python 步骤（font_ops.py 依赖 fontTools + brotli）');
  }
  if (!runs.some((run) => run.includes('npm ci'))) problems.push('缺少 npm ci');
  if (!uses.some((uses) => uses.startsWith('actions/checkout'))) problems.push('缺少 actions/checkout');

  const buildRuns = runs.filter((run) => run.includes('npm run font:build'));
  if (buildRuns.length === 0) {
    problems.push('缺少 npm run font:build 步骤');
  } else {
    const build = buildRuns.join('\n');
    if (!build.includes('--skip-fetch')) {
      problems.push('font:build 必须带 --skip-fetch（源字体由单独的 font:fetch 步骤负责）');
    }
    if (!build.includes('--force')) {
      problems.push('font:build 必须带 --force：否则 font:subset 增量短路，复核步骤什么都没验证');
    }
  }
  if (!runs.some((run) => run.includes('npm run font:fetch'))) {
    problems.push('缺少 npm run font:fetch：源字体不入库，冷缓存时必须先下载并校验 sha256');
  }

  // 清单不进 git diff，所以必须有独立的清单一致性步骤。
  const manifestSteps = allSteps(doc).filter((step) => String(at(step, 'run') ?? '').includes('npm run font:check'));
  if (manifestSteps.length === 0) {
    problems.push('缺少 npm run font:check 步骤：清单不进 git diff，manifest 与 116 面/输入的同源必须由它校验');
  }
  for (const step of manifestSteps) {
    if (at(step, 'continue-on-error') === true) problems.push('font:check 步骤不能 continue-on-error');
  }

  // 产物比对步骤：数组声明 + 不放宽 + 不写死路径。
  const verifySteps = allSteps(doc).filter((step) =>
    String(at(step, 'run') ?? '').includes('git diff --exit-code')
  );
  if (verifySteps.length === 0) {
    problems.push('缺少 git diff --exit-code 产物比对步骤');
  } else {
    const step = verifySteps[0];
    const run = String(at(step, 'run') ?? '');
    if (at(step, 'continue-on-error') === true) {
      problems.push('产物比对步骤不能 continue-on-error（比对会恒绿）');
    }
    if (String(at(step, 'shell') ?? '') !== 'bash') {
      problems.push('产物比对步骤应显式 shell: bash（paths 数组依赖 bash 语法）');
    }
    if (/\|\|\s*(?:true|exit\s+0)\b/.test(run)) {
      problems.push('产物比对步骤不能出现 || true / || exit 0（会把失败吞掉）');
    }
    if (/\bset\s+\+e\b/.test(run)) problems.push('产物比对步骤不能 set +e');

    const paths = extractBashArray(run, 'paths');
    if (!paths) {
      problems.push('产物比对步骤必须用 paths=(...) 数组声明待比对路径');
    } else {
      for (const artifact of FONT_ARTIFACTS) {
        if (!paths.includes(artifact)) problems.push(`paths 数组缺少 ${artifact}`);
      }
      for (const forbidden of FONT_DIFF_FORBIDDEN) {
        if (paths.includes(forbidden)) {
          problems.push(
            `paths 数组不能包含 ${forbidden}：generatedAt / pythonToolchain 每次重建都会变，比对比定失败`
          );
        }
      }
    }
    if (!run.includes('git add -N')) {
      problems.push('缺少 git add -N：新增的 untracked 分片 git diff 看不到');
    }
    if (!/git diff --exit-code[\s\S]*?\$\{paths\[@\]\}/.test(run)) {
      problems.push('git diff --exit-code 必须遍历 "${paths[@]}"，不能写死路径（写死后数组断言会假绿）');
    }
  }

  const concurrency = asObject(at(doc, 'concurrency'));
  if (!at(concurrency, 'group')) problems.push('缺少 concurrency.group');
  if (at(concurrency, 'cancel-in-progress') !== true) problems.push('concurrency.cancel-in-progress 应为 true');

  if (String(at(doc, 'permissions', 'contents') ?? '') !== 'read') {
    problems.push('permissions.contents 应为 read（本工作流只读仓库）');
  }

  return problems;
};

// ---------------------------------------------------------------------------
// 契约：ci.yml
// ---------------------------------------------------------------------------

/** paths-ignore 里出现这些模式会把 content/** 的站点内容一起跳过。 */
const CI_FORBIDDEN_IGNORES = ['**/*.md', '**.md', '**/*', 'content/**'];

/**
 * @param {Record<string, unknown>} doc
 * @returns {string[]}
 */
export const collectCiContractProblems = (doc) => {
  const problems = [];
  const triggers = asObject(at(doc, 'on'));

  const pushBranches = asArray(at(triggers, 'push', 'branches')).map(String);
  if (pushBranches.includes('demo')) {
    problems.push('on.push.branches 不应包含 demo：demo 部署归 pages.yml（否则一次推送跑 2 个 workflow）');
  }
  if (pushBranches.length === 0) problems.push('on.push.branches 为空');

  const prBranches = asArray(at(triggers, 'pull_request', 'branches')).map(String);
  if (prBranches.includes('demo')) problems.push('on.pull_request.branches 不应包含 demo');

  // 触发器里任何位置提到 demo 都视为重复触发源。
  if (JSON.stringify(triggers).includes('demo')) problems.push('on 触发器里仍出现 demo');

  for (const label of ['push', 'pull_request']) {
    const ignores = asArray(at(triggers, label, 'paths-ignore')).map(String);
    if (ignores.length === 0) problems.push(`on.${label} 缺少 paths-ignore`);
    if (!ignores.includes('docs/**')) problems.push(`on.${label}.paths-ignore 应包含 docs/**（文档不进站点产物）`);
    for (const forbidden of CI_FORBIDDEN_IGNORES) {
      if (ignores.includes(forbidden)) {
        problems.push(
          `on.${label}.paths-ignore 不能包含 ${forbidden}：content/** 里的 markdown 是站点内容（会进字符集与字体分片）`
        );
      }
    }
  }

  const concurrency = asObject(at(doc, 'concurrency'));
  if (!at(concurrency, 'group')) problems.push('缺少 concurrency.group');
  if (at(concurrency, 'cancel-in-progress') !== true) problems.push('concurrency.cancel-in-progress 应为 true');

  const verifySteps = allSteps(doc).filter((step) => String(at(step, 'run') ?? '').includes('npm run ci'));
  if (verifySteps.length === 0) {
    problems.push('ci.yml 的 verify job 应继续跑 npm run ci');
  }
  for (const step of verifySteps) {
    if (at(step, 'continue-on-error') === true) problems.push('npm run ci 步骤不能 continue-on-error');
  }
  for (const [jobId, job] of jobsOf(doc)) {
    if (at(job, 'continue-on-error') === true) problems.push(`ci.yml 的 job ${jobId} 不能 continue-on-error`);
  }

  const uses = allUses(doc);
  for (const deployAction of ['actions/deploy-pages', 'actions/upload-pages-artifact']) {
    if (uses.some((use) => use.startsWith(deployAction))) {
      problems.push(`ci.yml 不应包含 ${deployAction}：部署归 pages.yml`);
    }
  }

  if (String(at(doc, 'permissions', 'contents') ?? '') !== 'read') {
    problems.push('permissions.contents 应为 read');
  }

  return problems;
};

// ---------------------------------------------------------------------------
// 契约：pages.yml（摘掉 ci 的 demo 触发后，demo 仍要能部署）
// ---------------------------------------------------------------------------

/**
 * @param {Record<string, unknown>} doc
 * @returns {string[]}
 */
export const collectPagesContractProblems = (doc) => {
  const problems = [];
  const triggers = asObject(at(doc, 'on'));
  const pushBranches = asArray(at(triggers, 'push', 'branches')).map(String);
  if (!pushBranches.includes('demo')) {
    problems.push('pages.yml 的 on.push.branches 必须包含 demo：ci 摘掉 demo 后，部署只能靠它');
  }
  if (!('workflow_dispatch' in triggers)) {
    problems.push('pages.yml 应保留 workflow_dispatch（手动发布）');
  }
  const uses = allUses(doc);
  if (!uses.some((use) => use.startsWith('actions/deploy-pages'))) {
    problems.push('pages.yml 缺少 actions/deploy-pages');
  }
  return problems;
};

// ---------------------------------------------------------------------------
// 自检：在真实 workflow 文本上做变异，证明断言不是「怎么都绿」
// ---------------------------------------------------------------------------

const readWorkflowText = (relativePath) => readFileSync(path.join(ROOT, relativePath), 'utf8');

/** 把一段 workflow 文本解析后跑对应契约，返回问题列表。 */
const fontProblems = (text) => collectFontContractProblems(parseYaml(text));
const ciProblems = (text) => collectCiContractProblems(parseYaml(text));
const pagesProblems = (text) => collectPagesContractProblems(parseYaml(text));

const SELF_TESTS = () => {
  const font = readWorkflowText(FONT_WORKFLOW);
  const ci = readWorkflowText(CI_WORKFLOW);
  const pages = readWorkflowText(PAGES_WORKFLOW);
  return [
    {
      name: '正例：三份真实 workflow 通过（断言不是恒红）',
      run: () => fontProblems(font).length === 0 && ciProblems(ci).length === 0 && pagesProblems(pages).length === 0
    },
    {
      name: 'font.yml 变异：paths 数组删掉 public/fonts → 必须报错',
      run: () => {
        const mutated = font.replace(/^\s*public\/fonts\s*$/m, '');
        return fontProblems(mutated).some((problem) => problem.includes('public/fonts'));
      }
    },
    {
      name: 'font.yml 变异：verify step 加 continue-on-error → 必须报错',
      run: () => {
        const mutated = font.replace(
          /(      - name: Verify committed font artifacts\n)/,
          '$1        continue-on-error: true\n'
        );
        return fontProblems(mutated).some((problem) => problem.includes('continue-on-error'));
      }
    },
    {
      name: 'font.yml 变异：git diff 后接 || true → 必须报错',
      run: () => {
        const mutated = font.replace(
          'git diff --exit-code -- "${paths[@]}"; then',
          'git diff --exit-code -- "${paths[@]}" || true; then'
        );
        return fontProblems(mutated).some((problem) => problem.includes('|| true'));
      }
    },
    {
      name: 'font.yml 变异：删掉 git add -N → 必须报错',
      run: () => {
        const mutated = font.replace(/^\s*git add -N[^\n]*\n/m, '');
        return fontProblems(mutated).some((problem) => problem.includes('git add -N'));
      }
    },
    {
      name: 'font.yml 变异：paths 数组加上 tools/font-manifest.json → 必须报错',
      run: () => {
        const mutated = font.replace(
          /^(\s*tools\/charset-roles\.json\s*\n)/m,
          '$1            tools/font-manifest.json\n'
        );
        return fontProblems(mutated).some((problem) => problem.includes('tools/font-manifest.json'));
      }
    },
    {
      name: 'font.yml 变异：删掉 font:check 步骤 → 必须报错',
      run: () => {
        const mutated = font.replace('run: npm run font:check', 'run: echo skipped');
        return fontProblems(mutated).some((problem) => problem.includes('font:check'));
      }
    },
    {
      name: 'font.yml 变异：git diff 写死路径不用数组 → 必须报错',
      run: () => {
        const mutated = font.replace(
          'git diff --exit-code -- "${paths[@]}"; then',
          'git diff --exit-code -- public/fonts; then'
        );
        return fontProblems(mutated).some((problem) => problem.includes('paths[@]'));
      }
    },
    {
      name: 'font.yml 变异：加 push 触发 → 必须报错',
      run: () => {
        const mutated = font.replace('  workflow_dispatch:\n', '  workflow_dispatch:\n  push:\n');
        return fontProblems(mutated).some((problem) => problem.includes('push'));
      }
    },
    {
      name: 'ci.yml 变异：push 带回 demo → 必须报错',
      run: () => {
        const mutated = ci.replace('branches: [main]', 'branches: [main, demo]');
        return ciProblems(mutated).some((problem) => problem.includes('demo'));
      }
    },
    {
      name: 'ci.yml 变异：paths-ignore 用 **/*.md（会跳过 content）→ 必须报错',
      run: () => {
        const mutated = ci.replace(/- '\*\.md'/g, "- '**/*.md'");
        return ciProblems(mutated).some((problem) => problem.includes('content/**'));
      }
    },
    {
      name: 'ci.yml 变异：去掉 concurrency 取消策略 → 必须报错',
      run: () => {
        const mutated = ci.replace('cancel-in-progress: true', 'cancel-in-progress: false');
        return ciProblems(mutated).some((problem) => problem.includes('concurrency'));
      }
    },
    {
      name: 'pages.yml 变异：去掉 demo 触发 → 必须报错',
      run: () => {
        const mutated = pages.replace('branches: [demo]', 'branches: [main]');
        return pagesProblems(mutated).some((problem) => problem.includes('demo'));
      }
    }
  ];
};

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

const readWorkflow = (relativePath) => parseYaml(readWorkflowText(relativePath));

const runSelfTests = () => {
  const failures = [];
  const selfTests = SELF_TESTS();
  for (const selfTest of selfTests) {
    let ok = false;
    try {
      ok = selfTest.run();
    } catch (error) {
      failures.push(`${selfTest.name}（抛错: ${error.message}）`);
      continue;
    }
    if (!ok) failures.push(selfTest.name);
  }
  return { failures, count: selfTests.length };
};

const main = () => {
  const { failures, count } = runSelfTests();
  if (failures.length > 0) {
    console.error('[check-ci-contract] 检查脚本自检失败：');
    for (const failure of failures) console.error(`- ${failure}`);
    process.exit(1);
  }

  const font = readWorkflow(FONT_WORKFLOW);
  const ci = readWorkflow(CI_WORKFLOW);
  const pages = readWorkflow(PAGES_WORKFLOW);

  const reports = [
    { file: FONT_WORKFLOW, problems: collectFontContractProblems(font) },
    { file: CI_WORKFLOW, problems: collectCiContractProblems(ci) },
    { file: PAGES_WORKFLOW, problems: collectPagesContractProblems(pages) }
  ];

  const errors = reports.flatMap(({ file, problems }) => problems.map((problem) => `${file}: ${problem}`));
  if (errors.length > 0) {
    for (const error of errors) console.error(`[check-ci-contract] error: ${error}`);
    console.error(`[check-ci-contract] ${errors.length} 项失败`);
    process.exit(1);
  }

  const fontJobCount = jobsOf(font).length;
  const fontSteps = jobsOf(font).reduce((total, [, job]) => total + stepsOf(job).length, 0);
  console.log(
    `[check-ci-contract] OK：${count} 条自检通过；` +
      `${FONT_WORKFLOW}（workflow_dispatch + font-rebuild label，${fontJobCount} job / ${fontSteps} steps，` +
      `${FONT_ARTIFACTS.length} 条产物路径走 paths 数组 + font:check 校验清单）；` +
      `${CI_WORKFLOW}（仅 main、concurrency、paths-ignore）；` +
      `${PAGES_WORKFLOW}（demo 部署）`
  );
};

const isEntryPoint = () => {
  const entry = process.argv[1];
  return Boolean(entry) && path.resolve(entry) === fileURLToPath(import.meta.url);
};

if (isEntryPoint()) main();
