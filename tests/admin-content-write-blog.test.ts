import { describe, expect, it } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  createJsonRequest,
  omitPublishedAt,
  omitUpdatedAt,
  setupAdminContentWriteFixture
} from './admin-content-write-fixture';

/** frontmatter 里某个顶层标量的原文；用来断言自动时间字段真的落了盘。 */
const readFrontmatterScalar = (source: string, key: string): string | undefined =>
  new RegExp(`^${key}: (.+)$`, 'm').exec(source)?.[1];

/**
 * ac-17：确有 diff 的保存会把 `updatedAt` 刷成站点时区「此刻」、`updateCount` 旧值 +1。
 * `window` 是保存前后各采样一次的 `formatSiteNowDateTimeText()`，避免用例恰好跨分钟边界时误报，
 * 但仍要求落盘文本精确等于站点时区写法（不接受任意字符串）。
 */
const expectAutoTimeFieldsRefreshed = (
  source: string,
  window: readonly string[],
  updateCount: number
): void => {
  expect(window, 'updatedAt 应刷新为站点时区此刻').toContain(readFrontmatterScalar(source, 'updatedAt'));
  expect(readFrontmatterScalar(source, 'updateCount'), 'updateCount 应为旧值 +1').toBe(String(updateCount));
};

describe('admin content blog write contract', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  it('supports dry-run and real writes for blog frontmatter without changing body', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const nextValues = {
      ...current.values,
      title: 'Edited blog',
      tagsText: 'astro\nadmin'
    };

    const dryRunResponse = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: nextValues
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(dryRunResponse.status).toBe(200);
    const dryRunPayload = JSON.parse(await dryRunResponse.text());
    expect(dryRunPayload.ok).toBe(true);
    expect(dryRunPayload.dryRun).toBe(true);
    expect(dryRunPayload.result.changedFields).toEqual(['title', 'tags', 'updatedAt', 'updateCount']);

    const before = await readFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'), 'utf8');

    const writeResponse = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: nextValues
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(writeResponse.status).toBe(200);
    const writePayload = JSON.parse(await writeResponse.text());
    expect(writePayload.ok).toBe(true);
    expect(writePayload.result.written).toBe(true);

    const after = await readFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'), 'utf8');
    expect(after).toContain('title: Edited blog');
    expect(after).toContain('tags:');
    expect(after.endsWith('# blog\n\n正文保持不变。\n')).toBe(true);
    expect(after).not.toBe(before);
  });

  it('normalizes legacy blog datetime dates to a date-only field without deriving publishedAt', async () => {
    const legacyDirectory = path.join(getTempRoot(), 'content', 'blog', 'legacy-datetime');
    await mkdir(legacyDirectory, { recursive: true });
    const legacyPath = path.join(legacyDirectory, 'index.md');
    await writeFile(
      legacyPath,
      [
        '---',
        'title: Legacy Datetime',
        'date: 2024-11-23T18:00:00+08:00',
        'draft: false',
        '---',
        '',
        'legacy body',
        ''
      ].join('\n'),
      'utf8'
    );

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'legacy-datetime');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'legacy-datetime',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          title: 'Legacy Datetime Updated'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['title', 'date', 'updatedAt', 'updateCount']);

    const after = await readFile(legacyPath, 'utf8');
    expect(after).toContain('title: Legacy Datetime Updated');
    expect(after).toContain('date: 2024-11-23');
    expect(after).not.toContain('publishedAt:');
    expect(after).not.toContain('date: 2024-11-23T18:00:00+08:00');
  });

  it('preserves explicit publishedAt when older blog payloads omit the field', async () => {
    const legacyDirectory = path.join(getTempRoot(), 'content', 'blog', 'legacy-published');
    await mkdir(legacyDirectory, { recursive: true });
    const legacyPath = path.join(legacyDirectory, 'index.md');
    await writeFile(
      legacyPath,
      [
        '---',
        'title: Legacy Published',
        'date: 2024-11-23',
        'publishedAt: 2024-11-23T18:00:00+08:00',
        'draft: false',
        '---',
        '',
        'legacy body',
        ''
      ].join('\n'),
      'utf8'
    );

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'legacy-published');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'legacy-published',
        revision: current.revision,
        frontmatter: {
          ...omitPublishedAt(current.values),
          title: 'Legacy Payload Updated'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['title', 'updatedAt', 'updateCount']);

    const after = await readFile(legacyPath, 'utf8');
    expect(after).toContain('title: Legacy Payload Updated');
    expect(after).toContain('date: 2024-11-23');
    expect(after).toContain('publishedAt: 2024-11-23T18:00:00+08:00');
  });

  it('does not create publishedAt when older blog payloads omit it for date-only entries', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...omitPublishedAt(current.values),
          title: 'Date Only Legacy Payload'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['title', 'updatedAt', 'updateCount']);

    const after = await readFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'), 'utf8');
    expect(after).toContain('title: Date Only Legacy Payload');
    expect(after).toContain('date: 2026-03-18');
    expect(after).not.toContain('publishedAt:');
  });

  it('writes explicit blog publishedAt without forcing date datetime syntax', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          publishedAt: '2026-03-18T19:30:00+08:00'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['publishedAt', 'updatedAt', 'updateCount']);

    const after = await readFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'), 'utf8');
    expect(after).toContain('date: 2026-03-18');
    expect(after).toContain('publishedAt: 2026-03-18T19:30:00+08:00');
  });

  it('keeps blog date independent from an explicit publishedAt', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          date: '2026-03-18',
          publishedAt: '2026-03-19T00:30:00+08:00'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['publishedAt', 'updatedAt', 'updateCount']);

    const after = await readFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'), 'utf8');
    expect(after).toContain('date: 2026-03-18');
    expect(after).toContain('publishedAt: 2026-03-19T00:30:00+08:00');
  });

  it('accepts every supported publishedAt form through the write API', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    for (const publishedAt of [
      '2026-11-09',
      '2026-11-09 14:30',
      '2026-11-09T14:30',
      '2026-11-09T06:30Z',
      '2026-11-09T14:30+08:00'
    ]) {
      const current = await readAdminContentEntryEditorPayload('blog', 'demo');
      const response = await POST({
        request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
          collection: 'blog',
          entryId: 'demo',
          revision: current.revision,
          frontmatter: {
            ...current.values,
            publishedAt
          }
        }),
        url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
      } as never);

      expect(response.status, publishedAt).toBe(200);
      const payload = JSON.parse(await response.text());
      expect(payload.ok, publishedAt).toBe(true);
      expect(payload.result.changedFields, publishedAt).toEqual(['publishedAt', 'updatedAt', 'updateCount']);
    }
  });

  it('rejects updatedAt earlier than the blog date even when publishedAt is later', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          date: '2026-03-18',
          publishedAt: '2026-03-19T00:30:00+08:00',
          updatedAt: '2026-03-17'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(400);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'updatedAt'
        })
      ])
    );
  });

  it('allows blog authors to explicitly clear publishedAt', async () => {
    const BlogPath = path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md');
    await writeFile(
      BlogPath,
      [
        '---',
        'title: Demo blog',
        'date: 2026-03-18',
        'publishedAt: 2026-03-18T19:30:00+08:00',
        'draft: false',
        '---',
        '',
        '# blog',
        ''
      ].join('\n'),
      'utf8'
    );

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          publishedAt: ''
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['publishedAt', 'updatedAt', 'updateCount']);

    const after = await readFile(BlogPath, 'utf8');
    expect(after).toContain('date: 2026-03-18');
    expect(after).not.toContain('publishedAt:');
  });

  it('rejects impossible blog publishedAt calendar dates before writing', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          publishedAt: '2026-02-31T19:30:00+08:00'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(400);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'publishedAt'
        })
      ])
    );
  });

  it('writes blog updatedAt with the time part kept', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          updatedAt: '2026-03-20T22:30:00+08:00'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['updatedAt']);
    expect(payload.payload.values.updatedAt).toBe('2026-03-20 22:30');

    const after = await readFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'), 'utf8');
    expect(after).toContain('updatedAt: 2026-03-20 22:30');
    // ac-17：作者显式改了 updatedAt 就整块交还作者，不覆盖也不计数（原文件没有 updateCount，仍不该被写入）。
    expect(after).not.toContain('updateCount:');
  });

  it('refreshes updatedAt to the site-time now when the author did not touch the field', async () => {
    const BlogPath = path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md');
    await writeFile(
      BlogPath,
      [
        '---',
        'title: Demo blog',
        'date: 2026-03-18',
        'updatedAt: 2026-03-20T22:30:00+08:00',
        'draft: false',
        '---',
        '',
        '# blog',
        ''
      ].join('\n'),
      'utf8'
    );

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { formatSiteNowDateTimeText } = await import('../src/lib/admin-console/datetime-field');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    if (current.collection !== 'blog') throw new Error('Expected blog editor payload');
    // 未改动时间字段时前端把原文原样提交回来；但这次保存确有 frontmatter diff，
    // ac-17 要求刷新 updatedAt 为站点时区此刻、updateCount 旧值 +1（旧契约的「保留原文本」已反转）。
    expect(current.values.updatedAt).toBe('2026-03-20T22:30:00+08:00');

    const nowBefore = formatSiteNowDateTimeText();
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          title: 'Untouched UpdatedAt'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['title', 'updatedAt', 'updateCount']);

    const nowAfter = formatSiteNowDateTimeText();
    const after = await readFile(BlogPath, 'utf8');
    expect(after).toContain('title: Untouched UpdatedAt');
    expect(after).not.toContain('updatedAt: 2026-03-20T22:30:00+08:00');
    expectAutoTimeFieldsRefreshed(after, [nowBefore, nowAfter], 1);
  });

  it('round-trips untouched UTC publishedAt while refreshing updatedAt', async () => {
    const BlogPath = path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md');
    const source = [
      '---',
      'title: Demo blog',
      'date: 2026-11-09',
      'publishedAt: 2026-11-09T03:44:53Z',
      'updatedAt: 2026-11-10T03:44:53Z',
      'draft: false',
      '---',
      '',
      '# blog',
      ''
    ].join('\n');
    await writeFile(BlogPath, source, 'utf8');

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { formatSiteNowDateTimeText } = await import('../src/lib/admin-console/datetime-field');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    if (current.collection !== 'blog') throw new Error('Expected blog editor payload');
    // 后台展示层按站点时区换算（2026-11-09T03:44:53Z = 11:44:53），但编辑器值仍是原文。
    expect(current.values.publishedAt).toBe('2026-11-09T03:44:53Z');
    expect(current.values.updatedAt).toBe('2026-11-10T03:44:53Z');

    const nowBefore = formatSiteNowDateTimeText();
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          title: 'UTC Untouched'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['title', 'updatedAt', 'updateCount']);

    const nowAfter = formatSiteNowDateTimeText();
    const after = await readFile(BlogPath, 'utf8');
    // 作者没碰的 publishedAt 原文照旧；updatedAt 属于自动维护字段，按 ac-17 刷新为站点时区此刻。
    expect(after).toContain('publishedAt: 2026-11-09T03:44:53Z');
    expect(after).not.toContain('updatedAt: 2026-11-10T03:44:53Z');
    expectAutoTimeFieldsRefreshed(after, [nowBefore, nowAfter], 1);
  });

  it('refreshes updatedAt when older blog payloads omit the field', async () => {
    const BlogPath = path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md');
    await writeFile(
      BlogPath,
      [
        '---',
        'title: Demo blog',
        'date: 2026-03-18',
        'updatedAt: 2026-03-20',
        'draft: false',
        '---',
        '',
        '# blog',
        ''
      ].join('\n'),
      'utf8'
    );

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { formatSiteNowDateTimeText } = await import('../src/lib/admin-console/datetime-field');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const nowBefore = formatSiteNowDateTimeText();
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...omitUpdatedAt(current.values),
          title: 'UpdatedAt Legacy Payload'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['title', 'updatedAt', 'updateCount']);

    const nowAfter = formatSiteNowDateTimeText();
    const after = await readFile(BlogPath, 'utf8');
    expect(after).toContain('title: UpdatedAt Legacy Payload');
    // payload 省略 updatedAt 时不再是「保留旧文本」：ac-17 刷新为站点时区此刻并计数。
    expect(after).not.toContain('updatedAt: 2026-03-20');
    expectAutoTimeFieldsRefreshed(after, [nowBefore, nowAfter], 1);
  });

  it('rejects preserved updatedAt earlier than the blog date', async () => {
    const BlogPath = path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md');
    await writeFile(
      BlogPath,
      [
        '---',
        'title: Demo blog',
        'date: 2026-03-18',
        'updatedAt: 2026-03-18',
        'draft: false',
        '---',
        '',
        '# blog',
        ''
      ].join('\n'),
      'utf8'
    );

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...omitUpdatedAt(current.values),
          date: '2026-03-19',
          publishedAt: '2026-03-20T00:30:00+08:00'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(400);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'updatedAt'
        })
      ])
    );
  });

  it('repairs semantically invalid current blog frontmatter instead of failing before next validation', async () => {
    const brokenDirectory = path.join(getTempRoot(), 'content', 'blog', 'broken-current');
    await mkdir(brokenDirectory, { recursive: true });
    const BlogPath = path.join(brokenDirectory, 'index.md');
    await writeFile(
      BlogPath,
      [
        '---',
        'title: 42',
        'date: not-a-date',
        'tags:',
        '  - keep',
        '  - 99',
        'draft: "false"',
        'archive: "yes"',
        'cover: 42',
        '---',
        '',
        'broken body',
        ''
      ].join('\n'),
      'utf8'
    );

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');
    const current = await readAdminContentEntryEditorPayload('blog', 'broken-current');
    if (current.collection !== 'blog') {
      throw new Error('Expected blog editor payload');
    }

    const invalidNextResponse = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'broken-current',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          title: 'Still Invalid',
          date: 'not-a-date'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(invalidNextResponse.status).toBe(400);
    const invalidNextPayload = JSON.parse(await invalidNextResponse.text());
    expect(invalidNextPayload.ok).toBe(false);
    expect(invalidNextPayload.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'date' })
      ])
    );

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'broken-current',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          title: 'Repaired blog',
          date: '2026-05-26',
          tagsText: 'fixed',
          draft: false,
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(
      expect.arrayContaining(['title', 'date', 'tags', 'draft'])
    );

    const after = await readFile(BlogPath, 'utf8');
    expect(after).toContain('title: Repaired blog');
    expect(after).toContain('date: 2026-05-26');
    expect(after).toContain('tags:');
    expect(after).toContain('- fixed');
    expect(after).toContain('draft: false');
    // archive 字段不在字段矩阵里：存量行原样保留，不会被改写。
    expect(after).not.toContain('archive: true');
    expect(after).toContain('archive: "yes"');
    expect(after).not.toContain('cover: 42');
  });

  it('supports dry-run and real writes for blog body while preserving frontmatter bytes', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { splitMarkdownFrontmatter } = await import('../src/lib/frontmatter');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const nextBody = ['# blog', '', '正文已经由后台编辑器写入。', ''].join('\n');

    const dryRunResponse = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: current.values,
        body: nextBody
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(dryRunResponse.status).toBe(200);
    const dryRunPayload = JSON.parse(await dryRunResponse.text());
    expect(dryRunPayload.ok).toBe(true);
    expect(dryRunPayload.dryRun).toBe(true);
    expect(dryRunPayload.result.changedFields).toEqual(['body']);

    const before = await readFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'), 'utf8');
    const beforeSection = splitMarkdownFrontmatter(before);

    const writeResponse = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: current.values,
        body: nextBody
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(writeResponse.status).toBe(200);
    const writePayload = JSON.parse(await writeResponse.text());
    expect(writePayload.ok).toBe(true);
    expect(writePayload.result.written).toBe(true);
    expect(writePayload.result.changedFields).toEqual(['body']);
    expect(writePayload.payload.bodyText).toBe(nextBody);

    const after = await readFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'), 'utf8');
    const afterSection = splitMarkdownFrontmatter(after);
    expect(afterSection.frontmatterBlock).toBe(beforeSection.frontmatterBlock);
    expect(afterSection.bodyText).toBe(nextBody);
  });

  it('allows blog saves when local image references exist or are outside the local-relative check', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    await mkdir(path.join(getTempRoot(), 'content', 'blog', 'demo', 'demo-assets'), { recursive: true });
    await writeFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'demo-assets', 'existing.webp'), 'image');
    // 校验器检查 `/images/...` 绝对路径，该文件必须真实存在。
    const publicArchiveDir = path.join(getTempRoot(), 'public', 'images', 'archive');
    await mkdir(publicArchiveDir, { recursive: true });
    await writeFile(path.join(publicArchiveDir, 'demo.webp'), 'image');

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    const nextBody = [
      '# blog',
      '',
      '![Existing](./demo-assets/existing.webp)',
      '![Remote](https://example.com/image.webp)',
      '![Public](/images/archive/demo.webp)',
      '<figure class="hero-figure"><img src="./demo-assets/missing-custom-figure.webp" alt="Custom" /></figure>',
      '<ul class="gallery cols-2"><li><figure><img src="./demo-assets/existing.webp" alt="Existing gallery" /></figure></li></ul>',
      '<ul class="gallery"><li><figure><img src="https://example.com/gallery.webp" alt="Remote gallery" /></figure></li></ul>',
      '<ul class="not-gallery"><li><figure><img src="./demo-assets/missing-custom-gallery.webp" alt="Custom gallery" /></figure></li></ul>',
      '`![Inline code](./demo-assets/missing-inline-code.webp)`',
      '<!-- ![Commented](./demo-assets/missing-comment.webp) -->',
      '```md',
      '![Ignored](./demo-assets/missing-in-code.webp)',
      '```',
      ''
    ].join('\n');

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: current.values,
        body: nextBody
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    expect(payload.result.changedFields).toEqual(['body']);
  });

  it('rejects blog body saves when submitted body references missing local images', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');

    await writeFile(
      path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'),
      [
        '---',
        'title: Demo blog',
        'date: 2026-03-18',
        'draft: false',
        '---',
        '',
        '# blog',
        '',
        '![Missing](./demo-assets/missing.webp)',
        '',
        '<figure class="figure figure--md">',
        '  <img src="./demo-assets/missing-figure.webp" alt="Missing figure" />',
        '</figure>',
        '',
        '<figure class="figure">',
        '  <img src="./demo-assets/missing-rich-caption-figure.webp" alt="Missing rich caption figure" />',
        '  <figcaption><strong>Rich caption</strong></figcaption>',
        '</figure>',
        '',
        '<ul class="gallery cols-2">',
        '  <li><figure><img src="./demo-assets/missing-gallery.webp" alt="Missing gallery" /></figure></li>',
        '</ul>',
        '',
        '```html',
        '<figure class="figure"><img src="./demo-assets/missing-in-code.webp" alt="" /></figure>',
        '```',
        ''
      ].join('\n'),
      'utf8'
    );

    const current = await readAdminContentEntryEditorPayload('blog', 'demo');
    if (current.collection !== 'blog') {
      throw new Error('Expected blog editor payload');
    }

    const frontmatterOnlyResponse = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          title: 'Demo blog Updated'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(frontmatterOnlyResponse.status).toBe(200);
    const frontmatterOnlyPayload = JSON.parse(await frontmatterOnlyResponse.text());
    expect(frontmatterOnlyPayload.ok).toBe(true);
    expect(frontmatterOnlyPayload.result.changedFields).toEqual(['title', 'updatedAt', 'updateCount']);

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: current.values,
        body: current.bodyText
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(400);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.errors).toEqual(
      expect.arrayContaining([
        '正文引用的本地图片不存在：content/blog/demo/demo-assets/missing.webp',
        '正文引用的本地图片不存在：content/blog/demo/demo-assets/missing-figure.webp',
        '正文引用的本地图片不存在：content/blog/demo/demo-assets/missing-rich-caption-figure.webp',
        '正文引用的本地图片不存在：content/blog/demo/demo-assets/missing-gallery.webp'
      ])
    );
    expect(payload.errors).not.toContain(
      '正文引用的本地图片不存在：content/blog/demo/demo-assets/missing-in-code.webp'
    );
    expect(payload.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'body' })
      ])
    );
  });

  it('rejects reserved blog slugs before writing invalid content', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');
    const current = await readAdminContentEntryEditorPayload('blog', 'demo');

    // `tag` 不在保留集里；`page` / `rss.xml` 仍保留。
    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          slug: 'rss.xml'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(400);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'slug'
        })
      ])
    );
  });

  it('accepts the released `tag` slug now that static tag routes are gone', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');
    const current = await readAdminContentEntryEditorPayload('blog', 'demo');

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          slug: 'tag'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
  });

  it('rejects duplicate public blog slugs before writing invalid content', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');
    const current = await readAdminContentEntryEditorPayload('blog', 'demo');

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          slug: 'existing-blog'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(400);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'slug'
        })
      ])
    );
  });

  it('rejects malformed blog frontmatter payloads with field errors instead of 500', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');
    const current = await readAdminContentEntryEditorPayload('blog', 'demo');

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          title: 42
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(400);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'title'
        })
      ])
    );
  });

  it('rejects blog tags that normalize to non-routable archive tag keys', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');
    const current = await readAdminContentEntryEditorPayload('blog', 'demo');

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          tagsText: '..\n合法标签'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(400);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.issues).toEqual([
      expect.objectContaining({
        path: 'tagsText',
        message: expect.stringContaining('".."')
      })
    ]);
  });

  it('rejects stale revisions after the source file changes externally', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');
    const current = await readAdminContentEntryEditorPayload('blog', 'demo');

    await writeFile(
      path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'),
      ['---', 'title: External Change', 'date: 2026-03-18', '---', '', 'changed body', ''].join('\n'),
      'utf8'
    );

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          title: 'Local Change'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(409);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.errors[0]).toContain('外部更新');
    expect(payload.payload.values.title).toBe('External Change');
  });

  it('writes versionGroup and the three series fields through the write API', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');
    const current = await readAdminContentEntryEditorPayload('blog', 'demo');

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          versionGroup: 'theme-introduction',
          versionLabel: 'v2',
          series: 'pc-build',
          seriesName: '折腾主机',
          seriesOrder: '2'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
    } as never);

    expect(response.status).toBe(200);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(true);
    // 版本线字段与系列字段各自独立记录变更，互不覆盖。
    expect(payload.result.changedFields).toEqual([
      'versionGroup',
      'versionLabel',
      'series',
      'seriesName',
      'seriesOrder',
      'updatedAt',
      'updateCount'
    ]);

    const after = await readFile(path.join(getTempRoot(), 'content', 'blog', 'demo', 'index.md'), 'utf8');
    expect(after).toContain('versionGroup: theme-introduction');
    expect(after).toContain('series: pc-build');
    expect(after).toContain('seriesName: 折腾主机');
    expect(after).toContain('seriesOrder: 2');

    const reloaded = await readAdminContentEntryEditorPayload('blog', 'demo');
    expect(reloaded.values).toMatchObject({
      versionGroup: 'theme-introduction',
      series: 'pc-build',
      seriesName: '折腾主机',
      seriesOrder: '2'
    });
  });

  it('rejects a seriesOrder that is not a non-negative integer', async () => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const { POST } = await import('../src/pages/api/admin/content/entry');
    const current = await readAdminContentEntryEditorPayload('blog', 'demo');

    const response = await POST({
      request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1', {
        collection: 'blog',
        entryId: 'demo',
        revision: current.revision,
        frontmatter: {
          ...current.values,
          series: 'pc-build',
          seriesOrder: '-2'
        }
      }),
      url: new URL('http://127.0.0.1:4321/api/admin/content/entry?dryRun=1')
    } as never);

    expect(response.status).toBe(400);
    const payload = JSON.parse(await response.text());
    expect(payload.ok).toBe(false);
    expect(payload.issues).toEqual([
      expect.objectContaining({
        path: 'seriesOrder',
        message: 'seriesOrder 必须是非负整数'
      })
    ]);
  });
});
