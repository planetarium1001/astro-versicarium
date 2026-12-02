#!/usr/bin/env node
/**
 * 内容语料机械校验：五个集合的字段、日期、链接、图片引用与写作约束。
 *
 * 为什么单独一条脚本：`npm run build` 会验证 frontmatter 类型，但「内容之间是否自洽」
 * （站内链接指向被删条目、示例字段残留、图片文件丢失、模板腔句子）只有跨条目扫描才能发现；
 * 内容整批重写或整条替换时，这条检查能在构建前给出可读的失败清单。
 *
 * 用法：
 *   node ./scripts/check-content-corpus.mjs                 # 校验当前仓库 content/
 *   node ./scripts/check-content-corpus.mjs --root <path>   # 校验另一个站点（如 .worktrees/demo）
 *   node ./scripts/check-content-corpus.mjs --quiet         # 只打印结论
 *   node ./scripts/check-content-corpus.mjs --date-range=2026-10-01..2026-12-31
 *                                                          # 限定条目日期窗口（发布节奏检查）
 *
 * 「示例内容」规则（不演示版本组）只在主题源仓库生效：站点实例的 `theme.json` 指向主题仓库，
 * 而自身 `origin` 是自己的仓库，两者不同；主题源仓库两者相同。判据见 `isThemeSourceRepo()`。
 * 这样真实站点用版本组不会被这条守卫误判，而主题仓库的示例内容仍然保持单一演示口径。
 *
 * 退出码：0 通过；1 有不合规项。
 */

import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseFrontmatter } from '@astrojs/markdown-remark';

const args = new Set(process.argv.slice(2));
const quiet = args.has('--quiet');
const rootArgIndex = process.argv.indexOf('--root');
const ROOT = path.resolve(rootArgIndex > 0 ? process.argv[rootArgIndex + 1] ?? '.' : '.');
const DATE_RANGE_ARG = process.argv.find((arg) => arg.startsWith('--date-range='));
const DATE_RANGE = (() => {
  if (!DATE_RANGE_ARG) return null;
  const [from, to] = DATE_RANGE_ARG.slice('--date-range='.length).split('..');
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/u.test(to ?? '')) {
    console.error('[check-content-corpus] --date-range 需要 YYYY-MM-DD..YYYY-MM-DD');
    process.exit(2);
  }
  return { from, to };
})();
const CONTENT_ROOT = path.join(ROOT, 'content');

const problems = [];

const listEntries = async (dir) => {
  const out = [];
  const entries = (await readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const direct = path.join(dir, entry.name, 'index.md');
    if (existsSync(direct)) {
      out.push({ id: entry.name, file: direct });
      continue;
    }
    // devlog 多一层项目目录
    const nested = await readdir(path.join(dir, entry.name), { withFileTypes: true }).catch(() => []);
    for (const child of nested) {
      if (!child.isDirectory()) continue;
      const nestedFile = path.join(dir, entry.name, child.name, 'index.md');
      if (existsSync(nestedFile)) out.push({ id: `${entry.name}/${child.name}`, file: nestedFile });
    }
  }
  return out;
};

const readEntry = async (file) => {
  const text = await readFile(file, 'utf8');
  const parsed = parseFrontmatter(text);
  return { data: parsed.frontmatter ?? {}, body: parsed.content ?? '' };
};

/** 去掉围栏代码块：示例里的图片/链接不是真引用。 */
const stripFences = (body) => body.replace(/^```[\s\S]*?^```/gmu, '');

const asDateText = (value) => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string') return value.trim();
  return '';
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?)?$/u;
/**
 * 示例内容仍然不演示「版本组」：旧版留档会把站点的内容量翻倍，且与「一篇一地址」的读法冲突。
 * 内容系列反过来是 0.2.6 之后补的演示：三篇同一系列的文章正好把系列字段、阅读次序与
 * 公开端的「系列名 N/M」都走一遍，所以 `series*` 不在禁用清单里。
 */
/**
 * 判断当前仓库是不是「主题源仓库」本身。
 *
 * 判据：`theme.json` 的 `repository` 与本仓 `origin` 指向同一个仓库。
 * - 主题源仓库：两者相同（`theme.json` 是自引用）；
 * - 站点实例：`theme.json` 指主题仓库，`origin` 指站点自己的仓库。
 *
 * 读不到 git / 没有 origin / 没有 theme.json 时按「不是主题源仓库」处理：
 * 宁可少报一条示例内容规则，也不要让真实站点被误判。
 */
const isThemeSourceRepo = () => {
  try {
    const themePath = path.join(ROOT, 'theme.json');
    if (!existsSync(themePath)) return false;
    const theme = JSON.parse(readFileSync(themePath, 'utf8'));
    const declared = String(theme?.repository ?? '').trim();
    if (!declared) return false;
    const remote = execFileSync('git', ['-C', ROOT, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (!remote) return false;
    // 归一化：去掉协议、`git@`、`.git` 后缀与末尾斜杠，只比 host/owner/repo。
    const normalize = (value) =>
      String(value)
        .trim()
        .replace(/^git@([^:]+):/u, '$1/')
        .replace(/^[a-z]+:\/\//iu, '')
        .replace(/\.git$/u, '')
        .replace(/\/+$/u, '')
        .toLowerCase();
    return normalize(declared) === normalize(remote);
  } catch {
    return false;
  }
};

const THEME_SOURCE_REPO = isThemeSourceRepo();

const BANNED_DEMO_FIELDS = [
  'versionGroup',
  'versionLabel',
  'versionName',
  'versionSummary',
  'versionOrder'
];

const collections = ['blog', 'bits', 'projects', 'devlog', 'about'];
const entries = {};
for (const collection of collections) {
  entries[collection] = collection === 'about'
    ? [{ id: 'about', file: path.join(CONTENT_ROOT, 'about', 'index.md') }].filter((entry) => existsSync(entry.file))
    : await listEntries(path.join(CONTENT_ROOT, collection));
}

const blogIds = new Set(entries.blog.map((entry) => entry.id));
/** 系列 → 成员，用于成组与次序一致性检查。 */
const seriesMembers = new Map();

for (const [collection, list] of Object.entries(entries)) {
  if (list.length === 0) {
    problems.push(`${collection}: 至少需要一个条目（about 需要一个 content/about/index.md）`);
    continue;
  }
  for (const entry of list) {
    const { data, body } = await readEntry(entry.file);
    const label = `${collection}/${entry.id}`;
    if (collection === 'about') {
      if (Object.keys(data).length > 0) problems.push(`${label}: 关于页不应写 frontmatter`);
      if (body.trim().length < 200) problems.push(`${label}: 正文过短（<200 字）`);
      continue;
    }

    if (typeof data.title !== 'string' || !data.title.trim()) problems.push(`${label}: 缺少 title`);
    if (typeof data.description !== 'string' || !data.description.trim()) {
      problems.push(`${label}: 缺少 description`);
    }
    const date = asDateText(data.date);
    const calendarDate = date.slice(0, 10);
    if (!DATE_RE.test(date)) problems.push(`${label}: date 不是受支持的日期写法（${date || '空'}）`);
    if (DATE_RANGE && /^\d{4}-\d{2}-\d{2}$/u.test(calendarDate)
      && (calendarDate < DATE_RANGE.from || calendarDate > DATE_RANGE.to)) {
      problems.push(`${label}: date ${calendarDate} 不在窗口 ${DATE_RANGE.from}..${DATE_RANGE.to} 内`);
    }
    if (data.publishedAt != null && !DATE_RE.test(asDateText(data.publishedAt))) {
      problems.push(`${label}: publishedAt 不是受支持的日期写法`);
    }
    if (data.updatedAt != null && !DATE_RE.test(asDateText(data.updatedAt))) {
      problems.push(`${label}: updatedAt 不是受支持的日期写法`);
    }
    if (data.timezone != null) {
      const timezone = String(data.timezone).trim();
      if (!timezone) problems.push(`${label}: timezone 为空；跟随站点时区请整行删掉`);
    }

    const banned = !THEME_SOURCE_REPO || collection === 'projects' ? [] : BANNED_DEMO_FIELDS;
    for (const field of banned) {
      if (Object.prototype.hasOwnProperty.call(data, field)) {
        problems.push(`${label}: 示例内容不再演示 ${field}（版本组字段仍受支持，但示例内容不保留版本组）`);
      }
    }

    // 内容系列：三篇成组才演示得出来，单篇挂 series 只会得到「1/1」。
    if (data.series != null) {
      const series = String(data.series).trim();
      if (!series) problems.push(`${label}: series 为空；不加入系列请整行删掉`);
      if (data.seriesName != null && !String(data.seriesName).trim()) {
        problems.push(`${label}: seriesName 为空；缺省回退 series，不必写空串`);
      }
      const order = data.seriesOrder;
      if (order != null && (!Number.isInteger(order) || order < 0)) {
        problems.push(`${label}: seriesOrder 应为非负整数`);
      }
      seriesMembers.set(series, [...(seriesMembers.get(series) ?? []), { label, name: data.seriesName ?? null, order: order ?? null }]);
    } else if (data.seriesName != null || data.seriesOrder != null) {
      problems.push(`${label}: seriesName / seriesOrder 只对系列成员有意义，缺少 series`);
    }

    if (collection === 'projects') {
      if (typeof data.slug !== 'string' || !data.slug.trim()) problems.push(`${label}: 缺少项目 slug`);
      if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/u.test(String(data.versionLabel ?? ''))) {
        problems.push(`${label}: versionLabel 应为 x.y.z 形式`);
      }
    }

    const bodyForRefs = stripFences(body);
    for (const match of bodyForRefs.matchAll(/\]\((\/blog\/[^)\s#]+)/gu)) {
      const id = decodeURIComponent(match[1].replace(/^\//u, '').replace(/\/$/u, '')).split('/').slice(1).join('/');
      if (id && !blogIds.has(id)) problems.push(`${label}: 站内链接目标不存在 /blog/${id}/`);
    }
    for (const match of bodyForRefs.matchAll(/(?:!\[[^\]]*\]\(|(?:src|href)=")([^)"\s]+\.(?:png|jpe?g|webp|avif|svg|gif))"/gu)) {
      const src = match[1];
      if (/^https?:/u.test(src) || src.startsWith('/')) continue;
      if (!existsSync(path.join(path.dirname(entry.file), src))) {
        problems.push(`${label}: 正文引用的图片不存在 ${src}`);
      }
    }
    for (const key of ['image', 'icon', 'ogImage']) {
      const value = data[key];
      if (typeof value !== 'string' || !value.trim() || /^https?:/u.test(value)) continue;
      if (!existsSync(path.join(path.dirname(entry.file), value))) {
        problems.push(`${label}: frontmatter ${key} 引用的图片不存在 ${value}`);
      }
    }

    for (const flag of ['本文介绍', '我们实现了', 'TODO', '待补充']) {
      if (body.includes(flag)) problems.push(`${label}: 正文出现模板腔或未完成标记「${flag}」`);
    }
  }
}

// 系列成组检查：至少三篇才算演示，成员共享同一个 seriesName，seriesOrder 不重复。
for (const [series, members] of seriesMembers) {
  if (members.length < 3) {
    problems.push(`series ${series}: 只有 ${members.length} 篇；示例内容用三篇一组演示系列阅读`);
    continue;
  }
  const names = new Set(members.map((member) => member.name).filter((name) => name != null));
  if (names.size > 1) {
    problems.push(`series ${series}: seriesName 不一致（${[...names].join(' / ')}）`);
  }
  const orders = members.map((member) => member.order).filter((order) => order != null);
  if (new Set(orders).size !== orders.length) {
    problems.push(`series ${series}: seriesOrder 有重复（${orders.join(', ')}）`);
  }
}

const summary = Object.fromEntries(
  Object.entries(entries).map(([collection, list]) => [collection, list.length])
);

if (!quiet) console.log(`[check-content-corpus] ${summary ? JSON.stringify(summary) : ''}`);

if (problems.length > 0) {
  console.error(`[check-content-corpus] FAIL ${problems.length} 项（root=${ROOT}）`);
  for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(`[check-content-corpus] OK：${collections.length} 个集合、${Object.values(summary).reduce((sum, count) => sum + count, 0)} 个条目（root=${ROOT}）`);
