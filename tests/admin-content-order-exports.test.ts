import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 引擎拆分的公共面守卫（FUNC-01 / FILES-01）。
 *
 * `order-mode.ts` 从 2,907 行单文件拆成同目录的一组模块后，导出行数必然变多
 * （每个子模块都要导出一个装配函数），但**拆分前的 57 个导出名一个都不能少**：
 * 组件（`ContentRow.astro`）、`content-membership` 与 7 个测试文件都按名消费。
 *
 * 这里用只读 git 取拆分前的单文件（`git show HEAD:…`，不 checkout / reset）交叉校验
 * 冻结快照，再把「旧导出名集合 ⊆ 新导出名集合」钉死。只读操作，跑测试不会改仓库状态。
 */

const ORDER_MODE_DIR = path.resolve('src', 'scripts', 'admin-content');
const ORDER_MODE_ENTRY = path.join(ORDER_MODE_DIR, 'order-mode.ts');
const INDEX_PAGE = path.resolve('src', 'pages', 'admin', 'content', 'index.astro');

/**
 * `7c916e2:src/scripts/admin-content/order-mode.ts` 的 57 个导出名（按出现顺序）。
 * 冻结快照：即便 HEAD 已经变成拆分后的实现，这条清单仍然守着拆分前的公共面。
 */
const BASELINE_EXPORTS = [
  'AdminContentOrderCollection',
  'AdminContentOrderState',
  'AdminContentOrderApplyRequest',
  'AdminContentOrderResetRequest',
  'AdminContentOrderSaveResult',
  'getAdminContentOrderDragThreshold',
  'resolveAdminContentOrderDropIndex',
  'AdminContentOrderKeyAction',
  'resolveAdminContentOrderKeyAction',
  'moveAdminContentOrderKey',
  'insertAdminContentOrderKeyByDate',
  'AdminContentPinNextState',
  'computeAdminContentPinToggle',
  'buildAdminContentOrderApplyRequest',
  'buildAdminContentPinRequest',
  'computeAdminContentUnpinAll',
  'buildAdminContentUnpinAllRequest',
  'buildAdminContentOrderResetRequest',
  'readAdminContentOrderResponse',
  'AdminContentSeriesOrderMember',
  'computeAdminContentSeriesOrderAssignments',
  'buildAdminContentSeriesOrderFrontmatter',
  'getAdminContentOrderPositionAnnouncement',
  'getAdminContentOrderGripLabel',
  'AdminContentOrderPoint',
  'AdminContentOrderSize',
  'computeAdminContentDragGhostOffset',
  'AdminContentFlipRect',
  'AdminContentFlipDelta',
  'computeAdminContentFlipDeltas',
  'AdminContentOrderMotionPhase',
  'ADMIN_CONTENT_ORDER_MOTION_MS',
  'getAdminContentOrderMotionDuration',
  'resolveAdminContentOrderActionsScope',
  'computeAdminContentSeriesDirty',
  'AdminContentSeriesSavePlan',
  'buildAdminContentSeriesSavePlan',
  'AdminContentOrderStorage',
  'ADMIN_CONTENT_SERIES_OPEN_STORAGE_KEY',
  'ADMIN_CONTENT_ORDER_STATUS_STORAGE_PREFIX',
  'ADMIN_CONTENT_ORDER_STATUS_TTL_MS',
  'ADMIN_CONTENT_ORDER_STATUS_VISIBLE_MS',
  'ADMIN_CONTENT_ORDER_MANUAL_SCOPE',
  'AdminContentOrderStatusKind',
  'AdminContentOrderStatusRecord',
  'AdminContentSeriesOpenGroup',
  'AdminContentSeriesOpenTarget',
  'readAdminContentSeriesOpenState',
  'writeAdminContentSeriesOpenState',
  'applyAdminContentSeriesOpenState',
  'collectAdminContentSeriesOpenState',
  'buildAdminContentOrderStatusStorageKey',
  'readAdminContentOrderStatusRecord',
  'writeAdminContentOrderStatusRecord',
  'clearAdminContentOrderStatusRecord',
  'AdminContentOrderModeOptions',
  'initAdminContentOrderMode'
] as const;

/** 单个模块的导出名：既覆盖 `export const x` / `export type X`，也覆盖分组 `export { a, b }`。 */
const exportNamesOf = (source: string): string[] => {
  const names: string[] = [];
  for (const line of source.split('\n')) {
    const single = /^export\s+(?:type\s+|const\s+|let\s+|async\s+function\s+|function\s+|class\s+)?([A-Za-z_$][\w$]*)/u.exec(line);
    if (single) names.push(single[1]!);
  }
  for (const block of source.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}/gmu)) {
    for (const raw of block[1]!.split(',')) {
      const name = raw.trim().split(/\s+as\s+/u).pop()?.trim();
      if (name) names.push(name);
    }
  }
  return names;
};

const readOrderModeModuleNames = async (): Promise<string[]> => {
  const files = (await readdir(ORDER_MODE_DIR))
    .filter((name) => /^order-mode.*\.ts$/u.test(name))
    .sort();
  const sources = await Promise.all(files.map((name) => readFile(path.join(ORDER_MODE_DIR, name), 'utf8')));
  return sources.flatMap(exportNamesOf);
};

/** 只读 git：取 HEAD 里的拆分前单文件；仓库不可用 / 文件已不存在时返回 null（跳过交叉校验）。 */
const readHeadOriginalSource = (): string | null => {
  try {
    return execFileSync(
      'git',
      ['show', 'HEAD:src/scripts/admin-content/order-mode.ts'],
      { cwd: path.resolve('.'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
  } catch {
    return null;
  }
};

describe('admin content order mode: 拆分后导出面不变（FUNC-01 / FILES-01）', () => {
  it('冻结快照是拆分前单文件的 57 个导出名（无重复）', () => {
    expect(BASELINE_EXPORTS).toHaveLength(57);
    expect(new Set(BASELINE_EXPORTS).size).toBe(57);
  });

  it('冻结快照与 HEAD 里的拆分前单文件逐名一致（只读 git show，不改仓库）', () => {
    const headSource = readHeadOriginalSource();
    if (!headSource) return; // 无 git / 无该文件：交叉校验跳过，下面的子集断言仍然生效。
    const headNames = exportNamesOf(headSource);
    // HEAD 已经变成拆分后实现时（模块 import 存在），不再用它交叉校验冻结快照。
    if (headSource.includes("from './order-mode-")) return;
    expect(headNames).toEqual([...BASELINE_EXPORTS]);
  });

  it('拆分前的 57 个导出名一个不少（旧集合 ⊆ 新集合）', async () => {
    const currentNames = new Set(await readOrderModeModuleNames());
    const missing = BASELINE_EXPORTS.filter((name) => !currentNames.has(name));
    expect(missing).toEqual([]);
  });

  it('每个导出名只定义一次，且新增的只有子模块装配入口', async () => {
    const names = await readOrderModeModuleNames();
    const duplicated = names.filter((name, index) => names.indexOf(name) !== index);
    expect(duplicated).toEqual([]);
    const added = names.filter((name) => !(BASELINE_EXPORTS as readonly string[]).includes(name));
    // 新增项 = 拆分必需的环境 / 选择器 / DOM 契约 / 装配工厂，不允许出现业务 helper 变体。
    expect(added.sort()).toEqual([
      'ORDER_ATTRS',
      'ORDER_SELECTORS',
      'createOrderModeCore',
      'createOrderModeDrag',
      'createOrderModeEnvironment',
      'createOrderModeMotion',
      'createOrderModePin',
      'createOrderModeSave',
      'createOrderModeWiring',
      'isElement',
      'readAdminContentOrderState',
      'setText',
      'writeAdminContentOrderState'
    ]);
  });

  it('`?url` 自执行入口与 CLEANUP_KEY 语义不变', async () => {
    const [entrySource, indexSource] = await Promise.all([
      readFile(ORDER_MODE_ENTRY, 'utf8'),
      readFile(INDEX_PAGE, 'utf8')
    ]);
    // 页面仍以 `?url` 动态 import 同一个入口文件（Astro 只把它当静态资源地址）。
    expect(indexSource).toContain("import('../../../scripts/admin-content/order-mode.ts?url')");
    // 入口文件自己保留重放清理键与 bootstrap（拆分不改这条自执行约定）。
    expect(entrySource).toContain("const CLEANUP_KEY = '__astroWhonoAdminContentOrderModeCleanup';");
    expect(entrySource).toContain('win[CLEANUP_KEY]?.();');
    expect(entrySource).toContain('win[CLEANUP_KEY] = initAdminContentOrderMode();');
    expect(entrySource).toContain("if (typeof document !== 'undefined') {");
    expect(entrySource).toContain("document.addEventListener('DOMContentLoaded', bootstrap, { once: true });");
    // 入口只剩装配：唯一导出就是 init。
    expect(exportNamesOf(entrySource)).toEqual(['initAdminContentOrderMode']);
  });
});
