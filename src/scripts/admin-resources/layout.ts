import type { ResourcesRuntime } from './runtime';

const TREE_WIDTH_KEY = 'astro-whono:resources-tree-width';
const TREE_COLLAPSED_KEY = 'astro-whono:resources-tree-collapsed';
const NARROW_QUERY = '(max-width: 900px)';
const MIN_TREE_WIDTH = 180;
const MAX_TREE_WIDTH = 560;
const DEFAULT_TREE_WIDTH = 248;
const KEYBOARD_STEP = 16;

const clampTreeWidth = (value: number): number =>
  Math.min(MAX_TREE_WIDTH, Math.max(MIN_TREE_WIDTH, Math.round(value)));

const readStoredTreeWidth = (runtime: ResourcesRuntime): number | null => {
  const raw = runtime.deps.localStorage.getItem(TREE_WIDTH_KEY);
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? clampTreeWidth(parsed) : null;
};

const readStoredCollapsed = (runtime: ResourcesRuntime): boolean | null => {
  const raw = runtime.deps.localStorage.getItem(TREE_COLLAPSED_KEY);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return null;
};

const isNarrowViewport = (runtime: ResourcesRuntime): boolean => {
  const { matchMedia } = runtime.deps.window;
  return typeof matchMedia === 'function' ? matchMedia(NARROW_QUERY).matches : false;
};

const applyTreeWidth = (runtime: ResourcesRuntime, width: number): void => {
  const next = clampTreeWidth(width);
  runtime.elements.layoutEl.style.setProperty('--resources-tree-width', `${next}px`);
  runtime.elements.resizerEl.setAttribute('aria-valuenow', String(next));
  runtime.elements.resizerEl.dataset.width = String(next);
};

/** 目录折叠是「布局状态」：宽屏默认展开、窄屏默认收起；用户手动切换后记住偏好。 */
const applyTreeCollapsed = (runtime: ResourcesRuntime, collapsed: boolean): void => {
  const { layoutEl, treeToggleEl, treeToggleLabelEl } = runtime.elements;
  layoutEl.dataset.treeCollapsed = String(collapsed);
  treeToggleEl.setAttribute('aria-expanded', String(!collapsed));
  treeToggleLabelEl.textContent = collapsed ? '展开目录' : '目录';
  // 折叠按钮的文案就是它的可访问名（按钮里没有别的文本，图标 aria-hidden）。
  treeToggleEl.setAttribute('aria-label', collapsed ? '展开资源目录' : '收起资源目录');
};

export const bindResourcesLayout = (runtime: ResourcesRuntime): (() => void) => {
  const { elements } = runtime;
  const view = runtime.deps.window;
  const resizerEl = elements.resizerEl;

  const storedWidth = readStoredTreeWidth(runtime);
  applyTreeWidth(runtime, storedWidth ?? DEFAULT_TREE_WIDTH);

  const storedCollapsed = readStoredCollapsed(runtime);
  const hasExplicitCollapsedPref = storedCollapsed !== null;
  applyTreeCollapsed(runtime, storedCollapsed ?? isNarrowViewport(runtime));

  elements.treeToggleEl.addEventListener('click', () => {
    const next = elements.layoutEl.dataset.treeCollapsed !== 'true';
    applyTreeCollapsed(runtime, next);
    runtime.deps.localStorage.setItem(TREE_COLLAPSED_KEY, String(next));
  });

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    resizerEl.setPointerCapture(event.pointerId);
    resizerEl.dataset.dragging = 'true';
    const startX = event.clientX;
    const startWidth = Number.parseInt(resizerEl.dataset.width ?? '', 10) || DEFAULT_TREE_WIDTH;

    const onPointerMove = (moveEvent: PointerEvent) => {
      applyTreeWidth(runtime, startWidth + moveEvent.clientX - startX);
    };
    const onPointerUp = (upEvent: PointerEvent) => {
      resizerEl.dataset.dragging = 'false';
      runtime.deps.localStorage.setItem(TREE_WIDTH_KEY, String(resizerEl.dataset.width ?? DEFAULT_TREE_WIDTH));
      resizerEl.releasePointerCapture(upEvent.pointerId);
      resizerEl.removeEventListener('pointermove', onPointerMove);
      resizerEl.removeEventListener('pointerup', onPointerUp);
      resizerEl.removeEventListener('pointercancel', onPointerUp);
    };
    resizerEl.addEventListener('pointermove', onPointerMove);
    resizerEl.addEventListener('pointerup', onPointerUp);
    resizerEl.addEventListener('pointercancel', onPointerUp);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const current = Number.parseInt(resizerEl.dataset.width ?? '', 10) || DEFAULT_TREE_WIDTH;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? KEYBOARD_STEP : -KEYBOARD_STEP;
      applyTreeWidth(runtime, current + delta);
      runtime.deps.localStorage.setItem(TREE_WIDTH_KEY, String(resizerEl.dataset.width ?? DEFAULT_TREE_WIDTH));
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      applyTreeWidth(runtime, event.key === 'Home' ? MIN_TREE_WIDTH : MAX_TREE_WIDTH);
      runtime.deps.localStorage.setItem(TREE_WIDTH_KEY, String(resizerEl.dataset.width ?? DEFAULT_TREE_WIDTH));
    }
  };

  const onDoubleClick = () => {
    applyTreeWidth(runtime, DEFAULT_TREE_WIDTH);
    runtime.deps.localStorage.setItem(TREE_WIDTH_KEY, String(DEFAULT_TREE_WIDTH));
  };

  resizerEl.addEventListener('pointerdown', onPointerDown);
  resizerEl.addEventListener('keydown', onKeyDown);
  resizerEl.addEventListener('dblclick', onDoubleClick);

  // 没有手动折叠偏好时，跟着宽度默认值走（≤900 收起）；有偏好则尊重用户。
  const onViewportChange = () => {
    if (hasExplicitCollapsedPref) return;
    applyTreeCollapsed(runtime, isNarrowViewport(runtime));
  };
  const mediaQuery = typeof view.matchMedia === 'function' ? view.matchMedia(NARROW_QUERY) : null;
  if (mediaQuery && typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', onViewportChange);
  }

  return () => {
    if (mediaQuery && typeof mediaQuery.removeEventListener === 'function') {
      mediaQuery.removeEventListener('change', onViewportChange);
    }
    resizerEl.removeEventListener('pointerdown', onPointerDown);
    resizerEl.removeEventListener('keydown', onKeyDown);
    resizerEl.removeEventListener('dblclick', onDoubleClick);
  };
};
