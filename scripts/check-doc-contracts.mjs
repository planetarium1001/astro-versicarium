#!/usr/bin/env node
/**
 * check-doc-contracts：保证「用户可见行为」在文档里仍有对应说明。
 *
 * 只校验**跨版本容易漂移的行为契约**，不做文风检查、不比对整段文字：
 * - `docs/admin.md`：排序三态、分组两套语法、置顶语义、弹窗网格与窄屏、新建落位；
 * - `CHANGELOG.md` 的 `[Unreleased]`：本批改动的四条主线索。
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
 */
const CONTRACTS = [
  {
    file: 'docs/admin.md',
    question: '排序有三态，且三态都写进 URL，能选回默认',
    needles: ['默认顺序', '?sort=', '发布日期（新→旧）', '标题（A-Z）']
  },
  {
    file: 'docs/admin.md',
    question: '分组用两套语法：分区 vs 投影',
    needles: ['分区', '投影', '索引带', '调整阅读次序']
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
    file: 'CHANGELOG.md',
    question: '未发布变更记录了本批四条主线索',
    needles: ['[Unreleased]', '置顶在列表里是假生效', '两套语法', '信息弹窗', '`--admin-text-muted`']
  }
];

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
    const missing = contract.needles.filter((needle) => !text.includes(needle));
    if (missing.length > 0) {
      problems.push(
        `${contract.file} 缺少 ${missing.map((needle) => `「${needle}」`).join('、')}（契约：${contract.question}）`
      );
    }
  }

  if (problems.length > 0) {
    console.error('[check-doc-contracts] 以下行为在文档里找不到对应说明：');
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error('\nHINT: 先改 docs/admin.md 或 CHANGELOG.md，再重跑 npm run check:doc-contracts');
    process.exit(1);
  }

  console.log(`[check-doc-contracts] OK（${CONTRACTS.length} 条行为契约在文档里都能查到）`);
};

await main();
