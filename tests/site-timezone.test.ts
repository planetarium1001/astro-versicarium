import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_SITE_TIMEZONE } from '../site.config.mjs';
import { ADMIN_SITE_TIMEZONE_DEFAULT } from '../src/lib/admin-console/theme-shared';
import { DEFAULT_SITE } from '../src/lib/settings/defaults';
import {
  createThemeSettingsResolver,
  type ThemeSettingsGroupReader
} from '../src/lib/settings/read';
import type { ThemeSettingsFileGroup, ThemeSettingsResolved } from '../src/lib/settings/schema';
import {
  getSiteTimezone,
  isValidTimeZone,
  resolveSiteTimezone
} from '../src/utils/site-timezone';
import { isValidIanaTimeZone } from '../src/utils/timezone';

/**
 * 站点时区（ac-1 数据侧）：
 * - 优先级只有一份实现（ARCH-03）：`SITE_TIMEZONE` > `site.json` 的 `timezone` > `site.config.mjs` 默认值；
 * - 默认值只有一份事实来源：`site.config.mjs` 的 `DEFAULT_SITE_TIMEZONE`；settings 默认值从它派生，
 *   后台常量必须与它一致（这里是漂移守卫）；
 * - settings 层把同一优先级映射成后台可展示的来源（env / new / default）；
 * - 非法的 `SITE_TIMEZONE` 必须抛错，非法的 `site.json` 时区回退默认值。
 *
 * 后台选择器的 UI 行为（常用项、搜索、预览、只读来源）在 admin-theme-timezone.test.ts 覆盖。
 */

const originalSiteTimezone = process.env.SITE_TIMEZONE;
const originalProjectRoot = process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT;

const tempRoots: string[] = [];

const restoreEnvValue = (key: string, value: string | undefined): void => {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
};

afterEach(async () => {
  restoreEnvValue('SITE_TIMEZONE', originalSiteTimezone);
  restoreEnvValue('ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT', originalProjectRoot);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 建一个只含 `src/data/settings/site.json` 的临时项目根，供 getSiteTimezone 读盘。 */
const createProjectRoot = async (siteJson: string): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), 'astro-whono-site-timezone-'));
  tempRoots.push(root);
  const settingsDir = path.join(root, 'src', 'data', 'settings');
  await mkdir(settingsDir, { recursive: true });
  await writeFile(path.join(settingsDir, 'site.json'), siteJson, 'utf8');
  return root;
};

const useProjectRoot = async (siteJson: string): Promise<string> => {
  const root = await createProjectRoot(siteJson);
  process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = root;
  return root;
};

describe('resolveSiteTimezone：站点时区优先级的唯一实现', () => {
  it('SITE_TIMEZONE > site.json > 默认值', () => {
    expect(resolveSiteTimezone({})).toEqual({ timezone: 'Asia/Shanghai', source: 'default' });
    expect(resolveSiteTimezone({ siteJsonTimezone: 'America/New_York' })).toEqual({
      timezone: 'America/New_York',
      source: 'site-json'
    });
    expect(
      resolveSiteTimezone({ envTimezone: 'Europe/London', siteJsonTimezone: 'America/New_York' })
    ).toEqual({ timezone: 'Europe/London', source: 'env' });
  });

  it('空白环境变量不算覆盖，前后空白会被裁掉', () => {
    expect(resolveSiteTimezone({ envTimezone: '   ', siteJsonTimezone: 'Asia/Tokyo' })).toEqual({
      timezone: 'Asia/Tokyo',
      source: 'site-json'
    });
    expect(resolveSiteTimezone({ envTimezone: ' Europe/London ' })).toEqual({
      timezone: 'Europe/London',
      source: 'env'
    });
    expect(resolveSiteTimezone({ siteJsonTimezone: ' Asia/Tokyo ' })).toEqual({
      timezone: 'Asia/Tokyo',
      source: 'site-json'
    });
  });

  it('非法的 SITE_TIMEZONE 直接抛错，不静默回退到 site.json', () => {
    expect(() => resolveSiteTimezone({ envTimezone: 'Asia/Shangai' })).toThrow(/Invalid SITE_TIMEZONE/);
    expect(() =>
      resolveSiteTimezone({ envTimezone: 'Asia/Shangai', siteJsonTimezone: 'America/New_York' })
    ).toThrow(/Invalid SITE_TIMEZONE/);
  });

  it('site.json 的空白与非 IANA 值都回退默认值（source 仍是 default）', () => {
    expect(resolveSiteTimezone({ siteJsonTimezone: '' })).toEqual({
      timezone: DEFAULT_SITE_TIMEZONE,
      source: 'default'
    });
    expect(resolveSiteTimezone({ siteJsonTimezone: '   ' })).toEqual({
      timezone: DEFAULT_SITE_TIMEZONE,
      source: 'default'
    });
    expect(resolveSiteTimezone({ siteJsonTimezone: 'Not/AZone' })).toEqual({
      timezone: DEFAULT_SITE_TIMEZONE,
      source: 'default'
    });
    expect(resolveSiteTimezone({ siteJsonTimezone: 42 })).toEqual({
      timezone: DEFAULT_SITE_TIMEZONE,
      source: 'default'
    });
  });

  it('fallback 可注入，便于站点替换默认值', () => {
    expect(resolveSiteTimezone({ fallback: 'Europe/London' })).toEqual({
      timezone: 'Europe/London',
      source: 'default'
    });
  });

  it('isValidTimeZone 与 isValidIanaTimeZone 是同一判定', () => {
    expect(isValidTimeZone).toBe(isValidIanaTimeZone);
    expect(isValidTimeZone('Asia/Shanghai')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Asia/Shangai')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
});

describe('站点默认时区只有一个来源', () => {
  it('site.config / settings 默认值 / 后台常量三处一致', () => {
    expect(DEFAULT_SITE_TIMEZONE).toBe('Asia/Shanghai');
    expect(DEFAULT_SITE.timezone).toBe(DEFAULT_SITE_TIMEZONE);
    expect(ADMIN_SITE_TIMEZONE_DEFAULT).toBe(DEFAULT_SITE_TIMEZONE);
  });
});

describe('getSiteTimezone：服务端按优先级读取', () => {
  it('SITE_TIMEZONE 覆盖 site.json', async () => {
    await useProjectRoot(JSON.stringify({ timezone: 'America/New_York' }));
    process.env.SITE_TIMEZONE = 'Europe/London';
    expect(getSiteTimezone()).toBe('Europe/London');
  });

  it('没有 SITE_TIMEZONE 时读 site.json 的 timezone', async () => {
    await useProjectRoot(JSON.stringify({ timezone: 'America/New_York' }));
    delete process.env.SITE_TIMEZONE;
    expect(getSiteTimezone()).toBe('America/New_York');
  });

  it('site.json 缺失、损坏或时区非法时回退默认值', async () => {
    delete process.env.SITE_TIMEZONE;

    // site.json 不存在（临时根里没有 settings 目录）：走默认值
    const emptyRoot = await mkdtemp(path.join(tmpdir(), 'astro-whono-site-timezone-empty-'));
    tempRoots.push(emptyRoot);
    process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT = emptyRoot;
    expect(getSiteTimezone()).toBe(DEFAULT_SITE_TIMEZONE);

    // 非法 JSON：读盘失败只告警，不把编辑器拖崩
    await useProjectRoot('{ invalid json');
    expect(getSiteTimezone()).toBe(DEFAULT_SITE_TIMEZONE);

    // 合法 JSON 但时区不合法：回退默认值
    await useProjectRoot(JSON.stringify({ timezone: 'Asia/Shangai' }));
    expect(getSiteTimezone()).toBe(DEFAULT_SITE_TIMEZONE);
  });

  it('非法的 SITE_TIMEZONE 在读取时就抛错，与构建期一致', async () => {
    await useProjectRoot(JSON.stringify({ timezone: 'America/New_York' }));
    process.env.SITE_TIMEZONE = 'Asia/Shangai';
    expect(() => getSiteTimezone()).toThrow(/Invalid SITE_TIMEZONE/);
  });
});

type RawSources = Partial<Record<ThemeSettingsFileGroup, Record<string, unknown>>>;

const createMemoryReader = (raw: RawSources): ThemeSettingsGroupReader => (group) => ({
  ok: true,
  value: raw[group]
});

const resolveSettings = ({
  raw = {},
  envTimezone = null
}: {
  raw?: RawSources;
  envTimezone?: string | null;
} = {}): ThemeSettingsResolved =>
  createThemeSettingsResolver({
    cache: false,
    reader: createMemoryReader(raw),
    legacy: {},
    heroImageExists: () => true,
    envTimezone
  }).getThemeSettings();

describe('settings 层：时区来源映射成 env / new / default', () => {
  it('没有 site.json 时来源是 default，值是站点默认时区', () => {
    const resolved = resolveSettings();
    expect(resolved.settings.site.timezone).toBe(DEFAULT_SITE_TIMEZONE);
    expect(resolved.sources.site.timezone).toBe('default');
  });

  it('site.json 写了 timezone 时来源是 new', () => {
    const resolved = resolveSettings({ raw: { site: { timezone: 'America/New_York' } } });
    expect(resolved.settings.site.timezone).toBe('America/New_York');
    expect(resolved.sources.site.timezone).toBe('new');
  });

  it('SITE_TIMEZONE 覆盖 site.json，来源是 env', () => {
    const resolved = resolveSettings({
      raw: { site: { timezone: 'America/New_York' } },
      envTimezone: 'Europe/London'
    });
    expect(resolved.settings.site.timezone).toBe('Europe/London');
    expect(resolved.sources.site.timezone).toBe('env');
  });

  it('site.json 的时区非法时来源回退 default，不让后台渲染出无效值', () => {
    const resolved = resolveSettings({ raw: { site: { timezone: 'Asia/Shangai' } } });
    expect(resolved.settings.site.timezone).toBe(DEFAULT_SITE_TIMEZONE);
    expect(resolved.sources.site.timezone).toBe('default');
  });

  it('非法的 SITE_TIMEZONE 在设置解析时同样抛错（启动/构建期暴露）', () => {
    expect(() => resolveSettings({ envTimezone: 'Asia/Shangai' })).toThrow(/Invalid SITE_TIMEZONE/);
  });
});
