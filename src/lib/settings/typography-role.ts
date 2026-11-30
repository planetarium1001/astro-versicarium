/**
 * 排版四个角色的枚举。
 *
 * 单独成叶子模块：`settings/schema` 要引用字体注册表派生的 `ThemeFontId`，
 * 而字体系（registry）又要校验 role。把 role 放在这里，双方都只依赖叶子，
 * 不会形成 `settings/schema ↔ fonts/registry` 的类型环。
 */
export type TypographyRole = 'readable' | 'copy' | 'mono' | 'brand';
