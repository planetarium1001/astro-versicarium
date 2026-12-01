import type {
  SiteSocialIconKey,
  SiteSocialPresetId,
  ThemeSettingsEditablePayload
} from '../../../lib/theme-settings';
import {
  createWithBase,
  normalizeHeroImageSrc as normalizeHeroImageSrcValue,
  normalizeSiteFaviconPath,
  type SiteFaviconSlot
} from '../../../utils/format';
import type { AdminThemeControls } from '../controls';
import {
  ADMIN_HERO_IMAGE_ALT_DEFAULT,
  ADMIN_PAGINATION_DEFAULTS,
  ADMIN_PAGINATION_SCOPES,
  normalizeSingleLine as normalizeSingleLineValue,
  normalizeTrimmed,
  parseInteger
} from '../../../lib/admin-console/theme-shared';

export type EditableSettings = ThemeSettingsEditablePayload['settings'];
export type EditableCustomSocialItem = EditableSettings['site']['socialLinks']['custom'][number];
export type EditableNavItem = EditableSettings['shell']['nav'][number];
export type SocialPresetOrder = Record<SiteSocialPresetId, number>;

export type Query = <T extends Element>(parent: ParentNode, selector: string) => T | null;

const base = import.meta.env.BASE_URL ?? '/';
export const withBase = createWithBase(base);

/**
 * 表单编解码的域上下文。
 *
 * 旧实现是 111 字段的上帝字面量（`inputSiteTitle`、`getCustomRows`、预览元素……
 * 全平铺在一层），新增一个设置项要同步改 4 处且无法单测。现在按域收敛：
 * - `controls`：`controls.ts` 的 `AdminThemeControls`（DOM 查询的唯一入口）；
 * - `social`：社交链接控制器的跨域动作（预设行/自定义行）；
 * - 其余 3 个是表单级依赖。
 *
 * 各 codec 只 `Pick<FormCodecFields, ...>` 自己真正读写的字段（见各 codec 的
 * `*CodecFields` 类型），装配点 `admin-console/index.ts` 只构造本对象。
 */
export type SocialLinksFormDeps = {
  getCustomRows: () => HTMLElement[];
  getCustomRowLabelInput: (row: Element | null) => HTMLInputElement | null;
  defaultCustomSocialIconKey: SiteSocialIconKey;
  normalizeCustomSocialLabel: (value: unknown, iconKey: SiteSocialIconKey) => string;
  replaceCustomRows: (items: EditableCustomSocialItem[]) => void;
  normalizeSocialOrders: () => void;
  getPresetSocialOrder: () => SocialPresetOrder;
};

export type FormCodecContext = {
  footerStartYearMax: number;
  query: Query;
  getNavRows: () => HTMLElement[];
  controls: AdminThemeControls;
  social: SocialLinksFormDeps;
};

/** codec 拿到的扁平字段袋：`controls` 与 `social` 展开，避免每个 codec 多两层属性访问。 */
export type FormCodecFields = AdminThemeControls
  & SocialLinksFormDeps
  & Pick<FormCodecContext, 'footerStartYearMax' | 'query' | 'getNavRows'>;

/**
 * 把「控件 + 社交动作 + 表单级依赖」合成 codec 需要的扁平字段袋。
 *
 * 用转发 Proxy 而不是对象展开：`AdminThemeControls` 有 100+ 字段，展开会把
 * 「这一层有哪些字段」变成运行期快照；转发让 codec 按需读取，也让单测可以用
 * 任意假控件（只实现被读到的键）构造上下文。
 */
export const flattenFormCodecContext = (context: FormCodecContext): FormCodecFields => {
  const ownFields: Record<string, unknown> = {
    footerStartYearMax: context.footerStartYearMax,
    query: context.query,
    getNavRows: context.getNavRows,
    ...context.social
  };
  return new Proxy(ownFields as unknown as FormCodecFields, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver);
      if (typeof property !== 'string') return undefined;
      return (context.controls as unknown as Record<string, unknown>)[property];
    }
  });
};

/**
 * 归一化函数复用服务端实现：经 `theme-shared.ts` 桶导出，实现在
 * `theme-shared/guards.ts`。两端必须同源，各自复制一份会让
 * 「客户端提交 → 服务端规范化」对同一段文本得出不同结果。
 *
 * `normalizeSingleLine` 在这里额外拒绝换行：表单读的是单行输入框，
 * 含换行的值按无效处理并回退默认值；服务端则保留换行，交给后续校验判定。
 */
export const normalizeSingleLine = (value: unknown, fallback = ''): string =>
  normalizeSingleLineValue(value, fallback, { rejectMultiline: true });

export const paginationInput = (
  scope: (typeof ADMIN_PAGINATION_SCOPES)[number],
  field: 'enabled' | 'size'
): HTMLInputElement | null =>
  document.getElementById(`page-pagination-${scope}-${field}`) as HTMLInputElement | null;

const readPaginationScope = (
  scope: (typeof ADMIN_PAGINATION_SCOPES)[number]
): { enabled: boolean; pageSize: number } => {
  const enabledInput = paginationInput(scope, 'enabled');
  const sizeInput = paginationInput(scope, 'size');
  const fallback = ADMIN_PAGINATION_DEFAULTS[scope];
  return {
    enabled: enabledInput ? Boolean(enabledInput.checked) : fallback.enabled,
    pageSize: parseInteger(sizeInput?.value ?? null) ?? fallback.pageSize
  };
};

export const readPaginationSettings = (): EditableSettings['page']['pagination'] => ({
  home: readPaginationScope('home'),
  blog: readPaginationScope('blog'),
  bits: readPaginationScope('bits'),
  devlog: readPaginationScope('devlog'),
  archive: readPaginationScope('archive')
});

export const normalizeHeroImageInput = (value: unknown): string | null => {
  const rawValue = normalizeTrimmed(value);
  if (!rawValue) return null;
  return normalizeHeroImageSrcValue(rawValue) ?? rawValue;
};

export const normalizeHeroImageAlt = (value: unknown): string => {
  const rawValue = normalizeTrimmed(value);
  return rawValue || ADMIN_HERO_IMAGE_ALT_DEFAULT;
};

export const normalizeSiteFaviconInput = (slot: SiteFaviconSlot, value: unknown): string | null => {
  const rawValue = normalizeTrimmed(value);
  if (!rawValue) return null;
  return normalizeSiteFaviconPath(slot, rawValue) ?? rawValue;
};
