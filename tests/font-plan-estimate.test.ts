import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { estimateDefaultBudget } from '../scripts/font/manifest.mjs';
import { TARGETS } from '../scripts/font/config.mjs';

/* 首屏字体预算估算（manifest.summary.estimate）的契约。

   这个估算被三处消费：font:subset 的构建日志、font:check 的 OK 行、管理台「字体覆盖」页的
   默认配置预算。它必须完全由 faces 的实测字节推导，不能手写数字；任何分片变动都要自动反映。
   本文件用合成 faces 锁定挑选规则（core / 首个 mid / display / wenkai meta / 各 family 的 latin），
   再用已提交的 tools/font-manifest.json 交叉验证：清单里的 estimate 与按 faces 重算的结果一致。 */

const ROOT = process.cwd();
const MANIFEST = JSON.parse(readFileSync(path.join(ROOT, 'tools', 'font-manifest.json'), 'utf8'));

type Face = {
  id: string;
  fontId: string;
  weight: number;
  role: string;
  tier: string;
  dlc: boolean;
  bytes: number;
};

const face = (overrides: Partial<Face> & Pick<Face, 'id' | 'fontId' | 'role' | 'tier' | 'bytes'>): Face => ({
  weight: 400,
  dlc: false,
  ...overrides
});

describe('estimateDefaultBudget：首屏预算挑选规则', () => {
  it('空清单给全零，并保留三条口径说明', () => {
    const estimate = estimateDefaultBudget([]);

    expect(estimate.commonPageBytes).toBe(0);
    expect(estimate.maxDlcChunkBytes).toBe(0);
    expect(estimate.averageDlcChunkBytes).toBe(0);
    expect(estimate.rarePageExtraBytes).toBe(0);
    expect(estimate.assumptions).toHaveLength(3);
    expect(estimate.assumptions.join('\n')).toContain('常用页');
    expect(estimate.assumptions.join('\n')).toContain('生僻字页增量');
  });

  it('常用页 = serif400 core + 首个 mid + 两个 weight 的 latin + serif600 首个 display + wenkai meta', () => {
    const faces = [
      face({ id: 'serif-core', fontId: 'noto-serif-sc', weight: 400, role: 'text', tier: 'core', bytes: 100 }),
      face({ id: 'serif-mid-b', fontId: 'noto-serif-sc', weight: 400, role: 'text', tier: 'mid', bytes: 70 }),
      face({ id: 'serif-mid-a', fontId: 'noto-serif-sc', weight: 400, role: 'text', tier: 'mid', bytes: 60 }),
      face({ id: 'serif-latin-400', fontId: 'noto-serif-sc', weight: 400, role: 'latin', tier: 'latin', bytes: 40 }),
      face({ id: 'serif-display', fontId: 'noto-serif-sc', weight: 600, role: 'display', tier: 'display', bytes: 50 }),
      face({ id: 'serif-latin-600', fontId: 'noto-serif-sc', weight: 600, role: 'latin', tier: 'latin', bytes: 20 }),
      face({ id: 'wenkai-meta-a', fontId: 'lxgw-wenkai-lite', weight: 400, role: 'meta', tier: 'meta', bytes: 30 }),
      face({ id: 'wenkai-meta-b', fontId: 'lxgw-wenkai-lite', weight: 400, role: 'meta', tier: 'meta', bytes: 35 }),
      face({ id: 'wenkai-latin', fontId: 'lxgw-wenkai-lite', weight: 400, role: 'latin', tier: 'latin', bytes: 10 }),
      face({ id: 'sans-core', fontId: 'noto-sans-sc', weight: 400, role: 'text', tier: 'core', bytes: 999 })
    ];

    // 同名分片按 id 排序取第一个（core/mid/display/meta 都只算首个分片）
    expect(estimateDefaultBudget(faces).commonPageBytes).toBe(100 + 60 + 40 + 50 + 20 + 30 + 10);
  });

  it('不参与首屏的 family 与 DLC 分片不计入常用页', () => {
    const faces = [
      face({ id: 'serif-core', fontId: 'noto-serif-sc', weight: 400, role: 'text', tier: 'core', bytes: 100 }),
      face({ id: 'sans-core', fontId: 'noto-sans-sc', weight: 400, role: 'text', tier: 'core', bytes: 900 }),
      face({ id: 'serif-dlc', fontId: 'noto-serif-sc', weight: 400, role: 'dlc', tier: 'dlc', dlc: true, bytes: 200 })
    ];

    expect(estimateDefaultBudget(faces).commonPageBytes).toBe(100);
  });

  it('生僻字页增量 = 最大 DLC 分片；平均值按 DLC 分片数取整', () => {
    const faces = [
      face({ id: 'dlc-a', fontId: 'noto-serif-sc', role: 'dlc', tier: 'dlc', dlc: true, bytes: 100 }),
      face({ id: 'dlc-b', fontId: 'noto-serif-sc', role: 'dlc', tier: 'dlc', dlc: true, bytes: 301 }),
      face({ id: 'dlc-c', fontId: 'lxgw-wenkai-lite', role: 'dlc', tier: 'dlc', dlc: true, bytes: 100 })
    ];

    const estimate = estimateDefaultBudget(faces);
    expect(estimate.maxDlcChunkBytes).toBe(301);
    expect(estimate.rarePageExtraBytes).toBe(estimate.maxDlcChunkBytes);
    expect(estimate.averageDlcChunkBytes).toBe(Math.round((100 + 301 + 100) / 3));
  });
});

describe('estimateDefaultBudget：与已提交清单交叉验证', () => {
  it('清单里的 estimate 与按 faces 重算的结果逐字段一致', () => {
    const recomputed = estimateDefaultBudget(MANIFEST.faces);

    expect(MANIFEST.summary.estimate).toEqual(recomputed);
  });

  it('常用页预算为正数，且小于 base 分片总量（只算首屏那几片）', () => {
    const { estimate, baseBytes } = MANIFEST.summary;

    expect(estimate.commonPageBytes).toBeGreaterThan(0);
    expect(estimate.commonPageBytes).toBeLessThan(baseBytes);
    expect(estimate.maxDlcChunkBytes).toBeGreaterThan(0);
  });

  it('DLC 单分片不超过配置里的验收上限（330KB）', () => {
    // TARGETS.dlc.targetBytes=240KB，分片带 GSUB/GPOS 表后实测上限按 330KB 验收（config.mjs 注释）。
    expect(MANIFEST.summary.estimate.maxDlcChunkBytes).toBeLessThanOrEqual(330_000);
  });

  it('清单的 base/DLC 字节与前缀目录一致：estimate 不会引用到不存在的分片', () => {
    const { estimate } = MANIFEST.summary;
    const faceBytes = (fontId: string, weight: number, role: string, tier: string) =>
      MANIFEST.faces
        .filter(
          (entry: Face) =>
            entry.fontId === fontId && entry.weight === weight && entry.role === role && entry.tier === tier && !entry.dlc
        )
        .sort((left: Face, right: Face) => left.id.localeCompare(right.id))[0]?.bytes ?? 0;

    const expected =
      faceBytes('noto-serif-sc', 400, 'text', 'core') +
      faceBytes('noto-serif-sc', 400, 'text', 'mid') +
      faceBytes('noto-serif-sc', 600, 'display', 'display') +
      faceBytes('lxgw-wenkai-lite', 400, 'meta', 'meta') +
      MANIFEST.faces
        .filter((entry: Face) => entry.tier === 'latin' && entry.fontId !== 'noto-sans-sc')
        .reduce((total: number, entry: Face) => total + entry.bytes, 0);

    expect(estimate.commonPageBytes).toBe(expected);
    expect(TARGETS.dlc.targetBytes).toBeGreaterThan(0);
  });
});
