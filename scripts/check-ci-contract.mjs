import { existsSync, readFileSync } from 'node:fs';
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
      每个 job 有 timeout-minutes、env 有 NODE_OPTIONS 堆上限；
      test:fixtures 生成后必须 `git diff --exit-code -- tests/fixtures` 零 diff；
      另有独立的 `vitest run --coverage` 步骤；
   3. coverage 门禁跨文件成立：package.json 装了 @vitest/coverage-v8 且 verify 链先跑
      test:fixtures，vitest.config.ts 配了 v8 provider 与四项阈值——任一处缺失都会让
      覆盖率「不跑」或「跑了也恒绿」，这正是只在 CI 里红、本地门禁抓不到的配置漂移；
   4. pages.yml 仍负责 demo 部署：从 ci.yml 摘掉 demo 不会让 demo 不再发布。

   YAML 用自己的最小解析器（只支持这几类 workflow 用到的子集），不引第三方依赖：
   运行期依赖也不该为检查脚本增加；package.json / vitest.config.ts 只按文本判断，
   不执行 TypeScript。 */

const ROOT = process.cwd();
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');

const FONT_WORKFLOW = '.github/workflows/font.yml';
const CI_WORKFLOW = '.github/workflows/ci.yml';
const PAGES_WORKFLOW = '.github/workflows/pages.yml';
const PACKAGE_JSON = 'package.json';
const VITEST_CONFIG = 'vitest.config.ts';

/** coverage 门禁要求的四项全局阈值（缺一项等于该项不设防）。 */
const COVERAGE_THRESHOLDS = ['statements', 'branches', 'functions', 'lines'];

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
  // 私有站可以把字体重建复核也收成「只手动」：没有 pull_request 触发器时不再要求标签触发。
  const fontManualOnly = !('pull_request' in triggers) && !('push' in triggers);
  if (!fontManualOnly) {
    const prTypes = asArray(at(triggers, 'pull_request', 'types')).map(String);
    if (!prTypes.includes('labeled')) {
      problems.push('on.pull_request.types 必须包含 labeled（用 font-rebuild 标签触发）');
    }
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

  // CI 允许「只手动触发」：有些站点（尤其私有站）不想让每次推送都跑整条流水线。
  // 手动模式下没有 push/pull_request 触发器，触发条件相关的断言整段跳过；
  // job / 步骤层面的契约（concurrency、timeout、fixtures 零 diff、coverage、npm run ci）继续校验。
  const manualOnly = 'workflow_dispatch' in triggers
    && !('push' in triggers) && !('pull_request' in triggers) && !('schedule' in triggers);

  if (!manualOnly) {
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
  } else if (JSON.stringify(triggers).includes('demo')) {
    problems.push('on 触发器里仍出现 demo');
  }

  const concurrency = asObject(at(doc, 'concurrency'));
  if (!at(concurrency, 'group')) problems.push('缺少 concurrency.group');
  if (at(concurrency, 'cancel-in-progress') !== true) problems.push('concurrency.cancel-in-progress 应为 true');

  // 卡死时 runner 要能自释放：GitHub 默认 job 上限是 6 小时，对这条十几分钟的流水线太松。
  for (const [jobId, job] of jobsOf(doc)) {
    const timeout = Number(at(job, 'timeout-minutes'));
    if (!Number.isInteger(timeout) || timeout <= 0) {
      problems.push(`job ${jobId} 缺少正的 timeout-minutes（卡死时 runner 要能自释放）`);
    }
  }

  // 构建 + 全量测试 + coverage 同进程链式跑，默认堆上限会偶发 OOM；值必须与本地一致。
  const nodeOptions = String(at(at(doc, 'env'), 'NODE_OPTIONS') ?? '');
  if (!nodeOptions.includes('--max-old-space-size=4096')) {
    problems.push('env.NODE_OPTIONS 必须含 --max-old-space-size=4096（与本地同上限，避免 CI OOM）');
  }

  // tests/fixtures 是提交进仓库的测试输入：test:fixtures 按 dist 重新生成后必须零 diff。
  const steps = allSteps(doc);
  const stepRun = (step) => String(at(step, 'run') ?? '');
  const fixtureDiffSteps = steps.filter((step) =>
    /git diff --exit-code\s+--\s+tests\/fixtures/.test(stepRun(step))
  );
  if (fixtureDiffSteps.length === 0) {
    problems.push('缺少 git diff --exit-code -- tests/fixtures 步骤：快照必须与构建产物零 diff');
  } else {
    for (const step of fixtureDiffSteps) {
      const run = stepRun(step);
      if (at(step, 'continue-on-error') === true) problems.push('fixtures 零 diff 步骤不能 continue-on-error');
      if (/\|\|\s*(?:true|exit\s+0)\b/.test(run)) problems.push('fixtures 零 diff 步骤不能 || true（会把失败吞掉）');
    }
    // 顺序：必须先由 verify/test:fixtures 重新生成，再比对；否则拿旧快照比对会假绿。
    const diffIndex = steps.indexOf(fixtureDiffSteps[0]);
    const generateIndex = steps.findIndex((step) => /npm run (?:ci|verify|test:fixtures)\b/.test(stepRun(step)));
    if (generateIndex === -1) {
      problems.push('缺少生成 fixtures 的步骤（npm run test:fixtures / npm run ci）：零 diff 会拿旧快照假绿');
    } else if (generateIndex > diffIndex) {
      problems.push('fixtures 零 diff 步骤必须在生成步骤之后');
    }
  }

  // 覆盖率只在 CI 跑：本地 verify 保持快，但阈值必须真的被这一步踩到。
  const coverageSteps = steps.filter((step) => /vitest run\b[^\n]*--coverage/.test(stepRun(step)));
  if (coverageSteps.length === 0) {
    problems.push('缺少 npx vitest run --coverage 步骤：覆盖率阈值要进 CI 才拦得住倒退');
  }
  for (const step of coverageSteps) {
    if (at(step, 'continue-on-error') === true) problems.push('coverage 步骤不能 continue-on-error');
  }

  const verifySteps = steps.filter((step) => stepRun(step).includes('npm run ci'));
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
// 契约：coverage 门禁（workflow + package.json + vitest.config.ts 三处同源）
// ---------------------------------------------------------------------------

/**
 * workflow 里跑 `vitest run --coverage` 只是「有没有跑」，能不能跑起来、跑起来有没有阈值
 * 分散在另外两个文件里。用文本 + JSON 断言把它们绑在一起，避免出现「CI 绿但覆盖率没生效」。
 *
 * @param {Record<string, unknown>} packageJson
 * @param {string} vitestConfigText
 * @returns {string[]}
 */
export const collectCoverageGateProblems = (packageJson, vitestConfigText) => {
  const problems = [];
  const scripts = asObject(at(packageJson, 'scripts'));

  // 依赖只在 devDependencies：CI `npm ci` 装不到 provider 时，coverage 步会直接报错退出。
  const coverageDependency = at(packageJson, 'devDependencies', '@vitest/coverage-v8');
  if (!coverageDependency) {
    problems.push(`${PACKAGE_JSON} 的 devDependencies 缺少 @vitest/coverage-v8：vitest --coverage 会直接报 provider 缺失`);
  }

  // CI 的 fixtures 零 diff 依赖 verify 链先重新生成快照；这里把「生成过」钉死在脚本链上。
  if (!String(scripts.verify ?? '').includes('npm run test:fixtures')) {
    problems.push(`${PACKAGE_JSON} 的 verify 链必须包含 npm run test:fixtures：否则 CI 的 fixtures 零 diff 拿旧快照比对`);
  }

  // 只认 v8：istanbul 需要额外的插桩依赖，本仓没有也不该在 CI 里临时装。
  if (!/provider:\s*'v8'/.test(vitestConfigText)) {
    problems.push(`${VITEST_CONFIG} 的 coverage.provider 应为 v8（ci.yml 用 vitest run --coverage）`);
  }
  // 阈值必须四项齐全且为正数：少一项或写成 0，等于那一项不设防。
  for (const threshold of COVERAGE_THRESHOLDS) {
    const matched = new RegExp(`\\b${threshold}:\\s*(\\d+)`).exec(vitestConfigText);
    const value = matched ? Number(matched[1]) : 0;
    if (!Number.isFinite(value) || value <= 0) {
      problems.push(`${VITEST_CONFIG} 缺少正的 coverage.thresholds.${threshold}`);
    }
  }
  // 统计范围：判断逻辑集中在 src/lib 与 scripts，缺一边就说明阈值分母被换掉了。
  // 只看 coverage 段的 include 数组（test.include 在前面，不能整文件取第一个），
  // 也不用全文 includes：注释里也提到这两个目录，全文匹配会假绿。
  const coverageSection = vitestConfigText.slice(vitestConfigText.indexOf('coverage:'));
  const includeBlock = /include:\s*\[([^\]]*)\]/.exec(coverageSection)?.[1] ?? '';
  for (const scope of ['src/lib', 'scripts']) {
    if (!includeBlock.includes(scope)) {
      problems.push(`${VITEST_CONFIG} 的 coverage.include 应覆盖 ${scope}`);
    }
  }

  return problems;
};

// ---------------------------------------------------------------------------
// 自检：在真实 workflow 文本上做变异，证明断言不是「怎么都绿」
// ---------------------------------------------------------------------------

const readText = (relativePath) => readFileSync(path.join(ROOT, relativePath), 'utf8');
const readJsonFile = (relativePath) => JSON.parse(readText(relativePath));

/**
 * pages.yml 是否适用：站点可能部署在 Forgejo / Netlify / 自建服务器，不装 GitHub Pages。
 * 文件不存在时这条契约整段跳过（不静默通过：结论行里会写明「未启用」）。
 */
const hasPagesWorkflow = () => existsSync(path.resolve(process.cwd(), PAGES_WORKFLOW));

/** 把一段 workflow 文本解析后跑对应契约，返回问题列表。 */
const fontProblems = (text) => collectFontContractProblems(parseYaml(text));
const ciProblems = (text) => collectCiContractProblems(parseYaml(text));
const pagesProblems = (text) => collectPagesContractProblems(parseYaml(text));

/**
 * 变异自检用的「标准 ci.yml」样本。
 *
 * 自检要证明「这些断言不是恒绿」：必须能拿一份合规样本做定点变异。
 * 不能直接拿仓库自己的 ci.yml —— 站点可以把 CI 改成只手动触发，
 * 那时 `branches: [main]` 之类锚点不存在，变异退化成空操作，自检会假失败。
 */
const CI_REFERENCE = [
  'name: ci',
  'on:',
  '  push:',
  '    branches: [main]',
  '    paths-ignore:',
  "      - 'docs/**'",
  "      - '*.md'",
  '  pull_request:',
  '    branches: [main]',
  '    paths-ignore:',
  "      - 'docs/**'",
  "      - '*.md'",
  'permissions:',
  '  contents: read',
  'concurrency:',
  '  group: ci-${{ github.ref }}',
  '  cancel-in-progress: true',
  'env:',
  '  NODE_OPTIONS: --max-old-space-size=4096',
  'jobs:',
  '  verify:',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 45',
  '    steps:',
  '      - name: Checkout',
  '        uses: actions/checkout@v4',
  '      - run: npm ci',
  '      - run: npm run ci',
  '      - run: git diff --exit-code -- tests/fixtures',
  '      - run: npx vitest run --coverage'
].join('\n');

const SELF_TESTS = () => {
  const font = readText(FONT_WORKFLOW);
  const ci = readText(CI_WORKFLOW);
  const pages = hasPagesWorkflow() ? readText(PAGES_WORKFLOW) : '';
  const packageJsonText = readText(PACKAGE_JSON);
  const packageJson = readJsonFile(PACKAGE_JSON);
  const vitestConfig = readText(VITEST_CONFIG);
  return [
    {
      name: '正例：真实 workflow / package.json / vitest.config.ts 全部通过（断言不是恒红）',
      run: () =>
        fontProblems(font).length === 0
        && ciProblems(ci).length === 0
        && (!pages || pagesProblems(pages).length === 0)
        && collectCoverageGateProblems(packageJson, vitestConfig).length === 0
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
      name: 'ci.yml 手动模式：只有 workflow_dispatch 时跳过触发条件断言，但 job 契约仍需成立',
      run: () => {
        const manual = [
          'name: ci',
          'on:',
          '  workflow_dispatch:',
          'permissions:',
          '  contents: read',
          'concurrency:',
          '  group: ci-${{ github.ref }}',
          '  cancel-in-progress: true',
          'env:',
          '  NODE_OPTIONS: --max-old-space-size=4096',
          'jobs:',
          '  verify:',
          '    runs-on: ubuntu-latest',
          '    timeout-minutes: 45',
          '    steps:',
          '      - run: npm run ci',
          '      - run: git diff --exit-code -- tests/fixtures',
          '      - run: npx vitest run --coverage'
        ].join('\n');
        const manualProblems = ciProblems(manual);
        // 手动模式下不应再要求 push / pull_request 的 paths-ignore。
        if (manualProblems.some((problem) => problem.includes('paths-ignore'))) return false;
        // 但 job 契约仍然生效：去掉 timeout 必须报错。
        const noTimeout = manual.replace('    timeout-minutes: 45\n', '');
        if (!ciProblems(noTimeout).some((problem) => problem.includes('timeout-minutes'))) return false;
        return manualProblems.length === 0;
      }
    },
    {
      name: 'ci.yml 变异：push 带回 demo → 必须报错',
      run: () => {
        const mutated = CI_REFERENCE.replace('branches: [main]', 'branches: [main, demo]');
        return ciProblems(mutated).some((problem) => problem.includes('demo'));
      }
    },
    {
      name: 'ci.yml 变异：paths-ignore 用 **/*.md（会跳过 content）→ 必须报错',
      run: () => {
        const mutated = CI_REFERENCE.replace(/- '\*\.md'/g, "- '**/*.md'");
        return ciProblems(mutated).some((problem) => problem.includes('content/**'));
      }
    },
    {
      name: 'ci.yml 变异：去掉 concurrency 取消策略 → 必须报错',
      run: () => {
        const mutated = CI_REFERENCE.replace('cancel-in-progress: true', 'cancel-in-progress: false');
        return ciProblems(mutated).some((problem) => problem.includes('concurrency'));
      }
    },
    {
      name: 'ci.yml 变异：删掉 job 的 timeout-minutes → 必须报错',
      run: () => {
        const mutated = CI_REFERENCE.replace(/^\s*timeout-minutes: \d+\n/m, '');
        return ciProblems(mutated).some((problem) => problem.includes('timeout-minutes'));
      }
    },
    {
      name: 'ci.yml 变异：NODE_OPTIONS 从 4096 降到 2048 → 必须报错',
      run: () => {
        const mutated = CI_REFERENCE.replace('--max-old-space-size=4096', '--max-old-space-size=2048');
        return ciProblems(mutated).some((problem) => problem.includes('NODE_OPTIONS'));
      }
    },
    {
      name: 'ci.yml 变异：fixtures 零 diff 步骤接 || true → 必须报错',
      run: () => {
        const mutated = CI_REFERENCE.replace(
          'run: git diff --exit-code -- tests/fixtures',
          'run: git diff --exit-code -- tests/fixtures || true'
        );
        return ciProblems(mutated).some((problem) => problem.includes('|| true'));
      }
    },
    {
      name: 'ci.yml 变异：删掉 fixtures 零 diff 步骤 → 必须报错',
      run: () => {
        const mutated = CI_REFERENCE.replace(
          '      - run: git diff --exit-code -- tests/fixtures',
          '      - run: echo skipped'
        );
        return ciProblems(mutated).some((problem) => problem.includes('tests/fixtures'));
      }
    },
    {
      name: 'ci.yml 变异：删掉 coverage 步骤的 --coverage → 必须报错',
      run: () => {
        const mutated = CI_REFERENCE.replace('      - run: npx vitest run --coverage', '      - run: npx vitest run');
        return ciProblems(mutated).some((problem) => problem.includes('coverage'));
      }
    },
    {
      name: 'package.json 变异：删掉 @vitest/coverage-v8 → 必须报错',
      run: () => {
        const mutated = JSON.parse(packageJsonText);
        delete mutated.devDependencies['@vitest/coverage-v8'];
        return collectCoverageGateProblems(mutated, vitestConfig).some((problem) =>
          problem.includes('@vitest/coverage-v8')
        );
      }
    },
    {
      name: 'package.json 变异：verify 链删掉 test:fixtures → 必须报错',
      run: () => {
        const mutated = JSON.parse(packageJsonText);
        mutated.scripts.verify = mutated.scripts.verify.replace('npm run test:fixtures && ', '');
        return collectCoverageGateProblems(mutated, vitestConfig).some((problem) =>
          problem.includes('test:fixtures')
        );
      }
    },
    {
      name: 'vitest.config.ts 变异：branches 阈值改成 0 → 必须报错',
      run: () => {
        const mutated = vitestConfig.replace('branches: 55', 'branches: 0');
        return collectCoverageGateProblems(packageJson, mutated).some((problem) =>
          problem.includes('thresholds.branches')
        );
      }
    },
    {
      name: 'vitest.config.ts 变异：coverage.include 去掉 scripts → 必须报错',
      run: () => {
        const mutated = vitestConfig.replace("'scripts/**/*.mjs'", "'src/**/*.mjs'");
        return collectCoverageGateProblems(packageJson, mutated).some((problem) =>
          problem.includes('coverage.include 应覆盖 scripts')
        );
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

const readWorkflow = (relativePath) => parseYaml(readText(relativePath));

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
  const pages = hasPagesWorkflow() ? readWorkflow(PAGES_WORKFLOW) : null;
  const packageJson = readJsonFile(PACKAGE_JSON);
  const vitestConfig = readText(VITEST_CONFIG);

  const reports = [
    { file: FONT_WORKFLOW, problems: collectFontContractProblems(font) },
    { file: CI_WORKFLOW, problems: collectCiContractProblems(ci) },
    ...(pages ? [{ file: PAGES_WORKFLOW, problems: collectPagesContractProblems(pages) }] : []),
    {
      file: `${PACKAGE_JSON} + ${VITEST_CONFIG}`,
      problems: collectCoverageGateProblems(packageJson, vitestConfig)
    }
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
      `${CI_WORKFLOW}（仅 main、concurrency、paths-ignore、timeout-minutes、NODE_OPTIONS、` +
      `fixtures 零 diff、vitest --coverage 步骤）；` +
      `${PAGES_WORKFLOW}（${pages ? 'demo 部署' : '未启用，跳过'}）；` +
      `coverage 门禁（@vitest/coverage-v8 + v8 provider + 四项阈值）`
  );
};

const isEntryPoint = () => {
  const entry = process.argv[1];
  return Boolean(entry) && path.resolve(entry) === fileURLToPath(import.meta.url);
};

if (isEntryPoint()) main();
