/**
 * 行内归属快捷操作（单元 05 / ac-23）的逻辑层。
 *
 * 覆盖六项动作：加入内容系列（含「新建系列」）、移出内容系列、加入版本组、移出版本组、
 * 新建版本、置顶 / 取消置顶。三件事都在这里定死，组件与脚本只做 DOM：
 *
 * 1. 写哪个键：归属类改动只碰 `series` / `seriesName` / `seriesOrder` / `versionGroup`，
 *    并发出去的 `frontmatter` 是「原 values + 目标键」，正文（body）永远不在请求体里；
 * 2. 写哪个接口：归属类 → 既有 entry 端点（frontmatter-only patch）；新建版本 → 既有
 *    create-version 端点；置顶 → 既有 order 端点。**不新增第三类写接口**；
 * 3. 语义细节：
 *    - 加入系列：`series` = 系列 slug、`seriesName` = 系列名、`seriesOrder` = max(同系列现有
 *      `seriesOrder`) + 1（由 `content-series-options` 的 builder 算，`nextOrder` 默认 1）；
 *    - 移出系列：删三个 series 键（不是置空），**不重编号**剩余成员：重编号会一次改 N 个文件，
 *      且列表里看不到差别，收益低于写作期间误改别人次序的风险；
 *    - 加入版本组：只写 `versionGroup`，不给 `versionOrder` 补默认值（版本顺序由作者按需填，
 *      自动补一个数字会让「最新/历史」判定在没有依据时变化）；
 *    - 移出版本组：只删 `versionGroup`，保留 `versionLabel` / `versionName` / `versionSummary` /
 *      `versionOrder`——它们是作者写过的内容，删掉无法恢复，而重新加入版本组时还能接着用。
 *
 * 依赖都是客户端安全模块（`content-copy` / `content-series-options` / `content-series` /
 * `entry-transport` / `order-mode` / `slug-rules`），因此列表页脚本与弹窗可以直接 import，
 * 也可以在没有 DOM 的 node 环境里用假 fetch 断言 payload。
 */

import {
  ADMIN_CONTENT_FIELD_COPY,
  getAdminContentOrderLabel,
  getAdminContentSeriesBadgeTitle
} from './content-copy';
import { getAdminContentSeriesBadgeLabel } from './content-series';
import {
  buildSeriesSelectionPatch,
  isAdminSeriesSlugValid,
  type AdminContentSeriesOption,
  type AdminVersionGroupOption
} from './content-series-options';
import { BLOG_PUBLIC_SLUG_RE, slugifyEntryTitle } from '../../utils/slug-rules';
import {
  getPayloadEditorPayload,
  getPayloadErrors,
  getPayloadRevision,
  isPayloadOk,
  parseResponseBody
} from '../../scripts/admin-content/entry-transport';
import {
  buildAdminContentPinRequest,
  readAdminContentOrderResponse,
  type AdminContentOrderApplyRequest
} from '../../scripts/admin-content/order-mode-requests';
import type { AdminContentOrderState } from '../../scripts/admin-content/order-mode-status';

/** 归属快捷操作只支持这两类内容区：其他集合没有 `series` / `versionGroup`。 */
export type AdminContentMembershipCollection = 'blog' | 'projects';

/** 归属字段：写盘计划只允许出现这四个键。 */
export type AdminContentMembershipFieldKey =
  | 'series'
  | 'seriesName'
  | 'seriesOrder'
  | 'versionGroup';

const MEMBERSHIP_FIELD_KEYS: readonly AdminContentMembershipFieldKey[] = [
  'series',
  'seriesName',
  'seriesOrder',
  'versionGroup'
];

/**
 * 动作 id：ac-23 的六项动作 + `create-series`（「新建系列」是加入系列的创建模式，
 * 与 `AdminSeriesPicker` 的「＋ 新建系列…」同一条写路径，但单独记账便于验收与测试）。
 */
export type AdminContentMembershipActionId =
  | 'join-series'
  | 'create-series'
  | 'leave-series'
  | 'join-version-group'
  | 'leave-version-group'
  | 'create-version'
  | 'pin'
  | 'unpin';

/** ac-23 的六项动作（UI 顺序）：`join-series` 一项内含「＋ 新建系列…」。 */
export const ADMIN_CONTENT_MEMBERSHIP_ACTIONS = [
  { id: 'join-series', label: '加入内容系列', includesCreate: true },
  { id: 'leave-series', label: '移出内容系列', includesCreate: false },
  { id: 'join-version-group', label: '加入版本组', includesCreate: false },
  { id: 'leave-version-group', label: '移出版本组', includesCreate: false },
  { id: 'create-version', label: '新建版本', includesCreate: false },
  { id: 'pin', label: '置顶 / 取消置顶', includesCreate: false }
] as const satisfies readonly {
  id: AdminContentMembershipActionId;
  label: string;
  includesCreate: boolean;
}[];

/**
 * 中文文案：结构名（内容系列 / 版本组 / 系列名称 / 系列次序）复用 `content-copy.ts`，
 * 这里只加动作词与错误句。任何一句都不得出现 `series` / `versionGroup` 裸键名。
 */
export const ADMIN_CONTENT_MEMBERSHIP_COPY = {
  trigger: '归属…',
  dialogLabel: '归属快捷操作',
  dialogHint: '保存归属只写归属字段，不动正文。',
  submit: '保存归属',
  close: '关闭',
  pendingHint: '改动在点「保存归属」后才写盘；关闭弹窗不会丢掉未保存的选择。',
  seriesSection: ADMIN_CONTENT_FIELD_COPY.series ?? '内容系列',
  versionGroupSection: ADMIN_CONTENT_FIELD_COPY.versionGroup ?? '版本组',
  seriesOrderLabel: getAdminContentOrderLabel('seriesOrder'),
  leaveSeries: '移出内容系列',
  leaveVersionGroup: '移出版本组',
  createVersion: '新建版本',
  createVersionHint: '以该条目所属版本组的最新版为模板，新建一个草稿版本。',
  pin: '置顶',
  unpin: '取消置顶',
  seriesNone: '当前没有加入内容系列',
  seriesCurrent: (label: string): string => `当前内容系列：${label}`,
  seriesNext: (label: string): string => `保存后：${label}`,
  versionGroupNone: '当前不是版本组',
  versionGroupCurrent: (slug: string): string => `当前版本组：${slug}`,
  projectUnsupported:
    '项目没有内容系列，也没有 frontmatter 版本组；版本关系由「项目标识」决定，请在项目信息弹窗里调整。',
  errors: {
    seriesNotFound: (slug: string): string => `没有找到内容系列「${slug}」，请刷新后重试`,
    seriesNameEmpty: '系列名称不能为空',
    seriesSlugInvalid: (name: string): string =>
      `「${name}」无法生成合法的系列标识：只支持字母、数字、中文与连字符`,
    seriesExists: (name: string, slug: string): string =>
      `内容系列「${name}」已存在（标识 ${slug}），请直接选择`,
    seriesNotMember: '当前条目不在内容系列里',
    projectsNoSeries: '项目没有内容系列',
    versionGroupNotFound: (slug: string): string => `没有找到版本组「${slug}」，请刷新后重试`,
    versionGroupInvalid: (slug: string): string =>
      `版本组标识必须是 kebab-case（允许中文）：${slug}`,
    versionGroupNotMember: '当前条目不在版本组里',
    projectsNoVersionGroup: '项目的版本关系由「项目标识」决定，请在项目信息弹窗里调整',
    createVersionBlogOnly: '只有文章可以在列表里新建版本',
    pinBlogOnly: '只有文章可以置顶',
    pinNoSnapshot: '当前页没有顺序快照，请刷新后重试',
    pinKeyMissing: '这一行不在顺序文件里，请刷新后重试',
    entryConflict: '内容文件已在别处修改，已拒绝覆盖，请刷新该行后重试',
    createVersionFailed: '新建版本失败：服务端未返回编辑地址',
    requestFailed: '请求失败，请检查本地开发服务日志后重试',
    orderConflict: '顺序已在其他窗口或文件中改动，已拒绝覆盖，请刷新后重试',
    nothingChanged: '归属没有改动'
  }
} as const;

export type AdminContentMembershipEntryState = {
  collection: AdminContentMembershipCollection;
  entryId: string;
  /** entry 端点 GET 返回的 revision（写入必需）。 */
  revision: string;
  /** entry 端点 GET 返回的 `payload.values`（字段袋，含全部未改动键）。 */
  values: Readonly<Record<string, unknown>>;
};

/** 系列选择：保留 / 移出 / 加入已有 / 新建（名称派生 slug）。 */
export type AdminContentMembershipSeriesSelection =
  | { kind: 'keep' }
  | { kind: 'leave' }
  | { kind: 'join'; slug: string }
  | { kind: 'create'; name: string };

/** 版本组选择：保留 / 移出 / 加入已有。 */
export type AdminContentMembershipVersionGroupSelection =
  | { kind: 'keep' }
  | { kind: 'leave' }
  | { kind: 'join'; slug: string };

export type AdminContentMembershipSelection = {
  series: AdminContentMembershipSeriesSelection;
  versionGroup: AdminContentMembershipVersionGroupSelection;
};

/** 归属类写盘计划：entry 端点 frontmatter-only patch。 */
export type AdminContentMembershipFrontmatterPlan = {
  kind: 'frontmatter';
  collection: AdminContentMembershipCollection;
  entryId: string;
  revision: string;
  actions: readonly AdminContentMembershipActionId[];
  /** 本次真正改动的键（与当前 values 比较后的差集）。 */
  keys: readonly AdminContentMembershipFieldKey[];
  /** 完整字段袋：原 values + 目标键，直接作为 entry POST 的 `frontmatter`。 */
  frontmatter: Record<string, unknown>;
  summary: string;
};

/** 新建版本：create-version 端点，服务端复制最新版为草稿。 */
export type AdminContentMembershipCreateVersionPlan = {
  kind: 'create-version';
  actions: readonly ['create-version'];
  entryId: string;
  request: { entryId: string };
  summary: string;
};

/** 置顶 / 取消置顶：order 端点，`_order.json` 的 pinned 段。 */
export type AdminContentMembershipPinPlan = {
  kind: 'pin';
  actions: readonly ['pin' | 'unpin'];
  key: string;
  pinned: boolean;
  request: AdminContentOrderApplyRequest;
  summary: string;
};

export type AdminContentMembershipNoopPlan = {
  kind: 'noop';
  actions: readonly [];
  summary: string;
};

export type AdminContentMembershipPlan =
  | AdminContentMembershipFrontmatterPlan
  | AdminContentMembershipCreateVersionPlan
  | AdminContentMembershipPinPlan
  | AdminContentMembershipNoopPlan;

export type AdminContentMembershipPlanResult =
  | { ok: true; plan: AdminContentMembershipPlan }
  | { ok: false; message: string };

const readText = (values: Readonly<Record<string, unknown>>, key: string): string => {
  const value = values[key];
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
};

/** 当前归属状态（列表行、弹窗摘要、可用性判断共用同一份读取）。 */
export type AdminContentMembershipState = {
  series: string;
  seriesName: string;
  seriesOrder: string;
  versionGroup: string;
  versionLabel: string;
};

export const readAdminContentMembershipState = (
  values: Readonly<Record<string, unknown>>
): AdminContentMembershipState => ({
  series: readText(values, 'series'),
  seriesName: readText(values, 'seriesName'),
  seriesOrder: readText(values, 'seriesOrder'),
  versionGroup: readText(values, 'versionGroup'),
  versionLabel: readText(values, 'versionLabel')
});

const diffKeys = (
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>
): AdminContentMembershipFieldKey[] =>
  MEMBERSHIP_FIELD_KEYS.filter((key) => readText(before, key) !== readText(after, key));

const getSeriesLabel = (name: string, slug: string): string => (name || slug);

const buildSeriesChangePatch = (
  input: {
    state: AdminContentMembershipEntryState;
    selection: AdminContentMembershipSeriesSelection;
    seriesOptions: readonly AdminContentSeriesOption[];
  },
  actions: AdminContentMembershipActionId[]
): { patch: { series: string; seriesName: string; seriesOrder: string }; summary: string } | { error: string } => {
  const current = readAdminContentMembershipState(input.state.values);
  const currentSelection = {
    series: current.series,
    seriesName: current.seriesName,
    seriesOrder: current.seriesOrder
  };

  if (input.selection.kind === 'leave') {
    if (!current.series) return { error: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.seriesNotMember };
    actions.push('leave-series');
    return {
      patch: { series: '', seriesName: '', seriesOrder: '' },
      summary: `移出内容系列「${getSeriesLabel(current.seriesName, current.series)}」`
    };
  }

  if (input.selection.kind === 'join') {
    const slug = input.selection.slug.trim();
    const option = input.seriesOptions.find((candidate) => candidate.slug === slug);
    if (!option) {
      return { error: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.seriesNotFound(slug) };
    }
    const patch = buildSeriesSelectionPatch({
      current: currentSelection,
      change: { kind: 'option', option }
    });
    actions.push('join-series');
    return {
      patch,
      summary: `加入内容系列「${option.name || option.slug}」，系列次序 ${patch.seriesOrder || option.nextOrder}`
    };
  }

  if (input.selection.kind === 'create') {
    const name = input.selection.name.trim();
    if (!name) return { error: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.seriesNameEmpty };
    const slug = slugifyEntryTitle(name);
    if (!slug || !isAdminSeriesSlugValid(slug) || !BLOG_PUBLIC_SLUG_RE.test(slug)) {
      return { error: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.seriesSlugInvalid(name) };
    }
    if (input.seriesOptions.some((option) => option.slug === slug)) {
      return { error: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.seriesExists(name, slug) };
    }
    const patch = buildSeriesSelectionPatch({
      current: currentSelection,
      change: { kind: 'create', draft: { slug, name } }
    });
    actions.push('create-series');
    return {
      patch,
      summary: `新建内容系列「${name}」（标识 ${slug}），系列次序 ${patch.seriesOrder || '1'}`
    };
  }

  return { error: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.nothingChanged };
};

/**
 * 归属计划：系列与版本组可以在同一次提交里一起改（一次 entry POST，一个 revision）。
 *
 * 规则：
 * - 只写目标键，其它键原样带回，正文不在请求体里（`body` 不出现）；
 * - 加入系列用 `content-series-options` 的 `buildSeriesSelectionPatch`（与信息弹窗同一实现）；
 * - 未提供版本组选项时不校验「版本组是否存在」（弹窗只从选项里选，脚本侧可少传）。
 */
export const buildAdminContentMembershipPlan = (input: {
  state: AdminContentMembershipEntryState;
  selection: AdminContentMembershipSelection;
  seriesOptions?: readonly AdminContentSeriesOption[];
  versionGroupOptions?: readonly AdminVersionGroupOption[];
}): AdminContentMembershipPlanResult => {
  const { state, selection } = input;
  const seriesOptions = input.seriesOptions ?? [];
  const actions: AdminContentMembershipActionId[] = [];
  let frontmatter: Record<string, unknown> = { ...state.values };
  let summary = '';

  if (selection.series.kind !== 'keep') {
    if (state.collection !== 'blog') {
      return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.projectsNoSeries };
    }
    const seriesChange = buildSeriesChangePatch(
      { state, selection: selection.series, seriesOptions },
      actions
    );
    if ('error' in seriesChange) return { ok: false, message: seriesChange.error };
    frontmatter = {
      ...frontmatter,
      series: seriesChange.patch.series,
      seriesName: seriesChange.patch.seriesName,
      seriesOrder: seriesChange.patch.seriesOrder
    };
    summary = seriesChange.summary;
  }

  if (selection.versionGroup.kind !== 'keep') {
    if (state.collection !== 'blog') {
      return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.projectsNoVersionGroup };
    }
    const current = readAdminContentMembershipState(state.values);
    if (selection.versionGroup.kind === 'leave') {
      if (!current.versionGroup) {
        return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.versionGroupNotMember };
      }
      actions.push('leave-version-group');
      frontmatter = { ...frontmatter, versionGroup: '' };
      summary = summary
        ? `${summary}；移出版本组「${current.versionGroup}」`
        : `移出版本组「${current.versionGroup}」`;
    } else {
      const slug = selection.versionGroup.slug.trim();
      if (!BLOG_PUBLIC_SLUG_RE.test(slug)) {
        return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.versionGroupInvalid(slug) };
      }
      const options = input.versionGroupOptions;
      if (options && options.length > 0 && !options.some((option) => option.slug === slug)) {
        return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.versionGroupNotFound(slug) };
      }
      actions.push('join-version-group');
      // 只改 versionGroup：versionOrder 等版本键保持作者原值（不补默认值）。
      frontmatter = { ...frontmatter, versionGroup: slug };
      summary = summary ? `${summary}；加入版本组「${slug}」` : `加入版本组「${slug}」`;
    }
  }

  const keys = diffKeys(state.values, frontmatter);
  if (keys.length === 0) {
    return {
      ok: true,
      plan: {
        kind: 'noop',
        actions: [],
        summary: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.nothingChanged
      }
    };
  }

  return {
    ok: true,
    plan: {
      kind: 'frontmatter',
      collection: state.collection,
      entryId: state.entryId,
      revision: state.revision,
      actions,
      keys,
      frontmatter,
      summary
    }
  };
};

/** entry 端点 POST 的请求体：只有 frontmatter，没有 body（不动正文）。 */
export const buildAdminContentMembershipEntryBody = (
  plan: AdminContentMembershipFrontmatterPlan
): {
  collection: AdminContentMembershipCollection;
  entryId: string;
  revision: string;
  frontmatter: Record<string, unknown>;
} => ({
  collection: plan.collection,
  entryId: plan.entryId,
  revision: plan.revision,
  frontmatter: plan.frontmatter
});

/** 新建版本：create-version 端点只需要 entryId（服务端取最新版做模板）。 */
export const buildAdminContentMembershipCreateVersionPlan = (input: {
  state: AdminContentMembershipEntryState;
}): AdminContentMembershipPlanResult => {
  if (input.state.collection !== 'blog') {
    return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.createVersionBlogOnly };
  }
  return {
    ok: true,
    plan: {
      kind: 'create-version',
      actions: ['create-version'],
      entryId: input.state.entryId,
      request: { entryId: input.state.entryId },
      summary: ADMIN_CONTENT_MEMBERSHIP_COPY.createVersionHint
    }
  };
};

/**
 * 置顶 / 取消置顶：读页面里的 `_order.json` 快照（SSR 由 `readAdminContentOrderState` 写进
 * `data-admin-order-state`）拿 revision，交给 `buildAdminContentPinRequest` 组 apply 请求。
 * revision 逻辑与排序模式完全共用，这里不复制。
 */
export const buildAdminContentMembershipPinPlan = (input: {
  state: AdminContentMembershipEntryState;
  title: string;
  key: string;
  order: AdminContentOrderState | null;
}): AdminContentMembershipPlanResult => {
  if (input.state.collection !== 'blog') {
    return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinBlogOnly };
  }
  const key = input.key.trim();
  if (!key) return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinKeyMissing };
  if (!input.order) {
    return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinNoSnapshot };
  }
  const request = buildAdminContentPinRequest({ collection: 'blog', state: input.order, key });
  if (!request) {
    return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinKeyMissing };
  }
  const pinned = (request.pinned ?? []).includes(key);
  return {
    ok: true,
    plan: {
      kind: 'pin',
      actions: [pinned ? 'pin' : 'unpin'],
      key,
      pinned,
      request,
      summary: pinned ? `已置顶「${input.title}」` : `已取消置顶「${input.title}」`
    }
  };
};

/** 六项动作的可用性：弹窗据此显隐按钮，并用中文原因解释为什么不可用。 */
export type AdminContentMembershipAvailability = {
  joinSeries: boolean;
  leaveSeries: boolean;
  joinVersionGroup: boolean;
  leaveVersionGroup: boolean;
  createVersion: boolean;
  pin: boolean;
  reasons: Partial<
    Record<
      'joinSeries' | 'leaveSeries' | 'joinVersionGroup' | 'leaveVersionGroup' | 'createVersion' | 'pin',
      string
    >
  >;
};

export const getAdminContentMembershipAvailability = (input: {
  collection: AdminContentMembershipCollection;
  values: Readonly<Record<string, unknown>>;
  seriesOptions?: readonly AdminContentSeriesOption[];
  versionGroupOptions?: readonly AdminVersionGroupOption[];
  /** 行内有 `_order.json` 键（= 页面带顺序快照）时才允许置顶。 */
  pinAvailable?: boolean;
}): AdminContentMembershipAvailability => {
  const seriesOptions = input.seriesOptions ?? [];
  const versionGroupOptions = input.versionGroupOptions ?? [];
  const current = readAdminContentMembershipState(input.values);

  if (input.collection !== 'blog') {
    return {
      joinSeries: false,
      leaveSeries: false,
      joinVersionGroup: false,
      leaveVersionGroup: false,
      createVersion: false,
      pin: false,
      reasons: {
        joinSeries: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.projectsNoSeries,
        leaveSeries: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.projectsNoSeries,
        joinVersionGroup: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.projectsNoVersionGroup,
        leaveVersionGroup: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.projectsNoVersionGroup,
        createVersion: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.createVersionBlogOnly,
        pin: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinBlogOnly
      }
    };
  }

  const joinSeries = seriesOptions.length > 0;
  const leaveSeries = current.series.length > 0;
  const joinVersionGroup = versionGroupOptions.length > 0;
  const leaveVersionGroup = current.versionGroup.length > 0;
  const pin = input.pinAvailable === true;

  return {
    joinSeries,
    leaveSeries,
    joinVersionGroup,
    leaveVersionGroup,
    createVersion: true,
    pin,
    reasons: {
      ...(joinSeries ? {} : { joinSeries: '还没有可选的内容系列，可以先用「＋ 新建系列…」新建' }),
      ...(leaveSeries ? {} : { leaveSeries: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.seriesNotMember }),
      ...(joinVersionGroup ? {} : { joinVersionGroup: '还没有可选的版本组' }),
      ...(leaveVersionGroup ? {} : { leaveVersionGroup: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.versionGroupNotMember }),
      ...(pin ? {} : { pin: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinNoSnapshot })
    }
  };
};

/** 行内徽标更新：写成功后按新值刷新该行（不整页刷新）。 */
export type AdminContentMembershipSeriesBadgeUpdate = {
  slug: string;
  name: string;
  badge: string;
  title: string;
};

export type AdminContentMembershipRowUpdate = {
  /** 缺省 = 不动；null = 移除系列徽标。 */
  series?: AdminContentMembershipSeriesBadgeUpdate | null;
  /** 缺省 = 不动；null = 不是版本组。 */
  versionGroup?: string | null;
  summary: string;
};

/**
 * 写成功后行内要改什么：只描述「该行要变成什么样」，DOM 写入留给脚本。
 *
 * 位次是**估算**：新成员用 `max(seriesOrder)+1` 追加，位次按「排在最后」算
 * （`total = 系列现有成员数 + 1`）。若系列里还有未写 `seriesOrder` 的历史成员，
 * 真实位次可能不同；刷新列表即得以服务端为准的序号，徽标 title 会带原文说明。
 */
export const describeAdminContentMembershipRowUpdate = (input: {
  plan: AdminContentMembershipPlan;
  seriesOptions?: readonly AdminContentSeriesOption[];
}): AdminContentMembershipRowUpdate | null => {
  const { plan } = input;
  if (plan.kind !== 'frontmatter') return null;

  const update: AdminContentMembershipRowUpdate = { summary: plan.summary };
  const touchesSeries = plan.keys.some((key) => key === 'series' || key === 'seriesName' || key === 'seriesOrder');
  if (touchesSeries) {
    const slug = readText(plan.frontmatter, 'series');
    if (!slug) {
      update.series = null;
    } else {
      const name = readText(plan.frontmatter, 'seriesName') || slug;
      const option = (input.seriesOptions ?? []).find((candidate) => candidate.slug === slug);
      const declaredOrder = Number.parseInt(readText(plan.frontmatter, 'seriesOrder'), 10);
      // 新建系列（选项里查不到）视为第一篇；加入已有系列视为追加到最后。
      const total = option ? Math.max(1, option.memberCount + 1) : 1;
      const index = Number.isFinite(declaredOrder) && declaredOrder > 0
        ? Math.min(declaredOrder, total)
        : total;
      update.series = {
        slug,
        name,
        badge: getAdminContentSeriesBadgeLabel({ name, index, total }),
        title: getAdminContentSeriesBadgeTitle({ index, total })
      };
    }
  }

  if (plan.keys.includes('versionGroup')) {
    const versionGroup = readText(plan.frontmatter, 'versionGroup');
    update.versionGroup = versionGroup ? versionGroup : null;
  }

  return update;
};

/** 归属写接口：全部复用既有端点。 */
export type AdminContentMembershipEndpoints = {
  /** 既有 entry 端点（frontmatter-only patch）。 */
  entry: string;
  /** 既有 order 端点（置顶写 `_order.json`）。 */
  order: string;
  /** 既有 create-version 端点（新建版本）。 */
  createVersion: string;
};

export type AdminContentMembershipSubmitResult =
  | {
    ok: true;
    kind: 'frontmatter';
    summary: string;
    revision: string;
    nextValues: Record<string, unknown>;
  }
  | { ok: true; kind: 'create-version'; summary: string; entryId: string; editHref: string }
  | {
    ok: true;
    kind: 'pin';
    summary: string;
    pinned: boolean;
    revision: string;
    pinnedKeys: readonly string[];
    orderKeys: readonly string[];
  }
  | { ok: true; kind: 'noop'; summary: string }
  | { ok: false; message: string };

const postJson = async (
  fetchImpl: typeof fetch,
  endpoint: string,
  body: unknown
): Promise<Response> =>
  fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body)
  });

const readCreateVersionResult = (
  payload: unknown
): { entryId: string; editHref: string } | null => {
  if (typeof payload !== 'object' || payload === null) return null;
  const record = payload as Record<string, unknown>;
  const result = record.result;
  if (typeof result !== 'object' || result === null) return null;
  const resultRecord = result as Record<string, unknown>;
  const editHref = typeof resultRecord.editHref === 'string' ? resultRecord.editHref.trim() : '';
  const entryId = typeof resultRecord.entryId === 'string' ? resultRecord.entryId.trim() : '';
  return editHref && entryId ? { entryId, editHref } : null;
};

/**
 * 执行归属计划：三个端点各一段，返回中文结果。
 * `fetchImpl` 可注入，node 环境下用假 fetch 断言 URL / method / body。
 */
export const submitAdminContentMembershipPlan = async (input: {
  plan: AdminContentMembershipPlan;
  endpoints: AdminContentMembershipEndpoints;
  fetchImpl?: typeof fetch;
}): Promise<AdminContentMembershipSubmitResult> => {
  const { plan } = input;
  const fetchImpl = input.fetchImpl ?? fetch;

  if (plan.kind === 'noop') {
    return { ok: true, kind: 'noop', summary: plan.summary };
  }

  if (plan.kind === 'create-version') {
    try {
      const response = await postJson(fetchImpl, input.endpoints.createVersion, plan.request);
      const payload = await parseResponseBody(response);
      if (!response.ok || !isPayloadOk(payload)) {
        const errors = getPayloadErrors(payload);
        return {
          ok: false,
          message: errors.join('；') || ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed
        };
      }
      const result = readCreateVersionResult(payload);
      if (!result) {
        return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.createVersionFailed };
      }
      return {
        ok: true,
        kind: 'create-version',
        summary: `已新建草稿版本「${result.entryId}」`,
        entryId: result.entryId,
        editHref: result.editHref
      };
    } catch {
      return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
    }
  }

  if (plan.kind === 'pin') {
    try {
      const response = await postJson(fetchImpl, input.endpoints.order, plan.request);
      const result = await readAdminContentOrderResponse(response);
      if (result.kind === 'saved') {
        return {
          ok: true,
          kind: 'pin',
          summary: plan.summary,
          pinned: plan.pinned,
          revision: result.revision,
          pinnedKeys: result.pinned,
          orderKeys: result.order
        };
      }
      if (result.kind === 'conflict') {
        return {
          ok: false,
          message: result.message || ADMIN_CONTENT_MEMBERSHIP_COPY.errors.orderConflict
        };
      }
      return {
        ok: false,
        message: result.message || ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed
      };
    } catch {
      return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
    }
  }

  try {
    const response = await postJson(
      fetchImpl,
      input.endpoints.entry,
      buildAdminContentMembershipEntryBody(plan)
    );
    const payload = await parseResponseBody(response);
    if (response.status === 409) {
      return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.entryConflict };
    }
    if (!response.ok || !isPayloadOk(payload)) {
      const errors = getPayloadErrors(payload);
      return {
        ok: false,
        message: errors.join('；') || ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed
      };
    }
    const nextValues = getPayloadEditorPayload(payload)?.values ?? plan.frontmatter;
    return {
      ok: true,
      kind: 'frontmatter',
      summary: plan.summary,
      revision: getPayloadRevision(payload) ?? plan.revision,
      nextValues: { ...nextValues } as Record<string, unknown>
    };
  } catch {
    return { ok: false, message: ADMIN_CONTENT_MEMBERSHIP_COPY.errors.requestFailed };
  }
};

/** 行内触发按钮的 dataset → 归属目标（脚本做事件委托时用）。 */
export type AdminContentMembershipTrigger = {
  collection: AdminContentMembershipCollection;
  entryId: string;
  title: string;
};

export const readAdminContentMembershipTriggerData = (
  dataset: Readonly<Record<string, string | undefined>>
): AdminContentMembershipTrigger | null => {
  const collection = (dataset.collection ?? '').trim();
  const entryId = (dataset.entryId ?? '').trim();
  if (collection !== 'blog' && collection !== 'projects') return null;
  if (!entryId) return null;
  return {
    collection,
    entryId,
    title: (dataset.entryTitle ?? '').trim() || entryId
  };
};

/**
 * 页面里的 `_order.json` 快照（`data-admin-order-state`）→ 置顶可用的状态。
 * 快照由 SSR 用 `readAdminContentOrderState` 生成，revision 逻辑不在客户端重算。
 */
export const readAdminContentOrderSnapshot = (
  raw: string | null | undefined
): AdminContentOrderState | null => {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.revision !== 'string') return null;
  const readList = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];
  const dates: Record<string, number> = {};
  if (typeof record.dates === 'object' && record.dates !== null) {
    for (const [key, value] of Object.entries(record.dates as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) dates[key] = value;
    }
  }
  return {
    revision: record.revision,
    pinned: readList(record.pinned),
    order: readList(record.order),
    dates
  };
};

export type AdminContentMembershipDialogState = {
  collection: AdminContentMembershipCollection;
  entryId: string;
  title: string;
  revision: string;
  values: Readonly<Record<string, unknown>>;
  seriesOptions: readonly AdminContentSeriesOption[];
  versionGroupOptions: readonly AdminVersionGroupOption[];
  pinAvailable: boolean;
  pinned: boolean;
};

/** 弹窗的外部控制器：脚本 mount 一次后每次打开只调用 `open(state)`。 */
export type AdminContentMembershipDialogController = {
  open: (state: AdminContentMembershipDialogState) => void;
  close: () => void;
};

export type AdminContentMembershipDialogOutcome =
  | { ok: true; message: string; nextValues?: Record<string, unknown>; pinned?: boolean }
  | { ok: false; message: string };
