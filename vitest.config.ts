import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    preserveSymlinks: true
  },
  test: {
    environment: 'node',
    pool: 'threads',
    include: ['tests/**/*.test.ts'],
    // 管理端写入类用例会在临时目录建真实文件，并行 worker 抢占磁盘时单条可能超过默认 5s；
    // 15s 只用于兜住资源竞争，不放宽任何断言。
    testTimeout: 15000,
    hookTimeout: 15000,
    // vitest 4 移除了 environmentMatchGlobs：需要 DOM 的用例在文件顶部写
    // `// @vitest-environment jsdom`。
    coverage: {
      provider: 'v8',
      // 只统计「可以单测的判断逻辑」：Svelte 组件与 Astro 页面由构建 / 快照 / 几何检查覆盖，
      // 放进 v8 统计只会稀释阈值；这里收敛到 src/lib 与 scripts 下可被测试直接导入的模块。
      include: ['src/lib/**/*.{ts,mjs}', 'scripts/**/*.mjs'],
      reporter: ['text', 'json-summary'],
      // 报告落到 node_modules/.cache：仓库根不放未跟踪产物，CI 只看日志里的 text 表。
      reportsDirectory: 'node_modules/.cache/vitest-coverage',
      thresholds: {
        // 基线（2026-12，2575 条用例）：stmts 63.3 / branch 59.2 / funcs 70.2 / lines 65.1。
        // 从 55% 起：scripts/ 下多数是一次性 CLI 入口（capture-docs-images、font-subset 等），
        // 只能靠 verify 端到端跑，单测命中率接近 0，把总覆盖率压到刚过 55% 的位置；
        // 先守住「不倒退」，等用例补齐后再上调。
        statements: 55,
        branches: 55,
        functions: 55,
        lines: 55
      }
    }
  }
});
