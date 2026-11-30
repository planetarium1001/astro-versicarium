/**
 * settings 的「归一化层」：导航排序、社交链接位置、首页入口链接、社交条目展开。
 *
 * 与校验路径共用同一批判定（`getAdminNavOrderIssues` / `getAdminSocialOrderIssues` /
 * `isAdmin*`），读路径不另写一套排序合法性规则。
 */
import { isRecord } from '../is-record';
import {
  ADMIN_HOME_INTRO_LINK_LIMIT,
  ADMIN_NAV_IDS,
  ADMIN_NAV_ORDER_MAX,
  ADMIN_NAV_ORDER_MIN,
  ADMIN_NAV_ORNAMENT_MAX_LENGTH,
  ADMIN_SOCIAL_CUSTOM_LIMIT,
  ADMIN_SOCIAL_ORDER_MAX,
  ADMIN_SOCIAL_ORDER_MIN,
  ADMIN_SOCIAL_PRESET_IDS
} from '../admin-console/theme-shared/constants';
import {
  getAdminNavOrderIssues,
  getAdminSocialOrderIssues,
  isAdminNavOrderValue,
  isAdminSocialOrderValue
} from '../admin-console/theme-shared/guards';
import {
  DEFAULT_PRESET_SOCIAL_ORDER,
  LEGACY_NAV,
  LEGACY_NAV_ORDER,
  PRESET_SOCIAL_ITEMS,
  cloneNavItems,
  clonePresetSocialOrder,
  cloneSocialCustomItems
} from './defaults';
import {
  asBoolean,
  asHttpsUrl,
  asHomeIntroLinkKey,
  asInteger,
  asNavId,
  asNonEmptyString,
  asNullableSingleLineString,
  asSocialIconKey
} from './coerce';
import type {
  HomeIntroLinkKey,
  ResolvedSocialItem,
  SidebarNavId,
  SidebarNavItem,
  SiteSocialCustomItem,
  SiteSocialLinks,
  SiteSocialPresetOrder
} from './schema';

export const claimAvailableOrder = (
  usedOrders: Set<number>,
  preferredOrder: number,
  fallbackOrder: number,
  isValidOrder: (value: number) => boolean,
  minOrder: number,
  maxOrder: number
): number => {
  if (isValidOrder(preferredOrder) && !usedOrders.has(preferredOrder)) {
    usedOrders.add(preferredOrder);
    return preferredOrder;
  }

  if (isValidOrder(fallbackOrder) && !usedOrders.has(fallbackOrder)) {
    usedOrders.add(fallbackOrder);
    return fallbackOrder;
  }

  for (let order = minOrder; order <= maxOrder; order += 1) {
    if (usedOrders.has(order)) continue;
    usedOrders.add(order);
    return order;
  }

  usedOrders.add(fallbackOrder);
  return fallbackOrder;
};

export const sortSidebarNavItems = (items: readonly SidebarNavItem[]): SidebarNavItem[] =>
  [...items].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return ADMIN_NAV_IDS.indexOf(a.id) - ADMIN_NAV_IDS.indexOf(b.id);
  });

export const normalizeSidebarNavItems = (items: readonly SidebarNavItem[]): SidebarNavItem[] => {
  const normalized = cloneNavItems(items);
  const hasOrderIssues = getAdminNavOrderIssues(
    normalized.map((item) => ({
      key: item.id,
      order: item.order
    }))
  ).length > 0;

  if (!hasOrderIssues) {
    return sortSidebarNavItems(normalized);
  }

  const usedOrders = new Set<number>();
  const nextItems = normalized.map((item) => ({
    ...item,
    order: claimAvailableOrder(
      usedOrders,
      item.order,
      LEGACY_NAV_ORDER.get(item.id) ?? ADMIN_NAV_IDS.indexOf(item.id) + 1,
      isAdminNavOrderValue,
      ADMIN_NAV_ORDER_MIN,
      ADMIN_NAV_ORDER_MAX
    )
  }));

  return sortSidebarNavItems(nextItems);
};

export const normalizeSocialOrderState = (
  presetOrder: Readonly<SiteSocialPresetOrder>,
  customItems: readonly SiteSocialCustomItem[]
): { presetOrder: SiteSocialPresetOrder; customItems: SiteSocialCustomItem[] } => {
  const nextPresetOrder = clonePresetSocialOrder(presetOrder);
  const nextCustomItems = cloneSocialCustomItems(customItems);
  const hasOrderIssues = getAdminSocialOrderIssues(
    nextPresetOrder,
    nextCustomItems.map((item, index) => ({
      key: String(index),
      order: item.order
    }))
  ).length > 0;

  if (!hasOrderIssues) {
    return {
      presetOrder: nextPresetOrder,
      customItems: nextCustomItems
    };
  }

  const usedOrders = new Set<number>();

  ADMIN_SOCIAL_PRESET_IDS.forEach((id) => {
    nextPresetOrder[id] = claimAvailableOrder(
      usedOrders,
      nextPresetOrder[id],
      DEFAULT_PRESET_SOCIAL_ORDER[id],
      isAdminSocialOrderValue,
      ADMIN_SOCIAL_ORDER_MIN,
      ADMIN_SOCIAL_ORDER_MAX
    );
  });

  nextCustomItems.forEach((item, index) => {
    item.order = claimAvailableOrder(
      usedOrders,
      item.order,
      PRESET_SOCIAL_ITEMS.length + index + 1,
      isAdminSocialOrderValue,
      ADMIN_SOCIAL_ORDER_MIN,
      ADMIN_SOCIAL_ORDER_MAX
    );
  });

  return {
    presetOrder: nextPresetOrder,
    customItems: nextCustomItems
  };
};

export const parseSidebarNav = (value: unknown): SidebarNavItem[] | undefined => {
  if (!Array.isArray(value)) return undefined;

  const merged = new Map<SidebarNavId, SidebarNavItem>(
    LEGACY_NAV.map((item) => [item.id, { ...item }])
  );
  let hasOverride = false;

  for (const row of value) {
    if (!isRecord(row)) continue;
    const id = asNavId(row.id);
    if (!id) continue;
    const current = merged.get(id);
    if (!current) continue;

    const label = asNonEmptyString(row.label) ?? current.label;
    const ornament = asNullableSingleLineString(row.ornament, ADMIN_NAV_ORNAMENT_MAX_LENGTH);
    const visible = asBoolean(row.visible) ?? current.visible;
    const rawOrder = asInteger(row.order);
    const order = rawOrder !== undefined && isAdminNavOrderValue(rawOrder) ? rawOrder : current.order;

    merged.set(id, {
      id,
      label,
      ornament: ornament === undefined ? current.ornament : ornament,
      visible,
      order
    });
    hasOverride = true;
  }

  if (!hasOverride) return undefined;
  return Array.from(merged.values()).sort((a, b) => a.order - b.order);
};

export const parseSocialCustomItems = (value: unknown): SiteSocialCustomItem[] | undefined => {
  if (!Array.isArray(value)) return undefined;

  const normalized: SiteSocialCustomItem[] = [];
  const seenIds = new Set<string>();

  for (const [index, row] of value.entries()) {
    if (!isRecord(row)) continue;

    const label = asNonEmptyString(row.label);
    const href = asHttpsUrl(row.href);
    if (!label || !href) continue;

    const baseId = asNonEmptyString(row.id) ?? `custom-${index + 1}`;
    let id = baseId;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    seenIds.add(id);
    const rawOrder = asInteger(row.order);

    normalized.push({
      id,
      label,
      href,
      iconKey: asSocialIconKey(row.iconKey) ?? 'website',
      visible: asBoolean(row.visible) ?? true,
      order: rawOrder !== undefined && isAdminSocialOrderValue(rawOrder) ? rawOrder : index + 1
    });

    if (normalized.length >= ADMIN_SOCIAL_CUSTOM_LIMIT) break;
  }

  return normalized;
};

export const parseHomeIntroLinks = (value: unknown): HomeIntroLinkKey[] | undefined => {
  if (!Array.isArray(value)) return undefined;

  const normalized: HomeIntroLinkKey[] = [];
  const seen = new Set<HomeIntroLinkKey>();

  for (const item of value) {
    const linkKey = asHomeIntroLinkKey(item);
    if (!linkKey || seen.has(linkKey)) continue;
    normalized.push(linkKey);
    seen.add(linkKey);

    if (normalized.length >= ADMIN_HOME_INTRO_LINK_LIMIT) break;
  }

  return normalized.length ? normalized : undefined;
};

export const buildResolvedSocialItems = (
  socialLinks: Pick<SiteSocialLinks, 'github' | 'x' | 'email' | 'presetOrder'>,
  customItems: readonly SiteSocialCustomItem[]
): ResolvedSocialItem[] => {
  const presetItems = PRESET_SOCIAL_ITEMS.flatMap((item, index) => {
    const href =
      item.id === 'email'
        ? socialLinks.email
          ? `mailto:${socialLinks.email}`
          : null
        : socialLinks[item.id];

    if (!href) return [];

    return [
      {
        id: item.id,
        label: item.label,
        href,
        iconKey: item.iconKey,
        kind: 'preset' as const,
        visible: true,
        order: socialLinks.presetOrder[item.id],
        sortIndex: index
      }
    ];
  });

  const customResolved = customItems.map((item, index) => ({
    ...item,
    kind: 'custom' as const,
    sortIndex: PRESET_SOCIAL_ITEMS.length + index
  }));

  return [...presetItems, ...customResolved]
    .sort((a, b) => a.order - b.order || a.sortIndex - b.sortIndex)
    .map(({ sortIndex: _sortIndex, ...item }) => item);
};
