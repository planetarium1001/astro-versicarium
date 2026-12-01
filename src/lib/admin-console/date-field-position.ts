/**
 * 后台自建日期 / 时间控件浮层的定位算法（纯函数，无 DOM）。
 *
 * 为什么单独拆出来：旧的定位写在组件里、只在「打开那一瞬间」量一次锚点，
 * 于是弹窗 body 内部滚动 160px 后浮层就与触发器脱开（实测间距 4px → 164px），
 * 可点区整体错位；同时 `placeAbove` 用硬编码的 340px 预估高度，与实测 311（桌面）/
 * 347（≤680px）不符，窄屏会压住触发器上沿。算法一旦可测，「不压触发器」
 * 「不出视口」「锚点跟随」就能被 vitest 锁住，组件只负责量 rect 与写样式。
 *
 * 契约（`tests/date-field-position.test.ts` 逐条断言）：
 * 1. 浮层（按有效高度 `min(popover.height, maxHeight)`）永不与触发器矩形重叠；
 * 2. 水平方向 `left >= margin` 且 `left + width <= viewport.width - margin`；
 * 3. 下方放得下 → `below`；否则上方放得下 → `above`；两侧都放不下（`clamped`）→
 *    取空间大的一侧，并用 `maxHeight` 收窄高度让浮层内部滚动；
 * 4. 返回值一律取整：半像素定位会让 1px 线档在两个设备像素之间重采样。
 */

export type RectLike = {
  top: number;
  left: number;
  width: number;
  height: number;
};

export type ViewportSize = {
  width: number;
  height: number;
};

export type PopoverPlacement = 'above' | 'below';

export type AnchoredPopoverInput = {
  /** 触发器在视口中的矩形（`getBoundingClientRect()` 的结果）。 */
  anchor: RectLike;
  /** 浮层自身尺寸；打开前拿不到实测高度时传上一次测量值或保守估计。 */
  popover: { width: number; height: number };
  viewport: ViewportSize;
  /** 浮层与触发器之间的间距（默认 4，与既有视觉一致）。 */
  gap?: number;
  /** 浮层与视口边缘的最小间距（默认 8）。 */
  margin?: number;
  /** 宽度下限（日期浮层 268，保证月历 7 列不挤）。 */
  minWidth?: number;
};

export type AnchoredMenuInput = {
  anchor: RectLike;
  menu: { width: number; height: number };
  viewport: ViewportSize;
  gap?: number;
  margin?: number;
  /**
   * 菜单左边缘相对触发器左边缘的水平偏移（负数向左）。
   * 默认 -96：沿用现状（时钟按钮左侧弹出，实测 673 = 769 − 96）。
   */
  inlineOffset?: number;
};

export type AnchoredPlacement = {
  placement: PopoverPlacement;
  top: number;
  left: number;
  width: number;
  /** 该侧可用高度：浮层高度超过它时，调用方应把 `max-height` 设成它并允许内部滚动。 */
  maxHeight: number;
  /** true = 两侧都放不下，浮层已按 `maxHeight` 收窄（不会再压触发器）。 */
  clamped: boolean;
};

const DEFAULT_GAP = 4;
const DEFAULT_MARGIN = 8;
const DEFAULT_MENU_INLINE_OFFSET = -96;

const toInt = (value: number): number => (Number.isFinite(value) ? Math.round(value) : 0);

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), Math.max(min, max));

type VerticalInput = {
  anchorTop: number;
  anchorBottom: number;
  height: number;
  viewportHeight: number;
  gap: number;
  margin: number;
};

const placeVertically = ({
  anchorTop,
  anchorBottom,
  height,
  viewportHeight,
  gap,
  margin
}: VerticalInput): Pick<AnchoredPlacement, 'placement' | 'top' | 'maxHeight' | 'clamped'> => {
  const spaceBelow = Math.max(0, viewportHeight - margin - (anchorBottom + gap));
  const spaceAbove = Math.max(0, anchorTop - gap - margin);
  const fitsBelow = height > 0 && height <= spaceBelow;
  const fitsAbove = height > 0 && height <= spaceAbove;

  // 与旧实现同一偏好：先试下方，下方放不下才翻到上方；两侧都放不下时取空间大的一侧。
  const placeBelow = fitsBelow || (!fitsAbove && spaceBelow >= spaceAbove);
  const placement: PopoverPlacement = placeBelow ? 'below' : 'above';
  const sideSpace = placeBelow ? spaceBelow : spaceAbove;
  const clamped = !fitsBelow && !fitsAbove;
  const maxHeight = clamped ? sideSpace : Math.max(height, sideSpace);

  if (clamped) {
    // 收窄到该侧空间：浮层内部滚动，仍然不跨过触发器。
    return {
      placement,
      top: toInt(placeBelow ? anchorBottom + gap : Math.max(margin, anchorTop - gap - sideSpace)),
      maxHeight: toInt(sideSpace),
      clamped
    };
  }

  return {
    placement,
    top: toInt(placeBelow ? anchorBottom + gap : anchorTop - gap - height),
    maxHeight: toInt(maxHeight),
    clamped
  };
};

/**
 * 日期 / 时间浮层定位：以触发器矩形为锚点，选出「下方 / 上方」并做视口夹取。
 */
export const placeAnchoredPopover = (input: AnchoredPopoverInput): AnchoredPlacement => {
  const gap = input.gap ?? DEFAULT_GAP;
  const margin = input.margin ?? DEFAULT_MARGIN;
  const viewportWidth = Math.max(0, toInt(input.viewport.width));
  const viewportHeight = Math.max(0, toInt(input.viewport.height));

  const anchorTop = toInt(input.anchor.top);
  const anchorLeft = toInt(input.anchor.left);
  const anchorWidth = Math.max(0, toInt(input.anchor.width));
  const anchorHeight = Math.max(0, toInt(input.anchor.height));

  const desiredWidth = Math.max(
    anchorWidth,
    Math.max(0, toInt(input.minWidth ?? 0)),
    Math.max(0, toInt(input.popover.width))
  );
  const width = Math.min(desiredWidth, Math.max(0, viewportWidth - margin * 2));
  const left = clamp(anchorLeft, margin, viewportWidth - margin - width);

  const vertical = placeVertically({
    anchorTop,
    anchorBottom: anchorTop + anchorHeight,
    height: Math.max(0, toInt(input.popover.height)),
    viewportHeight,
    gap,
    margin
  });

  return { ...vertical, left: toInt(left), width: toInt(width) };
};

/**
 * 时间快捷菜单定位：与浮层同一套垂直规则，水平按 `inlineOffset` 相对触发器左移。
 */
export const placeAnchoredMenu = (input: AnchoredMenuInput): AnchoredPlacement => {
  const gap = input.gap ?? DEFAULT_GAP;
  const margin = input.margin ?? DEFAULT_MARGIN;
  const inlineOffset = input.inlineOffset ?? DEFAULT_MENU_INLINE_OFFSET;
  const viewportWidth = Math.max(0, toInt(input.viewport.width));
  const viewportHeight = Math.max(0, toInt(input.viewport.height));

  const anchorTop = toInt(input.anchor.top);
  const anchorLeft = toInt(input.anchor.left);
  const anchorHeight = Math.max(0, toInt(input.anchor.height));

  const width = Math.min(
    Math.max(0, toInt(input.menu.width)),
    Math.max(0, viewportWidth - margin * 2)
  );
  const left = clamp(anchorLeft + toInt(inlineOffset), margin, viewportWidth - margin - width);

  const vertical = placeVertically({
    anchorTop,
    anchorBottom: anchorTop + anchorHeight,
    height: Math.max(0, toInt(input.menu.height)),
    viewportHeight,
    gap,
    margin
  });

  return { ...vertical, left: toInt(left), width: toInt(width) };
};
