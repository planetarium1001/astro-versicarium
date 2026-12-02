import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renameAdminImage } from '../src/lib/admin-console/image-rename';
import { withAdminContentWriteLock } from '../src/lib/admin-console/content-write-lock';

/**
 * ROB-01 / ROB-02 / SEC-03（images/rename）：
 * - 裸相对引用只在解析到自己那张图时改写，别的条目的同名图片跳过并回报；
 * - 引用改写走事务，失败时图片改回原名；
 * - 路由补上 Content-Type 与同源校验（唯一漏校验的写接口）。
 */

const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ioAAAAASUVORK5CYII=',
  'base64'
);

const RENAME_ENDPOINT = 'http://127.0.0.1:4321/api/admin/images/rename';

const publicImage = 'images/blog/2026-01-01-示例/图一.webp';
const nextPublicImage = 'images/blog/2026-01-01-示例/图一-重命名.webp';

const collectLeftoverTransientFiles = async (directory: string): Promise<string[]> => {
  const leftovers: string[] = [];
  const visit = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
        continue;
      }
      if (/\.(?:tmp|bak)$/.test(entry.name)) leftovers.push(fullPath);
    }
  };
  if (existsSync(directory)) await visit(directory);
  return leftovers;
};

const writeProjectFile = async (root: string, relativePath: string, content: string | Buffer) => {
  const absolutePath = path.join(root, ...relativePath.split('/'));
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, content, typeof content === 'string' ? 'utf8' : undefined);
  return absolutePath;
};

const writePng = async (root: string, relativePath: string) => {
  await writeProjectFile(root, relativePath, PNG_1X1);
};

const readProjectFile = async (root: string, relativePath: string) =>
  readFile(path.join(root, ...relativePath.split('/')), 'utf8');

const postRename = async (
  body: unknown,
  options: { contentType?: string; origin?: string | null } = {}
) => {
  const { POST } = await import('../src/pages/api/admin/images/rename');
  const headers: Record<string, string> = {
    'content-type': options.contentType ?? 'application/json'
  };
  if (options.origin !== null) headers.origin = options.origin ?? new URL(RENAME_ENDPOINT).origin;
  return POST({
    request: new Request(RENAME_ENDPOINT, {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body)
    }),
    url: new URL(RENAME_ENDPOINT)
  } as never);
};

describe('admin image rename boundary', () => {
  let root = '';

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'astro-whono-image-boundary-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = root;

    await writePng(root, `public/${publicImage}`);
    await writeProjectFile(root, 'content/blog/2026-01-02-demo/index.md', [
      '---',
      'title: Demo',
      `cover: /${publicImage}`,
      '---',
      '',
      `正文引用：![图注](/${publicImage})`,
      '',
      `<img src="${publicImage}" alt="相对写法" />`,
      ''
    ].join('\n'));
    await writeProjectFile(root, 'src/data/settings/home.json', JSON.stringify({
      heroImageSrc: `/${publicImage}`,
      avatar: publicImage
    }, null, 2));
    await writeProjectFile(root, 'src/pages/index.astro', `<img src="/${publicImage}" alt="" />\n`);
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    await chmod(path.join(root, 'content/blog/2026-01-02-demo'), 0o755).catch(() => {});
    await chmod(path.join(root, 'content/blog/group/2026-01-01'), 0o755).catch(() => {});
    await rm(root, { recursive: true, force: true });
  });

  it('公网图片改名：被条目自己文件遮蔽的裸写法跳过并回报，其余引用照旧改写', async () => {
    // 条目自己也有 images/blog/2026-01-01-示例/图一.webp：裸写法指向它，不能被公网改名带走。
    await writeProjectFile(root, 'content/blog/shadow-entry/index.md', [
      '---',
      'title: Shadow',
      '---',
      '',
      `裸写法：![x](${publicImage})`,
      `根路径写法：![y](/${publicImage})`,
      ''
    ].join('\n'));
    await writePng(root, `content/blog/shadow-entry/${publicImage}`);

    // 没有本地同名文件遮蔽的裸写法：继续按原来口径改写（历史行为）。
    await writeProjectFile(root, 'content/blog/open-entry/index.md', [
      '---',
      'title: Open',
      '---',
      '',
      `裸写法：![x](${publicImage})`,
      ''
    ].join('\n'));

    const result = await renameAdminImage({ from: publicImage, to: '图一-重命名.webp' }, { projectRoot: root });

    expect(result.to).toBe(nextPublicImage);
    expect(existsSync(path.join(root, 'public', publicImage))).toBe(false);
    expect(existsSync(path.join(root, 'public', nextPublicImage))).toBe(true);

    const shadowText = await readProjectFile(root, 'content/blog/shadow-entry/index.md');
    // 裸写法（指向本条目自己的文件）保持原样；根路径写法（公网图片）改写。
    expect(shadowText).toContain(`裸写法：![x](${publicImage})`);
    expect(shadowText).toContain(`根路径写法：![y](/${nextPublicImage})`);
    expect(result.skipped).toEqual([
      { file: 'content/blog/shadow-entry/index.md', count: 1 }
    ]);
    expect(result.rewritten).toEqual(expect.arrayContaining([
      { file: 'content/blog/shadow-entry/index.md', count: 1 },
      { file: 'content/blog/open-entry/index.md', count: 1 }
    ]));

    const openText = await readProjectFile(root, 'content/blog/open-entry/index.md');
    expect(openText).toContain(`裸写法：![x](${nextPublicImage})`);
  });

  it('条目图片改名：只改自己条目里的裸相对引用，版本组里的另一个条目跳过并回报', async () => {
    const firstEntry = 'content/blog/group/2026-01-01';
    const secondEntry = 'content/blog/group/2026-02-01';
    const otherEntry = 'content/blog/other';
    await writePng(root, `${firstEntry}/images/cover.png`);
    await writePng(root, `${secondEntry}/images/cover.png`);
    await writeProjectFile(root, `${firstEntry}/index.md`, [
      '---',
      'title: v1',
      '---',
      '',
      '![c](images/cover.png)',
      ''
    ].join('\n'));
    await writeProjectFile(root, `${secondEntry}/index.md`, [
      '---',
      'title: v2',
      '---',
      '',
      '![c](images/cover.png)',
      ''
    ].join('\n'));
    await writeProjectFile(root, `${otherEntry}/index.md`, [
      '---',
      'title: other',
      '---',
      '',
      `完整路径：content/blog/group/2026-01-01/images/cover.png`,
      ''
    ].join('\n'));

    const result = await renameAdminImage(
      { from: `${firstEntry}/images/cover.png`, to: 'cover-v2.png' },
      { projectRoot: root }
    );

    expect(result.to).toBe(`${firstEntry}/images/cover-v2.png`);
    expect(existsSync(path.join(root, firstEntry, 'images', 'cover.png'))).toBe(false);
    expect(existsSync(path.join(root, firstEntry, 'images', 'cover-v2.png'))).toBe(true);

    const firstText = await readProjectFile(root, `${firstEntry}/index.md`);
    expect(firstText).toContain('![c](images/cover-v2.png)');

    // 另一个版本条目有自己的 images/cover.png：裸写法不能被改。
    const secondText = await readProjectFile(root, `${secondEntry}/index.md`);
    expect(secondText).toContain('![c](images/cover.png)');
    expect(result.skipped).toEqual([{ file: `${secondEntry}/index.md`, count: 1 }]);

    // 完整路径命中照旧改写。
    const otherText = await readProjectFile(root, `${otherEntry}/index.md`);
    expect(otherText).toContain('content/blog/group/2026-01-01/images/cover-v2.png');
    expect(await collectLeftoverTransientFiles(path.join(root, 'content'))).toEqual([]);
  });

  it('引用写盘失败时回滚改名（ROB-02）', async () => {
    if (isRoot) return;

    const entry = 'content/blog/group/2026-01-01';
    await writePng(root, `${entry}/images/cover.png`);
    await writeProjectFile(root, `${entry}/index.md`, [
      '---',
      'title: v1',
      '---',
      '',
      '![c](images/cover.png)',
      ''
    ].join('\n'));

    await chmod(path.join(root, entry), 0o555);

    await expect(
      renameAdminImage(
        { from: `${entry}/images/cover.png`, to: 'cover-v2.png' },
        { projectRoot: root }
      )
    ).rejects.toMatchObject({ code: 'rewrite-failed', status: 500 });

    // 图片改回原名；引用一处都没变。
    expect(existsSync(path.join(root, entry, 'images', 'cover.png'))).toBe(true);
    expect(existsSync(path.join(root, entry, 'images', 'cover-v2.png'))).toBe(false);
    expect(await readProjectFile(root, `${entry}/index.md`)).toContain('![c](images/cover.png)');
    expect(await collectLeftoverTransientFiles(path.join(root, 'content'))).toEqual([]);
  });

  it('SEC-03：路由拒绝非 JSON、跨站与缺少来源的请求，不做任何改动', async () => {
    const textPlainResponse = await postRename(
      { from: publicImage, to: '图一-重命名.webp' },
      { contentType: 'text/plain' }
    );
    expect(textPlainResponse.status).toBe(415);
    expect(JSON.parse(await textPlainResponse.text()).ok).toBe(false);

    const crossSiteResponse = await postRename(
      { from: publicImage, to: '图一-重命名.webp' },
      { origin: 'http://evil.example' }
    );
    expect(crossSiteResponse.status).toBe(403);

    const noOriginResponse = await postRename(
      { from: publicImage, to: '图一-重命名.webp' },
      { origin: null }
    );
    expect(noOriginResponse.status).toBe(403);

    const emptyBodyResponse = await postRename('');
    expect(emptyBodyResponse.status).toBe(400);

    // 所有被拒绝的请求都不得改动文件。
    expect(existsSync(path.join(root, 'public', publicImage))).toBe(true);
    expect(existsSync(path.join(root, 'public', nextPublicImage))).toBe(false);
  });

  it('SEC-03：同源 JSON 请求成功，响应带改写与跳过详情', async () => {
    await writeProjectFile(root, 'content/blog/shadow-entry/index.md', [
      '---',
      'title: Shadow',
      '---',
      '',
      `裸写法：![x](${publicImage})`,
      ''
    ].join('\n'));
    await writePng(root, `content/blog/shadow-entry/${publicImage}`);

    const response = await postRename({ from: publicImage, to: '图一-重命名.webp' });
    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.from).toBe(publicImage);
    expect(payload.result.to).toBe(nextPublicImage);
    expect(payload.result.skipped).toEqual([
      { file: 'content/blog/shadow-entry/index.md', count: 1 }
    ]);
    expect(payload.result.rewritten).toEqual(expect.arrayContaining([
      { file: 'content/blog/2026-01-02-demo/index.md', count: 3 }
    ]));
    expect(existsSync(path.join(root, 'public', nextPublicImage))).toBe(true);
  });

  it('图片改名与内容保存共用同一把内容写锁', async () => {
    let releaseHolder: () => void = () => {};
    const holderGate = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });
    // 用锁的交接顺序代替「睡 60ms 再猜改名有没有开始」：先等 holder 真的进锁，
    // 再断言锁没释放时改名不许完成，释放后才轮到它。等待的是状态而不是固定时长。
    const order: string[] = [];
    const holder = withAdminContentWriteLock(async () => {
      order.push('lock:held');
      await holderGate;
      order.push('lock:released');
    });

    let settled = false;
    const renamePromise = renameAdminImage(
      { from: publicImage, to: '图一-重命名.webp' },
      { projectRoot: root }
    ).then((value) => {
      order.push('rename:done');
      settled = true;
      return value;
    });

    try {
      await vi.waitFor(() => expect(order, 'holder 应先拿到锁').toEqual(['lock:held']));
      expect(settled, '锁被占着时改名不能完成').toBe(false);
      expect(existsSync(path.join(root, 'public', nextPublicImage)), '锁被占着时不能落盘').toBe(false);
    } finally {
      releaseHolder();
      await holder;
    }

    const result = await renamePromise;
    expect(order, '释放锁之后才轮到改名落盘').toEqual(['lock:held', 'lock:released', 'rename:done']);
    expect(result.to).toBe(nextPublicImage);
    expect(existsSync(path.join(root, 'public', nextPublicImage))).toBe(true);
  });
});
