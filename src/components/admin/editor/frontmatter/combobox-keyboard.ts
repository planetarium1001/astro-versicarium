/**
 * combobox 的纯键盘归约（APG `combobox-autocomplete-list`）。
 *
 * 约定：DOM 焦点永远留在输入框，高亮项用 `aria-activedescendant` 表达；
 * 因此「上下键 / Home / End / Enter / Esc / Tab / 输入」都归约成状态变化 + 一个可选的提交值，
 * 组件只负责把状态映射到 DOM。逻辑放在纯函数里，键盘模型可以直接用状态表断言。
 */

export type ComboboxItem = {
  value: string;
  label: string;
  /** 副文本：slug / 篇数 / 最近日期。 */
  meta?: string;
  /** 额外可匹配文本（不含 label 的别名）。 */
  keywords?: string;
  disabled?: boolean;
};

export type ComboboxState = {
  open: boolean;
  /** 输入框里的文本（过滤用）。 */
  query: string;
  /** 高亮项的值；null = 无高亮。 */
  activeValue: string | null;
  /** 已选值；空串 = 未选。 */
  selectedValue: string;
};

export type ComboboxKeyResult = {
  state: ComboboxState;
  /** 键盘确认的选中值；null = 本次按键不提交。 */
  commit: string | null;
  /** Esc / Tab 未命中时把输入恢复成已选值。 */
  restoreInput: boolean;
  /** 是否消费该按键（组件决定 preventDefault）。 */
  handled: boolean;
};

const normalize = (value: string): string => value.trim().toLowerCase();

const isMatchable = (item: ComboboxItem): boolean => item.disabled !== true;

/** 空查询返回全部项；否则按 label / value / keywords 做包含匹配。 */
export const filterComboboxItems = (
  items: readonly ComboboxItem[],
  query: string
): readonly ComboboxItem[] => {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return items;
  return items.filter((item) => {
    const haystack = [item.label, item.value, item.keywords ?? ''].join(' ').toLowerCase();
    return haystack.includes(normalizedQuery);
  });
};

/**
 * 输入文本的提交规则（`Enter` 关闭态 / `Tab`）：
 * 精确匹配 label 或 value 优先；否则唯一前缀匹配；都不满足返回 null。
 */
export const resolveComboboxInputCommit = (
  items: readonly ComboboxItem[],
  query: string,
  options: { exactOnly?: boolean } = {}
): string | null => {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return null;

  const exact = items.find((item) => isMatchable(item)
    && (normalize(item.label) === normalizedQuery || normalize(item.value) === normalizedQuery));
  if (exact) return exact.value;
  if (options.exactOnly) return null;

  const prefixMatches = items.filter((item) => isMatchable(item)
    && (normalize(item.label).startsWith(normalizedQuery) || normalize(item.value).startsWith(normalizedQuery)));
  return prefixMatches.length === 1 ? prefixMatches[0]?.value ?? null : null;
};

const getSelectableItems = (items: readonly ComboboxItem[]): readonly ComboboxItem[] =>
  items.filter(isMatchable);

/** 在可选项目中移动高亮；移动会绕回（↓ 到底回到第一项）。 */
export const moveComboboxActive = (
  items: readonly ComboboxItem[],
  activeValue: string | null,
  delta: 1 | -1 | 'first' | 'last'
): string | null => {
  const selectable = getSelectableItems(items);
  if (selectable.length === 0) return null;

  if (delta === 'first') return selectable[0]?.value ?? null;
  if (delta === 'last') return selectable[selectable.length - 1]?.value ?? null;

  const currentIndex = selectable.findIndex((item) => item.value === activeValue);
  if (currentIndex === -1) return delta === 1 ? selectable[0]?.value ?? null : selectable[selectable.length - 1]?.value ?? null;

  const nextIndex = (currentIndex + delta + selectable.length) % selectable.length;
  return selectable[nextIndex]?.value ?? null;
};

const closeState = (state: ComboboxState): ComboboxState => ({
  ...state,
  open: false,
  activeValue: null
});

/** 已选值 → 输入框应显示的文本（选项 label；找不到时退回值本身）。 */
export const getComboboxItemLabel = (items: readonly ComboboxItem[], value: string): string =>
  items.find((item) => item.value === value)?.label ?? value;

const openWithActive = (state: ComboboxState, activeValue: string | null): ComboboxState => ({
  ...state,
  open: true,
  activeValue
});

/** 输入变化（含 IME、粘贴）：打开面板并高亮第一条过滤结果。 */
export const reduceComboboxInput = ({
  state,
  query,
  items
}: {
  state: ComboboxState;
  query: string;
  items: readonly ComboboxItem[];
}): ComboboxState => {
  const visibleItems = filterComboboxItems(items, query);
  return {
    ...state,
    query,
    open: true,
    activeValue: moveComboboxActive(visibleItems, null, 'first')
  };
};

const isPrintableKey = (key: string): boolean => key.length === 1 && key !== ' ';

/**
 * 键盘状态表（r2-a 3.2 节）：
 *
 * | 键 | 关闭态 | 打开态 |
 * | ↓ | 打开并高亮第 1 项 | 高亮下移 |
 * | ↑ | 打开并高亮末项 | 高亮上移 |
 * | Home/End | — | 首/末项 |
 * | Enter | 提交精确/唯一前缀匹配，否则无操作 | 选中高亮项并关闭 |
 * | Esc | 无操作 | 关闭并恢复已选值 |
 * | Tab | 提交匹配后离开（不 preventDefault） | 先关闭，同左 |
 * | 输入字符 | 打开并过滤 | 过滤并高亮第 1 项 |
 */
export const reduceComboboxKey = ({
  state,
  key,
  items
}: {
  state: ComboboxState;
  key: string;
  items: readonly ComboboxItem[];
}): ComboboxKeyResult => {
  const visibleItems = filterComboboxItems(items, state.query);

  switch (key) {
    case 'ArrowDown':
      return {
        state: state.open
          ? { ...state, activeValue: moveComboboxActive(visibleItems, state.activeValue, 1) }
          : openWithActive(state, moveComboboxActive(visibleItems, null, 'first')),
        commit: null,
        restoreInput: false,
        handled: true
      };

    case 'ArrowUp':
      return {
        state: state.open
          ? { ...state, activeValue: moveComboboxActive(visibleItems, state.activeValue, -1) }
          : openWithActive(state, moveComboboxActive(visibleItems, null, 'last')),
        commit: null,
        restoreInput: false,
        handled: true
      };

    case 'Home':
    case 'End':
      if (!state.open) return { state, commit: null, restoreInput: false, handled: false };
      return {
        state: { ...state, activeValue: moveComboboxActive(visibleItems, null, key === 'Home' ? 'first' : 'last') },
        commit: null,
        restoreInput: false,
        handled: true
      };

    case 'Enter': {
      if (state.open && state.activeValue) {
        return {
          state: {
            ...closeState(state),
            selectedValue: state.activeValue,
            query: getComboboxItemLabel(items, state.activeValue)
          },
          commit: state.activeValue,
          restoreInput: false,
          handled: true
        };
      }
      const commit = resolveComboboxInputCommit(items, state.query);
      if (!commit) return { state, commit: null, restoreInput: false, handled: false };
      return {
        state: { ...closeState(state), selectedValue: commit, query: getComboboxItemLabel(items, commit) },
        commit,
        restoreInput: false,
        handled: true
      };
    }

    case 'Escape':
      if (!state.open) return { state, commit: null, restoreInput: false, handled: false };
      return {
        state: { ...closeState(state), query: getComboboxItemLabel(items, state.selectedValue) },
        commit: null,
        restoreInput: true,
        handled: true
      };

    case 'Tab': {
      const commit = resolveComboboxInputCommit(items, state.query);
      if (commit) {
        return {
          state: { ...closeState(state), selectedValue: commit, query: getComboboxItemLabel(items, commit) },
          commit,
          restoreInput: false,
          handled: false
        };
      }
      return {
        state: { ...closeState(state), query: getComboboxItemLabel(items, state.selectedValue) },
        commit: null,
        restoreInput: state.query !== state.selectedValue,
        handled: false
      };
    }

    case 'Backspace': {
      const query = state.query.slice(0, -1);
      return {
        state: reduceComboboxInput({ state, query, items }),
        commit: null,
        restoreInput: false,
        handled: false
      };
    }

    default: {
      if (!isPrintableKey(key)) return { state, commit: null, restoreInput: false, handled: false };
      return {
        state: reduceComboboxInput({ state, query: `${state.query}${key}`, items }),
        commit: null,
        restoreInput: false,
        handled: false
      };
    }
  }
};

/** 打开面板（点输入框 / 按 ↓）时的初态：不改输入文本，只打开并高亮已选项或第一项。 */
export const openComboboxState = (
  state: ComboboxState,
  items: readonly ComboboxItem[]
): ComboboxState => {
  const visibleItems = filterComboboxItems(items, state.query);
  const activeValue = state.selectedValue && visibleItems.some((item) => item.value === state.selectedValue)
    ? state.selectedValue
    : moveComboboxActive(visibleItems, null, 'first');
  return openWithActive(state, activeValue);
};
