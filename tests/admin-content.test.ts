import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAdminContentListProjectSections,
  buildAdminContentListSections
} from '../src/lib/admin-console/content-series';

vi.mock('../src/lib/admin-console/content-source-index', () => ({
  getAdminContentSourceCounts: vi.fn(),
  loadAdminContentSourceIndex: vi.fn(),
  loadAdminContentSourceIndexWithBody: vi.fn(),
  loadAdminContentSourceManifest: vi.fn()
}));

const sourceIndexModule = await import('../src/lib/admin-console/content-source-index');
const contentRoutesModule = await import('../src/lib/admin-console/content-routes');

const {
  filterAdminContentItems,
  getAdminContentConsolePageData,
  getAdminContentFilterHref,
  getAdminContentFilterState,
  getAdminContentPublicFallbackLabel
} = await import('../src/lib/admin-console/content');

type AdminContentIndexItem = import('../src/lib/admin-console/content').AdminContentIndexItem;
type AdminContentCollectionKey = import('../src/lib/admin-console/content').AdminContentCollectionKey;
type AdminContentSourceCountMap = import('../src/lib/admin-console/content-source-index').AdminContentSourceCountMap;
type AdminContentSourceIndexItem = import('../src/lib/admin-console/content-source-index').AdminContentSourceIndexItem;
type AdminContentSourceIndexItemWithBody =
  import('../src/lib/admin-console/content-source-index').AdminContentSourceIndexItemWithBody;
type AdminContentSourceManifest = import('../src/lib/admin-console/content-source-index').AdminContentSourceManifest;

const mockedSourceIndex = vi.mocked(sourceIndexModule);
const { getAdminContentEntryListHref } = contentRoutesModule;

const COLLECTION_LABELS: Record<AdminContentCollectionKey, string> = {
  blog: '博客',
  projects: '项目',
  bits: '动态',
  devlog: '更新',
  about: '关于'
};

const defaultManifest: AdminContentSourceManifest = {
  blog: ['content/blog/blog-a/index.md', 'content/blog/blog-b/index.md'],
  projects: ['content/projects/project-a/index.md'],
  bits: ['content/bits/bits-a/index.md'],
  devlog: ['content/devlog/devlog-a/index.md'],
  about: ['content/about/index.md']
};

let sourceItemsByCollection: Record<AdminContentCollectionKey, AdminContentIndexItem[]>;
let bodyItemsByCollection: Record<AdminContentCollectionKey, AdminContentIndexItem[]>;
let sourceCounts: AdminContentSourceCountMap;

const createItem = (overrides: Partial<AdminContentIndexItem> = {}): AdminContentIndexItem => {
  const collection = overrides.collection ?? 'blog';
  return {
    collection,
    collectionLabel: COLLECTION_LABELS[collection],
    id: 'admin-console-guide',
    publicEntryId: 'admin-console-guide',
    title: 'Admin Console Guide',
    slug: 'admin-console-guide',
    relativePath: `content/${collection}/admin-console-guide/index.md`,
    publicHref: '/blog/admin-console-guide/',
    isDraft: false,
    archive: null,
    date: new Date('2026-04-01T00:00:00.000Z'),
    dateLabel: '2026-04-01',
    year: 2026,
    tags: ['admin'],
    project: null,
    projectSlug: null,
    versionGroup: null,
    versionLabel: null,
    versionName: null,
    versionOrder: null,
    versionGroupSize: 1,
    isLatestVersion: true,
    versionIndex: 1,
    series: null,
    seriesName: null,
    seriesOrder: null,
    seriesIndex: null,
    seriesTotal: null,
    searchHaystack: 'admin console guide admin admin-console-guide guide description',
    readonlyReason: null,
    sourceError: null,
    ...overrides
  };
};

const createDefaultItems = (): Record<AdminContentCollectionKey, AdminContentIndexItem[]> => ({
  blog: [createItem()],
  projects: [
    createItem({
      collection: 'projects',
      collectionLabel: '项目',
      id: 'project-a',
      publicEntryId: 'project-a',
      title: 'Project A',
      slug: 'project-a',
      projectSlug: 'project-a',
      relativePath: 'content/projects/project-a/index.md',
      publicHref: '/projects/#project-a',
      archive: null,
      date: new Date('2026-02-01T00:00:00.000Z'),
      dateLabel: '2026-02-01',
      tags: ['工程'],
      searchHaystack: 'project a project-a projects'
    })
  ],
  devlog: [
    createItem({
      collection: 'devlog',
      collectionLabel: '更新',
      id: 'devlog-a',
      publicEntryId: 'devlog-a',
      title: 'Devlog A',
      slug: 'devlog-a',
      relativePath: 'content/devlog/devlog-a/index.md',
      publicHref: '/devlog/#devlog-a',
      archive: null,
      date: new Date('2026-02-02T00:00:00.000Z'),
      dateLabel: '2026-02-02',
      tags: ['Whono', 'fix'],
      searchHaystack: 'devlog a devlog-a fix whono'
    })
  ],
  bits: [
    createItem({
      collection: 'bits',
      collectionLabel: '絮语',
      id: 'bits-2026-02-03-2230',
      publicEntryId: 'bits-2026-02-03-2230',
      title: 'Bits Note',
      slug: 'bits-2026-02-03-2230',
      relativePath: 'content/bits/bits-2026-02-03-2230/index.md',
      publicHref: '/bits/#bit-bits-2026-02-03-2230',
      archive: null,
      date: new Date('2026-02-03T14:30:00.000Z'),
      dateLabel: '2026-02-03',
      tags: ['bits'],
      searchHaystack: 'bits note bits-2026-02-03-2230 bits description'
    })
  ],
  about: [
    createItem({
      collection: 'about',
      collectionLabel: '关于',
      id: 'index',
      publicEntryId: 'index',
      title: '关于',
      slug: 'about',
      relativePath: 'content/about/index.md',
      publicHref: '/about/',
      archive: null,
      date: null,
      dateLabel: '固定单页',
      year: null,
      tags: [],
      searchHaystack: '关于 about index friends contact'
    })
  ]
});

const toSourceItem = (item: AdminContentIndexItem): AdminContentSourceIndexItem => {
  const { collectionLabel: _collectionLabel, tags, ...sourceItem } = item;
  return {
    ...sourceItem,
    tags: tags.slice()
  };
};

const toSourceItemWithBody = (item: AdminContentIndexItem): AdminContentSourceIndexItemWithBody => ({
  ...toSourceItem(item),
  bodyText: 'Body text',
  bodyDerived: {
    plainText: 'Body text',
    excerpt: 'Body text',
    text: 'body text'
  }
});

const setSourceItems = (
  items: Partial<Record<AdminContentCollectionKey, AdminContentIndexItem[]>>,
  bodyItems: Partial<Record<AdminContentCollectionKey, AdminContentIndexItem[]>> = {}
) => {
  const defaults = createDefaultItems();
  sourceItemsByCollection = {
    ...defaults,
    ...items
  };
  bodyItemsByCollection = {
    blog: sourceItemsByCollection.blog.map((item) => ({
      ...item,
      searchHaystack: `${item.searchHaystack} blog body text`
    })),
    projects: sourceItemsByCollection.projects.map((item) => ({
      ...item,
      searchHaystack: `${item.searchHaystack} projects body text`
    })),
    bits: sourceItemsByCollection.bits.map((item) => ({
      ...item,
      searchHaystack: `${item.searchHaystack} bits body text`
    })),
    devlog: sourceItemsByCollection.devlog.map((item) => ({
      ...item,
      searchHaystack: `${item.searchHaystack} devlog body text`
    })),
    about: sourceItemsByCollection.about.map((item) => ({
      ...item,
      searchHaystack: `${item.searchHaystack} about body text`
    })),
    ...bodyItems
  };
};

const setSourceCounts = (counts: Partial<AdminContentSourceCountMap> = {}) => {
  sourceCounts = {
    blog: 2,
    projects: 1,
    bits: 1,
    devlog: 1,
    about: 1,
    ...counts
  };
};

describe('admin-console/content', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setSourceItems({});
    setSourceCounts();
    mockedSourceIndex.loadAdminContentSourceManifest.mockResolvedValue(defaultManifest);
    mockedSourceIndex.getAdminContentSourceCounts.mockImplementation(() => sourceCounts);
    mockedSourceIndex.loadAdminContentSourceIndex.mockImplementation(async (_manifest, collection) =>
      sourceItemsByCollection[collection].map(toSourceItem)
    );
    mockedSourceIndex.loadAdminContentSourceIndexWithBody.mockImplementation(async (_manifest, collection) =>
      bodyItemsByCollection[collection].map(toSourceItemWithBody)
    );
  });

  it('normalizes content filter state from URL search params', () => {
    const state = getAdminContentFilterState(new URLSearchParams([
      ['q', '  Astro   Admin  '],
      ['collection', 'bits'],
      ['draft', 'draft'],
      ['tag', 'Astro Build'],
      ['year', '2026'],
      ['sort', 'title']
    ]));

    expect(state.query).toBe('Astro   Admin');
    expect(state.queryTokens).toEqual(['astro', 'admin']);
    expect(state.collection).toBe('bits');
    expect(state.draft).toBe('draft');
    expect(state.tag).toBe('astro-build');
    expect(state.year).toBe(2026);
    expect(state.sort).toBe('title');
    expect(state.entryId).toBe('');
    expect(state.page).toBe(1);
  });

  it('normalizes malformed page params to the first page', () => {
    expect(getAdminContentFilterState(new URLSearchParams([
      ['collection', 'blog'],
      ['page', '2']
    ])).page).toBe(2);
    expect(getAdminContentFilterState(new URLSearchParams([
      ['collection', 'blog'],
      ['page', '2abc']
    ])).page).toBe(1);
    expect(getAdminContentFilterState(new URLSearchParams([
      ['collection', 'blog'],
      ['page', '1.5']
    ])).page).toBe(1);
  });

  it('builds content list hrefs with source entryId query identity', () => {
    expect(getAdminContentEntryListHref('blog')).toBe('/admin/content/?collection=blog');
    expect(getAdminContentEntryListHref('blog', { entryId: 'drafts/my note.md' }))
      .toBe('/admin/content/?collection=blog&entryId=drafts%2Fmy+note.md');
  });

  it('filters content items by query, draft, tag and year', () => {
    const items = [
      createItem(),
      createItem({
        id: 'blog/draft',
        title: 'Draft Entry',
        slug: 'draft-entry',
        isDraft: true,
        tags: ['draft'],
        year: 2025,
        searchHaystack: 'draft entry draft-entry draft'
      }),
      createItem({
        collection: 'bits',
        collectionLabel: '絮语',
        id: 'bits/note',
        title: 'Bits Note',
        slug: 'bits-note',
        relativePath: 'content/bits/note/index.md',
        tags: ['bits'],
        searchHaystack: 'bits note bits-note bits'
      })
    ];

    const filtered = filterAdminContentItems(items, {
      collection: 'all',
      query: 'admin',
      queryTokens: ['admin'],
      draft: 'published',
      tag: 'admin',
      year: 2026,
      sort: 'recent',
      entryId: '',
      page: 1
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.id).toBe('admin-console-guide');
  });

  it('filters content items by collection scope before other filters', () => {
    const items = [
      createItem(),
      createItem({
        collection: 'bits',
        collectionLabel: '絮语',
        id: 'bits/note',
        title: 'Bits Note',
        slug: 'bits-note',
        relativePath: 'content/bits/note/index.md',
        tags: ['admin'],
        searchHaystack: 'bits note bits-note admin'
      })
    ];

    const filtered = filterAdminContentItems(items, {
      collection: 'bits',
      query: '',
      queryTokens: [],
      draft: 'all',
      tag: 'admin',
      year: null,
      sort: 'recent',
      entryId: '',
      page: 1
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.collection).toBe('bits');
  });

  it('loads source index data only for the selected collection scope', async () => {
    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog']
    ]));

    expect(mockedSourceIndex.loadAdminContentSourceManifest).toHaveBeenCalledTimes(1);
    expect(mockedSourceIndex.getAdminContentSourceCounts).toHaveBeenCalledWith(defaultManifest);
    expect(mockedSourceIndex.loadAdminContentSourceIndex).toHaveBeenCalledTimes(1);
    expect(mockedSourceIndex.loadAdminContentSourceIndex).toHaveBeenCalledWith(defaultManifest, 'blog');
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).not.toHaveBeenCalled();
    expect(pageData.totalCount).toBe(6);
    expect(pageData.mode).toBe('collection');
    expect(pageData.pagination).toEqual({
      page: 1,
      pageSize: 20,
      totalItems: 1,
      totalPages: 1,
      hasPrev: false,
      hasNext: false
    });
    expect(pageData.collectionOptions).toEqual([
      { value: 'all', label: '全部内容区', count: 6 },
      { value: 'blog', label: '文章', count: 2 },
      { value: 'projects', label: '项目', count: 1 },
      { value: 'bits', label: '动态', count: 1 },
      { value: 'devlog', label: '开发日志', count: 1 },
      { value: 'about', label: '关于页', count: 1 }
    ]);
    expect('tagOptions' in pageData).toBe(false);
    expect(pageData.sections).toHaveLength(1);
    expect(pageData.sections[0]?.collection).toBe('blog');
    expect(pageData.sections[0]?.totalCount).toBe(2);
  });

  it('keeps legacy URL tag filters compatible without exposing tag options', async () => {
    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog'],
      ['tag', 'Missing Tag']
    ]));

    expect(pageData.filterState.tag).toBe('missing-tag');
    expect(pageData.filteredCount).toBe(0);
    expect(pageData.hasActiveFilters).toBe(true);
    expect('tagOptions' in pageData).toBe(false);
  });

  it('loads body search text only when a scoped query is active', async () => {
    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog'],
      ['q', 'body']
    ]));

    expect(mockedSourceIndex.loadAdminContentSourceIndex).not.toHaveBeenCalled();
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).toHaveBeenCalledTimes(1);
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).toHaveBeenCalledWith(defaultManifest, 'blog');
    expect(pageData.filteredCount).toBe(1);
    expect(pageData.sections[0]?.items[0]?.id).toBe('admin-console-guide');
  });

  it('searches all collections in metadata mode without loading body search text', async () => {
    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'all'],
      ['q', 'admin'],
      ['draft', 'draft'],
      ['page', '2']
    ]));

    expect(pageData.mode).toBe('search');
    expect(pageData.filterState.query).toBe('admin');
    expect(pageData.filterState.draft).toBe('all');
    expect(pageData.filterState.page).toBe(1);
    expect(pageData.pagination).toBeNull();
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).not.toHaveBeenCalled();
    expect(mockedSourceIndex.loadAdminContentSourceIndex).toHaveBeenCalledTimes(5);
    expect(pageData.filteredCount).toBe(1);
    expect(pageData.sections.find((section) => section.collection === 'blog')?.items[0]?.id)
      .toBe('admin-console-guide');
  });

  it('keeps untitled bits out of body-derived all content search', async () => {
    const metadataItem = createItem({
      collection: 'bits',
      collectionLabel: '絮语',
      id: 'untitled-bit',
      publicEntryId: 'untitled-bit',
      title: 'untitled-bit',
      slug: 'untitled-bit',
      relativePath: 'content/bits/untitled-bit/index.md',
      publicHref: '/bits/#bit-untitled-bit',
      archive: null,
      tags: [],
      searchHaystack: 'untitled-bit'
    });
    const bodyItem = {
      ...metadataItem,
      searchHaystack: 'untitled-bit body-only-marker'
    };
    setSourceItems({ bits: [metadataItem] }, { bits: [bodyItem] });

    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['q', 'body-only-marker']
    ]));
    const bitsSection = pageData.sections.find((section) => section.collection === 'bits');

    expect(pageData.mode).toBe('search');
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).not.toHaveBeenCalled();
    expect(bitsSection?.items).toEqual([]);
  });

  it('loads untitled bits body text only for collection search', async () => {
    const metadataItem = createItem({
      collection: 'bits',
      collectionLabel: '絮语',
      id: 'untitled-bit',
      publicEntryId: 'untitled-bit',
      title: 'untitled-bit',
      slug: 'untitled-bit',
      relativePath: 'content/bits/untitled-bit/index.md',
      publicHref: '/bits/#bit-untitled-bit',
      archive: null,
      tags: [],
      searchHaystack: 'untitled-bit'
    });
    const bodyItem = {
      ...metadataItem,
      searchHaystack: 'untitled-bit body-only-marker'
    };
    setSourceItems({ bits: [metadataItem] }, { bits: [bodyItem] });

    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'bits'],
      ['q', 'body-only-marker']
    ]));

    expect(pageData.mode).toBe('collection');
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).toHaveBeenCalledTimes(1);
    expect(pageData.sections[0]?.items[0]?.id).toBe('untitled-bit');
  });

  it('uses entryId as an exact source identity without public slug fallback', async () => {
    setSourceItems({
      blog: [
        createItem({
          id: 'source file',
          publicEntryId: 'public-slug',
          relativePath: 'content/blog/source file/index.md'
        })
      ]
    });

    const matched = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog'],
      ['entryId', 'source file'],
      ['q', 'body']
    ]));
    const unmatched = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog'],
      ['entryId', 'public-slug']
    ]));

    expect(matched.mode).toBe('entry');
    expect(matched.filterState.entryId).toBe('source file');
    expect(matched.filterState.query).toBe('');
    expect(matched.sections[0]?.items[0]?.id).toBe('source file');
    expect(matched.pagination).toBeNull();
    expect(unmatched.filteredCount).toBe(0);
    expect(unmatched.sections[0]?.items).toEqual([]);
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).not.toHaveBeenCalled();
  });

  it('ignores legacy entry query params', async () => {
    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog'],
      ['entry', 'admin-console-guide']
    ]));

    expect(pageData.mode).toBe('collection');
    expect(pageData.filterState.entryId).toBe('');
    expect(pageData.filteredCount).toBe(1);
  });

  it('uses the source file path as the admin entry id when the public id is normalized', async () => {
    setSourceItems({
      blog: [
        createItem({
          id: 'admin-console-guide copy',
          publicEntryId: 'admin-console-guide-copy',
          relativePath: 'content/blog/admin-console-guide copy/index.md',
          publicHref: '/blog/admin-console-guide-copy/'
        })
      ]
    });

    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog']
    ]));
    const item = pageData.sections[0]?.items[0];

    expect(item?.id).toBe('admin-console-guide copy');
    expect(item?.publicEntryId).toBe('admin-console-guide-copy');
    expect(item?.relativePath).toBe('content/blog/admin-console-guide copy/index.md');
    expect(item?.publicHref).toBe('/blog/admin-console-guide-copy/');
  });

  it('paginates collection scope data in the page data layer', async () => {
    const entries = Array.from({ length: 25 }, (_, index) => createItem({
      id: `blog-${String(index + 1).padStart(2, '0')}`,
      publicEntryId: `blog-${String(index + 1).padStart(2, '0')}`,
      title: `blog ${index + 1}`
    }));
    setSourceItems({ blog: entries });
    setSourceCounts({ blog: 25, bits: 0, about: 0 });

    const secondPage = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog'],
      ['page', '2']
    ]));
    const overBoundPage = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog'],
      ['page', '99']
    ]));

    expect(secondPage.pagination).toEqual({
      page: 2,
      pageSize: 20,
      totalItems: 25,
      totalPages: 2,
      hasPrev: true,
      hasNext: false
    });
    expect(secondPage.sections[0]?.filteredCount).toBe(25);
    expect(secondPage.sections[0]?.items).toHaveLength(5);
    expect(overBoundPage.pagination?.page).toBe(2);
  });

  it('lists every overview entry without truncating a section', async () => {
    const entries = Array.from({ length: 10 }, (_, index) => createItem({
      id: `overview-${index + 1}`,
      publicEntryId: `overview-${index + 1}`
    }));
    setSourceItems({ blog: entries, bits: [], about: [] });
    setSourceCounts({ blog: 10, bits: 0, about: 0 });

    const pageData = await getAdminContentConsolePageData(new URLSearchParams());
    const BlogSection = pageData.sections.find((section) => section.collection === 'blog');

    expect(pageData.mode).toBe('overview');
    expect(pageData.pagination).toBeNull();
    expect(BlogSection?.filteredCount).toBe(10);
    expect(BlogSection?.items).toHaveLength(10);
  });

  it('renders all 14 overview blog entries: 9 standalone posts and 2 version groups with 5 versions', async () => {
    const standalone = Array.from({ length: 9 }, (_, index) => createItem({
      id: `standalone-${index + 1}`,
      publicEntryId: `standalone-${index + 1}`,
      title: `Standalone ${index + 1}`,
      date: new Date(`2026-07-0${9 - index}T00:00:00.000Z`)
    }));
    const seriesA = [1, 2, 3].map((versionOrder) => createItem({
      id: `series-a-v${versionOrder}`,
      publicEntryId: `series-a-v${versionOrder}`,
      title: `Series A: v${versionOrder}`,
      versionGroup: 'series-a',
      versionName: `v${versionOrder}`,
      versionOrder,
      versionGroupSize: 3,
      isLatestVersion: versionOrder === 3,
      date: new Date(`2026-06-0${versionOrder}T00:00:00.000Z`)
    }));
    const seriesB = [1, 2].map((versionOrder) => createItem({
      id: `series-b-v${versionOrder}`,
      publicEntryId: `series-b-v${versionOrder}`,
      title: `Series B: v${versionOrder}`,
      versionGroup: 'series-b',
      versionName: `v${versionOrder}`,
      versionOrder,
      versionGroupSize: 2,
      isLatestVersion: versionOrder === 2,
      date: new Date(`2026-05-0${versionOrder}T00:00:00.000Z`)
    }));
    // 源索引的生产契约是「已排好」（date 倒序 → versionOrder 倒序）；mock 必须按契约交付，
    // 否则断言到的是 mock 的声明顺序，而不是列表顺序的权威来源（manual 模式下不再二次重排）。
    setSourceItems({
      blog: [...standalone, ...seriesA.slice().reverse(), ...seriesB.slice().reverse()],
      bits: [],
      about: []
    });
    setSourceCounts({ blog: 14, bits: 0, about: 0 });

    const pageData = await getAdminContentConsolePageData(new URLSearchParams());
    const BlogSection = pageData.sections.find((section) => section.collection === 'blog');

    expect(pageData.mode).toBe('overview');
    expect(BlogSection?.filteredCount).toBe(14);
    expect(BlogSection?.items).toHaveLength(14);
    expect(BlogSection?.items.map((item) => item.id)).toEqual([
      'standalone-1',
      'standalone-2',
      'standalone-3',
      'standalone-4',
      'standalone-5',
      'standalone-6',
      'standalone-7',
      'standalone-8',
      'standalone-9',
      'series-a-v3',
      'series-a-v2',
      'series-a-v1',
      'series-b-v2',
      'series-b-v1'
    ]);

    const listSections = buildAdminContentListSections(BlogSection?.items ?? []);
    const standaloneSection = listSections.find((section) => section.kind === 'standalone');
    if (standaloneSection?.kind !== 'standalone') throw new Error('expected a standalone section');
    expect(standaloneSection.items).toHaveLength(9);
    const versionGroupSection = listSections.find((section) => section.kind === 'version-group');
    if (versionGroupSection?.kind !== 'version-group') throw new Error('expected a version group section');
    expect(versionGroupSection.label).toBe('版本组');
    expect(versionGroupSection.count).toBe(2);
    expect(versionGroupSection.groups.map((group) => [
      group.versionGroup,
      group.versionCount,
      group.items.map((item) => item.id)
    ])).toEqual([
      ['series-a', 3, ['series-a-v3', 'series-a-v2', 'series-a-v1']],
      ['series-b', 2, ['series-b-v2', 'series-b-v1']]
    ]);
  });

  it('renders all 10 devlog overview entries', async () => {
    const entries = Array.from({ length: 10 }, (_, index) => createItem({
      collection: 'devlog',
      collectionLabel: '更新',
      id: `devlog-${String(index + 1).padStart(2, '0')}`,
      publicEntryId: `devlog-${String(index + 1).padStart(2, '0')}`,
      title: `Devlog ${index + 1}`,
      relativePath: `content/devlog/devlog-${index + 1}/index.md`,
      publicHref: `/devlog/#devlog-${index + 1}`,
      date: new Date(`2026-03-${String(10 - index).padStart(2, '0')}T00:00:00.000Z`)
    }));
    setSourceItems({ devlog: entries, bits: [], about: [] });
    setSourceCounts({ blog: 0, devlog: 10, bits: 0, about: 0 });

    const pageData = await getAdminContentConsolePageData(new URLSearchParams());
    const DevlogSection = pageData.sections.find((section) => section.collection === 'devlog');

    expect(pageData.mode).toBe('overview');
    expect(DevlogSection?.filteredCount).toBe(10);
    expect(DevlogSection?.items).toHaveLength(10);
    expect(DevlogSection?.items.map((item) => item.id)).toEqual(entries.map((item) => item.id));
  });

  it('keeps a version group inside the same pagination window instead of splitting it across pages', async () => {
    const olderStandalone = Array.from({ length: 4 }, (_, index) => createItem({
      id: `older-${index + 1}`,
      publicEntryId: `older-${index + 1}`,
      title: `Older ${index + 1}`,
      date: new Date(`2026-04-${28 - index}T00:00:00.000Z`)
    }));
    const newerStandalone = Array.from({ length: 19 }, (_, index) => createItem({
      id: `newer-${String(index + 1).padStart(2, '0')}`,
      publicEntryId: `newer-${String(index + 1).padStart(2, '0')}`,
      title: `Newer ${index + 1}`,
      date: new Date(`2026-05-${String(19 - index).padStart(2, '0')}T00:00:00.000Z`)
    }));
    const versionGroupEntries = [
      createItem({
        id: 'page-series-v2',
        publicEntryId: 'page-series-v2',
        title: 'Page Version Group: 当前版本',
        versionGroup: 'page-series',
        versionName: '当前版本',
        versionOrder: 2,
        versionGroupSize: 2,
        isLatestVersion: true,
        date: new Date('2026-04-30T00:00:00.000Z')
      }),
      createItem({
        id: 'page-series-v1',
        publicEntryId: 'page-series-v1',
        title: 'Page Version Group: 初版',
        versionGroup: 'page-series',
        versionName: '初版',
        versionOrder: 1,
        versionGroupSize: 2,
        isLatestVersion: false,
        date: new Date('2026-04-29T00:00:00.000Z')
      })
    ];
    setSourceItems({ blog: [...newerStandalone, ...versionGroupEntries, ...olderStandalone] });
    setSourceCounts({ blog: 25, bits: 0, about: 0 });

    const firstPage = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog']
    ]));
    const secondPage = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'blog'],
      ['page', '2']
    ]));
    const firstPageItems = firstPage.sections[0]?.items ?? [];
    const secondPageItems = secondPage.sections[0]?.items ?? [];

    // 分页元信息保持不变；窗口内出现的 versionGroup 把跨页的另一个版本带回本页。
    expect(firstPage.pagination).toMatchObject({ page: 1, totalItems: 25, totalPages: 2 });
    expect(firstPageItems).toHaveLength(21);
    expect(firstPageItems.filter((item) => item.versionGroup === 'page-series').map((item) => item.id))
      .toEqual(['page-series-v2', 'page-series-v1']);

    const secondPageGroup = buildAdminContentListSections(secondPageItems)
      .find((section) => section.kind === 'version-group');
    if (secondPageGroup?.kind !== 'version-group') throw new Error('expected a version group section');
    expect(secondPageGroup.groups[0]?.items.map((item) => item.id))
      .toEqual(['page-series-v2', 'page-series-v1']);
  });

  it('lists every project version in the overview without truncating the projects section', async () => {
    const singleProjects = Array.from({ length: 6 }, (_, index) => createItem({
      collection: 'projects',
      collectionLabel: '项目',
      id: `single-project-${index + 1}`,
      publicEntryId: `single-project-${index + 1}`,
      title: `Single Project ${index + 1}`,
      slug: `single-project-${index + 1}`,
      projectSlug: `single-project-${index + 1}`,
      relativePath: `content/projects/single-project-${index + 1}/index.md`,
      publicHref: `/projects/#single-project-${index + 1}`,
      date: new Date(`2026-07-0${index + 1}T00:00:00.000Z`)
    }));
    const projectVersions = [
      createItem({
        collection: 'projects',
        collectionLabel: '项目',
        id: 'demo-v1',
        publicEntryId: 'demo-v1',
        title: 'Demo',
        slug: 'demo-v1',
        projectSlug: 'demo',
        relativePath: 'content/projects/demo-v1/index.md',
        publicHref: '/projects/#demo-v1',
        versionLabel: 'v1.0.0',
        versionOrder: 1,
        versionGroupSize: 2,
        isLatestVersion: false,
        date: new Date('2026-06-28T00:00:00.000Z')
      }),
      createItem({
        collection: 'projects',
        collectionLabel: '项目',
        id: 'demo',
        publicEntryId: 'demo',
        title: 'Demo',
        slug: 'demo',
        projectSlug: 'demo',
        relativePath: 'content/projects/demo/index.md',
        publicHref: '/projects/#demo',
        versionLabel: 'v2.0.0',
        versionOrder: 2,
        versionGroupSize: 2,
        isLatestVersion: true,
        date: new Date('2026-06-30T00:00:00.000Z')
      })
    ];
    const tail = [
      createItem({
        collection: 'projects',
        collectionLabel: '项目',
        id: 'between-project',
        publicEntryId: 'between-project',
        title: 'Between Project',
        slug: 'between-project',
        projectSlug: 'between-project',
        relativePath: 'content/projects/between-project/index.md',
        publicHref: '/projects/#between-project',
        date: new Date('2026-06-29T00:00:00.000Z')
      }),
      createItem({
        collection: 'projects',
        collectionLabel: '项目',
        id: 'tail-project',
        publicEntryId: 'tail-project',
        title: 'Tail Project',
        slug: 'tail-project',
        projectSlug: 'tail-project',
        relativePath: 'content/projects/tail-project/index.md',
        publicHref: '/projects/#tail-project',
        date: new Date('2026-06-27T00:00:00.000Z')
      })
    ];
    setSourceItems({ projects: [...singleProjects, ...projectVersions, ...tail], bits: [], about: [] });
    setSourceCounts({ blog: 0, projects: 10, bits: 0, about: 0 });

    const pageData = await getAdminContentConsolePageData(new URLSearchParams());
    const ProjectsSection = pageData.sections.find((section) => section.collection === 'projects');

    // 总览不再截断：10 份项目文档全部渲染，并按项目稳定 slug 归并。
    expect(ProjectsSection?.items).toHaveLength(10);
    const projectGroups = buildAdminContentListProjectSections(ProjectsSection?.items ?? []);
    expect(projectGroups).toHaveLength(1);
    expect(projectGroups[0]?.groups).toHaveLength(9);
    const demoGroup = projectGroups[0]?.groups.find((group) => group.projectSlug === 'demo');
    expect(demoGroup?.versionCount).toBe(2);
    expect(demoGroup?.items.map((item) => item.id)).toEqual(['demo', 'demo-v1']);
  });

  it('uses source-index public hrefs in the bits list without loading body index', async () => {
    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'bits']
    ]));

    expect(mockedSourceIndex.loadAdminContentSourceIndex).toHaveBeenCalledTimes(1);
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).not.toHaveBeenCalled();
    expect(pageData.sections[0]?.items[0]?.publicHref).toBe('/bits/#bit-bits-2026-02-03-2230');
  });

  it('preserves draft and published bits hrefs from the source index', async () => {
    const draftItem = createItem({
      collection: 'bits',
      collectionLabel: '絮语',
      id: 'draft',
      publicEntryId: 'draft',
      title: 'Draft Bits',
      slug: 'draft',
      relativePath: 'content/bits/draft/index.md',
      publicHref: null,
      isDraft: true,
      archive: null,
      searchHaystack: 'draft bits'
    });
    const publishedEntries = Array.from({ length: 20 }, (_, index) => {
      const id = `published-${String(index + 1).padStart(2, '0')}`;
      return createItem({
        collection: 'bits',
        collectionLabel: '絮语',
        id,
        publicEntryId: id,
        title: `Published ${index + 1}`,
        slug: id,
        relativePath: `content/bits/${id}/index.md`,
        publicHref: `/bits/#bit-${id}`,
        archive: null,
        searchHaystack: `published ${index + 1}`
      });
    });
    setSourceItems({ bits: [draftItem, ...publishedEntries] });
    setSourceCounts({ blog: 0, bits: 21, about: 0 });

    const firstPage = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'bits']
    ]));
    const secondPage = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'bits'],
      ['page', '2']
    ]));
    const draft = firstPage.sections[0]?.items.find((item) => item.id === 'draft');
    const lastPublishedItem = secondPage.sections[0]?.items.find((item) => item.id === 'published-20');

    expect(draft?.publicHref).toBeNull();
    expect(lastPublishedItem?.publicHref).toBe('/bits/#bit-published-20');
  });

  it('returns readable public fallback labels for non-public entries', () => {
    expect(getAdminContentPublicFallbackLabel(createItem({ isDraft: true, publicHref: null }))).toContain('draft');
    expect(
      getAdminContentPublicFallbackLabel(createItem({
        collection: 'about',
        collectionLabel: '关于',
        id: 'index',
        publicHref: null,
        relativePath: 'content/about/index.md'
      }))
    ).toContain('/about/');
    expect(
      getAdminContentPublicFallbackLabel(createItem({
        collection: 'bits',
        collectionLabel: '絮语',
        id: 'example',
        slug: 'bits-example',
        publicHref: null,
        relativePath: 'content/bits/example/index.md'
      }))
    ).toContain('bit-bits-example');
  });

  it('keeps fixed-page about scope out of article filters and pagination', async () => {
    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'about'],
      ['draft', 'draft'],
      ['tag', 'Admin'],
      ['year', '2026'],
      ['sort', 'title'],
      ['page', '3']
    ]));

    expect(pageData.mode).toBe('collection');
    expect(pageData.filterState).toMatchObject({
      collection: 'about',
      draft: 'all',
      tag: '',
      year: null,
      sort: 'manual',
      page: 1
    });
    expect(pageData.pagination).toBeNull();
    expect(pageData.sections).toHaveLength(1);
    expect(pageData.sections[0]?.collection).toBe('about');
    expect(pageData.sections[0]?.items[0]).toMatchObject({
      collection: 'about',
      title: '关于',
      publicHref: '/about/',
      readonlyReason: null
    });
  });

  it('drops article-only filter params when building fixed-page scope links', () => {
    const filterState = getAdminContentFilterState(new URLSearchParams([
      ['collection', 'blog'],
      ['q', 'about body'],
      ['draft', 'draft'],
      ['tag', 'Admin'],
      ['year', '2026'],
      ['sort', 'title'],
      ['page', '3']
    ]));

    expect(getAdminContentFilterHref(filterState, { collection: 'about' }))
      .toBe('/admin/content/?q=about+body&collection=about');
    expect(getAdminContentFilterHref(filterState, { collection: 'bits' }))
      .toBe('/admin/content/?q=about+body&collection=bits&draft=draft&sort=title&year=2026');
    expect(getAdminContentFilterHref(filterState, { collection: 'all' }))
      .toBe('/admin/content/?q=about+body');
  });

  it('loads about body search text through the fixed-page bodySearch capability', async () => {
    const pageData = await getAdminContentConsolePageData(new URLSearchParams([
      ['collection', 'about'],
      ['q', 'body']
    ]));

    expect(mockedSourceIndex.loadAdminContentSourceIndex).not.toHaveBeenCalled();
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).toHaveBeenCalledTimes(1);
    expect(mockedSourceIndex.loadAdminContentSourceIndexWithBody).toHaveBeenCalledWith(defaultManifest, 'about');
    expect(pageData.filteredCount).toBe(1);
    expect(pageData.sections[0]?.items[0]?.collection).toBe('about');
  });
});

describe('admin-console/content 内容系列层（seriesGroups）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setSourceItems({});
    setSourceCounts();
    mockedSourceIndex.loadAdminContentSourceManifest.mockResolvedValue(defaultManifest);
    mockedSourceIndex.getAdminContentSourceCounts.mockImplementation(() => sourceCounts);
    mockedSourceIndex.loadAdminContentSourceIndex.mockImplementation(async (_manifest, collection) =>
      sourceItemsByCollection[collection].map(toSourceItem)
    );
    mockedSourceIndex.loadAdminContentSourceIndexWithBody.mockImplementation(async (_manifest, collection) =>
      bodyItemsByCollection[collection].map(toSourceItemWithBody)
    );
  });

  const demoItem = (
    order: number,
    overrides: Partial<AdminContentIndexItem> = {}
  ): AdminContentIndexItem => createItem({
    id: `demo-${order}`,
    publicEntryId: `demo-${order}`,
    title: `Demo ${order}`,
    series: 'admin-ux-demo',
    seriesName: '后台体验演示',
    seriesOrder: order,
    orderKey: `slug:demo-${order}`,
    date: new Date(`2026-11-${String(19 + order)}T00:00:00.000Z`),
    dateLabel: `2026-11-${String(19 + order)}`,
    ...overrides
  });

  it('只聚合 blog 条目并按 seriesOrder 排序：独立文章不产生空系列，projects 不进入系列层', async () => {
    const projectWithSeries = createItem({
      collection: 'projects',
      collectionLabel: '项目',
      id: 'project-with-series',
      publicEntryId: 'project-with-series',
      projectSlug: 'project-with-series',
      series: 'admin-ux-demo',
      seriesName: '后台体验演示',
      seriesOrder: 1
    });
    setSourceItems({
      blog: [
        demoItem(3),
        demoItem(1),
        demoItem(4),
        demoItem(2),
        createItem({ id: 'plain', publicEntryId: 'plain', title: 'Plain', series: null, seriesOrder: null })
      ],
      projects: [projectWithSeries]
    });
    setSourceCounts({ blog: 5, projects: 1 });

    const blogPage = await getAdminContentConsolePageData(new URLSearchParams([['collection', 'blog']]));

    expect(blogPage.seriesGroups).toHaveLength(1);
    const [group] = blogPage.seriesGroups;
    expect(group).toMatchObject({ slug: 'admin-ux-demo', name: '后台体验演示', total: 4 });
    expect(group!.rows.map((row) => row.item.id)).toEqual(['demo-1', 'demo-2', 'demo-3', 'demo-4']);
    expect(group!.rows.map((row) => row.position)).toEqual([1, 2, 3, 4]);
    // 系列成员与列表里可见的条目是同一批对象，不会重复加载或另造一份。
    expect(group!.members.map((item) => item.id)).toEqual(['demo-1', 'demo-2', 'demo-3', 'demo-4']);

    const overview = await getAdminContentConsolePageData(new URLSearchParams());
    expect(overview.seriesGroups.map((entry) => entry.slug)).toEqual(['admin-ux-demo']);
    expect(overview.seriesGroups[0]!.rows.every((row) => row.item.collection === 'blog')).toBe(true);
  });

  it('空系列不出现；非 blog scope 的系列层恒为空', async () => {
    setSourceItems({
      blog: [createItem({ id: 'plain', publicEntryId: 'plain', series: null, seriesName: null, seriesOrder: null })]
    });

    const blogPage = await getAdminContentConsolePageData(new URLSearchParams([['collection', 'blog']]));
    const projectsPage = await getAdminContentConsolePageData(new URLSearchParams([['collection', 'projects']]));
    const overview = await getAdminContentConsolePageData(new URLSearchParams());

    expect(blogPage.seriesGroups).toEqual([]);
    expect(projectsPage.seriesGroups).toEqual([]);
    expect(overview.seriesGroups).toEqual([]);
  });

  it('同一版本组在系列里只占一行：代表条目取最新版，entryId 是 seriesOrder 的落点', async () => {
    const versionMembers = [1, 2].map((versionOrder) => createItem({
      id: `layout-v${versionOrder}`,
      publicEntryId: `layout-v${versionOrder}`,
      title: `Layout: v${versionOrder}`,
      versionGroup: 'layout',
      versionName: `v${versionOrder}`,
      versionOrder,
      versionGroupSize: 2,
      isLatestVersion: versionOrder === 2,
      orderKey: 'versionGroup:layout',
      series: 'theme-build-notes',
      seriesName: '主题搭建手记',
      seriesOrder: 20,
      date: new Date(`2026-10-0${versionOrder}T00:00:00.000Z`)
    }));
    setSourceItems({
      blog: [
        ...versionMembers,
        createItem({
          id: 'intro',
          publicEntryId: 'intro',
          title: 'Intro',
          orderKey: 'slug:intro',
          series: 'theme-build-notes',
          seriesName: '主题搭建手记',
          seriesOrder: 10,
          date: new Date('2026-10-03T00:00:00.000Z')
        })
      ]
    });
    setSourceCounts({ blog: 3 });

    const pageData = await getAdminContentConsolePageData(new URLSearchParams([['collection', 'blog']]));
    const [group] = pageData.seriesGroups;

    expect(group!.total).toBe(2);
    expect(group!.rows.map((row) => row.item.id)).toEqual(['intro', 'layout-v2']);
    expect(group!.rows.map((row) => row.key)).toEqual(['slug:intro', 'versionGroup:layout']);
    expect(group!.rows[1]!.entryId).toBe('layout-v2');
    // 列表里的两段语义不受影响：版本组段仍是 1 行组头 + 2 个版本行。
    const versionGroupSection = buildAdminContentListSections(
      pageData.sections.find((section) => section.collection === 'blog')?.items ?? []
    ).find((section) => section.kind === 'version-group');
    expect(versionGroupSection?.kind === 'version-group' && versionGroupSection.count).toBe(1);
  });

  it('筛选 / 搜索 / 排序 / 单系列视图中不叠加系列层（避免对可见子集重编号）', async () => {
    setSourceItems({ blog: [demoItem(1), demoItem(2)] });
    setSourceCounts({ blog: 2 });

    const narrowedParamSets = [
      [['collection', 'blog'], ['draft', 'draft']],
      [['collection', 'blog'], ['tag', 'admin']],
      [['collection', 'blog'], ['year', '2026']],
      [['q', 'demo']],
      [['collection', 'blog'], ['order', 'manual']],
      [['collection', 'blog'], ['series', 'admin-ux-demo']]
    ];

    for (const params of narrowedParamSets) {
      const pageData = await getAdminContentConsolePageData(new URLSearchParams(params));
      expect(pageData.seriesGroups).toEqual([]);
    }

    const unfiltered = await getAdminContentConsolePageData(new URLSearchParams([['collection', 'blog']]));
    expect(unfiltered.seriesGroups).toHaveLength(1);
  });

  it('系列成员不受分页窗口截断：翻页后仍给出整组成员，避免重编号撞上看不见的成员', async () => {
    const newerEntries = Array.from({ length: 22 }, (_, index) => createItem({
      id: `newer-${String(index + 1).padStart(2, '0')}`,
      publicEntryId: `newer-${String(index + 1).padStart(2, '0')}`,
      title: `Newer ${index + 1}`,
      date: new Date(2026, 5, 1 + index)
    }));
    const seriesEntries = [1, 2, 3].map((order) => createItem({
      id: `old-demo-${order}`,
      publicEntryId: `old-demo-${order}`,
      title: `Old demo ${order}`,
      orderKey: `slug:old-demo-${order}`,
      series: 'admin-ux-demo',
      seriesName: '后台体验演示',
      seriesOrder: order,
      date: new Date(`2026-01-0${order}T00:00:00.000Z`)
    }));
    setSourceItems({ blog: [...newerEntries, ...seriesEntries] });
    setSourceCounts({ blog: 25 });

    const pageData = await getAdminContentConsolePageData(new URLSearchParams([['collection', 'blog']]));

    expect(pageData.pagination?.totalPages).toBe(2);
    expect(pageData.sections[0]?.items).toHaveLength(20);
    expect(pageData.seriesGroups).toHaveLength(1);
    expect(pageData.seriesGroups[0]!.rows.map((row) => row.item.id))
      .toEqual(['old-demo-1', 'old-demo-2', 'old-demo-3']);
  });
});

/**
 * ac-2 / ac-3 / ac-5：列表顺序的权威来源。
 *
 * 背景（缺陷）：`content.ts` 的 `filterAdminContentItems` 在默认分支无条件按日期重排，
 * 把 `content-source-index` 已经算好的 `pinned → order → date` 整段丢弃；而 `sort` 的默认值
 * 恰好也是 `'recent'`、URL 又从不携带 `sort=recent`，导致「默认」与「显式选发布日期」不可区分。
 * 契约：`sort` 三态 `manual`（默认，消费源索引顺序）/ `recent`（URL 显式）/ `title`。
 */
describe('admin-console/content: 列表顺序权威（ac-2 / ac-3 / ac-5）', () => {
  /** 三个条目：日期序与「置顶序」刻意相反，任何一次静默重排都会被抓到。 */
  const createOrderFixture = () => [
    createItem({
      id: 'pinned-oldest',
      publicEntryId: 'pinned-oldest',
      title: 'Pinned Oldest',
      orderKey: 'slug:pinned-oldest',
      date: new Date('2026-01-01T00:00:00.000Z'),
      dateLabel: '2026-01-01'
    }),
    createItem({
      id: 'middle',
      publicEntryId: 'middle',
      title: 'Middle Entry',
      orderKey: 'slug:middle',
      date: new Date('2026-02-01T00:00:00.000Z'),
      dateLabel: '2026-02-01'
    }),
    createItem({
      id: 'newest',
      publicEntryId: 'newest',
      title: 'Newest Entry',
      orderKey: 'slug:newest',
      date: new Date('2026-03-01T00:00:00.000Z'),
      dateLabel: '2026-03-01'
    })
  ];

  const baseFilterState = (overrides: Record<string, unknown> = {}) => ({
    collection: 'blog' as const,
    query: '',
    queryTokens: [] as string[],
    draft: 'all' as const,
    tag: '',
    year: null as number | null,
    entryId: '',
    page: 1,
    ...overrides
  });

  it('sort 三态从 URL 归一：缺省 = manual，显式值原样保留，非法值回落 manual', () => {
    const stateOf = (params: [string, string][]) =>
      getAdminContentFilterState(new URLSearchParams([['collection', 'blog'], ...params]));

    // 修复前这里恒为 'recent'，「默认」与「显式选发布日期」不可区分。
    expect(stateOf([]).sort).toBe('manual');
    expect(stateOf([['sort', 'recent']]).sort).toBe('recent');
    expect(stateOf([['sort', 'title']]).sort).toBe('title');
    expect(stateOf([['sort', 'manual']]).sort).toBe('manual');
    expect(stateOf([['sort', 'bogus']]).sort).toBe('manual');
  });

  it('manual：消费源索引顺序，不按日期重排（置顶 / 手工序不再被丢弃）', () => {
    const items = createOrderFixture();

    const filtered = filterAdminContentItems(
      items,
      baseFilterState({ sort: 'manual' }) as unknown as Parameters<typeof filterAdminContentItems>[1]
    );

    expect(filtered.map((item) => item.id)).toEqual(['pinned-oldest', 'middle', 'newest']);
  });

  it('recent：显式选择才按发布日期新→旧重排（排序控件不再是哑的）', () => {
    const items = createOrderFixture();

    const filtered = filterAdminContentItems(
      items,
      baseFilterState({ sort: 'recent' }) as unknown as Parameters<typeof filterAdminContentItems>[1]
    );

    expect(filtered.map((item) => item.id)).toEqual(['newest', 'middle', 'pinned-oldest']);
  });

  it('普通列表 SSR 顺序消费 `_order.json`：默认 URL 首行 = 置顶条目，?sort=recent 首行 = 最新日期', async () => {
    setSourceItems({ blog: createOrderFixture() });
    setSourceCounts({ blog: 3 });

    const defaultPage = await getAdminContentConsolePageData(
      new URLSearchParams([['collection', 'blog']])
    );
    expect(defaultPage.filterState.sort).toBe('manual');
    expect(defaultPage.sections[0]?.items.map((item) => item.id))
      .toEqual(['pinned-oldest', 'middle', 'newest']);

    const recentPage = await getAdminContentConsolePageData(
      new URLSearchParams([['collection', 'blog'], ['sort', 'recent']])
    );
    expect(recentPage.filterState.sort).toBe('recent');
    expect(recentPage.sections[0]?.items.map((item) => item.id))
      .toEqual(['newest', 'middle', 'pinned-oldest']);
  });

  it('总览不把默认排序当「有筛选」，且 ?series= 之外的总览 URL 不吃 sort 参数', async () => {
    setSourceItems({ blog: createOrderFixture(), projects: [], bits: [], devlog: [], about: [] });
    setSourceCounts({ blog: 3, projects: 0, bits: 0, devlog: 0, about: 0 });

    const overview = await getAdminContentConsolePageData(new URLSearchParams());
    expect(overview.mode).toBe('overview');
    expect(overview.filterState.sort).toBe('manual');
    expect(overview.hasActiveFilters).toBe(false);

    // 具体集合视图恒开筛选面板（与排序无关），这里只锁「默认排序不等于用户改了筛选」这条语义。
    const scoped = await getAdminContentConsolePageData(new URLSearchParams([['collection', 'blog']]));
    expect(scoped.filterState.sort).toBe('manual');
    expect(scoped.hasActiveFilters).toBe(true);
    expect((await getAdminContentConsolePageData(
      new URLSearchParams([['collection', 'blog'], ['sort', 'recent']])
    )).filterState.sort).toBe('recent');
  });

  it('href 无条件写 sort（含 manual），三态可表达也可选回', () => {
    const manualState = getAdminContentFilterState(new URLSearchParams([['collection', 'blog']]));
    const recentState = getAdminContentFilterState(new URLSearchParams([
      ['collection', 'blog'],
      ['sort', 'recent']
    ]));

    // 默认态也要把 sort=manual 写进 URL：URL 与状态一一对应，才谈得上「选回默认」。
    expect(getAdminContentFilterHref(manualState)).toBe('/admin/content/?collection=blog&sort=manual');
    expect(getAdminContentFilterHref(recentState, { sort: 'manual' }))
      .toBe('/admin/content/?collection=blog&sort=manual');
    expect(getAdminContentFilterHref(manualState, { sort: 'recent' }))
      .toBe('/admin/content/?collection=blog&sort=recent');
    expect(getAdminContentFilterHref(manualState, { sort: 'title' }))
      .toBe('/admin/content/?collection=blog&sort=title');
    // 非文章集合（about）没有排序控件，绝不写 sort。
    expect(getAdminContentFilterHref(manualState, { collection: 'about' }))
      .toBe('/admin/content/?collection=about');
  });
});
