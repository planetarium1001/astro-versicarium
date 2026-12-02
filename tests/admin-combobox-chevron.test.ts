import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * 系列 / 版本组 / 项目选择器的下拉箭头方向（ac-6）。
 *
 * 用户反馈：「搜索或选择」最右端是右箭头，看起来像「进入下一页」而不是「展开下拉」。
 * 契约：关闭态向下、展开态向上；开关按钮的键盘 / aria 行为保持不变
 * （焦点始终在 input、键盘归约在 `combobox-keyboard.ts`，这里只锁图标方向与按钮属性）。
 *
 * 仓内没有组件渲染测试环境（与既有测试同一约定），所以读源码做契约断言。
 */

const readSource = async (file: string): Promise<string> =>
  readFile(path.join(process.cwd(), file), 'utf8');

const COMBOBOX_SVELTE = 'src/components/admin/editor/frontmatter/AdminCombobox.svelte';

/** 截出开关按钮（`class="admin-combobox__toggle"` 到 `</button>`），避免误命中选项区。 */
const readToggleButton = (source: string): string => {
  const start = source.indexOf('class="admin-combobox__toggle"');
  if (start === -1) throw new Error('未找到 combobox 开关按钮');
  const end = source.indexOf('</button>', start);
  if (end === -1) throw new Error('combobox 开关按钮未闭合');
  return source.slice(start, end);
};

describe('AdminCombobox 下拉箭头方向（ac-6）', () => {
  it('关闭态 chevron-down、展开态 chevron-up，图标直引 lucide 组件保证真实渲染', async () => {
    const source = await readSource(COMBOBOX_SVELTE);

    // 共享图标表没有 chevron-up / chevron-down 条目：传未注册的 name 会渲染成空。
    expect(source).toContain("import ChevronDown from '@lucide/svelte/icons/chevron-down';");
    expect(source).toContain("import ChevronUp from '@lucide/svelte/icons/chevron-up';");
    // 右箭头是旧关闭态，语义是「进入」，与下拉展开相反。
    expect(source).not.toContain("import ChevronRight");

    const toggle = readToggleButton(source);
    const openBranch = toggle.indexOf('{#if open}');
    const upIndex = toggle.indexOf('<ChevronUp');
    const downIndex = toggle.indexOf('<ChevronDown');

    expect(openBranch, '开关按钮里应有展开态分支').toBeGreaterThan(-1);
    expect(upIndex, '展开态应渲染向上箭头').toBeGreaterThan(openBranch);
    expect(downIndex, '关闭态应渲染向下箭头').toBeGreaterThan(upIndex);
    // `{:else}` 之后只留一种关闭态图标，不再混入右箭头。
    expect(toggle.slice(downIndex)).not.toContain('<ChevronRight');
  });

  it('开关按钮的键盘 / aria 契约不变：type=button、tabindex=-1、aria-label 随展开态切换', async () => {
    const source = await readSource(COMBOBOX_SVELTE);
    const toggle = readToggleButton(source);

    expect(toggle).toContain('type="button"');
    expect(toggle).toContain('tabindex="-1"');
    expect(toggle).toContain('aria-label={open ? `收起${label}选项` : `展开${label}选项`}');
    expect(toggle).toContain('onpointerdown={(event) => event.preventDefault()}');
    // 展开状态只由 aria-expanded 表达（图标不抢可访问名）。
    expect(source).toContain('aria-expanded={open}');
    expect(source).toContain('role="combobox"');
    expect(source).toContain('aria-controls={listboxId}');
    expect(source).toContain('aria-activedescendant={activeDescendant}');
  });
});
