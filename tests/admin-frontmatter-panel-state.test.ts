import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  createFrontmatterPanelState,
  frontmatterGroupDataKey,
  isFrontmatterPanelErrorState,
  isFrontmatterPanelOpen,
  isUserFrontmatterGroupToggle,
  reduceFrontmatterPanel,
  resolveFrontmatterGroupOpen,
  shouldResetFrontmatterGroupOpen,
  type FrontmatterPanelState
} from '../src/components/admin/editor/shared/frontmatter-panel-state';
import {
  readEditorPanelQuery,
  setEditorPanelQuery
} from '../src/components/admin/editor/shared/editor-panel-url';
import {
  getFrontmatterGroupForIssuePath,
  getInitialFrontmatterGroupOpen
} from '../src/lib/admin-console/frontmatter-layout';

const read = (path: string): Promise<string> => readFile(path, 'utf8');
const SHELL_PATH = 'src/components/admin/editor/blog/EditorShell.svelte';
const CONTROLLER_PATH = 'src/components/admin/editor/blog/editor-shell-controller.ts';
const DIALOGS_PATH = 'src/components/admin/editor/blog/EditorDialogs.svelte';
const ARTICLE_INFO_PATH = 'src/components/admin/editor/frontmatter/ArticleInfoDialog.svelte';

const openState = (overrides: Partial<FrontmatterPanelState> = {}): FrontmatterPanelState => ({
  ...createFrontmatterPanelState({ groupOpen: { time: true, publish: true, display: true } }),
  phase: 'open',
  ...overrides
});

describe('frontmatter panel state machine (ac-2)', () => {
  it('保存失败：进入 error-open 并展开第一个出错的组', () => {
    const next = reduceFrontmatterPanel(openState(), {
      type: 'reveal-issues',
      issueGroupIds: ['ownership', 'display']
    });

    expect(next.phase).toBe('error-open');
    expect(isFrontmatterPanelErrorState(next)).toBe(true);
    expect(next.revealGroupId).toBe('ownership');
    expect(next.groupOpen.ownership).toBe(true);
    // 其它组的展开状态不受影响。
    expect(next.groupOpen.display).toBe(true);
  });

  it('关闭后即便 issues 仍在也不会自己弹回来', () => {
    const failed = reduceFrontmatterPanel(openState(), {
      type: 'reveal-issues',
      issueGroupIds: ['ownership']
    });
    const closed = reduceFrontmatterPanel(failed, { type: 'close' });

    expect(closed.phase).toBe('closed');
    expect(isFrontmatterPanelOpen(closed)).toBe(false);

    // 只有「新的保存失败」才允许重开：noop / 改组展开都不改变 phase。
    expect(reduceFrontmatterPanel(closed, { type: 'noop' }).phase).toBe('closed');
    expect(reduceFrontmatterPanel(closed, { type: 'set-group-open', groupId: 'time', open: false }).phase)
      .toBe('closed');
    expect(reduceFrontmatterPanel(closed, { type: 'close' }).phase).toBe('closed');
  });

  it('下一次保存失败才重开并展开出错组', () => {
    const closed = reduceFrontmatterPanel(openState(), { type: 'close' });
    const reopened = reduceFrontmatterPanel(closed, { type: 'reveal-issues', issueGroupIds: ['seo'] });

    expect(reopened.phase).toBe('error-open');
    expect(reopened.groupOpen.seo).toBe(true);
  });

  it('保存成功清掉错误态，但不会打开已关闭的弹窗', () => {
    const failed = reduceFrontmatterPanel(openState(), { type: 'reveal-issues', issueGroupIds: ['time'] });
    const saved = reduceFrontmatterPanel(failed, { type: 'saved' });
    expect(saved.phase).toBe('open');
    expect(saved.revealGroupId).toBeNull();

    const closed = reduceFrontmatterPanel(failed, { type: 'close' });
    expect(reduceFrontmatterPanel(closed, { type: 'saved' }).phase).toBe('closed');
  });

  it('toggle 在关闭 / 打开之间切换，open 从关闭态进入', () => {
    const closed = createFrontmatterPanelState();
    expect(reduceFrontmatterPanel(closed, { type: 'toggle' }).phase).toBe('open');
    expect(reduceFrontmatterPanel(openState(), { type: 'toggle' }).phase).toBe('closed');
    expect(reduceFrontmatterPanel(closed, {
      type: 'open',
      groupOpen: { time: true }
    })).toMatchObject({ phase: 'open', groupOpen: { time: true } });
  });

  it('set-group-open 记录手动开合，不被保存失败覆盖其它组', () => {
    const state = reduceFrontmatterPanel(openState(), { type: 'set-group-open', groupId: 'display', open: false });
    const failed = reduceFrontmatterPanel(state, { type: 'reveal-issues', issueGroupIds: ['ownership'] });

    expect(failed.groupOpen.display).toBe(false);
    expect(failed.groupOpen.ownership).toBe(true);
  });

  it('关闭后不会被残留的出错组重新打开（与 shell 的出错组折算同源）', () => {
    const issueGroupIds: string[] = ['seriesOrder', 'tags[0]', 'versionGroup']
      .flatMap((path) => {
        const groupId = getFrontmatterGroupForIssuePath('blog', path);
        return groupId ? [groupId] : [];
      });

    const failed = reduceFrontmatterPanel(createFrontmatterPanelState(), {
      type: 'reveal-issues',
      issueGroupIds
    });
    const closed = reduceFrontmatterPanel(failed, { type: 'close' });

    // 失败当下：打开并展开第一个出错组（这里 issues 仍在）。
    expect(failed.phase).toBe('error-open');
    expect(failed.revealGroupId).toBe('ownership');
    expect(failed.groupOpen.ownership).toBe(true);
    // 用户关闭后：issues 没有变化也只是 noop，关闭态保持关闭。
    expect(closed.phase).toBe('closed');
    expect(isFrontmatterPanelOpen(closed)).toBe(false);
    expect(reduceFrontmatterPanel(closed, { type: 'noop' })).toMatchObject({ phase: 'closed' });
  });
});

describe('分组默认展开与手动开合（缺陷 2：默认展开被压住）', () => {
  const SIDEBAR_PATH = 'src/components/admin/editor/frontmatter/FrontmatterSidebar.svelte';

  const blogValues = (overrides: Record<string, unknown> = {}) => ({
    title: '徽标与版本组的边界',
    description: '',
    date: '2026-11-05',
    publishedAt: '',
    updatedAt: '',
    tagsText: '',
    draft: false,
    slug: '',
    versionGroup: '',
    versionLabel: '',
    versionName: '',
    versionSummary: '',
    versionOrder: '',
    series: '',
    seriesName: '',
    seriesOrder: '',
    ogImage: '',
    ogImageAlt: '',
    badge: '',
    ...overrides
  });

  const BLOG_GROUP_IDS = ['time', 'publish', 'display', 'ownership', 'seo'] as const;

  const resolveAll = (
    defaults: Readonly<Record<string, boolean>>,
    manual: Readonly<Record<string, boolean>>
  ): Record<string, boolean> =>
    Object.fromEntries(
      BLOG_GROUP_IDS.map((groupId) => [groupId, resolveFrontmatterGroupOpen({ groupId, defaults, manual })])
    );

  it('值加载完成后首屏默认展开与 getInitialFrontmatterGroupOpen 完全一致', () => {
    const loadedValues = blogValues({ series: 'theme-notes', seriesName: '主题搭建手记', ogImage: './og.webp' });
    const defaults = getInitialFrontmatterGroupOpen('blog', loadedValues);

    // 首屏 = 没有任何用户点击，manual 为空。
    expect(resolveAll(defaults, {})).toEqual({ ...defaults });

    // 「空表单 → 已加载」也不会污染：挂载时 `<details>` 会为已展开组发一次 toggle 回写，
    // 这类回写必须被过滤掉（否则 manual 会在第一次渲染时就冻住默认展开）。
    const manual: Record<string, boolean> = {};
    for (const groupId of BLOG_GROUP_IDS) {
      const nextOpen = defaults[groupId] ?? false;
      if (isUserFrontmatterGroupToggle({ groupId, nextOpen, defaults, manual })) {
        manual[groupId] = nextOpen;
      }
    }
    expect(manual).toEqual({});
    expect(resolveAll(defaults, manual)).toEqual({ ...defaults });

    // 值从空变成已加载（例如选中系列 → 归属组该展开）：程序化打开同样只是回写。
    const emptyDefaults = getInitialFrontmatterGroupOpen('blog', blogValues());
    expect(emptyDefaults.ownership).toBe(false);
    expect(defaults.ownership).toBe(true);
    expect(isUserFrontmatterGroupToggle({
      groupId: 'ownership',
      nextOpen: true,
      defaults,
      manual
    })).toBe(false);
    expect(resolveFrontmatterGroupOpen({ groupId: 'ownership', defaults, manual })).toBe(true);
  });

  it('用户手动折叠后不会被程序改回（回写、默认值变化都不算用户操作）', () => {
    const defaults = getInitialFrontmatterGroupOpen('blog', blogValues({ series: 'theme-notes' }));

    // 真实的用户动作：时间组从展开变成折叠。
    expect(isUserFrontmatterGroupToggle({ groupId: 'time', nextOpen: false, defaults, manual: {} }))
      .toBe(true);
    const manual = { time: false };
    expect(resolveFrontmatterGroupOpen({ groupId: 'time', defaults, manual })).toBe(false);

    // 之后浏览器为这次变化排队的回写（状态已经是 false）不算用户操作。
    expect(isUserFrontmatterGroupToggle({ groupId: 'time', nextOpen: false, defaults, manual })).toBe(false);

    // 默认值程序化变化（值被改动 / 重新载入）也不会把用户的选择改回去。
    const reloadedDefaults = getInitialFrontmatterGroupOpen(
      'blog',
      blogValues({ series: 'theme-notes', ogImage: './og.webp' })
    );
    expect(reloadedDefaults.time).toBe(true);
    expect(resolveFrontmatterGroupOpen({ groupId: 'time', defaults: reloadedDefaults, manual })).toBe(false);

    // 其它组不受影响：默认展开照旧。
    expect(resolveFrontmatterGroupOpen({ groupId: 'display', defaults: reloadedDefaults, manual })).toBe(true);
  });

  it('上层 reveal-issues 的覆盖只在用户没手动开合过时生效', () => {
    const defaults = getInitialFrontmatterGroupOpen('blog', blogValues());

    expect(resolveFrontmatterGroupOpen({
      groupId: 'ownership',
      defaults,
      overrides: { ownership: true },
      manual: {}
    })).toBe(true);
    // 用户先折叠 → 手动记录优先（保存失败的 reveal 也只写自己那一次）。
    expect(resolveFrontmatterGroupOpen({
      groupId: 'ownership',
      defaults,
      overrides: { ownership: true },
      manual: { ownership: false }
    })).toBe(false);
    // 没有默认、没有覆盖、没有手动时按收起处理（不会意外展开）。
    expect(resolveFrontmatterGroupOpen({ groupId: 'unknown', defaults, manual: {} })).toBe(false);
  });

  it('换条目才作废手动记录，同一条目内的值变化保留', () => {
    const first = frontmatterGroupDataKey('blog', '2026-11-05-theme-build-notes');
    const second = frontmatterGroupDataKey('blog', '2026-10-28-theme-build-notes');

    expect(shouldResetFrontmatterGroupOpen('', first)).toBe(true);
    expect(shouldResetFrontmatterGroupOpen(first, first)).toBe(false);
    expect(shouldResetFrontmatterGroupOpen(first, second)).toBe(true);
  });

  it('侧栏只用这两个纯函数判定展开：默认值来自布局，回写不进手动记录', async () => {
    const sidebar = await read(SIDEBAR_PATH);

    // 默认值不再手写布尔常量，而是从 resolveFrontmatterGroups 的 groups[].open 汇总。
    expect(sidebar).toContain('const groupDefaults = $derived<FrontmatterPanelGroupState>(');
    expect(sidebar).toContain('Object.fromEntries(resolved.groups.map((group) => [group.id, group.open] as const))');
    expect(sidebar).toContain('resolveFrontmatterGroupOpen({');
    expect(sidebar).toContain('isUserFrontmatterGroupToggle({');

    // onToggle 必须先过滤回写，再写 manual（顺序就是语义：先判用户，后记录）。
    const toggleHandler = sidebar.slice(
      sidebar.indexOf('const handleGroupToggle = (groupId: string, nextOpen: boolean) => {'),
      sidebar.indexOf('const getGroupIssues = (')
    );
    expect(toggleHandler).toContain('if (!isUserToggle) return;');
    expect(toggleHandler.indexOf('isUserFrontmatterGroupToggle('))
      .toBeLessThan(toggleHandler.indexOf('manualGroupOpen = { ...manualGroupOpen, [groupId]: nextOpen };'));

    // 模板里不再把 `group.open` 直接当默认值传，也不再无条件回写。
    expect(sidebar).not.toContain('open={isGroupOpen(group.id, group.open)}');
    expect(sidebar).not.toContain('onToggle={(next) => setGroupOpen(group.id, next)}');
    expect(sidebar.match(/open=\{isGroupOpen\(group\.id\)\}/gu)).toHaveLength(3);
    expect(sidebar.match(/onToggle=\{\(next\) => handleGroupToggle\(group\.id, next\)\}/gu)).toHaveLength(3);

    // 换条目的重置也走纯函数（key 由 collection:entryId 组成）。
    expect(sidebar).toContain('frontmatterGroupDataKey(collection, entryId)');
    expect(sidebar).toContain('shouldResetFrontmatterGroupOpen(lastGroupDataKey, key)');
  });
});

describe('ac-2 信息弹窗接线：壳层不再自动重开，失败分支只 reveal 一次', () => {
  it('EditorShell 删掉了「issues 非空就重开弹窗」的自动重开 effect', async () => {
    const shell = await read(SHELL_PATH);

    expect(shell).not.toContain('if (frontmatterIssueCount > 0 && !frontmatterPanelOpen)');
    expect(shell).not.toMatch(/\$effect\(\(\) => \{\s*if \(frontmatterIssueCount/u);
    // 面板开关只由状态机决定：壳层不再直接给布尔量赋值。
    expect(shell).not.toContain('frontmatterPanelOpen = false');
    expect(shell).not.toContain('frontmatterPanelOpen = true');
    // 状态机真的接进了壳层（而不是只被它自己的测试 import）。
    const controller = await read(CONTROLLER_PATH);
    expect(shell).toContain('createFrontmatterPanelState({');
    expect(controller).toContain('reduceFrontmatterPanel(getters.getFrontmatterPanel(), action)');
    expect(shell).toContain(
      'const frontmatterPanelOpen = $derived(isFrontmatterPanelOpen(frontmatterPanel));'
    );
  });

  it('打开 / 关闭 / 保存成功分别派发 open / close / saved', async () => {
    const controller = await read(CONTROLLER_PATH);
    const toggleIndex = controller.indexOf('const toggleFrontmatterPanel = (');
    const closeIndex = controller.indexOf('const closeFrontmatterPanel = (');
    const openIndex = controller.indexOf('const openFrontmatterPanel = (trigger');

    expect(toggleIndex).toBeGreaterThan(openIndex);
    expect(openIndex).toBeGreaterThan(closeIndex);
    const closeHandler = controller.slice(closeIndex, openIndex);
    const openHandler = controller.slice(openIndex, toggleIndex);

    expect(closeHandler).toContain("dispatchFrontmatterPanel({ type: 'close' })");
    expect(openHandler).toContain("dispatchFrontmatterPanel({ type: 'open' })");
    // 保存成功的路径派发 saved（关闭态下不会因此重新打开）。
    expect(controller).toContain("dispatchFrontmatterPanel({ type: 'saved' })");
  });

  it('保存失败分支按出错组 id 派发 reveal-issues', async () => {
    const controller = await read(CONTROLLER_PATH);
    const failureStart = controller.indexOf(
      "state.errors = saveOutcome.errors.length > 0 ? saveOutcome.errors : [WRITE_FEEDBACK['save-failed'].text];"
    );

    expect(failureStart).toBeGreaterThan(-1);
    const failureBlock = controller.slice(failureStart, controller.indexOf("return 'error';", failureStart));
    expect(failureBlock).toContain("type: 'reveal-issues',");
    expect(failureBlock).toContain('issueGroupIds: getFrontmatterIssueGroupIds(saveOutcome.issues)');
    // 只有带 frontmatter issue 的失败才 reveal（纯正文 / 网络失败不抢焦点）。
    expect(failureBlock).toContain('options.adapter.isFrontmatterIssuePath(issue.path)');

    // 出错组 id 由 issue.path 折算（与弹窗分组同源），不是手写常量。
    const helperStart = controller.indexOf('const getFrontmatterIssueGroupIds = ');
    const helperBlock = controller.slice(helperStart, controller.indexOf('// ---- 发布 / 冲突', helperStart));
    expect(helperStart).toBeGreaterThan(-1);
    expect(helperBlock).toContain('getFrontmatterGroupForIssuePath(options.collection, issue.path)');
    expect(helperBlock).toContain('groupIds.push(groupId)');
  });

  it('出错组经 EditorDialogs 传给 ArticleInfoDialog 的 revealGroupId / groupOpen', async () => {
    const shell = await read(SHELL_PATH);
    expect(shell).toContain('const frontmatterRevealGroupId = $derived(frontmatterPanel.revealGroupId);');
    expect(shell).toContain('const frontmatterGroupOpen = $derived(frontmatterPanel.groupOpen);');
    expect(shell).toContain('revealGroupId={frontmatterRevealGroupId}');
    expect(shell).toContain('groupOpen={frontmatterGroupOpen}');

    const dialogs = await read(DIALOGS_PATH);
    expect(dialogs).toContain('revealGroupId?: string | null;');
    expect(dialogs).toContain('groupOpen?: Readonly<Record<string, boolean>>;');
    expect(dialogs).toContain('{revealGroupId}');
    expect(dialogs).toContain('{groupOpen}');

    const articleInfo = await read(ARTICLE_INFO_PATH);
    expect(articleInfo).toContain('revealGroupId?: string | null;');
    expect(articleInfo).toContain('groupOpen?: Readonly<Record<string, boolean>>;');
    expect(articleInfo).toContain('{revealGroupId}');
    expect(articleInfo).toContain('{groupOpen}');
  });

  it('issue 路径折算到组 id：数组下标剥掉、未归组字段返回 null', () => {
    expect(getFrontmatterGroupForIssuePath('blog', 'seriesOrder')).toBe('ownership');
    expect(getFrontmatterGroupForIssuePath('blog', 'tags[0]')).toBe('display');
    expect(getFrontmatterGroupForIssuePath('blog', 'title')).toBeNull();
    expect(getFrontmatterGroupForIssuePath('projects', 'icon')).toBe('seo');
  });
});

describe('editor panel URL sync (ac-2)', () => {
  it('打开时写入 panel 与 group，保留其它查询参数', () => {
    const href = 'https://example.com/admin/content/blog/_edit/a/?foo=1';
    const opened = setEditorPanelQuery(href, 'info', 'ownership');

    expect(opened).toContain('panel=info');
    expect(opened).toContain('group=ownership');
    expect(opened).toContain('foo=1');
  });

  it('关闭时移除 panel 与 group，保留其它参数与 hash', () => {
    const href = 'https://example.com/admin/content/blog/_edit/a/?panel=info&group=ownership&foo=1#top';
    const closed = setEditorPanelQuery(href, null);

    expect(closed).not.toContain('panel=');
    expect(closed).not.toContain('group=');
    expect(closed).toContain('foo=1');
    expect(closed).toContain('#top');
  });

  it('相对地址输入返回相对地址', () => {
    const opened = setEditorPanelQuery('/admin/content/blog/_edit/a/?foo=1', 'info');
    expect(opened).toBe('/admin/content/blog/_edit/a/?foo=1&panel=info');
  });

  it('从地址读回面板状态，供刷新 / 深链恢复', () => {
    expect(readEditorPanelQuery('/x/?panel=info&group=seo')).toEqual({ panel: 'info', group: 'seo' });
    expect(readEditorPanelQuery('/x/?group=seo')).toEqual({ panel: null, group: 'seo' });
    expect(readEditorPanelQuery('/x/?panel=other')).toEqual({ panel: null, group: null });
  });
});
