import { describe, expect, it } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const readSource = async (file: string): Promise<string> =>
  readFile(path.join(process.cwd(), file), 'utf8');

const FRONTMATTER_DIR = 'src/components/admin/editor/frontmatter';
const SIDEBAR = `${FRONTMATTER_DIR}/FrontmatterSidebar.svelte`;
const FIELD_GROUP = `${FRONTMATTER_DIR}/AdminFieldGroup.svelte`;
const INFO_DIALOG = `${FRONTMATTER_DIR}/ArticleInfoDialog.svelte`;
const FRONTMATTER_CSS = 'src/styles/components/admin/content/editor/frontmatter.css';
const GROUPS_CSS = 'src/styles/components/admin/content/editor/frontmatter-groups.css';
const FRONTMATTER_LAYOUT = 'src/lib/admin-console/frontmatter-layout.ts';

/** 从 `<aside` 起截到第一个 `>`，用来读根节点属性（css 选择器开关挂在这里）。 */
const readAsideOpenTag = (source: string): string => {
  const start = source.indexOf('<aside');
  const end = source.indexOf('>', start);
  return source.slice(start, end);
};

/** 截出某个 group 分支（到下一个 `{:else if` 或 `</AdminFieldGroup>`）。 */
const readGroupBranch = (source: string, groupId: string): string => {
  const marker = `group.id === '${groupId}'`;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`未找到分组分支：${groupId}`);
  const tail = source.slice(start + marker.length);
  const nextBranch = tail.indexOf("{:else if group.id === '");
  const close = tail.indexOf('</AdminFieldGroup>');
  const candidates = [nextBranch, close].filter((index) => index > -1);
  return source.slice(start, start + marker.length + Math.min(...candidates));
};

describe('frontmatter dialog 缺陷回归（ac-1 / ac-24）', () => {
  it('所有 frontmatter 组件都不再把工厂函数传给 $derived（devlog 弹窗整页打不开的根因）', async () => {
    const files = (await readdir(path.join(process.cwd(), FRONTMATTER_DIR)))
      .filter((file) => file.endsWith('.svelte'))
      .sort();

    for (const file of files) {
      const source = await readSource(`${FRONTMATTER_DIR}/${file}`);
      // `$derived(表达式)` 的值是表达式本身：传 `() => {...}` 会让调用方拿到函数。
      const factoryPattern = /\$derived<[^>]*>\(\s*\(\s*\)\s*=>/u;
      expect(source, file).not.toMatch(factoryPattern);
    }

    const sidebar = await readSource(SIDEBAR);
    expect(sidebar).toContain('const projectItems = $derived.by<ComboboxItem[]>');
    expect(sidebar).not.toContain('const projectItems = $derived<ComboboxItem[]>(() =>');
  });

  it('折叠组 caret 有真实图标（chevron-right 不在共享图标表里，必须直接引用 lucide）', async () => {
    const fieldGroup = await readSource(FIELD_GROUP);

    expect(fieldGroup).toContain("import ChevronRight from '@lucide/svelte/icons/chevron-right'");
    const caretStart = fieldGroup.indexOf('admin-frontmatter-group__caret');
    const caretEnd = fieldGroup.indexOf('</span>', caretStart);
    expect(caretStart).toBeGreaterThan(-1);
    expect(fieldGroup.slice(caretStart, caretEnd)).toContain('<ChevronRight');

    const groupsCss = await readSource(GROUPS_CSS);
    // 展开态除了旋转箭头，还必须有底色第二信号。
    expect(groupsCss).toContain('.admin-frontmatter-group[open] .admin-frontmatter-group__caret');
    expect(groupsCss).toContain('.admin-frontmatter-group[open] > .admin-frontmatter-group__summary');
  });

  it('组头摘要把全文挂到 title（截断后可悬停查看）', async () => {
    const fieldGroup = await readSource(FIELD_GROUP);
    expect(fieldGroup).toMatch(/admin-frontmatter-group__digest[^>]*title=\{summary\}/u);
  });
});

describe('frontmatter dialog 网格与密度契约（ac-19 / ac-20 / ac-22 / ac-23 / ac-27）', () => {
  it('博客域组体是 6 轨，projects / devlog 仍 2 轨（由集合属性切换）', async () => {
    const sidebar = await readSource(SIDEBAR);
    const groupsCss = await readSource(GROUPS_CSS);

    expect(readAsideOpenTag(sidebar)).toContain('data-frontmatter-collection={collection}');
    expect(groupsCss).toContain(
      ".admin-editor-frontmatter[data-frontmatter-collection='blog'] .admin-frontmatter-group__body"
    );
    expect(groupsCss).toMatch(
      /\.admin-editor-frontmatter\[data-frontmatter-collection='blog'\] \.admin-frontmatter-group__body \{\s*grid-template-columns: repeat\(6, minmax\(0, 1fr\)\);/u
    );
    // 基网格必须保留 2 轨：projects / devlog 没有这些 span class。
    expect(groupsCss).toMatch(/\.admin-frontmatter-group__body \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/u);
  });

  it('span 语义由字段值决定：tag ⅔、badge ⅓、版本三件 ⅓、分享图两个 ½', async () => {
    const sidebar = await readSource(SIDEBAR);

    expect(readGroupBranch(sidebar, 'display')).toContain('admin-field--two-thirds');
    expect(readGroupBranch(sidebar, 'display')).toContain('admin-field--third');
    expect(readGroupBranch(sidebar, 'ownership')).toContain('admin-field--half');
    expect(readGroupBranch(sidebar, 'ownership')).toMatch(/admin-field--third[^>]*getIssue\('versionOrder'\)/u);
    expect(readGroupBranch(sidebar, 'ownership')).toMatch(/admin-field--third[^>]*getIssue\('versionLabel'\)/u);
    expect(readGroupBranch(sidebar, 'ownership')).toMatch(/admin-field--third[^>]*getIssue\('versionName'\)/u);
    expect(readGroupBranch(sidebar, 'seo')).toMatch(/admin-field--half[^>]*getIssue\('ogImage'\)/u);
    expect(readGroupBranch(sidebar, 'seo')).toMatch(/admin-field--half[^>]*getIssue\('ogImageAlt'\)/u);
  });

  it('密度值：标签行高 1.3、组体 gap 8 / padding-bottom 8、组头 30、hint 1.4', async () => {
    const css = await readSource(FRONTMATTER_CSS);
    const groupsCss = await readSource(GROUPS_CSS);

    expect(css).toMatch(/\.admin-editor-frontmatter \.admin-field__label \{\s*line-height: 1\.3;/u);
    expect(groupsCss).toMatch(/\.admin-frontmatter-group__body \{[^}]*gap: 8px 14px;/u);
    expect(groupsCss).toMatch(/\.admin-frontmatter-group__body \{[^}]*padding: 2px 10px 8px;/u);
    expect(groupsCss).toMatch(/\.admin-frontmatter-group__summary \{[^}]*min-height: 30px;/u);
    expect(groupsCss).toMatch(/\.admin-frontmatter-group__hint \{[^}]*line-height: 1\.4;/u);
  });

  it('页脚不再占两行：状态说明并入 title、legend sr-only、padding-block 8', async () => {
    const dialog = await readSource(INFO_DIALOG);
    const css = await readSource(FRONTMATTER_CSS);

    expect(dialog).not.toContain('admin-dialog-draft-state__hint');
    expect(dialog).toContain('<legend class="admin-sr-only">状态</legend>');
    expect(dialog).toContain(
      'title="只有草稿和已发布两种状态；改动不会自动转草稿，保存会记一次更新时间。发布动作在编辑页页头。"'
    );
    // 测试红线不动：页脚仍恰好 1 个 fieldset + 2 个 radio。
    expect(dialog.match(/<fieldset/gu)).toHaveLength(1);
    expect(dialog.match(/type="radio"/gu)).toHaveLength(2);

    expect(css).toMatch(/\.admin-editor-frontmatter-popover__actions \{[^}]*padding-block: 8px;/u);
  });

  it('发布不再是独立分组：状态只在页脚 radio + 时间组摘要里出现一次', async () => {
    const [sidebar, layout, dialog] = await Promise.all([
      readSource(SIDEBAR),
      readSource(FRONTMATTER_LAYOUT),
      readSource(INFO_DIALOG)
    ]);
    const groupsCss = await readSource(GROUPS_CSS);

    // 侧栏不再有 publish 分支：发布动作在编辑页页头，状态由页脚 radio 表达，
    // 组头再放一行「发布 / 已发布」就是同一语义出现三次。
    expect(sidebar).not.toContain("group.id === 'publish'");
    // 布局里也没有 publish 组（三个集合都不再声明该组）。
    expect(layout).not.toContain("id: 'publish'");
    expect(layout).not.toContain('summarizePublishGroup');
    expect(layout).not.toContain("case 'publish':");
    // 状态仍然可见：时间组摘要保留「草稿 / 已发布」，页脚 radio 保留两种状态。
    expect(layout).toContain('ADMIN_CONTENT_ACTION_COPY.draftBadge');
    expect(dialog).toContain('ADMIN_CONTENT_ACTION_COPY.draftBadge');
    expect(dialog).toContain('ADMIN_CONTENT_ACTION_COPY.publishedBadge');
    // `:empty` 兜底样式保留：其它组仍可能在无字段时留空组体。
    expect(groupsCss).toContain('.admin-frontmatter-group__body:empty');
  });

  it('窄屏 390：面板取消 18px 外框、跨列语义退化为整行', async () => {
    const groupsCss = await readSource(GROUPS_CSS);
    const narrowStart = groupsCss.indexOf('@media (max-width: 680px)');
    expect(narrowStart).toBeGreaterThan(-1);
    const narrow = groupsCss.slice(narrowStart);

    expect(narrow).toContain('--admin-modal-padding: 0;');
    expect(narrow).toMatch(/admin-field--two-thirds,\s*\.admin-frontmatter-group__body > \.admin-field--half/u);
    expect(narrow).toMatch(/admin-frontmatter-group__summary \{[^}]*--admin-tap-min/u);
  });
});

describe('frontmatter dialog 横向抗压（ac-25）', () => {
  it('长标签不撑开容器、长公开地址可断行', async () => {
    const css = await readSource(FRONTMATTER_CSS);

    expect(css).toMatch(/\.admin-editor-frontmatter \.admin-frontmatter-tags-input \{[^}]*min-width: 0;/u);
    expect(css).toMatch(/\.admin-editor-frontmatter \.admin-frontmatter-tags-input \{[^}]*max-width: 100%;/u);
    expect(css).toMatch(/\.admin-frontmatter-group__hint code \{\s*overflow-wrap: anywhere;/u);
    // 结构性兜底：字段网格单轨 minmax(0, 1fr)，隐式 auto 轨道不再被长串撑开。
    expect(css).toMatch(/\.admin-editor-frontmatter \.admin-field \{[^}]*grid-template-columns: minmax\(0, 1fr\);/u);
  });
});
