import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import {
  MarkdownFrontmatterSerializationError,
  patchMarkdownFrontmatter,
  replaceMarkdownBody,
  splitMarkdownFrontmatter
} from '../src/lib/frontmatter';
import { persistAdminFileTransaction } from '../src/lib/admin-console/admin-api';
import {
  AdminContentCollectionSourceListError,
  listAdminCollectionSourceFiles,
  loadAdminContentSourceState,
  readAdminSourceFrontmatterRecord
} from '../src/lib/admin-console/content-entry-source';
import { applyAdminContentWritePlan } from '../src/lib/admin-console/content-write-plan';
import {
  applyAdminContentOrderChange,
  readAdminContentOrderState
} from '../src/lib/admin-console/content-order-api';
import { loadAdminContentSourceManifest } from '../src/lib/admin-console/content-source-index';
import { createJsonRequest } from './admin-content-write-fixture';

/**
 * 后台写入路径的健壮性（深度审计 ACC-ROBUSTNESS 的 ROB-03 / ROB-04 / ROB-07）：
 *
 * - ROB-03：frontmatter 切分对 BOM / 混合行尾 / 关闭标记无尾换行 fail-closed，写回保留原文行尾，
 *   写盘前自校验不通过就拒绝写入。
 * - ROB-04：多文件事务把备份清理移出 `try`、回滚只对「备份仍存在」的操作删新文件、清理用 `allSettled`。
 * - ROB-07：`listAdminCollectionSourceFiles` 不再吞异常返回 `[]`，顺序写入在读到空清单前就失败。
 *
 * 默认全部使用真实的 `node:fs/promises` 与真实模块；`rm` / `rename` 的失败注入是对**依赖**的
 * 可控故障（`vi.mock` 包装后默认转发真实实现），不是 mock 被测对象。
 */

type FsFaults = {
  rmShouldFail: ((targetPath: string) => boolean) | null;
  /** 参数顺序：目标路径、源路径（回调里只给「安装新内容」那一步注入失败）。 */
  renameShouldFail: ((targetPath: string, sourcePath: string) => boolean) | null;
  beforeRenameFailure: ((targetPath: string) => Promise<void>) | null;
};

const { fsFaults } = vi.hoisted(() => ({
  fsFaults: {
    rmShouldFail: null,
    renameShouldFail: null,
    beforeRenameFailure: null
  } as FsFaults
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();

  return {
    ...actual,
    rm: async (
      targetPath: Parameters<typeof actual.rm>[0],
      options?: Parameters<typeof actual.rm>[1]
    ) => {
      if (fsFaults.rmShouldFail?.(String(targetPath))) {
        throw Object.assign(
          new Error(`EACCES: permission denied, rm '${String(targetPath)}'`),
          { code: 'EACCES' }
        );
      }
      return actual.rm(targetPath, options);
    },
    rename: async (
      oldPath: Parameters<typeof actual.rename>[0],
      newPath: Parameters<typeof actual.rename>[1]
    ) => {
      if (fsFaults.renameShouldFail?.(String(newPath), String(oldPath))) {
        await fsFaults.beforeRenameFailure?.(String(newPath));
        throw Object.assign(
          new Error(`ENOSPC: no space left on device, rename '${String(newPath)}'`),
          { code: 'ENOSPC' }
        );
      }
      return actual.rename(oldPath, newPath);
    }
  };
});

const resetFsFaults = (): void => {
  fsFaults.rmShouldFail = null;
  fsFaults.renameShouldFail = null;
  fsFaults.beforeRenameFailure = null;
};

const oldProjectRoot = process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;

const writeFixture = async (filePath: string, content: string): Promise<string> => {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, 'utf8');
  return filePath;
};

let tempRoot = '';

const createTempRoot = async (): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), 'astro-whono-write-robust-'));
  process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = root;
  return root;
};

beforeEach(async () => {
  resetFsFaults();
  tempRoot = await createTempRoot();
});

afterEach(async () => {
  resetFsFaults();
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = '';
  if (oldProjectRoot === undefined) {
    delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
  } else {
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = oldProjectRoot;
  }
});

const parseFrontmatter = (frontmatterText: string | null): Record<string, unknown> =>
  (YAML.parse(frontmatterText ?? '') ?? {}) as Record<string, unknown>;

describe('ROB-03 frontmatter 切分 fail-closed', () => {
  it('正文里混入一个 CRLF 不会再把整篇判成「没有 frontmatter」', () => {
    // 审计复现输入：开头标记是 LF，正文里粘了一段 Windows 行尾。
    const source = '---\ntitle: 旧标题\ntags: [Astro]\n---\n# 正文\r\n第二行\n';
    const section = splitMarkdownFrontmatter(source);

    expect(section.hasFrontmatter).toBe(true);
    expect(section.lineEnding).toBe('\n');
    expect(parseFrontmatter(section.frontmatterText).title).toBe('旧标题');
    expect(section.bodyText).toBe('# 正文\r\n第二行\n');

    const next = patchMarkdownFrontmatter(source, [
      { path: ['title'], value: '新标题', action: 'set' }
    ]);
    const after = splitMarkdownFrontmatter(next);

    // 旧行为：整篇被判成正文 → 保存后变成「新 frontmatter + 旧 frontmatter 作为正文」。
    expect(after.hasFrontmatter).toBe(true);
    expect(after.lineEnding).toBe('\n');
    expect(parseFrontmatter(after.frontmatterText)).toMatchObject({
      title: '新标题',
      tags: ['Astro']
    });
    expect(after.bodyText).toBe(section.bodyText);
    expect(after.bodyText).not.toContain('title:');
  });

  it('BOM 开头的文件按 frontmatter 处理：内容不丢、BOM 原样保留', () => {
    const source = '\uFEFF---\ntitle: 带 BOM 的标题\ndate: 2026-03-18\n---\n# 正文\n';
    const section = splitMarkdownFrontmatter(source);

    expect(section.hasFrontmatter).toBe(true);
    expect(section.bom).toBe('\uFEFF');
    expect(section.bodyText).toBe('# 正文\n');
    expect(parseFrontmatter(section.frontmatterText).title).toBe('带 BOM 的标题');

    // 旧行为：`replaceMarkdownBody` 直接整文件替换成正文（frontmatter 与旧正文全丢）。
    const replaced = replaceMarkdownBody(source, '新正文\n');
    const afterReplace = splitMarkdownFrontmatter(replaced);
    expect(afterReplace.bom).toBe('\uFEFF');
    expect(afterReplace.hasFrontmatter).toBe(true);
    expect(afterReplace.bodyText).toBe('新正文\n');
    expect(parseFrontmatter(afterReplace.frontmatterText).title).toBe('带 BOM 的标题');

    const patched = patchMarkdownFrontmatter(source, [
      { path: ['title'], value: '新标题', action: 'set' }
    ]);
    const afterPatch = splitMarkdownFrontmatter(patched);
    expect(afterPatch.bom).toBe('\uFEFF');
    expect(patched.startsWith('\uFEFF---\n')).toBe(true);
    expect(parseFrontmatter(afterPatch.frontmatterText).title).toBe('新标题');
    expect(afterPatch.bodyText).toBe('# 正文\n');
  });

  it('关闭标记是最后一行且无尾换行：写回正文不会再粘成 `---正文`', () => {
    const source = '---\ntitle: 无尾换行\n---';
    const section = splitMarkdownFrontmatter(source);

    expect(section.hasFrontmatter).toBe(true);
    expect(section.frontmatterText).toBe('title: 无尾换行\n');
    expect(section.bodyText).toBe('');

    const replaced = replaceMarkdownBody(source, 'hello body\n');
    expect(replaced).toBe('---\ntitle: 无尾换行\n---\nhello body\n');

    const afterReplace = splitMarkdownFrontmatter(replaced);
    expect(afterReplace.hasFrontmatter).toBe(true);
    expect(afterReplace.bodyText).toBe('hello body\n');

    const patched = patchMarkdownFrontmatter(source, [
      { path: ['title'], value: '改过', action: 'set' }
    ]);
    const afterPatch = splitMarkdownFrontmatter(patched);
    expect(afterPatch.hasFrontmatter).toBe(true);
    expect(afterPatch.bodyText).toBe('');
    expect(parseFrontmatter(afterPatch.frontmatterText).title).toBe('改过');
  });

  it('CRLF 文件写回保持 CRLF，不因正文行尾改写整篇', () => {
    const source = '---\r\ntitle: 旧标题\r\ndate: 2026-03-18\r\n---\r\n# 正文\r\n';
    const next = patchMarkdownFrontmatter(source, [
      { path: ['title'], value: '新标题', action: 'set' }
    ]);

    expect(next.replace(/\r\n/g, '')).not.toContain('\n');

    const after = splitMarkdownFrontmatter(next);
    expect(after.lineEnding).toBe('\r\n');
    expect(after.bodyText).toBe('# 正文\r\n');
    expect(parseFrontmatter(after.frontmatterText)).toEqual({
      title: '新标题',
      date: '2026-03-18'
    });
  });

  it('整篇只有 `---` 视为缺少关闭标记，不降级成正文', () => {
    expect(() => splitMarkdownFrontmatter('---')).toThrow(/缺少关闭标记/);
  });

  it('写盘前自校验：正文替换后会被重新识别成 frontmatter 时拒绝写入', () => {
    const source = '# 没有 frontmatter 的 Markdown\n';

    // 正文以 `---` 开头 + 关闭标记时，写回的文件在下次读取时会被当成 frontmatter，
    // 自校验因此拒绝交付（否则正文首部会静默变成 frontmatter）。
    expect(() => replaceMarkdownBody(source, '---\n会被当成 frontmatter\n---\n'))
      .toThrow(MarkdownFrontmatterSerializationError);
    expect(() => replaceMarkdownBody(source, '---\n会被当成 frontmatter\n---\n'))
      .toThrow(/已拒绝写入/);
  });

  it('applyAdminContentWritePlan 组合路径：三种边界输入写回后仍可切回', () => {
    const cases = [
      ['混合行尾', '---\ntitle: 旧\ntags: [A]\n---\n正文\r\n'],
      ['BOM', '\uFEFF---\r\ntitle: 旧\r\ntags: [A]\r\n---\r\n\r\n正文\r\n'],
      ['关闭标记无尾换行', '---\ntitle: 旧\ntags: [A]\n---']
    ] as const;

    for (const [label, source] of cases) {
      const next = applyAdminContentWritePlan(
        { sourceText: source },
        [{ path: ['title'], value: '新', action: 'set' }],
        '新正文\n'
      );
      const after = splitMarkdownFrontmatter(next);

      expect(after.hasFrontmatter, label).toBe(true);
      expect(parseFrontmatter(after.frontmatterText), label).toMatchObject({
        title: '新',
        tags: ['A']
      });
      expect(after.bodyText, label).toBe('新正文\n');
    }
  });

  it('真实读写链路：BOM + CRLF 文件的 frontmatter / 正文 / 行尾都保留', async () => {
    const entryPath = await writeFixture(
      path.join(tempRoot, 'content', 'blog', 'demo', 'index.md'),
      '\uFEFF---\r\ntitle: 旧标题\r\ndate: 2026-03-18\r\ntags: [A, B]\r\n---\r\n\r\n旧正文\r\n'
    );

    const state = await loadAdminContentSourceState('blog', 'demo');
    expect(state.sourcePath).toBe(entryPath);
    expect(state.rawFrontmatter.title).toBe('旧标题');
    expect(state.bodyText).toBe('\r\n旧正文\r\n');

    const next = applyAdminContentWritePlan(
      state,
      [{ path: ['title'], value: '新标题', action: 'set' }],
      '新正文\r\n'
    );
    const after = splitMarkdownFrontmatter(next);

    expect(after.bom).toBe('\uFEFF');
    expect(after.lineEnding).toBe('\r\n');
    expect(parseFrontmatter(after.frontmatterText)).toMatchObject({
      title: '新标题',
      tags: ['A', 'B']
    });
    expect(after.bodyText).toBe('新正文\r\n');
  });

  it('后台读 frontmatter 的流式读取边界同样剥 BOM（否则字段会全空）', async () => {
    const bomPath = await writeFixture(
      path.join(tempRoot, 'content', 'blog', 'bom', 'index.md'),
      '\uFEFF---\r\ntitle: 带 BOM\r\ndate: 2026-03-18\r\n---\r\n正文\r\n'
    );
    const plainPath = await writeFixture(
      path.join(tempRoot, 'content', 'blog', 'plain', 'index.md'),
      '---\ntitle: 普通\n---\n'
    );

    expect(await readAdminSourceFrontmatterRecord(bomPath)).toMatchObject({
      title: '带 BOM',
      date: '2026-03-18'
    });
    expect(await readAdminSourceFrontmatterRecord(plainPath)).toMatchObject({ title: '普通' });
  });
});

describe('ROB-04 多文件事务的回滚与备份清理', () => {
  const readTransientFiles = async (): Promise<string[]> =>
    (await readdir(tempRoot)).filter((name) => /\.(?:tmp|bak)$/u.test(name)).sort();

  it('提交成功：写入新内容、清理备份、不留临时文件', async () => {
    const first = await writeFixture(path.join(tempRoot, 'a.md'), 'old-a\n');
    const second = await writeFixture(path.join(tempRoot, 'b.md'), 'old-b\n');
    const third = path.join(tempRoot, 'c.md');

    const ids = await persistAdminFileTransaction([
      { id: 'a', filePath: first, content: 'new-a\n' },
      { id: 'b', filePath: second, content: 'new-b\n' },
      { id: 'c', filePath: third, content: 'new-c\n' }
    ]);

    expect(ids).toEqual(['a', 'b', 'c']);
    expect(await readFile(first, 'utf8')).toBe('new-a\n');
    expect(await readFile(second, 'utf8')).toBe('new-b\n');
    expect(await readFile(third, 'utf8')).toBe('new-c\n');
    expect(await readTransientFiles()).toEqual([]);
  });

  it('备份清理失败不再触发回滚：事务报成功，两个文件都保留新内容（ROB-04 数据丢失回归）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = await writeFixture(path.join(tempRoot, 'a.md'), 'old-a\n');
    const second = await writeFixture(path.join(tempRoot, 'b.md'), 'old-b\n');

    // 只让 b 的备份删除失败：a 的备份会在 Promise.all 里被成功删掉。
    // 修复前：清理失败 → 进入回滚 → a 先被删新文件、再因备份已删无法恢复 → 新旧两版都没了。
    fsFaults.rmShouldFail = (target) =>
      target.endsWith('.bak') && path.basename(target).startsWith('b.md.');

    const ids = await persistAdminFileTransaction([
      { id: 'a', filePath: first, content: 'new-a\n' },
      { id: 'b', filePath: second, content: 'new-b\n' }
    ]);

    expect(ids).toEqual(['a', 'b']);
    expect(await readFile(first, 'utf8')).toBe('new-a\n');
    expect(await readFile(second, 'utf8')).toBe('new-b\n');
    expect(await readTransientFiles()).toEqual([
      expect.stringMatching(/^b\.md\..*\.bak$/u)
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('备份文件清理失败'),
      expect.anything()
    );
    warn.mockRestore();
  });

  it('提交中途失败：回滚恢复两个文件的旧内容并清理临时文件', async () => {
    const first = await writeFixture(path.join(tempRoot, 'a.md'), 'old-a\n');
    const second = await writeFixture(path.join(tempRoot, 'b.md'), 'old-b\n');

    // 第二个文件「安装新内容」那一步失败（改目标路径），前面的文件已经提交。
    fsFaults.renameShouldFail = (target, source) =>
      target.endsWith(`${path.sep}b.md`) && source.endsWith('.tmp');

    await expect(
      persistAdminFileTransaction([
        { id: 'a', filePath: first, content: 'new-a\n' },
        { id: 'b', filePath: second, content: 'new-b\n' }
      ])
    ).rejects.toThrow(/ENOSPC/);

    expect(await readFile(first, 'utf8')).toBe('old-a\n');
    expect(await readFile(second, 'utf8')).toBe('old-b\n');
    expect(await readTransientFiles()).toEqual([]);
  });

  it('回滚时备份已被清掉：保留新内容，不把唯一副本删掉', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = await writeFixture(path.join(tempRoot, 'a.md'), 'old-a\n');
    const second = await writeFixture(path.join(tempRoot, 'b.md'), 'old-b\n');

    fsFaults.renameShouldFail = (target, source) =>
      target.endsWith(`${path.sep}b.md`) && source.endsWith('.tmp');
    // 模拟「a 的备份已被前一轮清理删掉」：第二个文件提交失败、进入回滚之前删掉 a 的备份。
    fsFaults.beforeRenameFailure = async () => {
      const entries = await readdir(tempRoot);
      const backupName = entries.find(
        (name) => name.startsWith('a.md.') && name.endsWith('.bak')
      );
      if (backupName) await rm(path.join(tempRoot, backupName), { force: true });
    };

    await expect(
      persistAdminFileTransaction([
        { id: 'a', filePath: first, content: 'new-a\n' },
        { id: 'b', filePath: second, content: 'new-b\n' }
      ])
    ).rejects.toThrow(/ENOSPC/);

    // b 有备份 → 恢复旧内容；a 的备份已不在 → 保留刚写入的新内容（而不是删成两版都没有）。
    expect(await readFile(second, 'utf8')).toBe('old-b\n');
    expect(await readFile(first, 'utf8')).toBe('new-a\n');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('找不到备份'));
    warn.mockRestore();
  });

  it('暂存阶段失败：不碰已有文件，也不留临时文件', async () => {
    const first = await writeFixture(path.join(tempRoot, 'a.md'), 'old-a\n');

    await expect(
      persistAdminFileTransaction([
        { id: 'a', filePath: first, content: 'new-a\n' },
        {
          id: 'b',
          filePath: path.join(tempRoot, 'missing-dir', 'b.md'),
          content: 'new-b\n'
        }
      ])
    ).rejects.toThrow(/ENOENT/);

    expect(await readFile(first, 'utf8')).toBe('old-a\n');
    expect(await readTransientFiles()).toEqual([]);
  });
});

describe('ROB-07 集合清单读取失败不再静默变成空集合', () => {
  const writeBlogEntry = async (entryId: string, title: string, date: string): Promise<string> =>
    writeFixture(
      path.join(tempRoot, 'content', 'blog', ...entryId.split('/'), 'index.md'),
      ['---', `title: ${title}`, `date: ${date}`, '---', '', '正文。', ''].join('\n')
    );

  it('根级 Markdown：抛带集合上下文的错误，不返回 []', async () => {
    await writeBlogEntry('alpha', 'Alpha', '2026-01-01');
    await writeFixture(path.join(tempRoot, 'content', 'blog', 'root.md'), '---\ntitle: 根级\n---\n');

    const error = await listAdminCollectionSourceFiles('blog').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AdminContentCollectionSourceListError);
    expect((error as AdminContentCollectionSourceListError).collection).toBe('blog');
    expect((error as Error).message).toContain('无法读取 blog 集合的条目清单');
    expect((error as Error).message).toContain('根级 Markdown');
    expect((error as Error).cause).toBeInstanceOf(Error);
  });

  it('同目录多个候选主文件：同样抛错而不是空清单', async () => {
    await writeFixture(
      path.join(tempRoot, 'content', 'blog', 'ambiguous', 'one.md'),
      '---\nentry: true\ntitle: One\n---\n'
    );
    await writeFixture(
      path.join(tempRoot, 'content', 'blog', 'ambiguous', 'two.md'),
      '---\nentry: true\ntitle: Two\n---\n'
    );

    await expect(listAdminCollectionSourceFiles('blog')).rejects.toThrow(/多个/);
    await expect(loadAdminContentSourceManifest()).rejects.toBeInstanceOf(
      AdminContentCollectionSourceListError
    );
  });

  it('目录不存在 / 只有 `_order.json` 仍返回空清单（合法空集合不报错）', async () => {
    await writeFixture(
      path.join(tempRoot, 'content', 'blog', '_order.json'),
      JSON.stringify({ schema: 1, updatedAt: '2026-11-29T10:00:00+08:00', order: [] })
    );

    expect(await listAdminCollectionSourceFiles('blog')).toEqual([]);
    expect(await listAdminCollectionSourceFiles('devlog')).toEqual([]);

    const state = await readAdminContentOrderState('blog');
    expect(state.units).toEqual([]);
    expect(state.order).toEqual([]);
  });

  it('顺序接口把清单读取失败报成可见 500，而不是静默 200', async () => {
    await writeBlogEntry('alpha', 'Alpha', '2026-01-01');
    await writeFixture(path.join(tempRoot, 'content', 'blog', 'root.md'), '---\ntitle: 根级\n---\n');
    const orderPath = path.join(tempRoot, 'content', 'blog', '_order.json');

    const { POST } = await import('../src/pages/api/admin/content/order');
    const url = 'http://127.0.0.1:4321/api/admin/content/order';
    const response = await POST({
      request: createJsonRequest(url, {
        collection: 'blog',
        operation: 'apply',
        revision: 'stale-revision',
        pinned: [],
        order: []
      }),
      url: new URL(url)
    } as never);

    expect(response.status).toBe(500);
    const payload = JSON.parse(await response.text()) as { ok: boolean; errors: string[] };
    expect(payload.ok).toBe(false);
    // 可见错误（路由沿用固定文案，原始异常只进服务端日志）：不再是 200 + 清空后的 `_order.json`。
    expect(payload.errors.join('\n')).toContain('写入顺序文件失败');
    await expect(readFile(orderPath, 'utf8')).rejects.toThrow(/ENOENT/);
  });

  it('ROB-07 回归：清单读取失败时顺序写入被拒绝，`_order.json` 逐字节不变', async () => {
    await writeBlogEntry('alpha', 'Alpha', '2026-01-01');
    await writeBlogEntry('beta', 'Beta', '2026-02-01');
    const orderPath = await writeFixture(
      path.join(tempRoot, 'content', 'blog', '_order.json'),
      JSON.stringify(
        {
          schema: 1,
          updatedAt: '2026-11-29T10:00:00+08:00',
          pinned: ['slug:alpha'],
          order: ['slug:beta']
        },
        null,
        2
      ) + '\n'
    );
    // 任何会抛错的集合状态：这里用根级 Markdown。
    await writeFixture(path.join(tempRoot, 'content', 'blog', 'root.md'), '---\ntitle: 根级\n---\n');
    const before = await readFile(orderPath, 'utf8');

    // 修复前：units 变成 [] → revision 按空集合重算 → 客户端提交 `order: []` 恰好通过校验 →
    // `_order.json` 被覆盖成 `pinned: [], order: []`（置顶与手排全丢，且没有任何错误提示）。
    await expect(readAdminContentOrderState('blog')).rejects.toBeInstanceOf(
      AdminContentCollectionSourceListError
    );
    await expect(
      applyAdminContentOrderChange({
        collection: 'blog',
        operation: 'apply',
        revision: 'stale-revision',
        pinned: [],
        pinnedProvided: true,
        order: []
      })
    ).rejects.toBeInstanceOf(AdminContentCollectionSourceListError);

    expect(await readFile(orderPath, 'utf8')).toBe(before);
  });
});
