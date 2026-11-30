import { describe, expect, it } from 'vitest';

import {
  ADMIN_ARCHIVE_VERSION_MODE_OPTIONS,
  ADMIN_ARTICLE_DATE_DISPLAY_OPTIONS,
  ADMIN_EMAIL_RE,
  ADMIN_GITHUB_HOSTS,
  ADMIN_ICP_FILING_HOSTS,
  ADMIN_NAV_IDS,
  ADMIN_POLICE_FILING_HOSTS,
  ADMIN_SOCIAL_CUSTOM_LIMIT,
  ADMIN_SOCIAL_ORDER_MAX,
  ADMIN_SOCIAL_PRESET_IDS,
  ADMIN_X_HOSTS,
  isAdminAllowedHttpsUrl,
  isAdminArchiveVersionMode,
  isAdminArticleDateDisplayMode,
  matchAllowedHost,
  normalizeAdminSocialIconKey,
  normalizeEmail
} from '../src/lib/admin-console/theme-shared';
import type { ThemeSettingsFileGroup } from '../src/lib/settings/schema';
import { resolveThemeSettings } from '../src/lib/settings/resolve';

/**
 * REUSE-02 回归：settings JSON 的「读路径」（settings/* 的收窄器）与「后台校验路径」
 * （admin-console/theme-shared 的 guards/validate）必须共用同一套白名单、正则与 host 规则。
 *
 * 这里全部用行为断言：读路径接受/丢弃某个值，必须与 theme-shared 的判定逐条一致；
 * 一旦哪一侧自建常量或手写判定，这张表就会失败。
 */

type RawSources = Partial<Record<ThemeSettingsFileGroup, Record<string, unknown>>>;

const resolve = (raw: RawSources) =>
  resolveThemeSettings(raw, {}, { heroImageExists: () => true });

const socialAccepted = (key: 'github' | 'x' | 'email', value: unknown): boolean => {
  const resolved = resolve({ site: { socialLinks: { [key]: value } } });
  const sources = resolved.sources.site;
  const source = key === 'github'
    ? sources.socialLinksGithub
    : key === 'x'
      ? sources.socialLinksX
      : sources.socialLinksEmail;
  return source === 'new';
};

describe('主题读路径与后台校验路径同源（REUSE-02）', () => {
  it('导航 id 白名单只有一份：ADMIN_NAV_IDS', () => {
    const defaults = resolve({});
    expect(defaults.settings.shell.nav.map((item) => item.id)).toEqual([...ADMIN_NAV_IDS]);

    for (const id of ADMIN_NAV_IDS) {
      const resolved = resolve({ shell: { nav: [{ id, order: 1 }] } });
      expect(resolved.sources.shell.nav, `读路径丢弃了合法 nav id：${id}`).toBe('new');
      expect(resolved.settings.shell.nav.map((item) => item.id)).toContain(id);
    }

    // 不在 ADMIN_NAV_IDS 里的 id 一律忽略，不会额外渲染一个「新导航项」。
    const unknown = resolve({ shell: { nav: [{ id: 'homepage', order: 1 }] } });
    expect(unknown.sources.shell.nav).toBe('legacy');
    expect(unknown.settings.shell.nav).toHaveLength(ADMIN_NAV_IDS.length);
  });

  it('邮箱规则只有一份：ADMIN_EMAIL_RE', () => {
    const cases = [
      'hello@example.com',
      'mailto:hello@example.com',
      '  hello@example.com  ',
      'hello@example',
      'hello example.com',
      'hello@example.com\n'
    ] as const;

    for (const value of cases) {
      const accepted = socialAccepted('email', value);
      // 去掉 mailto: 前缀并 trim 后，与后台 validate 的判定逐字一致。
      expect(accepted, `邮箱判定分叉：${JSON.stringify(value)}`).toBe(
        ADMIN_EMAIL_RE.test(normalizeEmail(value.trim()))
      );
      if (accepted) {
        expect(resolve({ site: { socialLinks: { email: value } } }).settings.site.socialLinks.email)
          .toBe(normalizeEmail(value.trim()));
      }
    }
  });

  it('社交/备案链接的 host 允许规则只有一份', () => {
    const hostTables = [
      { key: 'github' as const, hosts: ADMIN_GITHUB_HOSTS, values: [
        'https://github.com/planetarium1001/astro-versicarium',
        'https://www.github.com/planetarium1001',
        'https://gist.github.com/planetarium1001',
        'https://github.com.evil.example/',
        'http://github.com/planetarium1001',
        'https://gitlab.com/planetarium1001',
        'not-a-url'
      ] },
      { key: 'x' as const, hosts: ADMIN_X_HOSTS, values: [
        'https://x.com/planetarium1001',
        'https://twitter.com/planetarium1001',
        'https://mobile.twitter.com/planetarium1001',
        'https://www.twitter.com/planetarium1001',
        'https://twitter.com.evil.example/',
        'https://mastodon.social/@planetarium1001'
      ] }
    ];

    for (const table of hostTables) {
      for (const value of table.values) {
        const accepted = socialAccepted(table.key, value);
        expect(accepted, `${table.key} host 规则分叉：${value}`).toBe(
          isAdminAllowedHttpsUrl(value, table.hosts)
        );
      }
    }

    // 备案链接走同一套 host 匹配（ADMIN_ICP_FILING_HOSTS / ADMIN_POLICE_FILING_HOSTS）。
    const filingCases: Array<{ value: string; hosts: readonly string[] }> = [
      { value: 'https://beian.miit.gov.cn/', hosts: ADMIN_ICP_FILING_HOSTS },
      { value: 'https://www.beian.miit.gov.cn/', hosts: ADMIN_ICP_FILING_HOSTS },
      { value: 'https://miit.gov.cn/', hosts: ADMIN_ICP_FILING_HOSTS },
      { value: 'https://beian.mps.gov.cn/#/query', hosts: ADMIN_POLICE_FILING_HOSTS },
      { value: 'https://beian.gov.cn/', hosts: ADMIN_POLICE_FILING_HOSTS },
      { value: 'https://example.com/', hosts: ADMIN_POLICE_FILING_HOSTS }
    ];

    for (const entry of filingCases) {
      const resolved = resolve({ site: { filings: { icp: { link: entry.value } } } });
      const policeResolved = resolve({ site: { filings: { police: { link: entry.value } } } });
      const isIcp = entry.hosts === ADMIN_ICP_FILING_HOSTS;
      const accepted = isIcp
        ? resolved.sources.site.filingsIcpLink === 'new'
        : policeResolved.sources.site.filingsPoliceLink === 'new';
      expect(accepted, `备案链接 host 规则分叉：${entry.value}`).toBe(
        isAdminAllowedHttpsUrl(entry.value, entry.hosts)
      );
    }
  });

  it('自定义社交链接上限取 ADMIN_SOCIAL_CUSTOM_LIMIT', () => {
    const items = Array.from({ length: ADMIN_SOCIAL_CUSTOM_LIMIT + 3 }, (_, index) => ({
      id: `custom-${index}`,
      label: `自定义 ${index}`,
      href: `https://example.com/${index}`,
      iconKey: 'website',
      visible: true,
      order: index + 1
    }));

    const resolved = resolve({ site: { socialLinks: { custom: items } } });
    expect(resolved.settings.site.socialLinks.custom).toHaveLength(ADMIN_SOCIAL_CUSTOM_LIMIT);
    // 位置排序的上限同样由「预设 + 自定义上限」派生，不是第三份数字。
    expect(ADMIN_SOCIAL_ORDER_MAX).toBe(ADMIN_SOCIAL_PRESET_IDS.length + ADMIN_SOCIAL_CUSTOM_LIMIT);
    expect(resolved.settings.site.socialLinks.custom.every((item) => item.order <= ADMIN_SOCIAL_ORDER_MAX))
      .toBe(true);
  });

  it('文章日期显示模式 / 归档版本模式的判定委托后台 guard', () => {
    for (const option of ADMIN_ARTICLE_DATE_DISPLAY_OPTIONS) {
      const resolved = resolve({ ui: { articleMeta: { dateDisplay: option.id } } });
      expect(resolved.settings.ui.articleMeta.dateDisplay).toBe(option.id);
      expect(resolved.sources.ui.articleMetaDateDisplay).toBe('new');
      expect(isAdminArticleDateDisplayMode(option.id)).toBe(true);
    }

    for (const invalid of ['latest', 'Published', '']) {
      const resolved = resolve({ ui: { articleMeta: { dateDisplay: invalid } } });
      expect(resolved.settings.ui.articleMeta.dateDisplay).toBe('updated');
      expect(resolved.sources.ui.articleMetaDateDisplay).toBe('default');
      expect(isAdminArticleDateDisplayMode(invalid)).toBe(false);
    }

    for (const option of ADMIN_ARCHIVE_VERSION_MODE_OPTIONS) {
      const resolved = resolve({ page: { archive: { versionMode: option.id } } });
      expect(resolved.settings.page.archive.versionMode).toBe(option.id);
      expect(resolved.sources.page.archiveVersionMode).toBe('new');
      expect(isAdminArchiveVersionMode(option.id)).toBe(true);
    }

    for (const invalid of ['published', 'ALL', '']) {
      const resolved = resolve({ page: { archive: { versionMode: invalid } } });
      expect(resolved.settings.page.archive.versionMode).toBe('all');
      expect(resolved.sources.page.archiveVersionMode).toBe('default');
      expect(isAdminArchiveVersionMode(invalid)).toBe(false);
    }
  });

  it('社交图标 key 归一化委托 normalizeAdminSocialIconKey', () => {
    const customItem = (iconKey: unknown) => [{
      id: 'custom-1',
      label: '自定义',
      href: 'https://example.com/',
      iconKey,
      visible: true,
      order: 4
    }];

    for (const [raw, expected] of [
      ['github', 'github'],
      ['website', 'website'],
      ['link', 'website'],
      ['globe', 'website'],
      ['bogus', 'website'],
      [42, 'website']
    ] as const) {
      const resolved = resolve({ site: { socialLinks: { custom: customItem(raw) } } });
      const item = resolved.settings.site.socialLinks.custom[0];
      expect(item?.iconKey, `iconKey 归一化分叉：${String(raw)}`).toBe(expected);
      expect(normalizeAdminSocialIconKey(raw) ?? 'website').toBe(expected);
    }
  });

  it('matchAllowedHost 是两处共用的 host 匹配实现', () => {
    expect(matchAllowedHost('github.com', ADMIN_GITHUB_HOSTS)).toBe(true);
    expect(matchAllowedHost('www.github.com', ADMIN_GITHUB_HOSTS)).toBe(true);
    expect(matchAllowedHost('gist.github.com', ADMIN_GITHUB_HOSTS)).toBe(true);
    expect(matchAllowedHost('github.com.evil.example', ADMIN_GITHUB_HOSTS)).toBe(false);
    expect(matchAllowedHost('gitlab.com', ADMIN_GITHUB_HOSTS)).toBe(false);

    expect(matchAllowedHost('x.com', ADMIN_X_HOSTS)).toBe(true);
    expect(matchAllowedHost('twitter.com', ADMIN_X_HOSTS)).toBe(true);
    expect(matchAllowedHost('twitter.com', ADMIN_GITHUB_HOSTS)).toBe(false);
    expect(matchAllowedHost('beian.miit.gov.cn', ADMIN_ICP_FILING_HOSTS)).toBe(true);
    expect(matchAllowedHost('miit.gov.cn', ADMIN_ICP_FILING_HOSTS)).toBe(false);
  });
});
