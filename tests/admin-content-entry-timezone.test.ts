import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createJsonRequest, setupAdminContentWriteFixture } from './admin-content-write-fixture';

/**
 * ac-3 / ac-4：条目时区在后台的回显、回写与字段文案。
 *
 * 口径（与内容 schema 的时区语义一致）：
 * - 条目时区是 frontmatter 可选 `timezone`（IANA）；缺省 / 与站点时区相同都不写该键；
 * - 无偏移写法（`2026-12-01 10:00`）按条目时区解释；`Z` / `+08:00` 仍是绝对时刻；
 * - 切回「跟随站点」= 从 frontmatter 删除 `timezone`；没改动就保存不产生 diff。
 *
 * 站点时区在测试环境是 site.json 的 Asia/Shanghai（`SITE_TIMEZONE` 未设置）。
 */

// 后台总览模块经 content.ts 间接 import astro:content；这里只测纯汇总函数，用空 getCollection 顶掉。
vi.mock('astro:content', () => ({
  getCollection: vi.fn()
}));

const SITE_TIME_ZONE = 'Asia/Shanghai';

const FRONTMATTER_BLOCK_RE = /^---\r?\n([\s\S]*?)\r?\n---/u;

const readFrontmatterBlock = (source: string): string => FRONTMATTER_BLOCK_RE.exec(source)?.[1] ?? '';

const readFrontmatterScalar = (source: string, key: string): string | undefined =>
  new RegExp(`^${key}:[ \\t]*(.*)$`, 'mu').exec(readFrontmatterBlock(source))?.[1]?.trim();

const hasFrontmatterKey = (source: string, key: string): boolean =>
  new RegExp(`^${key}:`, 'mu').test(readFrontmatterBlock(source));

const writeEntry = async (
  root: string,
  collection: 'blog' | 'projects' | 'devlog' | 'bits',
  entryId: string,
  lines: readonly string[]
): Promise<string> => {
  const directory = path.join(root, 'content', collection, ...entryId.split('/'));
  await mkdir(directory, { recursive: true });
  const filePath = path.join(directory, 'index.md');
  await writeFile(filePath, lines.join('\n'), 'utf8');
  return filePath;
};

type SaveOutcome = {
  status: number;
  payload: Record<string, any>;
};

const saveEntry = async (body: Record<string, unknown>): Promise<SaveOutcome> => {
  const { POST } = await import('../src/pages/api/admin/content/entry');
  const response = await POST({
    request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', body),
    url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
  } as never);
  return { status: response.status, payload: JSON.parse(await response.text()) };
};

describe('条目时区：后台回显（ac-3）', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  it('读到覆盖时区，并按该时区把绝对时刻日期归一到对应日历日', async () => {
    await writeEntry(getTempRoot(), 'blog', 'tz-blog', [
      '---',
      'title: TZ Blog',
      'date: 2026-12-01T03:30:00Z',
      'timezone: America/New_York',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const payload = await readAdminContentEntryEditorPayload('blog', 'tz-blog');
    if (payload.collection !== 'blog') throw new Error('Expected blog payload');

    expect(payload.values.timezone).toBe('America/New_York');
    // 2026-12-01T03:30Z = 纽约 11-30 22:30：编辑器里的日期必须按条目时区回显。
    expect(payload.values.date).toBe('2026-11-30');
  });

  it('没有时区覆盖时 timezone 为空串，日期按站点时区归一', async () => {
    await writeEntry(getTempRoot(), 'blog', 'plain-blog', [
      '---',
      'title: Plain Blog',
      'date: 2026-12-01T03:30:00Z',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const payload = await readAdminContentEntryEditorPayload('blog', 'plain-blog');
    if (payload.collection !== 'blog') throw new Error('Expected blog payload');

    expect(payload.values.timezone).toBe('');
    expect(payload.values.date).toBe('2026-12-01');
  });

  it('非法的历史时区值原样带入编辑器（作者能看见并修正），日期按站点时区回显', async () => {
    await writeEntry(getTempRoot(), 'blog', 'invalid-tz-blog', [
      '---',
      'title: Invalid TZ',
      'date: 2026-12-01',
      'timezone: Mars/Olympus',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const payload = await readAdminContentEntryEditorPayload('blog', 'invalid-tz-blog');
    if (payload.collection !== 'blog') throw new Error('Expected blog payload');

    expect(payload.values.timezone).toBe('Mars/Olympus');
    expect(payload.values.date).toBe('2026-12-01');
  });

  it('projects / devlog / bits 同样暴露原始 timezone；bits 的日期文本保持原文', async () => {
    await writeEntry(getTempRoot(), 'projects', 'tz-project', [
      '---',
      'title: TZ Project',
      'date: 2026-02-01T23:30',
      'timezone: America/New_York',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);
    await writeEntry(getTempRoot(), 'devlog', 'tz-devlog', [
      '---',
      'title: TZ Devlog',
      'date: 2026-02-01',
      'project: Demo Project',
      'projectSlug: demo-project',
      'timezone: Europe/London',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);
    await writeEntry(getTempRoot(), 'bits', 'tz-bit', [
      '---',
      'date: 2026-05-01T12:00:00.000Z',
      'timezone: Asia/Tokyo',
      'draft: false',
      '---',
      '',
      'bit body',
      ''
    ]);

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const project = await readAdminContentEntryEditorPayload('projects', 'tz-project');
    const devlog = await readAdminContentEntryEditorPayload('devlog', 'tz-devlog');
    const bits = await readAdminContentEntryEditorPayload('bits', 'tz-bit');

    if (project.collection !== 'projects') throw new Error('Expected projects payload');
    if (devlog.collection !== 'devlog') throw new Error('Expected devlog payload');
    if (bits.collection !== 'bits') throw new Error('Expected bits payload');

    expect(project.values.timezone).toBe('America/New_York');
    // projects / devlog 的日期是纯文本字段：编辑器交回原文，不在读入时归一。
    expect(project.values.date).toBe('2026-02-01T23:30');
    expect(devlog.values.timezone).toBe('Europe/London');
    expect(devlog.values.date).toBe('2026-02-01');
    expect(bits.values.timezone).toBe('Asia/Tokyo');
    expect(bits.values.date).toBe('2026-05-01T12:00:00.000Z');
  });
});

describe('条目时区：写回规则（ac-3）', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  const readBlogPayload = async (entryId: string) => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const payload = await readAdminContentEntryEditorPayload('blog', entryId);
    if (payload.collection !== 'blog') throw new Error('Expected blog payload');
    return payload;
  };

  it('覆盖时写入 IANA 时区；已有合法覆盖保存后仍是原文（无 diff）', async () => {
    const filePath = await writeEntry(getTempRoot(), 'blog', 'override-blog', [
      '---',
      'title: Override Blog',
      'date: 2026-12-01',
      'timezone: Asia/Tokyo',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const current = await readBlogPayload('override-blog');
    const untouched = await saveEntry({
      collection: 'blog',
      entryId: 'override-blog',
      revision: current.revision,
      frontmatter: current.values
    });

    expect(untouched.status).toBe(200);
    expect(untouched.payload.result.changedFields).toEqual([]);
    expect(await readFile(filePath, 'utf8')).toContain('timezone: Asia/Tokyo');

    const next = await readBlogPayload('override-blog');
    const changed = await saveEntry({
      collection: 'blog',
      entryId: 'override-blog',
      revision: next.revision,
      frontmatter: { ...next.values, timezone: 'America/New_York' }
    });

    expect(changed.status).toBe(200);
    expect(changed.payload.result.changedFields).toContain('timezone');
    const source = await readFile(filePath, 'utf8');
    expect(readFrontmatterScalar(source, 'timezone')).toBe('America/New_York');
    expect(source).not.toContain('timezone: Asia/Tokyo');
  });

  it('时区等于站点时区或留空时不写 frontmatter 字段', async () => {
    const filePath = await writeEntry(getTempRoot(), 'blog', 'site-tz-blog', [
      '---',
      'title: Site TZ Blog',
      'date: 2026-12-01',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const current = await readBlogPayload('site-tz-blog');
    const sameAsSite = await saveEntry({
      collection: 'blog',
      entryId: 'site-tz-blog',
      revision: current.revision,
      frontmatter: { ...current.values, timezone: SITE_TIME_ZONE }
    });

    expect(sameAsSite.status).toBe(200);
    expect(sameAsSite.payload.result.changedFields).not.toContain('timezone');
    expect(hasFrontmatterKey(await readFile(filePath, 'utf8'), 'timezone')).toBe(false);

    const next = await readBlogPayload('site-tz-blog');
    const empty = await saveEntry({
      collection: 'blog',
      entryId: 'site-tz-blog',
      revision: next.revision,
      frontmatter: { ...next.values, timezone: '' }
    });
    expect(empty.status).toBe(200);
    expect(empty.payload.result.changedFields).toEqual([]);
    expect(hasFrontmatterKey(await readFile(filePath, 'utf8'), 'timezone')).toBe(false);
  });

  it('切回跟随站点时删除 frontmatter.timezone，日期与详细时间文本不动', async () => {
    const filePath = await writeEntry(getTempRoot(), 'blog', 'clear-tz-blog', [
      '---',
      'title: Clear TZ Blog',
      'date: 2026-12-01',
      'publishedAt: 2026-12-01 10:00',
      'timezone: Asia/Tokyo',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);
    const before = await readFile(filePath, 'utf8');

    const current = await readBlogPayload('clear-tz-blog');
    const cleared = await saveEntry({
      collection: 'blog',
      entryId: 'clear-tz-blog',
      revision: current.revision,
      frontmatter: { ...current.values, timezone: '' }
    });

    expect(cleared.status).toBe(200);
    expect(cleared.payload.result.changedFields).toContain('timezone');

    const after = await readFile(filePath, 'utf8');
    expect(hasFrontmatterKey(after, 'timezone')).toBe(false);
    // 没碰日期文本（无偏移写法仍是作者写的字面量）：只有 timezone 一行消失；
    // updatedAt / updateCount 属于 ac-17 的自动维护字段，有 diff 时按既有契约刷新。
    expect(readFrontmatterScalar(after, 'date')).toBe(readFrontmatterScalar(before, 'date'));
    expect(readFrontmatterScalar(after, 'publishedAt')).toBe(readFrontmatterScalar(before, 'publishedAt'));
    expect(after).toContain('updatedAt:');
    expect(after).toContain('updateCount: 1');
  });

  it('非法 IANA 时区在写盘前被拒绝，磁盘内容一个字节都不变', async () => {
    const filePath = await writeEntry(getTempRoot(), 'blog', 'bad-tz-blog', [
      '---',
      'title: Bad TZ Blog',
      'date: 2026-12-01',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);
    const before = await readFile(filePath, 'utf8');

    const current = await readBlogPayload('bad-tz-blog');
    const rejected = await saveEntry({
      collection: 'blog',
      entryId: 'bad-tz-blog',
      revision: current.revision,
      frontmatter: { ...current.values, timezone: 'Mars/Olympus' }
    });

    expect(rejected.status).toBe(400);
    expect(rejected.payload.ok).toBe(false);
    expect(rejected.payload.issues).toEqual([
      expect.objectContaining({
        path: 'timezone',
        message: expect.stringContaining('IANA')
      })
    ]);
    expect(await readFile(filePath, 'utf8')).toBe(before);
  });

  it('切到另一个时区时，作者手改的 updatedAt 原文不被静默换算成别的时区字面量', async () => {
    const filePath = await writeEntry(getTempRoot(), 'blog', 'reinterpret-blog', [
      '---',
      'title: Reinterpret Blog',
      'date: 2026-12-01',
      'updatedAt: 2026-12-02 09:00',
      'timezone: Asia/Tokyo',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const current = await readBlogPayload('reinterpret-blog');
    const saved = await saveEntry({
      collection: 'blog',
      entryId: 'reinterpret-blog',
      revision: current.revision,
      frontmatter: {
        ...current.values,
        timezone: 'Europe/London',
        updatedAt: '2026-12-03 08:00'
      }
    });

    expect(saved.status).toBe(200);
    const source = await readFile(filePath, 'utf8');
    expect(readFrontmatterScalar(source, 'timezone')).toBe('Europe/London');
    // 手改字段保留作者字样；无偏移写法交给条目时区解释，不换算。
    expect(readFrontmatterScalar(source, 'updatedAt')).toBe('2026-12-03 08:00');
  });

  it('更新日期早于发布日期的判定在条目时区下进行', async () => {
    const filePath = await writeEntry(getTempRoot(), 'blog', 'updated-before-date', [
      '---',
      'title: Updated Before Date',
      'date: 2026-12-01',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);
    const before = await readFile(filePath, 'utf8');

    const current = await readBlogPayload('updated-before-date');
    // 发布日期带绝对时刻（12-01T00:00Z）；更新日期是无偏移的本地写法：
    // - 条目时区 America/New_York：11-30 20:00 = 12-01 01:00Z，晚于发布日期，合法；
    // - 跟随站点 Asia/Shanghai：11-30 20:00 = 11-30 12:00Z，早于发布日期，拒绝。
    const accepted = await saveEntry({
      collection: 'blog',
      entryId: 'updated-before-date',
      revision: current.revision,
      frontmatter: {
        ...current.values,
        date: '2026-12-01T00:00:00Z',
        timezone: 'America/New_York',
        updatedAt: '2026-11-30 20:00'
      }
    });
    expect(accepted.status).toBe(200);
    expect(readFrontmatterScalar(await readFile(filePath, 'utf8'), 'timezone')).toBe('America/New_York');

    const reread = await readBlogPayload('updated-before-date');
    const rejected = await saveEntry({
      collection: 'blog',
      entryId: 'updated-before-date',
      revision: reread.revision,
      frontmatter: {
        ...reread.values,
        date: '2026-12-01T00:00:00Z',
        timezone: '',
        updatedAt: '2026-11-30 20:00'
      }
    });
    expect(rejected.status).toBe(400);
    expect(rejected.payload.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'updatedAt' })])
    );
    expect(await readFile(filePath, 'utf8')).not.toBe(before);
  });

  it('projects / devlog 的时区覆盖同样可写、可删；日期原文不受影响', async () => {
    const projectPath = await writeEntry(getTempRoot(), 'projects', 'timezone-project', [
      '---',
      'title: Timezone Project',
      'date: 2026-02-01T23:30',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);
    const devlogPath = await writeEntry(getTempRoot(), 'devlog', 'timezone-devlog', [
      '---',
      'title: Timezone Devlog',
      'date: 2026-02-01',
      'project: Demo Project',
      'projectSlug: demo-project',
      'draft: false',
      '---',
      '',
      'body',
      ''
    ]);

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const project = await readAdminContentEntryEditorPayload('projects', 'timezone-project');
    if (project.collection !== 'projects') throw new Error('Expected projects payload');
    const projectSaved = await saveEntry({
      collection: 'projects',
      entryId: 'timezone-project',
      revision: project.revision,
      frontmatter: { ...project.values, timezone: 'America/New_York' }
    });
    expect(projectSaved.status).toBe(200);
    expect(readFrontmatterScalar(await readFile(projectPath, 'utf8'), 'timezone')).toBe('America/New_York');
    expect(readFrontmatterScalar(await readFile(projectPath, 'utf8'), 'date')).toBe('2026-02-01T23:30');

    const projectReread = await readAdminContentEntryEditorPayload('projects', 'timezone-project');
    if (projectReread.collection !== 'projects') throw new Error('Expected projects payload');
    const projectCleared = await saveEntry({
      collection: 'projects',
      entryId: 'timezone-project',
      revision: projectReread.revision,
      frontmatter: { ...projectReread.values, timezone: '' }
    });
    expect(projectCleared.status).toBe(200);
    expect(hasFrontmatterKey(await readFile(projectPath, 'utf8'), 'timezone')).toBe(false);

    const devlog = await readAdminContentEntryEditorPayload('devlog', 'timezone-devlog');
    if (devlog.collection !== 'devlog') throw new Error('Expected devlog payload');
    const devlogSaved = await saveEntry({
      collection: 'devlog',
      entryId: 'timezone-devlog',
      revision: devlog.revision,
      frontmatter: { ...devlog.values, timezone: 'Europe/London' }
    });
    expect(devlogSaved.status).toBe(200);
    expect(readFrontmatterScalar(await readFile(devlogPath, 'utf8'), 'timezone')).toBe('Europe/London');

    const devlogReread = await readAdminContentEntryEditorPayload('devlog', 'timezone-devlog');
    if (devlogReread.collection !== 'devlog') throw new Error('Expected devlog payload');
    const devlogCleared = await saveEntry({
      collection: 'devlog',
      entryId: 'timezone-devlog',
      revision: devlogReread.revision,
      frontmatter: { ...devlogReread.values, timezone: '' }
    });
    expect(devlogCleared.status).toBe(200);
    expect(hasFrontmatterKey(await readFile(devlogPath, 'utf8'), 'timezone')).toBe(false);
  });
});

describe('条目时区：新建条目可以带覆盖（ac-3）', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  it('blog 新建带 timezone 时写入；等于站点时区则不写', async () => {
    const { POST } = await import('../src/pages/api/admin/content/create');
    const create = async (entryId: string, timezone: string) => {
      const response = await POST({
        request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/create', {
          collection: 'blog',
          entryId,
          frontmatter: {
            title: `New ${entryId}`,
            description: '',
            date: '2026-12-01',
            publishedAt: '',
            updatedAt: '',
            tagsText: '',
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
            badge: '',
            timezone
          }
        }),
        url: new URL('http://127.0.0.1:4321/api/admin/content/create')
      } as never);
      return response;
    };

    const override = await create('new-tz-blog', 'Asia/Tokyo');
    expect(override.status).toBe(200);
    // 新建落盘是 YAML 流式映射，这里按子串断言（与既有新建用例一致）。
    expect(
      await readFile(path.join(getTempRoot(), 'content', 'blog', 'new-tz-blog', 'index.md'), 'utf8')
    ).toContain('timezone: Asia/Tokyo');

    const followSite = await create('new-site-tz-blog', SITE_TIME_ZONE);
    expect(followSite.status).toBe(200);
    expect(
      await readFile(path.join(getTempRoot(), 'content', 'blog', 'new-site-tz-blog', 'index.md'), 'utf8')
    ).not.toContain('timezone:');
  });
});

describe('条目时区：编辑器文案与接线（ac-4）', () => {
  const readSource = async (file: string): Promise<string> =>
    readFile(path.join(process.cwd(), file), 'utf8');

  it('字段中文名：发布日期 / 详细时间 / 更新日期 / 条目时区', async () => {
    const {
      ADMIN_CONTENT_FIELD_COPY,
      getAdminContentFieldLabel
    } = await import('../src/lib/admin-console/content-copy');

    expect(ADMIN_CONTENT_FIELD_COPY.date).toBe('发布日期');
    expect(ADMIN_CONTENT_FIELD_COPY.publishedAt).toBe('详细时间');
    expect(ADMIN_CONTENT_FIELD_COPY.updatedAt).toBe('更新日期');
    expect(ADMIN_CONTENT_FIELD_COPY.timezone).toBe('条目时区');
    expect(getAdminContentFieldLabel('timezone', 'blog')).toBe('条目时区');
  });

  it('时间组加入 timezone，且项目 / 开发日志也有该字段', async () => {
    const {
      getFrontmatterGroupForField,
      getFrontmatterLayout
    } = await import('../src/lib/admin-console/frontmatter-layout');

    for (const collection of ['blog', 'projects', 'devlog'] as const) {
      const layout = getFrontmatterLayout(collection);
      expect(layout?.groups.find((group) => group.id === 'time')?.fields, collection).toContain('timezone');
      expect(getFrontmatterGroupForField(collection, 'timezone'), collection).toBe('time');
    }
  });

  it('编辑器壳层的发布检查「今天」与「此刻」按条目时区计算', async () => {
    const shell = await readSource('src/components/admin/editor/blog/EditorShell.svelte');

    expect(shell).toContain('resolveEntryTimeZone');
    expect(shell).toContain('formatSiteTodayDateText(undefined, entryTimeZone)');
    expect(shell).toContain('formatSiteNowDateTimeText(undefined, entryTimeZone)');
  });

  it('条目时区选择器与生效偏移：默认跟随站点 + IANA 搜索 + 偏移徽标', async () => {
    const sidebar = await readSource('src/components/admin/editor/frontmatter/FrontmatterSidebar.svelte');

    expect(sidebar).toContain('name="timezone"');
    expect(sidebar).toContain('跟随站点（');
    expect(sidebar).toContain('datalist');
    expect(sidebar).toContain('getTimeZoneOptions');
    expect(sidebar).toContain('getEntryTimezoneInfo');
    expect(sidebar).toContain('getDateTimeFieldHint');
    expect(sidebar).toContain('aria-describedby');
    // 日期 / 详细时间控件收到同一个条目时区，解释与回显才一致。
    expect(sidebar).toMatch(/<AdminDateField[^>]*timeZone=\{entryTimeZone\}/u);
    expect(sidebar).toMatch(/<AdminDateTimeField[^>]*timeZone=\{entryTimeZone\}/gu);
  });

  it('ArticleInfoDialog 头部在源文件路径旁展示「生效时区」只读徽标', async () => {
    const dialog = await readSource('src/components/admin/editor/frontmatter/ArticleInfoDialog.svelte');

    expect(dialog).toContain('getEntryTimezoneInfo');
    expect(dialog).toContain('entryTimeZoneInfo.badgeText');
    expect(dialog).toContain('data-admin-entry-timezone');
    expect(dialog.indexOf('__source-path')).toBeLessThan(dialog.indexOf('entryTimeZoneInfo.badgeText'));
    // 徽标文案由纯函数统一拼（生效时区 + IANA + UTC 偏移），组件不自己拼字符串。
    expect(dialog).not.toContain('生效时区 ${');
  });

  it('条目时区选择器与头部徽标有对应样式（不改全局 token）', async () => {
    const css = await readSource('src/styles/components/admin/content/editor/frontmatter.css');

    expect(css).toContain('.admin-editor-frontmatter__timezone');
    expect(css).toContain('.admin-editor-frontmatter__timezone-offset');
    expect(css).toContain('.admin-editor-frontmatter-popover__entry-timezone');
    // 只补局部选择器，不新造全局 token。
    expect(css).not.toContain('--admin-timezone');
  });

  it('PreviewMetaStrip 的分享图提示不再带括号说明', async () => {
    const strip = await readSource('src/components/admin/editor/shared/PreviewMetaStrip.svelte');

    expect(strip).toContain('未设置分享图');
    expect(strip).not.toContain('分享卡无大图');
  });

  it('发布检查清单文案可读化：不再用「未设置分享图：…」这类冒号说明', async () => {
    const { evaluatePublishChecklist } = await import('../src/lib/admin-console/content-publish-checklist');
    const items = evaluatePublishChecklist({
      collection: 'blog',
      values: { title: '标题', description: '摘要', date: '2026-12-01', draft: true, ogImage: '' },
      today: '2026-12-01'
    });

    const ogItem = items.find((item) => item.id === 'og-image-missing');
    expect(ogItem?.level).toBe('info');
    expect(ogItem?.text).toBe('未设置分享图，分享卡不会输出 og:image。');
    expect(ogItem?.text).not.toContain('：');
  });
});

describe('条目时区：后台总览日期标签（ac-3）', () => {
  it('博客与动态的日期标签按各自条目时区显示', async () => {
    const { buildAdminOverviewPublicSummary } = await import('../src/lib/admin-console/overview');
    const instant = new Date('2026-12-01T03:30:00Z');

    const summary = buildAdminOverviewPublicSummary({
      blogs: [{
        id: 'tz-overview-blog',
        collection: 'blog',
        data: { title: 'TZ Overview', date: instant, tags: [], draft: false, timezone: 'America/New_York' }
      }],
      archiveblogs: [],
      projects: [],
      bits: [{
        id: 'tz-overview-bit',
        collection: 'bits',
        data: { title: 'TZ Bit', date: instant, tags: [], draft: false, timezone: 'Asia/Tokyo' }
      }],
      devlogs: [],
      bitsHrefById: new Map()
    } as never, { now: new Date('2026-12-02T00:00:00Z') });

    const blog = summary.recentPublications.find((item) => item.title === 'TZ Overview');
    const bit = summary.recentPublications.find((item) => item.title === 'TZ Bit');
    // 2026-12-01T03:30Z = 纽约 11-30 22:30 / 东京 12-01 12:30。
    expect(blog?.dateLabel).toBe('2026.11.30');
    expect(bit?.dateLabel).toBe('2026-12-01 12:30');
  });
});

describe('条目时区：新建版本沿用源条目时区（ac-3）', () => {
  let tempRoot = '';

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-tz-version-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    const directory = path.join(tempRoot, 'content', 'blog', '2026-01-01-tz-post');
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(directory, 'index.md'),
      [
        '---',
        'title: TZ Version Post',
        'date: 2026-01-01',
        'timezone: Asia/Tokyo',
        'versionGroup: tz-post',
        'slug: tz-post',
        'versionLabel: v1',
        'versionOrder: 1',
        'draft: false',
        '---',
        '',
        'body',
        ''
      ].join('\n'),
      'utf8'
    );
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    if (tempRoot) {
      await rm(tempRoot, { recursive: true, force: true });
      tempRoot = '';
    }
  });

  it('新版本目录复制保留 timezone，日期文本按条目时区生成', async () => {
    const { createAdminBlogVersion } = await import('../src/lib/admin-console/content-create-version');
    const result = await createAdminBlogVersion({ entryId: '2026-01-01-tz-post', date: '2026-02-01' });
    const source = await readFile(path.join(tempRoot, result.relativePath), 'utf8');

    expect(source).toContain('timezone: Asia/Tokyo');
    expect(readFrontmatterScalar(source, 'date')).toBe('2026-02-01');
  });
});
