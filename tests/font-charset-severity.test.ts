import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { evaluateCharsetCheck } from '../scripts/font-charset.mjs';

/* check:font-charset 的严重级别契约（PERF-BUILD-02 的诊断面）。

   字符集检查有三类互相独立的问题，都是 error —— 任一类出现都说明「内容 / 字符集 / 字体分片」
   三者不一致，必须重跑 `npm run font:build` 并提交产物：
   1. missing：源文件里出现了 tools/charset-common.txt 还没有的字（改了 content/** 或 src/**）；
   2. stale：tools/charset-common.txt 里有源文件已经不再使用的字；
   3. stamp：tools/charset-common.sha256 与字符集文件不匹配（跑过 font:charset 但没跑 font:subset）。

   本文件锁定「三类都报、文案与数量正确、严重级别不允许降级」，以及戳记算法与
   font:subset 的写入口径一致（sha256 覆盖含结尾换行的整份文件）。 */

const ROOT = process.cwd();
const CHARSET_FILE = 'tools/charset-common.txt';
const STAMP_FILE = 'tools/charset-common.sha256';

const read = (relativePath: string): string => readFileSync(path.join(ROOT, relativePath), 'utf8');

/** 由 committed 文本算「当前源字符集」：默认与 committed 完全一致（无 missing / stale）。 */
const charsOf = (committedText: string): string[] => Array.from(committedText.replace(/\n$/, ''));

const evaluate = (overrides: Partial<{ committedText: string; currentChars: string[]; stamp: string }> = {}) => {
  const committedText = overrides.committedText ?? '正文一\n';
  const stamp = overrides.stamp ?? hashOf(committedText);
  return evaluateCharsetCheck({
    committedText,
    currentChars: overrides.currentChars ?? charsOf(committedText),
    stamp
  });
};

/** 与 font:subset 写戳记的口径一致：sha256(整份文件内容，含结尾换行)。 */
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');

describe('font-charset：严重级别与判定', () => {
  it('字符集与戳记都一致时不报任何问题', () => {
    expect(evaluate()).toEqual([]);
  });

  it('缺字（源里新增、字符集文件没有）是 error，并给出数量与字符', () => {
    const findings = evaluate({
      committedText: '正文一\n',
      currentChars: Array.from('正文一二三')
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.code).toBe('missing');
    expect(findings[0]?.severity).toBe('error');
    expect(findings[0]?.details.join('\n')).toContain('missing characters (2)');
    expect(findings[0]?.details.join('\n')).toContain('二三');
    expect(findings[0]?.fix).toContain('npm run font:build');
  });

  it('多余字（字符集文件有、源里已删）是 error', () => {
    const findings = evaluate({
      committedText: '正文一\n',
      currentChars: Array.from('正文')
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.code).toBe('stale');
    expect(findings[0]?.severity).toBe('error');
    expect(findings[0]?.details.join('\n')).toContain('stale characters (1)');
    expect(findings[0]?.details.join('\n')).toContain('一');
  });

  it('戳记不一致（跑过 font:charset 没跑 font:subset）是 error，并同时给出期望与实际', () => {
    const findings = evaluate({ committedText: '正文一\n', stamp: 'deadbeef' });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.code).toBe('stamp');
    expect(findings[0]?.severity).toBe('error');
    expect(findings[0]?.details.join('\n')).toContain('expected stamp');
    expect(findings[0]?.details.join('\n')).toContain('deadbeef');
    expect(findings[0]?.fix).toContain('npm run font:subset');
  });

  it('三类问题同时存在时全部报出（不再一个错误遮住其它两个）', () => {
    const findings = evaluate({
      committedText: '正文一\n',
      currentChars: Array.from('正文二'),
      stamp: ''
    });

    expect(findings.map((finding) => finding.code)).toEqual(['missing', 'stale', 'stamp']);
    expect(findings.map((finding) => finding.severity)).toEqual(['error', 'error', 'error']);
  });

  it('戳记缺失（undefined/null 读数）同样按不一致处理', () => {
    const findings = evaluate({ stamp: '' });

    expect(findings.map((finding) => finding.code)).toEqual(['stamp']);
    expect(findings[0]?.details.join('\n')).toContain('(missing)');
  });

  it('三类问题的严重级别都是 error：门禁不允许被降级成 warning', () => {
    const findings = evaluate({
      committedText: '正文一\n',
      currentChars: Array.from('正文二'),
      stamp: ''
    });

    expect(findings.length).toBeGreaterThan(0);
    for (const finding of findings) expect(finding.severity).toBe('error');
  });
});

describe('font-charset：与已提交产物的戳记契约', () => {
  it('sha256 覆盖整份字符集文件（含结尾换行）：提交的戳记与文件一致', () => {
    const committedText = read(CHARSET_FILE);
    const committedStamp = read(STAMP_FILE).trim();

    expect(committedText.endsWith('\n'), `${CHARSET_FILE} 应以换行结尾`).toBe(true);
    expect(committedStamp, `${STAMP_FILE} 与 ${CHARSET_FILE} 不一致`).toBe(hashOf(committedText));

    const findings = evaluateCharsetCheck({
      committedText,
      currentChars: charsOf(committedText),
      stamp: committedStamp
    });
    expect(findings).toEqual([]);
  });

  it('戳记若按去掉结尾换行的文本计算就会被判为不一致（口径不能悄悄改）', () => {
    const committedText = read(CHARSET_FILE);
    const trimmedHash = hashOf(committedText.replace(/\n$/, ''));

    const findings = evaluateCharsetCheck({
      committedText,
      currentChars: charsOf(committedText),
      stamp: trimmedHash
    });
    expect(findings.map((finding) => finding.code)).toEqual(['stamp']);
  });
});
