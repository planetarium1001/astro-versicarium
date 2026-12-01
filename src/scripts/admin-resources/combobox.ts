import { fuzzyScore } from './format';
import { requireElement } from './dom';
import type { FilterOption } from './types';

/** 目录/版本/目录筛选的组合框：输入联想 + 键盘选择 + 清除。 */
export class ResourceCombobox {
  readonly root: HTMLElement;
  readonly input: HTMLInputElement;
  readonly hidden: HTMLInputElement;
  readonly menu: HTMLUListElement;
  readonly clear: HTMLButtonElement;
  readonly label: string;
  private options: FilterOption[] = [];
  private selected = '';
  private onSelect: (option: FilterOption | null) => void;
  private activeIndex = 0;
  private readonly onDocumentClick: (event: Event) => void;

  constructor(root: HTMLElement, label: string, onSelect: (option: FilterOption | null) => void) {
    this.root = root;
    this.label = label;
    this.onSelect = onSelect;
    this.input = requireElement<HTMLInputElement>(root, 'input[role="combobox"]', `${label}组合框输入`);
    this.hidden = requireElement<HTMLInputElement>(root, 'input[type="hidden"]', `${label}组合框取值`);
    this.menu = requireElement<HTMLUListElement>(root, '.resources-combobox__menu', `${label}组合框菜单`);
    this.clear = requireElement<HTMLButtonElement>(root, '.resources-combobox__clear', `${label}组合框清除`);

    this.input.addEventListener('focus', () => this.open());
    this.input.addEventListener('input', () => {
      this.hidden.value = '';
      this.selected = '';
      this.clear.hidden = true;
      this.open();
    });
    this.input.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.input.addEventListener('change', () => this.commitRaw());
    this.clear.addEventListener('click', () => {
      this.input.value = '';
      this.hidden.value = '';
      this.selected = '';
      this.clear.hidden = true;
      this.close();
      this.onSelect(null);
    });

    this.onDocumentClick = (event) => {
      if (this.root.contains(event.target as Node)) return;
      this.close();
    };
    root.ownerDocument.addEventListener('click', this.onDocumentClick);
  }

  /** 显式解绑 `document` 级监听，供 `initResources` 返回 teardown。 */
  destroy(): void {
    this.root.ownerDocument.removeEventListener('click', this.onDocumentClick);
  }

  setOptions(options: readonly FilterOption[], value: string): void {
    this.options = [...options];
    this.selected = value;
    const current = this.options.find((option) => option.value === value);
    this.input.value = current?.label ?? value;
    this.hidden.value = value;
    this.clear.hidden = !value;
  }

  private getFiltered(): FilterOption[] {
    const query = this.input.value.trim();
    if (this.hidden.value && query === (this.options.find((option) => option.value === this.selected)?.label ?? this.selected)) {
      return this.options;
    }
    return this.options
      .map((option) => ({
        option,
        score: fuzzyScore(`${option.label} ${option.versionGroup ?? ''} ${option.entryId ?? ''}`, query)
      }))
      .filter((entry) => entry.score >= 0)
      .sort((left, right) => right.score - left.score || left.option.label.localeCompare(right.option.label, 'zh-CN'))
      .slice(0, 10)
      .map((entry) => entry.option);
  }

  private open(): void {
    const filtered = this.getFiltered();
    this.menu.replaceChildren();
    if (filtered.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'resources-combobox__empty';
      empty.textContent = '没有匹配项，可直接输入后回车';
      this.menu.append(empty);
    } else {
      filtered.forEach((option, index) => {
        const item = document.createElement('li');
        item.className = 'resources-combobox__option';
        item.role = 'option';
        item.dataset.value = option.value;
        item.setAttribute('aria-selected', index === this.activeIndex ? 'true' : 'false');
        const label = document.createElement('span');
        label.className = 'resources-combobox__option-label';
        label.textContent = option.label;
        const meta = document.createElement('span');
        meta.className = 'resources-combobox__option-meta';
        meta.textContent = [option.versionGroup, option.entryId, `${option.count} 个资源`].filter(Boolean).join(' · ');
        item.append(label, meta);
        item.addEventListener('mousedown', (event) => {
          event.preventDefault();
          this.choose(option);
        });
        this.menu.append(item);
      });
    }
    this.menu.hidden = false;
    this.input.setAttribute('aria-expanded', 'true');
    this.activeIndex = 0;
  }

  private close(): void {
    this.menu.hidden = true;
    this.input.setAttribute('aria-expanded', 'false');
  }

  private choose(option: FilterOption): void {
    this.selected = option.value;
    this.input.value = option.label;
    this.hidden.value = option.value;
    this.clear.hidden = false;
    this.close();
    this.onSelect(option);
  }

  private commitRaw(): void {
    const value = this.input.value.trim();
    if (!value) {
      this.onSelect(null);
      return;
    }
    const exact = this.options.find((option) => option.label === value || option.value === value);
    if (exact) {
      this.choose(exact);
      return;
    }
    this.hidden.value = value;
    this.selected = value;
    this.clear.hidden = false;
    this.onSelect({ value, label: value, count: 0 });
  }

  private onKeyDown(event: KeyboardEvent): void {
    const options = this.getFiltered();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.activeIndex = Math.min(options.length - 1, this.activeIndex + 1);
      this.open();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.activeIndex = Math.max(0, this.activeIndex - 1);
      this.open();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = options[this.activeIndex];
      if (option) this.choose(option);
      else this.commitRaw();
    } else if (event.key === 'Escape') {
      this.close();
    }
  }
}
