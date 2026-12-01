import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { AdminMediaBatchError, normalizeAdminMediaPath } from '../src/lib/admin-console/media-batch';
import {
  isSystemMetadataFileName,
  isSystemMetadataMediaPath
} from '../src/lib/admin-console/media-index/types';

/**
 * RESOURCE-A（ac-9）：集合根目录的 `_` 前缀文件是内容机制的系统元数据
 * （`_order.json`、已下线的 `_series-order.json` 等），不是作者管理的资源。
 *
 * 行为契约：
 * - 扫描层（`loadAssets`）排除集合根级 `_` 文件 → 列表/树/计数/筛选项一致；
 * - 只排除「集合根级」：`_shared/`、条目内 `*.json`、根级真实孤儿（gone.png）必须保留；
 * - 写盘层（`normalizeAdminMediaPath`）拒绝系统元数据，封住「列表藏起来但接口还能删」的路径；
 * - 本轮不做 `_` 前缀目录递归（`_drafts/` 仍在列表中，等用户批准 R2）。
 */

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

const writeEntry = async (root: string, entryId: string, lines: string[]) => {
  const directory = path.join(root, ...entryId.split('/'));
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'index.md'), lines.join('\n'), 'utf8');
  return directory;
};

const writeFileAt = async (root: string, relativePath: string, content: string | Buffer) => {
  const absolutePath = path.join(root, ...relativePath.split('/'));
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, content);
  return absolutePath;
};

const listMedia = async (query = '') => {
  const { GET } = await import('../src/pages/api/admin/media/list');
  const response = await GET({
    url: new URL(`http://127.0.0.1:4321/api/admin/media/list${query ? `?${query}` : ''}`)
  } as never);
  return JSON.parse(await response.text());
};

describe('admin media system metadata files', () => {
  let tempRoot = '';

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-media-system-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;

    // 系统元数据：集合根级 `_` 前缀文件（当前主题只写 _order.json；_series-order.json 是 0.2.1 遗留）。
    await writeFileAt(tempRoot, 'content/blog/_order.json', JSON.stringify({ schema: 1, pinned: [], order: [] }));
    await writeFileAt(tempRoot, 'content/blog/_series-order.json', JSON.stringify({ schema: 1, order: [] }));
    // 只有一个系统文件的集合：过滤后整个集合节点应当消失。
    await writeFileAt(tempRoot, 'content/projects/_order.json', JSON.stringify({ schema: 1, order: [] }));

    // 必须保留的资源：根级真实孤儿、条目资源、条目内 json、共享资源。
    await writeFileAt(tempRoot, 'content/blog/gone.png', PNG_1X1);
    await writeFileAt(tempRoot, 'content/blog/orphan.json', '{"legacy":true}');
    await writeEntry(tempRoot, 'content/blog/demo', [
      '---',
      'title: Demo',
      'date: 2026-01-01',
      '---',
      '',
      '![a](./images/a.png)',
      ''
    ]);
    await writeFileAt(tempRoot, 'content/blog/demo/images/a.png', PNG_1X1);
    await writeFileAt(tempRoot, 'content/blog/demo/files/report.json', '{"ok":true}');
    await writeFileAt(tempRoot, 'content/blog/_shared/files/doc.pdf', 'pdf');
    // R1 不递归 `_` 前缀目录：_drafts 下的文件仍在列表里（待用户裁决 R2）。
    await writeFileAt(tempRoot, 'content/blog/_drafts/images/d.png', PNG_1X1);
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('excludes collection-root `_` files from the media list and keeps real resources', async () => {
    const payload = await listMedia();
    expect(payload.ok).toBe(true);
    const paths = payload.result.items.map((item: { path: string }) => item.path);

    expect(paths).not.toContain('content/blog/_order.json');
    expect(paths).not.toContain('content/blog/_series-order.json');
    expect(paths).not.toContain('content/projects/_order.json');

    expect(paths).toEqual(expect.arrayContaining([
      'content/blog/_shared/files/doc.pdf',
      'content/blog/gone.png',
      'content/blog/demo/images/a.png',
      'content/blog/demo/files/report.json',
      'content/blog/_drafts/images/d.png',
      'content/blog/orphan.json'
    ]));
    expect(payload.result.totalCount).toBe(6);
  });

  it('keeps tree, type and reference counts consistent with the filtered items', async () => {
    const payload = await listMedia();
    const result = payload.result;

    expect(result.typeOptions).toEqual([
      { value: 'all', label: '全部类型', count: 6 },
      { value: 'image', label: '图片', count: 3 },
      { value: 'file', label: '附件', count: 3 }
    ]);
    expect(result.referenceOptions).toEqual([
      { value: 'all', label: '全部引用状态', count: 6 },
      { value: 'referenced', label: '已引用', count: 1 },
      { value: 'unreferenced', label: '未引用', count: 2 },
      { value: 'orphan', label: '孤儿', count: 3 }
    ]);

    const blogNode = result.tree.find((node: { collection: string }) => node.collection === 'blog');
    expect(blogNode).toEqual(expect.objectContaining({
      kind: 'collection',
      collection: 'blog',
      count: 6,
      imageCount: 3,
      fileCount: 3,
      orphanCount: 3
    }));
    // 只有一个 _order.json 的 projects 集合过滤后没有资源，不应再出现在树里。
    expect(result.tree.some((node: { collection: string }) => node.collection === 'projects')).toBe(false);

    // 「未归属资源」只剩真实孤儿（根级 gone.png + _drafts 目录），不再混入 _order.json。
    const unassignedNode = blogNode.children.find(
      (node: { kind: string; label: string }) => node.kind === 'version' && node.label === '未归属资源'
    );
    expect(unassignedNode).toEqual(expect.objectContaining({ count: 3, orphanCount: 3 }));

    // 附件筛选不应再返回系统文件。
    const filePayload = await listMedia('type=file');
    expect(filePayload.result.items.map((item: { path: string }) => item.path).sort()).toEqual([
      'content/blog/_shared/files/doc.pdf',
      'content/blog/demo/files/report.json',
      'content/blog/orphan.json'
    ]);
    const orphanPayload = await listMedia('ref=orphan');
    expect(orphanPayload.result.items.map((item: { path: string }) => item.path).sort()).toEqual([
      'content/blog/_drafts/images/d.png',
      'content/blog/gone.png',
      'content/blog/orphan.json'
    ]);
  });

  it('exposes system metadata path predicates with a collection-root-only scope', () => {
    expect(isSystemMetadataFileName('_order.json')).toBe(true);
    expect(isSystemMetadataFileName('_series-order.json')).toBe(true);
    expect(isSystemMetadataFileName('a.png')).toBe(false);
    expect(isSystemMetadataFileName('.DS_Store')).toBe(false);

    expect(isSystemMetadataMediaPath('content/blog/_order.json')).toBe(true);
    expect(isSystemMetadataMediaPath('content/projects/_series-order.json')).toBe(true);
    // 只认「集合根级」：共享资源目录、条目内文件、public 图片都不算系统元数据。
    expect(isSystemMetadataMediaPath('content/blog/_shared/files/doc.pdf')).toBe(false);
    expect(isSystemMetadataMediaPath('content/blog/demo/files/report.json')).toBe(false);
    expect(isSystemMetadataMediaPath('public/images/blog/_shared/a.png')).toBe(false);
    expect(isSystemMetadataMediaPath('content/blog/gone.png')).toBe(false);
  });

  it('rejects system metadata in batch path normalization with 400 system-metadata', () => {
    for (const value of [
      'content/blog/_order.json',
      'content/blog/_series-order.json',
      'content/projects/_order.json'
    ]) {
      try {
        normalizeAdminMediaPath(value);
        expect.fail(`should reject ${value}`);
      } catch (error) {
        expect(error).toBeInstanceOf(AdminMediaBatchError);
        const batchError = error as AdminMediaBatchError;
        expect(batchError.code).toBe('system-metadata');
        expect(batchError.status).toBe(400);
        expect(batchError.message).toContain('系统元数据');
      }
    }

    expect(normalizeAdminMediaPath('content/blog/gone.png')).toBe('content/blog/gone.png');
    expect(normalizeAdminMediaPath('content/blog/_shared/files/doc.pdf'))
      .toBe('content/blog/_shared/files/doc.pdf');
    expect(normalizeAdminMediaPath('content/blog/demo/files/report.json'))
      .toBe('content/blog/demo/files/report.json');
  });

  it('keeps system metadata files intact through the batch API', async () => {
    const { POST } = await import('../src/pages/api/admin/media/batch');
    const url = 'http://127.0.0.1:4321/api/admin/media/batch';

    for (const [action, item] of [
      ['delete', { path: 'content/blog/_order.json' }],
      ['rename', { path: 'content/blog/_order.json', name: 'x_order.json' }],
      ['move', { path: 'content/blog/_order.json', to: 'content/blog/demo/files' }]
    ] as const) {
      const response = await POST({
        request: createJsonWriteRequest(url, { action, items: [item] }),
        url: new URL(url)
      } as never);
      const payload = JSON.parse(await response.text());
      expect(payload.ok).toBe(false);
      expect(payload.result.failedCount).toBe(1);
      expect(payload.result.results[0].ok).toBe(false);
      expect(String(payload.result.results[0].error)).toContain('系统元数据');
    }

    // 文件没有被移动/改名/删除，排序元数据仍在原位。
    const orderFile = await readFile(path.join(tempRoot, 'content', 'blog', '_order.json'), 'utf8');
    expect(JSON.parse(orderFile)).toEqual({ schema: 1, pinned: [], order: [] });
    await expect(
      readFile(path.join(tempRoot, 'content', 'blog', 'demo', 'files', '_order.json'), 'utf8')
    ).rejects.toThrow();
  });

  it('rejects batch rename/move that would create a system metadata file (反向守卫)', async () => {
    const { POST } = await import('../src/pages/api/admin/media/batch');
    const url = 'http://127.0.0.1:4321/api/admin/media/batch';

    const response = await POST({
      request: createJsonWriteRequest(url, {
        action: 'rename',
        items: [{ path: 'content/blog/orphan.json', name: '_order.json' }]
      }),
      url: new URL(url)
    } as never);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(String(payload.result.results[0].error)).toContain('系统元数据');

    // 原孤儿文件没有被改名，排序元数据也没有被覆盖。
    await expect(readFile(path.join(tempRoot, 'content', 'blog', '_order.json'), 'utf8')).resolves.toContain('schema');
    const orphan = await readFile(path.join(tempRoot, 'content', 'blog', 'orphan.json'), 'utf8');
    expect(orphan).toBe('{"legacy":true}');

    // move 反向守卫：把条目内 `_` 文件移动到集合根目录会形成系统元数据，逐项拒绝。
    await writeFileAt(tempRoot, 'content/blog/demo/files/_note.txt', 'note');
    const moveResponse = await POST({
      request: createJsonWriteRequest(url, {
        action: 'move',
        items: [{ path: 'content/blog/demo/files/_note.txt', to: 'content/blog' }]
      }),
      url: new URL(url)
    } as never);
    const movePayload = JSON.parse(await moveResponse.text());
    expect(movePayload.ok).toBe(false);
    expect(String(movePayload.result.results[0].error)).toContain('系统元数据');
    await expect(readFile(path.join(tempRoot, 'content', 'blog', '_note.txt'), 'utf8')).rejects.toThrow();
    await expect(readFile(path.join(tempRoot, 'content', 'blog', 'demo', 'files', '_note.txt'), 'utf8')).resolves.toBe('note');
  });
});
