// @vitest-environment jsdom
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  ADMIN_SITE_TIMEZONE_DEFAULT,
  canonicalizeAdminThemeSettings,
  validateAdminThemeSettings
} from '../src/lib/admin-console/theme-shared';
import {
  describeSiteTimezoneControl,
  type SiteTimezoneControlState
} from '../src/lib/settings/public';
import type { SettingSource } from '../src/lib/settings/schema';
import { getEditableThemeSettingsPayload, type EditableThemeSettings } from '../src/lib/theme-settings';
import {
  ADMIN_THEME_CONTROL_IDS,
  type AdminThemeControls
} from '../src/scripts/admin-console/controls';
import { createFormCodec } from '../src/scripts/admin-console/form-codec';
import { createValidation } from '../src/scripts/admin-console/validation';
import {
  COMMON_SITE_TIME_ZONES,
  buildTimeZoneOptions,
  formatTimeZoneOffsetLabel,
  formatTimeZonePreview,
  getTimeZoneOffsetMinutes,
  listSupportedTimeZones,
  matchesTimeZoneQuery,
  normalizeTimeZoneQuery
} from '../src/utils/timezone';

/**
 * 后台「主题 → 站点设置 → 站点时区」（ac-1 UI 侧）：
 * - 输入框可搜索：候选 = 常用项置顶 + `Intl.supportedValuesOf('timeZone')`，
 *   `Intl` 不支持时只保留常用项，输入框仍是自由文本；
 * - 输入下方实时显示「当前：YYYY-MM-DD HH:mm（UTC±H）」；
 * - 来源徽标由服务端解析的结果驱动：env 只读并提示改环境变量后重启、default 提示站点默认、new 显示自定义；
 * - 保存路径与校验不变：非法值仍走 `site.timezone` 的 pushIssue，并聚焦回 `#site-timezone`。
 */

const FIXED_INSTANT = new Date('2026-12-01T08:57:42.000Z');

const readSource = (relative: string): Promise<string> =>
  readFile(path.join(process.cwd(), relative), 'utf8');

type IntlWithSupportedValuesOf = { supportedValuesOf?: (key: string) => string[] };

/** 临时替换 `Intl.supportedValuesOf`，跑完恢复（用于「浏览器不支持」的降级路径）。 */
const withSupportedValuesOf = <T>(implementation: ((key: string) => string[]) | undefined, run: () => T): T => {
  const intl = Intl as unknown as IntlWithSupportedValuesOf;
  const original = intl.supportedValuesOf;
  if (implementation) {
    intl.supportedValuesOf = implementation;
  } else {
    delete intl.supportedValuesOf;
  }
  try {
    return run();
  } finally {
    if (original) {
      intl.supportedValuesOf = original;
    } else {
      delete intl.supportedValuesOf;
    }
  }
};

describe('站点时区候选：常用项置顶与搜索匹配', () => {
  it('常用项按固定顺序置顶，且与 Intl 清单去重', () => {
    const options = buildTimeZoneOptions({
      available: ['America/New_York', 'Pacific/Auckland', 'Asia/Shanghai']
    });

    expect(options.slice(0, COMMON_SITE_TIME_ZONES.length)).toEqual([...COMMON_SITE_TIME_ZONES]);
    expect(options.filter((timeZone) => timeZone === 'America/New_York')).toHaveLength(1);
    expect(options).toContain('Pacific/Auckland');
    expect(options).toEqual([...new Set(options)]);
  });

  it('搜索大小写不敏感，空格按 IANA 的下划线归一', () => {
    expect(normalizeTimeZoneQuery('  New   York ')).toBe('new_york');
    expect(matchesTimeZoneQuery('America/New_York', 'new york')).toBe(true);
    expect(matchesTimeZoneQuery('America/New_York', 'NEW_YORK')).toBe(true);
    expect(matchesTimeZoneQuery('Asia/Shanghai', 'shang')).toBe(true);
    expect(matchesTimeZoneQuery('Asia/Shanghai', 'tokyo')).toBe(false);
    expect(matchesTimeZoneQuery('UTC', 'utc')).toBe(true);
    expect(buildTimeZoneOptions({ available: ['Asia/Tokyo', 'Asia/Shanghai'], query: 'shang' })).toEqual([
      'Asia/Shanghai'
    ]);
    expect(buildTimeZoneOptions({ available: [], query: 'shang' })).toContain('Asia/Shanghai');
  });

  it('空查询返回完整候选；查不到时返回空数组（输入框仍可自由输入）', () => {
    const options = buildTimeZoneOptions({ available: ['Pacific/Auckland'] });
    expect(options).toEqual([...COMMON_SITE_TIME_ZONES, 'Pacific/Auckland']);

    expect(buildTimeZoneOptions({ available: ['Pacific/Auckland'], query: 'nowhere-zone' })).toEqual([]);
    expect(buildTimeZoneOptions({ available: [], query: '' })).toEqual([...COMMON_SITE_TIME_ZONES]);
  });

  it('候选清单会裁掉空白、重复与非法时区（外部注入的清单不可信）', () => {
    const options = buildTimeZoneOptions({
      common: ['Asia/Shanghai', 'UTC'],
      available: [' Asia/Tokyo ', 'UTC', 'Not/AZone', '', 'Pacific/Auckland']
    });
    expect(options).toEqual(['Asia/Shanghai', 'UTC', 'Asia/Tokyo', 'Pacific/Auckland']);
  });

  it('非字符串查询等价于空查询', () => {
    expect(matchesTimeZoneQuery('Asia/Tokyo', undefined)).toBe(true);
    expect(matchesTimeZoneQuery('Asia/Tokyo', null)).toBe(true);
    expect(normalizeTimeZoneQuery(42)).toBe('');
  });

  it('Intl.supportedValuesOf 不可用时只保留常用项，不抛错', () => {
    const options = withSupportedValuesOf(undefined, () => buildTimeZoneOptions());
    expect(options).toEqual([...COMMON_SITE_TIME_ZONES]);
  });

  it('Intl.supportedValuesOf 抛错时同样退化为常用项', () => {
    const options = withSupportedValuesOf(
      () => {
        throw new RangeError('unsupported');
      },
      () => ({ options: buildTimeZoneOptions(), supported: listSupportedTimeZones() })
    );
    expect(options.options).toEqual([...COMMON_SITE_TIME_ZONES]);
    expect(options.supported).toEqual([]);
  });

  it('支持时返回 Intl 的 IANA 清单', () => {
    const supported = listSupportedTimeZones();
    expect(supported.length).toBeGreaterThan(0);
    expect(supported).toContain('Asia/Shanghai');
    expect(supported).toContain('Europe/London');
  });
});

describe('站点时区预览：本地时间与 UTC 偏移', () => {
  it('偏移分钟数与文案覆盖整点、半小时与负偏移', () => {
    expect(getTimeZoneOffsetMinutes('Asia/Shanghai', FIXED_INSTANT)).toBe(480);
    expect(getTimeZoneOffsetMinutes('Asia/Kolkata', FIXED_INSTANT)).toBe(330);
    expect(getTimeZoneOffsetMinutes('UTC', FIXED_INSTANT)).toBe(0);
    expect(getTimeZoneOffsetMinutes('America/New_York', new Date('2026-12-01T12:00:00.000Z'))).toBe(-300);
    expect(getTimeZoneOffsetMinutes('America/New_York', new Date('2026-07-01T12:00:00.000Z'))).toBe(-240);
    expect(getTimeZoneOffsetMinutes('Not/AZone', FIXED_INSTANT)).toBeNull();

    expect(formatTimeZoneOffsetLabel(480)).toBe('UTC+8');
    expect(formatTimeZoneOffsetLabel(330)).toBe('UTC+5:30');
    expect(formatTimeZoneOffsetLabel(0)).toBe('UTC');
    expect(formatTimeZoneOffsetLabel(-300)).toBe('UTC-5');
    expect(formatTimeZoneOffsetLabel(-210)).toBe('UTC-3:30');
    // IANA 的 Etc/GMT 系列与直觉符号相反：Etc/GMT+12 是 UTC-12。
    expect(getTimeZoneOffsetMinutes('Etc/GMT+12', FIXED_INSTANT)).toBe(-720);
  });

  it('预览文案是「当前：YYYY-MM-DD HH:mm（UTC±H）」', () => {
    expect(formatTimeZonePreview('Asia/Shanghai', FIXED_INSTANT)).toEqual({
      dateTimeText: '2026-12-01 16:57',
      offsetLabel: 'UTC+8',
      text: '当前：2026-12-01 16:57（UTC+8）'
    });
    expect(formatTimeZonePreview('Asia/Tokyo', FIXED_INSTANT)?.text).toBe('当前：2026-12-01 17:57（UTC+9）');
    expect(formatTimeZonePreview('UTC', FIXED_INSTANT)?.text).toBe('当前：2026-12-01 08:57（UTC）');
    expect(formatTimeZonePreview('Asia/Kolkata', FIXED_INSTANT)?.text).toBe('当前：2026-12-01 14:27（UTC+5:30）');
    // 跨日：UTC 的 12-01 08:57 在洛杉矶还是 11-30
    expect(formatTimeZonePreview('America/Los_Angeles', FIXED_INSTANT)?.text).toBe(
      '当前：2026-12-01 00:57（UTC-8）'
    );
    expect(formatTimeZonePreview('Not/AZone', FIXED_INSTANT)).toBeNull();
    // 前后空白按 IANA 名称裁剪后再预览
    expect(formatTimeZonePreview('  Asia/Tokyo  ', FIXED_INSTANT)?.text).toBe(
      '当前：2026-12-01 17:57（UTC+9）'
    );
  });
});

describe('来源徽标：env / default / new / 非法值', () => {
  const describeWith = (patch: {
    source?: SettingSource;
    timezone?: string;
    at?: Date;
  }): SiteTimezoneControlState =>
    describeSiteTimezoneControl({
      source: patch.source ?? 'default',
      timezone: patch.timezone ?? ADMIN_SITE_TIMEZONE_DEFAULT,
      defaultTimezone: ADMIN_SITE_TIMEZONE_DEFAULT,
      at: patch.at ?? FIXED_INSTANT
    });

  it('env：只读并提示改环境变量后重启', () => {
    const state = describeWith({ source: 'env', timezone: 'America/New_York' });
    expect(state.source).toBe('env');
    expect(state.disabled).toBe(true);
    expect(state.badgeText).toBe('来源：环境变量覆盖');
    expect(state.tone).toBe('warning');
    expect(state.hintText).toContain('SITE_TIMEZONE');
    expect(state.hintText).toContain('重启 dev server');
    expect(state.previewText).not.toContain('America/New_York');
    expect(state.previewText).toMatch(/^当前：\d{4}-\d{2}-\d{2} \d{2}:\d{2}（UTC[+-]\d+(?::\d{2})?）$/);
  });

  it('default：提示未自定义、使用站点默认', () => {
    const state = describeWith({ source: 'default', timezone: ADMIN_SITE_TIMEZONE_DEFAULT });
    expect(state.source).toBe('default');
    expect(state.disabled).toBe(false);
    expect(state.badgeText).toBe('来源：站点默认');
    expect(state.tone).toBe('neutral');
    expect(state.hintText).toContain('使用站点默认');
    expect(state.hintText).toContain(ADMIN_SITE_TIMEZONE_DEFAULT);
    expect(state.previewText).toBe('当前：2026-12-01 16:57（UTC+8）');
  });

  it('new：显示自定义并说明写入 site.json', () => {
    const state = describeWith({ source: 'new', timezone: 'America/New_York' });
    expect(state.source).toBe('new');
    expect(state.disabled).toBe(false);
    expect(state.badgeText).toBe('来源：自定义');
    expect(state.tone).toBe('info');
    expect(state.hintText).toContain('site.json');
    expect(state.hintText).toContain('重启 dev server');
    expect(state.previewText).toMatch(/（UTC-5|UTC-4）$/);
  });

  it('清空输入按「站点默认」处理（保存时会回落到默认值）', () => {
    const state = describeWith({ source: 'new', timezone: '   ' });
    expect(state.source).toBe('default');
    expect(state.badgeText).toBe('来源：站点默认');
    expect(state.previewText).toBe('当前：2026-12-01 16:57（UTC+8）');
  });

  it('非法值给危险色提示，不假装能预览', () => {
    const state = describeWith({ source: 'new', timezone: 'Asia/Shangai' });
    expect(state.valid).toBe(false);
    expect(state.disabled).toBe(false);
    expect(state.badgeText).toBe('来源：时区无效');
    expect(state.tone).toBe('danger');
    expect(state.previewText).toContain('无法识别该时区');
    expect(state.hintText).toContain('IANA');
  });

  it('legacy 来源与 default 同档（时区不会来自 legacy，但不能把来源漏成空）', () => {
    const state = describeWith({ source: 'legacy', timezone: ADMIN_SITE_TIMEZONE_DEFAULT });
    expect(state.source).toBe('default');
    expect(state.badgeText).toBe('来源：站点默认');
  });

  it('站点默认值可注入：换 site.config 的默认时区后文案与预览跟着变', () => {
    const state = describeSiteTimezoneControl({
      source: 'default',
      timezone: 'Europe/London',
      defaultTimezone: 'Europe/London',
      at: FIXED_INSTANT
    });
    expect(state.source).toBe('default');
    expect(state.hintText).toContain('Europe/London');
    expect(state.previewText).toBe('当前：2026-12-01 08:57（UTC）');
  });
});

describe('后台站点设置组件与控件 id', () => {
  it('站点设置组件把纯文本输入升级为可搜索 datalist + 预览 + 来源标记', async () => {
    const section = await readSource('src/components/admin/AdminSiteSection.astro');

    expect(section).toContain('id="site-timezone"');
    expect(section).toContain('list="site-timezone-options"');
    expect(section).toContain('datalist id="site-timezone-options"');
    expect(section).toContain('id="site-timezone-field"');
    expect(section).toContain('id="site-timezone-source"');
    expect(section).toContain('id="site-timezone-preview"');
    expect(section).toContain('id="site-timezone-hint"');
    // 来源在服务端解析：浏览器端不读 process.env
    expect(section).toContain('sources.site.timezone');
    expect(section).not.toContain('process.env');
    // env 覆盖时禁用输入，来源徽标带 tone
    expect(section).toMatch(/disabled=\{siteTimezoneState.disabled\}/);
    expect(section).toMatch(/data-tone=\{siteTimezoneState.tone\}/);
    // 候选由 scripts/admin-console 在浏览器里生成：.astro 只留空的 datalist，不硬编码时区表
    expect(section).toContain('<datalist id="site-timezone-options"></datalist>');
  });

  it('控件 id 单一来源：时区相关控件都进 controls.ts 映射', async () => {
    expect(ADMIN_THEME_CONTROL_IDS.inputSiteTimezone).toBe('site-timezone');
    expect(ADMIN_THEME_CONTROL_IDS.inputSiteTimezoneOptions).toBe('site-timezone-options');
    expect(ADMIN_THEME_CONTROL_IDS.siteTimezoneFieldEl).toBe('site-timezone-field');
    expect(ADMIN_THEME_CONTROL_IDS.siteTimezoneSourceEl).toBe('site-timezone-source');
    expect(ADMIN_THEME_CONTROL_IDS.siteTimezonePreviewEl).toBe('site-timezone-preview');
    expect(ADMIN_THEME_CONTROL_IDS.siteTimezoneHintEl).toBe('site-timezone-hint');

    // 映射与标记必须成对：只改一处（id 或组件）会在这里红。
    const section = await readSource('src/components/admin/AdminSiteSection.astro');
    for (const key of [
      'inputSiteTimezone',
      'inputSiteTimezoneOptions',
      'siteTimezoneFieldEl',
      'siteTimezoneSourceEl',
      'siteTimezonePreviewEl',
      'siteTimezoneHintEl'
    ] as const) {
      expect(section, `${key} 对应的 id 未出现在 AdminSiteSection`).toContain(
        `id="${ADMIN_THEME_CONTROL_IDS[key]}"`
      );
    }
  });

  it('浏览器端脚本不读 process.env，只消费服务端渲染的 data-timezone-source', async () => {
    const codec = await readSource('src/scripts/admin-console/form-codec/settings.ts');
    expect(codec).not.toContain('process.env');
    expect(codec).toContain('dataset.timezoneSource');
  });
});

type TimezoneDom = {
  controls: AdminThemeControls;
  form: HTMLFormElement;
  input: HTMLInputElement;
  options: HTMLDataListElement;
  source: HTMLElement;
  preview: HTMLElement;
  hint: HTMLElement;
  field: HTMLElement;
};

const TIMEZONE_DOM_TEMPLATE = `
  <form id="admin-form">
    <div id="site-timezone-field" data-timezone-source="__SOURCE__">
      <input id="site-timezone" type="text" />
      <datalist id="site-timezone-options"></datalist>
      <p>
        <span id="site-timezone-source"></span>
        <span id="site-timezone-preview"></span>
      </p>
      <p id="site-timezone-hint"></p>
    </div>
  </form>
`;

/** Proxy 兜底：未显式注入的控件按 input 元素生成，避免为 100+ 控件手写假字面量。 */
const createFakeControls = (overrides: Record<string, HTMLElement>): AdminThemeControls => {
  const cache = new Map<string, HTMLElement>(Object.entries(overrides));
  return new Proxy({} as Record<string, HTMLElement>, {
    get(_target, property) {
      if (typeof property !== 'string') return undefined;
      const cached = cache.get(property);
      if (cached) return cached;
      const element = document.createElement('input');
      cache.set(property, element);
      return element;
    }
  }) as unknown as AdminThemeControls;
};

const createTimezoneDom = (
  { source = 'default' }: { source?: 'env' | 'new' | 'default' } = {}
): TimezoneDom => {
  document.body.innerHTML = TIMEZONE_DOM_TEMPLATE.replace('__SOURCE__', source);
  const form = document.getElementById('admin-form') as HTMLFormElement;
  const field = document.getElementById('site-timezone-field') as HTMLElement;
  const input = document.getElementById('site-timezone') as HTMLInputElement;
  const options = document.getElementById('site-timezone-options') as HTMLDataListElement;
  const sourceEl = document.getElementById('site-timezone-source') as HTMLElement;
  const preview = document.getElementById('site-timezone-preview') as HTMLElement;
  const hint = document.getElementById('site-timezone-hint') as HTMLElement;

  return {
    form,
    field,
    input,
    options,
    source: sourceEl,
    preview,
    hint,
    controls: createFakeControls({
      form,
      inputSiteTimezone: input,
      inputSiteTimezoneOptions: options,
      siteTimezoneFieldEl: field,
      siteTimezoneSourceEl: sourceEl,
      siteTimezonePreviewEl: preview,
      siteTimezoneHintEl: hint
    })
  };
};

const createSocialDeps = () => ({
  getCustomRows: () => [] as HTMLElement[],
  getCustomRowLabelInput: () => null,
  defaultCustomSocialIconKey: 'website' as const,
  normalizeCustomSocialLabel: (value: unknown) => String(value ?? '').trim(),
  replaceCustomRows: () => {},
  normalizeSocialOrders: () => {},
  getPresetSocialOrder: () => ({ github: 1, x: 2, email: 3 })
});

const createTimezoneCodec = (dom: TimezoneDom) =>
  createFormCodec({
    footerStartYearMax: 2030,
    query: () => null,
    getNavRows: () => [],
    controls: dom.controls,
    social: createSocialDeps()
  });

const readDatalistValues = (dom: TimezoneDom): string[] =>
  Array.from(dom.options.querySelectorAll('option')).map((option) => option.getAttribute('value') ?? '');

const baseSettings = (): EditableThemeSettings => structuredClone(getEditableThemeSettingsPayload().settings);

const applyTimezone = (codec: ReturnType<typeof createTimezoneCodec>, timezone: string): void => {
  const settings = baseSettings();
  settings.site.timezone = timezone;
  codec.applySettings(canonicalizeAdminThemeSettings(settings));
};

const typeTimezone = (dom: TimezoneDom, value: string): void => {
  dom.input.value = value;
  dom.input.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('表单编解码：时区读值、预览联动与 datalist 候选', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('applySettings 写入值，并同步预览、来源徽标、提示与完整候选表', () => {
    const dom = createTimezoneDom({ source: 'new' });
    const codec = createTimezoneCodec(dom);

    applyTimezone(codec, ADMIN_SITE_TIMEZONE_DEFAULT);

    expect(dom.input.value).toBe(ADMIN_SITE_TIMEZONE_DEFAULT);
    expect(dom.source.textContent).toBe('来源：站点默认');
    expect(dom.source.dataset.tone).toBe('neutral');
    expect(dom.hint.textContent).toContain('使用站点默认');
    expect(dom.preview.textContent).toMatch(/^当前：\d{4}-\d{2}-\d{2} \d{2}:\d{2}（UTC\+8）$/);

    // applySettings 后候选是完整清单（不是被当前值过滤后的子集）
    const values = readDatalistValues(dom);
    expect(values.slice(0, COMMON_SITE_TIME_ZONES.length)).toEqual([...COMMON_SITE_TIME_ZONES]);
    expect(values.length).toBeGreaterThan(COMMON_SITE_TIME_ZONES.length);
  });

  it('自定义时区显示「来源：自定义」并说明来自 site.json', () => {
    const dom = createTimezoneDom({ source: 'new' });
    const codec = createTimezoneCodec(dom);

    applyTimezone(codec, 'America/New_York');

    expect(dom.input.value).toBe('America/New_York');
    expect(dom.source.textContent).toBe('来源：自定义');
    expect(dom.source.dataset.tone).toBe('info');
    expect(dom.hint.textContent).toContain('site.json');
    expect(dom.preview.textContent).toMatch(/^当前：\d{4}-\d{2}-\d{2} \d{2}:\d{2}（UTC-5|UTC-4）$/);
  });

  it('SITE_TIMEZONE 覆盖时输入只读，提示改环境变量后重启', () => {
    const dom = createTimezoneDom({ source: 'env' });
    const codec = createTimezoneCodec(dom);

    applyTimezone(codec, 'America/New_York');

    expect(dom.input.disabled).toBe(true);
    expect(dom.source.textContent).toBe('来源：环境变量覆盖');
    expect(dom.source.dataset.tone).toBe('warning');
    expect(dom.hint.textContent).toContain('SITE_TIMEZONE');
    expect(dom.hint.textContent).toContain('重启 dev server');
  });

  it('输入时按关键字过滤候选（子串匹配，跨浏览器一致）', () => {
    const dom = createTimezoneDom();
    const codec = createTimezoneCodec(dom);
    applyTimezone(codec, ADMIN_SITE_TIMEZONE_DEFAULT);

    typeTimezone(dom, 'shang');
    expect(readDatalistValues(dom)).toEqual(['Asia/Shanghai']);

    typeTimezone(dom, 'new york');
    expect(readDatalistValues(dom)).toEqual(['America/New_York']);

    typeTimezone(dom, 'nowhere-zone');
    expect(readDatalistValues(dom)).toEqual([]);
    expect(dom.source.textContent).toBe('来源：时区无效');
    expect(dom.source.dataset.tone).toBe('danger');
    expect(dom.preview.textContent).toContain('无法识别该时区');

    // 选定 / 失焦后恢复完整候选，列表不会被上一条查询永久收窄。
    dom.input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(readDatalistValues(dom).slice(0, COMMON_SITE_TIME_ZONES.length)).toEqual([...COMMON_SITE_TIME_ZONES]);
    expect(readDatalistValues(dom).length).toBeGreaterThan(COMMON_SITE_TIME_ZONES.length);
  });

  it('清空输入回到站点默认（保存值仍会回落到默认时区）', () => {
    const dom = createTimezoneDom();
    const codec = createTimezoneCodec(dom);
    applyTimezone(codec, 'Asia/Tokyo');

    typeTimezone(dom, '  ');
    expect(dom.source.textContent).toBe('来源：站点默认');
    expect(dom.preview.textContent).toMatch(/（UTC\+8）$/);
    expect(codec.collectSettings().site.timezone).toBe(ADMIN_SITE_TIMEZONE_DEFAULT);
    expect(readDatalistValues(dom).slice(0, COMMON_SITE_TIME_ZONES.length)).toEqual([...COMMON_SITE_TIME_ZONES]);
  });

  it('Intl.supportedValuesOf 不可用时候选只剩常用项，输入仍可自由填写', () => {
    const dom = createTimezoneDom();
    const codec = createTimezoneCodec(dom);

    withSupportedValuesOf(undefined, () => applyTimezone(codec, 'Pacific/Auckland'));

    expect(readDatalistValues(dom)).toEqual([...COMMON_SITE_TIME_ZONES]);
    // 自由输入不受候选限制：值仍能写进表单
    expect(dom.input.value).toBe('Pacific/Auckland');
    expect(codec.collectSettings().site.timezone).toBe('Pacific/Auckland');
  });

  it('applySettings 不覆盖服务端渲染的来源标记（env 只读状态保持）', () => {
    const dom = createTimezoneDom({ source: 'env' });
    const codec = createTimezoneCodec(dom);

    applyTimezone(codec, 'Europe/London');
    applyTimezone(codec, 'Europe/London');

    expect(dom.field.dataset.timezoneSource).toBe('env');
    expect(dom.input.disabled).toBe(true);
  });
});

describe('保存路径与校验不变：非法值仍走 site.timezone', () => {
  it('合法时区通过共享校验，空值与非法值仍报站点时区错误', () => {
    const settings = baseSettings();
    settings.site.timezone = ADMIN_SITE_TIMEZONE_DEFAULT;
    expect(validateAdminThemeSettings(settings).filter((issue) => issue.path === 'site.timezone')).toEqual([]);

    settings.site.timezone = 'Asia/Shangai';
    expect(validateAdminThemeSettings(settings)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'site.timezone',
          message: '站点时区必须是有效的 IANA 时区（示例：Asia/Shanghai）'
        })
      ])
    );

    settings.site.timezone = '';
    expect(validateAdminThemeSettings(settings)).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'site.timezone', message: '站点时区不能为空' })])
    );
  });

  it('共享校验把站点时区聚焦回 #site-timezone（表驱动映射）', () => {
    const dom = createTimezoneDom();
    const validation = createValidation({
      form: dom.form,
      queryAll: (parent, selector) => Array.from(parent.querySelectorAll(selector)),
      footerStartYearMax: 2030,
      socialCustomAddBtn: document.createElement('button'),
      controls: dom.controls,
      social: {
        getPresetFieldTarget: () => () => null,
        getCustomFieldTarget: () => () => null,
        getCustomVisibilityTarget: () => () => null
      },
      nav: { getNavFieldTarget: () => () => null, getFirstNavLabelTarget: () => null }
    });

    const broken = canonicalizeAdminThemeSettings(baseSettings());
    broken.site.timezone = 'Asia/Shangai';

    const issues = validation.validateSettings(broken);
    const timezoneIssue = issues.find((issue) => issue.message.includes('站点时区'));
    expect(timezoneIssue).toBeDefined();
    expect(validation.resolveIssueField(timezoneIssue!)).toBe(dom.input);
  });

  it('保存时站点时区仍只写同一个键（collectSettings 原样读回）', () => {
    const dom = createTimezoneDom();
    const codec = createTimezoneCodec(dom);

    dom.input.value = 'Asia/Tokyo';
    expect(codec.collectSettings().site.timezone).toBe('Asia/Tokyo');

    dom.input.value = 'Not/AZone';
    // 客户端不做时区白名单过滤：非法值原样交给共享校验报错。
    expect(codec.collectSettings().site.timezone).toBe('Not/AZone');
  });
});
