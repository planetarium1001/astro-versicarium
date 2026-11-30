import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getContentEditorAdapter
} from '../src/components/admin/editor/shared/content-editor-adapters';
import {
  getPayloadEditorBody,
  getPayloadEditorValues
} from '../src/scripts/admin-content/entry-transport';
import type { AdminAboutEditorValues } from '../src/lib/admin-console/content-about-contract';
import type {
  AdminBitsEditorValues,
} from '../src/lib/admin-console/content-shared';
import {
  ADMIN_CONTENT_WRITE_COLLECTION_KEYS,
  getAdminContentCollectionCapability
} from '../src/lib/admin-console/content-collections';
import type { AdminContentCollectionKey } from '../src/lib/admin-console/content-collections';
import { getFrontmatterFieldLabel } from '../src/lib/admin-console/frontmatter-layout';

describe('content editor adapters', () => {
  it('keeps blog body image tools separate from bits image array tools', () => {
    const blog = getContentEditorAdapter('blog');
    const bits = getContentEditorAdapter('bits');
    const about = getContentEditorAdapter('about');

    expect(blog.capabilities.bodyImageInsert).toBe(true);
    expect(blog.capabilities.imageArray).toBe(false);
    expect(blog.capabilities.delete).toBe(true);

    expect(bits.capabilities.body).toBe(true);
    expect(bits.capabilities.preview).toBe(true);
    expect(bits.capabilities.bodyImageInsert).toBe(false);
    expect(bits.capabilities.bodyGalleryInsert).toBe(false);
    expect(bits.capabilities.imageArray).toBe(true);
    expect(bits.capabilities.delete).toBe(true);
    expect(bits.isFrontmatterIssuePath('images[0].src')).toBe(true);
    expect(blog.isFrontmatterIssuePath('images[0].src')).toBe(false);

    expect(about.capabilities.body).toBe(true);
    expect(about.capabilities.preview).toBe(true);
    expect(about.capabilities.bodyImageInsert).toBe(false);
    expect(about.capabilities.bodyGalleryInsert).toBe(false);
    expect(about.capabilities.imageArray).toBe(false);
    expect(about.capabilities.delete).toBe(false);
    expect(about.frontmatterIssuePaths.size).toBe(0);
    expect(about.isFrontmatterIssuePath('friends[0].url')).toBe(false);
    expect(about.isFrontmatterIssuePath('faq[0].answer')).toBe(false);
    expect(about.isFrontmatterIssuePath('title')).toBe(false);
  });

  it('registers the projects image field like the icon field', () => {
    const projects = getContentEditorAdapter('projects');

    expect(projects.isFrontmatterIssuePath('icon')).toBe(true);
    expect(projects.isFrontmatterIssuePath('image')).toBe(true);
    expect(projects.getWriteFieldLabel('image')).toBe('展示图');
  });

  it('tracks the projects stable slug in clone, issue paths and labels', () => {
    const projects = getContentEditorAdapter('projects');
    const values = {
      title: 'P',
      subtitle: '',
      description: '',
      type: '',
      icon: '',
      image: '',
      slug: 'content-workflow',
      date: '2026-02-01',
      draft: false
    };

    const cloned = projects.cloneValues(values);
    expect(cloned).toEqual(values);
    expect(cloned).not.toBe(values);
    expect(projects.isFrontmatterIssuePath('slug')).toBe(true);
    expect(projects.getWriteFieldLabel('slug')).toBe('项目标识');
  });

  it('tracks the devlog project slug as a frontmatter issue path', () => {
    const devlog = getContentEditorAdapter('devlog');

    expect(devlog.isFrontmatterIssuePath('projectSlug')).toBe(true);
    expect(devlog.getWriteFieldLabel('projectSlug')).toBe('项目标识');
  });

  it('derives delete affordance from collection capabilities', () => {
    const collections = ADMIN_CONTENT_WRITE_COLLECTION_KEYS;

    for (const collection of collections) {
      const adapter = getContentEditorAdapter(collection);
      const capability = getAdminContentCollectionCapability(collection);
      expect(adapter.capabilities.delete).toBe(capability.deletable);
    }
  });

  it('ignores editor payloads for the wrong collection', () => {
    const bitsValues: AdminBitsEditorValues = {
      title: 'Bit',
      description: '',
      date: '2026-05-26T10:00:00+08:00',
      tagsText: '',
      draft: false,
      authorName: '',
      authorAvatar: '',
      imagesText: ''
    };
    const payload = {
      ok: true,
      payload: {
        collection: 'bits',
        entryId: '2026-05-26-bit',
        publicEntryId: '2026-05-26-bit',
        defaultPublicSlug: '2026-05-26-bit',
        revision: 'rev',
        relativePath: 'content/bits/2026-05-26-bit/index.md',
        writable: true,
        readonlyReason: null,
        bodyText: 'Bit body',
        values: bitsValues
      }
    };

    expect(getPayloadEditorValues(payload, 'bits')).toEqual(bitsValues);
    expect(getPayloadEditorValues(payload, 'blog')).toBeNull();
    expect(getPayloadEditorBody(payload, 'bits')).toBe('Bit body');
    expect(getPayloadEditorBody(payload, 'blog')).toBeNull();
  });

  it('accepts writable about payloads with body-only values', () => {
    const aboutValues: AdminAboutEditorValues = {};
    const payload = {
      ok: true,
      payload: {
        collection: 'about',
        entryId: 'index',
        publicEntryId: 'index',
        defaultPublicSlug: 'index',
        revision: 'rev',
        relativePath: 'content/about/index.md',
        writable: true,
        readonlyReason: null,
        bodyText: 'About body',
        values: aboutValues
      }
    };

    expect(getPayloadEditorValues(payload, 'about')).toEqual(aboutValues);
    expect(getPayloadEditorBody(payload, 'about')).toBe('About body');
  });
});

describe('frontmatter sidebar labels', () => {
  const FRONTMATTER_SIDEBAR = 'src/components/admin/editor/frontmatter/FrontmatterSidebar.svelte';

  it('renders every label through the shared layout helper (no hard-coded copy in the component)', async () => {
    const source = await readFile(path.join(process.cwd(), FRONTMATTER_SIDEBAR), 'utf8');
    // 标签文本与方向短语都来自 frontmatter-layout / content-copy，组件里不再写字面文案。
    expect(source).toContain('getFrontmatterFieldLabel');
    expect(source).toContain('admin-field__label-direction');
  });

  it('keeps chinese labels alongside the original variable names', () => {
    const labels: Array<[AdminContentCollectionKey, string, string]> = [
      ['blog', 'badge', '分类胶囊'],
      ['blog', 'versionGroup', '版本组'],
      ['blog', 'series', '内容系列'],
      ['blog', 'seriesName', '系列名称'],
      ['blog', 'versionLabel', '版本号'],
      ['blog', 'versionName', '版本名称'],
      ['blog', 'versionSummary', '版本摘要'],
      ['blog', 'publishedAt', '详细时间'],
      ['blog', 'updatedAt', '更新日期'],
      ['blog', 'slug', '公开地址别名'],
      ['projects', 'slug', '项目标识'],
      ['devlog', 'projectSlug', '项目标识'],
      ['devlog', 'project', '项目归属']
    ];

    for (const [collection, field, chinese] of labels) {
      const label = getFrontmatterFieldLabel(collection, field);
      expect(label.text, `${collection}.${field}`).toBe(`${chinese} ${field}`);
    }
  });

  it('puts the direction phrase of the two order fields into the separate direction slot', () => {
    expect(getFrontmatterFieldLabel('blog', 'versionOrder')).toEqual({
      text: '版本顺序 versionOrder',
      direction: '越大越新'
    });
    expect(getFrontmatterFieldLabel('blog', 'seriesOrder')).toEqual({
      text: '系列次序 seriesOrder',
      direction: '越小越靠前'
    });
    expect(getFrontmatterFieldLabel('blog', 'title')).toEqual({ text: '标题 title', direction: '' });
  });
});
