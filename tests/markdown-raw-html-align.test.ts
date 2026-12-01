import { describe, expect, it } from 'vitest';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import remarkSmartypants from 'remark-smartypants';
import { unified } from 'unified';
import { VFile } from 'vfile';
import {
  createProjectMarkdownRehypePlugins,
  createProjectMarkdownRemarkPlugins
} from '../src/plugins/markdown-pipeline.mjs';
import { sanitizeSchema } from '../src/plugins/sanitize-schema.mjs';

const ALIGN_VALUES = ['center', 'left', 'right'];

/** unified 的插件条目是 Plugin | [Plugin, options]，测试里用 any 承接联合类型。 */
const applyPluginEntry = (processor: any, entry: unknown) => {
  if (Array.isArray(entry)) {
    processor.use(entry[0], entry[1]);
    return processor;
  }
  processor.use(entry);
  return processor;
};

const renderProjectMarkdown = async (source: string): Promise<string> => {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkSmartypants);
  for (const entry of createProjectMarkdownRemarkPlugins()) {
    applyPluginEntry(processor, entry);
  }
  processor.use(remarkRehype, { allowDangerousHtml: true });
  for (const entry of createProjectMarkdownRehypePlugins({ aboutBase: '/' })) {
    applyPluginEntry(processor, entry);
  }
  processor.use(rehypeStringify);

  const file = new VFile({ value: source, path: 'content/blog/align/index.md' });
  return String(await processor.process(file));
};

const alignDefinitionOf = (tagName: string) => {
  const attributes = sanitizeSchema.attributes as Record<string, unknown> | undefined;
  const attrs = (attributes?.[tagName] ?? []) as unknown[];
  return attrs.find((entry) => Array.isArray(entry) && entry[0] === 'align');
};

describe('GitHub 风格 align 原始 HTML', () => {
  it('p 与 h1-h6 的 center/left/right 在 sanitize 后保留', async () => {
    const html = await renderProjectMarkdown(
      [
        '<p align="center">居中段落</p>',
        '',
        '<h1 align="center">居中一级标题</h1>',
        '',
        '<h2 align="left">左对齐二级标题</h2>',
        '',
        '<h3 align="right">右对齐三级标题</h3>',
        '',
        '<h4 align="center">居中四级标题</h4>',
        '',
        '<h5 align="left">左对齐五级标题</h5>',
        '',
        '<h6 align="right">右对齐六级标题</h6>'
      ].join('\n')
    );

    expect(html).toContain('<p align="center">居中段落</p>');
    expect(html).toContain('<h1 align="center">居中一级标题</h1>');
    expect(html).toContain('<h2 align="left">左对齐二级标题</h2>');
    expect(html).toContain('<h3 align="right">右对齐三级标题</h3>');
    expect(html).toContain('<h4 align="center">居中四级标题</h4>');
    expect(html).toContain('<h5 align="left">左对齐五级标题</h5>');
    expect(html).toContain('<h6 align="right">右对齐六级标题</h6>');
  });

  it('div 的 align 在 sanitize 后保留', async () => {
    const html = await renderProjectMarkdown(
      [
        '<div align="center">居中容器</div>',
        '',
        '<div align="left">左对齐容器</div>',
        '',
        '<div align="right">右对齐容器</div>'
      ].join('\n')
    );

    expect(html).toContain('<div align="center">居中容器</div>');
    expect(html).toContain('<div align="left">左对齐容器</div>');
    expect(html).toContain('<div align="right">右对齐容器</div>');
  });

  it('align 只接受 center/left/right，其它值被移除', async () => {
    const html = await renderProjectMarkdown(
      [
        '<p align="justify">两端对齐</p>',
        '',
        '<h2 align="middle">非法值标题</h2>',
        '',
        '<div align="CENTER">大写值容器</div>',
        '',
        '<div align="">空值容器</div>'
      ].join('\n')
    );

    expect(html).toContain('<p>两端对齐</p>');
    expect(html).toContain('<h2>非法值标题</h2>');
    expect(html).toContain('<div>大写值容器</div>');
    expect(html).toContain('<div>空值容器</div>');
    expect(html).not.toContain('align="justify"');
    expect(html).not.toContain('align="middle"');
    expect(html).not.toContain('align="CENTER"');
  });

  it('脚本与事件属性继续被移除，align 与正文保留', async () => {
    const html = await renderProjectMarkdown(
      [
        '<p align="center" onclick="alert(1)" onmouseover="alert(2)">带事件的段落</p>',
        '',
        '<div align="center">容器<script>alert(3)</script>正文</div>',
        '',
        '<script>alert(4)</script>'
      ].join('\n')
    );

    expect(html).toContain('<p align="center">带事件的段落</p>');
    expect(html).toContain('<div align="center">容器正文</div>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('onmouseover');
    expect(html).not.toContain('alert(');
  });

  it(':::center 内部的 align 原始 HTML 同样保留', async () => {
    const html = await renderProjectMarkdown(
      [':::center', '', '<div align="left">块内左对齐</div>', '', ':::'].join('\n')
    );

    expect(html).toContain('<div class="md-center">');
    expect(html).toContain('<div align="left">块内左对齐</div>');
  });

  it('sanitize schema 为 p/h1-h6/div 声明了 align 值域', () => {
    for (const tagName of ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div']) {
      expect(alignDefinitionOf(tagName), `${tagName} 需要 align 值域`).toEqual([
        'align',
        ...ALIGN_VALUES
      ]);
    }
  });

  it('GFM 表格的列对齐仍保留：th/td 的 align 值域同样收在 center/left/right', async () => {
    const html = await renderProjectMarkdown(
      ['| 左 | 中 | 右 |', '| :-- | :-: | --: |', '| a | b | c |'].join('\n')
    );

    expect(html).toContain('<th align="left">左</th>');
    expect(html).toContain('<th align="center">中</th>');
    expect(html).toContain('<th align="right">右</th>');
    expect(html).toContain('<td align="center">b</td>');
  });

  it('预览管线保留 align 并剥离脚本', { timeout: 30000 }, async () => {
    const { renderAdminMarkdownPreview } = await import('../src/lib/admin-console/preview');

    const result = await renderAdminMarkdownPreview({
      collection: 'blog',
      source: [
        '<p align="center">预览居中</p>',
        '',
        '<div align="right" onclick="alert(1)">预览右对齐<script>alert(2)</script></div>'
      ].join('\n')
    });

    expect(result.html).toContain('<p align="center">预览居中</p>');
    expect(result.html).toContain('<div align="right">预览右对齐</div>');
    expect(result.html).not.toContain('<script');
    expect(result.html).not.toContain('onclick');
  });
});
