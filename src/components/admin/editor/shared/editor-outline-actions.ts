import type { EditorScrollSyncController } from './editor-scroll-sync';
import { EDITOR_OUTLINE_TARGET_SCROLL_OFFSET_RATIO } from './editor-shell-helpers';
import type {
  MarkdownOutlineItem,
  MarkdownOutlineJumpCommand
} from '../markdown/editor-outline-helpers';

export type EditorScrollControllerLike = Pick<
  EditorScrollSyncController,
  'cancelQueued' | 'setLastSource' | 'markElementScrolling' | 'setGuarded' | 'releaseGuard'
>;

export type EditorOutlineActionsOptions = {
  getBodyScrollElement: () => HTMLElement | null;
  getEffectiveViewMode: () => string;
  controller: EditorScrollControllerLike;
  setOutlineJumpCommand: (command: MarkdownOutlineJumpCommand | null) => void;
  /** Blog：在 both 模式下同时把预览滚到锚点。 */
  scrollPreviewToOutlineTarget?: (outlineKey: string) => boolean;
};

export type EditorOutlineActions = {
  scrollBodyToOutlineTarget: (item: MarkdownOutlineItem) => boolean;
  handleBodyOutlineJump: (element: HTMLElement) => void;
  handleOutlineHeadingSelect: (item: MarkdownOutlineItem) => void;
};

/**
 * 三个编辑器工作区的目录跳转逻辑：正文锚点滚动命令 + both 模式下预览联动。
 * 抽成纯 `.ts` 后每个工作区只剩一次装配与模板传参。
 */
export const createEditorOutlineActions = (
  options: EditorOutlineActionsOptions
): EditorOutlineActions => {
  let outlineJumpCommandId = 0;

  const scrollBodyToOutlineTarget = (item: MarkdownOutlineItem): boolean => {
    if (!options.getBodyScrollElement()) return false;
    outlineJumpCommandId += 1;
    options.setOutlineJumpCommand({
      id: outlineJumpCommandId,
      item,
      targetOffsetRatio: EDITOR_OUTLINE_TARGET_SCROLL_OFFSET_RATIO
    });
    return true;
  };

  const handleBodyOutlineJump = (element: HTMLElement): void => {
    options.controller.markElementScrolling(element);
  };

  const handleOutlineHeadingSelect = (item: MarkdownOutlineItem): void => {
    const effectiveViewMode = options.getEffectiveViewMode();
    const shouldScrollBody = effectiveViewMode !== 'preview';
    const shouldScrollPreview = Boolean(options.scrollPreviewToOutlineTarget) && effectiveViewMode !== 'edit';
    let bodyScrolled = false;
    let previewScrolled = false;

    options.controller.cancelQueued();
    if (shouldScrollPreview) options.controller.setGuarded(true);

    try {
      if (shouldScrollPreview) {
        previewScrolled = options.scrollPreviewToOutlineTarget?.(item.key) ?? false;
      }
      if (shouldScrollBody) {
        bodyScrolled = scrollBodyToOutlineTarget(item);
      }
    } finally {
      options.controller.releaseGuard(2);
    }

    if (bodyScrolled) {
      options.controller.setLastSource('body');
      return;
    }
    if (previewScrolled) options.controller.setLastSource('preview');
  };

  return { scrollBodyToOutlineTarget, handleBodyOutlineJump, handleOutlineHeadingSelect };
};
