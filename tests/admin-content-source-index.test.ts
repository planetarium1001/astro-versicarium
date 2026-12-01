import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  getAdminContentSourceCounts,
  loadAdminContentSourceIndex,
  loadAdminContentSourceIndexWithBody,
  loadAdminContentSourceManifest
} from '../src/lib/admin-console/content-source-index';
import { formatDateTimeInTimeZone } from '../src/utils/format';
import { DEFAULT_SITE_TIMEZONE } from '../site.config.mjs';

const { deriveMarkdownTextMock, readFileMock } = vi.hoisted(() => ({
  deriveMarkdownTextMock: vi.fn(),
  readFileMock: vi.fn()
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  readFileMock.mockImplementation(actual.readFile);
  return {
    ...actual,
    readFile: readFileMock
  };
});

vi.mock('../src/utils/excerpt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/excerpt')>();
  deriveMarkdownTextMock.mockImplementation(actual.deriveMarkdownText);
  return {
    ...actual,
    deriveMarkdownText: deriveMarkdownTextMock
  };
});

const oldProjectRoot = process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;

const dedent = (value: string): string => {
  const lines = value.replace(/^\n/, '').replace(/\n\s*$/, '').split('\n');
  const indents = lines
    .filter((line) => line.trim())
    .map((line) => line.match(/^\s*/)?.[0].length ?? 0);
  const minIndent = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line) => line.slice(minIndent)).join('\n');
};

const markdown = (frontmatter: string, body = '') => [
  '---',
  dedent(frontmatter),
  '---',
  body
].join('\n');

describe('admin-console/content-source-index', () => {
  let tempRoot = '';

  beforeEach(async () => {
    deriveMarkdownTextMock.mockClear();
    readFileMock.mockClear();
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-admin-content-source-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    await Promise.all([
      mkdir(path.join(tempRoot, 'content/blog'), { recursive: true }),
      mkdir(path.join(tempRoot, 'content/bits'), { recursive: true }),
      mkdir(path.join(tempRoot, 'content/projects'), { recursive: true })
    ]);
    // `content/about` 是固定页（`content/about/index.md`）：只在用例里用 writeContent 建。
    // 目录存在但主文件缺失现在是 fail-closed 错误（不再返回空清单），fixture 不能预建空目录。
  });

  afterEach(async () => {
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = oldProjectRoot;
    if (tempRoot) {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  const writeContent = async (collection: 'blog' | 'bits' | 'projects' | 'about', entryPath: string, sourceText: string) => {
    const filePath = path.join(tempRoot, 'content', collection, ...entryPath.split('/'));
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, sourceText, 'utf8');
    return filePath;
  };

  it('loads a .md-only manifest and derives counts without reparsing frontmatter', async () => {
    await writeContent('blog', 'plain/index.md', markdown('title: Plain\ndate: 2026-05-01'));
    await writeContent('blog', 'nested/index.md', markdown('title: Nested\ndate: 2026-05-02'));
    await writeContent('blog', 'draft/index.mdx', markdown('title: MDX\ndate: 2026-05-03'));
    await writeContent('bits', 'bit/index.md', markdown('date: 2026-05-01T12:00:00.000Z'));

    const manifest = await loadAdminContentSourceManifest();

    expect(getAdminContentSourceCounts(manifest)).toEqual({
      blog: 2,
      projects: 0,
      bits: 1,
      devlog: 0,
      about: 0
    });
    expect(manifest.blog.every((filePath) => filePath.endsWith('.md'))).toBe(true);
    expect(manifest.blog.some((filePath) => filePath.endsWith('.mdx'))).toBe(false);
  });

  it('builds source index items with stable source identity and public fields', async () => {
    await writeContent('blog', 'Space Name/index.md', markdown(`
      title: Source blog
      description: blog description
      date: 2026-05-01
      tags: [Astro, Admin]
      draft: false
      slug: source-blog
    `));
    await writeContent('bits', 'bits-2026-05-01-1200/index.md', markdown(`
      title: Source Bit
      description: Bit description
      date: 2026-05-01T12:00:00.000Z
      tags: [Bits]
      draft: false
      author:
        name: Writer
        avatar: author/avatar.webp
    `));
    await writeContent('about', 'index.md', markdown('', 'About body text.'));

    const manifest = await loadAdminContentSourceManifest();
    const blog = (await loadAdminContentSourceIndex(manifest, 'blog'))[0];
    const bit = (await loadAdminContentSourceIndex(manifest, 'bits'))[0];
    const about = (await loadAdminContentSourceIndex(manifest, 'about'))[0];

    expect(blog).toMatchObject({
      collection: 'blog',
      id: 'Space Name',
      publicEntryId: 'space-name',
      title: 'Source blog',
      slug: 'source-blog',
      relativePath: 'content/blog/Space Name/index.md',
      publicHref: '/blog/source-blog/',
      isDraft: false,
      dateLabel: '2026-05-01',
      year: 2026,
      tags: ['Astro', 'Admin'],
      sourceError: null
    });
    expect(bit).toMatchObject({
      collection: 'bits',
      id: 'bits-2026-05-01-1200',
      publicHref: '/bits/#bit-bits-2026-05-01-1200',
      slug: 'bits-2026-05-01-1200',
      title: 'Source Bit',
      tags: ['Bits'],
      sourceError: null
    });
    expect(bit?.searchHaystack).toContain('writer');
    expect(bit?.searchHaystack).toContain('author/avatar.webp');
    expect(about).toMatchObject({
      collection: 'about',
      id: 'index',
      publicHref: '/about/',
      readonlyReason: null,
      title: '关于',
      slug: 'about',
      date: null,
      year: null,
      tags: [],
      sourceError: null
    });
    expect(about?.dateLabel).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(about?.dateLabel).not.toBe('固定单页');
    expect(about?.searchHaystack).toContain('关于');
    expect(about?.searchHaystack).not.toContain('About body text');
  });

  it('keeps collection-specific date semantics in source index items', async () => {
    const bitsDateText = '2025-01-01T00:30:00+08:00';
    const bitsDate = new Date(bitsDateText);
    await writeContent('blog', 'legacy-datetime/index.md', markdown(`
      title: Legacy Datetime blog
      date: 2025-01-01T00:30:00+08:00
    `));
    await writeContent('bits', 'timezone-edge/index.md', markdown(`
      title: Timezone Edge Bit
      date: ${bitsDateText}
    `));

    const manifest = await loadAdminContentSourceManifest();
    const blog = (await loadAdminContentSourceIndex(manifest, 'blog'))[0];
    const bit = (await loadAdminContentSourceIndex(manifest, 'bits'))[0];

    expect(blog).toMatchObject({
      dateLabel: '2025-01-01',
      year: 2025
    });
    expect(bit).toMatchObject({
      dateLabel: formatDateTimeInTimeZone(bitsDate, DEFAULT_SITE_TIMEZONE),
      year: 2025
    });
  });

  it('uses the entry timezone for date labels when frontmatter overrides it (ac-3)', async () => {
    // 同一绝对时刻在不同条目时区下归属不同日历日：后台列表必须按条目时区给出日期。
    await writeContent('blog', 'tz-blog/index.md', markdown(`
      title: TZ Blog
      date: 2026-12-01T03:30:00Z
      timezone: America/New_York
    `));
    await writeContent('bits', 'tz-bit/index.md', markdown(`
      date: 2026-12-01T03:30:00Z
      timezone: Asia/Tokyo
    `));
    await writeContent('projects', 'tz-project/index.md', markdown(`
      title: TZ Project
      date: 2026-12-01T03:30:00Z
      timezone: America/New_York
    `));

    const manifest = await loadAdminContentSourceManifest();
    const blog = (await loadAdminContentSourceIndex(manifest, 'blog'))[0];
    const bit = (await loadAdminContentSourceIndex(manifest, 'bits'))[0];
    const project = (await loadAdminContentSourceIndex(manifest, 'projects'))[0];

    expect(blog).toMatchObject({ dateLabel: '2026-11-30', year: 2026 });
    // 带时刻的 bits 日期标签用条目时区格式化（2026-12-01T03:30Z = 东京 12:30）。
    expect(bit?.dateLabel).toBe(formatDateTimeInTimeZone(new Date('2026-12-01T03:30:00Z'), 'Asia/Tokyo'));
    expect(project).toMatchObject({ dateLabel: '2026-11-30', year: 2026 });
  });

  it('reads blog version group metadata and marks the latest version per group', async () => {
    await writeContent('blog', 'post-v1/index.md', markdown(`
      title: Version v1
      date: 2026-01-01
      versionGroup: post
      versionLabel: v1.0.0
      versionName: First
      versionOrder: 1
    `));
    await writeContent('blog', 'post-v2/index.md', markdown(`
      title: Version v2
      date: 2026-03-01
      versionGroup: post
      versionLabel: v2.0.0
      versionName: Second
      versionOrder: 2
    `));
    await writeContent('blog', 'standalone/index.md', markdown(`
      title: Standalone
      date: 2026-02-01
    `));

    const manifest = await loadAdminContentSourceManifest();
    const items = await loadAdminContentSourceIndex(manifest, 'blog');
    const byId = new Map(items.map((item) => [item.id, item]));

    expect(byId.get('post-v2')).toMatchObject({
      versionGroup: 'post',
      versionLabel: 'v2.0.0',
      versionName: 'Second',
      versionOrder: 2,
      versionGroupSize: 2,
      isLatestVersion: true,
      series: null,
      seriesIndex: null,
      seriesTotal: null
    });
    expect(byId.get('post-v1')).toMatchObject({
      versionGroup: 'post',
      versionLabel: 'v1.0.0',
      versionName: 'First',
      versionOrder: 1,
      versionGroupSize: 2,
      isLatestVersion: false
    });
    expect(byId.get('standalone')).toMatchObject({
      versionGroup: null,
      versionLabel: null,
      versionName: null,
      versionOrder: null,
      versionGroupSize: 1,
      isLatestVersion: true
    });
    expect(byId.get('post-v2')?.searchHaystack).toContain('post');
    expect(byId.get('post-v2')?.searchHaystack).toContain('v2.0.0');
    expect(byId.get('post-v2')?.projectSlug).toBeNull();
  });

  it('reads real series metadata and numbers members without version semantics', async () => {
    await writeContent('blog', 'pc-build-2/index.md', markdown(`
      title: 装机第二步
      date: 2026-01-05
      series: pc-build
      seriesName: 折腾主机
      seriesOrder: 2
    `));
    await writeContent('blog', 'pc-build-1/index.md', markdown(`
      title: 装机第一步
      date: 2026-02-05
      series: pc-build
      seriesName: 折腾主机
      seriesOrder: 1
      versionGroup: pc-build-post
    `));
    await writeContent('blog', 'pc-build-1-next/index.md', markdown(`
      title: 装机第一步（修订）
      date: 2026-03-05
      series: pc-build
      seriesName: 折腾主机
      seriesOrder: 1
      versionGroup: pc-build-post
      versionLabel: v2
      versionOrder: 2
    `));

    const manifest = await loadAdminContentSourceManifest();
    const items = await loadAdminContentSourceIndex(manifest, 'blog');
    const byId = new Map(items.map((item) => [item.id, item]));

    // 系列元数据与版本组元数据互不影响。
    expect(byId.get('pc-build-2')).toMatchObject({
      series: 'pc-build',
      seriesName: '折腾主机',
      seriesOrder: 2,
      seriesIndex: 2,
      seriesTotal: 2,
      versionGroup: null,
      isLatestVersion: true
    });
    // 同一版本组只算一篇系列成员，两个版本共享同一枚徽标。
    expect(byId.get('pc-build-1')).toMatchObject({
      series: 'pc-build',
      seriesOrder: 1,
      seriesIndex: 1,
      seriesTotal: 2,
      versionGroup: 'pc-build-post',
      isLatestVersion: false
    });
    expect(byId.get('pc-build-1-next')).toMatchObject({
      series: 'pc-build',
      seriesIndex: 1,
      seriesTotal: 2,
      versionGroup: 'pc-build-post',
      isLatestVersion: true
    });
    expect(byId.get('pc-build-2')?.searchHaystack).toContain('折腾主机');
  });

  it('reads projects stable frontmatter slug and marks latest project versions', async () => {
    await writeContent('projects', '2026-01-01-demo/index.md', markdown(`
      title: Demo
      subtitle: First cut
      date: 2026-01-01
      slug: demo
      versionLabel: v1.0.0
      versionName: 初版
      versionOrder: 1
    `));
    await writeContent('projects', 'demo/index.md', markdown(`
      title: Demo
      subtitle: Current
      date: 2026-03-01
      slug: demo
      versionLabel: v2.0.0
      versionName: 新版
      versionOrder: 2
    `));
    await writeContent('projects', 'single/index.md', markdown(`
      title: Single Project
      date: 2026-02-01
    `));

    const manifest = await loadAdminContentSourceManifest();
    const items = await loadAdminContentSourceIndex(manifest, 'projects');
    const byId = new Map(items.map((item) => [item.id, item]));

    // 公开项目路由排序：date 倒序，版本组最新版在前。
    expect(items.map((item) => item.id)).toEqual(['demo', 'single', '2026-01-01-demo']);

    expect(byId.get('demo')).toMatchObject({
      projectSlug: 'demo',
      versionLabel: 'v2.0.0',
      versionName: '新版',
      versionOrder: 2,
      versionGroupSize: 2,
      isLatestVersion: true
    });
    expect(byId.get('2026-01-01-demo')).toMatchObject({
      projectSlug: 'demo',
      versionLabel: 'v1.0.0',
      versionName: '初版',
      versionOrder: 1,
      versionGroupSize: 2,
      isLatestVersion: false
    });
    // 没有 frontmatter.slug 的项目回退 publicEntryId 作为稳定键，仍是单版本组。
    expect(byId.get('single')).toMatchObject({
      projectSlug: 'single',
      versionLabel: null,
      versionName: null,
      versionOrder: null,
      versionGroupSize: 1,
      isLatestVersion: true
    });
    expect(byId.get('demo')?.searchHaystack).toContain('demo');
    expect(byId.get('demo')?.searchHaystack).toContain('v2.0.0');
  });

  it('uses the published bits routing helper for draft exclusion and page boundaries', async () => {
    await writeContent('bits', 'draft-newest/index.md', markdown(`
      title: Draft
      date: 2026-06-01T00:00:00.000Z
      draft: true
    `));

    await Promise.all(
      Array.from({ length: 21 }, (_, index) => {
        const day = String(31 - index).padStart(2, '0');
        return writeContent('bits', `published-${String(index + 1).padStart(2, '0')}/index.md`, markdown(`
          title: Published ${index + 1}
          date: 2026-05-${day}T00:00:00.000Z
          draft: false
        `));
      })
    );

    const manifest = await loadAdminContentSourceManifest();
    const items = await loadAdminContentSourceIndex(manifest, 'bits');

    expect(items.find((item) => item.id === 'draft-newest')?.publicHref).toBeNull();
    expect(items.find((item) => item.id === 'published-01')?.publicHref).toBe('/bits/#bit-published-01');
    expect(items.find((item) => item.id === 'published-21')?.publicHref).toBe('/bits/#bit-published-21');
  });

  it('keeps malformed frontmatter and missing required fields as placeholder rows', async () => {
    await writeContent('blog', 'bad-yaml/index.md', '---\ntitle: [\n---\nBody');
    await writeContent('bits', 'missing-date/index.md', markdown('title: Missing date'));

    const manifest = await loadAdminContentSourceManifest();
    const blog = (await loadAdminContentSourceIndex(manifest, 'blog'))[0];
    const bit = (await loadAdminContentSourceIndex(manifest, 'bits'))[0];

    expect(blog?.id).toBe('bad-yaml');
    expect(blog?.title).toBe('bad-yaml');
    expect(blog?.sourceError).toContain('解析');
    expect(blog?.sourceError).not.toContain('blog.title');
    expect(blog?.sourceError).not.toContain('blog.date');
    expect(blog?.dateLabel).toBe('源文件异常');
    expect(bit?.id).toBe('missing-date');
    expect(bit?.sourceError).toContain('bits.date');
    expect(bit?.dateLabel).toBe('未设置日期');
    expect(bit?.publicHref).toBeNull();
  });

  it('derives body text only for body-augmented index calls', async () => {
    await writeContent('bits', 'untitled/index.md', markdown(`
      date: 2026-05-01T00:00:00.000Z
      draft: false
    `, 'Body-only marker for untitled bits.'));

    const manifest = await loadAdminContentSourceManifest();
    readFileMock.mockClear();
    const metadataOnly = (await loadAdminContentSourceIndex(manifest, 'bits'))[0];

    expect(readFileMock).not.toHaveBeenCalled();

    const withBody = (await loadAdminContentSourceIndexWithBody(manifest, 'bits'))[0];

    expect(metadataOnly?.title).toBe('untitled');
    expect(metadataOnly?.searchHaystack).not.toContain('body-only marker');
    expect('bodyDerived' in (metadataOnly ?? {})).toBe(false);
    expect(withBody?.title).toContain('Body-only marker');
    expect(withBody?.searchHaystack).toContain('body-only marker');
    expect(withBody?.bodyDerived.plainText).toBe('Body-only marker for untitled bits.');
    expect(deriveMarkdownTextMock).toHaveBeenCalledTimes(1);
    expect(readFileMock).toHaveBeenCalledTimes(1);
  });

  it('uses about body text only in the body-augmented fixed-page index', async () => {
    await writeContent('about', 'index.md', markdown('legacyField: ignored', 'Body-only about marker.'));

    const manifest = await loadAdminContentSourceManifest();
    const metadataOnly = (await loadAdminContentSourceIndex(manifest, 'about'))[0];
    const withBody = (await loadAdminContentSourceIndexWithBody(manifest, 'about'))[0];

    expect(metadataOnly?.searchHaystack).not.toContain('body-only about marker');
    expect(metadataOnly?.searchHaystack).not.toContain('legacyfield');
    expect(withBody?.bodyDerived.plainText).toBe('Body-only about marker.');
    expect(withBody?.searchHaystack).toContain('body-only about marker');
    expect(withBody?.searchHaystack).not.toContain('legacyfield');
  });

  it('treats the manifest as a page-request snapshot', async () => {
    await writeContent('blog', 'first/index.md', markdown('title: First\ndate: 2026-05-01'));
    const manifest = await loadAdminContentSourceManifest();
    await writeContent('blog', 'second/index.md', markdown('title: Second\ndate: 2026-05-02'));

    expect(getAdminContentSourceCounts(manifest).blog).toBe(1);
    expect(await loadAdminContentSourceIndex(manifest, 'blog')).toHaveLength(1);
    expect(getAdminContentSourceCounts(await loadAdminContentSourceManifest()).blog).toBe(2);
  });
});
