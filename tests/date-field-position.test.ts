import { describe, expect, it } from 'vitest';
import {
  placeAnchoredMenu,
  placeAnchoredPopover,
  type AnchoredPopoverInput
} from '../src/lib/admin-console/date-field-position';

/**
 * 弹窗浮层定位的纯函数契约（U04 / ac-7 的机械验收）：
 *
 * 1. **浮层永不与触发器矩形重叠** —— 用户实测缺陷 D3 的直接回归断言
 *    （`placeAbove` 硬编码 340 与实测高度 311/347 不符，窄屏会压住触发器约 3px）。
 * 2. **水平不出视口**：`left >= margin && left + width <= viewport.width - margin`。
 * 3. **垂直选择**：下方放得下 → below；否则上方放得下 → above；两侧都放不下 →
 *    取空间大的一侧并用 `maxHeight` 收窄（浮层内部滚动），仍然不压触发器。
 * 4. 返回值一律取整，避免半像素定位让 1px 线档在屏幕上发虚。
 *
 * 下面所有期望值都来自 1440×900 / 390×844 的**实测几何**
 * （见 scratch/research/dialog-flicker/report.md §2–§4）。
 */

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

const publishedAtTrigger = { top: 323, left: 263, width: 346, height: 31 };
const datePopover = { width: 346, height: 311 };
const mobileDatePopover = { width: 334, height: 347 };

const placePopover = (input: Partial<AnchoredPopoverInput>) =>
  placeAnchoredPopover({
    anchor: publishedAtTrigger,
    popover: datePopover,
    viewport: DESKTOP,
    ...input
  });

describe('placeAnchoredPopover：基本分支', () => {
  it('下方放得下时贴着触发器下沿 4px（与现状实测 358 一致）', () => {
    const result = placePopover({});

    expect(result.placement).toBe('below');
    expect(result.top).toBe(358);
    expect(result.left).toBe(263);
    expect(result.width).toBe(346);
    expect(result.clamped).toBe(false);
    // 下方可用高度 = 视口高 − margin − top
    expect(result.maxHeight).toBe(900 - 8 - 358);
  });

  it('下方放不下、上方放得下时翻到上方，且底沿离触发器上沿正好 4px', () => {
    const anchor = { top: 700, left: 100, width: 346, height: 31 };
    const result = placeAnchoredPopover({ anchor, popover: datePopover, viewport: DESKTOP });

    expect(result.placement).toBe('above');
    expect(result.top).toBe(700 - 4 - 311);
    expect(result.top + datePopover.height).toBe(anchor.top - 4);
    expect(result.clamped).toBe(false);
  });

  it('两侧都放不下时取空间大的一侧，并用 maxHeight 收窄到该侧空间（仍不压触发器）', () => {
    const viewport = { width: 800, height: 400 };
    const anchor = { top: 300, left: 100, width: 346, height: 31 };
    const result = placeAnchoredPopover({ anchor, popover: datePopover, viewport });

    // 下侧空间 = 400−8−(300+31+4) = 57；上侧空间 = 300−4−8 = 288 → 取上方
    expect(result.placement).toBe('above');
    expect(result.clamped).toBe(true);
    expect(result.maxHeight).toBe(288);
    expect(result.top).toBe(8);
    expect(result.top + result.maxHeight).toBe(anchor.top - 4);
  });

  it('两侧都不够时用 maxHeight 收窄，且仍不出视口', () => {
    const viewport = { width: 600, height: 240 };
    const anchor = { top: 100, left: 20, width: 300, height: 31 };
    const result = placeAnchoredPopover({ anchor, popover: { width: 300, height: 311 }, viewport });

    expect(result.clamped).toBe(true);
    expect(result.top).toBeGreaterThanOrEqual(8);
    expect(result.top + result.maxHeight).toBeLessThanOrEqual(viewport.height - 8);
    expect(result.maxHeight).toBeGreaterThan(0);
  });
});

describe('placeAnchoredPopover：水平与宽度', () => {
  it('宽度取 max(锚点宽, minWidth)，日期浮层下限 268', () => {
    const narrowAnchor = { top: 100, left: 20, width: 120, height: 31 };
    const result = placeAnchoredPopover({
      anchor: narrowAnchor,
      popover: { width: 120, height: 311 },
      viewport: DESKTOP,
      minWidth: 268
    });

    expect(result.width).toBe(268);
    expect(result.left).toBe(20);
  });

  it('靠右的锚点被推回视口内（390 手机宽度）', () => {
    const anchor = { top: 300, left: 300, width: 200, height: 31 };
    const result = placeAnchoredPopover({
      anchor,
      popover: { width: 200, height: 347 },
      viewport: MOBILE,
      minWidth: 268
    });

    expect(result.width).toBe(268);
    expect(result.left).toBe(390 - 8 - 268);
    expect(result.left + result.width).toBe(390 - 8);
  });

  it('宽度上限是视口宽减两侧 margin（永不横向溢出）', () => {
    const anchor = { top: 100, left: 8, width: 900, height: 31 };
    const result = placeAnchoredPopover({
      anchor,
      popover: { width: 900, height: 311 },
      viewport: MOBILE
    });

    expect(result.width).toBe(390 - 16);
    expect(result.left).toBe(8);
  });

  it('锚点左边缘为负（滚动中量的旧 rect）时夹到 margin', () => {
    const anchor = { top: 100, left: -120, width: 346, height: 31 };
    const result = placePopover({ anchor });

    expect(result.left).toBe(8);
  });
});

describe('placeAnchoredPopover：锚点跟随（滚动/缩放重算的纯函数保证）', () => {
  it('同一浮层高度下，触发器上移 160px 后浮层 top 必须同步上移 160px', () => {
    const before = placePopover({});
    const scrolled = placePopover({ anchor: { ...publishedAtTrigger, top: 323 - 160 } });

    expect(scrolled.top).toBe(before.top - 160);
  });

  it('390×844 实测高度 347 时不压触发器（D3 的 3px 重叠回归断言）', () => {
    const anchor = { top: 480, left: 28, width: 334, height: 31 };
    const result = placeAnchoredPopover({
      anchor,
      popover: mobileDatePopover,
      viewport: MOBILE,
      minWidth: 268
    });

    const effectiveHeight = Math.min(mobileDatePopover.height, result.maxHeight);
    if (result.placement === 'above') {
      expect(result.top + effectiveHeight).toBeLessThanOrEqual(anchor.top - 4);
    } else {
      expect(result.top).toBeGreaterThanOrEqual(anchor.top + anchor.height + 4);
    }
    expect(result.clamped).toBe(false);
  });

  it('浮层与触发器的间距从不小于 gap（遍历 12 个锚点位置）', () => {
    for (let top = 60; top <= 840; top += 70) {
      const result = placePopover({ anchor: { ...publishedAtTrigger, top } });
      const effectiveHeight = Math.min(datePopover.height, result.maxHeight);
      const gap = result.placement === 'below'
        ? result.top - (top + publishedAtTrigger.height)
        : top - (result.top + effectiveHeight);
      expect(gap, `anchor.top=${top} 的间距`).toBeGreaterThanOrEqual(4);
    }
  });
});

describe('placeAnchoredMenu：时间快捷菜单', () => {
  const clockButton = { top: 325, left: 769, width: 26, height: 26 };

  it('默认行为等价现状：左移 96px、下沿 4px（实测 673 / 355）', () => {
    const result = placeAnchoredMenu({
      anchor: clockButton,
      menu: { width: 104, height: 46 },
      viewport: DESKTOP
    });

    expect(result.placement).toBe('below');
    expect(result.left).toBe(673);
    expect(result.top).toBe(355);
    expect(result.clamped).toBe(false);
  });

  it('贴右边缘时夹回视口内', () => {
    const result = placeAnchoredMenu({
      anchor: { top: 300, left: 1380, width: 26, height: 26 },
      menu: { width: 104, height: 46 },
      viewport: DESKTOP
    });

    expect(result.left + 104).toBeLessThanOrEqual(1440 - 8);
  });

  it('菜单下方放不下时翻到上方', () => {
    const result = placeAnchoredMenu({
      anchor: { top: 830, left: 400, width: 26, height: 26 },
      menu: { width: 104, height: 46 },
      viewport: DESKTOP
    });

    expect(result.placement).toBe('above');
    expect(result.top + 46).toBeLessThanOrEqual(830 - 4);
  });

  it('自定义 inlineOffset 生效（正数向右）', () => {
    const result = placeAnchoredMenu({
      anchor: clockButton,
      menu: { width: 104, height: 46 },
      viewport: DESKTOP,
      inlineOffset: 8
    });

    expect(result.left).toBe(769 + 8);
  });

  it('取整：小数 rect 不会产出半像素 top/left', () => {
    const result = placeAnchoredPopover({
      anchor: { top: 323.4, left: 263.6, width: 346.2, height: 31.4 },
      popover: datePopover,
      viewport: DESKTOP
    });

    expect(Number.isInteger(result.top)).toBe(true);
    expect(Number.isInteger(result.left)).toBe(true);
    expect(Number.isInteger(result.width)).toBe(true);
  });
});
