import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

vi.mock('astro:content', () => ({
  getCollection: vi.fn()
}));

import { getCollection } from 'astro:content';
import { applyContentOrder, parseContentOrderDoc, resolveContentOrderKey } from '../src/lib/content-order';
import { buildProjectGroups, type ProjectEntryLike } from '../src/lib/project-routing';
import {
  loadAdminContentSourceIndex,
  loadAdminContentSourceManifest
} from '../src/lib/admin-console/content-source-index';
import { getVisibleProjectDialogItems } from '../src/lib/content';

/**
 * ac-11：`content/projects/_order.json` 决定 `/projects/` 与后台顺序；
 * 缺失回退日期倒序；「恢复按日期排序」写空表即回退。
 */

const getCollectionMock = vi.mocked(getCollection);

type TestProjectEntry = ProjectEntryLike & {
  id: string;
  filePath?: string;
  body?: string;
  data: ProjectEntryLike['data'] & { title: string; date: Date; dateText: string };
};

const makeProjectEntry = (
  id: string,
  date: string,
  data: Partial<TestProjectEntry['data']> = {}
): TestProjectEntry => ({
  id,
  body: '',
  data: {
    title: data.slug ?? id,
    date: new Date(`${date}T00:00:00+08:00`),
    dateText: date,
    versions: [],
    ...data
  }
});

const projectAccessor = {
  key: (group: ReturnType<typeof buildProjectGroups>[number]) => group.orderKey,
  time: (group: ReturnType<typeof buildProjectGroups>[number]) => group.latest.entry.data.date.valueOf(),
  supportsPinned: false
};

const buildGroups = () => buildProjectGroups([
  makeProjectEntry('2026-01-01-theme-old', '2026-01-01', { slug: 'theme', title: '主题站' }),
  makeProjectEntry('2026-05-01-theme', '2026-05-01', { slug: 'theme', title: '主题站' }),
  makeProjectEntry('2026-03-01-font-tool', '2026-03-01', { slug: 'font-tool', title: '字体工具' }),
  makeProjectEntry('2026-02-01-notes', '2026-02-01', { title: '笔记' })
]);

describe('ac-11 项目顺序键与分组一致', () => {
  it('同一项目的多个版本共用一个键，且与 ProjectGroup.orderKey 同源', () => {
    const groups = buildGroups();
    const theme = groups.find((group) => group.slug === 'theme');

    expect(theme?.orderKey).toBe('slug:theme');
    expect(resolveContentOrderKey(makeProjectEntry('2026-05-01-theme', '2026-05-01', {
      slug: 'theme'
    }), 'projects')).toBe(theme?.orderKey);

    // 无稳定 slug 的项目回退 entryId（single: 前缀）
    expect(groups.find((group) => group.slug === null)?.orderKey).toBe('single:2026-02-01-notes');
  });
});

describe('ac-11 应用项目顺序（applyContentOrder）', () => {
  it('顺序表决定项目次序；同一项目仍聚成一组', () => {
    const doc = parseContentOrderDoc(JSON.stringify({
      schema: 1,
      order: ['slug:font-tool', 'single:2026-02-01-notes', 'slug:theme']
    }));

    const ordered = applyContentOrder(buildGroups(), doc, projectAccessor).ordered;

    expect(ordered.map((group) => group.orderKey)).toEqual([
      'slug:font-tool',
      'single:2026-02-01-notes',
      'slug:theme'
    ]);
    expect(ordered.find((group) => group.orderKey === 'slug:theme')?.versions.filter(
      (version) => version.hasDocument
    )).toHaveLength(2);
  });

  it('顺序表缺失 / 空表 = 现状（最新日期倒序）', () => {
    const defaultOrder = ['slug:theme', 'slug:font-tool', 'single:2026-02-01-notes'];

    expect(applyContentOrder(buildGroups(), null, projectAccessor).ordered
      .map((group) => group.orderKey)).toEqual(defaultOrder);

    // 「恢复按日期排序」写空表后的状态
    const resetDoc = parseContentOrderDoc(JSON.stringify({ schema: 1, order: [] }));
    expect(applyContentOrder(buildGroups(), resetDoc, projectAccessor).ordered
      .map((group) => group.orderKey)).toEqual(defaultOrder);
  });

  it('projects 文档里的 pinned 被忽略并进 issues', () => {
    const doc = parseContentOrderDoc(JSON.stringify({
      schema: 1,
      pinned: ['slug:font-tool'],
      order: []
    }));

    const result = applyContentOrder(buildGroups(), doc, projectAccessor);

    expect(result.pinned).toEqual([]);
    expect(result.issues.unsupportedPinned).toBe(true);
    expect(result.ordered.map((group) => group.orderKey)).toEqual([
      'slug:theme',
      'slug:font-tool',
      'single:2026-02-01-notes'
    ]);
  });
});

describe('ac-11 公开端 /projects/ 消费顺序表', () => {
  let tempRoot = '';

  const writeProjectFile = async (
    entryId: string,
    frontmatter: Record<string, string>
  ): Promise<string> => {
    const directory = path.join(tempRoot, 'content', 'projects', ...entryId.split('/'));
    await mkdir(directory, { recursive: true });
    const filePath = path.join(directory, 'index.md');
    const lines = Object.entries(frontmatter).map(([key, value]) => `${key}: ${value}`);
    await writeFile(filePath, ['---', ...lines, '---', '', 'body', ''].join('\n'), 'utf8');
    return filePath;
  };

  const writeOrderFile = async (payload: unknown): Promise<void> => {
    await mkdir(path.join(tempRoot, 'content', 'projects'), { recursive: true });
    await writeFile(
      path.join(tempRoot, 'content', 'projects', '_order.json'),
      JSON.stringify(payload),
      'utf8'
    );
  };

  const setupProjects = async (): Promise<TestProjectEntry[]> => {
    const specs: Array<[string, string, string]> = [
      ['theme', '2026-03-01', 'theme'],
      ['font-tool', '2026-02-01', 'font-tool'],
      ['notes', '2026-01-01', '']
    ];
    const entries: TestProjectEntry[] = [];
    for (const [entryId, date, slug] of specs) {
      const filePath = await writeProjectFile(entryId, {
        title: entryId,
        date,
        ...(slug ? { slug } : {})
      });
      entries.push({ ...makeProjectEntry(entryId, date, slug ? { slug } : {}), filePath });
    }
    getCollectionMock.mockResolvedValue(entries as never);
    return entries;
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-project-order-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    getCollectionMock.mockReset();
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    tempRoot = '';
  });

  it('`/projects/` 卡片顺序跟随 `_order.json`，扫描日期不变', async () => {
    await setupProjects();
    await writeOrderFile({ schema: 1, order: ['single:notes', 'slug:theme', 'slug:font-tool'] });

    const items = await getVisibleProjectDialogItems();
    expect(items.map((item) => item.group.orderKey)).toEqual([
      'single:notes',
      'slug:theme',
      'slug:font-tool'
    ]);
  });

  it('删除 `_order.json`（或写空表）回退日期倒序', async () => {
    await setupProjects();
    await writeOrderFile({ schema: 1, order: ['single:notes', 'slug:theme', 'slug:font-tool'] });
    await unlink(path.join(tempRoot, 'content', 'projects', '_order.json'));

    const items = await getVisibleProjectDialogItems();
    expect(items.map((item) => item.group.orderKey)).toEqual([
      'slug:theme',
      'slug:font-tool',
      'single:notes'
    ]);
  });
});

describe('ac-11 后台项目列表组序与公开端同源', () => {
  let tempRoot = '';

  const writeProjectFile = async (
    entryId: string,
    frontmatter: Record<string, string>
  ): Promise<void> => {
    const directory = path.join(tempRoot, 'content', 'projects', ...entryId.split('/'));
    await mkdir(directory, { recursive: true });
    const lines = Object.entries(frontmatter).map(([key, value]) => `${key}: ${value}`);
    await writeFile(
      path.join(directory, 'index.md'),
      ['---', ...lines, '---', '', 'body', ''].join('\n'),
      'utf8'
    );
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-project-admin-order-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    await Promise.all([
      writeProjectFile('theme', { title: '主题站', date: '2026-03-01', slug: 'theme' }),
      writeProjectFile('font-tool', { title: '字体工具', date: '2026-02-01', slug: 'font-tool' }),
      writeProjectFile('notes', { title: '笔记', date: '2026-01-01' }),
      writeProjectFile('theme-old', {
        title: '主题站',
        date: '2026-01-01',
        slug: 'theme',
        versionLabel: 'v1',
        versionOrder: '1'
      })
    ]);
    await mkdir(path.join(tempRoot, 'content', 'projects'), { recursive: true });
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    tempRoot = '';
  });

  it('没有顺序表时保持原有日期序（回归不变）', async () => {
    const manifest = await loadAdminContentSourceManifest();
    const items = await loadAdminContentSourceIndex(manifest, 'projects');

    expect(items.map((item) => item.id)).toEqual(['theme', 'font-tool', 'theme-old', 'notes']);
  });

  it('有顺序表时后台组序 = `/projects/` 组序，版本仍留在组内', async () => {
    await writeFile(
      path.join(tempRoot, 'content', 'projects', '_order.json'),
      JSON.stringify({ schema: 1, order: ['single:notes', 'slug:theme', 'slug:font-tool'] }),
      'utf8'
    );

    const manifest = await loadAdminContentSourceManifest();
    const items = await loadAdminContentSourceIndex(manifest, 'projects');

    expect(items.map((item) => item.id)).toEqual(['notes', 'theme', 'theme-old', 'font-tool']);
    expect(items.map((item) => item.orderKey)).toEqual([
      'single:notes',
      'slug:theme',
      'slug:theme',
      'slug:font-tool'
    ]);
  });
});
