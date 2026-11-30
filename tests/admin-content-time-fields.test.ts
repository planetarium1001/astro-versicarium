import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * ac-17：时间字段的自动维护（创建写 `createdAt`、保存刷新 `updatedAt` 且 `updateCount` +1、
 * 手改不计数、缺失按未知/0），以及 `content.config.ts` 真的接受这四个字段。
 */

vi.mock('astro:content', () => ({
  defineCollection: <T>(config: T): T => config
}));

vi.mock('astro/zod', async () => {
  const actual = await import('zod');
  return { z: actual.z };
});

import { resolveAutoTimeFields } from '../src/lib/admin-console/content-write-plan';

const NOW = '2026-11-27 18:05';

describe('ac-17 创建时写 createdAt', () => {
  it('新条目落盘 createdAt=now、updateCount=0', () => {
    const result = resolveAutoTimeFields({
      disk: null,
      next: { title: '新文章', date: '2026-11-27' },
      now: NOW
    });

    expect(result.created).toBe(true);
    expect(result.next).toMatchObject({
      title: '新文章',
      date: '2026-11-27',
      createdAt: NOW,
      updateCount: 0
    });
    expect(result.touched).toEqual(['createdAt', 'updateCount']);
  });

  it('作者在新建时就给了 createdAt / updateCount 时不覆盖', () => {
    const result = resolveAutoTimeFields({
      disk: null,
      next: { title: '新文章', date: '2026-11-27', createdAt: '2026-01-01', updateCount: 4 },
      now: NOW
    });

    expect(result.next).toMatchObject({ createdAt: '2026-01-01', updateCount: 4 });
    expect(result.touched).toEqual([]);
    expect(result.manualEdited).toEqual(['updateCount']);
  });
});

describe('ac-17 保存时按 diff 维护 updatedAt / updateCount', () => {
  it('确有 diff 时 updatedAt=now、updateCount 旧值 +1', () => {
    const result = resolveAutoTimeFields({
      disk: {
        title: '旧标题',
        date: '2026-11-01',
        createdAt: '2026-11-01 09:00',
        updatedAt: '2026-11-10 10:00',
        updateCount: 2
      },
      next: { title: '新标题', date: '2026-11-01' },
      now: NOW
    });

    expect(result.hasDiff).toBe(true);
    expect(result.next).toMatchObject({
      title: '新标题',
      createdAt: '2026-11-01 09:00',
      updatedAt: NOW,
      updateCount: 3
    });
    expect(result.touched).toEqual(['updatedAt', 'updateCount']);
  });

  it('没有 diff 时一个自动字段都不写（打开再保存不产生 diff）', () => {
    const disk = { title: '标题', date: '2026-11-01', updateCount: 1 };
    const result = resolveAutoTimeFields({
      disk,
      next: { title: '标题', date: '2026-11-01' },
      now: NOW
    });

    expect(result.hasDiff).toBe(false);
    expect(result.touched).toEqual([]);
    expect(result.next).toEqual({ title: '标题', date: '2026-11-01' });
  });

  it('连续两次保存各 +1（第二次仍按磁盘值递增）', () => {
    const first = resolveAutoTimeFields({
      disk: { title: 'A', date: '2026-11-01' },
      next: { title: 'B', date: '2026-11-01' },
      now: NOW
    });
    expect(first.next.updateCount).toBe(1);

    const second = resolveAutoTimeFields({
      disk: { ...first.next },
      next: { title: 'C', date: '2026-11-01' },
      now: '2026-11-28 09:00'
    });
    expect(second.next.updateCount).toBe(2);
  });

  it('缺失 updateCount 按 0 起算，缺失 updatedAt 直接写 now', () => {
    const result = resolveAutoTimeFields({
      disk: { title: 'A', date: '2026-11-01' },
      next: { title: 'B', date: '2026-11-01' },
      now: NOW
    });

    expect(result.next).toMatchObject({ updatedAt: NOW, updateCount: 1 });
  });

  it('非法 updateCount（非整数/负数）按 0 处理', () => {
    const result = resolveAutoTimeFields({
      disk: { title: 'A', date: '2026-11-01', updateCount: 'not-a-number' },
      next: { title: 'B', date: '2026-11-01' },
      now: NOW
    });

    expect(result.next.updateCount).toBe(1);
  });
});

describe('ac-17 手改时间字段不计数、不被覆盖', () => {
  it('手改 updatedAt：保留作者值，updateCount 不 +1', () => {
    const result = resolveAutoTimeFields({
      disk: {
        title: '旧标题',
        date: '2026-11-01',
        updatedAt: '2026-11-10 10:00',
        updateCount: 5
      },
      next: {
        title: '新标题',
        date: '2026-11-01',
        updatedAt: '2026-11-20 08:00'
      },
      now: NOW
    });

    expect(result.next.updatedAt).toBe('2026-11-20 08:00');
    expect(result.next.updateCount).toBeUndefined();
    expect(result.touched).toEqual([]);
    expect(result.manualEdited).toEqual(['updatedAt']);
  });

  it('手改 updateCount：保留作者值，updatedAt 不被刷新', () => {
    const result = resolveAutoTimeFields({
      disk: { title: 'A', date: '2026-11-01', updatedAt: '2026-11-10 10:00', updateCount: 1 },
      next: { title: 'B', date: '2026-11-01', updateCount: 9 },
      now: NOW
    });

    expect(result.next.updateCount).toBe(9);
    expect(result.next.updatedAt).toBeUndefined();
    expect(result.manualEdited).toEqual(['updateCount']);
  });

  it('提交值与磁盘一致时不算手改，照常自动维护', () => {
    const result = resolveAutoTimeFields({
      disk: { title: 'A', date: '2026-11-01', updatedAt: '2026-11-10 10:00', updateCount: 1 },
      next: {
        title: 'B',
        date: '2026-11-01',
        updatedAt: '2026-11-10 10:00',
        updateCount: 1
      },
      now: NOW
    });

    expect(result.next.updatedAt).toBe(NOW);
    expect(result.next.updateCount).toBe(2);
    expect(result.manualEdited).toEqual([]);
  });
});

describe('ac-17 content.config.ts 接受 createdAt / updateCount', () => {
  afterEach(() => {
    vi.resetModules();
  });

  it('blog / projects / devlog 的 schema 都接受这两个字段并保留值', async () => {
    const { collections } = await import('../src/content.config');
    const z = (await import('astro/zod')).z;
    const imageStub = () => z.string();

    const blogSchema = (collections.blog as unknown as {
      schema: (context: { image: typeof imageStub }) => { safeParse: (value: unknown) => any };
    }).schema({ image: imageStub });
    const blog = blogSchema.safeParse({
      title: '文章',
      date: '2026-11-01',
      createdAt: '2026-11-01 09:00',
      updateCount: 3
    });
    expect(blog.success).toBe(true);
    expect(blog.data.createdAt).toBe('2026-11-01 09:00');
    expect(blog.data.updateCount).toBe(3);

    const projectsSchema = (collections.projects as unknown as {
      schema: (context: { image: typeof imageStub }) => { safeParse: (value: unknown) => any };
    }).schema({ image: imageStub });
    const project = projectsSchema.safeParse({
      title: '项目',
      date: '2026-11-01',
      createdAt: '2026-10-01',
      updateCount: 0
    });
    expect(project.success).toBe(true);
    expect(project.data.createdAt).toBe('2026-10-01');
    expect(project.data.updateCount).toBe(0);

    // devlog 的 schema 不是工厂函数，直接是 zod 对象
    const devlog = (collections.devlog as unknown as {
      schema: { safeParse: (value: unknown) => any };
    }).schema.safeParse({
      title: '开发日志',
      project: '项目',
      date: '2026-11-01',
      createdAt: '2026-11-01',
      updateCount: 1
    });
    expect(devlog.success).toBe(true);
    expect(devlog.data.updateCount).toBe(1);
  });

  it('缺失这两个字段时仍然是合法条目（按未知 / 0 处理）', async () => {
    const { collections } = await import('../src/content.config');
    const z = (await import('astro/zod')).z;
    const imageStub = () => z.string();
    const blogSchema = (collections.blog as unknown as {
      schema: (context: { image: typeof imageStub }) => { safeParse: (value: unknown) => any };
    }).schema({ image: imageStub });

    const parsed = blogSchema.safeParse({ title: '文章', date: '2026-11-01' });
    expect(parsed.success).toBe(true);
    expect(parsed.data.createdAt).toBeUndefined();
    expect(parsed.data.updateCount).toBeUndefined();
  });
});

describe('ac-18 条目级日期显示设置降级 legacy', () => {
  // 只扫写作/列表侧 UI：主题设置页脚本里的 `cardDateDisplay` / `dateGranularity` 是
  // 站点级「日期显示」设置项（ac-18 明确保留），不属于条目级控件。
  const ADMIN_UI_ROOTS = ['src/components/admin', 'src/pages/admin'];
  const LEGACY_ITEM_LEVEL_FIELDS = ['articleDateDisplay', 'cardDateDisplay', 'dateGranularity'];

  it('后台 UI 不再出现条目级三个日期显示控件（只保留站点级入口）', async () => {
    const { readdir, readFile } = await import('node:fs/promises');
    const path = await import('node:path');

    const walk = async (dir: string): Promise<string[]> => {
      const entries = await readdir(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...(await walk(full)));
        } else if (/\.(?:ts|svelte|astro|mjs)$/u.test(entry.name)) {
          files.push(full);
        }
      }
      return files;
    };

    const offenders: string[] = [];
    for (const root of ADMIN_UI_ROOTS) {
      for (const file of await walk(path.join(process.cwd(), root))) {
        const source = await readFile(file, 'utf8');
        for (const field of LEGACY_ITEM_LEVEL_FIELDS) {
          if (source.includes(field)) offenders.push(`${file} -> ${field}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('frontmatter-layout 的字段矩阵不含这三个 legacy 字段', async () => {
    const { getFrontmatterLayout } = await import('../src/lib/admin-console/frontmatter-layout');
    const layout = getFrontmatterLayout('blog');
    expect(layout).not.toBeNull();
    const fields = new Set(
      (layout?.groups ?? []).flatMap((group) => [...group.fields])
    );
    for (const field of LEGACY_ITEM_LEVEL_FIELDS) {
      expect(fields.has(field)).toBe(false);
    }
    expect(fields.has('date')).toBe(true);
    expect(fields.has('publishedAt')).toBe(true);
  });
});
