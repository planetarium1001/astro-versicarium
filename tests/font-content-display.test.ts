import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  collectContentDisplayChars,
  extractContentDisplayChars
} from '../scripts/font/content-display.mjs';

/**
 * ac-3：content 的 display 语义字符提取口径。
 *
 * 这些字段/规则直接决定「dev 预览里 600 字重是否缺字」：
 * - frontmatter 的 title / seriesName / versionName / versionLabel / badge 都渲染在 display 容器；
 * - 正文 ATX 标题与粗体；
 * - 代码围栏、行内代码、4 空格/Tab 缩进块里的 `#`/`**` 不是标题/粗体，必须跳过。
 */
const extract = (markdown: string) => [...extractContentDisplayChars(markdown)].join('');

describe('font content-display 提取', () => {
  it('提取 frontmatter 的 title / seriesName / versionName / versionLabel / badge', () => {
    const chars = extract([
      '---',
      'title: 标题甲',
      'seriesName: 系列乙',
      'versionName: 版本丙',
      'versionLabel: v1.5',
      'badge: 徽标丁',
      '---',
      '',
      '正文'
    ].join('\n'));
    for (const ch of '标题甲系列乙版本丙v1.5徽标丁') expect(chars).toContain(ch);
  });

  it('提取 ATX 标题与粗体，跳过行内代码里的标题/粗体标记', () => {
    const chars = extract([
      '## 小标题甲',
      '正文 **粗体乙** 结束',
      '行内 `## 不是标题` 与 `**不是粗体**`',
      '结尾 # 不是标题'
    ].join('\n'));
    for (const ch of '小标题甲粗体乙') expect(chars).toContain(ch);
  });

  it('跳过围栏代码块与 4 空格/Tab 缩进块里的标题/粗体', () => {
    const fenced = extract('```\n## 假标题\n**假粗体**\n```\n');
    expect(fenced).toBe('');
    const indented = extract('    **缩进粗体**\n\t**制表粗体**\n');
    expect(indented).toBe('');
  });

  it('只保留设计范围内字符（emoji 等不进字体角色）', () => {
    const chars = extract('---\ntitle: 字体🎉\n---\n');
    expect(chars).toContain('字');
    expect(chars).toContain('体');
    expect(chars).not.toContain('🎉');
  });

  it('目录遍历按码位去重并统计 markdown 文件数', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'content-display-'));
    try {
      await mkdir(path.join(root, 'blog', 'a'), { recursive: true });
      await writeFile(path.join(root, 'blog', 'a', 'index.md'), '---\ntitle: 甲\n---\n', 'utf8');
      await writeFile(path.join(root, 'blog', 'b.md'), '---\ntitle: 乙\n---\n', 'utf8');
      const result = await collectContentDisplayChars({ contentRoot: root });
      expect(result.files).toBe(2);
      expect([...result.chars]).toEqual(['乙', '甲']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
