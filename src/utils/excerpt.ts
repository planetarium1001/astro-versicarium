const MORE_REGEX = /<!--\s*more\s*-->/i;

type DerivedMarkdownText = {
  plainText: string;
  excerptText: string;
};

/**
 * 命名实体只收录正文里会出现的排版、空白与符号子集。未收录的实体保持原样，
 * 避免把作者真的想显示的 `&foo;` 悄悄吃掉。
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  hairsp: '\u200a',
  numsp: '\u2007',
  puncsp: '\u2008',
  mediumsp: '\u205f',
  zwnj: '\u200c',
  zwj: '\u200d',
  lrm: '\u200e',
  rlm: '\u200f',
  shy: '\u00ad',
  ndash: '–',
  mdash: '—',
  horbar: '―',
  hellip: '…',
  middot: '·',
  bull: '•',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  sbquo: '‚',
  bdquo: '„',
  laquo: '«',
  raquo: '»',
  dagger: '†',
  Dagger: '‡',
  permil: '‰',
  prime: '′',
  Prime: '″',
  times: '×',
  divide: '÷',
  plusmn: '±',
  minus: '−',
  deg: '°',
  micro: 'µ',
  para: '¶',
  sect: '§',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  sup1: '¹',
  sup2: '²',
  sup3: '³',
  iexcl: '¡',
  iquest: '¿',
  ordm: 'º',
  ordf: 'ª'
};

/** 标签剥离前只还原这些实体：它们只会产生空白或不可见字符，不会拼出新的“标签”。 */
const INVISIBLE_ENTITIES: Record<string, string> = {
  nbsp: '\u00a0',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  hairsp: '\u200a',
  numsp: '\u2007',
  puncsp: '\u2008',
  mediumsp: '\u205f',
  zwnj: '\u200c',
  zwj: '\u200d',
  lrm: '\u200e',
  rlm: '\u200f',
  shy: '\u00ad'
};

const NUMERIC_ENTITY_REGEX = /&#(?:([0-9]+)|[xX]([0-9a-fA-F]+));/g;
const NAMED_ENTITY_REGEX = /&([A-Za-z][A-Za-z0-9]*);/g;

/**
 * 零宽与不可见格式字符（`&#x200b;`、零宽连接符、BOM、软连字符等）直接删掉。
 * 摘要是纯文本，不承担 emoji ZWJ 组合这类富文本语义，删干净比留下不可见字符有用。
 */
const ZERO_WIDTH_CHAR_PATTERN = /[\u00ad\u180e\u200b-\u200f\u2060-\u2064\ufeff]/;
const ZERO_WIDTH_CHAR_REGEX = new RegExp(ZERO_WIDTH_CHAR_PATTERN.source, 'g');

/** 只剩标点的碎片（单独成段的 `—`、`……`、`&nbsp;。`）不进入摘要。 */
const PUNCTUATION_ONLY_FRAGMENT_REGEX = /^[\p{P}]+$/u;
/** 这些符号单独出现时仍有语义（`A & B`、`50%`），不能当占位碎片丢掉。 */
const MEANINGFUL_SYMBOL_PATTERN = /[&@#$%+*=/\\|<>~^`·•]/;

const parseNumericCodePoint = (decimal?: string, hex?: string): number | null => {
  const value = decimal ?? hex;
  if (!value) return null;
  const codePoint = Number.parseInt(value, decimal ? 10 : 16);
  if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return null;
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return null;
  return codePoint;
};

const isWhitespaceOrZeroWidth = (codePoint: number): boolean => {
  const char = String.fromCodePoint(codePoint);
  if (/\s/u.test(char)) return true;
  return ZERO_WIDTH_CHAR_PATTERN.test(char);
};

const decodeNumericEntities = (
  text: string,
  accept: (codePoint: number) => boolean = () => true
): string =>
  text.replace(NUMERIC_ENTITY_REGEX, (match, decimal, hex) => {
    const codePoint = parseNumericCodePoint(decimal, hex);
    if (codePoint === null || !accept(codePoint)) return match;
    return String.fromCodePoint(codePoint);
  });

const decodeNamedEntities = (
  text: string,
  entities: Record<string, string>
): string =>
  text.replace(NAMED_ENTITY_REGEX, (match, name) => entities[name] ?? match);

/**
 * 去标签前：只还原空白/零宽实体，让 `&emsp;`、`&#160;` 这类占位在标签剥离时
 * 已经是真正的空白。文本实体留到后面，避免 `&lt;` 先变成 `<` 后被标签正则吞掉相邻文字。
 */
const decodeInvisibleEntities = (text: string): string =>
  decodeNamedEntities(decodeNumericEntities(text, isWhitespaceOrZeroWidth), INVISIBLE_ENTITIES);

/** 去标签后：命名与数字实体全部还原；跑两遍以消化 `&amp;nbsp;` 这类双层写法。 */
const decodeTextEntities = (text: string): string =>
  decodeNamedEntities(decodeNumericEntities(text), NAMED_ENTITIES);

function splitMore(md: string): string {
  if (!md) return '';
  const match = md.match(MORE_REGEX);
  if (!match) return md;
  const index = match.index ?? -1;
  return index >= 0 ? md.slice(0, index) : md;
}

const isPlaceholderFragment = (fragment: string): boolean =>
  PUNCTUATION_ONLY_FRAGMENT_REGEX.test(fragment) && !MEANINGFUL_SYMBOL_PATTERN.test(fragment);

const dropPlaceholderFragments = (text: string): string =>
  text
    .split(' ')
    .filter((fragment) => fragment.length > 0 && !isPlaceholderFragment(fragment))
    .join(' ');

export function cleanMarkdownToText(md: string): string {
  if (!md) return '';
  let text = md;

  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/~~~[\s\S]*?~~~/g, ' ');
  text = text.replace(/!\[[^\]]*]\([^)]+\)/g, ' ');
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  // 内联代码保留文字：提交号、命令、路径常出现在摘要句首，直接删掉会留下断句。
  text = text.replace(/`([^`]*)`/g, '$1');

  // 表格整行丢弃：摘要里保留竖线与分隔行只会变成噪声。
  text = text.replace(/^\s*\|.*$/gm, ' ');
  text = text.replace(/^\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+$/gm, ' ');

  // 容器指令（提示块、居中块、关于页指令）整行丢弃，正文另起。
  text = text.replace(/^\s*:::{0,1}[\w-]*(?:\[[^\]]*\])?.*$/gm, ' ');

  text = text.replace(/^\s*#{1,6}\s+/gm, '');
  text = text.replace(/^\s*>\s?/gm, '');
  text = text.replace(/^\s*[-*+]\s+/gm, '');
  text = text.replace(/^\s*\d+[\.\)]\s+/gm, '');

  // 强调标记去掉，保留文字。
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, '$1$2');

  text = decodeInvisibleEntities(text);
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeTextEntities(decodeTextEntities(text));

  text = text.replace(ZERO_WIDTH_CHAR_REGEX, '');
  text = text.replace(/\r?\n+/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  return dropPlaceholderFragments(text);
}

export function truncateText(text: string, maxChars = 120): string {
  if (!text) return '';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars))}…`;
}

/** 空格回退的下限：回退后至少要保留这么多字符，否则切在词中间。 */
const WORD_BOUNDARY_KEEP_RATIO = 0.7;

const SENTENCE_END_PATTERN = /[。！？；…!?;]/;

/** 句子边界回退的下限：标点太靠前就不回退。 */
const SENTENCE_BOUNDARY_KEEP_RATIO = 0.6;

/**
 * 摘要截断：优先收在句末标点之后，其次回退到最后一个空白，最后按上限切片并补省略号。
 */
export function truncateTextAtWord(text: string, maxChars: number): string {
  if (!text || text.length <= maxChars) return text;
  const clipped = text.slice(0, Math.max(0, maxChars));
  for (let index = clipped.length - 1; index >= 0; index -= 1) {
    if (index + 1 < clipped.length * SENTENCE_BOUNDARY_KEEP_RATIO) break;
    if (SENTENCE_END_PATTERN.test(clipped[index] ?? '')) return clipped.slice(0, index + 1);
  }
  const lastSpace = Math.max(clipped.lastIndexOf(' '), clipped.lastIndexOf('\n'));
  if (lastSpace >= 0 && lastSpace + 1 >= clipped.length * WORD_BOUNDARY_KEEP_RATIO) {
    return `${clipped.slice(0, lastSpace).trimEnd()}…`;
  }
  return `${clipped}…`;
}

export function deriveMarkdownText(md: string): DerivedMarkdownText {
  if (!md) {
    return {
      plainText: '',
      excerptText: ''
    };
  }

  const excerptMarkdown = splitMore(md);
  const plainText = cleanMarkdownToText(md);

  return {
    plainText,
    excerptText: excerptMarkdown === md ? plainText : cleanMarkdownToText(excerptMarkdown)
  };
}
