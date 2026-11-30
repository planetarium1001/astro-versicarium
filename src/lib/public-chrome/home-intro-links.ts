/**
 * 公开端借用的首页导语链接常量与选项解析（ARCH-01）。
 *
 * 这些值原先只从 `src/lib/admin-console/theme-shared` barrel 取：公开首页只需要两个常量，
 * 却因为 barrel 的语义求值把后台校验栈（validate/canonicalize/compatibility/change-preview）
 * 整条拉进公开页渲染图。现在公开端改引本中性模块。
 *
 * 定义仍以后台 `theme-shared/constants.ts`（选项表）与 `theme-shared/guards.ts`（取值函数）为源：
 * unit 02 已冻结那批文件，本单元不改它们，只在这里保留同名同值的公开副本；
 * `tests/home-intro-links.test.ts` 的 parity 断言逐项比对两份导出，任何漂移立即红。
 *
 * 硬约束（`scripts/check-import-boundary.mjs`）：零 `node:*`、零 `theme-settings`、
 * 零 `admin-console/**` 运行时依赖。这里只 import 纯类型 `HomeIntroLinkKey`（settings/schema，零 IO）。
 */
import type { HomeIntroLinkKey } from '../settings/schema';

const HOME_INTRO_LINK_KEYS = [
  'archive',
  'blog',
  'projects',
  'bits',
  'devlog',
  'about',
  'tag',
  'blogTag'
] as const satisfies readonly HomeIntroLinkKey[];

export const HOME_INTRO_LINK_DEFAULT = ['archive', 'blog'] as const satisfies readonly HomeIntroLinkKey[];
export const HOME_INTRO_LINK_LIMIT = 2;
export const HOME_INTRO_LINK_KEY_SET: ReadonlySet<HomeIntroLinkKey> = new Set(HOME_INTRO_LINK_KEYS);
export const HOME_INTRO_LINK_OPTIONS = [
  { id: 'archive', label: '归档', href: '/archive/' },
  { id: 'blog', label: '博客', href: '/blog/' },
  { id: 'projects', label: '项目', href: '/projects/' },
  { id: 'bits', label: '动态', href: '/bits/' },
  { id: 'devlog', label: '更新', href: '/devlog/' },
  { id: 'about', label: '关于', href: '/about/' },
  { id: 'tag', label: '#归档标签', href: '/archive/?picker=tag' },
  { id: 'blogTag', label: '#博客标签', href: '/blog/?picker=tag' }
] as const satisfies readonly {
  id: HomeIntroLinkKey;
  label: string;
  href: string;
}[];

export const getHomeIntroLinkOption = (
  id: HomeIntroLinkKey
): (typeof HOME_INTRO_LINK_OPTIONS)[number] =>
  HOME_INTRO_LINK_OPTIONS.find((option) => option.id === id) ?? HOME_INTRO_LINK_OPTIONS[0];

/**
 * 公开入口沿用后台命名：`src/pages/index.astro` 在 ARCH-01 里只允许改常量 import 行，
 * 别名导出让 import 路径切换、模板与调用点零改动；新代码请用上面的中性名。
 */
export {
  HOME_INTRO_LINK_DEFAULT as ADMIN_HOME_INTRO_LINK_DEFAULT,
  getHomeIntroLinkOption as getAdminHomeIntroLinkOption
};
