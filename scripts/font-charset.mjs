import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectSourceFiles } from './collect-source-files.mjs';
import { CONTENT_ROOT } from '../site.config.mjs';

const ROOT = process.cwd();
const OUTPUT_PATH = path.join(ROOT, 'tools', 'charset-common.txt');
const BASE_CHARSET_PATH = path.join(ROOT, 'tools', 'charset-base.txt');

const ASCII_LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ASCII_DIGITS = '0123456789';
const ASCII_PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
const CJK_PUNCT = '，。！？；：、（）《》〈〉「」『』【】〔〕“”‘’—…·•';
const EXTRA_SPACES = ' \u00A0\u3000';

const EXTRA_CHARS = [
  ASCII_LETTERS,
  ASCII_DIGITS,
  ASCII_PUNCT,
  CJK_PUNCT,
  EXTRA_SPACES
].join('');

const SOURCE_DIRS = [
  { dir: CONTENT_ROOT, exts: ['.md'] },
  { dir: 'src/pages', exts: ['.astro'] },
  { dir: 'src/components', exts: ['.astro'] },
  { dir: 'src/layouts', exts: ['.astro'] },
  // Theme Console 可编辑文案（brandTitle/quote/导航 label/页面标题等）也会用公开字体渲染。
  { dir: 'src/data/settings', exts: ['.json'] }
];

const SOURCE_FILES = ['site.config.mjs'];

const charset = new Set();

const addText = (text) => {
  for (const ch of text) {
    charset.add(ch);
  }
};

const collectFiles = () =>
  collectSourceFiles(ROOT, { dirs: SOURCE_DIRS, files: SOURCE_FILES });


/** 一类失败的固定结构：类别、严重级别、标题、明细行与修复命令。 */
const finding = ({ code, headline, details, fix }) => ({
  code,
  // 三类问题都是 error（不放宽门禁）：任一出现都说明字体资产与内容不一致，
  // 必须重跑 font:build 并提交产物；严重级别写进结构，便于测试锁定「不许降级」。
  severity: 'error',
  headline,
  details: details.filter((line) => line !== null),
  fix
});

/**
 * 字符集 --check 的判定（纯函数）：输入是已读好的 committed 文本、当前字符集与戳记，
 * 输出是结构化 findings。CLI 只负责读盘与打印，判定与文案可被单测直接覆盖。
 * @param {{ committedText: string, currentChars: string[], stamp: string, stampPath?: string }} input
 * @returns {{ code: 'missing' | 'stale' | 'stamp', severity: 'error', headline: string, details: string[], fix: string }[]}
 */
export const evaluateCharsetCheck = ({ committedText, currentChars, stamp, stampPath = 'tools/charset-common.sha256' }) => {
  const findings = [];
  const committedSet = new Set(String(committedText ?? '').replace(/\n$/, ''));
  const currentSet = new Set(currentChars ?? []);

  const missing = [...currentSet].filter((ch) => !committedSet.has(ch));
  if (missing.length > 0) {
    findings.push(
      finding({
        code: 'missing',
        headline: 'Charset is stale / 字符集已过期，字体子集缺少以下字符：',
        details: [`- missing characters (${missing.length}): ${missing.join('')}`],
        fix: '- fix: run `npm run font:build` and commit the regenerated fonts.'
      })
    );
  }

  const stale = [...committedSet].filter((ch) => !currentSet.has(ch));
  if (stale.length > 0) {
    findings.push(
      finding({
        code: 'stale',
        headline: 'Charset has stale characters / 字符集含已不再使用的字符：',
        details: [`- stale characters (${stale.length}): ${stale.join('')}`],
        fix: '- fix: run `npm run font:build` and commit the regenerated fonts.'
      })
    );
  }

  const committedHash = createHash('sha256').update(String(committedText ?? '')).digest('hex');
  if (stamp !== committedHash) {
    findings.push(
      finding({
        code: 'stamp',
        headline: 'Font subsets are stale / 字体子集未随字符集重生成：',
        details: [
          `- expected stamp (${stampPath}): ${committedHash}`,
          `- actual stamp: ${stamp || '(missing)'}`
        ],
        fix: '- fix: run `npm run font:subset` (or `npm run font:build`) and commit the regenerated fonts.'
      })
    );
  }

  return findings;
};

const isEntryPoint = () => {
  const entry = process.argv[1];
  return Boolean(entry) && path.resolve(entry) === fileURLToPath(import.meta.url);
};

const main = async () => {
  try {
    const baseText = await fs.readFile(BASE_CHARSET_PATH, 'utf8');
    addText(baseText);
  } catch (_) {
    // 基准字符集文件可缺省。
  }

  const files = await collectFiles();
  for (const filePath of files) {
    const text = await fs.readFile(filePath, 'utf8');
    addText(text);
  }

  addText(EXTRA_CHARS);

  const sorted = Array.from(charset).sort((a, b) => a.codePointAt(0) - b.codePointAt(0));

  if (process.argv.includes('--check')) {
    let committed;
    try {
      committed = await fs.readFile(OUTPUT_PATH, 'utf8');
    } catch (_) {
      console.error('[check:font-charset] Missing charset file / 缺少字符集文件');
      console.error(`- expected path: ${OUTPUT_PATH}`);
      console.error('- fix: run `npm run font:build`');
      process.exit(1);
    }

    // stamp 由 font:subset 成功后写入，用于发现「跑了 font:charset 却没跑 font:subset」的过期状态。
    const stampPath = path.join(path.dirname(OUTPUT_PATH), 'charset-common.sha256');
    let stamp = '';
    try {
      stamp = (await fs.readFile(stampPath, 'utf8')).trim();
    } catch (_) {
      // stamp 缺失由 evaluateCharsetCheck 的戳记分支处理。
    }

    const findings = evaluateCharsetCheck({ committedText: committed, currentChars: sorted, stamp, stampPath });
    if (findings.length > 0) {
      for (const finding of findings) {
        console.error(`[check:font-charset] ${finding.headline}`);
        for (const detail of finding.details) console.error(detail);
        console.error(finding.fix);
      }
      process.exit(1);
    }

    console.log(`charset up to date: ${OUTPUT_PATH}`);
    return;
  }

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, `${sorted.join('')}\n`, 'utf8');

  console.log(`charset generated: ${OUTPUT_PATH}`);
  console.log(`characters: ${sorted.length}`);
};

if (isEntryPoint()) await main();
