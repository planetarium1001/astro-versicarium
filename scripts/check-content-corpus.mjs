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
 * 退出码：0 通过；1 有不合规项。
 */

import { existsSync } from 'node:fs';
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
const BANNED_DEMO_FIELDS = [
  'versionGroup',
  'versionLabel',
  'versionName',
  'versionSummary',
  'versionOrder',
  'series',
  'seriesName',
  'seriesOrder'
];

const collections = ['blog', 'bits', 'projects', 'devlog', 'about'];
const entries = {};
for (const collection of collections) {
  entries[collection] = collection === 'about'
    ? [{ id: 'about', file: path.join(CONTENT_ROOT, 'about', 'index.md') }].filter((entry) => existsSync(entry.file))
    : await listEntries(path.join(CONTENT_ROOT, collection));
}

const blogIds = new Set(entries.blog.map((entry) => entry.id));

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

    const banned = collection === 'projects' ? [] : BANNED_DEMO_FIELDS;
    for (const field of banned) {
      if (Object.prototype.hasOwnProperty.call(data, field)) {
        problems.push(`${label}: 示例内容不再演示 ${field}（字段仍受支持，但示例内容不保留历史版本/系列演示）`);
      }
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
