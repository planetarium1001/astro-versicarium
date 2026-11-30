import type { SettingSource } from './schema';

/**
 * 单项设置的「新值 / legacy / 默认值」三级回退。
 *
 * 这是 `SettingSource` 语义的唯一实现：`undefined` 才回退（显式的 `null` 是合法新值，
 * 例如「用户主动清空了备案链接」），读取层据此生成可编辑 payload 的来源标记。
 */
export const resolveValue = <T>(
  nextValue: T | undefined,
  legacyValue: T | undefined,
  defaultValue: T
): { value: T; source: SettingSource } => {
  if (nextValue !== undefined) return { value: nextValue, source: 'new' };
  if (legacyValue !== undefined) return { value: legacyValue, source: 'legacy' };
  return { value: defaultValue, source: 'default' };
};
