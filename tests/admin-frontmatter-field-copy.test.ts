import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ADMIN_CONTENT_FIELD_COPY,
  getAdminContentFieldLabel
} from '../src/lib/admin-console/content-copy';
import {
  SUPPORTED_DATE_TIME_HINTS,
  formatDateTimeFieldError,
  getDateTimeInputErrorMessage
} from '../src/lib/admin-console/datetime-field';

/**
 * ac-4：日期相关字段的中文名与说明是可读口径，且悬停提示、输入错误与字段名同源。
 *
 * 这里只锁「作者看得见的文案契约」：字段名、允许写法清单、站点时区解释规则、
 * 分享图未设置提示不再带括号说明。具体控件行为在 admin-content-entry-timezone 测试里。
 */
const readSource = async (relative: string): Promise<string> =>
  readFile(path.join(process.cwd(), relative), 'utf8');

describe('ac-4 字段文案：日期与时区', () => {
  it('字段名使用作者口径：发布日期 / 详细时间 / 更新日期 / 条目时区', () => {
    expect(ADMIN_CONTENT_FIELD_COPY.date).toBe('发布日期');
    expect(ADMIN_CONTENT_FIELD_COPY.publishedAt).toBe('详细时间');
    expect(ADMIN_CONTENT_FIELD_COPY.updatedAt).toBe('更新日期');
    expect(ADMIN_CONTENT_FIELD_COPY.timezone).toBe('条目时区');
    expect(getAdminContentFieldLabel('date', 'blog')).toBe('发布日期');
    expect(getAdminContentFieldLabel('publishedAt', 'blog')).toBe('详细时间');
    expect(getAdminContentFieldLabel('updatedAt', 'blog')).toBe('更新日期');
    expect(getAdminContentFieldLabel('timezone', 'blog')).toBe('条目时区');
  });

  it('时间写法清单是人类可读的例子，并明说无时区按站点时区解释', () => {
    expect(SUPPORTED_DATE_TIME_HINTS.length).toBeGreaterThanOrEqual(3);
    expect(SUPPORTED_DATE_TIME_HINTS.join(' ')).toContain('日期 + 时间');
    expect(SUPPORTED_DATE_TIME_HINTS.join(' ')).toContain('带偏移');

    const fieldError = formatDateTimeFieldError('详细时间');
    expect(fieldError).toContain('详细时间');
    expect(fieldError).toContain('条目时区');
    expect(fieldError).toContain('Asia/Shanghai');
    expect(fieldError).toContain('绝对时刻');

    const inputError = getDateTimeInputErrorMessage();
    expect(inputError).toContain('条目时区');
    expect(inputError).not.toMatch(/ISO/);
  });

  it('分享图未设置提示只留一句话，不再带括号说明', async () => {
    const strip = await readSource('src/components/admin/editor/shared/PreviewMetaStrip.svelte');
    expect(strip).toContain('未设置分享图');
    expect(strip).not.toContain('分享卡无大图');
  });

  it('信息弹窗把条目时区展示在源信息区，并在时间组提供覆盖入口', async () => {
    const dialog = await readSource(
      'src/components/admin/editor/frontmatter/ArticleInfoDialog.svelte'
    );
    expect(dialog).toContain('生效时区');

    const sidebar = await readSource(
      'src/components/admin/editor/frontmatter/FrontmatterSidebar.svelte'
    );
    expect(sidebar).toContain('条目时区');
    expect(sidebar).toContain('跟随站点');
  });
});
