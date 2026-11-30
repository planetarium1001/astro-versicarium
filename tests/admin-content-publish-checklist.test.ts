import { describe, expect, it } from 'vitest';
import {
  buildPublishReceipt,
  buildPublishValues,
  derivePublishState,
  diffValueKeys,
  evaluatePublishChecklist,
  getAdminContentEntryPublicPath,
  getPublishDialogCopy,
  getPublishReceiptText,
  getPublishStateBadgeLabel,
  hasPublishBlocker
} from '../src/lib/admin-console/content-publish-checklist';
import type { AdminBlogEditorValues } from '../src/lib/admin-console/content-editor-payload';

const day = '2026-11-27';

const blogValues = (overrides: Partial<AdminBlogEditorValues> = {}): AdminBlogEditorValues => ({
  title: '标题',
  description: '摘要',
  date: '2026-11-05',
  publishedAt: '',
  updatedAt: '',
  tagsText: '',
  draft: true,
  slug: '',
  versionGroup: '',
  versionLabel: '',
  versionName: '',
  versionSummary: '',
  versionOrder: '',
  series: '',
  seriesName: '',
  seriesOrder: '',
  ogImage: 'cover.png',
  ogImageAlt: '',
  badge: '',
  ...overrides
});

describe('发布状态派生与徽标', () => {
  it('draft === true 是唯一状态位', () => {
    expect(derivePublishState({ draft: true })).toBe('draft');
    expect(derivePublishState({ draft: false })).toBe('published');
    expect(derivePublishState({})).toBe('published');
    expect(getPublishStateBadgeLabel('draft')).toBe('草稿');
    expect(getPublishStateBadgeLabel('published')).toBe('已发布');
  });
});

describe('发布写入语法：只改 draft（可选 publishedAt）', () => {
  it('默认 keep 时只改 draft，publishedAt 一个字都不动', () => {
    const before = blogValues({ publishedAt: '' });
    const after = buildPublishValues(before, { intent: 'publish', publishedAtMode: 'keep', nowText: '2026-11-27 16:42' });
    expect(after.draft).toBe(false);
    expect(diffValueKeys(before, after)).toEqual(['draft']);
  });

  it('now 且原来没有 publishedAt 时才多写一个字段', () => {
    const before = blogValues({ publishedAt: '' });
    const after = buildPublishValues(before, { intent: 'publish', publishedAtMode: 'now', nowText: '2026-11-27 16:42' });
    expect(after.publishedAt).toBe('2026-11-27 16:42');
    expect(diffValueKeys(before, after)).toEqual(['draft', 'publishedAt']);
  });

  it('now 但已经有 publishedAt 时不覆盖（补发旧文不该显示成今天）', () => {
    const before = blogValues({ publishedAt: '2026-11-05 14:30' });
    const after = buildPublishValues(before, { intent: 'publish', publishedAtMode: 'now', nowText: '2026-11-27 16:42' });
    expect(after.publishedAt).toBe('2026-11-05 14:30');
    expect(diffValueKeys(before, after)).toEqual(['draft']);
  });

  it('转草稿只改 draft，保留 publishedAt', () => {
    const before = blogValues({ draft: false, publishedAt: '2026-11-05 14:30' });
    const after = buildPublishValues(before, { intent: 'unpublish', publishedAtMode: 'keep', nowText: '2026-11-27 16:42' });
    expect(after.draft).toBe(true);
    expect(after.publishedAt).toBe('2026-11-05 14:30');
    expect(diffValueKeys(before, after)).toEqual(['draft']);
  });
});

describe('发布前检查清单：只有两个 blocker', () => {
  it('完整草稿只有「未设分享图」这类提醒，没有 blocker', () => {
    const items = evaluatePublishChecklist({ collection: 'blog', values: blogValues(), today: day });
    expect(hasPublishBlocker(items)).toBe(false);
    expect(items.map((item) => item.id)).toEqual(['slug-empty']);
  });

  it('标题为空是 blocker，并给出「去填写」动作', () => {
    const items = evaluatePublishChecklist({
      collection: 'blog',
      values: blogValues({ title: '   ' }),
      today: day
    });
    expect(hasPublishBlocker(items)).toBe(true);
    const blocker = items.find((item) => item.id === 'title-empty');
    expect(blocker?.level).toBe('blocker');
    expect(blocker?.action?.id).toBe('open-info');
  });

  it('日期非法是 blocker', () => {
    const items = evaluatePublishChecklist({
      collection: 'blog',
      values: blogValues({ date: '2026-13-01' }),
      today: day
    });
    expect(items.find((item) => item.id === 'date-invalid')?.level).toBe('blocker');
    expect(hasPublishBlocker(items)).toBe(true);
  });

  it('其余问题只提醒，不阻断发布', () => {
    const items = evaluatePublishChecklist({
      collection: 'blog',
      values: blogValues({
        description: '',
        series: 'theme',
        seriesOrder: '',
        seriesName: '',
        versionLabel: 'v2',
        ogImage: '',
        date: '2026-12-31'
      }),
      today: day
    });
    expect(hasPublishBlocker(items)).toBe(false);
    expect(items.map((item) => item.id)).toEqual([
      'future-date',
      'description-empty',
      'series-order-missing',
      'series-name-missing',
      'version-orphan',
      'og-image-missing',
      'slug-empty'
    ]);
  });

  it('projects / devlog 只跑标题、日期与未来日期三条', () => {
    const items = evaluatePublishChecklist({
      collection: 'devlog',
      values: { title: '日志', date: '2026-11-20', draft: true },
      today: day
    });
    expect(items).toEqual([]);
  });
});

describe('对话框文案', () => {
  it('发布/转草稿按钮文案取自 content-copy 的动作词', () => {
    expect(getPublishDialogCopy('blog', 'publish').confirmLabel).toBe('发布');
    expect(getPublishDialogCopy('blog', 'unpublish').confirmLabel).toBe('改草稿');
    expect(getPublishDialogCopy('projects', 'publish').title).toBe('发布项目');
  });
});

describe('前台地址：页头链接与发布回执同一个函数', () => {
  it('blog 独立文章用稳定 slug，缺省回退 entryId', () => {
    expect(getAdminContentEntryPublicPath({ collection: 'blog', entryId: '2026-11-05-a', slug: 'my-post' }))
      .toBe('/blog/my-post/');
    expect(getAdminContentEntryPublicPath({ collection: 'blog', entryId: '2026-11-05-a', slug: '' }))
      .toBe('/blog/2026-11-05-a/');
  });

  it('blog 版本组走日期路径（精确到这一版）', () => {
    expect(
      getAdminContentEntryPublicPath({
        collection: 'blog',
        entryId: 'theme-intro/2026-11-05-v2',
        slug: 'theme-intro',
        versionGroup: 'theme-intro'
      })
    ).toBe('/blog/theme-intro-2026-11-05-v2/');
  });

  it('projects / devlog 用锚点地址', () => {
    expect(getAdminContentEntryPublicPath({ collection: 'projects', entryId: 'versicarium/v2' }))
      .toBe('/projects/#versicarium/v2');
    expect(getAdminContentEntryPublicPath({ collection: 'devlog', entryId: 'docs/2026-11-20' }))
      .toBe('/devlog/#docs/2026-11-20');
  });

  it('回执条展示的 path 与页头 href 的 pathname 逐字一致', () => {
    const href = '/blog/my-post/';
    const receipt = buildPublishReceipt({ kind: 'published', href });
    expect(receipt.href).toBe(href);
    expect(receipt.path).toBe(href);
    expect(getPublishReceiptText(receipt)).toBe('已发布：/blog/my-post/');
    expect(getPublishReceiptText(buildPublishReceipt({ kind: 'unpublished', href })))
      .toBe('已转为草稿：/blog/my-post/（重新构建后下线）');
  });
});
