import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  buildContentSecurityPolicy,
  collectDistCspFacts,
  countInlineEventHandlers,
  extractInlineScripts,
  extractInlineStyles,
  hashInlineContent,
  mergeGeneratedCspIntoHeaders,
  verifyGeneratedHeaders
} from '../scripts/check-csp.mjs';

/**
 * CSP 构建期脚本（ac-10）：
 * 哈希按产物生成；`public/_headers` 不允许手写 CSP；严格策略与塞进 dist 的产物必须对齐。
 */

const SCRIPT_PATH = path.join(process.cwd(), 'scripts', 'check-csp.mjs');

const SOURCE_HEADERS = [
  '# 说明注释不会被 merge 丢掉',
  '/*',
  '  X-Content-Type-Options: nosniff',
  '  X-Frame-Options: DENY',
  '',
  '/_astro/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  ''
].join('\n');

const FACTS = {
  htmlFileCount: 2,
  inlineScriptCount: 2,
  scriptHashes: ['sha256-script-a', 'sha256-script-b'],
  styleElementCount: 1,
  styleHashes: ['sha256-style-a'],
  styleAttributeCount: 3,
  inlineEventHandlerCount: 0
};

const extractCsp = (headersText: string): string => {
  const line = headersText.split('\n').find((entry) => entry.trim().startsWith('Content-Security-Policy:'));
  if (!line) return '';
  return line.slice(line.indexOf(':') + 1).trim();
};

describe('admin security: CSP 构建期脚本', () => {
  it('哈希按 HTML 原样字节计算（含 CSP 规范示例向量）', () => {
    expect(hashInlineContent('')).toBe('sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=');
    expect(hashInlineContent('console.log(1)')).toBe('sha256-CihokcEcBW4atb/CW/XWsvWwbTjqwQlE9nj9ii5ww5M=');
  });

  it('只收集可执行内联脚本：跳过 src 与 JSON 数据块', () => {
    const html = [
      '<script>const a = 1;</script>',
      '<script type="module">const b = 2;</script>',
      '<script src="/_astro/app.js"></script>',
      '<script type="application/json" id="data">{"a":1}</script>',
      '<script type="text/template"><div></div></script>'
    ].join('\n');

    expect(extractInlineScripts(html)).toEqual(['const a = 1;', 'const b = 2;']);
  });

  it('内联事件处理器只统计真实标签，正文转义代码示例不算', () => {
    const html = [
      '<img src="a.png" onerror="this.remove()">',
      '<link rel="stylesheet" onload="this.media=\'all\'">',
      '<p>代码示例：&lt;img onerror=&quot;x&quot;&gt;</p>',
      '<div data-on-load="no">普通属性</div>'
    ].join('\n');

    expect(countInlineEventHandlers(html)).toBe(2);
  });

  it('只收集 <style> 元素内容，用于 style-src-elem 哈希', () => {
    expect(extractInlineStyles('<style>:root{--a:1}</style><style media="print">.x{}</style>')).toEqual([
      ':root{--a:1}',
      '.x{}'
    ]);
  });

  it('生成的策略：script-src 严格无 unsafe-inline，style-src 属性豁免 + style-src-elem 哈希', () => {
    const csp = buildContentSecurityPolicy(FACTS);

    expect(csp).toContain("script-src 'self' sha256-script-a sha256-script-b");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-hashes'/);
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("style-src-elem 'self' sha256-style-a");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('把 CSP 插进全局块且保留其余规则；重复调用稳定', () => {
    const csp = buildContentSecurityPolicy(FACTS);
    const generated = mergeGeneratedCspIntoHeaders(SOURCE_HEADERS, csp);

    expect(generated).toContain('  X-Content-Type-Options: nosniff');
    expect(generated).toContain('  Content-Security-Policy: default-src');
    expect(generated).toContain('/_astro/*');
    expect(extractCsp(generated)).toBe(csp);
    expect(mergeGeneratedCspIntoHeaders(generated.replace(`  Content-Security-Policy: ${csp}\n`, ''), csp))
      .toBe(generated);
  });

  it('源文件手写 CSP（尤其 unsafe-inline）会被拒绝', () => {
    const withUnsafeInline = SOURCE_HEADERS.replace(
      '  X-Frame-Options: DENY',
      "  X-Frame-Options: DENY\n  Content-Security-Policy: script-src 'self' 'unsafe-inline'"
    );
    expect(() => mergeGeneratedCspIntoHeaders(withUnsafeInline, 'default-src \'self\''))
      .toThrow(/unsafe-inline/);

    const withStrictManualCsp = SOURCE_HEADERS.replace(
      '  X-Frame-Options: DENY',
      "  X-Frame-Options: DENY\n  Content-Security-Policy: script-src 'self'"
    );
    expect(() => mergeGeneratedCspIntoHeaders(withStrictManualCsp, 'default-src \'self\''))
      .toThrow(/手写 CSP/);

    expect(() => mergeGeneratedCspIntoHeaders('# 没有全局块\n', 'default-src \'self\''))
      .toThrow(/全局块/);
  });

  it('校验通过生成结果，并逐项拦住危险组合', () => {
    const csp = buildContentSecurityPolicy(FACTS);
    const validHeaders = mergeGeneratedCspIntoHeaders(SOURCE_HEADERS, csp);
    expect(verifyGeneratedHeaders(validHeaders, FACTS)).toEqual([]);

    const withoutHash = validHeaders.replace(' sha256-script-a', '');
    expect(verifyGeneratedHeaders(withoutHash, FACTS)).toEqual(
      expect.arrayContaining(['script-src 缺少产物内联脚本哈希 sha256-script-a'])
    );

    const unsafeScript = validHeaders.replace(
      "script-src 'self'",
      "script-src 'self' 'unsafe-inline'"
    );
    expect(verifyGeneratedHeaders(unsafeScript, FACTS).join('\n')).toMatch(/script-src 不得包含 'unsafe-inline'/);

    const relaxedStyle = validHeaders.replace("style-src 'self' 'unsafe-inline'", "style-src 'self'");
    expect(verifyGeneratedHeaders(relaxedStyle, FACTS).join('\n')).toMatch(/style-src 必须保留 'unsafe-inline'/);

    const withoutStyleHash = validHeaders.replace(' sha256-style-a', '');
    expect(verifyGeneratedHeaders(withoutStyleHash, FACTS).join('\n')).toMatch(/style-src-elem 缺少产物内联样式哈希/);

    expect(
      verifyGeneratedHeaders(validHeaders, { ...FACTS, inlineEventHandlerCount: 2 }).join('\n')
    ).toMatch(/内联事件处理器/);

    const duplicated = `${validHeaders}\n  Content-Security-Policy: default-src 'self'\n`;
    expect(verifyGeneratedHeaders(duplicated, FACTS).join('\n')).toMatch(/应有且只有 1 行/);
  });

  it('扫描 dist：统计页面、内联脚本/样式与事件处理器数量', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'astro-whono-csp-facts-'));
    try {
      await mkdir(path.join(root, 'blog'), { recursive: true });
      await writeFile(path.join(root, 'index.html'), [
        '<html><head>',
        '<style>:root{--a:1}</style>',
        '<script>window.x = 1;</script>',
        '</head><body><div style="color:red"></div></body></html>'
      ].join('\n'), 'utf8');
      await writeFile(path.join(root, 'blog', 'index.html'), [
        '<html><head><script type="application/json">{"a":1}</script></head>',
        '<body><img src="x" onerror="this.remove()"></body></html>'
      ].join('\n'), 'utf8');
      await writeFile(path.join(root, 'rss.xml'), '<xml/>', 'utf8');

      const facts = collectDistCspFacts(root);

      expect(facts.htmlFileCount).toBe(2);
      expect(facts.inlineScriptCount).toBe(1);
      expect(facts.scriptHashes).toEqual([hashInlineContent('window.x = 1;')]);
      expect(facts.styleElementCount).toBe(1);
      expect(facts.styleHashes).toEqual([hashInlineContent(':root{--a:1}')]);
      expect(facts.styleAttributeCount).toBe(1);
      expect(facts.inlineEventHandlerCount).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('CLI：无 dist 时明确跳过；合法产物生成 dist/_headers 并通过 --check', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'astro-whono-csp-cli-'));
    try {
      const missingDist = path.join(root, 'missing-dist');
      const skip = spawnSync(process.execPath, [SCRIPT_PATH, '--dist', missingDist], { encoding: 'utf8' });
      expect(skip.status).toBe(0);
      expect(skip.stdout).toContain('跳过');

      const distDirectory = path.join(root, 'dist');
      const headersPath = path.join(root, '_headers');
      await mkdir(distDirectory, { recursive: true });
      await writeFile(headersPath, SOURCE_HEADERS, 'utf8');
      await writeFile(
        path.join(distDirectory, 'index.html'),
        '<html><head><style>a{color:red}</style><script>console.log(1)</script></head></html>',
        'utf8'
      );

      const generated = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--dist', distDirectory, '--headers', headersPath],
        { encoding: 'utf8' }
      );
      expect(generated.status, generated.stderr).toBe(0);
      const distHeaders = await readFile(path.join(distDirectory, '_headers'), 'utf8');
      expect(extractCsp(distHeaders)).toContain(`script-src 'self' ${hashInlineContent('console.log(1)')}`);
      expect(extractCsp(distHeaders)).toContain(`style-src-elem 'self' ${hashInlineContent('a{color:red}')}`);

      const checked = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--check', '--dist', distDirectory, '--headers', headersPath],
        { encoding: 'utf8' }
      );
      expect(checked.status, checked.stderr).toBe(0);

      // 产物出现内联事件处理器：strict script-src 会挡掉，必须失败且不落盘。
      await writeFile(
        path.join(distDirectory, 'index.html'),
        '<html><head><script>console.log(1)</script></head><body><img onerror="this.remove()"></body></html>',
        'utf8'
      );
      const rejected = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--dist', distDirectory, '--headers', headersPath],
        { encoding: 'utf8' }
      );
      expect(rejected.status).toBe(1);
      expect(rejected.stderr).toContain('内联事件处理器');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
