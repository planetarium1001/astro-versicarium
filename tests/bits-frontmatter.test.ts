import { describe, expect, it } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createJsonRequest, setupAdminContentWriteFixture } from './admin-content-write-fixture';

/**
 * bits 条目 frontmatter 的 timezone 落盘契约（ac-7）。
 *
 * 这里走真实写盘路径（API → 写盘计划 → patchMarkdownFrontmatter → 磁盘），
 * 与 `tests/bits-editor-timezone.test.ts` 的补丁级断言互补：
 * - 写入只在确有覆盖时多出一行，其它 frontmatter 行与正文原样保留；
 * - 未改动保存零 diff（dryRun 的 changedFields 为空，文件字节不变）；
 * - 切回跟随站点删除该行；
 * - 非法 IANA 拒绝保存，文件不动。
 */

type SaveResponse = { status: number; payload: Record<string, any> };

const bitsRoot = (root: string): string => path.join(root, 'content', 'bits');

const writeBitsEntry = async (
  root: string,
  entryId: string,
  lines: readonly string[]
): Promise<string> => {
  const directory = path.join(bitsRoot(root), ...entryId.split('/'));
  await mkdir(directory, { recursive: true });
  const filePath = path.join(directory, 'index.md');
  await writeFile(filePath, ['---', ...lines, '---', '', 'Bits 正文。', ''].join('\n'), 'utf8');
  return filePath;
};

const BASE_LINES = [
  'title: Frontmatter Bit',
  'date: 2026-12-01T09:30:00+08:00',
  'tags:',
  '  - 日常',
  'draft: false'
] as const;

const saveEntry = async (body: Record<string, unknown>): Promise<SaveResponse> => {
  const { POST } = await import('../src/pages/api/admin/content/entry');
  const response = await POST({
    request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', body),
    url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
  } as never);
  return { status: response.status, payload: JSON.parse(await response.text()) };
};

const readPayloadFor = async (entryId: string) => {
  const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
  const payload = await readAdminContentEntryEditorPayload('bits', entryId);
  if (payload.collection !== 'bits') throw new Error('Expected bits payload');
  return payload;
};

describe('bits frontmatter：timezone 写回契约（ac-7）', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  it('编辑器 payload 原样回显磁盘上的 timezone（含非法历史值）', async () => {
    await writeBitsEntry(getTempRoot(), 'tz-payload', [...BASE_LINES, 'timezone: Asia/Tokyo']);

    const payload = await readPayloadFor('tz-payload');

    expect(payload.values.timezone).toBe('Asia/Tokyo');
    expect(payload.values.date).toBe('2026-12-01T09:30:00+08:00');
  });

  it('保存覆盖：只多出 timezone 一行，其它 frontmatter 行与正文原样保留', async () => {
    const filePath = await writeBitsEntry(getTempRoot(), 'tz-write', BASE_LINES);
    const before = await readFile(filePath, 'utf8');
    const current = await readPayloadFor('tz-write');

    const saved = await saveEntry({
      collection: 'bits',
      entryId: 'tz-write',
      revision: current.revision,
      frontmatter: { ...current.values, timezone: 'Asia/Tokyo' }
    });

    expect(saved.status).toBe(200);
    expect(saved.payload.ok).toBe(true);
    expect(saved.payload.result.changedFields).toEqual(['timezone']);
    expect(saved.payload.payload.values.timezone).toBe('Asia/Tokyo');

    const after = await readFile(filePath, 'utf8');
    const { splitMarkdownFrontmatter } = await import('../src/lib/frontmatter');
    const beforeSection = splitMarkdownFrontmatter(before);
    const afterSection = splitMarkdownFrontmatter(after);

    expect(after).toContain('timezone: Asia/Tokyo');
    expect(after).toContain('date: 2026-12-01T09:30:00+08:00');
    expect(after).toContain('title: Frontmatter Bit');
    expect(afterSection.bodyText).toBe(beforeSection.bodyText);
    // 除新增 timezone 行外，frontmatter 的其它行一字未动。
    const stripTimezoneLine = (block: string): string =>
      block
        .split(/\r?\n/u)
        .filter((line) => !/^timezone:/u.test(line))
        .join('\n');
    expect(stripTimezoneLine(afterSection.frontmatterBlock))
      .toBe(stripTimezoneLine(beforeSection.frontmatterBlock));
  });

  it('未改动保存：dryRun 零 diff，磁盘文件字节不变', async () => {
    const filePath = await writeBitsEntry(getTempRoot(), 'tz-stable', [...BASE_LINES, 'timezone: Asia/Tokyo']);
    const before = await readFile(filePath, 'utf8');
    const current = await readPayloadFor('tz-stable');

    const dryRun = await saveEntry({
      collection: 'bits',
      entryId: 'tz-stable',
      revision: current.revision,
      frontmatter: current.values
    });

    expect(dryRun.status).toBe(200);
    expect(dryRun.payload.result.changedFields).toEqual([]);
    expect(await readFile(filePath, 'utf8')).toBe(before);
  });

  it('切回跟随站点：删除 timezone 行，日期行保留', async () => {
    const filePath = await writeBitsEntry(getTempRoot(), 'tz-clear', [...BASE_LINES, 'timezone: Asia/Tokyo']);
    const current = await readPayloadFor('tz-clear');

    const saved = await saveEntry({
      collection: 'bits',
      entryId: 'tz-clear',
      revision: current.revision,
      frontmatter: { ...current.values, timezone: '' }
    });

    expect(saved.status).toBe(200);
    expect(saved.payload.result.changedFields).toEqual(['timezone']);

    const after = await readFile(filePath, 'utf8');
    expect(after).not.toContain('timezone:');
    expect(after).toContain('date: 2026-12-01T09:30:00+08:00');
  });

  it('非法 IANA：返回 timezone 字段级 issue，文件不动', async () => {
    const filePath = await writeBitsEntry(getTempRoot(), 'tz-invalid', BASE_LINES);
    const before = await readFile(filePath, 'utf8');
    const current = await readPayloadFor('tz-invalid');

    const saved = await saveEntry({
      collection: 'bits',
      entryId: 'tz-invalid',
      revision: current.revision,
      frontmatter: { ...current.values, timezone: 'Mars/Olympus' }
    });

    expect(saved.status).toBe(400);
    expect(saved.payload.ok).toBe(false);
    expect(saved.payload.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'timezone',
          message: 'timezone 必须是 IANA 时区（示例：Asia/Shanghai）'
        })
      ])
    );
    expect(await readFile(filePath, 'utf8')).toBe(before);
  });
});
