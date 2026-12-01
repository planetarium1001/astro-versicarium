import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  buildContentWriteRequestBody
} from '../src/components/admin/editor/shared/content-editor-client';
import {
  buildScopedContentWriteInput
} from '../src/components/admin/editor/shared/content-write-commit';
import { getAdminContentEntryPublicPath } from '../src/lib/admin-console/content-publish-checklist';

const read = (path: string): Promise<string> => readFile(path, 'utf8');
const SHELL_PATH = 'src/components/admin/editor/blog/EditorShell.svelte';
const CONTROLLER_PATH = 'src/components/admin/editor/blog/editor-shell-controller.ts';

const blogValues = {
  title: '标题',
  description: '摘要',
  date: '2026-11-05',
  publishedAt: '',
  updatedAt: '',
  tagsText: '',
  draft: true,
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
  badge: ''
};

describe('ac-3 弹窗保存：请求体不含 body、内存正文不被磁盘覆盖', () => {
  it('frontmatter 作用域的提交体没有 body 键', () => {
    const scoped = buildScopedContentWriteInput({
      scope: 'frontmatter',
      frontmatter: blogValues,
      body: '内存里的正文'
    });
    expect(Object.prototype.hasOwnProperty.call(scoped, 'body')).toBe(false);
    expect('body' in scoped).toBe(false);
  });

  it('真实请求体（POST /api/admin/content/entry/）也不带 body', () => {
    const scoped = buildScopedContentWriteInput({
      scope: 'frontmatter',
      frontmatter: blogValues,
      body: '内存里的正文'
    });
    const requestBody = buildContentWriteRequestBody({
      endpoint: '/api/admin/content/entry/',
      collection: 'blog',
      entryId: '2026-11-05-post',
      revision: 'r-1',
      frontmatter: scoped.frontmatter
    });
    expect(requestBody).not.toHaveProperty('body');
    expect(Object.keys(requestBody)).toEqual(['collection', 'entryId', 'revision', 'frontmatter']);
  });

  it('整条保存（页头 / 发布）仍然带 body', () => {
    const scoped = buildScopedContentWriteInput({
      scope: 'all',
      frontmatter: blogValues,
      body: '正文'
    });
    expect(scoped.body).toBe('正文');
    expect(
      buildContentWriteRequestBody({
        endpoint: '/api/admin/content/entry/',
        collection: 'blog',
        entryId: '2026-11-05-post',
        revision: 'r-1',
        frontmatter: scoped.frontmatter,
        body: scoped.body ?? ''
      })
    ).toHaveProperty('body', '正文');
  });

  it('EditorShell 把信息弹窗的保存接到 frontmatter 作用域', async () => {
    const shell = await read(SHELL_PATH);
    const controller = await read(CONTROLLER_PATH);
    expect(shell).toContain("onFrontmatterSave={() => void requestContentWrite('frontmatter')}");
    // 作用域化提交体与写回逻辑已抽到纯 .ts 控制器，断言仍在实现处。
    expect(controller).toContain('buildScopedContentWriteInput({');
    expect(controller).toContain('scope,');
    expect(controller).toContain('body: scopedBody');
    expect(controller).toContain('mergeWriteResultIntoEditorState({');
    // 页脚常驻「正文有未保存改动」。
    expect(shell).toContain('bodyDirty={bodyDirty}');
    const footer = await read('src/components/admin/editor/shared/EditorFooterActions.svelte');
    expect(footer).toContain('data-admin-body-dirty-hint');
    expect(footer).toContain('BODY_DIRTY_FOOTER_TEXT');
  });
});

describe('ac-20 发布是一等动作：页头徽标 / 发布按钮 / 回执地址', () => {
  it('页头渲染草稿徽标、发布按钮与前台查看链接', async () => {
    const menu = await read('src/components/admin/editor/shared/EditorActionMenu.svelte');
    expect(menu).toContain('data-admin-publish-badge={publishState}');
    expect(menu).toContain('data-admin-publish-button');
    expect(menu).toContain('data-admin-public-link');
    expect(menu).toContain('ADMIN_CONTENT_ACTION_COPY.publish');
    // 已发布态的「转为草稿」在更多菜单里，文案取常量。
    expect(menu).toContain('ADMIN_CONTENT_ACTION_COPY.unpublish');
    expect(menu).toContain('getPublishStateBadgeLabel(publishState)');
  });

  it('回执条地址与页头「前台查看」用同一个变量产出', async () => {
    const shell = await read(SHELL_PATH);
    const controller = await read(CONTROLLER_PATH);
    const banner = await read('src/components/admin/editor/blog/EditorPublishBanner.svelte');

    // 单一产出点：resolvedPublicHref 由 getAdminContentEntryPublicPath 计算（SSR 注入优先）。
    expect(shell).toContain('const resolvedPublicHref = $derived(');
    expect(shell).toContain('getAdminContentEntryPublicPath({');
    // 页头链接与回执链接都吃这一个值。
    expect(shell).toContain('publicHref={resolvedPublicHref}');
    expect(controller).toContain('href: getters.resolvedPublicHref()');
    expect(banner).toContain('href={publicHref}');
    // 回执条的展示路径由同一个 href 派生，禁止另算一份。
    expect(banner).toContain('getPublishReceiptText(receipt)');
    expect(getAdminContentEntryPublicPath({ collection: 'blog', entryId: '2026-11-05-a', slug: 'my-post' }))
      .toBe('/blog/my-post/');
  });

  it('发布对话框只把两个 blocker 当作阻断条件', async () => {
    const dialog = await read('src/components/admin/editor/blog/PublishDialog.svelte');
    expect(dialog).toContain('hasPublishBlocker(checklist)');
    expect(dialog).toContain('disabled={busy || blocked}');
    expect(dialog).toContain('data-admin-publish-confirm');
  });

  it('发布 = 一次只改 draft（可选 publishedAt）的整条保存', async () => {
    const controller = await read(CONTROLLER_PATH);
    expect(controller).toContain('buildPublishValues(state.frontmatter as never');
    expect(controller).toContain("const outcome = await requestContentWrite('all', intent);");
  });
});

describe('ac-21 冲突：未解决前不发写请求，解决后双方改动都保留', () => {
  it('写入管线先过冲突闸，再调 saveContentEntry', async () => {
    const controller = await read(CONTROLLER_PATH);
    const guardFnIndex = controller.indexOf('const guardConflict = (): boolean => {');
    const guardIndex = controller.indexOf('const requestContentWrite = async (');
    const guardCallIndex = controller.indexOf('if (guardConflict()) return', guardIndex);
    const saveCallIndex = controller.indexOf('await saveContentEntry({', guardIndex);

    expect(guardFnIndex).toBeGreaterThan(-1);
    expect(guardFnIndex).toBeLessThan(guardIndex);
    expect(controller.slice(guardFnIndex, guardIndex)).toContain('shouldBlockContentWrite(state.conflict)');
    expect(guardCallIndex).toBeGreaterThan(guardIndex);
    expect(saveCallIndex).toBeGreaterThan(guardCallIndex);
  });

  it('409 分支只记录冲突，不更新 revision / baseline（R1 的根因）', async () => {
    const shell = await read(CONTROLLER_PATH);
    const start = shell.indexOf('if (saveOutcome.status === 409 && latestValues) {');
    const end = shell.indexOf('return \'conflict\';', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const conflictBlock = shell.slice(start, end);
    expect(conflictBlock).toContain('state.conflict = buildContentWriteConflict({');
    expect(conflictBlock).not.toContain('currentRevision =');
    expect(conflictBlock).not.toContain('baselineFrontmatter =');
  });

  it('解决冲突：合并值 + 磁盘 revision，然后立即保存', async () => {
    const controller = await read(CONTROLLER_PATH);
    expect(controller).toContain('applyContentWriteConflict(');
    expect(controller).toContain('state.currentRevision = theirs.revision;');
    expect(controller).toContain('state.baselineFrontmatter = cloneValues(theirs.values as TValues);');
    expect(controller).toContain("const outcome = await requestContentWrite('all',");
  });

  it('冲突对话框渲染整体二选一与字段级只读 diff', async () => {
    const dialog = await read('src/components/admin/editor/blog/ConflictDialog.svelte');
    expect(dialog).toContain('data-admin-conflict-choice');
    expect(dialog).toContain('data-admin-conflict-both');
    expect(dialog).toContain('data-admin-conflict-theirs-only');
    expect(dialog).toContain('data-admin-conflict-mine-only');
    expect(dialog).toContain('onChoose');
    expect(dialog).toContain('copy.applyLabel');
  });
});

describe('ac-22 / 反馈：单一 live region 与备份接线', () => {
  it('页头是唯一 live region；页脚 / 预览条 / 问题面板都不再播报', async () => {
    const menu = await read('src/components/admin/editor/shared/EditorActionMenu.svelte');
    const footer = await read('src/components/admin/editor/shared/EditorFooterActions.svelte');
    const previewBar = await read('src/components/admin/editor/shared/PreviewStatusBar.svelte');
    const issues = await read('src/components/admin/editor/shared/WriteIssuesPanel.svelte');

    expect(menu.match(/role="status"/gu)).toHaveLength(1);
    expect(footer).not.toContain('role="status"');
    expect(previewBar).not.toContain('role="status"');
    expect(issues).not.toContain('role="status"');
  });

  it('PreviewStatusBar 不再显示原始 issue.path，也不渲染写入结果', async () => {
    const previewBar = await read('src/components/admin/editor/shared/PreviewStatusBar.svelte');
    expect(previewBar).not.toContain('{issue.path}');
    expect(previewBar).toContain('getWriteFieldLabel(issue.path)');
    expect(previewBar).not.toContain('writeResult');
  });

  it('EditorShell 接上 1 秒防抖备份、pagehide flush 与恢复白名单', async () => {
    const shell = await read(SHELL_PATH);
    const controller = await read(CONTROLLER_PATH);
    // 备份编排在纯 .ts 控制器，shell 只通过 initializeBackup/disposeBackup 接线。
    expect(controller).toContain('createEditorBackupScheduler({');
    expect(controller).toContain("window.addEventListener('pagehide', handlePageHide);");
    expect(controller).toContain('buildEditorRestoredValues(');
    expect(controller).toContain('isEditorLocalBackupWorthRestoring(');
    expect(controller).toContain('readEditorLocalBackup(window.localStorage, {');
    expect(shell).toContain('initializeBackup();');
    // 导航守卫先 flush 备份再 confirm。
    expect(shell).toContain('onBeforeGuard: flushEditorBackup,');
  });

  it('EditorBackupBanner 提供恢复 / 丢弃两个动作', async () => {
    const banner = await read('src/components/admin/editor/blog/EditorBackupBanner.svelte');
    expect(banner).toContain('data-admin-backup-restore');
    expect(banner).toContain('data-admin-backup-discard');
    expect(banner).toContain('aria-live="polite"');
  });

  it('快捷键绑定接到 Cmd/Ctrl+S 保存与 Cmd/Ctrl+Enter 发布', async () => {
    const controller = await read(CONTROLLER_PATH);
    expect(controller).toContain('bindEditorShortcuts({');
    expect(controller).toContain('resolveEditorShortcut(event, {');
    expect(controller).toContain('onAction: (action) => handleShortcutAction(action)');
  });
});

describe('ac-20 / 零新增接口：发布复用既有 entry 端点', () => {
  it('admin-api-paths 里没有新增发布 / 冲突端点', async () => {
    const paths = await read('src/lib/admin-console/admin-api-paths.ts');
    expect(paths.toLowerCase()).not.toContain('publish');
    expect(paths.toLowerCase()).not.toContain('conflict');
    expect(paths.toLowerCase()).not.toContain('backup');
  });

  it('编辑器里没有新增裸 fetch', async () => {
    const shell = await read(SHELL_PATH);
    const controller = await read(CONTROLLER_PATH);
    expect(shell).not.toContain('fetch(');
    // 写请求走共享 client，不手写 fetch。
    expect(controller).not.toContain('fetch(');
    expect(controller).toContain('saveContentEntry({');
  });
});
