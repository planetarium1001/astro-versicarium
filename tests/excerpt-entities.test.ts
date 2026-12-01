import { describe, expect, it } from 'vitest';
import { cleanMarkdownToText, deriveMarkdownText } from '../src/utils/excerpt';

describe('摘要实体清洗', () => {
  it('命名空白实体转成空格并合并', () => {
    expect(cleanMarkdownToText('&emsp;&emsp;正文开始')).toBe('正文开始');
    expect(cleanMarkdownToText('前&ensp;中&thinsp;后')).toBe('前 中 后');
    expect(cleanMarkdownToText('前&nbsp;后')).toBe('前 后');
    expect(cleanMarkdownToText('&nbsp;&nbsp;&nbsp;')).toBe('');
  });

  it('数字空白实体等价于空白', () => {
    expect(cleanMarkdownToText('&#160;&#160;正文')).toBe('正文');
    expect(cleanMarkdownToText('前&#x2003;后')).toBe('前 后');
    expect(cleanMarkdownToText('前&#8194;后')).toBe('前 后');
  });

  it('零宽字符被删除，不留在正文中间', () => {
    expect(cleanMarkdownToText('前&#x200b;后')).toBe('前后');
    expect(cleanMarkdownToText('前&#8203;后')).toBe('前后');
    expect(cleanMarkdownToText('前&zwnj;后&zwj;再')).toBe('前后再');
    expect(cleanMarkdownToText('前&shy;后')).toBe('前后');
    expect(cleanMarkdownToText('\ufeff正文\u200b')).toBe('正文');
  });

  it('命名文本实体解码成字符', () => {
    expect(cleanMarkdownToText('A &amp; B')).toBe('A & B');
    expect(cleanMarkdownToText('1 &lt; 2 且 2 &gt; 1')).toBe('1 < 2 且 2 > 1');
    expect(cleanMarkdownToText('&quot;引号&quot;与&#39;单引号&#39;')).toBe(`"引号"与'单引号'`);
    expect(cleanMarkdownToText('A&mdash;B&hellip;C&middot;D')).toBe('A—B…C·D');
    // 单独成词的间隔号是有意义的分隔符，不能被「纯标点片段」规则吞掉。
    expect(cleanMarkdownToText('©2026 · 版本 0.2.6')).toBe('©2026 · 版本 0.2.6');
    expect(cleanMarkdownToText('甲 • 乙')).toBe('甲 • 乙');
    expect(cleanMarkdownToText('&copy; 2026 &reg; &trade;')).toBe('© 2026 ® ™');
  });

  it('去标签前后都解码：双写实体与标签内空白都被还原', () => {
    expect(cleanMarkdownToText('<p>&emsp;</p><p>正文</p>')).toBe('正文');
    // &amp;emsp; 是实体写了两层，前后各解一次才回到空白
    expect(cleanMarkdownToText('&amp;emsp;正文')).toBe('正文');
    // 标签已剥离后的实体同样解码
    expect(cleanMarkdownToText('<p>前&nbsp;后</p>')).toBe('前 后');
  });

  it('非法数字实体原样保留，不抛异常', () => {
    expect(cleanMarkdownToText('&#x110000;越界')).toBe('&#x110000;越界');
    expect(cleanMarkdownToText('&#0;零')).toBe('&#0;零');
    expect(cleanMarkdownToText('&unknown;实体')).toBe('&unknown;实体');
  });

  it('合并空白后丢弃只剩标点的片段', () => {
    expect(cleanMarkdownToText('<p>&emsp;</p><p>正文</p><p>&nbsp;—&nbsp;</p>')).toBe('正文');
    expect(cleanMarkdownToText('—— &nbsp; 正文 。 ')).toBe('正文');
    expect(cleanMarkdownToText('&nbsp;&nbsp;……&nbsp;&nbsp;')).toBe('');
    expect(cleanMarkdownToText('正文 — 续写')).toBe('正文 续写');
  });

  it('贴在正文上的标点不会被当成占位片段丢掉', () => {
    expect(cleanMarkdownToText('正文。')).toBe('正文。');
    expect(cleanMarkdownToText('列表：`a`、`b`。')).toBe('列表：a、b。');
    expect(cleanMarkdownToText('版本 0.2.6（2026-12）。')).toBe('版本 0.2.6（2026-12）。');
  });
});

describe('摘要派生与纯文本同源', () => {
  it('plainText 与 excerptText 走同一套实体清洗', () => {
    const derived = deriveMarkdownText(
      ['## 标题&emsp;', '', '10-20 凌晨 05:13，&nbsp;`7b8437f` 改仓库名。'].join('\n')
    );

    expect(derived.plainText).toBe('标题 10-20 凌晨 05:13， 7b8437f 改仓库名。');
    expect(derived.excerptText).toBe(derived.plainText);
    expect(derived.plainText).not.toContain('&emsp;');
    expect(derived.plainText).not.toContain('&nbsp;');
  });

  it('more 分隔前后的摘要都不含实体与占位片段', () => {
    const derived = deriveMarkdownText(
      [
        '&emsp;&emsp;摘要段落。',
        '',
        '<!-- more -->',
        '',
        '<p>&nbsp;</p>',
        '',
        '正文里的 &amp; 与 &lt;tag&gt;。'
      ].join('\n')
    );

    expect(derived.excerptText).toBe('摘要段落。');
    expect(derived.plainText).toBe('摘要段落。 正文里的 & 与 <tag>。');
    expect(derived.plainText).not.toContain('&amp;');
    expect(derived.plainText).not.toContain('&nbsp;');
  });

  it('表格、图片、容器指令与实体混合时只留下人类可读文字', () => {
    const derived = deriveMarkdownText(
      [
        ':::center',
        '',
        '![封面](/images/demo/cover.webp)',
        '',
        '&emsp;居中的正文。',
        '',
        ':::',
        '',
        '| 列 | 值 |',
        '| --- | --- |',
        '| a | b |',
        '',
        '<p align="center">原始 HTML 正文</p>'
      ].join('\n')
    );

    expect(derived.plainText).toBe('居中的正文。 原始 HTML 正文');
    expect(derived.excerptText).toBe(derived.plainText);
  });
});
