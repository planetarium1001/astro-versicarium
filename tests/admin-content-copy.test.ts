import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_CONTENT_ACTION_COPY,
  ADMIN_CONTENT_COLLECTION_COPY,
  ADMIN_CONTENT_COLLECTION_FIELD_COPY,
  ADMIN_CONTENT_FIELD_COPY,
  ADMIN_CONTENT_ORDER_COPY,
  ADMIN_CONTENT_ORDER_DIRECTION,
  ADMIN_CONTENT_SERIES_BAND_COPY,
  getAdminContentCountLabel,
  getAdminContentCountTitle,
  getAdminContentEmptyMessage,
  getAdminContentFieldLabel,
  getAdminContentOrderLabel,
  getAdminContentProjectCountLabel,
  getAdminContentProjectCountTitle,
  getAdminContentSeriesBadgeTitle
} from '../src/lib/admin-console/content-copy';
import { getContentEditorAdapter } from '../src/components/admin/editor/shared/content-editor-adapters';
import { ADMIN_CONTENT_WRITE_COLLECTION_KEYS } from '../src/lib/admin-console/content-collections';

const COPY_MODULE_PATH = path.resolve('src/lib/admin-console/content-copy.ts');

/** 后台结构文案里被禁的同义词（见 research/r2-d-glossary-copy.md 2.2 节）。 */
const FORBIDDEN_COLLECTION_WORDS = ['博客', '更新', '分区', '集合', '版本线', '版本家族'];
/** 指向 devlog 的旧名：只有 updatedAt 语境允许「更新」二字。 */
const FORBIDDEN_DEVLOG_ALIASES = ['更新', '更新日志', '开发记录', '更新信息'];

const ADMIN_CONTENT_COPY_ALL_TEXT = [
  ...Object.values(ADMIN_CONTENT_COLLECTION_COPY).flatMap((copy) => [
    copy.label,
    copy.createLabel,
    copy.infoDialogTitle,
    copy.fieldsAriaLabel
  ]),
  ...Object.values(ADMIN_CONTENT_ACTION_COPY)
].join('|');

describe('admin content copy: 集合名单一来源', () => {
  it('每个内容区都有集合名与新建/弹窗文案，且不含被禁同义词', () => {
    for (const key of ['blog', 'projects', 'bits', 'devlog', 'about'] as const) {
      const copy = ADMIN_CONTENT_COLLECTION_COPY[key];
      expect(copy.label.length).toBeGreaterThan(0);
      expect(copy.infoDialogTitle.endsWith('信息')).toBe(true);
      for (const word of FORBIDDEN_COLLECTION_WORDS) {
        expect(copy.label).not.toContain(word);
        expect(copy.createLabel).not.toContain(word);
        expect(copy.infoDialogTitle).not.toContain(word);
      }
    }
  });

  it('blog 叫「文章」、devlog 叫「开发日志」，新建文案同源', () => {
    expect(ADMIN_CONTENT_COLLECTION_COPY.blog.label).toBe('文章');
    expect(ADMIN_CONTENT_COLLECTION_COPY.blog.createLabel).toBe('新建文章');
    expect(ADMIN_CONTENT_COLLECTION_COPY.devlog.label).toBe('开发日志');
    expect(ADMIN_CONTENT_COLLECTION_COPY.devlog.createLabel).toBe('新建开发日志');
    expect(ADMIN_CONTENT_COLLECTION_COPY.devlog.infoDialogTitle).toBe('开发日志信息');
    for (const alias of FORBIDDEN_DEVLOG_ALIASES) {
      expect(ADMIN_CONTENT_COLLECTION_COPY.devlog.label).not.toBe(alias);
      expect(ADMIN_CONTENT_COPY_ALL_TEXT).not.toContain(alias);
    }
  });
});

describe('admin content copy: 字段中文名', () => {
  it('每个内容区适配器的 frontmatter 问题路径都有中文名，不完全回落 path', () => {
    for (const collection of ADMIN_CONTENT_WRITE_COLLECTION_KEYS) {
      const adapter = getContentEditorAdapter(collection);
      for (const issuePath of adapter.frontmatterIssuePaths) {
        const label = getAdminContentFieldLabel(issuePath, collection);
        expect(label, `${collection}.${issuePath}`).not.toBe(issuePath);
        expect(label.trim().length).toBeGreaterThan(0);
      }
      for (const issuePath of adapter.frontmatterIssuePaths) {
        expect(adapter.getWriteFieldLabel(issuePath), `${collection}.${issuePath}`).toBe(
          getAdminContentFieldLabel(issuePath, collection)
        );
      }
    }
  });

  it('同名键在不同内容区按各自叫法：slug 在文章里是公开地址别名、在项目里是项目标识', () => {
    expect(getAdminContentFieldLabel('slug', 'blog')).toBe('公开地址别名');
    expect(getAdminContentFieldLabel('slug', 'projects')).toBe('项目标识');
    expect(getAdminContentFieldLabel('project', 'devlog')).toBe('项目归属');
    expect(getAdminContentFieldLabel('projectSlug', 'devlog')).toBe('项目标识');
  });

  it('日期相关字段改用人类口径：发布日期 / 详细时间 / 更新日期 / 条目时区', () => {
    expect(getAdminContentFieldLabel('date', 'blog')).toBe('发布日期');
    expect(getAdminContentFieldLabel('publishedAt', 'blog')).toBe('详细时间');
    expect(getAdminContentFieldLabel('updatedAt', 'blog')).toBe('更新日期');
    expect(getAdminContentFieldLabel('timezone', 'blog')).toBe('条目时区');
    expect(getAdminContentFieldLabel('timezone', 'projects')).toBe('条目时区');
    expect(getAdminContentFieldLabel('timezone', 'devlog')).toBe('条目时区');
  });

  it('字段标签不再出现版本线/链接别名/稳定 slug 这类旧称', () => {
    for (const labels of Object.values(ADMIN_CONTENT_COLLECTION_FIELD_COPY)) {
      const text = Object.values(labels).join('|');
      for (const word of ['版本线', '版本家族', '链接别名', '稳定 slug', '单篇文章']) {
        expect(text).not.toContain(word);
      }
    }
    expect(Object.values(ADMIN_CONTENT_FIELD_COPY).join('|')).not.toContain('版本线');
  });

  it('未知字段回落原始 path（作者至少能照抄给维护者）', () => {
    expect(getAdminContentFieldLabel('notAField')).toBe('notAField');
    expect(getAdminContentFieldLabel('images[0]', 'bits')).toBe('图片');
  });
});

describe('admin content copy: 次序字段方向', () => {
  it('三个次序字段的标签自带方向短语，且中文名与英文键都在', () => {
    expect(getAdminContentOrderLabel('versionOrder')).toBe('版本顺序 versionOrder（越大越新）');
    expect(getAdminContentOrderLabel('seriesOrder')).toBe('系列次序 seriesOrder（越小越靠前）');
    expect(getAdminContentOrderLabel('projectOrder')).toBe('项目次序 projectOrder（越小越靠前）');
    expect(ADMIN_CONTENT_ORDER_DIRECTION).toEqual({
      versionOrder: '越大越新',
      seriesOrder: '越小越靠前',
      projectOrder: '越小越靠前'
    });
  });

  it('方向只允许四种固定写法之一，不写升序/降序', () => {
    const allowed = new Set(['越大越新', '越小越靠前']);
    for (const direction of Object.values(ADMIN_CONTENT_ORDER_DIRECTION)) {
      expect(allowed.has(direction)).toBe(true);
    }
    for (const field of ['versionOrder', 'seriesOrder', 'projectOrder'] as const) {
      expect(getAdminContentOrderLabel(field)).not.toMatch(/升序|降序/);
    }
  });
});

describe('admin content copy: 量纲与排序模式字面量', () => {
  it('系列徽标 title 用「第 N/M 篇」口径，不含最新/历史', () => {
    expect(getAdminContentSeriesBadgeTitle({ index: 3, total: 5 })).toBe('同系列第 3 篇，共 5 篇');
    expect(getAdminContentSeriesBadgeTitle({ index: 1, total: 1 })).toBe('同系列第 1 篇，共 1 篇');
    expect(getAdminContentSeriesBadgeTitle({ index: 2, total: 7 })).not.toMatch(/最新|历史/);
  });

  it('集合计数带「条目」单位与口径说明', () => {
    expect(getAdminContentCountLabel(12)).toBe('12 条目');
    expect(getAdminContentCountTitle(12)).toBe('共 12 个条目，含历史版本与草稿');
  });

  it('项目段模块头计数用「N 个项目」：项目数与版本条目数是两套口径', () => {
    expect(getAdminContentProjectCountLabel(0)).toBe('0 个项目');
    expect(getAdminContentProjectCountLabel(3)).toBe('3 个项目');
    expect(getAdminContentProjectCountTitle(3)).toBe('共 3 个项目，含各项目历史版本与草稿');
    // 「项目」计数不得回落到「条目」口径。
    expect(getAdminContentProjectCountLabel(3)).not.toContain('条目');
  });

  it('系列带类型词仍来自字段文案，但只在 sr-only / title 里出现（可见层级名归小节头）', () => {
    expect(ADMIN_CONTENT_SERIES_BAND_COPY.kind).toBe(ADMIN_CONTENT_FIELD_COPY.series);
    expect(ADMIN_CONTENT_SERIES_BAND_COPY.kind).toBe('内容系列');
    expect(ADMIN_CONTENT_SERIES_BAND_COPY.summaryTitle('后台体验演示', 4))
      .toContain('内容系列「后台体验演示」');
  });

  it('空状态文案用「条目」而不是「内容」', () => {
    expect(getAdminContentEmptyMessage('文章区', '', false)).toBe('文章区中暂无条目。');
    expect(getAdminContentEmptyMessage('文章区', '版本', false)).toBe('文章区中没有命中“版本”的条目。');
    expect(getAdminContentEmptyMessage('文章区', '', true)).toBe('文章区中没有符合当前筛选条件的条目。');
  });

  it('排序模式字面量与 r2-b 规格逐字一致', () => {
    expect(ADMIN_CONTENT_ORDER_COPY.entryButton).toBe('调整顺序');
    expect(ADMIN_CONTENT_ORDER_COPY.entryTitle).toBe('进入排序模式：筛选与分页会暂停');
    expect(ADMIN_CONTENT_ORDER_COPY.modeBanner).toBe('排序模式：筛选与分页已暂停');
    expect(ADMIN_CONTENT_ORDER_COPY.dirtyBar(3)).toBe('已调整 3 行');
    expect(ADMIN_CONTENT_ORDER_COPY.undo).toBe('撤销');
    expect(ADMIN_CONTENT_ORDER_COPY.save).toBe('保存排序');
    expect(ADMIN_CONTENT_ORDER_COPY.resetToDate).toBe('恢复按日期排序');
    expect(ADMIN_CONTENT_ORDER_COPY.resetConfirm(4)).toContain('4 个项目');
    expect(ADMIN_CONTENT_ORDER_COPY.saved).toBe('已保存，公开端顺序已更新');
    expect(ADMIN_CONTENT_ORDER_COPY.unsetBadge).toBe('未设置');
    expect(ADMIN_CONTENT_ORDER_COPY.projectAnnounce(2, 7)).toBe('项目次序第 2，共 7 个项目');
  });

  it('动作词表区分弹窗作用域与整页作用域', () => {
    expect(ADMIN_CONTENT_ACTION_COPY.saveInfo).toBe('保存信息');
    expect(ADMIN_CONTENT_ACTION_COPY.resetInfo).toBe('还原信息');
    expect(ADMIN_CONTENT_ACTION_COPY.resetAll).toBe('还原全部改动');
    expect(ADMIN_CONTENT_ACTION_COPY.publish).toBe('发布');
    expect(ADMIN_CONTENT_ACTION_COPY.unpublish).toBe('改草稿');
  });
});

describe('admin content copy: 模块边界', () => {
  it('content-copy.ts 零 import（否则会撞后台内容边界脚本）', async () => {
    const source = await readFile(COPY_MODULE_PATH, 'utf8');
    const importLines = source
      .split('\n')
      .filter((line) => /^\s*(?:import|export\s+\*\s+from)\b/u.test(line));
    expect(importLines).toEqual([]);
    expect(source).not.toMatch(/\b(?:BitsEntry|CollectionEntry)\b/u);
    expect(source).not.toMatch(/\b(?:getSortedblogs|getSortedBits|getPublished|getBitsDerivedText|getBitSlug)\b/u);
  });
});
