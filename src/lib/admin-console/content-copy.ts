/**
 * 后台文案单一来源：结构标签、字段中文名、次序字段方向、排序模式字面量。
 *
 * 纯常量与纯函数，零 import：`scripts/check-admin-content-source-boundary.mjs`
 * 会扫描本文件，任何 import `src/lib/content.ts` / `src/lib/bits.ts` 或出现
 * 公开端条目类型的写法都会失败。别处不得再自写集合名、字段名或方向短语。
 */

export type AdminContentCopyCollectionKey = 'blog' | 'projects' | 'bits' | 'devlog' | 'about';

export type AdminContentCollectionCopy = {
  /** 内容区名：文章 / 项目 / 动态 / 开发日志 / 关于页 */
  label: string;
  /** 新建入口：新建文章 / 新建项目 / … （关于页无新建，空串） */
  createLabel: string;
  /** 信息弹窗标题：文章信息 / 项目信息 / … */
  infoDialogTitle: string;
  /** 弹窗字段分组 aria-label */
  fieldsAriaLabel: string;
  /** 列表一行的单位：条目 */
  entryNoun: string;
  /** 计数单位：条目 / 篇 / 个项目（由调用方按口径选） */
  countUnit: string;
};

/** T1/T3/T4/T10/T11：后台结构标签的唯一来源。 */
export const ADMIN_CONTENT_COLLECTION_COPY: Record<
  AdminContentCopyCollectionKey,
  AdminContentCollectionCopy
> = {
  blog: {
    label: '文章',
    createLabel: '新建文章',
    infoDialogTitle: '文章信息',
    fieldsAriaLabel: '文章信息字段',
    entryNoun: '条目',
    countUnit: '条目'
  },
  projects: {
    label: '项目',
    createLabel: '新建项目',
    infoDialogTitle: '项目信息',
    fieldsAriaLabel: '项目信息字段',
    entryNoun: '条目',
    countUnit: '条目'
  },
  bits: {
    label: '动态',
    createLabel: '新建动态',
    infoDialogTitle: '动态信息',
    fieldsAriaLabel: '动态字段',
    entryNoun: '条目',
    countUnit: '条目'
  },
  devlog: {
    label: '开发日志',
    createLabel: '新建开发日志',
    infoDialogTitle: '开发日志信息',
    fieldsAriaLabel: '开发日志字段',
    entryNoun: '条目',
    countUnit: '条目'
  },
  about: {
    label: '关于页',
    createLabel: '',
    infoDialogTitle: '关于页信息',
    fieldsAriaLabel: '关于页字段',
    entryNoun: '条目',
    countUnit: '条目'
  }
};

/**
 * T5–T9 + T12：字段中文名（错误信息、写盘失败列表、字段标签共同消费）。
 *
 * 同一个键在不同内容区含义不同的情况（最典型是 `slug`：文章里是「公开地址别名」，
 * 项目里是「项目标识」），由 {@link ADMIN_CONTENT_COLLECTION_FIELD_COPY} 覆盖。
 */
export const ADMIN_CONTENT_FIELD_COPY: Readonly<Record<string, string>> = {
  title: '标题',
  subtitle: '副标题',
  description: '摘要',
  date: '发布日期',
  publishedAt: '详细时间',
  updatedAt: '更新日期',
  timezone: '条目时区',
  tags: '标签',
  tagsText: '标签',
  draft: '草稿状态',
  kind: '类型标签',
  type: '类型',
  icon: '图标',
  image: '展示图',
  images: '图片',
  imagesText: '图片',
  author: '作者',
  authorName: '作者名称',
  authorAvatar: '作者头像',
  ogImage: '分享图',
  ogImageAlt: '分享图描述',
  badge: '分类胶囊',
  versionGroup: '版本组',
  versionLabel: '版本号',
  versionName: '版本名称',
  versionSummary: '版本摘要',
  versionOrder: '版本顺序',
  projectOrder: '项目次序',
  series: '内容系列',
  seriesName: '系列名称',
  seriesOrder: '系列次序',
  project: '项目归属',
  projectSlug: '项目标识',
  slug: '公开地址别名',
  body: '正文'
};

type AdminContentFieldCopy = Readonly<Record<string, string>>;

const mergeFieldCopy = (overrides: AdminContentFieldCopy): AdminContentFieldCopy => ({
  ...ADMIN_CONTENT_FIELD_COPY,
  ...overrides
});

/** 按内容区覆盖字段名：同一键在不同内容区的叫法分开，避免 a 区串到 b 区。 */
export const ADMIN_CONTENT_COLLECTION_FIELD_COPY: Record<
  AdminContentCopyCollectionKey,
  AdminContentFieldCopy
> = {
  blog: mergeFieldCopy({ slug: '公开地址别名' }),
  projects: mergeFieldCopy({ slug: '项目标识' }),
  bits: mergeFieldCopy({}),
  devlog: mergeFieldCopy({ project: '项目归属', projectSlug: '项目标识' }),
  about: mergeFieldCopy({})
};

/** 方向短语：固定写法，别处不得自造，也不写「升序 / 降序」。 */
export const ADMIN_CONTENT_ORDER_DIRECTION = {
  versionOrder: '越大越新',
  seriesOrder: '越小越靠前',
  projectOrder: '越小越靠前'
} as const;

export type AdminContentOrderField = keyof typeof ADMIN_CONTENT_ORDER_DIRECTION;

/** 排序模式（`?order=manual`）的全部字面量；实现处 import，不另写字面量。 */
export const ADMIN_CONTENT_ORDER_COPY = {
  entryButton: '调整顺序',
  entryTitle: '进入排序模式：筛选与分页会暂停',
  modeBanner: '排序模式：筛选与分页已暂停',
  dirtyBar: (n: number) => `已调整 ${n} 行`,
  undo: '撤销',
  save: '保存排序',
  resetToDate: '恢复按日期排序',
  resetConfirm: (n: number) =>
    `再点一次确认：将清空 ${n} 个项目的项目次序，恢复按最新日期排序。`,
  saved: '已保存，公开端顺序已更新',
  unsetBadge: '未设置',
  projectAnnounce: (i: number, n: number) => `项目次序第 ${i}，共 ${n} 个项目`
} as const;

/** 动作词表：丢弃信息字段改动 / 丢弃全部改动，作用域不同不可互相替代。 */
export const ADMIN_CONTENT_ACTION_COPY = {
  saveInfo: '保存信息',
  resetInfo: '还原信息',
  resetAll: '还原全部改动',
  publish: '发布',
  unpublish: '改草稿',
  publishHint: '写完在编辑页点「发布」',
  draftBadge: '草稿',
  publishedBadge: '已发布'
} as const;

/** 空状态文案：列表一行的单位是「条目」。 */
export const getAdminContentEmptyMessage = (
  sectionLabel: string,
  query: string,
  filtered: boolean
): string => {
  if (query) return `${sectionLabel}中没有命中“${query}”的条目。`;
  if (filtered) return `${sectionLabel}中没有符合当前筛选条件的条目。`;
  return `${sectionLabel}中暂无条目。`;
};

const stripIndexSuffix = (path: string): string => path.replace(/\[\d+\]/gu, '');

/** path → 中文名；次序字段带上方向；未知字段回落原始 path（作者至少能照抄给维护者）。 */
export const getAdminContentFieldLabel = (
  path: string,
  collection?: AdminContentCopyCollectionKey
): string => {
  const key = stripIndexSuffix(path);
  if (isAdminContentOrderField(key)) return getAdminContentOrderLabel(key);
  const labels = collection ? ADMIN_CONTENT_COLLECTION_FIELD_COPY[collection] : null;
  const label = labels?.[key] ?? ADMIN_CONTENT_FIELD_COPY[key];
  return label ?? path;
};

const isAdminContentOrderField = (field: string): field is AdminContentOrderField =>
  Object.prototype.hasOwnProperty.call(ADMIN_CONTENT_ORDER_DIRECTION, field);

/** `版本顺序 versionOrder（越大越新）`：标签自带方向，方向不只靠 title。 */
export const getAdminContentOrderLabel = (field: AdminContentOrderField): string =>
  `${ADMIN_CONTENT_FIELD_COPY[field]} ${field}（${ADMIN_CONTENT_ORDER_DIRECTION[field]}）`;

/** `同系列第 3 篇，共 5 篇`：系列专属口径，不得出现「最新 / 历史」。 */
export const getAdminContentSeriesBadgeTitle = (badge: {
  index: number;
  total: number;
}): string => `同系列第 ${badge.index} 篇，共 ${badge.total} 篇`;

/** `共 12 个条目，含历史版本与草稿`：集合计数的口径说明。 */
export const getAdminContentCountTitle = (count: number): string =>
  `共 ${count} 个条目，含历史版本与草稿`;

/**
 * 列表内「内容系列」小节的手工次序控件（每系列一组，**显式保存**）。
 *
 * 拖拽只改本地次序，点「保存次序」才逐条 PATCH `seriesOrder`；
 * 排序模式（`?order=manual`）仍用 {@link ADMIN_CONTENT_ORDER_COPY}，两者文案不互换。
 */
export const ADMIN_CONTENT_SERIES_ORDER_COPY = {
  save: '保存次序',
  undo: '撤销',
  idle: '拖动把手调整阅读次序，点「保存次序」写入 seriesOrder',
  saving: '正在保存系列次序…',
  saved: '系列次序已保存，公开端顺序已更新',
  clean: '次序未改动',
  unsavedBadge: '未保存',
  dirty: (n: number) => `待保存 ${n} 行`,
  failure: (message: string) => `保存系列次序失败：${message}。顺序尚未写入，可重试。`,
  conflict: '系列次序已在别处改动，已载入最新次序，请重新调整'
} as const;

/**
 * 行内元信息胶囊（chip）的可见文案与可访问名。
 *
 * 口径：**行内不出现「版本组：」这类类型前缀**，类型只由分区标题表达；
 * 一枚 chip = 一个短标签，字号永远小于行标题（见 `.admin-content-chip`）。
 */

/** 版本 chip 可见文案：`v2.0 · 第 2/2 版 · 最新`；没有版本号时省略首段。 */
export const getAdminContentVersionChipLabel = (input: {
  versionLabel?: string | null;
  index: number;
  total: number;
  isLatest: boolean;
}): string => {
  const label = input.versionLabel?.trim();
  const parts: string[] = [];
  if (label) parts.push(label);
  parts.push(`第 ${input.index}/${input.total} 版`);
  parts.push(input.isLatest ? '最新' : '历史');
  return parts.join(' · ');
};

/** 版本 chip 完整可访问名：`版本组 beta 的介绍 v2.0：最新版本，第 2 版，共 2 版`。 */
export const getAdminContentVersionChipTitle = (input: {
  versionGroup: string;
  versionLabel?: string | null;
  versionName?: string | null;
  index: number;
  total: number;
  isLatest: boolean;
}): string => {
  const head = [
    `版本组 ${input.versionGroup}`,
    input.versionName?.trim(),
    input.versionLabel?.trim()
  ].filter((part): part is string => Boolean(part)).join(' ');
  return `${head}：${input.isLatest ? '最新版本' : '历史版本'}，第 ${input.index} 版，共 ${input.total} 版`;
};

/** 系列 chip 完整可访问名：`内容系列后台体验演示：同系列第 4 篇，共 4 篇`。 */
export const getAdminContentSeriesChipTitle = (input: {
  series: string;
  name?: string | null;
  index: number;
  total: number;
}): string => {
  const name = input.name?.trim() || input.series;
  return `内容系列${name}：${getAdminContentSeriesBadgeTitle({
    index: input.index,
    total: input.total
  })}`;
};

/**
 * 排序模式的展示单元 chip：blog 版本组 = `2 个版本`；
 * projects = `项目标识：x · 3 个版本`（单版本项目只显示项目标识）。
 * 返回 null 表示这一行没有需要补充的单元信息（普通文章 / 单版本项目）。
 */
export const getAdminContentOrderUnitChipLabel = (input: {
  memberCount: number;
  projectSlug?: string | null;
  hasVersionGroup?: boolean;
}): string | null => {
  const slug = input.projectSlug?.trim();
  const parts: string[] = [];
  if (slug) parts.push(`${ADMIN_CONTENT_FIELD_COPY.projectSlug}：${slug}`);
  if (input.hasVersionGroup || input.memberCount > 1) {
    parts.push(`${input.memberCount} 个版本`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
};

/** 排序模式展示单元 chip 的可访问名：`版本组演示修订：2 个版本，可整组拖动`。 */
export const getAdminContentOrderUnitChipTitle = (input: {
  title: string;
  memberCount: number;
  hasVersionGroup?: boolean;
}): string => (input.hasVersionGroup
  ? `版本组${input.title}：${input.memberCount} 个版本，整组按一个单元排序`
  : `${input.title}：${input.memberCount} 个版本`);

/** `12 条目`：集合标题上的计数，不带口径说明（口径放 title）。 */
export const getAdminContentCountLabel = (count: number): string => `${count} 条目`;

/**
 * `1 个项目`：项目段模块头的计数单位是「项目」，不是「条目」。
 *
 * 项目段的列表行是「一个项目一个折叠组」，所以计数口径与 blog / bits 的条目数不同；
 * 项目数由 `projectGroups.length` 给出，版本条目数在各组头的「N 个版本」里。
 */
export const getAdminContentProjectCountLabel = (count: number): string => `${count} 个项目`;

/** `共 1 个项目，含各项目历史版本与草稿`：项目段计数的口径说明。 */
export const getAdminContentProjectCountTitle = (count: number): string =>
  `共 ${count} 个项目，含各项目历史版本与草稿`;

/**
 * 段级排序依据（ac-15）：同一句说明从「每组头重复一次」上提为「每段一次」。
 *
 * 可见文案里**不出现字段名**（`seriesOrder` / `versionOrder` 作者看不懂），
 * 字段名与比较方向放进 `title`，给需要精确口径的人。
 *
 * 项目段没有子段头（模块头即段头），所以 `project` 这条挂在模块头计数之后；
 * 版本组 / 内容系列仍各自保留段头，`versionGroup` / `series` 落在段头里。
 */
export const ADMIN_CONTENT_SECTION_HINT_COPY = {
  series: '按阅读次序',
  versionGroup: '按版本顺序',
  project: '按版本顺序',
  seriesTitle: '内容系列按 frontmatter seriesOrder 升序；未设置的排在最后',
  versionGroupTitle: '版本组内按 date 倒序 → versionOrder 倒序排列',
  projectTitle: '项目版本按 date 倒序 → versionOrder 倒序排列'
} as const;

/**
 * 组头折叠摘要（ac-13）：`最新 v2.0 · 2026-11-25 · 草稿`。
 *
 * 折叠态必须能读出「这一组最新到哪、是不是草稿」，否则折叠就是信息黑洞。
 * 版本号缺失时用日期承接「最新」，日期也缺失时给出显式兜底而不是留空。
 */
export const getAdminContentGroupDigestLabel = (digest: {
  versionLabel?: string | null;
  dateLabel?: string | null;
  isDraft?: boolean;
}): string => {
  const versionLabel = digest.versionLabel?.trim() ?? '';
  const dateLabel = digest.dateLabel?.trim() ?? '';
  const parts: string[] = [];

  if (versionLabel) parts.push(`最新 ${versionLabel}`);
  if (dateLabel) parts.push(versionLabel ? dateLabel : `最新 ${dateLabel}`);
  if (digest.isDraft) parts.push('草稿');
  if (parts.length === 0) parts.push('无日期');

  return parts.join(' · ');
};

/** 组头摘要的完整可访问名：`最新版本 v2.0，发布日期 2026-11-25，草稿未发布`。 */
export const getAdminContentGroupDigestTitle = (digest: {
  versionLabel?: string | null;
  dateLabel?: string | null;
  isDraft?: boolean;
}): string => {
  const versionLabel = digest.versionLabel?.trim() ?? '';
  const dateLabel = digest.dateLabel?.trim() ?? '';
  return [
    versionLabel ? `最新版本 ${versionLabel}` : '最新版本',
    dateLabel ? `发布日期 ${dateLabel}` : '发布日期未知',
    digest.isDraft ? '草稿未发布' : '已发布'
  ].join('，');
};

/**
 * 内容系列组头的元信息（ac-7 / ac-16）：`4 篇 · 最新 2026-11-23 · 2 篇草稿`。
 *
 * 0.2.1 起系列在列表里是**可展开的折叠带**（`AdminSeriesBand.astro`）：折叠态只剩组头，
 * 所以「几篇、最新到哪、其中几篇草稿」必须在组头里一次说清；成员行的阅读次序
 * 既可在展开区就地拖（写 `seriesOrder`），也可进系列视图全屏调。
 */
export const getAdminContentSeriesIndexMetaLabel = (input: {
  total: number;
  latestDateLabel?: string | null;
  draftCount?: number;
}): string => {
  const parts: string[] = [`${input.total} 篇`];
  const latestDateLabel = input.latestDateLabel?.trim() ?? '';
  if (latestDateLabel) parts.push(`最新 ${latestDateLabel}`);
  if ((input.draftCount ?? 0) > 0) parts.push(`${input.draftCount} 篇草稿`);
  return parts.join(' · ');
};

export const ADMIN_CONTENT_SERIES_INDEX_COPY = {
  // 0.2.1：系列带右端的「调整阅读次序」入口已移除；系列条之间也不再提供手工排序，
  // 成员次序展开后拖把手 + 「保存次序」完成，系列视图仍可从行内系列胶囊进入。
  slugTitle: (slug: string) => `内容系列标识 ${slug}`
} as const;

/**
 * 列表内「内容系列」折叠带（ac-6 / ac-7 / ac-9）。
 *
 * 系列带与版本组组头共用几何（`.admin-content-series-head`），但**可见的层级类型由段头表达**
 * （小节头「内容系列」）；组头里的类型词只走 sr-only，与版本组组头的 sr-only「版本组：」同构，
 * 避免「内容系列」在同一层级可见两次。鼠标用户仍能从 `summaryTitle` 的类型前缀与展开后的
 * `seriesOrder` 说明识别这条折叠带。
 *
 * 文案全部留在 `.ts`：`scripts/font-charset.mjs` 只扫 `.astro` / `content/**&#47;*.md`，
 * 新中文直接写进模板会让字体字符集门禁红（详见 `docs/developers/`）。`.astro` 只引用常量。
 */
export const ADMIN_CONTENT_SERIES_BAND_COPY = {
  /** 组头类型词：只给辅助技术；可见类型由「内容系列」小节头承担，组头不再重复一枚可见标签。 */
  kind: ADMIN_CONTENT_FIELD_COPY.series,
  /** 成员列表的可访问名：`后台体验演示系列成员`。 */
  membersLabel: (name: string) => `${name}系列成员`,
  /**
   * 组头 title：说明「这是内容系列」「点它会展开」「展开后能就地调次序」。
   * 可见类型标签退场后，title 是鼠标用户仍能读到类型词的地方；折叠态是默认态，
   * 组头必须自己承担可发现性（不能只靠悬浮 chevron）。
   */
  summaryTitle: (name: string, total: number) =>
    `内容系列「${name}」共 ${total} 篇：展开看成员，拖动把手调整阅读次序，点保存次序写入 seriesOrder`
} as const;

/**
 * 新建条目落位失败的可见提示（ac-4）。
 *
 * 改前这里只有服务端 `console.warn`：`_order.json` 一旦被物化成全量，
 * 新建条目不在表里就会落到 unlisted（=列表末尾），而作者在界面上看不到任何原因。
 */
export const ADMIN_CONTENT_CREATE_ORDER_COPY = {
  warning: (detail: string) =>
    `条目已创建，但没能写进 _order.json 的顺序位次${detail ? `（${detail}）` : ''}；`
    + '它会先排在列表末尾，请进「调整顺序」确认位置后再保存一次。',
  warningTitle: '新建条目顺序落位失败',
  /** 提示出现后由作者确认再进编辑页：不静默跳转，也不丢提示。 */
  warningConfirm: '知道了，打开编辑页'
} as const;
