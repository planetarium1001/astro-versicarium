import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ioAAAAASUVORK5CYII=',
  'base64'
);

const createJsonWriteRequest = (url: string, body: unknown) =>
  new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: new URL(url).origin
    },
    body: JSON.stringify(body)
  });

describe('admin media api', () => {
  let tempRoot = '';

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-media-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;

    const writeEntry = async (entryId: string, lines: string[]) => {
      const directory = path.join(tempRoot, 'content', 'blog', ...entryId.split('/'));
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, 'index.md'), lines.join('\n'), 'utf8');
    };

    await writeEntry('version-group/2026-01-01', [
      '---',
      'title: 版本组 v1',
      'versionGroup: alpha',
      'versionLabel: v1',
      'date: 2026-01-01',
      '---',
      '',
      '![封面](./images/cover.png)',
      '',
      '[说明](./files/note.pdf)',
      ''
    ]);
    await writeEntry('version-group/2026-02-01', [
      '---',
      'title: 版本组 v2',
      'versionGroup: alpha',
      'versionLabel: v2',
      'date: 2026-02-01',
      '---',
      '',
      '没有引用。',
      ''
    ]);

    await mkdir(path.join(tempRoot, 'content', 'blog', 'version-group', '2026-01-01', 'images'), { recursive: true });
    await mkdir(path.join(tempRoot, 'content', 'blog', 'version-group', '2026-01-01', 'files'), { recursive: true });
    await writeFile(path.join(tempRoot, 'content', 'blog', 'version-group', '2026-01-01', 'images', 'cover.png'), PNG_1X1);
    await writeFile(path.join(tempRoot, 'content', 'blog', 'version-group', '2026-01-01', 'files', 'note.pdf'), 'pdf');
    await writeFile(path.join(tempRoot, 'content', 'blog', 'version-group', '2026-01-01', 'files', 'old.txt'), 'orphan-ish');
    await writeFile(path.join(tempRoot, 'content', 'blog', 'gone.png'), PNG_1X1);
    // 集合根级 `_` 前缀文件是系统元数据（排序表等），不是媒体资源。
    await writeFile(
      path.join(tempRoot, 'content', 'blog', '_order.json'),
      JSON.stringify({ schema: 1, pinned: [], order: [] }),
      'utf8'
    );
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('lists images and attachments with versionGroup/version/entry tree and breadcrumb', async () => {
    const { GET } = await import('../src/pages/api/admin/media/list');
    const response = await GET({
      url: new URL('http://127.0.0.1:4321/api/admin/media/list?collection=blog&versionGroup=alpha&entry=version-group%2F2026-01-01&limit=50')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        path: 'content/blog/version-group/2026-01-01/images/cover.png',
        kind: 'image',
        versionGroup: 'alpha',
        version: 'version-group/2026-01-01',
        versionLabel: 'v1',
        entryId: 'version-group/2026-01-01',
        directory: 'images',
        referenceCount: 1,
        referenceStatus: 'referenced'
      }),
      expect.objectContaining({
        path: 'content/blog/version-group/2026-01-01/files/note.pdf',
        kind: 'file',
        directory: 'files',
        referenceCount: 1,
        referenceStatus: 'referenced'
      }),
      expect.objectContaining({
        path: 'content/blog/version-group/2026-01-01/files/old.txt',
        referenceStatus: 'unreferenced'
      })
    ]));
    expect(payload.result.items.some((item: { path: string }) => item.path.includes('2026-02-01'))).toBe(false);

    const collectionNode = payload.result.tree[0];
    expect(collectionNode).toEqual(expect.objectContaining({ kind: 'collection', collection: 'blog', label: '文章' }));
    const versionGroupNode = collectionNode.children.find(
      (node: { versionGroup: string }) => node.versionGroup === 'alpha'
    );
    expect(versionGroupNode).toEqual(expect.objectContaining({ kind: 'versionGroup', versionGroup: 'alpha' }));
    const versionNode = versionGroupNode.children.find(
      (node: { version: string }) => node.version === 'version-group/2026-01-01'
    );
    expect(versionNode).toEqual(expect.objectContaining({ kind: 'version', label: 'v1' }));
    expect(versionNode.children.map((node: { directory: string }) => node.directory)).toEqual(['files', 'images']);

    expect(payload.result.breadcrumb.map((crumb: { label: string }) => crumb.label)).toEqual([
      '全部媒体',
      '文章',
      'alpha',
      'v1'
    ]);
    expect(payload.result.options.versionGroups).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'alpha', label: 'alpha', collection: 'blog' })
    ]));
    expect(payload.result.options.versions).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'version-group/2026-01-01', label: 'v1' })
    ]));
    expect(payload.result.options.directories).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'images', label: 'images' })
    ]));
  });

  it('hides collection-root system metadata from list, tree and counts', async () => {
    const { GET } = await import('../src/pages/api/admin/media/list');
    const list = async (query: string) => {
      const response = await GET({
        url: new URL(`http://127.0.0.1:4321/api/admin/media/list?${query}`)
      } as never);
      return JSON.parse(await response.text());
    };

    const payload = await list('collection=blog&limit=50');
    const paths = payload.result.items.map((item: { path: string }) => item.path);
    expect(paths).not.toContain('content/blog/_order.json');
    expect(paths).toEqual(expect.arrayContaining([
      'content/blog/gone.png',
      'content/blog/version-group/2026-01-01/images/cover.png'
    ]));

    // 计数与树同步：根级系统文件不再被算成「附件 / 孤儿 / 未归属」。
    expect(payload.result.totalCount).toBe(4);
    expect(payload.result.typeOptions).toEqual([
      { value: 'all', label: '全部类型', count: 4 },
      { value: 'image', label: '图片', count: 2 },
      { value: 'file', label: '附件', count: 2 }
    ]);
    expect(payload.result.referenceOptions).toEqual([
      { value: 'all', label: '全部引用状态', count: 4 },
      { value: 'referenced', label: '已引用', count: 2 },
      { value: 'unreferenced', label: '未引用', count: 1 },
      { value: 'orphan', label: '孤儿', count: 1 }
    ]);
    const collectionNode = payload.result.tree.find(
      (node: { collection: string }) => node.collection === 'blog'
    );
    expect(collectionNode).toEqual(expect.objectContaining({ count: 4, fileCount: 2, orphanCount: 1 }));
    const unassignedNode = collectionNode.children.find(
      (node: { kind: string; label: string }) => node.kind === 'version' && node.label === '未归属资源'
    );
    expect(unassignedNode).toEqual(expect.objectContaining({ count: 1, orphanCount: 1 }));

    const filePayload = await list('collection=blog&type=file');
    expect(filePayload.result.items.map((item: { path: string }) => item.path)).not.toContain(
      'content/blog/_order.json'
    );
  });

  it('still reads the legacy ?series= query as the version group filter', async () => {
    const { GET } = await import('../src/pages/api/admin/media/list');
    const list = async (query: string) => {
      const response = await GET({
        url: new URL(`http://127.0.0.1:4321/api/admin/media/list?${query}`)
      } as never);
      return JSON.parse(await response.text());
    };

    // 改名前媒体库把「版本组」叫 series，旧深链不能打开空列表。
    const legacy = await list('collection=blog&series=alpha&limit=50');
    expect(legacy.result.filters.versionGroup).toBe('alpha');
    expect(legacy.result.filters).not.toHaveProperty('series');
    expect(legacy.result.items.every(
      (item: { versionGroup: string }) => item.versionGroup === 'alpha'
    )).toBe(true);
    expect(legacy.result.breadcrumb.map((crumb: { label: string }) => crumb.label)).toEqual([
      '全部媒体',
      '文章',
      'alpha'
    ]);

    // 新旧键同时出现时以新键为准，避免地址栏里的历史参数盖掉新链接。
    const both = await list('collection=blog&versionGroup=none&series=alpha&limit=50');
    expect(both.result.filters.versionGroup).toBe('none');
    expect(both.result.totalCount).toBe(0);
  });

  it('keeps entries without a version group as a single tree level above their directories', async () => {
    const entryDirectory = path.join(tempRoot, 'content', 'blog', 'plain-entry');
    await mkdir(path.join(entryDirectory, 'images'), { recursive: true });
    await mkdir(path.join(entryDirectory, 'files'), { recursive: true });
    await writeFile(path.join(entryDirectory, 'index.md'), [
      '---',
      'title: 普通条目',
      'date: 2026-03-01',
      '---',
      '',
      '没有版本组。',
      ''
    ].join('\n'), 'utf8');
    await writeFile(path.join(entryDirectory, 'images', 'a.png'), PNG_1X1);
    await writeFile(path.join(entryDirectory, 'files', 'b.txt'), 'text');

    const { GET } = await import('../src/pages/api/admin/media/list');
    const response = await GET({
      url: new URL('http://127.0.0.1:4321/api/admin/media/list?collection=blog&limit=50')
    } as never);
    const payload = JSON.parse(await response.text());

    const collectionNode = payload.result.tree[0];
    expect(
      collectionNode.children.some((node: { kind: string }) => node.kind === 'versionGroup')
    ).toBe(true);
    const entryNode = collectionNode.children.find(
      (node: { kind: string; label: string }) => node.kind === 'version' && node.label === '普通条目'
    );
    expect(entryNode).toEqual(expect.objectContaining({
      kind: 'version',
      entryId: 'plain-entry',
      versionGroup: ''
    }));
    expect(entryNode.children.map((node: { directory: string }) => node.directory)).toEqual(['files', 'images']);

    const breadcrumbResponse = await GET({
      url: new URL('http://127.0.0.1:4321/api/admin/media/list?collection=blog&entry=plain-entry&limit=50')
    } as never);
    const breadcrumbPayload = JSON.parse(await breadcrumbResponse.text());
    expect(breadcrumbPayload.result.breadcrumb.map((crumb: { label: string }) => crumb.label)).toEqual([
      '全部媒体',
      '文章',
      '普通条目'
    ]);
  });

  it('groups _shared assets into a collection-level shared node', async () => {
    await mkdir(path.join(tempRoot, 'content', 'blog', '_shared', 'icons'), { recursive: true });
    await writeFile(path.join(tempRoot, 'content', 'blog', '_shared', 'whono-mark.webp'), PNG_1X1);
    await writeFile(path.join(tempRoot, 'content', 'blog', '_shared', 'icons', 'mark.svg'), '<svg />');
    await mkdir(path.join(tempRoot, 'public', 'images', 'blog', '_shared'), { recursive: true });
    await writeFile(path.join(tempRoot, 'public', 'images', 'blog', '_shared', 'public-mark.webp'), PNG_1X1);

    const { GET } = await import('../src/pages/api/admin/media/list');
    const list = async (query: string) => {
      const response = await GET({
        url: new URL(`http://127.0.0.1:4321/api/admin/media/list?${query}`)
      } as never);
      return JSON.parse(await response.text());
    };

    const payload = await list('collection=blog&limit=50');
    const collectionNode = payload.result.tree.find(
      (node: { collection: string }) => node.collection === 'blog'
    );
    const sharedNode = collectionNode.children.find(
      (node: { kind: string }) => node.kind === 'shared'
    );
    const unassignedNode = collectionNode.children.find(
      (node: { kind: string; label: string }) => node.kind === 'version' && node.label === '未归属资源'
    );

    expect(sharedNode).toEqual(expect.objectContaining({
      kind: 'shared',
      label: '共享资源',
      entryId: '_shared',
      versionGroup: '',
      version: ''
    }));
    expect(unassignedNode).toBeTruthy();
    expect(collectionNode.children.indexOf(sharedNode)).toBeLessThan(
      collectionNode.children.indexOf(unassignedNode)
    );
    expect(sharedNode.children.map((node: { directory: string }) => node.directory))
      .toEqual(['', 'icons']);
    expect(sharedNode.children.every(
      (node: { directory: string }) => !node.directory.includes('_shared')
    )).toBe(true);

    expect(payload.result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        path: 'content/blog/_shared/whono-mark.webp',
        entryId: '_shared',
        entryLabel: '共享资源',
        entryExists: true,
        hasVersionGroup: false,
        version: '_shared',
        versionLabel: '共享资源',
        directory: ''
      }),
      expect.objectContaining({
        path: 'content/blog/_shared/icons/mark.svg',
        entryId: '_shared',
        directory: 'icons'
      }),
      expect.objectContaining({
        path: 'public/images/blog/_shared/public-mark.webp',
        origin: 'public',
        entryId: '_shared',
        entryLabel: '共享资源',
        directory: ''
      })
    ]));
    expect(payload.result.items.some(
      (item: { directory: string }) => item.directory === '_shared'
    )).toBe(false);

    const sharedPayload = await list('collection=blog&entry=_shared&limit=50');
    expect(sharedPayload.result.items.every(
      (item: { entryId: string }) => item.entryId === '_shared'
    )).toBe(true);
    expect(sharedPayload.result.breadcrumb.map((crumb: { label: string }) => crumb.label))
      .toEqual(['全部媒体', '文章', '共享资源']);

    const directoryPayload = await list('collection=blog&entry=_shared&dir=icons&limit=50');
    expect(directoryPayload.result.breadcrumb.map((crumb: { label: string }) => crumb.label))
      .toEqual(['全部媒体', '文章', '共享资源', 'icons']);

    expect(payload.result.options.versions).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: '_shared', label: '共享资源' })
    ]));
    expect(payload.result.options.directories.map(
      (option: { value: string }) => option.value
    )).not.toContain('_shared');
  });

  it('filters by reference status, type and modified time', async () => {
    const { GET } = await import('../src/pages/api/admin/media/list');
    const list = async (query: string) => {
      const response = await GET({
        url: new URL(`http://127.0.0.1:4321/api/admin/media/list?${query}`)
      } as never);
      return JSON.parse(await response.text());
    };

    const orphanPayload = await list('collection=blog&ref=orphan');
    expect(orphanPayload.result.items.map((item: { path: string }) => item.path)).toEqual([
      'content/blog/gone.png'
    ]);
    expect(orphanPayload.result.items[0]).toEqual(expect.objectContaining({
      referenceStatus: 'orphan',
      entryExists: false
    }));

    const filePayload = await list('collection=blog&type=file');
    expect(filePayload.result.items.every((item: { kind: string }) => item.kind === 'file')).toBe(true);

    const versionLabelPayload = await list('collection=blog&version=v1');
    expect(versionLabelPayload.result.items.every(
      (item: { version: string }) => item.version === 'version-group/2026-01-01'
    )).toBe(true);

    const imagePath = path.join(tempRoot, 'content', 'blog', 'version-group', '2026-01-01', 'images', 'cover.png');
    const oldTime = new Date('2025-01-01T00:00:00.000Z');
    const newTime = new Date('2026-06-01T00:00:00.000Z');
    await utimes(imagePath, oldTime, oldTime);
    const fromPayload = await list('collection=blog&from=2026-01-01');
    expect(fromPayload.result.items.some((item: { path: string }) => item.path.endsWith('cover.png'))).toBe(false);
    await utimes(imagePath, newTime, newTime);
    const toPayload = await list('collection=blog&to=2025-12-31');
    expect(toPayload.result.items.some((item: { path: string }) => item.path.endsWith('cover.png'))).toBe(false);
  });

  it('renames and moves assets in batch while rewriting content references', async () => {
    const { POST } = await import('../src/pages/api/admin/media/batch');
    const url = 'http://127.0.0.1:4321/api/admin/media/batch';

    const renameResponse = await POST({
      request: createJsonWriteRequest(url, {
        action: 'rename',
        items: [{ path: 'content/blog/version-group/2026-01-01/files/note.pdf', name: '说明.pdf' }]
      }),
      url: new URL(url)
    } as never);
    expect(renameResponse.status).toBe(200);
    const renamePayload = JSON.parse(await renameResponse.text());
    expect(renamePayload.ok).toBe(true);
    expect(renamePayload.result.results[0]).toEqual(expect.objectContaining({
      ok: true,
      to: 'content/blog/version-group/2026-01-01/files/说明.pdf'
    }));
    const source = await readFile(
      path.join(tempRoot, 'content', 'blog', 'version-group', '2026-01-01', 'index.md'),
      'utf8'
    );
    expect(source).toContain('./files/说明.pdf');

    const moveResponse = await POST({
      request: createJsonWriteRequest(url, {
        action: 'move',
        items: [{
          path: 'content/blog/version-group/2026-01-01/images/cover.png',
          to: 'content/blog/version-group/2026-01-01/files'
        }]
      }),
      url: new URL(url)
    } as never);
    const movePayload = JSON.parse(await moveResponse.text());
    expect(movePayload.ok).toBe(true);
    expect(movePayload.result.results[0].to).toBe('content/blog/version-group/2026-01-01/files/cover.png');
    expect(await readFile(
      path.join(tempRoot, 'content', 'blog', 'version-group', '2026-01-01', 'index.md'),
      'utf8'
    )).toContain('./files/cover.png');
  });

  it('rejects paths outside content/ and public/images/ without touching files', async () => {
    const { POST } = await import('../src/pages/api/admin/media/batch');
    const url = 'http://127.0.0.1:4321/api/admin/media/batch';
    const response = await POST({
      request: createJsonWriteRequest(url, {
        action: 'delete',
        items: [{ path: 'public/author/avatar.png' }, { path: 'content/../secret.txt' }]
      }),
      url: new URL(url)
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.result.failedCount).toBe(2);
    expect(payload.result.results.every((result: { error?: string }) => typeof result.error === 'string')).toBe(true);
  });

  it('deletes selected files and reports partial failures', async () => {
    const { POST } = await import('../src/pages/api/admin/media/batch');
    const url = 'http://127.0.0.1:4321/api/admin/media/batch';
    const response = await POST({
      request: createJsonWriteRequest(url, {
        action: 'delete',
        items: [
          { path: 'content/blog/version-group/2026-01-01/files/old.txt' },
          { path: 'content/blog/version-group/2026-01-01/files/missing.txt' }
        ]
      }),
      url: new URL(url)
    } as never);
    const payload = JSON.parse(await response.text());

    expect(payload.ok).toBe(false);
    expect(payload.result.okCount).toBe(1);
    expect(payload.result.failedCount).toBe(1);
    await expect(
      readFile(path.join(tempRoot, 'content', 'blog', 'version-group', '2026-01-01', 'files', 'old.txt'))
    ).rejects.toThrow();
  });
});
