/**
 * /admin/content/ 的手工排序客户端。
 *
 * 三种使用场景共用这一份实现：
 * - `?collection=blog|projects&order=manual`：`_order.json` 排序模式（吸底条 + 保存 / 撤销 / 恢复按日期）；
 * - `?collection=blog&series=<slug>`：系列筛选视图，常驻把手，拖完点「保存次序」才写 `seriesOrder`；
 * - 普通列表里的每个「内容系列」小节：容器带 `data-admin-order-series-list="<slug>"`，
 *   一个容器一个独立 drag session，保存时只 patch 该系列的成员；
 * - 普通列表：行内「置顶 / 取消置顶」开关，写 `_order.json.pinned`。
 *
 * 约束（ac-28 ~ ac-31）：
 * - 按下把手立刻禁选并进入 armed 态（不等 6px 阈值），拖动时用 body 上的 ghost 跟手、原行变占位；
 * - 兄弟行 FLIP（180ms）、ghost 落下收拢（160ms）；`prefers-reduced-motion` 或没有 WAAPI 时全部同步落位；
 * - 拖拽只改内存 DOM，**不写盘**：系列次序由作者点「保存次序」显式提交，失败整组回到保存前快照；
 * - 键盘（Space 拾起 / ↑↓ / Home / End / Space 放下 / Esc 取消）与指针等价；
 * - 所有播报只走页面里**唯一**的 `[data-admin-order-announcer]` live region，每次移动只播一条。
 *
 * 拆分为多个模块，本文件只做装配与 bootstrap（保持 `?url` 自执行入口不变）：
 * - `order-mode-session.ts`：根节点 / 注入依赖 / 场景标记 / 写盘互斥的「环境」；
 * - `order-mode-core.ts`：单元与行选择、基线、位次、播报、控件状态机、回执回放；
 * - `order-mode-motion.ts`：动效门禁、兄弟行 FLIP、ghost 浮层、视口保持；
 * - `order-mode-drag.ts`：指针 / 键盘拖拽 session（armed → dragging → 落位 / 取消）；
 * - `order-mode-pin.ts`：列表页置顶区与行级置顶强调；
 * - `order-mode-save.ts`：`_order.json` 保存 / 恢复、置顶开关、系列次序显式保存；
 * - `order-mode-wiring.ts`：事件注册、启动序列与 teardown；
 * - `order-mode-geometry.ts` / `order-mode-requests.ts` / `order-mode-status.ts` / `order-mode-dom.ts`：
 *   纯计算、请求体与响应解析、sessionStorage 状态、DOM 契约常量。
 */

import { createOrderModeCore } from './order-mode-core';
import { createOrderModeDrag } from './order-mode-drag';
import { createOrderModeMotion } from './order-mode-motion';
import { createOrderModePin } from './order-mode-pin';
import { createOrderModeSave } from './order-mode-save';
import { createOrderModeEnvironment } from './order-mode-session';
import type { AdminContentOrderModeOptions } from './order-mode-session';
import { createOrderModeWiring } from './order-mode-wiring';

/**
 * 绑定排序 / 置顶 / 系列拖拽。返回 teardown 函数（Astro 页面重放时先解绑）。
 * 没有排序根节点时是空操作，普通列表页不付出任何代价。
 */
export const initAdminContentOrderMode = (
  options: AdminContentOrderModeOptions = {}
): (() => void) => {
  const env = createOrderModeEnvironment(options);
  if (!env) return () => {};

  const core = createOrderModeCore(env);
  const motion = createOrderModeMotion(env, core);
  const pin = createOrderModePin(env, motion);
  const save = createOrderModeSave(env, core, motion, pin);
  const drag = createOrderModeDrag(env, core, motion);
  return createOrderModeWiring({ env, core, motion, pin, save, drag }).teardown;
};

const CLEANUP_KEY = '__astroWhonoAdminContentOrderModeCleanup';
type WindowWithOrderModeCleanup = Window & { [CLEANUP_KEY]?: () => void };

const bootstrap = (): void => {
  const win = window as WindowWithOrderModeCleanup;
  win[CLEANUP_KEY]?.();
  win[CLEANUP_KEY] = initAdminContentOrderMode();
};

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
}
