/**
 * 公开端导航装饰点默认值（ARCH-01）。
 *
 * `SidebarPublicNav.astro` 用它判断「导航项装饰是否就是默认圆点」；此前从
 * `src/lib/admin-console/theme-shared` barrel 取，会把整条后台校验链带进公开页渲染图。
 * 值与后台 `theme-shared/constants.ts` 的 `ADMIN_NAV_ORNAMENT_DEFAULT` 一致，
 * 由 `tests/home-intro-links.test.ts` 的 parity 断言锁定。
 */
export const NAV_ORNAMENT_DEFAULT = '·';
