import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  fillAdminThemeSettingsGroupCompatibilityDefaults
} from '../src/lib/admin-console/theme-shared';
import {
  DEFAULT_ENTRY_VERSION_NAME_MODE,
  ENTRY_VERSION_NAME_MODES
} from '../src/lib/entry-display';
import { toEditableThemeSettingsPayload } from '../src/lib/settings/editor';
import { resolveThemeSettings } from '../src/lib/settings/resolve';

const read = (relative: string) => readFile(path.join(process.cwd(), relative), 'utf8');

// form-codec 是浏览器模块（`@/` alias 只在 astro 构建期解析，vitest 没有 alias），不能 import；
// 这里按显式文件清单读取源码，守住「只有一个版本名称 select」这条接线。
const FORM_CODEC_FILES = [
  'context.ts',
  'home-intro.ts',
  'index.ts',
  'nav-social.ts',
  'previews.ts',
  'settings.ts'
] as const;
const readFormCodec = async (): Promise<string> => (
  await Promise.all(FORM_CODEC_FILES.map((name) => read(`src/scripts/admin-console/form-codec/${name}`)))
).join('\n');

describe('后台：条目版本名称唯一选项', () => {
  it('界面只保留一个版本名称 select，字段组合器已删除', async () => {
    const [uiSection, themeConsole, composer, section, css] = await Promise.all([
      read('src/components/admin/AdminUiSection.astro'),
      read('src/components/admin/AdminThemeDevConsole.astro'),
      readFormCodec(),
      read('src/lib/entry-display.ts'),
      read('src/styles/components/admin/theme/index.css')
    ]);

    expect(uiSection).toContain('id="ui-entry-version-name"');
    expect(uiSection).toContain('ENTRY_VERSION_NAME_MODE_OPTIONS');
    expect(themeConsole).not.toContain('AdminEntryFormatSection');
    expect(composer).toContain('inputEntryVersionName');
    expect(composer).not.toContain('entryFormat');
    expect(section).toContain("'before-label'");
    expect(section).toContain("'after-label'");
    expect(css).not.toContain('entry-format.css');
  });

  it('下拉框用字段组合标签，并在下方渲染三档实时预览', async () => {
    const [uiSection, section, composer, bindings, css] = await Promise.all([
      read('src/components/admin/AdminUiSection.astro'),
      read('src/lib/entry-display.ts'),
      readFormCodec(),
      read('src/scripts/admin-console/bindings.ts'),
      read('src/styles/components/admin/theme/form.css')
    ]);

    // 选项标签是结构组合，而不是“标题后（冒号 + 版本名称）”这类描述
    expect(section).toContain("'分类 · 标题 · 版本号'");
    expect(section).toContain("'分类 · 标题 : 版本名称 · 版本号'");
    expect(section).toContain("'分类 · 标题 · 版本号 · 版本名称'");
    expect(section).not.toContain('不显示版本名称');
    expect(section).not.toContain('标题后（冒号 + 版本名称）');

    // 下拉框下方有三档真实条目预览，使用公开条目组件与显式模式
    expect(uiSection).toContain('data-entry-version-preview');
    expect(uiSection).toContain('data-entry-version-preview-variant={option.id}');
    expect(uiSection).toContain('versionNameMode={option.id}');
    expect(uiSection).toContain('Versicarium 主题示例');
    // 预览只用主题自身做示例，避免引入第三方项目
    expect(uiSection).not.toContain('NixOS 发布看板');

    expect(composer).toContain('refreshEntryVersionPreview');
    expect(composer).toContain("preview.dataset.mode = mode");
    expect(bindings).toContain('inputEntryVersionName.addEventListener');
    expect(css).toContain('.admin-entry-version-preview');
  });

  it('旧组合器的文件已删除，演示设置不再写 entryFormat', async () => {
    const { access } = await import('node:fs/promises');
    const missing = [
      'src/lib/entry-format.ts',
      'src/components/EntryFormatLine.astro',
      'src/components/admin/AdminEntryFormatSection.astro',
      'src/scripts/admin-console/entry-format-composer.ts',
      'src/styles/components/admin/theme/entry-format.css'
    ];
    for (const file of missing) {
      await expect(access(path.join(process.cwd(), file))).rejects.toThrow();
    }

    const uiJson = JSON.parse(await read('src/data/settings/ui.json')) as Record<string, unknown>;
    expect(uiJson).not.toHaveProperty('entryFormat');
  });

  it('设置链路从类型到表单 codec 都使用 entryVersionName', async () => {
    const [controls, validation] = await Promise.all([
      read('src/scripts/admin-console/controls.ts'),
      read('src/scripts/admin-console/validation.ts')
    ]);

    // 读取层：默认值来自 entry-display 的三档枚举，非法值收敛到默认且来源标成 default。
    const defaults = resolveThemeSettings({}, {}, { heroImageExists: () => true });
    expect(defaults.settings.ui.entryVersionName).toBe(DEFAULT_ENTRY_VERSION_NAME_MODE);
    expect(defaults.sources.ui.entryVersionName).toBe('default');

    for (const mode of ENTRY_VERSION_NAME_MODES) {
      const resolved = resolveThemeSettings(
        { ui: { entryVersionName: mode } },
        {},
        { heroImageExists: () => true }
      );
      expect(resolved.settings.ui.entryVersionName).toBe(mode);
      expect(resolved.sources.ui.entryVersionName).toBe('new');
    }

    const invalid = resolveThemeSettings(
      { ui: { entryVersionName: 'sideways' } },
      {},
      { heroImageExists: () => true }
    );
    expect(invalid.settings.ui.entryVersionName).toBe(DEFAULT_ENTRY_VERSION_NAME_MODE);

    // 旧键只在兼容迁移里出现：读取比对前被丢弃，旧 ui.json 不会被判成 schema-mismatch。
    const editable = toEditableThemeSettingsPayload(defaults).settings;
    const compatible = fillAdminThemeSettingsGroupCompatibilityDefaults(
      'ui',
      { entryVersionName: DEFAULT_ENTRY_VERSION_NAME_MODE, entryFormat: { list: { tokens: [] } } },
      editable.ui
    ) as Record<string, unknown>;
    expect(compatible).not.toHaveProperty('entryFormat');
    expect(compatible.entryVersionName).toBe(DEFAULT_ENTRY_VERSION_NAME_MODE);

    for (const source of [controls, validation]) {
      expect(source).toMatch(/entryVersionName|inputEntryVersionName/);
      expect(source).not.toContain('entryFormat');
    }
  });
});
