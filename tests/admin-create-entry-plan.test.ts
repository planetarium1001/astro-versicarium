import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createJsonRequest, setupAdminContentWriteFixture } from './admin-content-write-fixture';
import {
  buildAdminContentCreatePlan,
  buildCreateFrontmatterWhitelist,
  getCreateOrderTimestamp,
  planCreateOrderPosition
} from '../src/lib/admin-console/content-create';
import { parseContentOrderDoc } from '../src/lib/content-order';
import type { AdminBlogEditorValues } from '../src/lib/admin-console/content-editor-payload';

const blogValues = (overrides: Partial<AdminBlogEditorValues> = {}): AdminBlogEditorValues => ({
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
  series: 'pc-build',
  seriesName: '折腾主机',
  seriesOrder: '4',
  ogImage: '',
  ogImageAlt: '',
  badge: '折腾',
  ...overrides
});

describe('create entry plan for blog (ac-5)', () => {
  it('新建文章落盘系列三键，且固定为草稿', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'blog',
      entryId: '2026-11-27-n5105-bios',
      frontmatter: blogValues()
    });

    expect(plan.issues).toEqual([]);
    expect(plan.relativePath).toBe('content/blog/2026-11-27-n5105-bios/index.md');
    expect(plan.sourceText).toContain('title: n5105 软路由 BIOS 设置');
    expect(plan.sourceText).toContain('date: 2026-11-27');
    expect(plan.sourceText).toContain('draft: true');
    expect(plan.sourceText).toContain('series: pc-build');
    expect(plan.sourceText).toContain('seriesName: 折腾主机');
    expect(plan.sourceText).toContain('seriesOrder: 4');
  });

  it('跨零点的日期按条目时区回显，写出与输入一致的那一天', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'blog',
      entryId: '2026-01-02-cross-midnight',
      frontmatter: blogValues({
        date: '2026-01-01T15:30:00Z',
        timezone: 'Asia/Tokyo',
        series: '',
        seriesName: '',
        seriesOrder: ''
      })
    });

    expect(plan.issues).toEqual([]);
    // UTC 15:30 = 东京次日 00:30：按条目时区解析才写得出 2026-01-02。
    expect(plan.sourceText).toContain('date: 2026-01-02');
    expect(plan.sourceText).toContain('timezone: Asia/Tokyo');
  });

  it('选了「不加入系列」时三键都不写进 frontmatter', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'blog',
      entryId: '2026-11-27-standalone',
      frontmatter: blogValues({ series: '', seriesName: '', seriesOrder: '' })
    });

    expect(plan.issues).toEqual([]);
    expect(plan.sourceText).not.toContain('series:');
    expect(plan.sourceText).not.toContain('seriesName:');
    expect(plan.sourceText).not.toContain('seriesOrder:');
  });
});

describe('create entry plan for projects / devlog (ac-6)', () => {
  it('projects 的跨零点日期按条目时区解析', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'projects',
      entryId: '2026-01-02-tz-project',
      frontmatter: {
        title: '跨零点项目',
        description: '项目描述',
        type: '开源',
        date: '2026-01-01T15:30:00Z',
        timezone: 'Asia/Tokyo',
        draft: false
      }
    });

    expect(plan.issues).toEqual([]);
    expect(plan.sourceText).toContain('date: 2026-01-02');
    expect(plan.sourceText).toContain('timezone: Asia/Tokyo');
  });

  it('projects 新建保留 slug / subtitle / type / icon / image', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'projects',
      entryId: '2026-11-27-versicarium',
      frontmatter: {
        title: 'Versicarium',
        subtitle: '一个 Astro 主题',
        description: '项目描述',
        type: '开源',
        icon: 'images/projects/v/icon.webp',
        image: 'images/projects/v/cover.webp',
        slug: 'versicarium',
        date: '2026-11-27',
        draft: false
      }
    });

    expect(plan.issues).toEqual([]);
    expect(plan.relativePath).toBe('content/projects/2026-11-27-versicarium/index.md');
    expect(plan.sourceText).toContain('slug: versicarium');
    expect(plan.sourceText).toContain('subtitle: 一个 Astro 主题');
    expect(plan.sourceText).toContain('type: 开源');
    expect(plan.sourceText).toContain('icon: images/projects/v/icon.webp');
    expect(plan.sourceText).toContain('image: images/projects/v/cover.webp');
    expect(plan.sourceText).toContain('draft: true');
    expect(plan.sourceText).toContain('date: 2026-11-27');
  });

  it('projects 新建保留条目时区覆盖；等于站点时区 / 非法值分别不写与报错', async () => {
    const base = {
      title: '时区项目',
      subtitle: '',
      description: '',
      type: '开源',
      icon: '',
      image: '',
      slug: 'timezone-project',
      date: '2026-11-27',
      draft: false
    };

    const overridden = await buildAdminContentCreatePlan({
      collection: 'projects',
      entryId: '2026-11-27-tz-project',
      frontmatter: { ...base, timezone: 'America/New_York' }
    });
    expect(overridden.issues).toEqual([]);
    expect(overridden.sourceText).toContain('timezone: America/New_York');

    const sameAsSite = await buildAdminContentCreatePlan({
      collection: 'projects',
      entryId: '2026-11-27-site-tz-project',
      frontmatter: { ...base, timezone: 'Asia/Shanghai' }
    });
    expect(sameAsSite.issues).toEqual([]);
    expect(sameAsSite.sourceText).not.toContain('timezone:');

    const invalid = await buildAdminContentCreatePlan({
      collection: 'projects',
      entryId: '2026-11-27-bad-tz-project',
      frontmatter: { ...base, timezone: 'Mars/Olympus' }
    });
    expect(invalid.issues).toEqual([
      expect.objectContaining({ path: 'timezone' })
    ]);
    expect(invalid.sourceText).toBe('');
  });

  it('devlog 必须选项目；落盘 project + projectSlug，目录是 <projectSlug>/', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'devlog',
      entryId: '2026-11-27-theme-refactor',
      frontmatter: {
        title: '主题重构',
        date: '2026-11-27',
        project: 'Versicarium',
        projectSlug: 'versicarium',
        kind: 'feature',
        description: '记录一次重构',
        draft: true
      }
    });

    expect(plan.issues).toEqual([]);
    expect(plan.relativePath.startsWith('content/devlog/versicarium/')).toBe(true);
    expect(plan.relativePath).toBe('content/devlog/versicarium/2026-11-27-theme-refactor/index.md');
    expect(plan.sourceText).toContain('project: Versicarium');
    expect(plan.sourceText).toContain('projectSlug: versicarium');
    expect(plan.sourceText).toContain('kind: feature');
    expect(plan.editHref).toBe('/admin/content/devlog/_edit/versicarium/2026-11-27-theme-refactor/');
  });

  it('devlog 没选项目时给中文 issue，不露字段键名', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'devlog',
      entryId: '2026-11-27-no-project',
      frontmatter: {
        title: '没有项目',
        date: '2026-11-27',
        project: '',
        projectSlug: '',
        kind: '',
        description: '',
        draft: true
      }
    });

    expect(plan.issues).toEqual([
      expect.objectContaining({ path: 'projectSlug', message: '开发日志必须选择所属项目' })
    ]);
    expect(plan.sourceText).toBe('');
  });

  it('标题为空 / 日期格式不对都用中文说明', async () => {
    const emptyTitle = await buildAdminContentCreatePlan({
      collection: 'projects',
      entryId: '2026-11-27-empty',
      frontmatter: {
        title: '',
        subtitle: '',
        description: '',
        type: '',
        icon: '',
        image: '',
        slug: '',
        date: '2026-11-27',
        draft: true
      }
    });
    expect(emptyTitle.issues[0]?.message).toBe('标题不能为空');

    const badDate = await buildAdminContentCreatePlan({
      collection: 'projects',
      entryId: '2026-11-27-bad-date',
      frontmatter: {
        title: '坏日期',
        subtitle: '',
        description: '',
        type: '',
        icon: '',
        image: '',
        slug: '',
        date: '下周一',
        draft: true
      }
    });
    expect(badDate.issues[0]?.message).toBe('发布日期格式不对：可写 2026-11-09 或 2026-11-09 14:30');
  });

  it('白名单组装跳过空串，不写空键', () => {
    expect(buildCreateFrontmatterWhitelist({
      title: '标题',
      subtitle: '',
      type: '开源',
      icon: '   ',
      series: 'pc-build'
    })).toEqual({ type: '开源', series: 'pc-build' });
  });
});

describe('ac-17 新建计划落 createdAt / updateCount', () => {
  // 站点时区的「此刻」文本是 `YYYY-MM-DD HH:mm`；空源文件的 frontmatter 是流式映射，
  // 除末键外每行带尾逗号，所以正则容忍可选逗号。
  const CREATED_AT_LINE_RE = /(?:^|\n)\s*createdAt: \d{4}-\d{2}-\d{2} \d{2}:\d{2},?\n/;

  it('blog 新建计划写 createdAt 与 updateCount: 0', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'blog',
      entryId: '2026-11-27-created-time-post',
      frontmatter: blogValues({ title: '有创建时间的文章' })
    });

    expect(plan.issues).toEqual([]);
    expect(plan.sourceText).toContain('createdAt:');
    expect(plan.sourceText).toContain('updateCount: 0');
    expect(plan.sourceText).toMatch(CREATED_AT_LINE_RE);
  });

  it('projects 新建计划写 createdAt 与 updateCount: 0', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'projects',
      entryId: '2026-11-27-created-time-project',
      frontmatter: {
        title: '有创建时间的项目',
        subtitle: '',
        description: '',
        type: '开源',
        icon: '',
        image: '',
        slug: 'created-time-project',
        date: '2026-11-27',
        draft: true
      }
    });

    expect(plan.issues).toEqual([]);
    expect(plan.sourceText).toContain('createdAt:');
    expect(plan.sourceText).toContain('updateCount: 0');
    expect(plan.sourceText).toMatch(CREATED_AT_LINE_RE);
    // 与 blog / bits 一致：追加在作者可编辑字段之后，不改既有键的顺序。
    expect(plan.sourceText.indexOf('createdAt:')).toBeGreaterThan(plan.sourceText.indexOf('title:'));
    expect(plan.sourceText.indexOf('updateCount:')).toBeGreaterThan(plan.sourceText.indexOf('createdAt:'));
  });

  it('devlog 新建计划写 createdAt 与 updateCount: 0', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'devlog',
      entryId: '2026-11-27-created-time-devlog',
      frontmatter: {
        title: '有创建时间的开发日志',
        date: '2026-11-27',
        project: 'Versicarium',
        projectSlug: 'versicarium',
        kind: 'feature',
        description: '',
        draft: true
      }
    });

    expect(plan.issues).toEqual([]);
    expect(plan.relativePath).toBe('content/devlog/versicarium/2026-11-27-created-time-devlog/index.md');
    expect(plan.sourceText).toContain('createdAt:');
    expect(plan.sourceText).toContain('updateCount: 0');
    expect(plan.sourceText).toMatch(CREATED_AT_LINE_RE);
  });

  it('bits 新建计划行为不变：仍然写 createdAt 与 updateCount: 0', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'bits',
      frontmatter: { date: '2026-11-27T10:30:00+08:00' }
    });

    expect(plan.issues).toEqual([]);
    expect(plan.entryId).toBe('bits-2026-11-27-1030');
    expect(plan.sourceText).toContain('createdAt:');
    expect(plan.sourceText).toContain('updateCount: 0');
    expect(plan.sourceText).toMatch(CREATED_AT_LINE_RE);
  });

  it('标题为空等出错分支不产 createdAt / updateCount（sourceText 为空）', async () => {
    const plan = await buildAdminContentCreatePlan({
      collection: 'projects',
      entryId: '2026-11-27-created-time-invalid',
      frontmatter: {
        title: '',
        subtitle: '',
        description: '',
        type: '',
        icon: '',
        image: '',
        slug: '',
        date: '2026-11-27',
        draft: true
      }
    });

    expect(plan.issues[0]?.message).toBe('标题不能为空');
    expect(plan.sourceText).toBe('');
  });
});

describe('create order position (ac-9)', () => {
  it('新键按日期插到该在的位置，其它键相对次序不变', () => {
    const position = planCreateOrderPosition({
      collection: 'blog',
      entryKey: 'slug:2026-11-15-new-post',
      dateText: '2026-11-15',
      doc: parseContentOrderDoc(JSON.stringify({ schema: 1, order: ['slug:a', 'slug:c'] })),
      units: [
        { key: 'slug:a', time: getCreateOrderTimestamp('2026-11-20') },
        { key: 'slug:c', time: getCreateOrderTimestamp('2026-11-10') }
      ],
      now: new Date('2026-11-27T00:00:00Z')
    });

    expect(position.order).toEqual(['slug:a', 'slug:2026-11-15-new-post', 'slug:c']);
    expect(position.index).toBe(1);
    expect(position.othersChanged).toBe(false);
    expect(position.pinned).toEqual([]);

    const parsed = parseContentOrderDoc(position.payload);
    expect(parsed.order).toEqual(position.order);
    expect(parsed.updatedAt).toBe('2026-11-27T00:00:00.000Z');
  });

  it('最新日期插到最前；新键恰好被置顶时不动 order', () => {
    const newest = planCreateOrderPosition({
      collection: 'blog',
      entryKey: 'slug:newest',
      dateText: '2026-12-01',
      doc: parseContentOrderDoc(JSON.stringify({ schema: 1, order: ['slug:a'] })),
      units: [{ key: 'slug:a', time: getCreateOrderTimestamp('2026-11-20') }]
    });
    expect(newest.order).toEqual(['slug:newest', 'slug:a']);
    expect(newest.index).toBe(0);

    // 重新算位时新键已在展示单元里、且已被置顶：order 保持原样，落位 -1。
    const pinned = planCreateOrderPosition({
      collection: 'blog',
      entryKey: 'slug:pinned-new',
      dateText: '2026-12-01',
      doc: parseContentOrderDoc(JSON.stringify({ schema: 1, pinned: ['slug:pinned-new'], order: [] })),
      units: [
        { key: 'slug:pinned-new', time: getCreateOrderTimestamp('2026-12-01') },
        { key: 'slug:a', time: getCreateOrderTimestamp('2026-11-20') }
      ]
    });
    expect(pinned.index).toBe(-1);
    expect(pinned.pinned).toEqual(['slug:pinned-new']);
    expect(pinned.order).toEqual(['slug:a']);
  });

  it('projects 不支持置顶：pinned 段被忽略，只写 order', () => {
    const position = planCreateOrderPosition({
      collection: 'projects',
      entryKey: 'slug:new-project',
      dateText: '2026-11-15',
      doc: parseContentOrderDoc(JSON.stringify({ schema: 1, pinned: ['slug:new-project'], order: [] })),
      units: [{ key: 'slug:a', time: getCreateOrderTimestamp('2026-11-10') }]
    });

    expect(position.pinned).toEqual([]);
    expect(position.order).toEqual(['slug:new-project', 'slug:a']);
    expect(position.payload).not.toContain('pinned');
  });

  it('日期文本非法时时间戳是 NaN（调用方应回退到日期序）', () => {
    expect(Number.isNaN(getCreateOrderTimestamp('下周一'))).toBe(true);
  });
});

describe('ac-9 新建后按日期算位写 _order.json（运行时接线）', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  const createBlogFrontmatter = (overrides: Record<string, unknown> = {}) => ({
    title: '新建文章',
    description: '',
    date: '2026-11-27',
    publishedAt: '',
    updatedAt: '',
    tagsText: '',
    draft: true,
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
    badge: '',
    cover: '',
    ...overrides
  });

  const postCreate = async (body: Record<string, unknown>): Promise<Record<string, any>> => {
    const { POST } = await import('../src/pages/api/admin/content/create');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/create', body),
      url: new URL('http://127.0.0.1:4321/api/admin/content/create')
    } as never);
    expect(response.status).toBe(200);
    return JSON.parse(await response.text());
  };

  const readOrderJson = async (): Promise<Record<string, any> | null> => {
    const filePath = path.join(getTempRoot(), 'content', 'blog', '_order.json');
    try {
      return JSON.parse(await readFile(filePath, 'utf8')) as Record<string, any>;
    } catch {
      return null;
    }
  };

  it('新建文章后把新键按日期落位写进 _order.json，并回传 orderPosition', async () => {
    const payload = await postCreate({
      collection: 'blog',
      entryId: 'new-entry',
      frontmatter: createBlogFrontmatter()
    });

    expect(payload.result.written).toBe(true);
    expect(payload.result.orderPosition).toEqual({ key: 'slug:new-entry', index: 0 });

    const order = await readOrderJson();
    expect(order).not.toBeNull();
    expect(order?.order[0]).toBe('slug:new-entry');
    expect(order?.pinned ?? []).toEqual([]);
  });

  it('新条目落在日期该在的位置，且不改动其它键的相对次序', async () => {
    await postCreate({
      collection: 'blog',
      entryId: 'newest',
      frontmatter: createBlogFrontmatter({ title: '最新', date: '2026-12-31' })
    });
    const before = await readOrderJson();
    const beforeOrder: string[] = before?.order ?? [];
    expect(beforeOrder[0]).toBe('slug:newest');

    const payload = await postCreate({
      collection: 'blog',
      entryId: 'middle',
      frontmatter: createBlogFrontmatter({ title: '中间', date: '2026-06-01' })
    });
    // 夹具里的既有条目日期都在 2026-03，所以 2026-06-01 应排在 newest 之后、它们之前。
    expect(payload.result.orderPosition).toEqual({ key: 'slug:middle', index: 1 });

    const after = await readOrderJson();
    const afterOrder: string[] = after?.order ?? [];
    expect(afterOrder[1]).toBe('slug:middle');
    // 其余键相对次序不变（新键只增不改）。
    expect(afterOrder.filter((key) => key !== 'slug:middle')).toEqual(beforeOrder);
    expect(after?.pinned ?? []).toEqual([]);
  });

  it('新版本进入已有版本组时不重复写同一个键', async () => {
    const first = await postCreate({
      collection: 'blog',
      entryId: 'group-v1',
      frontmatter: createBlogFrontmatter({ title: '组 v1', date: '2026-05-01', versionGroup: 'demo-group' })
    });
    expect(first.result.orderPosition).toEqual({ key: 'versionGroup:demo-group', index: 0 });

    const second = await postCreate({
      collection: 'blog',
      entryId: 'group-v2',
      frontmatter: createBlogFrontmatter({ title: '组 v2', date: '2026-05-02', versionGroup: 'demo-group' })
    });
    expect(second.result.orderPosition).toBeUndefined();

    const order = await readOrderJson();
    const keys: string[] = order?.order ?? [];
    expect(keys.filter((key) => key === 'versionGroup:demo-group')).toHaveLength(1);
  });

  it('新建落 createdAt / updateCount 后仍按日期算位（ac-17 与 ac-9 不冲突）', async () => {
    const payload = await postCreate({
      collection: 'blog',
      entryId: 'with-created-time',
      frontmatter: createBlogFrontmatter({ title: '带创建时间', date: '2026-12-15' })
    });

    // 算位只看 date，两个时间键既不参与排序也不改动落位结果。
    expect(payload.result.orderPosition).toEqual({ key: 'slug:with-created-time', index: 0 });

    const source = await readFile(
      path.join(getTempRoot(), 'content', 'blog', 'with-created-time', 'index.md'),
      'utf8'
    );
    expect(source).toContain('createdAt:');
    expect(source).toContain('updateCount: 0');
    expect(source).toContain('date: 2026-12-15');

    const order = await readOrderJson();
    expect(order?.order[0]).toBe('slug:with-created-time');
  });
});

/**
 * ac-4 的可见性那一半：顺序落位失败时，作者必须**看得见**（改前只有服务端 `console.warn`）。
 *
 * `_order.json` 一旦被物化成全量，不在表里的新条目会落到 unlisted（= 列表末尾）；
 * 若失败只写日志，作者看到的是「我刚建的文章排在最后」且没有任何解释。
 */
describe('ac-4 新建条目顺序落位失败的可见提示', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  const blogFrontmatter = (overrides: Record<string, unknown> = {}) => ({
    title: '落位失败演示',
    description: '',
    date: '2026-11-27',
    publishedAt: '',
    updatedAt: '',
    tagsText: '',
    draft: true,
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
    badge: '',
    cover: '',
    ...overrides
  });

  const postCreate = async (body: Record<string, unknown>): Promise<Record<string, any>> => {
    const { POST } = await import('../src/pages/api/admin/content/create');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/create', body),
      url: new URL('http://127.0.0.1:4321/api/admin/content/create')
    } as never);
    expect(response.status).toBe(200);
    return JSON.parse(await response.text());
  };

  it('新建成功但顺序写盘失败：响应带 orderWarning，且条目标记为已写入', async () => {
    const { chmod, mkdir } = await import('node:fs/promises');
    const blogRoot = path.join(getTempRoot(), 'content', 'blog');
    // 预建条目目录（新建只检查主文件是否已存在），再把集合目录改成只读：
    // 条目主文件写在条目子目录里（可写），而 `_order.json` 的临时文件要写进集合目录 → EACCES。
    // 失败因此发生在「落位写盘」，不再依赖旧版「备份清理失败触发回滚」（ROB-04 修复后清理失败不再回滚）。
    await mkdir(path.join(blogRoot, 'order-write-fails'), { recursive: true });
    await chmod(blogRoot, 0o555);

    let payload: Record<string, any>;
    try {
      payload = await postCreate({
        collection: 'blog',
        entryId: 'order-write-fails',
        frontmatter: blogFrontmatter()
      });
    } finally {
      await chmod(blogRoot, 0o755);
    }

    // 新建本身不受影响。
    expect(payload.ok).toBe(true);
    expect(payload.result.written).toBe(true);
    expect(payload.result.orderPosition).toBeUndefined();
    // 失败必须变成可见文案，而不是只留在服务端日志里。
    expect(typeof payload.result.orderWarning).toBe('string');
    expect(payload.result.orderWarning).toContain('_order.json');
    expect(payload.result.orderWarning).toContain('列表末尾');

    const source = await readFile(
      path.join(getTempRoot(), 'content', 'blog', 'order-write-fails', 'index.md'),
      'utf8'
    );
    expect(source).toContain('title: 落位失败演示');
  });

  it('顺序写盘成功时不出现 orderWarning（提示只在真失败时）', async () => {
    const payload = await postCreate({
      collection: 'blog',
      entryId: 'order-write-ok',
      frontmatter: blogFrontmatter({ title: '落位正常' })
    });

    expect(payload.result.orderPosition).toBeDefined();
    expect(payload.result.orderWarning).toBeUndefined();
  });
});

describe('ac-4 可见提示的 DOM 契约', () => {
  it('新建弹窗渲染可见提示块，且提示出现时不自动跳转（留给作者确认）', async () => {
    const source = await readFile(
      path.resolve('src/components/admin/editor/frontmatter/AdminCreateEntryDialog.svelte'),
      'utf8'
    );

    expect(source).toContain('data-create-order-warning');
    expect(source).toContain('data-create-order-warning-confirm');
    expect(source).toContain('ADMIN_CONTENT_CREATE_ORDER_COPY.warningTitle');
    expect(source).toContain('ADMIN_CONTENT_CREATE_ORDER_COPY.warningConfirm');
    expect(source).toContain('outcome.result?.orderWarning');

    // 提示存在时先 return：既不 resetForm（提示不能随表单一起消失），也不 onCreated（不静默跳走）。
    const branchStart = source.indexOf('if (warning) {');
    expect(branchStart).toBeGreaterThan(-1);
    const branchEnd = source.indexOf('resetForm();', branchStart);
    const warningBranch = source.slice(branchStart, branchEnd);
    expect(warningBranch).toContain('orderWarning = warning;');
    expect(warningBranch).toContain('return;');
    expect(warningBranch).not.toContain('onCreated');
  });

  it('提示文案单一来源在 content-copy，且写明「排在列表末尾」这个后果', async () => {
    const { ADMIN_CONTENT_CREATE_ORDER_COPY } = await import('../src/lib/admin-console/content-copy');
    expect(ADMIN_CONTENT_CREATE_ORDER_COPY.warning('EISDIR').includes('_order.json')).toBe(true);
    expect(ADMIN_CONTENT_CREATE_ORDER_COPY.warning('EISDIR').includes('列表末尾')).toBe(true);
    expect(ADMIN_CONTENT_CREATE_ORDER_COPY.warning('')).not.toContain('（）');
  });
});
