/**
 * HTML 转义：全仓唯一的实现。
 *
 * 三个上下文分开导出，是因为转义字符集不同——把属性用的版本当成文本用会漏掉引号，
 * 反过来则会把文本里的 `'` 变成实体。此前 `bits-search` / `about-contact-links` /
 * `trailing-links` / 编辑器插入面板各有一份替换链，现已全部改为 import 这里。
 *
 * 只做字符串替换，不依赖 DOM，服务端渲染与浏览器脚本共用。
 */

export const normalizeInlineText = (value: string): string =>
  value.trim().replace(/\s+/g, ' ');

/** 文本节点：只转义 `& < >`，引号在文本里没有特殊含义。 */
export const escapeHtmlText = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/** 属性值：文本转义 + 双引号。用双引号包裹的属性只需这一档。 */
export const escapeHtmlAttribute = (value: string): string =>
  escapeHtmlText(value).replace(/"/g, '&quot;');

/** 文本与属性混用：额外转义单引号，覆盖单引号包裹属性的场景。 */
export const escapeHtmlQuoted = (value: string): string =>
  escapeHtmlAttribute(value).replace(/'/g, '&#39;');

/**
 * `<script type="application/json">` 内容：`JSON.stringify` 之后再转义一层 HTML 不变量。
 *
 * `JSON.stringify` 只保证「是合法 JSON」，不保证「放进 script 元素里安全」：
 * - `</script>`（任意大小写、可夹空白）会让解析器提前闭合脚本块，后面的内容变成 HTML；
 * - `<!--` 会让 script data 解析器进入注释转义态，可被用来吞掉真正的收尾标签；
 * - U+2028 / U+2029 在 JSON 里允许裸写，但在内联 JS 上下文里是行终止符；
 * - `&` 虽然不参与 script data 解析，一并转义可避免内容被复制到其它 HTML 上下文时二次解释。
 *
 * 统一改写成 `\uXXXX` 后仍是等价 JSON，消费端 `JSON.parse` 读回来与原文逐字符一致，
 * 所以这是「只加约束、不改语义」的防线。
 */
const HTML_UNSAFE_JSON_RE = /[<>&\u2028\u2029]/g;

const toUnicodeEscape = (char: string): string =>
  `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;

export const escapeInlineJson = (value: unknown): string => {
  // 声明上 JSON.stringify 返回 string，运行时对 undefined / 函数 / symbol 会是 undefined。
  const json = JSON.stringify(value) as string | undefined;
  if (json === undefined) {
    throw new TypeError(
      'escapeInlineJson 只接受可 JSON 序列化的值：内联到 <script type="application/json"> 的内容不能是 undefined。'
    );
  }
  return json.replace(HTML_UNSAFE_JSON_RE, toUnicodeEscape);
};
