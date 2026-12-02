import { describe, expect, it } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  isAdminProjectPathWithinRoot,
  isAdminProjectRelativePathSafe,
  resolveAdminProjectPath
} from '../src/lib/admin-console/security/path-boundary';
import { setupTempProjectRoot } from './admin-content-write-fixture';

/**
 * 管理端路径边界（ac-9 / 审计 Q04、SEC-10）：
 * `images/list?dir=` 与 `content/files/list?owner=` 都来自 URL，前缀判断挡不住
 * `public/../..`，必须用 `path.relative` 断言仍在项目根内。
 */

describe('admin security: 路径穿越校验（纯函数）', () => {
  it('拒绝绝对路径、反斜杠变体与 .. 段', () => {
    const rejected = [
      '',
      '   ',
      '../etc/passwd',
      'public/../..',
      'public/../../..',
      'content/../../etc',
      'content/blog/../../../package.json',
      '/etc/passwd',
      '//server/share/x',
      'C:/Windows/win.ini',
      'C:\\Windows\\win.ini',
      'public\\..\\..',
      'content\0/blog'
    ];

    for (const input of rejected) {
      const resolution = resolveAdminProjectPath(input, { projectRoot: '/tmp/example-project' });
      expect(resolution.ok, input).toBe(false);
      expect(isAdminProjectPathWithinRoot(input, { projectRoot: '/tmp/example-project' }), input).toBe(false);
    }
  });

  it('接受项目根内的仓库相对路径并归一化为 POSIX 相对路径', () => {
    const root = '/tmp/example-project';

    expect(resolveAdminProjectPath('content/blog/demo', { projectRoot: root })).toMatchObject({
      ok: true,
      absolutePath: '/tmp/example-project/content/blog/demo',
      relativePath: 'content/blog/demo'
    });
    expect(resolveAdminProjectPath('./content/blog/demo/', { projectRoot: root })).toMatchObject({
      ok: true,
      relativePath: 'content/blog/demo'
    });
    expect(resolveAdminProjectPath('public\\images\\bits', { projectRoot: root })).toMatchObject({
      ok: true,
      relativePath: 'public/images/bits'
    });
    // 空段被折叠，不会因为多一个斜杠误判越界。
    expect(resolveAdminProjectPath('content//blog/demo', { projectRoot: root })).toMatchObject({
      ok: true,
      relativePath: 'content/blog/demo'
    });
    // 前缀只有字面相似时也不能误判成项目内路径。
    expect(resolveAdminProjectPath('../example-project/content', { projectRoot: root }).ok).toBe(false);
  });

  it('列表回显路径的安全判定只拦截绝对路径与 ..，允许普通相对路径', () => {
    expect(isAdminProjectRelativePathSafe('content/blog/demo/files/note.pdf')).toBe(true);
    expect(isAdminProjectRelativePathSafe('public/images/bits/a.webp')).toBe(true);
    expect(isAdminProjectRelativePathSafe('content/../package.json')).toBe(false);
    expect(isAdminProjectRelativePathSafe('../.tools/x')).toBe(false);
    expect(isAdminProjectRelativePathSafe('/etc/passwd')).toBe(false);
    expect(isAdminProjectRelativePathSafe('')).toBe(false);
  });
});

describe('admin security: images/list 拒绝 dir 穿越', () => {
  const getTempRoot = setupTempProjectRoot('astro-whono-image-boundary-');

  it('dir=public/../.. 不再扫描到项目根之外', async () => {
    await mkdir(path.join(getTempRoot(), 'public', 'images'), { recursive: true });
    await writeFile(path.join(getTempRoot(), 'public', 'images', 'ok.webp'), 'x', 'utf8');

    const { GET } = await import('../src/pages/api/admin/images/list');

    for (const dir of ['public/../..', 'public/images/../../..', 'content/../../..']) {
      const response = await GET({
        url: new URL(
          `http://127.0.0.1:4321/api/admin/images/list?dir=${encodeURIComponent(dir)}`
        )
      } as never);

      expect(response.status, dir).toBe(400);
      const payload = JSON.parse(await response.text());
      expect(payload.ok).toBe(false);
      expect(payload.errors).toEqual(['dir 必须是项目根内的相对路径']);
    }
  });

  it('合法 dir 仍然可用，且响应里的 path 都是安全相对路径', async () => {
    await mkdir(path.join(getTempRoot(), 'public', 'images', 'bits'), { recursive: true });
    await writeFile(path.join(getTempRoot(), 'public', 'images', 'bits', 'ok.webp'), 'x', 'utf8');

    const { GET } = await import('../src/pages/api/admin/images/list');
    const response = await GET({
      url: new URL('http://127.0.0.1:4321/api/admin/images/list?dir=public/images')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.directory).toBe('public/images');
    for (const item of payload.result.items) {
      expect(isAdminProjectRelativePathSafe(item.path), item.path).toBe(true);
    }
  });
});

describe('admin security: content/files/list 拒绝 owner 穿越', () => {
  const getTempRoot = setupTempProjectRoot('astro-whono-files-boundary-');

  const writeEntry = async (relativePath: string, content: string): Promise<void> => {
    const absolutePath = path.join(getTempRoot(), ...relativePath.split('/'));
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content, 'utf8');
  };

  it('owner 前缀通过但路径逃出项目根时返回 400', async () => {
    await writeEntry('content/blog/demo/index.md', '---\ntitle: Demo\n---\n');
    await writeEntry('content/blog/demo/files/note.pdf', 'pdf');
    // 项目根之外的标记文件：越界遍历若发生，响应里不应出现它。
    await writeEntry('outside.txt', 'outside');

    const { GET } = await import('../src/pages/api/admin/content/files/list');

    for (const owner of [
      'content/../../..',
      'content/../../../..',
      'content/blog/../../..',
      'content/../outside.txt'
    ]) {
      const response = await GET({
        url: new URL(
          `http://127.0.0.1:4321/api/admin/content/files/list?owner=${encodeURIComponent(owner)}`
        )
      } as never);

      expect(response.status, owner).toBe(400);
      const payload = JSON.parse(await response.text());
      expect(payload.ok).toBe(false);
      expect(payload.errors).toEqual(['owner 必须是项目根内 content/ 下的条目路径']);
    }
  });

  it('合法 owner 正常列出附件，响应 path 不含 ..', async () => {
    await writeEntry('content/blog/demo/index.md', [
      '---',
      'title: Demo',
      '---',
      '',
      '[note](./files/note.pdf)'
    ].join('\n'));
    await writeEntry('content/blog/demo/files/note.pdf', 'pdf');

    const { GET } = await import('../src/pages/api/admin/content/files/list');
    const response = await GET({
      url: new URL(
        'http://127.0.0.1:4321/api/admin/content/files/list?owner=content/blog/demo'
      )
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fileName: 'note.pdf', owner: 'content/blog/demo' })
      ])
    );
    for (const item of payload.result.items) {
      expect(isAdminProjectRelativePathSafe(item.path), item.path).toBe(true);
    }
  });

  it('owner 只允许 content/ 前缀，public/ 下的路径照旧 400', async () => {
    await writeEntry('public/images/a.webp', 'x');
    const { GET } = await import('../src/pages/api/admin/content/files/list');
    const response = await GET({
      url: new URL('http://127.0.0.1:4321/api/admin/content/files/list?owner=public/images')
    } as never);

    expect(response.status).toBe(400);
  });
});
