import { describe, expect, it } from 'vitest';
import {
  filterComboboxItems,
  getComboboxItemLabel,
  moveComboboxActive,
  openComboboxState,
  reduceComboboxInput,
  reduceComboboxKey,
  resolveComboboxInputCommit,
  type ComboboxItem,
  type ComboboxState
} from '../src/components/admin/editor/frontmatter/combobox-keyboard';

const items: ComboboxItem[] = [
  { value: 'pc-build', label: '折腾主机', meta: 'pc-build · 5 篇' },
  { value: 'home-server', label: '家庭服务器', meta: 'home-server · 2 篇' },
  { value: 'network', label: '网络笔记', meta: 'network · 1 篇' },
  { value: 'disabled-entry', label: '停用项', disabled: true }
];

const closedState = (overrides: Partial<ComboboxState> = {}): ComboboxState => ({
  open: false,
  query: '',
  activeValue: null,
  selectedValue: '',
  ...overrides
});

describe('combobox keyboard model (ac-1)', () => {
  it('过滤按 label / value / keywords 匹配，停用项不参与高亮', () => {
    expect(filterComboboxItems(items, '折腾')).toHaveLength(1);
    expect(filterComboboxItems(items, 'home')).toHaveLength(1);
    expect(filterComboboxItems(items, '停用')).toHaveLength(1);
    expect(filterComboboxItems(items, '')).toHaveLength(4);
    expect(moveComboboxActive(items, null, 'last')).toBe('network');
    expect(moveComboboxActive(items, 'network', 1)).toBe('pc-build');
  });

  it('关闭态 ↓ 打开并高亮第一项，↑ 打开并高亮末项', () => {
    const down = reduceComboboxKey({ state: closedState(), key: 'ArrowDown', items });
    expect(down.state.open).toBe(true);
    expect(down.state.activeValue).toBe('pc-build');
    expect(down.handled).toBe(true);

    const up = reduceComboboxKey({ state: closedState(), key: 'ArrowUp', items });
    expect(up.state.open).toBe(true);
    expect(up.state.activeValue).toBe('network');
  });

  it('打开态上下移动、Home / End 跳首末项并绕回', () => {
    const open = closedState({ open: true, activeValue: 'pc-build' });

    expect(reduceComboboxKey({ state: open, key: 'ArrowDown', items }).state.activeValue).toBe('home-server');
    expect(reduceComboboxKey({ state: open, key: 'ArrowUp', items }).state.activeValue).toBe('network');
    expect(reduceComboboxKey({ state: open, key: 'End', items }).state.activeValue).toBe('network');
    expect(reduceComboboxKey({ state: { ...open, activeValue: 'network' }, key: 'Home', items }).state.activeValue).toBe('pc-build');
    expect(reduceComboboxKey({ state: closedState(), key: 'Home', items }).handled).toBe(false);
  });

  it('打开态 Enter 选中高亮项并关闭；关闭态 Enter 只提交精确 / 唯一前缀匹配', () => {
    const selected = reduceComboboxKey({
      state: closedState({ open: true, activeValue: 'home-server' }),
      key: 'Enter',
      items
    });
    expect(selected.commit).toBe('home-server');
    expect(selected.state.open).toBe(false);
    expect(selected.state.query).toBe('家庭服务器');

    const exact = reduceComboboxKey({ state: closedState({ query: 'pc-build' }), key: 'Enter', items });
    expect(exact.commit).toBe('pc-build');

    const prefix = reduceComboboxKey({ state: closedState({ query: 'home' }), key: 'Enter', items });
    expect(prefix.commit).toBe('home-server');

    const ambiguous = reduceComboboxKey({ state: closedState({ query: '' }), key: 'Enter', items });
    expect(ambiguous.commit).toBeNull();
    expect(ambiguous.handled).toBe(false);
  });

  it('Esc 关闭并恢复已选值；Tab 提交匹配后离开且不 preventDefault', () => {
    const esc = reduceComboboxKey({
      state: closedState({ open: true, query: '家庭', activeValue: 'home-server', selectedValue: 'pc-build' }),
      key: 'Escape',
      items
    });
    expect(esc.state.open).toBe(false);
    expect(esc.restoreInput).toBe(true);
    expect(esc.state.query).toBe('折腾主机');

    const tab = reduceComboboxKey({
      state: closedState({ open: true, query: 'network', selectedValue: '' }),
      key: 'Tab',
      items
    });
    expect(tab.commit).toBe('network');
    expect(tab.handled).toBe(false);

    const tabNoMatch = reduceComboboxKey({
      state: closedState({ open: true, query: '不存在', selectedValue: 'pc-build' }),
      key: 'Tab',
      items
    });
    expect(tabNoMatch.commit).toBeNull();
    expect(tabNoMatch.restoreInput).toBe(true);
    expect(tabNoMatch.handled).toBe(false);
  });

  it('输入字符打开面板并高亮第一条过滤结果', () => {
    const typed = reduceComboboxKey({ state: closedState(), key: '网', items });
    expect(typed.state.open).toBe(true);
    expect(typed.state.query).toBe('网');
    expect(typed.state.activeValue).toBe('network');

    const pasted = reduceComboboxInput({ state: closedState(), query: 'home', items });
    expect(pasted.open).toBe(true);
    expect(pasted.activeValue).toBe('home-server');
  });

  it('打开面板时优先高亮已选项；输入框显示选项 label', () => {
    const opened = openComboboxState(closedState({ selectedValue: 'home-server' }), items);
    expect(opened.activeValue).toBe('home-server');
    expect(getComboboxItemLabel(items, 'home-server')).toBe('家庭服务器');
    expect(getComboboxItemLabel(items, 'missing')).toBe('missing');
    expect(resolveComboboxInputCommit(items, '停用')).toBeNull();
  });
});
