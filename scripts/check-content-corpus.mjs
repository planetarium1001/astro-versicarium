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

import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseFrontmatter } from '@astrojs/markdown-remark';
import { isThemeSourceRepo } from './lib/repo-identity.mjs';

const rawArgs = process.argv.slice(2);
const args = new Set(rawArgs);
const quiet = args.has('--quiet');
const resolveRootArg = () => {
  const eqArg = rawArgs.find((arg) => arg.startsWith('--root='));
  if (eqArg !== undefined) {
    const value = eqArg.slice('--root='.length).trim();
    if (!value || value.startsWith('-')) {
      console.error('[check-content-corpus] --root 需要有效目录路径，不能以 - 开头');
      process.exit(2);
    }
    return path.resolve(value);
  }
  const rootArgIndex = rawArgs.indexOf('--root');
  if (rootArgIndex !== -1) {
    const value = (rawArgs[rootArgIndex + 1] ?? '').trim();
    if (!value || value.startsWith('-')) {
      console.error('[check-content-corpus] --root 需要有效目录路径，不能以 - 开头');
      process.exit(2);
    }
    return path.resolve(value);
  }
  return path.resolve('.');
};
const ROOT = resolveRootArg();
const DATE_RANGE_ARG = rawArgs.find((arg) => arg.startsWith('--date-range='));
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

/** 去掉围栏代码块（支持缩进围栏与 `~~~`）与行内反引号：示例里的图片/链接不是真引用。 */
const stripFences = (body) =>
  body
    .replace(/^([ \t]*)(`{3,}|~{3,})[\s\S]*?^\1\2[^\n]*$/gmu, '')
    .replace(/`[^`\n]+`/gu, '');

const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/gu;
const HTML_ATTR_RE = /(?:src|href)=["']([^"'\s]+)["']/gu;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|avif|svg|gif)$/iu;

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
const THEME_SOURCE_REPO = isThemeSourceRepo(ROOT);

const BANNED_DEMO_FIELDS = [
  'versionGroup',
  'versionLabel',
  'versionName',
  'versionSummary',
  'versionOrder'
];
const BANNED_PROSE_FLAGS = [
  '本文介绍',
  '我们实现了',
  '在本文中',
  '综上所述',
  '总而言之',
  'TODO',
  '待补充'
];

const collections = ['blog', 'bits', 'projects', 'devlog', 'about'];
const entries = {};
for (const collection of collections) {
  entries[collection] = collection === 'about'
    ? [{ id: 'about', file: path.join(CONTENT_ROOT, 'about', 'index.md') }].filter((entry) => existsSync(entry.file))
    : await listEntries(path.join(CONTENT_ROOT, collection));
}

const parsedEntries = new Map();
for (const list of Object.values(entries)) {
  for (const entry of list) {
    parsedEntries.set(entry.file, await readEntry(entry.file));
  }
}

const blogIds = new Set();
for (const entry of entries.blog) {
  const { data } = parsedEntries.get(entry.file);
  if (data.draft === true) continue;
  const slug = typeof data.slug === 'string' ? data.slug.trim() : '';
  const inVersionGroup = typeof data.versionGroup === 'string' && Boolean(data.versionGroup.trim());
  if (!inVersionGroup && slug) {
    blogIds.add(slug);
  } else {
    blogIds.add(entry.id);
    if (slug) blogIds.add(slug);
  }
}

/** 系列 → 成员，用于成组与次序一致性检查。 */
const seriesMembers = new Map();
/** 版本组 → 成员，用于非主题源分支的版本组成组、版本号与 slug 一致性检查。 */
const versionGroupMembers = new Map();

for (const [collection, list] of Object.entries(entries)) {
  if (list.length === 0) {
    problems.push(`${collection}: 至少需要一个条目（about 需要一个 content/about/index.md）`);
    continue;
  }
  for (const entry of list) {
    const { data, body } = parsedEntries.get(entry.file);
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

    if (!THEME_SOURCE_REPO && collection !== 'projects' && data.versionGroup != null) {
      const group = String(data.versionGroup).trim();
      if (!group) {
        problems.push(`${label}: versionGroup 为空；不加入版本组请整行删掉`);
      } else if (data.draft !== true) {
        const versionLabel = typeof data.versionLabel === 'string' ? data.versionLabel.trim() : '';
        const slug = data.slug == null ? null : String(data.slug).trim();
        const memberDate = asDateText(data.date);
        const versionOrder = typeof data.versionOrder === 'number' ? data.versionOrder : 0;
        versionGroupMembers.set(group, [
          ...(versionGroupMembers.get(group) ?? []),
          { id: entry.id, label, versionLabel, slug, date: memberDate, versionOrder }
        ]);
      }
    }

    // 内容系列：三篇成组才演示得出来，单篇挂 series 只会得到「1/1」。
    if (data.series != null) {
      const series = String(data.series).trim();
      if (!series) {
        problems.push(`${label}: series 为空；不加入系列请整行删掉`);
      } else {
        if (data.seriesName != null && !String(data.seriesName).trim()) {
          problems.push(`${label}: seriesName 为空；缺省回退 series，不必写空串`);
        }
        const order = data.seriesOrder;
        if (order != null && (!Number.isInteger(order) || order < 0)) {
          problems.push(`${label}: seriesOrder 应为非负整数`);
        }
        if (data.draft !== true) {
          seriesMembers.set(series, [
            ...(seriesMembers.get(series) ?? []),
            { label, name: data.seriesName ?? null, order: order ?? null }
          ]);
        }
      }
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
    for (const match of bodyForRefs.matchAll(/\]\((\/blog\/[^)\s#?]+)/gu)) {
      const rawPath = match[1].replace(/^\//u, '').replace(/\/$/u, '');
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        problems.push(`${label}: 站内链接包含非法百分号编码 ${match[1]}`);
        continue;
      }
      const id = decodedPath.split('/').slice(1).join('/');
      if (!id || id === 'rss.xml' || id === 'page' || id.startsWith('page/')) continue;
      if (!blogIds.has(id)) problems.push(`${label}: 站内链接目标不存在 /blog/${id}/`);
    }
    const bodyImageRefs = [];
    for (const match of bodyForRefs.matchAll(MARKDOWN_IMAGE_RE)) {
      const candidate = (match[1].split(/[?#]/u, 1)[0] ?? '').trim();
      if (IMAGE_EXT_RE.test(candidate)) bodyImageRefs.push(candidate);
    }
    for (const match of bodyForRefs.matchAll(HTML_ATTR_RE)) {
      const candidate = (match[1].split(/[?#]/u, 1)[0] ?? '').trim();
      if (IMAGE_EXT_RE.test(candidate)) bodyImageRefs.push(candidate);
    }
    for (const src of bodyImageRefs) {
      if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(src) || src.startsWith('/')) continue;
      if (!existsSync(path.join(path.dirname(entry.file), src))) {
        problems.push(`${label}: 正文引用的图片不存在 ${src}`);
      }
    }
    for (const key of ['image', 'icon', 'ogImage']) {
      const value = data[key];
      if (typeof value !== 'string' || !value.trim() || /^https?:/u.test(value)) continue;
      if (key === 'ogImage' && value.trim() === 'none') continue;
      if (!existsSync(path.join(path.dirname(entry.file), value))) {
        problems.push(`${label}: frontmatter ${key} 引用的图片不存在 ${value}`);
      }
    }

    for (const flag of BANNED_PROSE_FLAGS) {
      if (body.includes(flag)) problems.push(`${label}: 正文出现模板腔或未完成标记「${flag}」`);
    }
  }
}

// 版本组成组检查：至少 2 个成员，每篇必须有非空字符串 versionLabel，写了 slug 则全组一致。
for (const [group, members] of versionGroupMembers) {
  if (members.length < 2) {
    problems.push(`versionGroup ${group}: 只有 ${members.length} 篇；版本组至少需要 2 个成员`);
  }
  for (const member of members) {
    if (!member.versionLabel) {
      problems.push(`${member.label}: versionGroup ${group} 的成员必须填写非空字符串 versionLabel`);
    }
  }
  const nonEmptySlugs = new Set(members.map((member) => member.slug).filter(Boolean));
  if (nonEmptySlugs.size > 1) {
    problems.push(
      `versionGroup ${group}: 同一版本组内 slug 必须一致（${[...nonEmptySlugs].join(' / ')}）`
    );
  } else if (nonEmptySlugs.size === 1) {
    const sorted = [...members].sort((left, right) => {
      const dateDiff = Date.parse(right.date) - Date.parse(left.date);
      if (!Number.isNaN(dateDiff) && dateDiff !== 0) return dateDiff;
      const orderDiff = right.versionOrder - left.versionOrder;
      if (orderDiff !== 0) return orderDiff;
      return left.id.localeCompare(right.id, 'en');
    });
    const latest = sorted[0];
    if (latest && !latest.slug) {
      problems.push(`versionGroup ${group}: 最新版 ${latest.label} 缺少版本组共享 slug（${[...nonEmptySlugs][0]}）`);
    }
  }
}

// 系列成组检查：至少三篇才算演示，成员共享同一个 seriesName，seriesOrder 不重复。
for (const [series, members] of seriesMembers) {
  // 「三篇成组」只是主题仓库的示例口径：真实站点两篇成系列是合法的。
  if (THEME_SOURCE_REPO && members.length < 3) {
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
