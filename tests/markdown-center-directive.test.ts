import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import rehypeStringify from 'rehype-stringify';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import remarkSmartypants from 'remark-smartypants';
import { unified } from 'unified';
import { VFile } from 'vfile';
import { remarkAboutDirectives } from '../src/plugins/about-directives.mjs';
import remarkCallout from '../src/plugins/remark-callout.mjs';
import remarkCenterDirective, {
  MARKDOWN_CENTER_CLASS_NAME,
  MARKDOWN_CENTER_EMPTY_CLASS_NAME,
  MARKDOWN_CENTER_EMPTY_HINT
} from '../src/plugins/remark-center-directive.mjs';
import {
  createProjectMarkdownRehypePlugins,
  createProjectMarkdownRemarkPlugins
} from '../src/plugins/markdown-pipeline.mjs';

const readSource = (relative: string) =>
  readFile(path.join(process.cwd(), relative), 'utf8');

/** unified 的插件条目是 Plugin | [Plugin, options]，测试里用 any 承接联合类型。 */
const applyPluginEntry = (processor: any, entry: unknown) => {
  if (Array.isArray(entry)) {
    processor.use(entry[0], entry[1]);
    return processor;
  }
  processor.use(entry);
  return processor;
};

/** 与公开端同一组 remark/rehype 插件：remark-parse → 项目 remark → remark-rehype → 项目 rehype。 */
const renderProjectMarkdown = async (
  source: string
): Promise<{ html: string; messages: string[] }> => {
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

  const file = new VFile({ value: source, path: 'content/blog/center/index.md' });
  const html = String(await processor.process(file));
  return { html, messages: file.messages.map((message) => String(message)) };
};

const renderRemarkOnly = async (source: string): Promise<{ html: string; messages: string[] }> => {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkCenterDirective)
    .use(remarkCallout)
    .use(remarkAboutDirectives)
    .use(remarkRehype)
    .use(rehypeStringify);

  const file = new VFile({ value: source });
  const html = String(await processor.process(file));
  return { html, messages: file.messages.map((message) => String(message)) };
};

describe(':::center 容器指令', () => {
  it('渲染成 div.md-center，内部 Markdown 正常解析', async () => {
    const { html } = await renderProjectMarkdown(
      [
        ':::center',
        '',
        '**居中强调**与[链接](https://example.com/docs)。',
        '',
        '- 第一项',
        '- 第二项',
        '',
        '![示意图](/images/demo/center.png)',
        '',
        ':::'
      ].join('\n')
    );

    expect(html).toContain(`<div class="${MARKDOWN_CENTER_CLASS_NAME}">`);
    expect(html).toContain('<p><strong>居中强调</strong>与');
    expect(html).toContain('href="https://example.com/docs"');
    expect(html).toContain('<ul>');
    expect(html).toContain('<li>第一项</li>');
    expect(html).toContain('alt="示意图"');
    expect(html).not.toContain(':::center');
    expect(html).not.toContain('callout');
  });

  it('不再被提示块插件改写成 callout', async () => {
    const { html } = await renderRemarkOnly(
      [':::center', '', '居中内容', '', ':::', '', ':::note[提示]', '提示内容', ':::'].join('\n')
    );

    expect(html).toContain(`<div class="${MARKDOWN_CENTER_CLASS_NAME}">`);
    expect(html.match(/class="callout note"/g)).toHaveLength(1);
    expect(html).toContain('<p class="callout-title">提示</p>');
    // center 的容器不能被 callout 类名污染
    expect(html).not.toMatch(/class="[^"]*\bmd-center\b[^"]*\bcallout\b/);
    expect(html).not.toMatch(/class="[^"]*\bcallout\b[^"]*\bmd-center\b/);
  });

  it('指令标签作为正文内容保留，不产生标题样式', async () => {
    const { html } = await renderProjectMarkdown(':::center[居中标题]\n\n正文\n\n:::');

    expect(html).toContain(`<div class="${MARKDOWN_CENTER_CLASS_NAME}">`);
    expect(html).toContain('<p>居中标题</p>');
    expect(html).toContain('<p>正文</p>');
    expect(html).not.toContain(MARKDOWN_CENTER_EMPTY_CLASS_NAME);
    expect(html).not.toContain('callout-title');
  });

  it('空块渲染可读提示而不是空 div', async () => {
    const { html, messages } = await renderProjectMarkdown(':::center\n:::');

    expect(html).toContain(MARKDOWN_CENTER_EMPTY_CLASS_NAME);
    expect(html).toContain(MARKDOWN_CENTER_EMPTY_HINT);
    expect(html).not.toMatch(
      new RegExp(`<div class="${MARKDOWN_CENTER_CLASS_NAME}"></div>`)
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(':::center');
  });

  it('只有空白内容的块按空块处理', async () => {
    const { html, messages } = await renderProjectMarkdown(':::center\n\n   \n\n:::');

    expect(html).toContain(MARKDOWN_CENTER_EMPTY_CLASS_NAME);
    expect(html).toContain(MARKDOWN_CENTER_EMPTY_HINT);
    expect(messages).toHaveLength(1);
  });

  it('嵌套在提示块里的居中块各自保留自己的类名', async () => {
    const { html } = await renderProjectMarkdown(
      [':::note[提示]', '', ':::center', '', '块内居中', '', ':::', '', ':::'].join('\n')
    );

    expect(html).toContain('class="callout note"');
    expect(html).toContain(`class="${MARKDOWN_CENTER_CLASS_NAME}"`);
    expect(html).toContain('<p>块内居中</p>');
  });

  it('普通段落与提示块不产生空态提示', async () => {
    const { html, messages } = await renderProjectMarkdown(
      ['普通段落。', '', ':::tip', '提示内容', ':::'].join('\n')
    );

    expect(messages).toEqual([]);
    expect(html).not.toContain(MARKDOWN_CENTER_EMPTY_CLASS_NAME);
    expect(html).toContain('class="callout tip"');
  });

  it('sanitize 之后仍保留 .md-center，脚本与事件属性继续被移除', async () => {
    const { html } = await renderProjectMarkdown(
      [
        ':::center',
        '',
        '文字<script>alert(1)</script>',
        '',
        '<img src="/og-default.png" onerror="alert(2)" alt="居中图" />',
        '',
        ':::'
      ].join('\n')
    );

    expect(html).toContain(`<div class="${MARKDOWN_CENTER_CLASS_NAME}">`);
    expect(html).toContain('<img src="/og-default.png" alt="居中图"');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('onerror');
  });

  it('md-center 与 callout、code-block 的 class 在 sanitize 中同时放行', async () => {
    const { html } = await renderProjectMarkdown(
      [
        ':::center',
        '',
        '居中的代码块卡片：',
        '',
        '<div class="code-block"><div class="code-toolbar">工具栏</div><pre>code</pre></div>',
        '',
        ':::',
        '',
        ':::warning[注意]',
        '提示内容',
        ':::'
      ].join('\n')
    );

    expect(html).toContain(`class="${MARKDOWN_CENTER_CLASS_NAME}"`);
    expect(html).toContain('class="callout warning"');
    expect(html).toContain('class="code-block"');
    expect(html).toContain('class="code-toolbar"');
  });
});

describe(':::center 样式契约', () => {
  it('prose.css 提供居中、首尾间距收敛与图片居中，且没有深色/窄屏分歧', async () => {
    const css = await readSource('src/styles/components/prose.css');

    expect(css).toContain(`.prose .${MARKDOWN_CENTER_CLASS_NAME} {`);
    expect(css).toMatch(
      new RegExp(`\\.prose \\.${MARKDOWN_CENTER_CLASS_NAME} \\{[^}]*text-align:\\s*center`)
    );
    expect(css).toMatch(
      new RegExp(
        `\\.prose \\.${MARKDOWN_CENTER_CLASS_NAME} > :first-child \\{[^}]*margin-block-start:\\s*0`
      )
    );
    expect(css).toMatch(
      new RegExp(
        `\\.prose \\.${MARKDOWN_CENTER_CLASS_NAME} > :last-child \\{[^}]*margin-block-end:\\s*0`
      )
    );
    expect(css).toMatch(
      new RegExp(
        `\\.prose \\.${MARKDOWN_CENTER_CLASS_NAME} :is\\(img, picture\\) \\{[^}]*margin-inline:\\s*auto`
      )
    );

    const centerRuleBlocks = css.match(/[^{}]*md-center[^{}]*\{[^}]*\}/g) ?? [];
    expect(centerRuleBlocks.length).toBeGreaterThanOrEqual(4);
    for (const block of centerRuleBlocks) {
      expect(block).not.toContain('@media');
      expect(block).not.toContain('prefers-color-scheme');
      expect(block).not.toContain('data-theme');
      expect(block).not.toContain('color:');
    }
  });
});

describe('构建冒烟契约', () => {
  it('markdown-smoke fixture 含 :::center，渲染后出现 md-center 容器', async () => {
    const fixture = await readSource('src/test-fixtures/markdown-smoke.md');
    expect(fixture).toContain(':::center');

    const { html } = await renderProjectMarkdown(fixture);
    expect(html).toContain(`<div class="${MARKDOWN_CENTER_CLASS_NAME}">`);
    expect(html).toContain('<p>居中块的 smoke fixture 内容。</p>');
    expect(html).not.toContain(MARKDOWN_CENTER_EMPTY_CLASS_NAME);
  });

  it('check-markdown-smoke 断言 .md-center 与空态缺失', async () => {
    const smokeScript = await readSource('scripts/check-markdown-smoke.mjs');
    expect(smokeScript).toContain('center.wrapper');
    expect(smokeScript).toContain('center.inner-markdown');
    expect(smokeScript).toContain('center.not-callout');
    expect(smokeScript).toContain('md-center');
    expect(smokeScript).toContain('md-center--empty');
  });
});

describe(':::center 编辑器预览', () => {
  it(
    '预览管线与公开端一致：远端 HTML 含 md-center，且不是 callout',
    { timeout: 30000 },
    async () => {
      const { renderAdminMarkdownPreview } = await import('../src/lib/admin-console/preview');

      const result = await renderAdminMarkdownPreview({
        collection: 'blog',
        source: [
          ':::center',
          '',
          '**居中预览**',
          '',
          '```ts',
          'const value = 1;',
          '```',
          '',
          ':::',
          '',
          ':::note[提示]',
          '提示内容',
          ':::'
        ].join('\n')
      });

      expect(result.html).toContain(`class="${MARKDOWN_CENTER_CLASS_NAME}"`);
      expect(result.html).toContain('<strong>居中预览</strong>');
      expect(result.html).toContain('class="code-block"');
      expect(result.html).toContain('class="code-toolbar"');
      expect(result.html).toContain('class="callout note"');
      expect(result.warnings).toEqual([]);
    }
  );

  it('预览空块给出可读提示与空态 class', { timeout: 30000 }, async () => {
    const { renderAdminMarkdownPreview } = await import('../src/lib/admin-console/preview');

    const result = await renderAdminMarkdownPreview({
      collection: 'blog',
      source: ':::center\n:::'
    });

    expect(result.html).toContain(MARKDOWN_CENTER_EMPTY_CLASS_NAME);
    expect(result.html).toContain(MARKDOWN_CENTER_EMPTY_HINT);
    expect(result.warnings.join('\n')).toContain(':::center');
  });
});
