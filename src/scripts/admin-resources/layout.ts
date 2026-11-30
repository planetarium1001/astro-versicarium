import type { ResourcesRuntime } from './runtime';

const TREE_WIDTH_KEY = 'astro-whono:resources-tree-width';
const TREE_COLLAPSED_KEY = 'astro-whono:resources-tree-collapsed';
const MIN_TREE_WIDTH = 180;
const MAX_TREE_WIDTH = 560;
const DEFAULT_TREE_WIDTH = 248;

const clampTreeWidth = (value: number): number =>
  Math.min(MAX_TREE_WIDTH, Math.max(MIN_TREE_WIDTH, Math.round(value)));

const applyTreeWidth = (runtime: ResourcesRuntime, value: number): void => {
  runtime.elements.layoutEl.style.setProperty('--resources-tree-width', `${clampTreeWidth(value)}px`);
};

const readStoredTreeWidth = (runtime: ResourcesRuntime): number => {
  const stored = Number.parseInt(runtime.deps.localStorage.getItem(TREE_WIDTH_KEY) ?? '', 10);
  return Number.isFinite(stored) ? clampTreeWidth(stored) : DEFAULT_TREE_WIDTH;
};

const readTreeWidth = (runtime: ResourcesRuntime): number =>
  Number.parseFloat(
    runtime.deps.window.getComputedStyle(runtime.elements.layoutEl).getPropertyValue('--resources-tree-width')
  );

const syncTreeCollapsed = (runtime: ResourcesRuntime, collapsed: boolean): void => {
  const { layoutEl, treeToggleEl, treeToggleLabelEl } = runtime.elements;
  layoutEl.dataset.treeCollapsed = String(collapsed);
  treeToggleEl.setAttribute('aria-expanded', String(!collapsed));
  treeToggleLabelEl.textContent = collapsed ? '展开目录' : '收起目录';
  runtime.deps.localStorage.setItem(TREE_COLLAPSED_KEY, collapsed ? '1' : '0');
};

const syncMainHeight = (runtime: ResourcesRuntime): void => {
  const { mainEl } = runtime.elements;
  const view = runtime.deps.window;
  if (view.innerWidth <= 980) {
    mainEl.style.height = '';
    return;
  }
  const top = mainEl.getBoundingClientRect().top + view.scrollY;
  mainEl.style.height = `${Math.max(420, view.innerHeight - top - 20)}px`;
};

/**
 * 布局：预览区高度自适应视口、目录宽度拖拽/键盘微调/双击复位、目录整体折叠。
 * 返回 teardown，移除 `window` 上的 resize 监听。
 */
export const bindResourcesLayout = (runtime: ResourcesRuntime): (() => void) => {
  const { layoutEl, treeToggleEl, resizerEl } = runtime.elements;
  const view = runtime.deps.window;

  syncMainHeight(runtime);
  view.addEventListener('resize', syncMainHeightHandler);
  function syncMainHeightHandler(): void {
    syncMainHeight(runtime);
  }

  applyTreeWidth(runtime, readStoredTreeWidth(runtime));
  syncTreeCollapsed(runtime, runtime.deps.localStorage.getItem(TREE_COLLAPSED_KEY) === '1');

  treeToggleEl.addEventListener('click', () => {
    syncTreeCollapsed(runtime, layoutEl.dataset.treeCollapsed !== 'true');
  });

  resizerEl.addEventListener('dblclick', () => {
    applyTreeWidth(runtime, DEFAULT_TREE_WIDTH);
    runtime.deps.localStorage.setItem(TREE_WIDTH_KEY, String(DEFAULT_TREE_WIDTH));
  });
  resizerEl.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = clampTreeWidth(readTreeWidth(runtime) + (event.key === 'ArrowRight' ? 16 : -16));
    applyTreeWidth(runtime, next);
    runtime.deps.localStorage.setItem(TREE_WIDTH_KEY, String(next));
  });
  resizerEl.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    resizerEl.setPointerCapture(event.pointerId);
    resizerEl.dataset.dragging = 'true';
    const startX = event.clientX;
    const startWidth = readTreeWidth(runtime) || DEFAULT_TREE_WIDTH;
    const handleMove = (moveEvent: PointerEvent) => {
      applyTreeWidth(runtime, startWidth + moveEvent.clientX - startX);
    };
    const handleUp = () => {
      resizerEl.dataset.dragging = 'false';
      runtime.deps.localStorage.setItem(TREE_WIDTH_KEY, String(Math.round(readTreeWidth(runtime))));
      resizerEl.removeEventListener('pointermove', handleMove);
      resizerEl.removeEventListener('pointerup', handleUp);
      resizerEl.removeEventListener('pointercancel', handleUp);
    };
    resizerEl.addEventListener('pointermove', handleMove);
    resizerEl.addEventListener('pointerup', handleUp);
    resizerEl.addEventListener('pointercancel', handleUp);
  });

  return () => {
    view.removeEventListener('resize', syncMainHeightHandler);
  };
};
