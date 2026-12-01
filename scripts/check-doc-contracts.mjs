#!/usr/bin/env node
/**
 * check-doc-contracts：保证「用户可见行为」在文档里仍有对应说明。
 *
 * 只校验**跨版本容易漂移的行为契约**，不做文风检查、不比对整段文字：
 * - `docs/admin.md`：排序三态、分组两套语法、置顶语义、弹窗网格与窄屏、新建落位、
 *   资源页系统元数据、站点时区与条目时区；
 * - `CHANGELOG.md` 的**最新一段**：本批改动的行为关键词。
 *
 * CHANGELOG 的取段口径：先看 `## [Unreleased]`，它有实际内容就用它；只有占位句
 * （如「暂无未发布变更」）时回退到最新的 `## [x.y.z]` 段。**不对整文件做子串匹配**——
 * 那样已发布旧段与「该功能已下线」这类否定句都会冒充当前行为，门禁会假绿。
 * `needles` 描述的是**本批**的行为关键词，换一批改动时同步替换（见 file/needles 注释）。
 *
 * 用法：`node ./scripts/check-doc-contracts.mjs`（`npm run check:doc-contracts`）。
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();

/**
 * 每条契约 = 一句「文档必须能回答的问题」+ 若干必须出现的字面片段。
 * 片段用数组表示「同一句里都要有」，避免只写一半就被放过。
 * `section: 'newest'` 表示只在 CHANGELOG 的最新一段里匹配，见 selectNewestSection。
 */
const CONTRACTS = [
  {
    file: 'docs/admin.md',
    question: '排序有三态，且三态都写进 URL，能选回默认',
    needles: ['默认顺序', '?sort=', '发布日期（新→旧）', '标题（A-Z）']
  },
  {
    file: 'docs/admin.md',
    question: '分组用两套语法：分区 vs 投影，系列内次序靠显式保存',
    needles: ['分区', '投影', '可展开', '保存次序']
  },
  {
    file: 'docs/admin.md',
    question: '排序依据在段头出现一次，组头不再逐组重复',
    needles: ['按阅读次序', '按版本顺序', '段头出现一次']
  },
  {
    file: 'docs/admin.md',
    question: '组头折叠摘要能读出最新版本 / 日期 / 草稿态',
    needles: ['折叠摘要', '最新 v2.0 · 2026-11-25 · 草稿']
  },
  {
    file: 'docs/admin.md',
    question: '置顶按展示单元、控件在折叠容器外、可撤销、有失效提示',
    needles: ['## 置顶', '展示单元', '折叠容器', '全部取消置顶', '已不存在']
  },
  {
    file: 'docs/admin.md',
    question: '信息弹窗宽度 / 6 轨网格 / 页脚 / 窄屏',
    needles: ['## 信息弹窗', '960px', '6 轨', '页脚', '窄屏']
  },
  {
    file: 'docs/admin.md',
    question: '新建条目按日期自动落位，失败有可见提示',
    needles: ['自动写进 `_order.json`', '知道了，打开编辑页']
  },
  {
    file: 'docs/admin.md',
    question: '资源页把集合根级系统元数据排除在列表/树/计数之外，批量操作也拒绝',
    needles: ['系统元数据', '_order.json', '批量删除']
  },
  {
    file: 'docs/admin.md',
    question: '主题页站点时区来源可读，写作页条目时区可覆盖且缺省跟随站点',
    needles: ['站点时区', 'SITE_TIMEZONE', '条目时区', '跟随站点']
  },
  {
    file: 'CHANGELOG.md',
    section: 'newest',
    // 本批（0.2.6）记录的五条主线索：站点时区、条目时区、居中块、摘要实体清洗、内容重写。
    // 换批时替换这五条，并同步 docs/developers/development.md 的 `check:doc-contracts` 行。
    question: '最新一段记录了本批行为线索（换批时同步替换 needle）',
    needles: ['站点时区', '条目时区', ':::center', '摘要实体', '内容重写']
  }
];

/** `## [Unreleased]` 里只写这些句子时视为「本批还没写」的空段。 */
const PLACEHOLDER_LINE = /^暂无(?:未发布的?变更|变更)[。.]?$/u;

/**
 * 取某个 `## ` 段的标题与正文（正文不含标题行），到下一个 `## ` 为止。
 * 找不到匹配的标题时返回 null。
 */
const takeSection = (text, isHeading) => {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^## /.test(line) && isHeading(line));
  if (start === -1) return null;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^## /.test(line)) break;
    body.push(line);
  }
  return { heading: lines[start], body: body.join('\n') };
};

/** 空段判定：去掉空行与 HTML 注释后，只剩占位句或什么都不剩。 */
const isPlaceholderSection = (body) =>
  body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('<!--'))
    .every((line) => PLACEHOLDER_LINE.test(line));

/**
 * CHANGELOG 的「最新一段」：`[Unreleased]` 有实际内容就用它，否则回退到最新的版本段。
 * 都没有时返回 null（由调用方报错，绝不静默通过）。
 */
const selectNewestSection = (text) => {
  const isVersionHeading = (line) => /^## \[[^\]]+\]/.test(line) && !line.startsWith('## [Unreleased]');
  const unreleased = takeSection(text, (line) => line.startsWith('## [Unreleased]'));
  if (unreleased !== null && !isPlaceholderSection(unreleased.body)) return unreleased;
  return takeSection(text, isVersionHeading);
};

const main = async () => {
  const cache = new Map();
  const read = async (relativePath) => {
    if (!cache.has(relativePath)) {
      cache.set(relativePath, await readFile(path.join(ROOT, relativePath), 'utf8'));
    }
    return cache.get(relativePath);
  };

  const problems = [];
  for (const contract of CONTRACTS) {
    let text;
    try {
      text = await read(contract.file);
    } catch {
      problems.push(`${contract.file} 读不到（契约：${contract.question}）`);
      continue;
    }

    let haystack = text;
    if (contract.section === 'newest') {
      const section = selectNewestSection(text);
      if (section === null) {
        problems.push(
          `${contract.file} 里没有可校验的最新一段（契约：${contract.question}）；` +
            '请补 `## [Unreleased]` 或新版本段，不要只留占位句'
        );
        continue;
      }
      haystack = `${section.heading}\n${section.body}`;
    }

    const missing = contract.needles.filter((needle) => !haystack.includes(needle));
    if (missing.length > 0) {
      const where = contract.section === 'newest' ? `${contract.file} 的最新一段` : contract.file;
      problems.push(
        `${where} 缺少 ${missing.map((needle) => `「${needle}」`).join('、')}（契约：${contract.question}）`
      );
    }
  }

  if (problems.length > 0) {
    console.error('[check-doc-contracts] 以下行为在文档里找不到对应说明：');
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(
      '\nHINT: 先改 docs/admin.md 或 CHANGELOG.md 的最新一段，再重跑 npm run check:doc-contracts；' +
        '换批时同步替换 CONTRACTS 里的 CHANGELOG needles。'
    );
    process.exit(1);
  }

  console.log(`[check-doc-contracts] OK（${CONTRACTS.length} 条行为契约在文档里都能查到）`);
};

await main();
