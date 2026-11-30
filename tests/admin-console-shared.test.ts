// @vitest-environment jsdom
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { createFormCodec } from '../src/scripts/admin-console/form-codec';
import {
  normalizeSingleLine as normalizeSingleLineInput
} from '../src/scripts/admin-console/form-codec/context';
import { createValidation } from '../src/scripts/admin-console/validation';
import {
  ADMIN_THEME_CONTROL_IDS,
  queryAdminThemeControls,
  type AdminThemeControls
} from '../src/scripts/admin-console/controls';
import { normalizeMultiline, normalizeSingleLine as normalizeSingleLineValue } from '../src/lib/admin-console/theme-shared';
import {
  canonicalizeAdminThemeSettings,
  createAdminThemeSettingsCanonicalMismatchIssues,
  createAdminWritableThemeSettingsGroups,
  fillAdminThemeSettingsCompatibilityDefaults,
  getAdminNavOrderIssues,
  getAdminSocialOrderIssues,
  validateAdminThemeSettings
} from '../src/lib/admin-console/theme-shared';
import {
  getAdminImageFieldPreviewSrc,
  getAdminRenderedImagePreviewSrc
} from '../src/lib/admin-console/image-params';
import {
  ADMIN_FONT_COVERAGE_DEFAULT,
  ADMIN_PAGINATION_DEFAULTS,
  ADMIN_PAGINATION_PAGE_SIZE_MAX,
  ADMIN_SHELL_TITLE_NARROW_MAX_LENGTH
} from '../src/lib/admin-console/theme-shared';
import { getEditableThemeSettingsPayload, type EditableThemeSettings } from '../src/lib/theme-settings';
import {
  DEFAULT_ENTRY_SERIES_MODE,
  DEFAULT_ENTRY_SERIES_ORDER,
  DEFAULT_ENTRY_VERSION_NAME_MODE
} from '../src/lib/entry-display';
import {
  buildSearchHaystack,
  getBitsAvatarLocalFilePath,
  getHeroImageLocalFilePath,
  getSiteFaviconLocalFilePath,
  getSiteFaviconSizesFromPath,
  normalizeBitsAvatarPath,
  normalizeHeroImageSrc,
  normalizeSiteFaviconPath,
  tokenizeSearchQuery
} from '../src/utils/format';


/** 可编辑设置载荷的深拷贝，供各用例在副本上做规范化与校验断言。 */
const baseSettings = () => structuredClone(getEditableThemeSettingsPayload().settings);

describe('admin-console/theme-shared', () => {
  it('reports duplicate and range issues for social orders', () => {
    expect(
      getAdminSocialOrderIssues(
        { github: 1, x: 1, email: 99 },
        [{ key: 'custom-1', order: 2 }, { key: 'custom-2', order: 2 }]
      )
    ).toEqual([
      { type: 'duplicate', scope: 'preset', key: 'github', order: 1 },
      { type: 'duplicate', scope: 'preset', key: 'x', order: 1 },
      { type: 'range', scope: 'preset', key: 'email', order: 99 },
      { type: 'duplicate', scope: 'custom', key: 'custom-1', order: 2 },
      { type: 'duplicate', scope: 'custom', key: 'custom-2', order: 2 }
    ]);
  });

  it('reports duplicate and range issues for nav orders', () => {
    expect(
      getAdminNavOrderIssues([
        { key: 'blog', order: 1 },
        { key: 'bits', order: 1 },
        { key: 'about', order: 0 }
      ])
    ).toEqual([
      { type: 'duplicate', key: 'blog', order: 1 },
      { type: 'duplicate', key: 'bits', order: 1 },
      { type: 'range', key: 'about', order: 0 }
    ]);
  });

  it('normalizes valid hero image sources and rejects invalid local paths', () => {
    expect(normalizeHeroImageSrc('@/assets/hero/cover.webp')).toBe('src/assets/hero/cover.webp');
    expect(normalizeHeroImageSrc('public/images/hero.png')).toBe('/images/hero.png');
    expect(normalizeHeroImageSrc('https://example.com/hero.avif')).toBe('https://example.com/hero.avif');
    expect(normalizeHeroImageSrc('/images/hero.png?size=2')).toBeUndefined();
    expect(normalizeHeroImageSrc('../hero.png')).toBeUndefined();
    expect(getHeroImageLocalFilePath('src/assets/hero/cover.webp')).toBe('src/assets/hero/cover.webp');
    expect(getHeroImageLocalFilePath('/images/hero.png')).toBe('public/images/hero.png');
  });

  it('normalizes bits avatar paths and rejects invalid values', () => {
    expect(normalizeBitsAvatarPath(' author/avatar.webp ')).toBe('author/avatar.webp');
    expect(normalizeBitsAvatarPath('')).toBe('');
    expect(normalizeBitsAvatarPath('/author/avatar.webp')).toBeUndefined();
    expect(normalizeBitsAvatarPath('public/author/avatar.webp')).toBeUndefined();
    expect(normalizeBitsAvatarPath('https://example.com/avatar.webp')).toBeUndefined();
    expect(normalizeBitsAvatarPath('author/avatar.webp?v=2')).toBeUndefined();
    expect(getBitsAvatarLocalFilePath('author/avatar.webp')).toBe('public/author/avatar.webp');
  });

  it('normalizes site favicon paths per slot and parses sizes from file names', () => {
    expect(normalizeSiteFaviconPath('png', 'public/images/site/favicon-64x64-a1b2c3d4.png')).toBe(
      '/images/site/favicon-64x64-a1b2c3d4.png'
    );
    expect(normalizeSiteFaviconPath('png', ' /favicon-32x32.png ')).toBe('/favicon-32x32.png');
    expect(normalizeSiteFaviconPath('svg', '/favicon.svg')).toBe('/favicon.svg');
    expect(normalizeSiteFaviconPath('png', null)).toBeNull();
    expect(normalizeSiteFaviconPath('png', '')).toBeNull();
    expect(normalizeSiteFaviconPath('png', '/favicon.svg')).toBeUndefined();
    expect(normalizeSiteFaviconPath('svg', '/favicon.png')).toBeUndefined();
    expect(normalizeSiteFaviconPath('png', 'https://example.com/favicon.png')).toBeUndefined();
    expect(normalizeSiteFaviconPath('png', '/images/site/../secret.png')).toBeUndefined();
    expect(normalizeSiteFaviconPath('png', '/favicon.png?v=2')).toBeUndefined();
    expect(getSiteFaviconLocalFilePath('/images/site/favicon-64x64-a1b2c3d4.png')).toBe(
      'public/images/site/favicon-64x64-a1b2c3d4.png'
    );
    expect(getSiteFaviconSizesFromPath('/images/site/favicon-64x64-a1b2c3d4.png')).toBe('64x64');
    expect(getSiteFaviconSizesFromPath('/favicon-32x32.png')).toBe('32x32');
    expect(getSiteFaviconSizesFromPath('/images/site/favicon-a1b2c3d4.svg')).toBeNull();
  });

  it('normalizes admin image field preview sources through field contracts', () => {
    expect(getAdminImageFieldPreviewSrc('bits.images', 'bits/demo.webp', '/blog/')).toBe('/blog/bits/demo.webp');
    expect(getAdminImageFieldPreviewSrc('bits.images', 'https://example.com/demo.webp')).toBe(
      'https://example.com/demo.webp'
    );
    expect(getAdminImageFieldPreviewSrc('bits.images', 'http://example.com/demo.webp')).toBeNull();
    expect(getAdminImageFieldPreviewSrc('bits.images', 'data:image/png;base64,demo.png')).toBeNull();
    expect(getAdminImageFieldPreviewSrc('bits.images', '//example.com/demo.webp')).toBeNull();
    expect(getAdminImageFieldPreviewSrc('bits.images', '../demo.webp')).toBeNull();

    expect(getAdminImageFieldPreviewSrc('home.heroImageSrc', '/images/hero.png', '/blog/')).toBe('/blog/images/hero.png');
    expect(getAdminImageFieldPreviewSrc('home.heroImageSrc', 'src/assets/hero.png')).toBeNull();
    expect(getAdminImageFieldPreviewSrc('home.heroImageSrc', 'https://example.com/hero.webp')).toBe(
      'https://example.com/hero.webp'
    );
    expect(getAdminImageFieldPreviewSrc('home.heroImageSrc', 'http://example.com/hero.webp')).toBeNull();

    expect(getAdminImageFieldPreviewSrc('page.bits.defaultAuthor.avatar', 'author/avatar.svg', '/blog/')).toBe(
      '/blog/author/avatar.svg'
    );
  });

  it('normalizes rendered admin image preview sources before assigning img src', () => {
    expect(getAdminRenderedImagePreviewSrc('/_astro/hero.hash.png', '/blog/')).toBe('/blog/_astro/hero.hash.png');
    expect(getAdminRenderedImagePreviewSrc('/_astro/hero.hash.png?origWidth=1200&origHeight=800', '/blog/')).toBe(
      '/blog/_astro/hero.hash.png?origWidth=1200&origHeight=800'
    );
    expect(getAdminRenderedImagePreviewSrc('/blog/_astro/hero.hash.png', '/blog/')).toBe('/blog/_astro/hero.hash.png');
    expect(getAdminRenderedImagePreviewSrc('/@fs/D:/Server-Related/dev/astro-whono/src/assets/hero.png')).toBe(
      '/@fs/D:/Server-Related/dev/astro-whono/src/assets/hero.png'
    );
    expect(getAdminRenderedImagePreviewSrc('/@fs/D:/Server-Related/dev/astro-whono/src/assets/hero.png?origWidth=1200')).toBe(
      '/@fs/D:/Server-Related/dev/astro-whono/src/assets/hero.png?origWidth=1200'
    );
    expect(getAdminRenderedImagePreviewSrc('https://example.com/hero.webp')).toBe('https://example.com/hero.webp');
    expect(getAdminRenderedImagePreviewSrc('http://example.com/hero.webp')).toBeNull();
    expect(getAdminRenderedImagePreviewSrc('data:image/png;base64,hero.png')).toBeNull();
    expect(getAdminRenderedImagePreviewSrc('//example.com/hero.webp')).toBeNull();
    expect(getAdminRenderedImagePreviewSrc('/_astro/hero.hash.png#preview')).toBeNull();
  });

  it('tokenizes search query and builds normalized haystack text', () => {
    expect(tokenizeSearchQuery(' Astro   主题  astro ')).toEqual(['astro', '主题']);
    expect(
      buildSearchHaystack([' Title ', ' Description ', ['TagA', ' TagB '], '', null, 'Body'])
    ).toBe('title description taga tagb body');
  });

  it('canonicalizes admin settings snapshots and reports contract mismatches', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.site.title = `  ${raw.site.title}  `;
    raw.site.footer.startYear = String(raw.site.footer.startYear);
    raw.site.socialLinks.email = `mailto:${raw.site.socialLinks.email}`;
    raw.site.socialLinks.custom = [
      {
        id: 'custom-home',
        label: '',
        href: 'https://example.com',
        iconKey: 'globe',
        visible: 1,
        order: '4'
      }
    ];
    delete raw.page.about.subtitle;

    const canonical = canonicalizeAdminThemeSettings(raw, {
      footerStartYearMax: 2030,
      normalizeCustomSocialLabel: (value, iconKey) => String(value ?? '').trim() || iconKey
    });

    expect(canonical.site.title).toBe(getEditableThemeSettingsPayload().settings.site.title);
    expect(canonical.site.footer.startYear).toBe(getEditableThemeSettingsPayload().settings.site.footer.startYear);
    expect(canonical.site.socialLinks.email).toBe(getEditableThemeSettingsPayload().settings.site.socialLinks.email);
    expect(canonical.site.socialLinks.custom[0]).toMatchObject({
      iconKey: 'website',
      label: 'website',
      visible: true,
      order: 4
    });
    expect(validateAdminThemeSettings(canonical, { footerStartYearMax: 2030 })).toEqual([]);
    expect(
      createAdminThemeSettingsCanonicalMismatchIssues(raw, canonical).map((issue) => issue.path)
    ).toEqual(
      expect.arrayContaining([
        'site.title',
        'site.footer.startYear',
        'site.socialLinks.email',
        'site.socialLinks.custom[0].iconKey',
        'site.socialLinks.custom[0].label',
        'site.socialLinks.custom[0].visible',
        'site.socialLinks.custom[0].order',
        'page.about.subtitle'
      ])
    );
  });

  it('fills compatibility defaults for legacy admin overview and sidebar action snapshots', () => {
    const canonical = getEditableThemeSettingsPayload().settings;
    const legacySnapshot = structuredClone(canonical) as Record<string, any>;
    delete legacySnapshot.site.adminOverview;
    legacySnapshot.ui.sidebarActions = {
      showThemeToggle: canonical.ui.sidebarActions.showThemeToggle
    };

    const compatible = fillAdminThemeSettingsCompatibilityDefaults(
      legacySnapshot,
      canonical
    ) as Record<string, any>;

    const mismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(compatible, canonical).map((issue) => issue.path);
    expect(mismatchPaths).not.toContain('site.adminOverview');
    expect(mismatchPaths).not.toContain('ui.sidebarActions');
    expect(mismatchPaths).not.toContain('ui.sidebarActions.showRssLink');
    expect(mismatchPaths).not.toContain('ui.sidebarActions.showAdminEntry');
  });

  it('canonicalizes typography font ids against the registry per role', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.ui.typography.readable = 'lxgw-wenkai-lite';
    raw.ui.typography.copy = 'system-mono';
    raw.ui.typography.mono = 'bogus-font';
    raw.ui.typography.brand = 'system-mono';

    const canonical = canonicalizeAdminThemeSettings(raw);

    expect(canonical.ui.typography).toEqual({
      readable: 'lxgw-wenkai-lite',
      copy: 'lxgw-wenkai-lite',
      mono: 'system-mono',
      brand: 'serif-georgia'
    });

    const mismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(raw, canonical).map((issue) => issue.path);
    expect(mismatchPaths).toEqual(
      expect.arrayContaining(['ui.typography.copy', 'ui.typography.mono', 'ui.typography.brand'])
    );
    expect(mismatchPaths).not.toContain('ui.typography.readable');
  });

  it('fills compatibility defaults for legacy snapshots missing typography', () => {
    const canonical = getEditableThemeSettingsPayload().settings;
    const legacySnapshot = structuredClone(canonical) as Record<string, any>;
    delete legacySnapshot.ui.typography;

    const compatible = fillAdminThemeSettingsCompatibilityDefaults(legacySnapshot, canonical);
    const mismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(compatible, canonical).map((issue) => issue.path);
    expect(mismatchPaths).not.toContain('ui.typography');

    const partialSnapshot = structuredClone(canonical) as Record<string, any>;
    partialSnapshot.ui.typography = { readable: canonical.ui.typography.readable };
    const partialCompatible = fillAdminThemeSettingsCompatibilityDefaults(partialSnapshot, canonical);
    const partialMismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(partialCompatible, canonical).map(
      (issue) => issue.path
    );
    expect(partialMismatchPaths).not.toContain('ui.typography.copy');
    expect(partialMismatchPaths).not.toContain('ui.typography.mono');
    expect(partialMismatchPaths).not.toContain('ui.typography.brand');
  });

  it('validates typography font ids per role', () => {
    const settings = baseSettings() as Record<string, any>;
    settings.ui.typography.copy = 'system-mono';
    settings.ui.typography.mono = 'bogus-font';

    const paths = validateAdminThemeSettings(settings as EditableThemeSettings).map((issue) => issue.path);
    expect(paths).toContain('ui.typography.copy');
    expect(paths).toContain('ui.typography.mono');
    expect(paths).not.toContain('ui.typography.readable');
  });

  it('validates admin overview public display settings', () => {
    const settings = baseSettings();
    settings.site.adminOverview.publicVisible = false;
    settings.site.adminOverview.hiddenMessage = '暂未公开';
    settings.ui.sidebarActions.showAdminEntry = true;

    expect(validateAdminThemeSettings(settings)).toEqual([]);

    settings.site.adminOverview.hiddenMessage = '';
    expect(validateAdminThemeSettings(settings).map((issue) => issue.path)).toContain(
      'site.adminOverview.hiddenMessage'
    );
  });

  it('canonicalizes favicon slot paths and keeps invalid inputs for validation', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.site.favicon = {
      svg: null,
      png: ' public/images/site/favicon-64x64-a1b2c3d4.png ',
      appleTouchIcon: 'https://example.com/apple-touch-icon.png'
    };

    const canonical = canonicalizeAdminThemeSettings(raw);

    expect(canonical.site.favicon).toEqual({
      svg: null,
      png: '/images/site/favicon-64x64-a1b2c3d4.png',
      appleTouchIcon: 'https://example.com/apple-touch-icon.png'
    });

    const paths = validateAdminThemeSettings(canonical).map((issue) => issue.path);
    expect(paths).toContain('site.favicon.appleTouchIcon');
    expect(paths).not.toContain('site.favicon.png');
  });

  it('validates favicon file existence through localFileExists', () => {
    const settings = baseSettings();
    settings.site.favicon = {
      svg: null,
      png: '/images/site/favicon-64x64-a1b2c3d4.png',
      appleTouchIcon: null
    };

    const missing = validateAdminThemeSettings(settings, { localFileExists: () => false });
    expect(missing.map((issue) => issue.path)).toContain('site.favicon.png');
    expect(missing.find((issue) => issue.path === 'site.favicon.png')?.message).toContain(
      'public/images/site/favicon-64x64-a1b2c3d4.png'
    );

    const present = validateAdminThemeSettings(settings, { localFileExists: () => true });
    expect(present.map((issue) => issue.path)).not.toContain('site.favicon.png');
  });

  it('fills compatibility defaults for legacy snapshots missing the favicon block', () => {
    const canonical = getEditableThemeSettingsPayload().settings;
    const legacySnapshot = structuredClone(canonical) as Record<string, any>;
    delete legacySnapshot.site.favicon;

    const compatible = fillAdminThemeSettingsCompatibilityDefaults(legacySnapshot, canonical);
    const mismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(compatible, canonical).map(
      (issue) => issue.path
    );
    expect(mismatchPaths).not.toContain('site.favicon');

    const partialSnapshot = structuredClone(canonical) as Record<string, any>;
    partialSnapshot.site.favicon = { png: canonical.site.favicon.png };
    const partialCompatible = fillAdminThemeSettingsCompatibilityDefaults(partialSnapshot, canonical);
    const partialMismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(partialCompatible, canonical).map(
      (issue) => issue.path
    );
    expect(partialMismatchPaths).not.toContain('site.favicon.svg');
    expect(partialMismatchPaths).not.toContain('site.favicon.appleTouchIcon');
  });
});

/** 窄屏站点标题宽度是页面宽度百分比（默认 35%，范围 10–100），最终写到 `<html>` 的 `--site-title-max-inline`。 */
describe('admin-console/theme-shared：窄屏站点标题宽度百分比', () => {
  it('默认值 35%，缺失时补齐', () => {
    // 只断言默认值：站点设置文件里带不带该键、取值多少都不该影响结论
    const raw = baseSettings() as Record<string, any>;
    delete raw.site.titleMaxPercent;
    expect(canonicalizeAdminThemeSettings(raw).site.titleMaxPercent).toBe(35);
  });

  it('字符串数字会被规范化，越界会被夹取到 10–100', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.site.titleMaxPercent = '48';
    expect(canonicalizeAdminThemeSettings(raw).site.titleMaxPercent).toBe(48);

    raw.site.titleMaxPercent = 5;
    expect(canonicalizeAdminThemeSettings(raw).site.titleMaxPercent).toBe(10);

    raw.site.titleMaxPercent = 400;
    expect(canonicalizeAdminThemeSettings(raw).site.titleMaxPercent).toBe(100);

    raw.site.titleMaxPercent = 'abc';
    expect(canonicalizeAdminThemeSettings(raw).site.titleMaxPercent).toBe(35);
  });

  it('校验会拦住非整数与越界值', () => {
    const raw = baseSettings() as Record<string, any>;
    const ok = canonicalizeAdminThemeSettings(raw);
    expect(validateAdminThemeSettings(ok).map((issue) => issue.path)).not.toContain('site.titleMaxPercent');

    const broken = { ...ok, site: { ...ok.site, titleMaxPercent: 2 } };
    expect(validateAdminThemeSettings(broken).map((issue) => issue.path)).toContain('site.titleMaxPercent');
  });
});

/** 页面外缘间隙是内容盒到浏览器边缘的视觉距离（px，默认与下限 32，上限 160），最终决定 `<html>` 的内边距。 */
describe('admin-console/theme-shared：页面外缘间隙', () => {
  it('默认值 32，缺失时补齐', () => {
    const payload = getEditableThemeSettingsPayload().settings;
    expect(payload.site.pageGapPx).toBe(32);

    const raw = baseSettings() as Record<string, any>;
    delete raw.site.pageGapPx;
    expect(canonicalizeAdminThemeSettings(raw).site.pageGapPx).toBe(32);
  });

  it('字符串数字会被规范化，越界会被夹取到 32–160', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.site.pageGapPx = '80';
    expect(canonicalizeAdminThemeSettings(raw).site.pageGapPx).toBe(80);

    raw.site.pageGapPx = 31;
    expect(canonicalizeAdminThemeSettings(raw).site.pageGapPx).toBe(32);

    raw.site.pageGapPx = 400;
    expect(canonicalizeAdminThemeSettings(raw).site.pageGapPx).toBe(160);

    raw.site.pageGapPx = 'abc';
    expect(canonicalizeAdminThemeSettings(raw).site.pageGapPx).toBe(32);
  });

  it('校验会拦住非整数与越界值', () => {
    const raw = baseSettings() as Record<string, any>;
    const ok = canonicalizeAdminThemeSettings(raw);
    expect(validateAdminThemeSettings(ok).map((issue) => issue.path)).not.toContain('site.pageGapPx');

    const tooSmall = { ...ok, site: { ...ok.site, pageGapPx: 20 } };
    expect(validateAdminThemeSettings(tooSmall).map((issue) => issue.path)).toContain('site.pageGapPx');

    const tooLarge = { ...ok, site: { ...ok.site, pageGapPx: 200 } };
    expect(validateAdminThemeSettings(tooLarge).map((issue) => issue.path)).toContain('site.pageGapPx');

    const notInteger = { ...ok, site: { ...ok.site, pageGapPx: 32.5 } };
    expect(validateAdminThemeSettings(notInteger).map((issue) => issue.path)).toContain('site.pageGapPx');
  });
});

/** 窄屏浮动列右侧距离是 px（默认 6，范围 0–32），只影响 ≤900px 的公开页面。 */
describe('admin-console/theme-shared：窄屏浮动列右侧距离', () => {
  it('默认值 6，缺失时补齐', () => {
    const payload = getEditableThemeSettingsPayload().settings;
    expect(payload.site.railOffsetPx).toBe(6);

    const raw = baseSettings() as Record<string, any>;
    delete raw.site.railOffsetPx;
    expect(canonicalizeAdminThemeSettings(raw).site.railOffsetPx).toBe(6);
  });

  it('字符串数字会被规范化，越界会被夹取到 0–32', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.site.railOffsetPx = '18';
    expect(canonicalizeAdminThemeSettings(raw).site.railOffsetPx).toBe(18);

    raw.site.railOffsetPx = 0;
    expect(canonicalizeAdminThemeSettings(raw).site.railOffsetPx).toBe(0);

    raw.site.railOffsetPx = 32;
    expect(canonicalizeAdminThemeSettings(raw).site.railOffsetPx).toBe(32);

    raw.site.railOffsetPx = -4;
    expect(canonicalizeAdminThemeSettings(raw).site.railOffsetPx).toBe(0);

    raw.site.railOffsetPx = 64;
    expect(canonicalizeAdminThemeSettings(raw).site.railOffsetPx).toBe(32);

    raw.site.railOffsetPx = 'abc';
    expect(canonicalizeAdminThemeSettings(raw).site.railOffsetPx).toBe(6);
  });

  it('校验会拦住非整数与越界值', () => {
    const raw = baseSettings() as Record<string, any>;
    const ok = canonicalizeAdminThemeSettings(raw);
    expect(validateAdminThemeSettings(ok).map((issue) => issue.path)).not.toContain('site.railOffsetPx');

    const tooSmall = { ...ok, site: { ...ok.site, railOffsetPx: -1 } };
    expect(validateAdminThemeSettings(tooSmall).map((issue) => issue.path)).toContain('site.railOffsetPx');

    const tooLarge = { ...ok, site: { ...ok.site, railOffsetPx: 33 } };
    expect(validateAdminThemeSettings(tooLarge).map((issue) => issue.path)).toContain('site.railOffsetPx');

    const notInteger = { ...ok, site: { ...ok.site, railOffsetPx: 6.5 } };
    expect(validateAdminThemeSettings(notInteger).map((issue) => issue.path)).toContain('site.railOffsetPx');
  });
});

/** RSS 订阅设置：总开关 `enabled` 加 `/blog/` `/bits/` `/archive/` 三个互不干扰的页面开关。 */
describe('admin-console/theme-shared：列表页 RSS 开关', () => {
  it('缺省时四个都是开（默认值），并可被输入覆盖', () => {
    // 不断言磁盘上的当前值（可能已被用户改过），只钉默认值与规范化。
    const raw = baseSettings() as Record<string, any>;
    delete raw.page.listRss;
    expect(canonicalizeAdminThemeSettings(raw).page.listRss).toEqual({
      enabled: true,
      blog: true,
      bits: true,
      archive: true
    });

    raw.page.listRss = { enabled: false, blog: true, bits: false, archive: true };
    expect(canonicalizeAdminThemeSettings(raw).page.listRss).toEqual({
      enabled: false,
      blog: true,
      bits: false,
      archive: true
    });

    // 非布尔值 → 逐个回落到默认（开）
    raw.page.listRss = { enabled: 'yes', blog: 0, bits: null, archive: 'no' };
    expect(canonicalizeAdminThemeSettings(raw).page.listRss).toEqual({
      enabled: true,
      blog: true,
      bits: true,
      archive: true
    });
  });

  it('校验会逐个拦住非布尔值', () => {
    const ok = canonicalizeAdminThemeSettings(baseSettings());
    const paths = validateAdminThemeSettings(ok).map((issue) => issue.path);
    expect(paths).not.toContain('page.listRss.enabled');

    const broken = {
      ...ok,
      page: {
        ...ok.page,
        listRss: { ...ok.page.listRss, bits: 'no' as unknown as boolean }
      }
    };
    expect(validateAdminThemeSettings(broken).map((issue) => issue.path)).toContain('page.listRss.bits');
  });

  it('rejects a narrow shell title beyond the length limit', () => {
    const ok = getEditableThemeSettingsPayload().settings;
    const tooLong = {
      ...ok,
      shell: { ...ok.shell, titleNarrow: 'a'.repeat(ADMIN_SHELL_TITLE_NARROW_MAX_LENGTH + 1) }
    };
    expect(validateAdminThemeSettings(tooLong).map((issue) => issue.path)).toContain('shell.titleNarrow');

    const atLimit = {
      ...ok,
      shell: { ...ok.shell, titleNarrow: 'a'.repeat(ADMIN_SHELL_TITLE_NARROW_MAX_LENGTH) }
    };
    expect(validateAdminThemeSettings(atLimit).map((issue) => issue.path)).not.toContain('shell.titleNarrow');
  });
});

/** 备案信息显示范围：`all` 渲染所有公开页面（默认），`root` 只在站点根目录渲染。 */
describe('admin-console/theme-shared：备案信息显示范围', () => {
  it('默认值为 all，缺失时补齐', () => {
    const raw = baseSettings() as Record<string, any>;
    delete raw.site.filings.scope;
    expect(canonicalizeAdminThemeSettings(raw).site.filings.scope).toBe('all');
  });

  it('接受显式取值，非法值回落到 all', () => {
    const raw = baseSettings() as Record<string, any>;

    raw.site.filings.scope = 'root';
    expect(canonicalizeAdminThemeSettings(raw).site.filings.scope).toBe('root');

    raw.site.filings.scope = 'all';
    expect(canonicalizeAdminThemeSettings(raw).site.filings.scope).toBe('all');

    raw.site.filings.scope = 'home';
    expect(canonicalizeAdminThemeSettings(raw).site.filings.scope).toBe('all');
  });

  it('校验会拦住非法取值', () => {
    const ok = canonicalizeAdminThemeSettings(baseSettings());
    expect(validateAdminThemeSettings(ok).map((issue) => issue.path)).not.toContain('site.filings.scope');

    const broken = structuredClone(ok) as Record<string, any>;
    broken.site.filings.scope = 'home';
    expect(
      validateAdminThemeSettings(broken as EditableThemeSettings).map((issue) => issue.path)
    ).toContain('site.filings.scope');
  });

  it('为缺少该键的旧快照补齐兼容默认值', () => {
    const canonical = getEditableThemeSettingsPayload().settings;
    const legacySnapshot = structuredClone(canonical) as Record<string, any>;
    delete legacySnapshot.site.filings.scope;

    const compatible = fillAdminThemeSettingsCompatibilityDefaults(legacySnapshot, canonical);
    const mismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(compatible, canonical).map(
      (issue) => issue.path
    );
    expect(mismatchPaths).not.toContain('site.filings.scope');
  });
});

describe('列表分页设置', () => {
  it('缺少分页组时补齐默认值', () => {
    const raw = baseSettings() as Record<string, any>;
    delete raw.page.pagination;
    expect(canonicalizeAdminThemeSettings(raw).page.pagination).toEqual(ADMIN_PAGINATION_DEFAULTS);
  });

  it('每页条数越界时夹到 1-100', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.page.pagination.home.pageSize = 0;
    raw.page.pagination.archive.pageSize = ADMIN_PAGINATION_PAGE_SIZE_MAX + 1;
    const canonical = canonicalizeAdminThemeSettings(raw);
    expect(canonical.page.pagination.home.pageSize).toBe(1);
    expect(canonical.page.pagination.archive.pageSize).toBe(ADMIN_PAGINATION_PAGE_SIZE_MAX);
  });

  it('校验把错误定位到具体页面与字段', () => {
    const ok = canonicalizeAdminThemeSettings(baseSettings());
    const broken = structuredClone(ok) as EditableThemeSettings;
    broken.page.pagination.bits.enabled = 'yes' as unknown as boolean;
    broken.page.pagination.devlog.pageSize = 101;
    const paths = validateAdminThemeSettings(broken).map((issue) => issue.path);
    expect(paths).toContain('page.pagination.bits.enabled');
    expect(paths).toContain('page.pagination.devlog.pageSize');
  });
});

describe('条目版本名称设置', () => {
  it('缺省时补齐默认值', () => {
    const raw = baseSettings() as Record<string, any>;
    delete raw.ui.entryVersionName;
    expect(canonicalizeAdminThemeSettings(raw).ui.entryVersionName).toBe(DEFAULT_ENTRY_VERSION_NAME_MODE);
  });

  it('三种模式原样保留', () => {
    for (const mode of ['hidden', 'before-label', 'after-label'] as const) {
      const raw = baseSettings() as Record<string, any>;
      raw.ui.entryVersionName = mode;
      expect(canonicalizeAdminThemeSettings(raw).ui.entryVersionName).toBe(mode);
    }
  });

  it('canonical snapshot 与 writable ui 分组可往返', () => {
    const canonical = canonicalizeAdminThemeSettings({
      ...baseSettings(),
      ui: { ...baseSettings().ui, entryVersionName: 'after-label' }
    });
    const groups = createAdminWritableThemeSettingsGroups(canonical);
    expect(groups.ui.entryVersionName).toBe('after-label');

    const roundTrip = canonicalizeAdminThemeSettings({
      ...canonical,
      ui: { ...canonical.ui, entryVersionName: groups.ui.entryVersionName }
    });
    expect(roundTrip.ui.entryVersionName).toBe('after-label');
  });

  it('未知取值归一化为默认并触发 canonical mismatch', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.ui.entryVersionName = 'sideways';

    const canonical = canonicalizeAdminThemeSettings(raw);
    expect(canonical.ui.entryVersionName).toBe(DEFAULT_ENTRY_VERSION_NAME_MODE);

    const mismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(raw, canonical).map(
      (issue) => issue.path
    );
    expect(mismatchPaths).toContain('ui.entryVersionName');
  });

  it('共享校验把错误定位到 ui.entryVersionName', () => {
    const invalid = {
      ...baseSettings(),
      ui: { ...baseSettings().ui, entryVersionName: 'sideways' }
    } as unknown as EditableThemeSettings;

    const paths = validateAdminThemeSettings(invalid).map((issue) => issue.path);
    expect(paths).toContain('ui.entryVersionName');
  });
});

describe('条目系列设置', () => {
  it('缺省时补齐默认档位与默认序号开关', () => {
    const raw = baseSettings() as Record<string, any>;
    delete raw.ui.entrySeriesMode;
    delete raw.ui.entrySeriesOrder;

    const canonical = canonicalizeAdminThemeSettings(raw);
    expect(canonical.ui.entrySeriesMode).toBe(DEFAULT_ENTRY_SERIES_MODE);
    expect(canonical.ui.entrySeriesOrder).toBe(DEFAULT_ENTRY_SERIES_ORDER);
    expect(DEFAULT_ENTRY_SERIES_MODE).toBe('meta');
    expect(DEFAULT_ENTRY_SERIES_ORDER).toBe('show');
  });

  it('四档与两种序号取值原样保留', () => {
    for (const mode of ['hidden', 'meta', 'pill', 'prefix'] as const) {
      const raw = baseSettings() as Record<string, any>;
      raw.ui.entrySeriesMode = mode;
      expect(canonicalizeAdminThemeSettings(raw).ui.entrySeriesMode).toBe(mode);
    }

    for (const order of ['show', 'hide'] as const) {
      const raw = baseSettings() as Record<string, any>;
      raw.ui.entrySeriesOrder = order;
      expect(canonicalizeAdminThemeSettings(raw).ui.entrySeriesOrder).toBe(order);
    }
  });

  it('canonical snapshot 与 writable ui 分组可往返', () => {
    const canonical = canonicalizeAdminThemeSettings({
      ...baseSettings(),
      ui: { ...baseSettings().ui, entrySeriesMode: 'pill', entrySeriesOrder: 'hide' }
    });
    const groups = createAdminWritableThemeSettingsGroups(canonical);
    expect(groups.ui.entrySeriesMode).toBe('pill');
    expect(groups.ui.entrySeriesOrder).toBe('hide');

    const roundTrip = canonicalizeAdminThemeSettings({
      ...canonical,
      ui: {
        ...canonical.ui,
        entrySeriesMode: groups.ui.entrySeriesMode,
        entrySeriesOrder: groups.ui.entrySeriesOrder
      }
    });
    expect(roundTrip.ui.entrySeriesMode).toBe('pill');
    expect(roundTrip.ui.entrySeriesOrder).toBe('hide');
  });

  it('未知取值归一化为默认并触发 canonical mismatch', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.ui.entrySeriesMode = 'latest';
    raw.ui.entrySeriesOrder = 'always';

    const canonical = canonicalizeAdminThemeSettings(raw);
    expect(canonical.ui.entrySeriesMode).toBe(DEFAULT_ENTRY_SERIES_MODE);
    expect(canonical.ui.entrySeriesOrder).toBe(DEFAULT_ENTRY_SERIES_ORDER);

    const mismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(raw, canonical).map(
      (issue) => issue.path
    );
    expect(mismatchPaths).toContain('ui.entrySeriesMode');
    expect(mismatchPaths).toContain('ui.entrySeriesOrder');
  });

  it('旧 ui.json 缺这两个键时由兼容层补默认，不产生 canonical mismatch', () => {
    const raw = baseSettings() as Record<string, any>;
    delete raw.ui.entrySeriesMode;
    delete raw.ui.entrySeriesOrder;

    const canonical = canonicalizeAdminThemeSettings(raw);
    // 兼容层在比对前补默认值：缺键属于「还没保存过新字段」，不是损坏配置。
    const comparable = fillAdminThemeSettingsCompatibilityDefaults(raw, canonical) as Record<string, any>;

    expect(comparable.ui.entrySeriesMode).toBe(DEFAULT_ENTRY_SERIES_MODE);
    expect(comparable.ui.entrySeriesOrder).toBe(DEFAULT_ENTRY_SERIES_ORDER);

    const mismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(comparable, canonical).map(
      (issue) => issue.path
    );
    expect(mismatchPaths).not.toContain('ui.entrySeriesMode');
    expect(mismatchPaths).not.toContain('ui.entrySeriesOrder');
  });

  it('共享校验把错误定位到 ui.entrySeriesMode 与 ui.entrySeriesOrder', () => {
    const invalid = {
      ...baseSettings(),
      ui: { ...baseSettings().ui, entrySeriesMode: 'latest', entrySeriesOrder: 'always' }
    } as unknown as EditableThemeSettings;

    const paths = validateAdminThemeSettings(invalid).map((issue) => issue.path);
    expect(paths).toContain('ui.entrySeriesMode');
    expect(paths).toContain('ui.entrySeriesOrder');
  });
});

describe('字体覆盖策略设置', () => {
  it('缺省时补齐默认 full', () => {
    const raw = baseSettings() as Record<string, any>;
    delete raw.ui.fontCoverage;
    expect(canonicalizeAdminThemeSettings(raw).ui.fontCoverage).toBe(ADMIN_FONT_COVERAGE_DEFAULT);
    expect(ADMIN_FONT_COVERAGE_DEFAULT).toBe('full');
  });

  it('两种模式原样保留，writable ui 分组可往返', () => {
    for (const coverage of ['full', 'common'] as const) {
      const canonical = canonicalizeAdminThemeSettings({
        ...baseSettings(),
        ui: { ...baseSettings().ui, fontCoverage: coverage }
      });
      expect(canonical.ui.fontCoverage).toBe(coverage);

      const groups = createAdminWritableThemeSettingsGroups(canonical);
      expect(groups.ui.fontCoverage).toBe(coverage);

      const roundTrip = canonicalizeAdminThemeSettings({
        ...canonical,
        ui: { ...canonical.ui, fontCoverage: groups.ui.fontCoverage }
      });
      expect(roundTrip.ui.fontCoverage).toBe(coverage);
    }
  });

  it('未知取值归一化为 full 并触发 canonical mismatch', () => {
    const raw = baseSettings() as Record<string, any>;
    raw.ui.fontCoverage = 'minimal';

    const canonical = canonicalizeAdminThemeSettings(raw);
    expect(canonical.ui.fontCoverage).toBe(ADMIN_FONT_COVERAGE_DEFAULT);

    const mismatchPaths = createAdminThemeSettingsCanonicalMismatchIssues(raw, canonical).map(
      (issue) => issue.path
    );
    expect(mismatchPaths).toContain('ui.fontCoverage');
  });

  it('共享校验把错误定位到 ui.fontCoverage', () => {
    const invalid = {
      ...baseSettings(),
      ui: { ...baseSettings().ui, fontCoverage: 'minimal' }
    } as unknown as EditableThemeSettings;

    const paths = validateAdminThemeSettings(invalid).map((issue) => issue.path);
    expect(paths).toContain('ui.fontCoverage');
  });
});

/**
 * 后台「主题 → 站点设置」的窄屏浮动列右侧距离：输入框、表单往返、校验映射必须接上。
 * 旧用例读 controls.ts / index.ts / form-codec / validation.ts 的源码字符串，
 * 拆分后必然先红；这里只从公开入口构造假 DOM 做行为断言。
 */
describe('admin-console：窄屏浮动列右侧距离的表单往返与聚焦映射', () => {
  const read = (relative: string) => readFile(path.join(process.cwd(), relative), 'utf8');

  /** Proxy 兜底：未显式注入的控件按 input 元素生成，避免为 111 个控件手写假字面量。 */
  const createFakeControls = (overrides: Record<string, HTMLElement> = {}): AdminThemeControls => {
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

  const createSocialDeps = () => ({
    getCustomRows: () => [] as HTMLElement[],
    getCustomRowLabelInput: () => null,
    defaultCustomSocialIconKey: 'website' as const,
    normalizeCustomSocialLabel: (value: unknown) => String(value ?? '').trim(),
    replaceCustomRows: () => {},
    normalizeSocialOrders: () => {},
    getPresetSocialOrder: () => ({ github: 1, x: 2, email: 3 })
  });

  it('站点设置组件提供数字输入，控件 id 与取值范围保持不变', async () => {
    const section = await read('src/components/admin/AdminSiteSection.astro');
    expect(section).toContain('id="site-rail-offset-px"');
    expect(section).toContain('窄屏浮动列右侧距离');
    expect(section).toMatch(/min=\{ADMIN_SITE_RAIL_OFFSET_MIN\}/);
    expect(section).toMatch(/max=\{ADMIN_SITE_RAIL_OFFSET_MAX\}/);
  });

  it('控件 id 单一来源：inputSiteRailOffsetPx 仍映射到 site-rail-offset-px', () => {
    document.body.innerHTML = '';
    for (const id of Object.values(ADMIN_THEME_CONTROL_IDS)) {
      const element = document.createElement('input');
      element.id = id;
      document.body.append(element);
    }
    const railInput = document.getElementById('site-rail-offset-px') as HTMLInputElement;
    expect(railInput).not.toBeNull();

    const controls = queryAdminThemeControls();
    expect(controls).not.toBeNull();
    // 映射表本身与 DOM 实际 id 都钉死字面量：改 id 或改 byId 接线都会红。
    expect(ADMIN_THEME_CONTROL_IDS.inputSiteRailOffsetPx).toBe('site-rail-offset-px');
    expect(controls?.inputSiteRailOffsetPx.id).toBe('site-rail-offset-px');
    expect(controls?.inputSiteRailOffsetPx).toBe(railInput);
    expect(controls?.inputSiteTitle.id).toBe('site-title');
  });

  it('表单编解码从控件读值，并把设置写回同一个控件', () => {
    const railInput = document.createElement('input');
    railInput.id = 'site-rail-offset-px';
    const codec = createFormCodec({
      footerStartYearMax: 2030,
      query: () => null,
      getNavRows: () => [],
      controls: createFakeControls({ inputSiteRailOffsetPx: railInput }),
      social: createSocialDeps()
    });

    railInput.value = '48';
    expect(codec.collectSettings().site.railOffsetPx).toBe(48);

    const settings = structuredClone(canonicalizeAdminThemeSettings(baseSettings()));
    settings.site.railOffsetPx = 18;
    codec.applySettings(settings);
    expect(railInput.value).toBe('18');
  });

  it('共享校验把 site.railOffsetPx 聚焦到对应控件，分页与 favicon 路径走映射表', () => {
    const railInput = document.createElement('input');
    const paginationInputEl = document.createElement('input');
    const appleTouchButton = document.createElement('button');
    appleTouchButton.setAttribute('data-favicon-clear', 'appleTouchIcon');
    const form = document.createElement('form');
    form.append(appleTouchButton);
    const paginationCalls: Array<[string, string]> = [];

    const validation = createValidation({
      form,
      queryAll: (parent, selector) => Array.from(parent.querySelectorAll(selector)),
      footerStartYearMax: 2030,
      socialCustomAddBtn: document.createElement('button'),
      controls: createFakeControls({ inputSiteRailOffsetPx: railInput }),
      social: {
        getPresetFieldTarget: () => () => null,
        getCustomFieldTarget: () => () => null,
        getCustomVisibilityTarget: () => () => null
      },
      nav: { getNavFieldTarget: () => () => null, getFirstNavLabelTarget: () => null },
      paginationInput: (scope, field) => {
        paginationCalls.push([scope, field]);
        return paginationInputEl;
      }
    });

    const broken = structuredClone(canonicalizeAdminThemeSettings(baseSettings()));
    broken.site.railOffsetPx = -1;
    broken.page.pagination.devlog.pageSize = 101;
    broken.site.favicon.appleTouchIcon = 'https://example.com/apple-touch-icon.png';

    const fields = validation
      .validateSettings(broken)
      .map((issue) => validation.resolveIssueField(issue));

    expect(fields).toContain(railInput);
    expect(fields).toContain(appleTouchButton);
    expect(paginationCalls).toContainEqual(['devlog', 'size']);
    expect(fields.filter((field) => field === paginationInputEl)).toHaveLength(1);
  });

  it('构建期把设置写成 <html> 内联变量，窄屏 CSS 只引用它', async () => {
    const [layoutAstro, layoutCss, siteJsonRaw] = await Promise.all([
      read('src/layouts/BaseLayout.astro'),
      read('src/styles/components/layout.css'),
      read('src/data/settings/site.json')
    ]);

    expect(layoutAstro).toContain('const siteRailOffsetPx = settings.site.railOffsetPx;');
    expect(layoutAstro).toContain('--rail-action-offset-narrow: ${siteRailOffsetPx}px');
    expect(layoutCss).toMatch(
      /--rail-action-offset:\s*var\(--rail-action-offset-narrow,\s*6px\)/
    );
    const siteJson = JSON.parse(siteJsonRaw) as { railOffsetPx?: number };
    expect(siteJson.railOffsetPx, '默认构建仍输出 6px').toBe(6);
  });
});

/**
 * 表单编解码与共享设置层必须用同一套换行归一化：只处理 CRLF 会漏掉孤立回车符，
 * 粘贴自其他系统的多行文本会带着 \r 写进设置，与共享层读回的值不一致。
 */
describe('admin-console/form-codec：多行文本换行归一化（行为等价）', () => {
  it('CRLF 与孤立回车都归一化为换行，表单层复用共享实现', () => {
    for (const sample of ['a\r\nb', 'a\rb', 'a\nb']) {
      expect(normalizeMultiline(sample)).toBe('a\nb');
      expect(normalizeSingleLineInput(sample, 'fallback')).toBe(
        normalizeSingleLineValue(sample, 'fallback', { rejectMultiline: true })
      );
    }
  });

  it('单行输入拒绝含换行的值并回退默认值，普通文本只裁剪首尾空白', () => {
    expect(normalizeSingleLineInput('a\r\nb', 'fallback')).toBe('fallback');
    expect(normalizeSingleLineInput('  标题  ')).toBe('标题');
    expect(normalizeSingleLineInput('', 'fallback')).toBe('fallback');
  });
});
