import { describe, expect, it, vi } from 'vitest';
import {
  bindEditorShortcuts,
  getEditorShortcutHint,
  resolveEditorShortcut,
  shouldPreventEditorShortcutDefault,
  type EditorShortcutEvent
} from '../src/components/admin/editor/shared/editor-save-shortcut';

const keyEvent = (overrides: Partial<EditorShortcutEvent> = {}): EditorShortcutEvent => ({
  key: 's',
  metaKey: true,
  ...overrides
});

describe('Cmd/Ctrl+S 保存', () => {
  it('Meta 与 Ctrl 都算主修饰键', () => {
    expect(resolveEditorShortcut(keyEvent())).toBe('save');
    expect(resolveEditorShortcut(keyEvent({ metaKey: false, ctrlKey: true }))).toBe('save');
    expect(resolveEditorShortcut(keyEvent({ key: 'S' }))).toBe('save');
  });

  it('没有主修饰键 / 带 Alt / 带 Shift 时不动', () => {
    expect(resolveEditorShortcut(keyEvent({ metaKey: false }))).toBe('none');
    expect(resolveEditorShortcut(keyEvent({ altKey: true }))).toBe('none');
    expect(resolveEditorShortcut(keyEvent({ shiftKey: true }))).toBe('none');
  });

  it('busy 时忽略', () => {
    expect(resolveEditorShortcut(keyEvent(), { busy: true })).toBe('none');
  });

  it('其它键不处理', () => {
    expect(resolveEditorShortcut(keyEvent({ key: 'k' }))).toBe('none');
  });
});

describe('输入法与组合态', () => {
  it('组合输入中（isComposing / keyCode 229）一律忽略', () => {
    expect(resolveEditorShortcut(keyEvent({ isComposing: true }))).toBe('none');
    expect(resolveEditorShortcut(keyEvent({ keyCode: 229 }))).toBe('none');
    expect(resolveEditorShortcut(keyEvent({ key: 'Enter', isComposing: true }))).toBe('none');
  });

  it('已被别的处理器 preventDefault 时不再抢', () => {
    expect(resolveEditorShortcut(keyEvent({ defaultPrevented: true }))).toBe('none');
  });
});

describe('Cmd/Ctrl+Enter 打开发布对话框', () => {
  const enter = (overrides: Partial<EditorShortcutEvent> = {}) =>
    keyEvent({ key: 'Enter', ...overrides });

  it('草稿且可发布时打开发布对话框', () => {
    expect(resolveEditorShortcut(enter(), { canPublish: true, publishState: 'draft' })).toBe('publish');
  });

  it('已发布 / 无发布能力时无动作', () => {
    expect(resolveEditorShortcut(enter(), { canPublish: true, publishState: 'published' })).toBe('none');
    expect(resolveEditorShortcut(enter(), { canPublish: false, publishState: 'draft' })).toBe('none');
  });

  it('有对话框打开时不叠加弹窗（信息弹窗里按 Cmd+Enter 不会发布）', () => {
    expect(
      resolveEditorShortcut(enter(), { canPublish: true, publishState: 'draft', dialogOpen: true })
    ).toBe('none');
  });

  it('busy / 冲突未解决时无动作', () => {
    expect(resolveEditorShortcut(enter(), { canPublish: true, publishState: 'draft', busy: true }))
      .toBe('none');
    expect(resolveEditorShortcut(enter(), { canPublish: true, publishState: 'draft', conflict: true }))
      .toBe('none');
  });
});

describe('preventDefault 只在真正处理时执行', () => {
  it('save / publish 拦默认，none 不拦', () => {
    expect(shouldPreventEditorShortcutDefault('save')).toBe(true);
    expect(shouldPreventEditorShortcutDefault('publish')).toBe(true);
    expect(shouldPreventEditorShortcutDefault('none')).toBe(false);
  });

  it('title 提示文案', () => {
    expect(getEditorShortcutHint('save')).toBe('（Cmd/Ctrl+S）');
    expect(getEditorShortcutHint('publish')).toBe('（Cmd/Ctrl+Enter）');
  });
});

describe('DOM 绑定', () => {
  const createRoot = () => {
    const listeners = new Map<string, EventListener>();
    return {
      listeners,
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        listeners.set(type, listener);
      }),
      removeEventListener: vi.fn((type: string) => {
        listeners.delete(type);
      })
    } as unknown as Document & { listeners: Map<string, EventListener> };
  };

  it('Cmd+S 触发一次 onSave 并 preventDefault，cleanup 后解绑', () => {
    const documentRoot = createRoot();
    const onAction = vi.fn();
    const cleanup = bindEditorShortcuts({
      documentRoot,
      resolve: (event) => resolveEditorShortcut(event),
      onAction
    });

    const preventDefault = vi.fn();
    documentRoot.listeners.get('keydown')?.({ key: 's', metaKey: true, preventDefault } as unknown as KeyboardEvent);

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith('save');
    expect(preventDefault).toHaveBeenCalledTimes(1);

    cleanup();
    expect(documentRoot.listeners.has('keydown')).toBe(false);
  });

  it('未匹配的按键不调回调、不拦默认', () => {
    const documentRoot = createRoot();
    const onAction = vi.fn();
    bindEditorShortcuts({
      documentRoot,
      resolve: (event) => resolveEditorShortcut(event),
      onAction
    });

    const preventDefault = vi.fn();
    documentRoot.listeners.get('keydown')?.({ key: 'k', metaKey: true, preventDefault } as unknown as KeyboardEvent);
    expect(onAction).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
