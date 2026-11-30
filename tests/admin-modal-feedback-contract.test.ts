import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const readSource = async (file: string): Promise<string> =>
  readFile(path.join(process.cwd(), file), 'utf8');

const SIDEBAR = 'src/components/admin/editor/frontmatter/FrontmatterSidebar.svelte';
const INFO_DIALOG = 'src/components/admin/editor/frontmatter/ArticleInfoDialog.svelte';
const CREATE_DIALOG = 'src/components/admin/editor/frontmatter/AdminCreateEntryDialog.svelte';
const LIST_ACTIONS = 'src/components/admin/editor/list-actions/ContentListActions.svelte';

describe('info dialog feedback contract (ac-4)', () => {
  it('弹窗里没有「归档」开关（phantom 控件彻底删除）', async () => {
    const sidebar = await readSource(SIDEBAR);
    const dialog = await readSource(INFO_DIALOG);

    expect(sidebar).not.toContain('name="archive"');
    expect(dialog).not.toContain('name="archive"');
    expect(dialog).not.toContain('>归档<');
  });

  it('草稿状态只在页脚出现一次：侧栏 0 个 draft 控件，页脚 1 个 fieldset + 2 个 radio', async () => {
    const sidebar = await readSource(SIDEBAR);
    const dialog = await readSource(INFO_DIALOG);

    expect(sidebar.match(/name="draft"/gu)).toBeNull();

    const fieldsetStart = dialog.indexOf('data-dialog-draft-state');
    expect(fieldsetStart).toBeGreaterThan(-1);
    const fieldset = dialog.slice(fieldsetStart, dialog.indexOf('</fieldset>', fieldsetStart));
    expect(fieldset.match(/type="radio"/gu)).toHaveLength(2);
    expect(fieldset).toContain('name="draft"');
    expect(fieldset).toContain('value="draft"');
    expect(fieldset).toContain('value="published"');

    // 整个弹窗只有这两个 radio，不再有第二个状态控件。
    expect(dialog.match(/type="radio"/gu)).toHaveLength(2);
    expect(dialog).toContain('ADMIN_CONTENT_ACTION_COPY.draftBadge');
    expect(dialog).toContain('ADMIN_CONTENT_ACTION_COPY.publishedBadge');
  });

  it('页脚按钮文案取自常量：保存信息 / 还原信息', async () => {
    const dialog = await readSource(INFO_DIALOG);

    expect(dialog).toContain('ADMIN_CONTENT_ACTION_COPY.saveInfo');
    expect(dialog).toContain('ADMIN_CONTENT_ACTION_COPY.resetInfo');
    expect(dialog).toContain('title="只还原信息字段，不动正文"');
  });

  it('弹窗内可见 409 / 写盘失败：alert 与 status 双通道 + 正文未保存提示', async () => {
    const dialog = await readSource(INFO_DIALOG);

    expect(dialog).toContain('data-dialog-feedback');
    expect(dialog).toContain('data-dialog-errors');
    expect(dialog).toContain('role="alert"');
    expect(dialog).toContain('data-dialog-status');
    expect(dialog).toContain('role="status"');
    expect(dialog).toContain('aria-live="polite"');
    expect(dialog).toContain('data-dialog-body-hint');
    expect(dialog).toContain('正文有未保存改动');
  });

  it('遮罩不是可聚焦按钮，背景在打开时 inert', async () => {
    const dialog = await readSource(INFO_DIALOG);

    expect(dialog).toContain('tabindex="-1"');
    expect(dialog).toContain('aria-hidden="true"');
    expect(dialog).toContain('bindModalBackgroundInert');
  });

  it('弹窗排版为 2 列分组（不再 18 字段平铺）', async () => {
    const sidebar = await readSource(SIDEBAR);

    expect(sidebar).toContain('admin-frontmatter-grid');
    expect(sidebar).toContain('<AdminFieldGroup');
    expect(sidebar).not.toContain('admin-field-row');
    expect(sidebar).not.toContain('name="archive"');
  });

  it('列表弹窗标题 / 字段 aria / 新建文案都从 content-copy 取，不再自写字面量', async () => {
    const listActions = await readSource(LIST_ACTIONS);

    expect(listActions).toContain('ADMIN_CONTENT_COLLECTION_COPY[selectedCollection].infoDialogTitle');
    expect(listActions).toContain('ADMIN_CONTENT_COLLECTION_COPY[selectedCollection].fieldsAriaLabel');
    expect(listActions).toContain('ADMIN_CONTENT_ACTION_COPY.saveInfo');
    expect(listActions).toContain('AdminCreateEntryDialog');
    expect(listActions).not.toContain('CREATE_DIALOG_TITLES');
    expect(listActions).not.toContain('条目信息');
    expect(listActions).not.toContain('随笔字段');
    expect(listActions).not.toContain('检测到外部更新');
    expect(listActions).toContain('文件已被别处修改');
  });

  it('新建弹窗只问 3 个常驻输入 + 2 行派生预览，且固定草稿', async () => {
    const createDialog = await readSource(CREATE_DIALOG);

    // 常驻输入 = 共享的标题 + 日期（2 个）+ 每个集合 1 个归属输入 = 3 个。
    const blogBranchStart = createDialog.indexOf("{#if collection === 'blog'}");
    const devlogBranchStart = createDialog.indexOf("{:else if collection === 'devlog'}");
    const projectsBranchStart = createDialog.indexOf('{:else}', devlogBranchStart);
    const derivedStart = createDialog.indexOf('派生预览（只读）');

    const sharedFields = createDialog.slice(0, blogBranchStart);
    expect(sharedFields.match(/data-create-field(?!s)/gu)).toHaveLength(2);

    const blogBranch = createDialog.slice(blogBranchStart, devlogBranchStart);
    const devlogBranch = createDialog.slice(devlogBranchStart, projectsBranchStart);
    const projectsBranch = createDialog.slice(projectsBranchStart, derivedStart);
    for (const branch of [blogBranch, devlogBranch, projectsBranch]) {
      expect(branch.match(/data-create-field(?!s)/gu)).toHaveLength(1);
    }
    expect(createDialog).toContain('data-create-derived-source');
    expect(createDialog).toContain('data-create-derived-public');
    expect(createDialog).toContain('draft: true');
    expect(createDialog).toContain('ADMIN_CONTENT_COLLECTION_COPY[collection].createLabel');
    // 错误只露中文说明，不露字段键名。
    expect(createDialog).not.toContain('frontmatter.title');
    expect(createDialog).not.toContain('entryId 不能');
  });

  it('内容区 scope 标签统一为「全部内容区」', async () => {
    const routes = await readSource('src/lib/admin-console/content-routes.ts');
    expect(routes).toContain("{ value: 'all', label: '全部内容区' }");
    expect(routes).not.toContain("label: '全部内容'");
  });
});
