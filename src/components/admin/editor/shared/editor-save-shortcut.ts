/**
 * 编辑器快捷键：`Cmd/Ctrl+S` 保存、`Cmd/Ctrl+Enter` 打开发布对话框。
 *
 * 归约函数（`resolveEditorShortcut`）纯、可测；DOM 绑定（`bindEditorShortcuts`）
 * 只负责挂监听与 `preventDefault`，随 effect cleanup 解绑。
 *
 * 已知边界（都在归约里显式处理，避免「输入法里按 Enter 就发布」）：
 * - 组合输入中（`isComposing` / keyCode 229）一律忽略；
 * - `event.defaultPrevented`（别的处理器已经处理）不再抢；
 * - 有任一 `[role="dialog"]` 打开时 `Cmd/Ctrl+Enter` 不叠加弹窗；
 * - `busy` / 未解决的冲突态由调用方在回调里再判一次（归约只做键位判断）。
 */

export type EditorShortcutAction = 'save' | 'publish' | 'none';

export type EditorShortcutEvent = {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  repeat?: boolean;
  defaultPrevented?: boolean;
};

export type EditorShortcutContext = {
  busy?: boolean;
  /** 冲突未解决：保存入口改跳冲突对话框（归约仍返回 save，由调用方路由）。 */
  conflict?: boolean;
  /** 有对话框打开（发布 / 信息 / 图片）时不再用快捷键叠加新对话框。 */
  dialogOpen?: boolean;
  /** 当前集合是否支持发布（bits / about 没有发布能力）。 */
  canPublish?: boolean;
  publishState?: 'draft' | 'published';
};

const hasPrimaryModifier = (event: EditorShortcutEvent): boolean =>
  (event.metaKey === true || event.ctrlKey === true) && event.altKey !== true && event.shiftKey !== true;

export const resolveEditorShortcut = (
  event: EditorShortcutEvent,
  context: EditorShortcutContext = {}
): EditorShortcutAction => {
  if (event.defaultPrevented === true) return 'none';
  if (event.isComposing === true || event.keyCode === 229) return 'none';
  if (!hasPrimaryModifier(event)) return 'none';

  const key = event.key.toLowerCase();

  if (key === 's') {
    if (context.busy === true) return 'none';
    return 'save';
  }

  if (key === 'enter') {
    if (context.busy === true || context.conflict === true) return 'none';
    if (context.dialogOpen === true) return 'none';
    if (context.canPublish !== true) return 'none';
    if (context.publishState !== 'draft') return 'none';
    return 'publish';
  }

  return 'none';
};

/** 事件是否应当被 `preventDefault`（只有真正处理了才拦浏览器默认行为）。 */
export const shouldPreventEditorShortcutDefault = (action: EditorShortcutAction): boolean =>
  action !== 'none';

export type EditorShortcutBinding = {
  documentRoot?: Document;
  resolve: (event: KeyboardEvent) => EditorShortcutAction;
  onAction: (action: Exclude<EditorShortcutAction, 'none'>) => void;
};

/** 绑定 `keydown`；返回的 cleanup 与其它编辑器生命周期一起解绑。 */
export const bindEditorShortcuts = ({
  documentRoot,
  resolve,
  onAction
}: EditorShortcutBinding): (() => void) => {
  const root = documentRoot ?? (typeof document === 'undefined' ? null : document);
  if (!root) return () => {};

  const handleKeydown = (event: KeyboardEvent) => {
    const action = resolve(event);
    if (action === 'none') return;
    event.preventDefault();
    onAction(action);
  };

  root.addEventListener('keydown', handleKeydown);
  return () => {
    root.removeEventListener('keydown', handleKeydown);
  };
};

/** 按钮 `title` 里的快捷提示（纯字符串，供组件复用）。 */
export const getEditorShortcutHint = (action: 'save' | 'publish'): string =>
  action === 'save' ? '（Cmd/Ctrl+S）' : '（Cmd/Ctrl+Enter）';
