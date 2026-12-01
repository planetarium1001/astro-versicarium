import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPreviewCodec } from '../src/scripts/admin-console/form-codec/previews';



const read = (file: string) => readFile(path.join(process.cwd(), file), 'utf8');

describe('文章日期分隔符', () => {
  it('首页 / 博客卡片 / 文章详情共用带 class 的日期分隔点', async () => {
    for (const file of [
      'src/components/EntryListItem.astro',
      'src/components/BlogCard.astro',
      'src/layouts/ArticleLayout.astro'
    ]) {
      const source = await read(file);
      expect(source, file).toContain('<span class="meta-line__sep" aria-hidden="true">·</span>');
      expect(source, file).not.toContain('<span aria-hidden="true"> · </span>');
    }
  });

  it('日期分隔点与条目之间的点使用同一份外边距', async () => {
    const css = await read('src/styles/components/lists.css');
    expect(css).toMatch(/\.meta-line\s*\{[^}]*--meta-line-sep-gap:\s*0\.6em/);
    expect(css).toMatch(/\.meta-line__sep\s*\{[^}]*margin:\s*0 var\(--meta-line-sep-gap\)/);
    expect(css).toMatch(/\.meta-line__item \+ \.meta-line__item::before\s*\{[^}]*margin:\s*0 var\(--meta-line-sep-gap\)/);
  });

  it('tags 组前的点不再叠加 margin-right 与 flex gap', async () => {
    const css = await read('src/styles/components/lists.css');
    expect(css).toMatch(/\.meta-line\s*\{[^}]*--meta-line-tag-gap:\s*0\.65em/);
    expect(css).toMatch(/\.meta-line__item--tags\s*\{[^}]*gap:\s*var\(--meta-line-tag-gap\)/);

    const genericDot = css.indexOf('.meta-line__item + .meta-line__item::before');
    const tagDot = css.indexOf('.meta-line--items .meta-line__item--tags::before');
    expect(genericDot).toBeGreaterThanOrEqual(0);
    expect(tagDot).toBeGreaterThan(genericDot);

    const tagDotRule = css.slice(tagDot, css.indexOf('}', tagDot) + 1);
    expect(tagDotRule).toContain('margin-left: var(--meta-line-sep-gap)');
    expect(tagDotRule).toContain('margin-right: 0');
  });

  it('首页 critical CSS 与全局列表的 tag 间距一致', async () => {
    // 快照已外移到 src/styles/home-critical.css：断言直接读该文件的声明。
    const criticalCss = await read('src/styles/home-critical.css');
    expect(criticalCss).toMatch(/\.meta-line\s*\{[^}]*--meta-line-tag-gap:\s*0\.65em/);
    expect(criticalCss).toMatch(
      /\.meta-line--items \.meta-line__item--tags::before\s*\{[^}]*margin-right:\s*0/
    );
    expect(criticalCss).not.toContain('margin: 0 0.45em');
  });

  it('后台预览的 tag 之间使用单个 NBSP（行为断言）', async () => {
    // 行为化：不再读 form-codec 目录源码，而是用假 DOM 驱动预览编解码，断言真实输出文案。
    type FakeElement = {
      value: string;
      checked: boolean;
      disabled: boolean;
      textContent: string;
      hidden: boolean;
      dataset: Record<string, string>;
      attrs: Record<string, string>;
      setAttribute: (name: string, value: string) => void;
      getAttribute: (name: string) => string | null;
      closest: () => null;
      querySelector: () => null;
      querySelectorAll: () => [];
      addEventListener: () => undefined;
      removeEventListener: () => undefined;
      classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined, contains: () => false };
    };
    const fakeElement = (): FakeElement => ({
      value: '',
      checked: false,
      disabled: false,
      textContent: '',
      hidden: false,
      dataset: {},
      attrs: {},
      setAttribute(name, value) {
        this.attrs[name] = value;
      },
      getAttribute: () => null,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined, contains: () => false }
    });
    const fake = new Proxy({} as Record<string, FakeElement>, {
      get(target, key: string) {
        if (!(key in target)) target[key] = fakeElement();
        return target[key];
      }
    });
    fake.inputArticleMetaShowDate!.checked = false;
    fake.inputArticleMetaShowTags!.checked = true;
    fake.inputArticleMetaShowWordCount!.checked = false;
    fake.inputArticleMetaShowReadingTime!.checked = false;
    fake.inputUiArticleDateGranularity!.value = 'date';

    createPreviewCodec(fake as unknown as Parameters<typeof createPreviewCodec>[0]).refreshArticleMetaPreview();
    const preview = fake.articleMetaPreviewValueEl!.textContent;
    expect(preview).toContain('#Astro\u00A0#写作');
    expect(preview).not.toContain('\u00A0\u00A0');

    const section = await read('src/components/admin/AdminPageSection.astro');
    expect(section).toContain('\\u00A0#写作');
    expect(section).not.toContain('\\u00A0\\u00A0#写作');
  });
});
