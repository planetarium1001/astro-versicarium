import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { escapeInlineJson } from '../src/scripts/editor-html-escape';
import { collectTagScopedSummary } from '../src/lib/tags';

const readSource = async (relative: string) =>
  readFile(path.join(process.cwd(), relative), 'utf8');

/** 与 archive-scope.ts 的同一条消费路径：只读 textContent 再 JSON.parse。 */
const parseInlineJson = (text: string) => JSON.parse(text);

/** 浏览器在 script data 状态下遇到 `</script` + 空白 / `/` / `>` 才结束脚本块。 */
const SCRIPT_CLOSE_RE = /<\/script[\s/>]/i;

const renderJsonScript = (raw: string): string =>
  `<script type="application/json" id="archive-tag-scope-data">${raw}</script>`;

const closeTagIndex = (html: string): number => html.search(SCRIPT_CLOSE_RE);

describe('escapeInlineJson', () => {
  it('正常中文标签与 JSON.stringify 逐字节一致（不改安全内容的输出）', () => {
    const payload = {
      blog: [{ key: '主题', label: '主题', count: 6 }],
      projects: [{ key: 'versicarium', label: 'Versicarium', count: 2 }],
      devlog: [],
      all: [{ key: '结构', label: '结构', count: 2 }]
    };

    const serialized = escapeInlineJson(payload);

    expect(serialized).toBe(JSON.stringify(payload));
    expect(serialized).not.toMatch(/\\u00(3c|3e|26)|\\u2028|\\u2029/);
    expect(parseInlineJson(serialized)).toEqual(payload);
    for (const char of ['主题', 'Versicarium', '结构']) {
      expect(serialized).toContain(char);
    }
  });

  it('把 </script>、<!-- 里的 < 转成 \\u003c，标签文案无法提前闭合脚本块', () => {
    const hostile = '</script><img src=x onerror=alert(1)>';
    const serialized = escapeInlineJson({ blog: [{ key: hostile, label: hostile, count: 1 }] });

    expect(serialized).not.toContain('<');
    expect(serialized).not.toContain('>');
    expect(serialized).toContain('\\u003c/script\\u003e');
    expect(SCRIPT_CLOSE_RE.test(serialized)).toBe(false);

    // `<!--` 会让 script data 解析器进入注释转义态，同样要按字符转义。
    const commentTrap = escapeInlineJson({ blog: [{ key: 'k', label: '<!--', count: 1 }] });
    expect(commentTrap).toContain('\\u003c!--');
    expect(commentTrap).not.toContain('<!--');
  });

  it('转义后仍是等价 JSON：JSON.parse 拿回逐字符相同的文案', () => {
    const labels = [
      '</script>',
      '</SCRIPT >',
      '</script\n>',
      '<!-- 注释 --><script>alert(1)</script>',
      'a&b < c > d',
      'line\u2028sep\u2029par'
    ];
    const payload = { all: labels.map((label, index) => ({ key: `k${index}`, label, count: 1 })) };

    const serialized = escapeInlineJson(payload);

    expect(serialized).not.toMatch(/<\/script/i);
    expect(serialized).not.toContain('\u2028');
    expect(serialized).not.toContain('\u2029');
    expect(parseInlineJson(serialized)).toEqual(payload);
  });

  it('渲染成 <script type="application/json"> 后唯一的收尾标签就是模板写的那一个', () => {
    const hostile = '</script><svg onload=alert(1)>';
    const payload = { all: [{ key: 'xss', label: hostile, count: 1 }] };

    const escapedHtml = renderJsonScript(escapeInlineJson(payload));
    const rawHtml = renderJsonScript(JSON.stringify(payload));

    // 旧写法（裸 JSON.stringify）会被标签文案在中间提前闭合：这就是本用例要守住的回归点。
    expect(closeTagIndex(rawHtml)).toBeLessThan(rawHtml.length - '</script>'.length);
    // 新写法：payload 内不含 `<`，收尾标签只出现在末尾。
    expect(closeTagIndex(escapedHtml)).toBe(escapedHtml.length - '</script>'.length);
    expect(escapedHtml.match(/<\/script/gi)).toHaveLength(1);

    const content = escapedHtml.slice(escapedHtml.indexOf('>') + 1, closeTagIndex(escapedHtml));
    expect(parseInlineJson(content)).toEqual(payload);
    expect(parseInlineJson(content).all[0].label).toBe(hostile);
  });

  it('拒绝 undefined（内联 undefined 会让 JSON.parse 直接抛错）', () => {
    expect(() => escapeInlineJson(undefined)).toThrow(TypeError);
    expect(() => escapeInlineJson(undefined)).toThrow(/escapeInlineJson/);
    expect(escapeInlineJson(null)).toBe('null');
  });
});

describe('归档页内联 JSON 必须走 escapeInlineJson', () => {
  it('archive/index.astro 不再对内联脚本直接 JSON.stringify', async () => {
    const page = await readSource('src/pages/archive/index.astro');

    expect(page).toContain("import { escapeInlineJson } from '../../scripts/editor-html-escape';");
    expect(page).toContain('set:html={escapeInlineJson(tagPayload)}');
    expect(page).not.toMatch(/set:html=\{JSON\.stringify/);
    // 承载节点仍然是 archive-scope.ts 按 id 找的那个。
    expect(page).toContain('<script is:inline type="application/json" id="archive-tag-scope-data"');
  });

  it('消费端契约不变：archive-scope.ts 仍只做 JSON.parse(textContent)', async () => {
    const scope = await readSource('src/scripts/archive-scope.ts');

    expect(scope).toContain("document.getElementById('archive-tag-scope-data')");
    expect(scope).toContain('JSON.parse(TAG_DATA_EL.textContent ?? \'{}\')');
  });

  it('标签文案含 </script> 时产物不含字面 </script>（真实 tag 管线 + 内联转义）', async () => {
    const hostile = '</script><img src=x onerror=alert(1)>';
    const label = '主题 </script><script>alert(1)</script>';

    const blogTags = collectTagScopedSummary(
      'blog',
      [{ id: 'entry-xss', data: { tags: [label] } }],
      (entry) => entry.data.tags
    );
    const payload = { blog: blogTags, projects: [], devlog: [], all: blogTags };

    const html = renderJsonScript(escapeInlineJson(payload));

    expect(html.match(/<\/script/gi)).toHaveLength(1);
    expect(closeTagIndex(html)).toBe(html.length - '</script>'.length);
    expect(html).not.toContain(hostile);

    const parsed = parseInlineJson(
      html.slice(html.indexOf('>') + 1, closeTagIndex(html))
    );
    // 文案本身保持原样，只在序列化层做转义。
    expect(parsed.blog[0].label).toBe(label);
  });
});
