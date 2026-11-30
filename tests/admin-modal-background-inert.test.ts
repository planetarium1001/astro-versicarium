// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  bindModalBackgroundInert,
  collectModalBackgroundTargets,
  MODAL_BACKGROUND_INERT_ATTRIBUTE
} from '../src/scripts/admin-console/modal-background-inert';

const mountPanel = (container: Element): HTMLElement => {
  const panel = document.createElement('div');
  panel.className = 'admin-modal__panel';
  container.append(panel);
  return panel;
};

/** 列表页结构：弹窗挂在页头 slot 里，背景是页头的兄弟子树。 */
const buildListPageDom = (): { panel: HTMLElement; background: HTMLElement[] } => {
  document.body.innerHTML = '';
  const page = document.createElement('main');
  page.className = 'admin-content-page';
  const header = document.createElement('header');
  header.className = 'admin-content-page__head';
  const body = document.createElement('div');
  body.className = 'admin-content-page__body';
  const footer = document.createElement('footer');
  page.append(header, body, footer);
  document.body.append(page);

  const panel = mountPanel(header);
  return { panel, background: [body, footer] };
};

/** 编辑页结构：弹窗挂在 `.admin-shell` 内部的 main 里，背景是侧栏。 */
const buildEditorDom = (): { panel: HTMLElement; background: HTMLElement[] } => {
  document.body.innerHTML = '';
  const shell = document.createElement('div');
  shell.className = 'admin-shell';
  const nav = document.createElement('nav');
  nav.className = 'admin-shell__nav';
  const main = document.createElement('div');
  main.className = 'admin-shell__main';
  shell.append(nav, main);
  document.body.append(shell);

  const panel = mountPanel(main);
  return { panel, background: [nav] };
};

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('modal background inert (ac-1)', () => {
  it('列表页：每一层父级的兄弟子树都被收集，且不含面板自身', () => {
    const { panel, background } = buildListPageDom();

    const targets = collectModalBackgroundTargets(panel);

    expect(targets.length).toBeGreaterThan(0);
    expect(targets).not.toContain(panel);
    expect(targets.some((target) => target.contains(panel))).toBe(false);
    for (const element of background) expect(targets).toContain(element);
  });

  it('编辑页 .admin-shell 内：侧栏被收集，面板与其祖先不被 inert', () => {
    const { panel, background } = buildEditorDom();

    const targets = collectModalBackgroundTargets(panel);

    for (const element of background) expect(targets).toContain(element);
    expect(targets).not.toContain(panel);
    expect(targets).not.toContain(panel.parentElement);
  });

  it('绑定后背景得到 inert 属性，清理后恢复', () => {
    const { panel, background } = buildListPageDom();

    const release = bindModalBackgroundInert(panel);

    expect(background.every((element) => element.hasAttribute(MODAL_BACKGROUND_INERT_ATTRIBUTE))).toBe(true);
    expect(panel.hasAttribute(MODAL_BACKGROUND_INERT_ATTRIBUTE)).toBe(false);
    expect(panel.parentElement?.hasAttribute(MODAL_BACKGROUND_INERT_ATTRIBUTE)).toBe(false);

    release();

    expect(background.every((element) => element.hasAttribute(MODAL_BACKGROUND_INERT_ATTRIBUTE))).toBe(false);
  });

  it('已有的 inert 元素保持原状（不抢别人的属性）', () => {
    const { panel } = buildListPageDom();
    const preInert = document.createElement('div');
    preInert.setAttribute('inert', '');
    document.body.append(preInert);

    const release = bindModalBackgroundInert(panel);
    expect(preInert.hasAttribute('inert')).toBe(true);

    release();
    expect(preInert.hasAttribute('inert')).toBe(true);
  });

  it('没有面板时安全返回空数组与空清理函数', () => {
    expect(collectModalBackgroundTargets(null)).toEqual([]);
    expect(collectModalBackgroundTargets(undefined)).toEqual([]);
    expect(() => bindModalBackgroundInert(null)()).not.toThrow();
  });
});
