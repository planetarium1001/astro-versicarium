import { beforeEach, describe, expect, it } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ADMIN_CONTENT_MEMBERSHIP_ACTIONS,
  ADMIN_CONTENT_MEMBERSHIP_COPY,
  buildAdminContentMembershipCreateVersionPlan,
  buildAdminContentMembershipEntryBody,
  buildAdminContentMembershipPinPlan,
  buildAdminContentMembershipPlan,
  describeAdminContentMembershipRowUpdate,
  getAdminContentMembershipAvailability,
  readAdminContentMembershipState,
  readAdminContentMembershipTriggerData,
  readAdminContentOrderSnapshot,
  submitAdminContentMembershipPlan,
  type AdminContentMembershipEntryState,
  type AdminContentMembershipFrontmatterPlan,
  type AdminContentMembershipSelection
} from '../src/lib/admin-console/content-membership';
import type {
  AdminContentSeriesOption,
  AdminVersionGroupOption
} from '../src/lib/admin-console/content-series-options';
import type { AdminContentOrderState } from '../src/scripts/admin-content/order-mode-status';
import { setupAdminContentWriteFixture } from './admin-content-write-fixture';

/**
 * ac-23：行「更多」的归属快捷操作六项（加入 / 移出内容系列、加入 / 移出版本组、新建版本、
 * 新建系列、置顶），每一项都断言「写哪个键、payload 长什么样、正文不变、其它键不变」，
 * 并用真实 entry 端点（临时工程根 fixture）验证写盘只动目标字段。
 */

const SERIES_OPTIONS: readonly AdminContentSeriesOption[] = [
  { slug: 'pc-build', name: '折腾主机', memberCount: 3, latestDateText: '2026-11-20', nextOrder: 4 },
  { slug: 'astro-notes', name: 'Astro 笔记', memberCount: 1, latestDateText: '2026-11-10', nextOrder: 2 }
];

const VERSION_GROUP_OPTIONS: readonly AdminVersionGroupOption[] = [
  { slug: 'theme-introduction', latestDateText: '2026-11-01', versionCount: 2, nextOrder: 3 }
];

const blogValues = (overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
  title: 'n5105 软路由 BIOS 设置',
  description: '记录一次 BIOS 折腾',
  date: '2026-11-27',
  publishedAt: '',
  updatedAt: '',
  tagsText: '软路由, 网络',
  draft: false,
  slug: '',
  versionGroup: '',
  versionLabel: '',
  versionName: '',
  versionSummary: '',
  versionOrder: '',
  series: '',
  seriesName: '',
  seriesOrder: '',
  ogImage: '',
  ogImageAlt: '',
  badge: '折腾',
  ...overrides
});

const blogState = (overrides: Readonly<Record<string, unknown>> = {}): AdminContentMembershipEntryState => ({
  collection: 'blog',
  entryId: '2026-11-27-n5105-bios',
  revision: 'rev-1',
  values: blogValues(overrides)
});

const projectValues = (): Record<string, unknown> => ({
  title: 'demo-project',
  subtitle: '',
  description: '',
  type: '',
  icon: '',
  image: '',
  slug: 'demo-project',
  date: '2026-11-01',
  draft: false
});

const projectState = (): AdminContentMembershipEntryState => ({
  collection: 'projects',
  entryId: 'demo-project',
  revision: 'rev-p',
  values: projectValues()
});

const keepVersionGroup: AdminContentMembershipSelection['versionGroup'] = { kind: 'keep' };

const selectionOf = (
  series: AdminContentMembershipSelection['series'],
  versionGroup: AdminContentMembershipSelection['versionGroup'] = keepVersionGroup
): AdminContentMembershipSelection => ({ series, versionGroup });

/** 写盘差异：`frontmatter` 里真正变了的键（顺序不重要，用于「其它键不变」断言）。 */
const changedKeys = (
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>
): string[] =>
  Object.keys(after).filter(
    (key) => JSON.stringify(after[key]) !== JSON.stringify(before[key])
  );

const buildFrontmatterPlan = (input: Parameters<typeof buildAdminContentMembershipPlan>[0]): AdminContentMembershipFrontmatterPlan => {
  const result = buildAdminContentMembershipPlan(input);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.message);
  expect(result.plan.kind).toBe('frontmatter');
  if (result.plan.kind !== 'frontmatter') throw new Error('expected frontmatter plan');
  return result.plan;
};

type FetchCall = { url: string; method: string; body: unknown };

type FetchStubResult = {
  fetchImpl: typeof fetch;
  calls: FetchCall[];
};

const createFetchStub = (
  handler: (call: FetchCall) => { status: number; body: unknown }
): FetchStubResult => {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    const call: FetchCall = {
      url,
      method: init?.method ?? 'GET',
      body: bodyText ? JSON.parse(bodyText) : null
    };
    calls.push(call);
    const response = handler(call);
    return new Response(JSON.stringify(response.body), {
      status: response.status,
      headers: { 'content-type': 'application/json' }
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
};

const ENDPOINTS = {
  entry: '/api/admin/content/entry/',
  order: '/api/admin/content/order/',
  createVersion: '/api/admin/content/create-version/'
};

const blogPayload = (
  values: Record<string, unknown>,
  revision = 'rev-2'
): Record<string, unknown> => ({
  collection: 'blog',
  entryId: '2026-11-27-n5105-bios',
  publicEntryId: '2026-11-27-n5105-bios',
  defaultPublicSlug: '2026-11-27-n5105-bios',
  revision,
  relativePath: 'content/blog/2026-11-27-n5105-bios/index.md',
  writable: true,
  readonlyReason: null,
  bodyText: '正文保持不变。',
  values
});

describe('ac-23 加入内容系列', () => {
  it('只写 series / seriesName / seriesOrder，系列次序取 max+1，正文不进请求体', () => {
    const state = blogState();
    const plan = buildFrontmatterPlan({
      state,
      selection: selectionOf({ kind: 'join', slug: 'pc-build' }),
      seriesOptions: SERIES_OPTIONS
    });

    expect(plan.actions).toEqual(['join-series']);
    expect(plan.keys).toEqual(['series', 'seriesName', 'seriesOrder']);
    expect(plan.frontmatter.series).toBe('pc-build');
    expect(plan.frontmatter.seriesName).toBe('折腾主机');
    // max(同系列现有 seriesOrder)+1 = 3+1
    expect(plan.frontmatter.seriesOrder).toBe('4');
    expect(changedKeys(state.values, plan.frontmatter).sort()).toEqual(
      ['series', 'seriesName', 'seriesOrder']
    );
    expect(plan.summary).toContain('加入内容系列「折腾主机」');

    const body = buildAdminContentMembershipEntryBody(plan);
    expect(body).toEqual({
      collection: 'blog',
      entryId: '2026-11-27-n5105-bios',
      revision: 'rev-1',
      frontmatter: plan.frontmatter
    });
    expect('body' in body).toBe(false);
    expect(JSON.stringify(body)).not.toContain('正文');
  });

  it('已在该系列时保留作者改过的系列名称与次序（不产生无意义 diff）', () => {
    const state = blogState({ series: 'pc-build', seriesName: '折腾主机改造记', seriesOrder: '2' });
    const result = buildAdminContentMembershipPlan({
      state,
      selection: selectionOf({ kind: 'join', slug: 'pc-build' }),
      seriesOptions: SERIES_OPTIONS
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.kind).toBe('noop');
  });

  it('系列不存在时给中文错误，不改任何键', () => {
    const result = buildAdminContentMembershipPlan({
      state: blogState(),
      selection: selectionOf({ kind: 'join', slug: 'not-exist' }),
      seriesOptions: SERIES_OPTIONS
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('没有找到内容系列「not-exist」');
    expect(result.message).not.toContain('series');
  });
});

describe('ac-23 移出内容系列', () => {
  it('删三个 series 键（置空而不是写值），不重编号其它成员，其它键不动', () => {
    const state = blogState({ series: 'pc-build', seriesName: '折腾主机', seriesOrder: '3' });
    const plan = buildFrontmatterPlan({
      state,
      selection: selectionOf({ kind: 'leave' }),
      seriesOptions: SERIES_OPTIONS
    });

    expect(plan.actions).toEqual(['leave-series']);
    expect(plan.keys).toEqual(['series', 'seriesName', 'seriesOrder']);
    expect(plan.frontmatter.series).toBe('');
    expect(plan.frontmatter.seriesName).toBe('');
    expect(plan.frontmatter.seriesOrder).toBe('');
    // 其它键逐字节不变（标题 / 标签 / 草稿态 / 版本键）
    const untouched = Object.keys(state.values).filter(
      (key) => !['series', 'seriesName', 'seriesOrder'].includes(key)
    );
    for (const key of untouched) {
      expect(plan.frontmatter[key]).toEqual(state.values[key]);
    }
    // 其它成员的 seriesOrder 不在请求里：payload 只带本条目
    const body = buildAdminContentMembershipEntryBody(plan);
    expect(Object.keys(body).sort()).toEqual(['collection', 'entryId', 'frontmatter', 'revision']);
  });

  it('本来不在系列里时给中文错误', () => {
    const result = buildAdminContentMembershipPlan({
      state: blogState(),
      selection: selectionOf({ kind: 'leave' }),
      seriesOptions: SERIES_OPTIONS
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toBe(ADMIN_CONTENT_MEMBERSHIP_COPY.errors.seriesNotMember);
  });
});

describe('ac-23 新建内容系列', () => {
  it('中文名称派生合法标识，系列次序为 1', () => {
    const plan = buildFrontmatterPlan({
      state: blogState(),
      selection: selectionOf({ kind: 'create', name: '折腾主机' }),
      seriesOptions: SERIES_OPTIONS
    });

    expect(plan.actions).toEqual(['create-series']);
    expect(plan.keys).toEqual(['series', 'seriesName', 'seriesOrder']);
    expect(plan.frontmatter.series).toBe('折腾主机');
    expect(plan.frontmatter.seriesName).toBe('折腾主机');
    expect(plan.frontmatter.seriesOrder).toBe('1');
  });

  it('英文名称 slugify 成 kebab-case', () => {
    const plan = buildFrontmatterPlan({
      state: blogState(),
      selection: selectionOf({ kind: 'create', name: 'My New Series' }),
      seriesOptions: SERIES_OPTIONS
    });
    expect(plan.frontmatter.series).toBe('my-new-series');
    expect(plan.frontmatter.seriesName).toBe('My New Series');
  });

  it('无法派生合法标识时给中文错误（不出现裸键名）', () => {
    const result = buildAdminContentMembershipPlan({
      state: blogState(),
      selection: selectionOf({ kind: 'create', name: '？？？' }),
      seriesOptions: SERIES_OPTIONS
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('无法生成合法的系列标识');
    expect(result.message).not.toContain('series');
  });

  it('名称为空 / 与已有系列重名时拒绝', () => {
    const empty = buildAdminContentMembershipPlan({
      state: blogState(),
      selection: selectionOf({ kind: 'create', name: '   ' }),
      seriesOptions: SERIES_OPTIONS
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.message).toContain('系列名称不能为空');

    const duplicate = buildAdminContentMembershipPlan({
      state: blogState(),
      selection: selectionOf({ kind: 'create', name: '折腾主机' }),
      seriesOptions: [
        ...SERIES_OPTIONS,
        { slug: '折腾主机', name: '折腾主机', memberCount: 1, latestDateText: '', nextOrder: 2 }
      ]
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.message).toContain('已存在');
  });
});

describe('ac-23 加入 / 移出版本组', () => {
  it('加入版本组只写 versionGroup，不给 versionOrder 补默认值', () => {
    const state = blogState({ versionLabel: 'v1.0', versionOrder: '5' });
    const plan = buildFrontmatterPlan({
      state,
      selection: selectionOf({ kind: 'keep' }, { kind: 'join', slug: 'theme-introduction' }),
      versionGroupOptions: VERSION_GROUP_OPTIONS
    });

    expect(plan.actions).toEqual(['join-version-group']);
    expect(plan.keys).toEqual(['versionGroup']);
    expect(plan.frontmatter.versionGroup).toBe('theme-introduction');
    // 版本键保持作者原值：不预填 versionOrder / versionLabel
    expect(plan.frontmatter.versionOrder).toBe('5');
    expect(plan.frontmatter.versionLabel).toBe('v1.0');
    expect(plan.frontmatter.versionName).toBe('');
    const body = buildAdminContentMembershipEntryBody(plan);
    expect(JSON.stringify(body)).not.toContain('"body"');
  });

  it('移出版本组只删 versionGroup，保留版本号 / 版本名 / 版本摘要 / 版本顺序', () => {
    const state = blogState({
      versionGroup: 'theme-introduction',
      versionLabel: 'v2.0',
      versionName: '稳定版',
      versionSummary: '这一版修了排版',
      versionOrder: '3'
    });
    const plan = buildFrontmatterPlan({
      state,
      selection: selectionOf({ kind: 'keep' }, { kind: 'leave' })
    });

    expect(plan.actions).toEqual(['leave-version-group']);
    expect(plan.keys).toEqual(['versionGroup']);
    expect(plan.frontmatter.versionGroup).toBe('');
    expect(plan.frontmatter.versionLabel).toBe('v2.0');
    expect(plan.frontmatter.versionName).toBe('稳定版');
    expect(plan.frontmatter.versionSummary).toBe('这一版修了排版');
    expect(plan.frontmatter.versionOrder).toBe('3');
  });

  it('非法版本组标识给中文错误', () => {
    const result = buildAdminContentMembershipPlan({
      state: blogState(),
      selection: selectionOf({ kind: 'keep' }, { kind: 'join', slug: 'Bad_Group' })
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('版本组标识必须是 kebab-case');
    expect(result.message).not.toContain('versionGroup');
  });

  it('项目不支持归属类字段（不加不存在的键）', () => {
    const series = buildAdminContentMembershipPlan({
      state: projectState(),
      selection: selectionOf({ kind: 'join', slug: 'pc-build' }),
      seriesOptions: SERIES_OPTIONS
    });
    expect(series.ok).toBe(false);
    if (!series.ok) expect(series.message).toContain('项目没有内容系列');

    const versionGroup = buildAdminContentMembershipPlan({
      state: projectState(),
      selection: selectionOf({ kind: 'keep' }, { kind: 'join', slug: 'theme-introduction' })
    });
    expect(versionGroup.ok).toBe(false);
    if (!versionGroup.ok) expect(versionGroup.message).toContain('项目标识');
  });
});

describe('ac-23 新建版本', () => {
  it('走 create-version 端点，请求体只有 entryId', () => {
    const result = buildAdminContentMembershipCreateVersionPlan({ state: blogState() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.kind).toBe('create-version');
    if (result.plan.kind !== 'create-version') return;
    expect(result.plan.actions).toEqual(['create-version']);
    expect(result.plan.request).toEqual({ entryId: '2026-11-27-n5105-bios' });
  });

  it('项目不支持列表内新建版本', () => {
    const result = buildAdminContentMembershipCreateVersionPlan({ state: projectState() });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe(ADMIN_CONTENT_MEMBERSHIP_COPY.errors.createVersionBlogOnly);
  });
});

describe('ac-23 置顶 / 取消置顶（order 端点）', () => {
  const orderState: AdminContentOrderState = {
    revision: 'rev-9',
    pinned: [],
    order: ['2026-11-27-n5105-bios', 'other-entry'],
    dates: { '2026-11-27-n5105-bios': 300, 'other-entry': 200 }
  };

  it('置顶 = 追加 pinned 段并从 order 段移除，payload 带 revision', () => {
    const result = buildAdminContentMembershipPinPlan({
      state: blogState(),
      title: 'n5105 软路由 BIOS 设置',
      key: '2026-11-27-n5105-bios',
      order: orderState
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.kind).toBe('pin');
    if (result.plan.kind !== 'pin') return;
    expect(result.plan.actions).toEqual(['pin']);
    expect(result.plan.pinned).toBe(true);
    expect(result.plan.request).toEqual({
      collection: 'blog',
      operation: 'apply',
      revision: 'rev-9',
      pinned: ['2026-11-27-n5105-bios'],
      order: ['other-entry']
    });
    expect(result.plan.summary).toBe('已置顶「n5105 软路由 BIOS 设置」');
  });

  it('取消置顶 = 从 pinned 移除并按日期插回 order 段', () => {
    const result = buildAdminContentMembershipPinPlan({
      state: blogState(),
      title: 'n5105 软路由 BIOS 设置',
      key: '2026-11-27-n5105-bios',
      order: {
        ...orderState,
        pinned: ['2026-11-27-n5105-bios'],
        order: ['other-entry']
      }
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    if (result.plan.kind !== 'pin') throw new Error('expected pin plan');
    expect(result.plan.actions).toEqual(['unpin']);
    expect(result.plan.pinned).toBe(false);
    expect(result.plan.request.pinned).toEqual([]);
    expect(result.plan.request.order).toEqual(['2026-11-27-n5105-bios', 'other-entry']);
    expect(result.plan.summary).toBe('已取消置顶「n5105 软路由 BIOS 设置」');
  });

  it('没有顺序快照 / 键不在顺序文件里 / 项目 都给中文错误', () => {
    const noSnapshot = buildAdminContentMembershipPinPlan({
      state: blogState(),
      title: 'x',
      key: '2026-11-27-n5105-bios',
      order: null
    });
    expect(noSnapshot.ok).toBe(false);
    if (!noSnapshot.ok) expect(noSnapshot.message).toBe(ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinNoSnapshot);

    const missingKey = buildAdminContentMembershipPinPlan({
      state: blogState(),
      title: 'x',
      key: 'not-in-order',
      order: orderState
    });
    expect(missingKey.ok).toBe(false);
    if (!missingKey.ok) expect(missingKey.message).toBe(ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinKeyMissing);

    const projects = buildAdminContentMembershipPinPlan({
      state: projectState(),
      title: 'x',
      key: 'demo-project',
      order: orderState
    });
    expect(projects.ok).toBe(false);
    if (!projects.ok) expect(projects.message).toBe(ADMIN_CONTENT_MEMBERSHIP_COPY.errors.pinBlogOnly);
  });

  it('读页面顺序快照：坏 JSON / 缺 revision 返回 null', () => {
    expect(readAdminContentOrderSnapshot(null)).toBeNull();
    expect(readAdminContentOrderSnapshot('{')).toBeNull();
    expect(readAdminContentOrderSnapshot(JSON.stringify({ pinned: [] }))).toBeNull();
    expect(readAdminContentOrderSnapshot(JSON.stringify(orderState))).toEqual(orderState);
  });
});

describe('ac-23 提交：payload 形状与错误文案', () => {
  it('归属提交打 entry 端点，body 只有 collection / entryId / revision / frontmatter', async () => {
    const state = blogState();
    const plan = buildFrontmatterPlan({
      state,
      selection: selectionOf({ kind: 'join', slug: 'pc-build' }),
      seriesOptions: SERIES_OPTIONS
    });
    const { fetchImpl, calls } = createFetchStub((call) => {
      const body = call.body as { frontmatter: Record<string, unknown> };
      return {
        status: 200,
        body: {
          ok: true,
          result: { changed: true, written: true, changedFields: ['series', 'seriesName', 'seriesOrder'], relativePath: 'content/blog/x/index.md' },
          payload: blogPayload(body.frontmatter, 'rev-2')
        }
      };
    });

    const result = await submitAdminContentMembershipPlan({ plan, endpoints: ENDPOINTS, fetchImpl });

    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== 'frontmatter') throw new Error('expected frontmatter result');
    expect(result.revision).toBe('rev-2');
    expect(result.nextValues.series).toBe('pc-build');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(ENDPOINTS.entry);
    expect(calls[0]!.method).toBe('POST');
    expect(Object.keys(calls[0]!.body as Record<string, unknown>).sort()).toEqual([
      'collection',
      'entryId',
      'frontmatter',
      'revision'
    ]);
    expect(JSON.stringify(calls[0]!.body)).not.toContain('bodyText');
  });

  it('409 时给「已在别处修改」的中文错误，不返回新值', async () => {
    const plan = buildFrontmatterPlan({
      state: blogState({ series: 'pc-build', seriesName: '折腾主机', seriesOrder: '3' }),
      selection: selectionOf({ kind: 'leave' }),
      seriesOptions: SERIES_OPTIONS
    });
    const { fetchImpl } = createFetchStub(() => ({
      status: 409,
      body: { ok: false, errors: ['检测到内容文件已在外部更新，已拒绝覆盖，请刷新当前条目后再保存'] }
    }));

    const result = await submitAdminContentMembershipPlan({ plan, endpoints: ENDPOINTS, fetchImpl });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toBe(ADMIN_CONTENT_MEMBERSHIP_COPY.errors.entryConflict);
  });

  it('置顶提交打 order 端点，body 就是 plan.request', async () => {
    const pinPlan = buildAdminContentMembershipPinPlan({
      state: blogState(),
      title: 'n5105 软路由 BIOS 设置',
      key: '2026-11-27-n5105-bios',
      order: {
        revision: 'rev-9',
        pinned: [],
        order: ['2026-11-27-n5105-bios', 'other-entry'],
        dates: {}
      }
    });
    if (!pinPlan.ok) throw new Error(pinPlan.message);
    if (pinPlan.plan.kind !== 'pin') throw new Error('expected pin plan');
    const pinRequest = pinPlan.plan.request;
    const { fetchImpl, calls } = createFetchStub(() => ({
      status: 200,
      body: {
        ok: true,
        result: {
          revision: 'rev-10',
          pinned: ['2026-11-27-n5105-bios'],
          order: ['other-entry']
        }
      }
    }));

    const result = await submitAdminContentMembershipPlan({
      plan: pinPlan.plan,
      endpoints: ENDPOINTS,
      fetchImpl
    });

    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== 'pin') throw new Error('expected pin result');
    expect(result.pinned).toBe(true);
    expect(result.revision).toBe('rev-10');
    expect(calls[0]!.url).toBe(ENDPOINTS.order);
    expect(calls[0]!.body).toEqual(pinRequest);
  });

  it('新建版本提交打 create-version 端点并回传 editHref', async () => {
    const planResult = buildAdminContentMembershipCreateVersionPlan({ state: blogState() });
    if (!planResult.ok) throw new Error(planResult.message);
    const { fetchImpl, calls } = createFetchStub(() => ({
      status: 200,
      body: {
        ok: true,
        result: {
          collection: 'blog',
          entryId: '2026-11-27-n5105-bios-2',
          relativePath: 'content/blog/2026-11-27-n5105-bios-2/index.md',
          editHref: '/admin/content/blog/_edit/2026-11-27-n5105-bios-2/',
          versionOrder: 4
        }
      }
    }));

    const result = await submitAdminContentMembershipPlan({
      plan: planResult.plan,
      endpoints: ENDPOINTS,
      fetchImpl
    });

    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== 'create-version') throw new Error('expected create-version result');
    expect(result.editHref).toBe('/admin/content/blog/_edit/2026-11-27-n5105-bios-2/');
    expect(calls[0]!.url).toBe(ENDPOINTS.createVersion);
    expect(calls[0]!.body).toEqual({ entryId: '2026-11-27-n5105-bios' });
  });
});

describe('ac-23 行内刷新与可用性', () => {
  it('行内徽标更新：加入系列追加到最后、移出系列移除徽标', () => {
    const joinPlan = buildFrontmatterPlan({
      state: blogState(),
      selection: selectionOf({ kind: 'join', slug: 'pc-build' }),
      seriesOptions: SERIES_OPTIONS
    });
    const joinUpdate = describeAdminContentMembershipRowUpdate({
      plan: joinPlan,
      seriesOptions: SERIES_OPTIONS
    });
    expect(joinUpdate?.series?.badge).toBe('折腾主机 · 第 4/4 篇');
    expect(joinUpdate?.series?.slug).toBe('pc-build');

    const leavePlan = buildFrontmatterPlan({
      state: blogState({ series: 'pc-build', seriesName: '折腾主机', seriesOrder: '3' }),
      selection: selectionOf({ kind: 'leave' }),
      seriesOptions: SERIES_OPTIONS
    });
    const leaveUpdate = describeAdminContentMembershipRowUpdate({
      plan: leavePlan,
      seriesOptions: SERIES_OPTIONS
    });
    expect(leaveUpdate?.series).toBeNull();
  });

  it('可用性按集合与当前状态显隐六项动作', () => {
    const blog = getAdminContentMembershipAvailability({
      collection: 'blog',
      values: blogValues({ series: 'pc-build', versionGroup: 'theme-introduction' }),
      seriesOptions: SERIES_OPTIONS,
      versionGroupOptions: VERSION_GROUP_OPTIONS,
      pinAvailable: true
    });
    expect(blog).toMatchObject({
      joinSeries: true,
      leaveSeries: true,
      joinVersionGroup: true,
      leaveVersionGroup: true,
      createVersion: true,
      pin: true
    });

    const blogEmpty = getAdminContentMembershipAvailability({
      collection: 'blog',
      values: blogValues(),
      seriesOptions: []
    });
    expect(blogEmpty.leaveSeries).toBe(false);
    expect(blogEmpty.joinSeries).toBe(false);
    expect(blogEmpty.pin).toBe(false);
    expect(blogEmpty.reasons.leaveSeries).toBe(ADMIN_CONTENT_MEMBERSHIP_COPY.errors.seriesNotMember);

    const projects = getAdminContentMembershipAvailability({
      collection: 'projects',
      values: projectValues()
    });
    expect(projects.joinSeries).toBe(false);
    expect(projects.leaveSeries).toBe(false);
    expect(projects.joinVersionGroup).toBe(false);
    expect(projects.leaveVersionGroup).toBe(false);
    expect(projects.createVersion).toBe(false);
    expect(projects.pin).toBe(false);
  });

  it('挂点 dataset → 归属目标；缺 entryId 或集合不支持时返回 null', () => {
    expect(readAdminContentMembershipTriggerData({
      collection: 'blog',
      entryId: '2026-11-27-n5105-bios',
      entryTitle: 'n5105 软路由 BIOS 设置'
    })).toEqual({
      collection: 'blog',
      entryId: '2026-11-27-n5105-bios',
      title: 'n5105 软路由 BIOS 设置'
    });
    expect(readAdminContentMembershipTriggerData({ collection: 'bits', entryId: 'x' })).toBeNull();
    expect(readAdminContentMembershipTriggerData({ collection: 'blog' })).toBeNull();
  });

  it('文案：六项动作齐全，且不把裸键名写进界面', () => {
    expect(ADMIN_CONTENT_MEMBERSHIP_ACTIONS.map((action) => action.id)).toEqual([
      'join-series',
      'leave-series',
      'join-version-group',
      'leave-version-group',
      'create-version',
      'pin'
    ]);
    const collectCopyValues = (value: unknown): string[] => {
      if (typeof value === 'string') return [value];
      if (value && typeof value === 'object') {
        return Object.values(value as Record<string, unknown>)
          .filter((entry) => entry !== ADMIN_CONTENT_MEMBERSHIP_COPY.seriesOrderLabel)
          .flatMap((entry) => collectCopyValues(entry));
      }
      return [];
    };
    const copyText = collectCopyValues(ADMIN_CONTENT_MEMBERSHIP_COPY).join('\n');
    expect(copyText).not.toMatch(/versionGroup|seriesName|seriesOrder/);
    expect(copyText).toContain('内容系列');
    expect(copyText).toContain('版本组');
  });

  it('读当前归属状态（值可能是数字字符串）', () => {
    expect(readAdminContentMembershipState(blogValues({
      series: 'pc-build',
      seriesName: '折腾主机',
      seriesOrder: 3,
      versionGroup: 'theme-introduction'
    }))).toEqual({
      series: 'pc-build',
      seriesName: '折腾主机',
      seriesOrder: '3',
      versionGroup: 'theme-introduction',
      versionLabel: ''
    });
  });
});

describe('ac-23 真实 entry 端点：写盘只改对应字段、正文不变', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  const writeBlogEntry = async (
    entryId: string,
    frontmatterLines: readonly string[]
  ): Promise<string> => {
    const directory = path.join(getTempRoot(), 'content', 'blog', entryId);
    await mkdir(directory, { recursive: true });
    const filePath = path.join(directory, 'index.md');
    await writeFile(
      filePath,
      ['---', ...frontmatterLines, '---', '', '# 正文标题', '', '正文保持不变。', ''].join('\n'),
      'utf8'
    );
    return filePath;
  };

  /** 把 content-membership 的 fetch 打回真实 Astro 路由（补同源 origin 头）。 */
  const routeToEntryApi = (): typeof fetch =>
    (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
        'http://127.0.0.1:4321'
      );
      const headers = new Headers(init?.headers as HeadersInit | undefined);
      headers.set('origin', url.origin);
      const bodyText = typeof init?.body === 'string' ? init.body : undefined;
      const request = new Request(url, {
        method: init?.method ?? 'POST',
        headers,
        ...(bodyText === undefined ? {} : { body: bodyText })
      });
      const { POST } = await import('../src/pages/api/admin/content/entry');
      return POST({ request, url } as never);
    }) as unknown as typeof fetch;

  const readCurrentState = async (entryId: string): Promise<AdminContentMembershipEntryState> => {
    const { readAdminContentEntryEditorPayload } = await import(
      '../src/lib/admin-console/content-shared'
    );
    const current = await readAdminContentEntryEditorPayload('blog', entryId);
    return {
      collection: 'blog',
      entryId,
      revision: current.revision,
      values: current.values as unknown as Record<string, unknown>
    };
  };

  let seriesEntryPath = '';
  let versionEntryPath = '';

  beforeEach(async () => {
    seriesEntryPath = await writeBlogEntry('series-entry', [
      'title: 折腾主机 第 3 篇',
      'date: 2026-11-20',
      'draft: false',
      'tags:',
      '  - 折腾',
      'series: pc-build',
      'seriesName: 折腾主机',
      'seriesOrder: 3'
    ]);
    versionEntryPath = await writeBlogEntry('version-entry', [
      'title: 主题介绍 第二版',
      'date: 2026-11-18',
      'draft: false',
      'versionGroup: theme-introduction',
      'versionLabel: v2.0',
      'versionOrder: 2'
    ]);
  });

  it('移出内容系列：文件里三个 series 键消失，标签与正文逐字节不变', async () => {
    const state = await readCurrentState('series-entry');
    const plan = buildFrontmatterPlan({
      state,
      selection: selectionOf({ kind: 'leave' }),
      seriesOptions: SERIES_OPTIONS
    });
    const result = await submitAdminContentMembershipPlan({
      plan,
      endpoints: { ...ENDPOINTS, entry: 'http://127.0.0.1:4321/api/admin/content/entry/' },
      fetchImpl: routeToEntryApi()
    });
    expect(result.ok).toBe(true);

    const after = await readFile(seriesEntryPath, 'utf8');
    expect(after).not.toContain('series:');
    expect(after).not.toContain('seriesName:');
    expect(after).not.toContain('seriesOrder:');
    expect(after).toContain('title: 折腾主机 第 3 篇');
    expect(after).toContain('  - 折腾');
    expect(after.endsWith('# 正文标题\n\n正文保持不变。\n')).toBe(true);
  });

  it('加入版本组：只新增 versionGroup，版本号 / 正文与其它键不变', async () => {
    const before = await readFile(versionEntryPath, 'utf8');
    expect(before).toContain('versionGroup: theme-introduction');

    // 换到另一个版本组：只改 versionGroup，版本号 / 版本顺序 / 正文不动。
    const switchState = await readCurrentState('version-entry');
    const switchPlan = buildFrontmatterPlan({
      state: switchState,
      selection: selectionOf({ kind: 'keep' }, { kind: 'join', slug: 'theme-redesign' })
    });
    const result = await submitAdminContentMembershipPlan({
      plan: switchPlan,
      endpoints: { ...ENDPOINTS, entry: 'http://127.0.0.1:4321/api/admin/content/entry/' },
      fetchImpl: routeToEntryApi()
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.kind === 'frontmatter') {
      expect(result.nextValues.versionGroup).toBe('theme-redesign');
    }

    const after = await readFile(versionEntryPath, 'utf8');
    expect(after).toContain('versionGroup: theme-redesign');
    expect(after).toContain('versionLabel: v2.0');
    expect(after).toContain('versionOrder: 2');
    expect(after.endsWith('# 正文标题\n\n正文保持不变。\n')).toBe(true);
    expect(switchPlan.keys).toEqual(['versionGroup']);
  });

  it('加入内容系列：真实写盘只动三个 series 键', async () => {
    const state = await readCurrentState('version-entry');
    const plan = buildFrontmatterPlan({
      state,
      selection: selectionOf({ kind: 'join', slug: 'pc-build' }),
      seriesOptions: SERIES_OPTIONS
    });
    const result = await submitAdminContentMembershipPlan({
      plan,
      endpoints: { ...ENDPOINTS, entry: 'http://127.0.0.1:4321/api/admin/content/entry/' },
      fetchImpl: routeToEntryApi()
    });
    expect(result.ok).toBe(true);

    const after = await readFile(versionEntryPath, 'utf8');
    expect(after).toContain('series: pc-build');
    expect(after).toContain('seriesName: 折腾主机');
    expect(after).toContain('seriesOrder: 4');
    expect(after).toContain('versionGroup: theme-introduction');
    expect(after).toContain('versionLabel: v2.0');
    expect(after.endsWith('# 正文标题\n\n正文保持不变。\n')).toBe(true);
  });
});
