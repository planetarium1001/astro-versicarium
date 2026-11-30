/**
 * 弹窗背景 `inert`：打开信息 / 新建弹窗时，把「面板的每一层父级的兄弟子树」移出无障碍树。
 *
 * 为什么不用「给 `.admin-shell` 加 inert」的一刀切：列表页弹窗挂在页头 slot 里，
 * 编辑页弹窗挂在 `.admin-shell` 内部；一刀切会把面板自己的祖先也置 inert，
 * 面板反而一起失效。逐层取兄弟子树既覆盖背景，又不会碰到面板与其祖先。
 */

const isElementNode = (value: unknown): value is Element =>
  typeof value === 'object'
  && value !== null
  && (value as Node).nodeType === 1;

const INERT_ATTRIBUTE = 'inert';

/** 面板每一层父级下、除「祖先链」之外的兄弟元素。 */
export const collectModalBackgroundTargets = (
  panel: Element | null | undefined
): Element[] => {
  if (!isElementNode(panel)) return [];

  const targets: Element[] = [];
  const seen = new Set<Element>();
  let current: Element | null = panel;

  while (current) {
    const parent: Element | null = current.parentElement;
    if (!parent) break;

    for (const child of Array.from(parent.children)) {
      if (child === current) continue;
      // 防御异常结构（面板被包在兄弟子树里）：绝不能把面板自己或其祖先置 inert。
      if (child.contains(panel)) continue;
      if (seen.has(child)) continue;
      seen.add(child);
      targets.push(child);
    }

    current = parent;
  }

  return targets;
};

/**
 * 绑定背景 inert；返回清理函数（关闭弹窗 / 组件销毁时调用）。
 * 只移除本函数加上去的属性，已有 `inert` 的元素保持原状。
 */
export const bindModalBackgroundInert = (panel: Element | null | undefined): (() => void) => {
  const touched: Element[] = [];

  for (const target of collectModalBackgroundTargets(panel)) {
    if (target.hasAttribute(INERT_ATTRIBUTE)) continue;
    target.setAttribute(INERT_ATTRIBUTE, '');
    touched.push(target);
  }

  return () => {
    for (const target of touched) target.removeAttribute(INERT_ATTRIBUTE);
    touched.length = 0;
  };
};

export const MODAL_BACKGROUND_INERT_ATTRIBUTE = INERT_ATTRIBUTE;
