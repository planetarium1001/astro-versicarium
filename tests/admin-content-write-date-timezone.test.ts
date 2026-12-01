import { afterEach, describe, expect, it } from 'vitest';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createJsonRequest, setupAdminContentWriteFixture } from './admin-content-write-fixture';
import {
  getSiteTimezone,
  resolveSiteTimezone
} from '../src/utils/site-timezone';
import { parseContentDateInput } from '../src/utils/date-only';

/**
 * ROB-05：projects/devlog 的 `date` 解析 / 写回必须与 blog 同一口径。
 *
 * 旧实现用 `new Date(原文)`（机器时区 + 宽松解析）读、用 `toISOString()`（UTC 零点）写，
 * 于是：① 原文 `2026-09-01` 与写回的 `2026-09-01T00:00:00.000Z` 永不相等 → 每次保存都重写；
 * ② 写入的 UTC 零点在西半球站点时区下算前一个日历日 → 发布日期 / 归档分组 / 排序整体前移一天；
 * ③ `2026`、`09/01/2026` 这类手误写法会被宽松接受，写坏后无法回滚。
 *
 * 跨日回归的验证命令必须带 `TZ=America/New_York`（旧实现的无时区写法按**机器**时区解析，
 * 机器时区不同会得到不同瞬时，非纽约机器上暴露不出来）。
 */

const originalSiteTimezone = process.env.SITE_TIMEZONE;

const restoreSiteTimezone = (): void => {
  if (originalSiteTimezone === undefined) {
    delete process.env.SITE_TIMEZONE;
  } else {
    process.env.SITE_TIMEZONE = originalSiteTimezone;
  }
};

const readFrontmatterText = (sourceText: string): string =>
  /^---\r?\n([\s\S]*?)\r?\n---/.exec(sourceText)?.[1] ?? '';

const readDateLine = (sourceText: string): string | undefined =>
  /^date:[ \t]*(.*)$/m.exec(readFrontmatterText(sourceText))?.[1]?.trim();

type SaveResponse = { status: number; payload: Record<string, any> };

const saveEntry = async (body: Record<string, unknown>): Promise<SaveResponse> => {
  const { POST } = await import('../src/pages/api/admin/content/entry');
  const response = await POST({
    request: createJsonRequest('http://127.0.0.1:4321/api/admin/content/entry', body),
    url: new URL('http://127.0.0.1:4321/api/admin/content/entry')
  } as never);
  return { status: response.status, payload: JSON.parse(await response.text()) };
};

describe('projects/devlog 的 date 写回按站点时区（ROB-05）', () => {
  const getTempRoot = setupAdminContentWriteFixture();

  afterEach(() => restoreSiteTimezone());

  const projectsPath = (): string =>
    path.join(getTempRoot(), 'content', 'projects', 'demo-project', 'index.md');
  const devlogPath = (): string =>
    path.join(getTempRoot(), 'content', 'devlog', 'demo-devlog', 'index.md');

  const saveProjects = async (
    patch: Record<string, unknown>
  ): Promise<{ status: number; payload: Record<string, any>; dateText: string }> => {
    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const current = await readAdminContentEntryEditorPayload('projects', 'demo-project');
    if (current.collection !== 'projects') throw new Error('Expected projects payload');
    const dateText = current.values.date;
    const result = await saveEntry({
      collection: 'projects',
      entryId: 'demo-project',
      revision: current.revision,
      frontmatter: { ...current.values, ...patch },
      body: current.bodyText
    });
    return { ...result, dateText };
  };

  // 站点时区设在 UTC 西侧（America/New_York）时，写 UTC 零点 = 前一个日历日。
  it('只改其它字段时保留 date 原文：America/New_York 下保存不跨日', async () => {
    process.env.SITE_TIMEZONE = 'America/New_York';

    const before = await readFile(projectsPath(), 'utf8');
    expect(readDateLine(before)).toBe('2026-02-01');

    const saved = await saveProjects({ title: 'Edited Project TZ' });
    expect(saved.status).toBe(200);
    expect(saved.payload.ok).toBe(true);
    // 编辑器交回的就是文件原文（projects/devlog 的 date 不是控件归一值）
    expect(saved.dateText).toBe('2026-02-01');
    // date 没有变化就不得出现在补丁里（旧实现因为字符串不相等，每次保存都重写 date）
    expect(saved.payload.result.changedFields).toContain('title');
    expect(saved.payload.result.changedFields).not.toContain('date');

    const after = await readFile(projectsPath(), 'utf8');
    expect(readDateLine(after)).toBe('2026-02-01');
    // 关键回归：写回的文本按站点时区解析必须还是 2026-02-01（旧实现写成 UTC 零点 → 2026-01-31）
    const parsed = parseContentDateInput(readDateLine(after), { timeZone: 'America/New_York' });
    expect(parsed?.dateText).toBe('2026-02-01');
    expect(readDateLine(after)).not.toContain('T00:00:00.000Z');
  });

  it('作者改了日期时写回站点时区文本，而不是 UTC ISO', async () => {
    process.env.SITE_TIMEZONE = 'America/New_York';

    const saved = await saveProjects({ date: '2026-09-01T08:00' });
    expect(saved.status).toBe(200);
    expect(saved.payload.result.changedFields).toContain('date');

    const after = await readFile(projectsPath(), 'utf8');
    // 无时区写法按站点时区解释 → 写回 site 时间文本；绝不写 UTC ISO
    expect(readDateLine(after)).toBe('2026-09-01 08:00');
    const parsed = parseContentDateInput(readDateLine(after), { timeZone: 'America/New_York' });
    expect(parsed?.date.toISOString()).toBe('2026-09-01T12:00:00.000Z');
    expect(parsed?.dateText).toBe('2026-09-01');
  });

  it('原文写法不同但时间点没变时保留原文，不产生无意义 diff', async () => {
    process.env.SITE_TIMEZONE = 'America/New_York';

    await writeFile(
      projectsPath(),
      [
        '---',
        'title: Demo Project',
        'subtitle: Demo subtitle',
        'description: Demo description',
        'type: 开源',
        'date: 2026/02/01',
        'draft: false',
        '---',
        '',
        'Project body',
        ''
      ].join('\n'),
      'utf8'
    );

    const saved = await saveProjects({ title: 'Renamed Project' });
    expect(saved.status).toBe(200);
    expect(saved.payload.result.changedFields).not.toContain('date');
    expect(readDateLine(await readFile(projectsPath(), 'utf8'))).toBe('2026/02/01');
  });

  // 机器时区 = America/New_York 时，旧实现把 `2026-09-01T23:30` 读成纽约当地 23:30（= 09-02T03:30Z），
  // 站点时区 Asia/Shanghai 下展示成 09-02 11:30 → 保存一次日期后移一天。
  it('无时区的本地时间写法按站点时区解释：机器时区在 UTC 西侧也不跨日', async () => {
    process.env.SITE_TIMEZONE = 'Asia/Shanghai';

    await writeFile(
      devlogPath(),
      [
        '---',
        'title: Demo Devlog',
        'date: 2026-09-01T23:30',
        'project: Demo Project',
        'kind: feature',
        'description: Demo devlog description',
        'draft: false',
        '---',
        '',
        'Devlog body',
        ''
      ].join('\n'),
      'utf8'
    );

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const current = await readAdminContentEntryEditorPayload('devlog', 'demo-devlog');
    if (current.collection !== 'devlog') throw new Error('Expected devlog payload');
    // 编辑器把原文交回（date 是文本字段），作者只改 kind
    const saved = await saveEntry({
      collection: 'devlog',
      entryId: 'demo-devlog',
      revision: current.revision,
      frontmatter: { ...current.values, kind: 'fix' },
      body: current.bodyText
    });

    expect(saved.status).toBe(200);
    expect(saved.payload.result.changedFields).toContain('kind');
    expect(saved.payload.result.changedFields).not.toContain('date');

    const after = await readFile(devlogPath(), 'utf8');
    expect(readDateLine(after)).toBe('2026-09-01T23:30');
    const parsed = parseContentDateInput(readDateLine(after), { timeZone: 'Asia/Shanghai' });
    expect(parsed?.dateText).toBe('2026-09-01');
    expect(parsed?.date.toISOString()).toBe('2026-09-01T15:30:00.000Z');
  });

  it('devlog 的 date 改成新日期时写回日期文本', async () => {
    process.env.SITE_TIMEZONE = 'America/New_York';

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const current = await readAdminContentEntryEditorPayload('devlog', 'demo-devlog');
    if (current.collection !== 'devlog') throw new Error('Expected devlog payload');
    const saved = await saveEntry({
      collection: 'devlog',
      entryId: 'demo-devlog',
      revision: current.revision,
      frontmatter: { ...current.values, date: '2026-02-06' },
      body: current.bodyText
    });

    expect(saved.status).toBe(200);
    expect(saved.payload.result.changedFields).toContain('date');
    expect(readDateLine(await readFile(devlogPath(), 'utf8'))).toBe('2026-02-06');
  });

  it.each(['2026', '09/01/2026', 'September 1, 2026', '2026-02-31'])(
    '非法的 date 写法（%s）给字段级 issue 且不写盘',
    async (invalidDate) => {
      process.env.SITE_TIMEZONE = 'America/New_York';

      const before = await readFile(projectsPath(), 'utf8');
      const saved = await saveProjects({ date: invalidDate });

      expect(saved.status).toBe(400);
      expect(saved.payload.ok).toBe(false);
      expect(saved.payload.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: 'date',
            message: expect.stringContaining('必须是以下写法之一')
          })
        ])
      );
      expect(saved.payload.issues[0].message).toContain('America/New_York');
      expect(await readFile(projectsPath(), 'utf8')).toBe(before);
    }
  );

  it('devlog 的 date 不能清空', async () => {
    process.env.SITE_TIMEZONE = 'America/New_York';

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const current = await readAdminContentEntryEditorPayload('devlog', 'demo-devlog');
    if (current.collection !== 'devlog') throw new Error('Expected devlog payload');
    const before = await readFile(devlogPath(), 'utf8');
    const saved = await saveEntry({
      collection: 'devlog',
      entryId: 'demo-devlog',
      revision: current.revision,
      frontmatter: { ...current.values, date: '   ' },
      body: current.bodyText
    });

    expect(saved.status).toBe(400);
    expect(saved.payload.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'date', message: 'frontmatter.date 不能为空' })])
    );
    expect(await readFile(devlogPath(), 'utf8')).toBe(before);
  });

  it('站点时区非 +08 时，打开再保存两次仍然零 diff、零字节变化', async () => {
    process.env.SITE_TIMEZONE = 'America/New_York';

    const first = await saveProjects({ title: 'Stable Project' });
    expect(first.status).toBe(200);
    const stable = await readFile(projectsPath(), 'utf8');

    const second = await saveProjects({});
    expect(second.status).toBe(200);
    expect(second.payload.result.changedFields).toEqual([]);
    expect(await readFile(projectsPath(), 'utf8')).toBe(stable);
  });

  it('条目时区覆盖时，projects 的 date 按条目时区解释与写回', async () => {
    process.env.SITE_TIMEZONE = 'America/New_York';

    await writeFile(
      projectsPath(),
      [
        '---',
        'title: Demo Project',
        'subtitle: Demo subtitle',
        'description: Demo description',
        'type: 开源',
        'date: 2026/02/01',
        'timezone: Asia/Shanghai',
        'draft: false',
        '---',
        '',
        'Project body',
        ''
      ].join('\n'),
      'utf8'
    );

    const { readAdminContentEntryEditorPayload } = await import('../src/lib/admin-console/content-shared');
    const current = await readAdminContentEntryEditorPayload('projects', 'demo-project');
    if (current.collection !== 'projects') throw new Error('Expected projects payload');

    // 只改标题：日期原文保留（同一时区解释下时间点没变）。
    const untouchedDate = await saveEntry({
      collection: 'projects',
      entryId: 'demo-project',
      revision: current.revision,
      frontmatter: { ...current.values, title: 'TZ Project' },
      body: current.bodyText
    });
    expect(untouchedDate.status).toBe(200);
    expect(untouchedDate.payload.result.changedFields).not.toContain('date');
    expect(readDateLine(await readFile(projectsPath(), 'utf8'))).toBe('2026/02/01');

    // 改日期：写回条目时区的本地字面量（不是站点时区的 America/New_York 字面量）。
    const reread = await readAdminContentEntryEditorPayload('projects', 'demo-project');
    if (reread.collection !== 'projects') throw new Error('Expected projects payload');
    const changedDate = await saveEntry({
      collection: 'projects',
      entryId: 'demo-project',
      revision: reread.revision,
      frontmatter: { ...reread.values, date: '2026-09-01T23:30' },
      body: reread.bodyText
    });
    expect(changedDate.status).toBe(200);
    const after = readDateLine(await readFile(projectsPath(), 'utf8'));
    expect(after).toBe('2026-09-01 23:30');
    // 无时区写法按条目时区解释：09-01 23:30 Shanghai = 15:30Z。
    expect(parseContentDateInput(after, { timeZone: 'Asia/Shanghai' })?.date.toISOString())
      .toBe('2026-09-01T15:30:00.000Z');

    // 非法写法的错误句点名的是条目时区，而不是站点时区。
    const invalid = await saveEntry({
      collection: 'projects',
      entryId: 'demo-project',
      revision: (await readAdminContentEntryEditorPayload('projects', 'demo-project')).revision,
      frontmatter: { ...reread.values, timezone: 'Asia/Shanghai', date: '下周一' },
      body: reread.bodyText
    });
    expect(invalid.status).toBe(400);
    expect(invalid.payload.issues[0].message).toContain('Asia/Shanghai');
  });
});

describe('SITE_TIMEZONE 与 site.json 的单一优先级实现（ARCH-03）', () => {
  it('resolveSiteTimezone 的优先级：env > site.json > 默认值', () => {
    expect(resolveSiteTimezone({})).toEqual({ timezone: 'Asia/Shanghai', source: 'default' });
    expect(
      resolveSiteTimezone({ siteJsonTimezone: 'America/New_York' })
    ).toEqual({ timezone: 'America/New_York', source: 'site-json' });
    expect(
      resolveSiteTimezone({
        envTimezone: 'Europe/London',
        siteJsonTimezone: 'America/New_York'
      })
    ).toEqual({ timezone: 'Europe/London', source: 'env' });
    // 空白值不算覆盖；site.json 里的时区非法时回落到默认值（与既有 asTimezone 过滤一致）
    expect(
      resolveSiteTimezone({ envTimezone: '   ', siteJsonTimezone: 'Asia/Shanghai' })
    ).toEqual({ timezone: 'Asia/Shanghai', source: 'site-json' });
    expect(
      resolveSiteTimezone({ siteJsonTimezone: 'Not/AZone' })
    ).toEqual({ timezone: 'Asia/Shanghai', source: 'default' });
    expect(
      resolveSiteTimezone({ siteJsonTimezone: '', fallback: 'Europe/London' })
    ).toEqual({ timezone: 'Europe/London', source: 'default' });
  });

  it('非法的 SITE_TIMEZONE 直接抛错，不静默回退到 site.json', () => {
    expect(() => resolveSiteTimezone({ envTimezone: 'Asia/Shangai' })).toThrow(/Invalid SITE_TIMEZONE/);
  });

  it('getSiteTimezone 服务端优先读 SITE_TIMEZONE', async () => {
    process.env.SITE_TIMEZONE = 'America/New_York';
    try {
      expect(getSiteTimezone()).toBe('America/New_York');
    } finally {
      restoreSiteTimezone();
    }

    process.env.SITE_TIMEZONE = 'Asia/Shangai';
    try {
      expect(() => getSiteTimezone()).toThrow(/Invalid SITE_TIMEZONE/);
    } finally {
      restoreSiteTimezone();
    }

    // 没有环境变量时回到 site.json 的 timezone，不残留上一次的环境变量结果
    const siteJson = JSON.parse(
      await readFile(path.resolve('src', 'data', 'settings', 'site.json'), 'utf8')
    ) as { timezone?: string };
    const expected = siteJson.timezone?.trim() ? siteJson.timezone.trim() : 'Asia/Shanghai';
    expect(getSiteTimezone()).toBe(expected);
  });

  it('后台设置页读到的 resolved 时区也跟随 SITE_TIMEZONE', async () => {
    const originalTestFlag = process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS;
    const originalTestDir = process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS_DIR;
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-tz-settings-'));
    const settingsDir = path.join(tempRoot, 'settings');

    try {
      await cp(path.resolve('src', 'data', 'settings'), settingsDir, { recursive: true });
      const sitePath = path.join(settingsDir, 'site.json');
      const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, unknown>;
      siteJson.timezone = 'Asia/Shanghai';
      await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

      process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS = '1';
      process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS_DIR = settingsDir;

      const { getThemeSettings, resetThemeSettingsCache } = await import('../src/lib/theme-settings');
      resetThemeSettingsCache();

      const fromSiteJson = getThemeSettings();
      expect(fromSiteJson.settings.site.timezone).toBe('Asia/Shanghai');
      expect(fromSiteJson.sources.site.timezone).toBe('new');

      process.env.SITE_TIMEZONE = 'America/New_York';
      const fromEnv = getThemeSettings();
      expect(fromEnv.settings.site.timezone).toBe('America/New_York');
      expect(fromEnv.sources.site.timezone).toBe('env');
    } finally {
      restoreSiteTimezone();
      const { resetThemeSettingsCache } = await import('../src/lib/theme-settings');
      resetThemeSettingsCache();
      if (originalTestFlag === undefined) {
        delete process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS;
      } else {
        process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS = originalTestFlag;
      }
      if (originalTestDir === undefined) {
        delete process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS_DIR;
      } else {
        process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS_DIR = originalTestDir;
      }
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});
