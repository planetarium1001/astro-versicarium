import { defaultSchema } from 'rehype-sanitize';

const getSchemaAttrs = (tagName) => {
  const attrs = defaultSchema.attributes?.[tagName];
  return Array.isArray(attrs) ? attrs : [];
};

const mergeAttrs = (...lists) => Array.from(new Set(lists.flat()));

/**
 * GitHub 风格 `<p align="center">` 只放行 center/left/right；值域之外的写法在 sanitize
 * 阶段被移除，脚本、事件属性仍由默认 schema 拦掉。
 */
const ALIGN_VALUES = ['center', 'left', 'right'];
const alignAttributeRule = () => ['align', ...ALIGN_VALUES];

/**
 * 默认 schema 把 align 放在 '*' 通配位里且不限值；这里把它从通配位摘掉，
 * 再按标签声明值域。否则 hast-util-sanitize 在“值不在白名单”时回退到通配位，
 * 收紧会失效。
 */
const DEFAULT_GLOBAL_ATTRS = (defaultSchema.attributes?.['*'] ?? []).filter(
  (attr) => attr !== 'align'
);

const extendClassNameAttrs = (attrs, allowedClassNames) => {
  const classNameRules = [];
  const otherAttrs = [];

  attrs.forEach((attr) => {
    if (Array.isArray(attr) && attr[0] === 'className') {
      classNameRules.push(...attr.slice(1));
      return;
    }
    otherAttrs.push(attr);
  });

  return [
    ...otherAttrs,
    ['className', ...classNameRules, ...allowedClassNames]
  ];
};

export const sanitizeSchema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    'cite',
    'figure',
    'figcaption',
    'picture',
    'source',
    'summary',
    'details',
    'dialog',
    'button',
    'svg',
    'path',
    'rect'
  ],
  attributes: {
    ...(defaultSchema.attributes ?? {}),
    '*': [
      ...DEFAULT_GLOBAL_ATTRS,
      'className',
      'class',
      'id',
      'title',
      'role',
      'style',
      'tabIndex',
      'tabindex',
      'aria-label',
      'aria-hidden',
      'aria-live',
      'aria-controls',
      'aria-haspopup',
      'aria-pressed',
      'data-icon',
      'data-lang',
      'data-lines',
      'data-state'
    ],
    a: mergeAttrs(extendClassNameAttrs(getSchemaAttrs('a'), ['friend-card']), ['target', 'rel']),
    h1: mergeAttrs(getSchemaAttrs('h1'), [alignAttributeRule()]),
    h2: mergeAttrs(getSchemaAttrs('h2'), [alignAttributeRule(), 'dataAdminOutlineKey', 'data-admin-outline-key']),
    h3: mergeAttrs(getSchemaAttrs('h3'), [alignAttributeRule(), 'dataAdminOutlineKey', 'data-admin-outline-key']),
    h4: mergeAttrs(getSchemaAttrs('h4'), [alignAttributeRule()]),
    h5: mergeAttrs(getSchemaAttrs('h5'), [alignAttributeRule()]),
    h6: mergeAttrs(getSchemaAttrs('h6'), [alignAttributeRule()]),
    img: mergeAttrs(getSchemaAttrs('img'), ['alt', 'title', 'loading', 'decoding', 'width', 'height']),
    source: mergeAttrs(getSchemaAttrs('source'), ['srcset', 'srcSet', 'type', 'media', 'sizes']),
    ul: [['className', 'gallery', 'cols-2', 'cols-3', 'contains-task-list', 'friend-list']],
    figure: [[
      'className',
      'figure',
      'figure--sm',
      'figure--md',
      'figure--lg',
      'figure--full',
      'figure--left',
      'figure--center',
      'figure--right'
    ]],
    figcaption: [['className', 'figure-caption']],
    // div 的 className 继续由 '*' 通配白名单放行：callout、code-block、about 卡片与
    // :::center 的 md-center 都靠它；一旦给 div 声明 className 值域，插件产出的其它
    // div class 会被整条清空，因此这里只收紧 align 值域。
    div: mergeAttrs(getSchemaAttrs('div'), [
      alignAttributeRule(),
      'dataIcon',
      'dataLang',
      'dataLines',
      'dataAboutContactLinks',
      'data-icon',
      'data-lang',
      'data-lines',
      'data-about-contact-links'
    ]),
    p: mergeAttrs(getSchemaAttrs('p'), [alignAttributeRule(), 'dataIcon', 'data-icon']),
    // GFM 表格的列对齐落在 th/td 的 align 上（prose.css 依赖这些值），同样限制值域。
    th: mergeAttrs(getSchemaAttrs('th'), [alignAttributeRule()]),
    td: mergeAttrs(getSchemaAttrs('td'), [alignAttributeRule()]),
    pre: mergeAttrs(getSchemaAttrs('pre'), ['dataLang', 'dataLines', 'data-lang', 'data-lines']),
    code: [
      ...extendClassNameAttrs(getSchemaAttrs('code'), ['math-inline', 'math-display']),
      'dataLang',
      'data-lang'
    ],
    button: mergeAttrs(getSchemaAttrs('button'), [
      'type',
      'disabled',
      'title',
      'ariaLabel',
      'aria-label',
      'dataAboutCopyText',
      'dataAboutSiteInfoCopy',
      'data-about-copy-text',
      'data-about-site-info-copy',
      'dataState',
      'data-state'
    ]),
    svg: [
      ...getSchemaAttrs('svg'),
      'viewBox',
      'width',
      'height',
      'fill',
      'stroke',
      'strokeWidth',
      'strokeLinecap',
      'strokeLinejoin',
      'ariaHidden'
    ],
    path: [
      ...getSchemaAttrs('path'),
      'd',
      'fill',
      'stroke',
      'strokeWidth',
      'strokeLinecap',
      'strokeLinejoin'
    ],
    rect: [...getSchemaAttrs('rect'), 'x', 'y', 'rx', 'ry', 'width', 'height']
  }
};
