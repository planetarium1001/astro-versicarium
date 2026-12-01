import { visit } from 'unist-util-visit';

/** 正式居中写法：`:::center` 容器指令。 */
export const MARKDOWN_CENTER_DIRECTIVE_NAME = 'center';

/** 公开端与编辑器预览共用的容器类名，样式见 src/styles/components/prose.css。 */
export const MARKDOWN_CENTER_CLASS_NAME = 'md-center';

/** 空块的可见空态标记：块里没有内容时仍然给出可读提示，而不是渲染一个空 div。 */
export const MARKDOWN_CENTER_EMPTY_CLASS_NAME = 'md-center--empty';

export const MARKDOWN_CENTER_EMPTY_HINT =
  ':::center 块没有内容，请把要居中的文字、图片或列表写在 ::: 之间。';

const isEmptyText = (node) => node?.type === 'text' && !String(node.value ?? '').trim();

const isEmptyParagraph = (node) => {
  if (node?.type !== 'paragraph') return false;
  const children = Array.isArray(node.children) ? node.children : [];
  return children.length === 0 || children.every(isEmptyText);
};

const isCenterContentEmpty = (children) => {
  if (!Array.isArray(children) || children.length === 0) return true;
  return children.every((child) => isEmptyParagraph(child) || isEmptyText(child));
};

const createEmptyHintNode = () => ({
  type: 'paragraph',
  data: {
    hName: 'p',
    hProperties: { className: ['md-center__hint'] }
  },
  children: [{ type: 'text', value: MARKDOWN_CENTER_EMPTY_HINT }]
});

/**
 * 把 `:::center` 容器指令渲染成 `<div class="md-center">`：children 原样交给
 * mdast→hast，因此块内 Markdown（强调、链接、图片、列表、代码块）按正常规则解析。
 * 空块不渲染空 div，改写为带空态类名的可读提示，并给编辑器预览/构建日志留一条 warning。
 */
export default function remarkCenterDirective() {
  return (tree, file) => {
    visit(tree, 'containerDirective', (node) => {
      if (node?.name !== MARKDOWN_CENTER_DIRECTIVE_NAME) return;

      const empty = isCenterContentEmpty(node.children);
      node.data = {
        ...(node.data || {}),
        hName: 'div',
        hProperties: {
          ...(node.data?.hProperties || {}),
          className: [
            MARKDOWN_CENTER_CLASS_NAME,
            ...(empty ? [MARKDOWN_CENTER_EMPTY_CLASS_NAME] : [])
          ]
        }
      };

      if (!empty) return;

      node.children = [createEmptyHintNode()];
      if (typeof file?.message === 'function') {
        file.message(MARKDOWN_CENTER_EMPTY_HINT, node, 'remark-center-directive:empty');
      }
    });
  };
}
