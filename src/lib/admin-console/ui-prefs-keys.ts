/**
 * UI 偏好存储键的兼容出口（ARCH-01）：实现已搬到公开中性层
 * `src/lib/public-chrome/ui-prefs-keys.ts`。
 *
 * 后台 8 个消费点（编辑器工作区 / Svelte 岛 / admin 脚本 / 测试）继续走本路径，零改动；
 * 新代码请直接 import 中性层，公开布局不得再 import 本文件（`node scripts/check-import-boundary.mjs` 守）。
 */
export * from '../public-chrome/ui-prefs-keys';
