import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runAdminMediaBatch } from '../src/lib/admin-console/media-batch';
import { withAdminContentWriteLock } from '../src/lib/admin-console/content-write-lock';

/**
 * ROB-01 / ROB-02：媒体批量改名只改「来源条目作用域」的裸相对引用，
 * 其它条目只接受完整 `content/...` 前缀命中；命中别人的同名文件时跳过并回报。
 * 引用改写走事务：失败回滚，不会出现「文件已改名但引用只改了一半」。
 *
 * 回归 fixture 取自现存内容：content/projects/versicarium/images/og-default.png 与
 * content/bits/2026-10-02-theme-intro/images/og-default.png 同名同大小，
 * 两个条目都用裸 `images/og-default.png` 引用各自的那张图。
 */

const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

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

const writeEntry = async (root: string, entryId: string, lines: string[]) => {
  // entryId 是项目相对路径（已含 content/ 前缀）。
  const directory = path.join(root, ...entryId.split('/'));
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'index.md'), lines.join('\n'), 'utf8');
  return directory;
};

const writePng = async (absolutePath: string) => {
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, PNG_1X1);
};

describe('admin media batch rename scope', () => {
  let root = '';

  const projectsEntry = 'content/projects/versicarium';
  const bitsEntry = 'content/bits/2026-10-02-theme-intro';
  const devlogEntry = 'content/devlog/notes';
  const projectsImage = `${projectsEntry}/images/og-default.png`;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'astro-whono-media-scope-'));
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = root;

    // 两个条目各有一张同名图片，都用裸相对写法引用自己的那张。
    await writeEntry(root, projectsEntry, [
      '---',
      'title: Versicarium',
      'image: images/og-default.png',
      '---',
      '',
      '正文没有别的图片引用。',
      ''
    ]);
    await writePng(path.join(root, projectsEntry, 'images', 'og-default.png'));

    await writeEntry(root, bitsEntry, [
      '---',
      'title: 主题简介',
      'images:',
      '  - src: images/og-default.png',
      '    alt: 预览',
      '---',
      '',
      '正文没有别的图片引用。',
      ''
    ]);
    await writePng(path.join(root, bitsEntry, 'images', 'og-default.png'));

    // 另一个条目用完整路径引用 projects 条目的图片：完整前缀命中必须继续生效。
    await writeEntry(root, devlogEntry, [
      '---',
      'title: Notes',
      '---',
      '',
      `完整路径：${projectsImage}`,
      ''
    ]);
  });

  afterEach(async () => {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    await chmod(path.join(root, projectsEntry), 0o755).catch(() => {});
    await rm(root, { recursive: true, force: true });
  });

  it('只改来源条目自己的裸相对引用，别的条目跳过并回报（ROB-01 现存同名图片）', async () => {
    const result = await runAdminMediaBatch({
      action: 'rename',
      items: [{ path: projectsImage, name: 'cover-2026.png' }]
    });

    expect(result.ok).toBe(true);
    expect(result.results[0]).toEqual(expect.objectContaining({
      ok: true,
      to: `${projectsEntry}/images/cover-2026.png`
    }));

    // 来源条目：裸相对引用跟着改。
    const projectsSource = await readFile(path.join(root, projectsEntry, 'index.md'), 'utf8');
    expect(projectsSource).toContain('image: images/cover-2026.png');
    expect(projectsSource).not.toContain('images/og-default.png');

    // 别的条目：同名裸相对引用保持原样（它指向自己条目里的那张图）。
    const bitsSource = await readFile(path.join(root, bitsEntry, 'index.md'), 'utf8');
    expect(bitsSource).toContain('src: images/og-default.png');
    expect(bitsSource).not.toContain('cover-2026.png');

    // 完整路径命中照旧改写。
    const devlogSource = await readFile(path.join(root, devlogEntry, 'index.md'), 'utf8');
    expect(devlogSource).toContain(`${projectsEntry}/images/cover-2026.png`);

    // 被跳过的地方在结果里回报，界面可以提示「这些引用没动」。
    expect(result.results[0]?.skippedReferences).toEqual([
      { file: `${bitsEntry}/index.md`, count: 1 }
    ]);

    // 文件系统：改名生效，事务不留临时文件。
    expect(existsSync(path.join(root, projectsEntry, 'images', 'og-default.png'))).toBe(false);
    expect(existsSync(path.join(root, projectsEntry, 'images', 'cover-2026.png'))).toBe(true);
    expect(existsSync(path.join(root, bitsEntry, 'images', 'og-default.png'))).toBe(true);
    expect(await collectLeftoverTransientFiles(path.join(root, 'content'))).toEqual([]);
  });

  it('裸相对引用落在完整路径里时不会被误当成裸引用改写', async () => {
    const otherEntry = 'content/blog/2026-11-01-other';
    await writeEntry(root, otherEntry, [
      '---',
      'title: 另一个条目',
      '---',
      '',
      `引用别人条目的图片：content/projects/versicarium/images/og-default.png`,
      `同时提到自己的相对写法：images/og-default.png`,
      ''
    ]);
    await writePng(path.join(root, otherEntry, 'images', 'og-default.png'));

    const result = await runAdminMediaBatch({
      action: 'rename',
      items: [{ path: projectsImage, name: 'cover-2026.png' }]
    });

    expect(result.ok).toBe(true);
    const source = await readFile(path.join(root, otherEntry, 'index.md'), 'utf8');
    // 完整路径命中被改写，条目自己的裸相对引用保持原样。
    expect(source).toContain('content/projects/versicarium/images/cover-2026.png');
    expect(source).toContain('自己的相对写法：images/og-default.png');
    expect(result.results[0]?.skippedReferences).toEqual(expect.arrayContaining([
      { file: `${bitsEntry}/index.md`, count: 1 },
      { file: `${otherEntry}/index.md`, count: 1 }
    ]));
    expect(result.results[0]?.skippedReferences).toHaveLength(2);
  });

  it('现存内容里的同名 og-default.png（ROB-01 原始复现）改名后不再波及另一个条目', async () => {
    // 直接用仓库里真实存在的一对同名图片：projects 与 bits 各有一张
    // images/og-default.png（82852B），都用裸相对写法引用自己的那张。
    const repoRoot = process.cwd();
    const fixtureFiles = [
      'content/projects/versicarium/index.md',
      'content/projects/versicarium/images/og-default.png',
      `${bitsEntry}/index.md`,
      `${bitsEntry}/images/og-default.png`
    ];
    if (!fixtureFiles.every((file) => existsSync(path.join(repoRoot, ...file.split('/'))))) {
      // 下游站点可能已经改过这组内容；缺失时不阻塞本用例（只做只读复制，不改 content/**）。
      return;
    }
    for (const file of fixtureFiles) {
      const target = path.join(root, ...file.split('/'));
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(path.join(repoRoot, ...file.split('/')), target);
    }
    const bitsSourceBefore = await readFile(path.join(root, bitsEntry, 'index.md'), 'utf8');

    const result = await runAdminMediaBatch({
      action: 'rename',
      items: [{ path: projectsImage, name: 'cover-2026.png' }]
    });

    expect(result.ok).toBe(true);
    const projectsSource = await readFile(path.join(root, projectsEntry, 'index.md'), 'utf8');
    expect(projectsSource).toContain('image: images/cover-2026.png');
    // 另一个条目逐字节不变：它的 images/og-default.png 还在，引用也还指向它。
    expect(await readFile(path.join(root, bitsEntry, 'index.md'), 'utf8')).toBe(bitsSourceBefore);
    expect(existsSync(path.join(root, bitsEntry, 'images', 'og-default.png'))).toBe(true);
    expect(result.results[0]?.skippedReferences).toEqual([
      { file: `${bitsEntry}/index.md`, count: 1 }
    ]);
  });

  it('API 路由返回跳过详情，且同源 JSON 校验通过', async () => {
    const { POST } = await import('../src/pages/api/admin/media/batch');
    const url = 'http://127.0.0.1:4321/api/admin/media/batch';
    const response = await POST({
      request: createJsonWriteRequest(url, {
        action: 'rename',
        items: [{ path: projectsImage, name: 'cover-2026.png' }]
      }),
      url: new URL(url)
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.results[0].to).toBe(`${projectsEntry}/images/cover-2026.png`);
    expect(payload.result.results[0].skippedReferences).toEqual([
      { file: `${bitsEntry}/index.md`, count: 1 }
    ]);
  });

  it('跨条目移动：来源条目的裸相对引用改写成指向新目录的相对路径', async () => {
    const sourceEntry = 'content/blog/a';
    const targetEntry = 'content/blog/b';
    const bystanderEntry = 'content/blog/c';
    await writeEntry(root, sourceEntry, [
      '---',
      'title: A',
      '---',
      '',
      '![x](images/move-me.png)',
      ''
    ]);
    await writePng(path.join(root, sourceEntry, 'images', 'move-me.png'));
    await writeEntry(root, targetEntry, [
      '---',
      'title: B',
      '---',
      '',
      '![own](images/cover.png)',
      ''
    ]);
    await writePng(path.join(root, targetEntry, 'images', 'cover.png'));
    // 第三个条目也有同名裸写法，但没有本地文件：不属于来源条目，跳过并回报。
    await writeEntry(root, bystanderEntry, [
      '---',
      'title: C',
      '---',
      '',
      '![x](images/move-me.png)',
      ''
    ]);

    const result = await runAdminMediaBatch({
      action: 'move',
      items: [{ path: `${sourceEntry}/images/move-me.png`, to: `${targetEntry}/images` }]
    });

    expect(result.ok).toBe(true);
    expect(result.results[0]).toEqual(expect.objectContaining({
      ok: true,
      to: `${targetEntry}/images/move-me.png`
    }));

    const sourceText = await readFile(path.join(root, sourceEntry, 'index.md'), 'utf8');
    // 源条目改为指向新位置的相对路径；目标条目自己的图片引用不动。
    expect(sourceText).toContain('![x](../b/images/move-me.png)');
    const targetText = await readFile(path.join(root, targetEntry, 'index.md'), 'utf8');
    expect(targetText).toContain('![own](images/cover.png)');
    expect(result.results[0]?.skippedReferences).toEqual([
      { file: `${bystanderEntry}/index.md`, count: 1 }
    ]);
  });

  it('公网图片裸写法被条目自己的同名文件遮蔽时跳过并回报', async () => {
    const sharedPublicImage = 'public/images/shared/og-default.png';
    await writePng(path.join(root, 'public', 'images', 'shared', 'og-default.png'));

    const shadowEntry = 'content/blog/shadow-entry';
    await writeEntry(root, shadowEntry, [
      '---',
      'title: Shadow',
      '---',
      '',
      '![x](images/shared/og-default.png)',
      ''
    ]);
    // 条目自己也有 images/shared/og-default.png：裸写法按所在目录解析，
    // 指向的是这一张，不能被公网改名带走。
    await writePng(path.join(root, shadowEntry, 'images', 'shared', 'og-default.png'));

    const openEntry = 'content/blog/open-entry';
    await writeEntry(root, openEntry, [
      '---',
      'title: Open',
      '---',
      '',
      '![x](images/shared/og-default.png)',
      '根路径引用：/images/shared/og-default.png',
      ''
    ]);

    const result = await runAdminMediaBatch({
      action: 'rename',
      items: [{ path: sharedPublicImage, name: 'og-shared.png' }]
    });

    expect(result.ok).toBe(true);
    // 被条目自己的图片遮蔽：不动，并回报。
    const shadowText = await readFile(path.join(root, shadowEntry, 'index.md'), 'utf8');
    expect(shadowText).toContain('![x](images/shared/og-default.png)');
    expect(result.results[0]?.skippedReferences).toEqual([
      { file: `${shadowEntry}/index.md`, count: 1 }
    ]);
    // 没有本地同名文件遮蔽、以及根路径写法：照旧改写。
    const openText = await readFile(path.join(root, openEntry, 'index.md'), 'utf8');
    expect(openText).toContain('![x](images/shared/og-shared.png)');
    expect(openText).toContain('/images/shared/og-shared.png');
  });

  it('引用写盘失败时回滚改名，不留下半截引用（ROB-02）', async () => {
    if (isRoot) return;

    // 来源条目目录设为只读：事务写 index.md 的临时文件会失败。
    await chmod(path.join(root, projectsEntry), 0o555);

    const result = await runAdminMediaBatch({
      action: 'rename',
      items: [{ path: projectsImage, name: 'cover-2026.png' }]
    });

    expect(result.ok).toBe(false);
    expect(result.results[0]?.ok).toBe(false);
    expect(result.results[0]?.error).toContain('回滚');

    // 媒体文件改回原名，目标名不存在。
    expect(existsSync(path.join(root, projectsEntry, 'images', 'og-default.png'))).toBe(true);
    expect(existsSync(path.join(root, projectsEntry, 'images', 'cover-2026.png'))).toBe(false);

    // 引用未被改动任何一处（事务没有提交半截）。
    const projectsSource = await readFile(path.join(root, projectsEntry, 'index.md'), 'utf8');
    expect(projectsSource).toContain('image: images/og-default.png');
    const devlogSource = await readFile(path.join(root, devlogEntry, 'index.md'), 'utf8');
    expect(devlogSource).toContain(projectsImage);
    expect(await collectLeftoverTransientFiles(path.join(root, 'content'))).toEqual([]);
  });

  it('批量操作与内容保存共用同一把内容写锁', async () => {
    let releaseHolder: () => void = () => {};
    const holderGate = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });
    const holder = withAdminContentWriteLock(async () => {
      await holderGate;
    });

    let batchSettled = false;
    const batchPromise = runAdminMediaBatch({
      action: 'rename',
      items: [{ path: projectsImage, name: 'cover-2026.png' }]
    }).then((batchResult) => {
      batchSettled = true;
      return batchResult;
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      // 锁被占用期间批量操作必须排队，不能先改名。
      expect(batchSettled).toBe(false);
      expect(existsSync(path.join(root, projectsEntry, 'images', 'cover-2026.png'))).toBe(false);
    } finally {
      releaseHolder();
      await holder;
    }

    const result = await batchPromise;
    expect(result.ok).toBe(true);
    expect(existsSync(path.join(root, projectsEntry, 'images', 'cover-2026.png'))).toBe(true);
  });
});
