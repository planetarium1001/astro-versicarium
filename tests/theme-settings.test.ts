import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getEditableThemeSettingsPayload,
  getEditableThemeSettingsState,
  getSiteFaviconLinks,
  getThemeSettings,
  getThemeSettingsReadDiagnostics,
  getThemeSettingsRevision,
  resetThemeSettingsCache,
  toEditableThemeSettingsPayload
} from '../src/lib/theme-settings';
import {
  DEFAULT_ENTRY_SERIES_MODE,
  DEFAULT_ENTRY_SERIES_ORDER,
  DEFAULT_ENTRY_VERSION_NAME_MODE
} from '../src/lib/entry-display';
import type { ThemeSettingsFileGroup } from '../src/lib/settings/schema';
import { resolveThemeSettings } from '../src/lib/settings/resolve';
import {
  createThemeSettingsResolver,
  readThemeSettingsSources,
  type ThemeSettingsGroupReader
} from '../src/lib/settings/read';

describe('theme-settings revision semantics', () => {
  const originalInternalTestFlag = process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS;
  const originalInternalTestDir = process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS_DIR;
  const tempDirs: string[] = [];

  const createTempSettingsFixture = async (): Promise<string> => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-theme-settings-test-'));
    const settingsDir = path.join(tempRoot, 'settings');
    await cp(path.resolve('src/data/settings'), settingsDir, { recursive: true });
    // 站点可以合法改这两个可编辑设置；语义测试从已知默认值出发，避免被站点自有配置影响。
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    uiJson.entryVersionName = DEFAULT_ENTRY_VERSION_NAME_MODE;
    uiJson.fontCoverage = 'full';
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');
    tempDirs.push(tempRoot);
    process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS = '1';
    process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS_DIR = settingsDir;
    return settingsDir;
  };

  beforeEach(() => {
    resetThemeSettingsCache();
  });

  afterEach(async () => {
    resetThemeSettingsCache();
    if (originalInternalTestFlag === undefined) {
      delete process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS;
    } else {
      process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS = originalInternalTestFlag;
    }

    if (originalInternalTestDir === undefined) {
      delete process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS_DIR;
    } else {
      process.env.ASTRO_WHONO_INTERNAL_TEST_SETTINGS_DIR = originalInternalTestDir;
    }

    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('builds an editable payload whose revision matches the revision helper', () => {
    const resolved = getThemeSettings();
    const payload = getEditableThemeSettingsPayload(resolved);

    expect(payload.revision).toBe(getThemeSettingsRevision(resolved));
    expect('resolvedSocialItems' in payload.settings.site.socialLinks).toBe(false);
  });

  it('keeps revision stable when only sources change', () => {
    const resolved = getThemeSettings();
    const mutated = structuredClone(resolved);
    mutated.sources.site.title = mutated.sources.site.title === 'new' ? 'legacy' : 'new';

    expect(getThemeSettingsRevision(mutated)).toBe(getThemeSettingsRevision(resolved));
    expect(toEditableThemeSettingsPayload(mutated).revision).toBe(getThemeSettingsRevision(resolved));
  });

  it('changes revision when editable settings change', () => {
    const resolved = getThemeSettings();
    const mutated = structuredClone(resolved);
    mutated.settings.site.title = `${mutated.settings.site.title} fixture`;

    expect(getThemeSettingsRevision(mutated)).not.toBe(getThemeSettingsRevision(resolved));
    expect(toEditableThemeSettingsPayload(mutated).settings.site.title).toBe(mutated.settings.site.title);
  });

  it('allows missing settings files to keep falling back without locking the console', async () => {
    const settingsDir = await createTempSettingsFixture();
    await rm(path.join(settingsDir, 'page.json'), { force: true });

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(state.ok).toBe(true);
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
  });

  it('locks the console when an existing settings file would be silently repaired', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, unknown>;
    delete siteJson.footer;
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const diagnostics = getThemeSettingsReadDiagnostics(resolved);
    const state = getEditableThemeSettingsState(resolved);

    expect(diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          group: 'site',
          code: 'schema-mismatch'
        })
      ])
    );
    expect(state.ok).toBe(false);
    if (!state.ok) {
      expect(state.diagnostics).toEqual(diagnostics);
    }
  });

  it('defaults ui.articleMeta.dateGranularity to date without locking the console', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    const articleMeta = uiJson.articleMeta as Record<string, unknown>;
    delete articleMeta.dateGranularity;
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.ui.articleMeta.dateGranularity).toBe('date');
    expect(resolved.sources.ui.articleMetaDateGranularity).toBe('default');
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);
  });

  it('defaults ui.entryVersionName without locking the console when ui.json lacks it', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    delete uiJson.entryVersionName;
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.ui.entryVersionName).toBe(DEFAULT_ENTRY_VERSION_NAME_MODE);
    expect(resolved.sources.ui.entryVersionName).toBe('default');
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);
    expect(getEditableThemeSettingsPayload(resolved).settings.ui.entryVersionName).toBe(
      DEFAULT_ENTRY_VERSION_NAME_MODE
    );
  });

  it('normalizes an unknown ui.entryVersionName to the default and reports a schema mismatch', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    uiJson.entryVersionName = 'sideways';
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    expect(resolved.settings.ui.entryVersionName).toBe(DEFAULT_ENTRY_VERSION_NAME_MODE);
    expect(getEditableThemeSettingsState(resolved).ok).toBe(false);
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual(
      expect.arrayContaining([expect.objectContaining({ group: 'ui', code: 'schema-mismatch' })])
    );
  });

  it('accepts the three version-name modes', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;

    for (const mode of ['hidden', 'before-label', 'after-label'] as const) {
      uiJson.entryVersionName = mode;
      await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');
      expect(getThemeSettings().settings.ui.entryVersionName).toBe(mode);
    }
  });

  it('changes revision when the version-name mode changes', async () => {
    await createTempSettingsFixture();
    const resolved = getThemeSettings();
    const mutated = structuredClone(resolved);
    mutated.settings.ui.entryVersionName = 'after-label';

    expect(getThemeSettingsRevision(mutated)).not.toBe(getThemeSettingsRevision(resolved));
  });

  it('defaults ui.entrySeriesMode / ui.entrySeriesOrder when ui.json lacks both keys', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    delete uiJson.entrySeriesMode;
    delete uiJson.entrySeriesOrder;
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    // 旧 ui.json（本次改动之前保存的）必须能直接读：缺键落默认档，且不被判定为损坏配置。
    expect(resolved.settings.ui.entrySeriesMode).toBe(DEFAULT_ENTRY_SERIES_MODE);
    expect(resolved.settings.ui.entrySeriesOrder).toBe(DEFAULT_ENTRY_SERIES_ORDER);
    expect(resolved.sources.ui.entrySeriesMode).toBe('default');
    expect(resolved.sources.ui.entrySeriesOrder).toBe('default');
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);

    const { ui } = getEditableThemeSettingsPayload(resolved).settings;
    expect(ui.entrySeriesMode).toBe(DEFAULT_ENTRY_SERIES_MODE);
    expect(ui.entrySeriesOrder).toBe(DEFAULT_ENTRY_SERIES_ORDER);
  });

  it('accepts every series mode and order value and reports the source as new', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;

    for (const mode of ['hidden', 'meta', 'pill', 'prefix'] as const) {
      uiJson.entrySeriesMode = mode;
      await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');
      const resolved = getThemeSettings();
      expect(resolved.settings.ui.entrySeriesMode).toBe(mode);
      expect(resolved.sources.ui.entrySeriesMode).toBe('new');
    }

    for (const order of ['show', 'hide'] as const) {
      uiJson.entrySeriesOrder = order;
      await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');
      const resolved = getThemeSettings();
      expect(resolved.settings.ui.entrySeriesOrder).toBe(order);
      expect(resolved.sources.ui.entrySeriesOrder).toBe('new');
    }
  });

  it('normalizes unknown series values to the default and reports a schema mismatch', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    uiJson.entrySeriesMode = 'latest';
    uiJson.entrySeriesOrder = 2;
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    // 系列不是版本：'latest' 这类版本语义取值必须被挡在设置之外。
    expect(resolved.settings.ui.entrySeriesMode).toBe(DEFAULT_ENTRY_SERIES_MODE);
    expect(resolved.settings.ui.entrySeriesOrder).toBe(DEFAULT_ENTRY_SERIES_ORDER);
    expect(getEditableThemeSettingsState(resolved).ok).toBe(false);
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual(
      expect.arrayContaining([expect.objectContaining({ group: 'ui', code: 'schema-mismatch' })])
    );
  });

  it('changes revision when the series display setting changes', async () => {
    await createTempSettingsFixture();
    const resolved = getThemeSettings();
    const mutated = structuredClone(resolved);
    mutated.settings.ui.entrySeriesMode = 'pill';

    expect(getThemeSettingsRevision(mutated)).not.toBe(getThemeSettingsRevision(resolved));

    const orderMutated = structuredClone(resolved);
    orderMutated.settings.ui.entrySeriesOrder = 'hide';
    expect(getThemeSettingsRevision(orderMutated)).not.toBe(getThemeSettingsRevision(resolved));
  });

  it('defaults ui.fontCoverage to full without locking the console when ui.json lacks it', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    delete uiJson.fontCoverage;
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.ui.fontCoverage).toBe('full');
    expect(resolved.sources.ui.fontCoverage).toBe('default');
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);
    expect(getEditableThemeSettingsPayload(resolved).settings.ui.fontCoverage).toBe('full');
  });

  it('normalizes an unknown ui.fontCoverage to full and reports a schema mismatch', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    uiJson.fontCoverage = 'minimal';
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    expect(resolved.settings.ui.fontCoverage).toBe('full');
    expect(getEditableThemeSettingsState(resolved).ok).toBe(false);
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual(
      expect.arrayContaining([expect.objectContaining({ group: 'ui', code: 'schema-mismatch' })])
    );
  });

  it('accepts both font coverage modes', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;

    for (const coverage of ['common', 'full'] as const) {
      uiJson.fontCoverage = coverage;
      await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');
      const resolved = getThemeSettings();
      expect(resolved.settings.ui.fontCoverage).toBe(coverage);
      expect(resolved.sources.ui.fontCoverage).toBe('new');
    }
  });

  it('changes revision when the font coverage mode changes', async () => {
    await createTempSettingsFixture();
    const resolved = getThemeSettings();
    const mutated = structuredClone(resolved);
    mutated.settings.ui.fontCoverage = 'common';

    expect(getThemeSettingsRevision(mutated)).not.toBe(getThemeSettingsRevision(resolved));
  });

  it('ignores a removed ui.entryFormat key without locking the console', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    uiJson.entryFormat = {
      list: {
        tokens: [
          { id: 'badge', tone: 'pill' },
          { id: 'title', tone: 'plain' }
        ],
        separators: [{ mode: 'gap', text: '' }]
      },
      archive: {
        tokens: [
          { id: 'title', tone: 'plain' },
          { id: 'versionLabel', tone: 'muted-pill' }
        ],
        separators: [{ mode: 'gap', text: '' }]
      }
    };
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(getEditableThemeSettingsState(resolved).ok).toBe(true);
    expect(resolved.settings.ui.entryVersionName).toBe(DEFAULT_ENTRY_VERSION_NAME_MODE);
  });

  it('keeps the console unlocked when ui.json lacks the typography block', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    delete uiJson.typography;
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.ui.typography).toEqual({
      readable: 'noto-serif-sc',
      copy: 'lxgw-wenkai-lite',
      mono: 'system-mono',
      brand: 'serif-georgia'
    });
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);
  });

  it('keeps the console unlocked when site.json lacks the filings group', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, unknown>;
    delete siteJson.filings;
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.site.filings).toEqual({
      scope: 'all',
      icp: { number: null, link: null },
      police: { number: null, link: null, icon: null }
    });
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);
  });

  it('keeps the console unlocked when site.json lacks newer filing fields', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, unknown>;
    // 断言的字段先删掉，避免依赖本地保存值
    delete ((siteJson.filings as Record<string, unknown>).police as Record<string, unknown>).icon;
    delete ((siteJson.filings as Record<string, unknown>).icp as Record<string, unknown>).link;
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.site.filings).toMatchObject({
      icp: { link: null },
      police: { icon: null }
    });
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);
  });

  it('falls back to the all-pages filings scope when site.json lacks scope', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, unknown>;
    // 断言的字段先删掉，避免依赖本地保存值
    delete (siteJson.filings as Record<string, unknown>).scope;
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.site.filings.scope).toBe('all');
    expect(resolved.sources.site.filingsScope).toBe('default');
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);
  });

  it('reads an explicit root-only filings scope without locking the console', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, any>;
    siteJson.filings.scope = 'root';
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    expect(resolved.settings.site.filings.scope).toBe('root');
    expect(resolved.sources.site.filingsScope).toBe('new');
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(getEditableThemeSettingsPayload().settings.site.filings.scope).toBe('root');
  });

  it('keeps the console unlocked when ui.json lacks newer float stack fields', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    const floatStack = uiJson.floatStack as Record<string, unknown>;
    // 断言的字段先删掉，避免依赖本地保存值
    delete floatStack.showResumeReading;
    delete floatStack.showScrollTop;
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.ui.floatStack).toEqual({
      showResumeReading: true,
      showScrollTop: true
    });
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);
  });

  it('keeps the console unlocked when ui.json lacks newer view stats fields', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, unknown>;
    const viewStats = uiJson.viewStats as Record<string, unknown>;
    // 断言的字段先删掉，避免依赖本地保存值
    delete viewStats.showPv;
    delete viewStats.pvLabel;
    delete viewStats.onIndexPages;
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.ui.viewStats).toMatchObject({
      showPv: false,
      pvLabel: '浏览',
      onIndexPages: true
    });
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(state.ok).toBe(true);
  });

  it('locks the console when ui.json carries an invalid typography font id', async () => {
    const settingsDir = await createTempSettingsFixture();
    const uiPath = path.join(settingsDir, 'ui.json');
    const uiJson = JSON.parse(await readFile(uiPath, 'utf8')) as Record<string, any>;
    uiJson.typography.readable = 'bogus-font';
    await writeFile(uiPath, `${JSON.stringify(uiJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();
    const diagnostics = getThemeSettingsReadDiagnostics(resolved);
    const state = getEditableThemeSettingsState(resolved);

    expect(resolved.settings.ui.typography.readable).toBe('noto-serif-sc');
    expect(diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          group: 'ui',
          code: 'schema-mismatch'
        })
      ])
    );
    expect(state.ok).toBe(false);
  });

  it('changes revision when typography settings change', () => {
    const resolved = getThemeSettings();
    const mutated = structuredClone(resolved);
    mutated.settings.ui.typography.readable = 'lxgw-wenkai-lite';

    expect(getThemeSettingsRevision(mutated)).not.toBe(getThemeSettingsRevision(resolved));
  });

  it('emits the default three-link set when every favicon slot is null', async () => {
    // 使用临时 settings，避免站点自定义图标后影响“全空默认态”。
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, any>;
    siteJson.favicon = { svg: null, png: null, appleTouchIcon: null };
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    expect(resolved.settings.site.favicon).toEqual({ svg: null, png: null, appleTouchIcon: null });
    // fixture 显式写入 null，来源为 new。
    expect(resolved.sources.site.faviconPng).toBe('new');
    expect(getSiteFaviconLinks(resolved.settings.site.favicon)).toEqual([
      { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/images/site/generated/favicon-16x16.png' },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/images/site/generated/favicon-32x32.png' },
      { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
      { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/images/site/generated/icon-192.png' },
      { rel: 'icon', type: 'image/png', sizes: '512x512', href: '/images/site/generated/icon-512.png' },
      { rel: 'manifest', href: '/images/site/generated/site.webmanifest' },
      { rel: 'apple-touch-icon', sizes: '180x180', href: '/images/site/generated/apple-touch-icon.png' }
    ]);
  });

  it('keeps the console unlocked when site.json lacks the favicon block', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, unknown>;
    delete siteJson.favicon;
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    expect(resolved.settings.site.favicon).toEqual({ svg: null, png: null, appleTouchIcon: null });
    expect(resolved.sources.site.faviconPng).toBe('default');
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(getEditableThemeSettingsState(resolved).ok).toBe(true);
  });

  it('reuses the configured tab png for touch when appleTouchIcon is empty', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, any>;
    siteJson.favicon = { svg: null, png: '/favicon-32x32.png', appleTouchIcon: null };
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    expect(resolved.settings.site.favicon.png).toBe('/favicon-32x32.png');
    expect(resolved.sources.site.faviconPng).toBe('new');
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    // 不回退默认 SVG；触摸复用同一 PNG，不写 sizes。
    // 生成器产出的 16×16 专项图标排在 SVG 之后、32×32 PNG 之前，浏览器优先取它。
    expect(getSiteFaviconLinks(resolved.settings.site.favicon)).toEqual([
      { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/images/site/generated/favicon-16x16.png' },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32x32.png' },
      { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
      { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/images/site/generated/icon-192.png' },
      { rel: 'icon', type: 'image/png', sizes: '512x512', href: '/images/site/generated/icon-512.png' },
      { rel: 'manifest', href: '/images/site/generated/site.webmanifest' },
      { rel: 'apple-touch-icon', href: '/favicon-32x32.png' }
    ]);
  });

  it('does not fall back to the theme touch icon when only a custom svg tab icon is set', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, any>;
    siteJson.favicon = { svg: '/favicon.svg', png: null, appleTouchIcon: null };
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    // 只有 SVG 时没有可复用的 PNG；不回退主题默认触摸图标。
    // 16×16 生成件排在 SVG 之前（有的浏览器按 link 顺序取第一个匹配尺寸的图标）。
    expect(getSiteFaviconLinks(resolved.settings.site.favicon)).toEqual([
      { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/images/site/generated/favicon-16x16.png' },
      { rel: 'icon', type: 'image/svg+xml', sizes: 'any', href: '/favicon.svg' },
      { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
      { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/images/site/generated/icon-192.png' },
      { rel: 'icon', type: 'image/png', sizes: '512x512', href: '/images/site/generated/icon-512.png' },
      { rel: 'manifest', href: '/images/site/generated/site.webmanifest' },
      { rel: 'apple-touch-icon', sizes: '180x180', href: '/images/site/generated/apple-touch-icon.png' }
    ]);
  });

  it('keeps default tab icons when only the touch icon is customized', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, any>;
    siteJson.favicon = { svg: null, png: null, appleTouchIcon: '/apple-touch-icon.png' };
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    expect(getSiteFaviconLinks(resolved.settings.site.favicon)).toEqual([
      { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/images/site/generated/favicon-16x16.png' },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/images/site/generated/favicon-32x32.png' },
      { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
      { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/images/site/generated/icon-192.png' },
      { rel: 'icon', type: 'image/png', sizes: '512x512', href: '/images/site/generated/icon-512.png' },
      { rel: 'manifest', href: '/images/site/generated/site.webmanifest' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }
    ]);
  });

  it('falls back to theme defaults without locking the console when a favicon file is missing', async () => {
    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, any>;
    siteJson.favicon = { svg: null, png: '/images/site/favicon-64x64-deadbeef.png', appleTouchIcon: null };
    await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');

    const resolved = getThemeSettings();

    // 格式合法的路径原样保留（不触发 schema-mismatch），文件缺失只在渲染期回退主题默认。
    expect(resolved.settings.site.favicon.png).toBe('/images/site/favicon-64x64-deadbeef.png');
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(getEditableThemeSettingsState(resolved).ok).toBe(true);
    expect(getSiteFaviconLinks(resolved.settings.site.favicon)).toEqual([
      { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/images/site/generated/favicon-16x16.png' },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/images/site/generated/favicon-32x32.png' },
      { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
      { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/images/site/generated/icon-192.png' },
      { rel: 'icon', type: 'image/png', sizes: '512x512', href: '/images/site/generated/icon-512.png' },
      { rel: 'manifest', href: '/images/site/generated/site.webmanifest' },
      { rel: 'apple-touch-icon', sizes: '180x180', href: '/images/site/generated/apple-touch-icon.png' }
    ]);
  });

  it('omits the sizes attribute when a favicon file name carries no dimensions', async () => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-favicon-links-'));
    tempDirs.push(tempRoot);
    const assetDir = path.join(tempRoot, 'public', 'images', 'site');
    await mkdir(assetDir, { recursive: true });
    await Promise.all([
      writeFile(path.join(assetDir, 'favicon-a1b2c3d4.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>'),
      writeFile(path.join(assetDir, 'favicon-notdims.png'), 'png'),
      writeFile(path.join(assetDir, 'apple-touch-icon-180x180-a1b2c3d4.png'), 'png')
    ]);

    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    try {
      const links = getSiteFaviconLinks({
        svg: '/images/site/favicon-a1b2c3d4.svg',
        png: '/images/site/favicon-notdims.png',
        appleTouchIcon: '/images/site/apple-touch-icon-180x180-a1b2c3d4.png'
      });

      expect(links).toEqual([
        { rel: 'icon', type: 'image/svg+xml', sizes: 'any', href: '/images/site/favicon-a1b2c3d4.svg' },
        { rel: 'icon', type: 'image/png', href: '/images/site/favicon-notdims.png' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/images/site/apple-touch-icon-180x180-a1b2c3d4.png' }
      ]);
    } finally {
      delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    }
  });

  it('omits default favicon links whose files are missing', async () => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-favicon-defaults-'));
    tempDirs.push(tempRoot);
    const publicDir = path.join(tempRoot, 'public');
    await mkdir(publicDir, { recursive: true });
    await writeFile(path.join(publicDir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');

    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = tempRoot;
    try {
      // 只有 favicon.svg 存在：不要输出会 404 的默认 PNG / 触摸图标。
      expect(getSiteFaviconLinks({ svg: null, png: null, appleTouchIcon: null })).toEqual([
        { rel: 'icon', type: 'image/svg+xml', sizes: 'any', href: 'favicon.svg' }
      ]);
    } finally {
      delete process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;
    }
  });

  /**
   * 页面外缘间隙 `site.pageGapPx`：后台设定的是内容盒到浏览器边缘的视觉距离（px，最小 32），
   * 渲染期换算成 --page-inline = 间隙 - 滚动条槽宽。
   */
  it('reads the page gap with the default and drops non-integer / out-of-range values', async () => {
    expect(getThemeSettings().settings.site.pageGapPx).toBe(32);

    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const writeSiteJson = async (value: unknown) => {
      const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, unknown>;
      if (value === undefined) delete siteJson.pageGapPx;
      else siteJson.pageGapPx = value;
      await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');
      resetThemeSettingsCache();
    };

    await writeSiteJson(undefined);
    const withoutField = getThemeSettings();
    expect(withoutField.settings.site.pageGapPx).toBe(32);

    await writeSiteJson(80);
    const configured = getThemeSettings();
    expect(configured.settings.site.pageGapPx).toBe(80);
    // 字段已接进可编辑快照，合法值不该被判成 schema-mismatch
    expect(getThemeSettingsReadDiagnostics(configured)).toEqual([]);

    for (const invalid of [31, 161, 32.5, 'abc']) {
      await writeSiteJson(invalid);
      expect(getThemeSettings().settings.site.pageGapPx).toBe(32);
    }
  });

  /**
   * 窄屏浮动列右侧距离 `site.railOffsetPx`：后台设定 px（默认 6，范围 0–32），
   * 构建期写成 <html> 内联的 --rail-action-offset-narrow；非整数 / 越界视为未配。
   */
  it('reads the narrow rail offset with the default and drops non-integer / out-of-range values', async () => {
    expect(getThemeSettings().settings.site.railOffsetPx).toBe(6);

    const settingsDir = await createTempSettingsFixture();
    const sitePath = path.join(settingsDir, 'site.json');
    const writeSiteJson = async (value: unknown) => {
      const siteJson = JSON.parse(await readFile(sitePath, 'utf8')) as Record<string, unknown>;
      if (value === undefined) delete siteJson.railOffsetPx;
      else siteJson.railOffsetPx = value;
      await writeFile(sitePath, `${JSON.stringify(siteJson, null, 2)}\n`, 'utf8');
      resetThemeSettingsCache();
    };

    await writeSiteJson(undefined);
    const withoutField = getThemeSettings();
    expect(withoutField.settings.site.railOffsetPx).toBe(6);

    // 边界 0 / 32 是合法值
    await writeSiteJson(0);
    expect(getThemeSettings().settings.site.railOffsetPx).toBe(0);
    await writeSiteJson(32);
    expect(getThemeSettings().settings.site.railOffsetPx).toBe(32);

    // 字段已接进可编辑快照，合法值不该被判成 schema-mismatch
    const configured = getThemeSettings();
    expect(getThemeSettingsReadDiagnostics(configured)).toEqual([]);
    expect(getEditableThemeSettingsPayload(configured).settings.site.railOffsetPx).toBe(32);

    for (const invalid of [-1, 33, 6.5, 'abc']) {
      await writeSiteJson(invalid);
      expect(getThemeSettings().settings.site.railOffsetPx).toBe(6);
    }
  });

  it('keeps the narrow title null when it is missing or blank', async () => {
    const settingsDir = await createTempSettingsFixture();
    const shellPath = path.join(settingsDir, 'shell.json');

    const writeNarrowTitle = async (value: unknown) => {
      const shellJson = JSON.parse(await readFile(shellPath, 'utf8')) as Record<string, unknown>;
      if (value === undefined) {
        delete shellJson.titleNarrow;
      } else {
        shellJson.titleNarrow = value;
      }
      await writeFile(shellPath, `${JSON.stringify(shellJson, null, 2)}\n`, 'utf8');
      resetThemeSettingsCache();
    };

    // 缺失、null 与全空白都回落到侧栏站点名，解析结果统一为 null
    for (const value of [undefined, null, '', '   ']) {
      await writeNarrowTitle(value);
      expect(getThemeSettings().settings.shell.titleNarrow).toBeNull();
    }
  });

  it('reads an explicit narrow title without locking the console', async () => {
    const settingsDir = await createTempSettingsFixture();
    const shellPath = path.join(settingsDir, 'shell.json');
    const shellJson = JSON.parse(await readFile(shellPath, 'utf8')) as Record<string, unknown>;
    shellJson.titleNarrow = '窄屏标题';
    await writeFile(shellPath, `${JSON.stringify(shellJson, null, 2)}\n`, 'utf8');
    resetThemeSettingsCache();

    const resolved = getThemeSettings();
    expect(resolved.settings.shell.titleNarrow).toBe('窄屏标题');
    // 字段已接进可编辑快照，合法值不该被判成 schema-mismatch
    expect(getThemeSettingsReadDiagnostics(resolved)).toEqual([]);
    expect(getEditableThemeSettingsPayload().settings.shell.titleNarrow).toBe('窄屏标题');
  });
});

/**
 * FUNC-04：读取（fs / cache / revision）与解析（纯函数）分层后，两边都能注入。
 *
 * 老用例走 cp fixture + 环境变量覆盖（真实 fs 读路径的回归），这里换成内存 reader：
 * reader 决定「读到什么」，resolveThemeSettings 决定「怎么归一化」，缓存开关是工厂参数。
 */
describe('settings 分层：IO 与纯解析可分别注入（FUNC-04）', () => {
  const rawSettings = (): Partial<Record<ThemeSettingsFileGroup, Record<string, unknown>>> => ({
    site: { title: '内存站点', socialLinks: { email: 'mem@example.com' } },
    shell: { brandTitle: '内存壳' },
    home: { introLead: '内存首页' },
    page: { blog: { title: '内存博客' } },
    ui: { fontCoverage: 'common' }
  });

  const memoryReader = (readGroups: ThemeSettingsFileGroup[] = []): ThemeSettingsGroupReader =>
    (group) => {
      readGroups.push(group);
      return { ok: true, value: rawSettings()[group] };
    };

  it('resolveThemeSettings 只做解析：同一份 raw 得到同一份结果，不读盘', () => {
    const first = resolveThemeSettings(rawSettings(), {}, { heroImageExists: () => true });
    const second = resolveThemeSettings(rawSettings(), {}, { heroImageExists: () => true });

    expect(second).toEqual(first);
    expect(first.settings.site.title).toBe('内存站点');
    expect(first.sources.site.title).toBe('new');
    expect(first.settings.ui.fontCoverage).toBe('common');
    expect(first.sources.ui.fontCoverage).toBe('new');
  });

  it('默认值与 legacy 来源是可覆盖的解析入参', () => {
    const empty = resolveThemeSettings({}, {}, { heroImageExists: () => true });
    expect(empty.settings.site.title).toBe('Versicarium');
    expect(empty.sources.site.title).toBe('default');

    const legacy = resolveThemeSettings(
      {},
      { siteTitle: '旧站点', shellBrandTitle: '旧壳', bitsAuthorName: '旧作者' },
      { heroImageExists: () => true }
    );
    expect(legacy.settings.site.title).toBe('旧站点');
    expect(legacy.sources.site.title).toBe('legacy');
    expect(legacy.settings.shell.brandTitle).toBe('旧壳');
    expect(legacy.settings.page.bits.defaultAuthor.name).toBe('旧作者');
  });

  it('readThemeSettingsSources 用注入 reader 读 5 组，并把失败收敛成空值 + failures', () => {
    const groups: ThemeSettingsFileGroup[] = [];
    const sources = readThemeSettingsSources(memoryReader(groups));

    expect(groups).toEqual(['site', 'shell', 'home', 'page', 'ui']);
    expect(sources.raw.site?.title).toBe('内存站点');
    expect(sources.failures).toEqual([]);

    const failed = readThemeSettingsSources((group) => group === 'page'
      ? { ok: false, code: 'invalid-json', detail: 'Unexpected token } (line 1 column 2)' }
      : { ok: true, value: undefined });
    expect(failed.failures).toEqual([
      { group: 'page', code: 'invalid-json', detail: 'Unexpected token } (line 1 column 2)' }
    ]);
    expect(failed.raw).toEqual({});
  });

  it('createThemeSettingsResolver 的缓存开关是工厂参数，不在解析器里读 import.meta.env', () => {
    const cachedReads: ThemeSettingsFileGroup[] = [];
    const cached = createThemeSettingsResolver({
      cache: true,
      reader: memoryReader(cachedReads),
      legacy: {},
      heroImageExists: () => true
    });
    const cachedFirst = cached.getThemeSettings();
    expect(cached.getThemeSettings()).toBe(cachedFirst);
    expect(cachedReads).toHaveLength(5);
    cached.resetThemeSettingsCache();
    cached.getThemeSettings();
    expect(cachedReads).toHaveLength(10);

    const liveReads: ThemeSettingsFileGroup[] = [];
    const uncached = createThemeSettingsResolver({
      cache: false,
      reader: memoryReader(liveReads),
      legacy: {},
      heroImageExists: () => true
    });
    const liveFirst = uncached.getThemeSettings();
    expect(uncached.getThemeSettings()).not.toBe(liveFirst);
    expect(liveReads).toHaveLength(10);
  });

  it('getThemeSettingsReadDiagnostics 支持注入 reader，并按 JSON 错误位置生成诊断', () => {
    const resolved = createThemeSettingsResolver({
      cache: false,
      reader: memoryReader(),
      legacy: {},
      heroImageExists: () => true
    }).getThemeSettings();

    const diagnostics = getThemeSettingsReadDiagnostics(resolved, (group) => group === 'site'
      ? { ok: false, code: 'invalid-json', detail: 'Unexpected end of JSON input (line 3 column 7)' }
      : { ok: true, value: undefined });

    expect(diagnostics).toEqual([
      expect.objectContaining({
        group: 'site',
        code: 'invalid-json',
        line: 3,
        column: 7
      })
    ]);
  });

  it('getThemeSettingsRevision 只接显式 resolved，不再在默认参数里读盘', () => {
    const resolved = createThemeSettingsResolver({
      cache: false,
      reader: memoryReader(),
      legacy: {},
      heroImageExists: () => true
    }).getThemeSettings();

    expect(getThemeSettingsRevision(resolved)).toBe(getEditableThemeSettingsPayload(resolved).revision);
  });
});
