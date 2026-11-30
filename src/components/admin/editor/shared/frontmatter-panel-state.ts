/**
 * 信息弹窗的显式状态机：`closed` / `open` / `error-open`。
 *
 * 为什么不用 `$effect` 看 `issueCount > 0 && !open`：那条规则会把「用户主动关闭」
 * 当成「应该打开」，保存失败留下字段错误后弹窗就再也关不掉（D1）。这里改成
 * 只有一次性的 `reveal-issues`（保存失败分支）才回到 `error-open`，其余动作
 * 都不会因为 issues 非空而自动重开。
 */

export type FrontmatterPanelPhase = 'closed' | 'open' | 'error-open';

export type FrontmatterPanelGroupState = Readonly<Record<string, boolean>>;

export type FrontmatterPanelState = {
  phase: FrontmatterPanelPhase;
  /** 各组展开状态；用户手动开合后不再被程序改回（除 `reveal-issues` 的出错组）。 */
  groupOpen: FrontmatterPanelGroupState;
  /** 保存失败时要露出并聚焦的组（第一个出错的组）。 */
  revealGroupId: string | null;
};

export type FrontmatterPanelAction =
  | { type: 'open'; groupOpen?: FrontmatterPanelGroupState }
  | { type: 'toggle'; groupOpen?: FrontmatterPanelGroupState }
  | { type: 'close' }
  /** 只在「本次保存失败」这条路径派发；参数是出错字段对应的组 id（按出现顺序）。 */
  | { type: 'reveal-issues'; issueGroupIds: readonly string[] }
  | { type: 'saved' }
  | { type: 'set-group-open'; groupId: string; open: boolean }
  /** 占位动作：测试用来证明「issues 非空不会自己弹回来」。 */
  | { type: 'noop' };

export const createFrontmatterPanelState = (
  options: { groupOpen?: FrontmatterPanelGroupState; phase?: FrontmatterPanelPhase } = {}
): FrontmatterPanelState => ({
  phase: options.phase ?? 'closed',
  groupOpen: options.groupOpen ?? {},
  revealGroupId: null
});

export const isFrontmatterPanelOpen = (state: FrontmatterPanelState): boolean =>
  state.phase !== 'closed';

export const isFrontmatterPanelErrorState = (state: FrontmatterPanelState): boolean =>
  state.phase === 'error-open';

export const reduceFrontmatterPanel = (
  state: FrontmatterPanelState,
  action: FrontmatterPanelAction
): FrontmatterPanelState => {
  switch (action.type) {
    case 'open':
      return {
        phase: 'open',
        groupOpen: action.groupOpen ?? state.groupOpen,
        revealGroupId: null
      };

    case 'toggle':
      if (state.phase === 'closed') {
        return { phase: 'open', groupOpen: action.groupOpen ?? state.groupOpen, revealGroupId: null };
      }
      return { phase: 'closed', groupOpen: state.groupOpen, revealGroupId: null };

    case 'close':
      return { phase: 'closed', groupOpen: state.groupOpen, revealGroupId: null };

    case 'reveal-issues': {
      const revealGroupId = action.issueGroupIds[0] ?? null;
      return {
        phase: 'error-open',
        groupOpen: revealGroupId ? { ...state.groupOpen, [revealGroupId]: true } : state.groupOpen,
        revealGroupId
      };
    }

    case 'saved':
      // 保存成功只清错误态；用户已经关掉的弹窗不会被「保存成功」重新打开。
      if (state.phase === 'closed') return state;
      return { phase: 'open', groupOpen: state.groupOpen, revealGroupId: null };

    case 'set-group-open':
      // 显式改展开状态，绝不改变 phase：这是「关闭后不自弹回」的核心保证。
      return {
        phase: state.phase,
        groupOpen: { ...state.groupOpen, [action.groupId]: action.open },
        revealGroupId: state.revealGroupId
      };

    case 'noop':
    default:
      return state;
  }
};

/**
 * 分组展开的唯一判定：用户手动开合 > 上层显式覆盖（`reveal-issues` / 深链恢复）> 布局默认。
 *
 * `defaults` 就是 `getInitialFrontmatterGroupOpen(collection, values)` 的返回：分组默认展开
 * 只在 `frontmatter-layout.ts` 里写一份，侧栏不再自己拍布尔值。
 */
export type FrontmatterGroupOpenInput = {
  groupId: string;
  /** 布局给的默认展开（`resolveFrontmatterGroups(...).groups[].open`）。 */
  defaults: FrontmatterPanelGroupState;
  /** 上层状态机的显式覆盖；列表页弹窗不传。 */
  overrides?: FrontmatterPanelGroupState;
  /** 只由真实用户交互写入的手动记录。 */
  manual: FrontmatterPanelGroupState;
};

export const resolveFrontmatterGroupOpen = ({
  groupId,
  defaults,
  overrides = {},
  manual
}: FrontmatterGroupOpenInput): boolean => manual[groupId] ?? overrides[groupId] ?? defaults[groupId] ?? false;

/**
 * `<details>` 的 `toggle` 事件对「程序化写 open」也会触发：挂载时把默认展开写进元素、
 * 布局默认随值变化（选中系列 → 归属组展开）都算程序化。这类回调报告的状态永远等于
 * 我们刚刚让它变成的状态，所以「和当前计算值不同」才是用户真的开合过一次。
 *
 * 少了这层过滤，程序化回写会以「用户操作」的身份写进 `manual`，把默认展开冻死在第一次
 * 渲染那一刻（用户实测：列表页弹窗的分组默认展开被压住）。回写既不能覆盖默认值，也不能
 * 清掉用户的手动选择。
 */
export const isUserFrontmatterGroupToggle = (
  input: FrontmatterGroupOpenInput & { nextOpen: boolean }
): boolean => resolveFrontmatterGroupOpen(input) !== input.nextOpen;

/** 手动记录的归属键：换条目就作废，避免上一条的手动开合压住新条目。 */
export const frontmatterGroupDataKey = (collection: string, entryId: string): string =>
  `${collection}:${entryId}`;

export const shouldResetFrontmatterGroupOpen = (previousKey: string, nextKey: string): boolean =>
  previousKey !== nextKey;

/**
 * 列表页信息弹窗的状态行（「正在加载」「保存失败」这类文案）。
 *
 * 背景状态条走 `dispatchAdminContentStatus` 事件，弹窗里的这一行由组件自己持有；
 * 两者必须一起归位——只 dispatch 不重置文案，弹窗成功加载后就会一直留着「正在加载」
 * （用户实测缺陷）。词表与 `StatusState` 一致，这里只要纯函数、不引运行时依赖。
 */
export type FrontmatterDialogStatusState = 'idle' | 'loading' | 'ready' | 'ok' | 'warn' | 'error';

export type FrontmatterDialogStatus = {
  state: FrontmatterDialogStatusState;
  text: string;
};

export const IDLE_FRONTMATTER_DIALOG_STATUS: FrontmatterDialogStatus = { state: 'idle', text: '' };

export const createFrontmatterDialogStatus = (
  status: Partial<FrontmatterDialogStatus> = {}
): FrontmatterDialogStatus => ({ ...IDLE_FRONTMATTER_DIALOG_STATUS, ...status });

export const setFrontmatterDialogStatus = (
  state: FrontmatterDialogStatusState,
  text: string
): FrontmatterDialogStatus => ({ state, text });

/** 「正在加载」之后必须走这里：文案清空、状态回到 idle。 */
export const clearFrontmatterDialogStatus = (): FrontmatterDialogStatus =>
  IDLE_FRONTMATTER_DIALOG_STATUS;
