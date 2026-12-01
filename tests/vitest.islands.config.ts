import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/**
 * 编辑器岛「装配层」门禁用例的独立配置（任务 20261201-02 / ac-2）。
 *
 * 为什么不直接改 vitest.config.ts：
 *   - 默认配置 `environment: 'node'`、无 svelte 插件，用于跑 2,000+ 条纯 TS 行为用例；
 *     给共享配置加 `plugins: [svelte()]` 与 `resolve.conditions: ['browser']` 会改变
 *     全部存量用例的模块解析行为，风险与收益不对称。
 *   - 因此把「mount .svelte 组件」的冒烟单独放这里，用独立命令跑：
 *       npx vitest run --config tests/vitest.islands.config.ts
 *     默认 `npx vitest run` 仍走 vitest.config.ts；`tests/admin-editor-island-hydration.test.ts`
 *     在没有 svelte 插件时会自动跳过（describe.skipIf），不会把全量跑红。
 */
export default defineConfig({
  plugins: [svelte()],
  resolve: {
    preserveSymlinks: true,
    conditions: ['browser']
  },
  test: {
    environment: 'jsdom',
    pool: 'threads',
    // 让 `npx vitest run --config tests/vitest.islands.config.ts`（PRD ac-2 的原命令）
    // 也走强制加载断言，而不是依赖调用方先 export VITEST_ISLANDS=1。
    env: { VITEST_ISLANDS: '1' },
    include: ['tests/admin-editor-island-hydration.test.ts'],
    testTimeout: 20000,
    hookTimeout: 20000
  }
});
