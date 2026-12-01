/**
 * settings 的「IO 层」：唯一读文件 / 缓存 / revision / 读取诊断的模块。
 *
 * FUNC-04：解析逻辑全在 `resolve.ts`（纯函数），这里只负责
 * - 按组读 `src/data/settings/*.json`（`ThemeSettingsGroupReader` 可注入，测试用内存 reader）；
 * - 模块级缓存（开关是 `createThemeSettingsResolver` 的工厂参数，不在解析器里读 `import.meta.env`）；
 * - revision（sha1 of editable snapshot）与读取诊断；
 * - favicon / 备案图标的文件存在性探测（`public.ts` 保持零 node 依赖）。
 *
 * `theme-settings.ts` barrel 只 re-export 这里的同名入口，57 个导入点不感知拆分。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { site as legacySite } from '../../../site.config.mjs';
import { getAdminThemeSettingsGroupFileName } from '../admin-console/theme-shared/change-preview';
import { isRecord } from '../is-record';
import { cloneThemeSettingsReadDiagnostics } from './defaults';
import { createThemeSettingsReadDiagnostic, toReadErrorDetail } from './diagnostics';
import {
  THEME_SETTINGS_INVALID_MESSAGE,
  buildEditableThemeSettingsSnapshot,
  collectThemeSettingsSchemaDiagnostics,
  hashEditableThemeSettingsSnapshot,
  toEditableThemeSettingsPayload
} from './editor';
import { buildSiteFaviconLinks, buildSiteFilingIcon, type PublicAssetExists } from './public';
import { resolveThemeSettings } from './resolve';
import {
  SETTINGS_FILE_GROUPS,
  type SiteFaviconLink,
  type SiteFaviconSettings,
  type ThemeSettingsEditablePayload,
  type ThemeSettingsEditableState,
  type ThemeSettingsFileGroup,
  type ThemeSettingsLegacySources,
  type ThemeSettingsRawSources,
  type ThemeSettingsReadDiagnostic,
  type ThemeSettingsResolveDeps,
  type ThemeSettingsResolved,
  type ThemeSettingsSourceFailure
} from './schema';

const DEFAULT_SETTINGS_DIR = join(process.cwd(), 'src', 'data', 'settings');
const INTERNAL_TEST_SETTINGS_DIR_ENV = 'ASTRO_WHONO_INTERNAL_TEST_SETTINGS_DIR';
const INTERNAL_TEST_SETTINGS_FLAG_ENV = 'ASTRO_WHONO_INTERNAL_TEST_SETTINGS';

const isInternalThemeSettingsDirOverrideEnabled = (): boolean =>
  process.env[INTERNAL_TEST_SETTINGS_FLAG_ENV] === '1' || process.env.VITEST === 'true';

const resolveInternalThemeSettingsDirOverride = (): string | null => {
  if (!isInternalThemeSettingsDirOverrideEnabled()) return null;
  const rawValue = process.env[INTERNAL_TEST_SETTINGS_DIR_ENV]?.trim();
  return rawValue ? rawValue : null;
};

export const getThemeSettingsDir = (): string =>
  resolveInternalThemeSettingsDirOverride() ?? DEFAULT_SETTINGS_DIR;

export const getThemeSettingsFilePath = (group: ThemeSettingsFileGroup): string =>
  join(getThemeSettingsDir(), getAdminThemeSettingsGroupFileName(group));

/** 单组读取结果：`value === undefined` 表示文件不存在（合法，回落默认值）。 */
export type ThemeSettingsGroupReadResult =
  | { ok: true; value: Record<string, unknown> | undefined }
  | { ok: false; code: ThemeSettingsSourceFailure['code']; detail?: string };

/** 注入点：按组读 settings JSON。测试可用内存 reader 替换整条 IO。 */
export type ThemeSettingsGroupReader = (group: ThemeSettingsFileGroup) => ThemeSettingsGroupReadResult;

const readSettingsFileGroup: ThemeSettingsGroupReader = (group) => {
  const filePath = getThemeSettingsFilePath(group);
  if (!existsSync(filePath)) return { ok: true, value: undefined };

  try {
    const raw = readFileSync(filePath, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      console.warn(`[astro-whono] Failed to parse ${filePath}:`, error);
      return { ok: false, code: 'invalid-json', detail: toReadErrorDetail(error) };
    }

    if (!isRecord(parsed)) {
      console.warn(`[astro-whono] Invalid settings root for ${filePath}: expected JSON object`);
      return { ok: false, code: 'invalid-root' };
    }

    return { ok: true, value: parsed };
  } catch (error) {
    console.warn(`[astro-whono] Failed to read ${filePath}:`, error);
    return { ok: false, code: 'read-failed', detail: toReadErrorDetail(error) };
  }
};

/** 默认 reader：真实文件系统。 */
export const createFileThemeSettingsReader = (): ThemeSettingsGroupReader => readSettingsFileGroup;

export interface ThemeSettingsSourceSnapshot {
  raw: ThemeSettingsRawSources;
  failures: ThemeSettingsSourceFailure[];
}

/**
 * 按 `SETTINGS_FILE_GROUPS` 顺序读五组 settings，聚合成「原始 JSON + 失败清单」。
 *
 * IO 全部经 `reader`；本函数本身不 import fs，也不做任何归一化。
 */
export const readThemeSettingsSources = (
  reader: ThemeSettingsGroupReader = readSettingsFileGroup
): ThemeSettingsSourceSnapshot => {
  const raw: ThemeSettingsRawSources = {};
  const failures: ThemeSettingsSourceFailure[] = [];

  for (const group of SETTINGS_FILE_GROUPS) {
    const result = reader(group);
    if (result.ok) {
      if (result.value) raw[group] = result.value;
      continue;
    }
    failures.push({
      group,
      code: result.code,
      ...(result.detail === undefined ? {} : { detail: result.detail })
    });
  }

  return { raw, failures };
};

/** legacy 来源：`site.config.mjs` 里迁移前的站点身份/品牌配置。 */
const legacySourcesFromSiteConfig = (): ThemeSettingsLegacySources => ({
  siteTitle: legacySite.title,
  siteDescription: legacySite.description,
  shellBrandTitle: legacySite.brandTitle,
  bitsAuthorName: legacySite.author,
  bitsAuthorAvatar: legacySite.authorAvatar
});

/** hero 图片存在性：与原实现一致，只看当前工作目录。 */
const cwdFileExists = (localPath: string): boolean =>
  existsSync(join(process.cwd(), ...localPath.split('/')));

/**
 * 公开资源（favicon / 备案图标）存在性：支持测试用的项目根覆盖，
 * 与原 `resolveRenderableFaviconPath` 的 `ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT` 语义一致。
 */
const publicAssetFileExists: PublicAssetExists = (localPath) => {
  const projectRoot = process.env.ASTRO_WHONO_INTERNAL_TEST_PROJECT_ROOT?.trim() || process.cwd();
  return existsSync(join(projectRoot, ...localPath.split('/')));
};

export interface ThemeSettingsResolverOptions {
  /**
   * 模块级缓存开关（工厂参数）：
   * 生产打开（`import.meta.env.PROD`），DEV / 测试关闭，避免手改 settings 后读到旧值。
   */
  cache: boolean;
  /** 按组读取器；省略时读真实文件系统。 */
  reader?: ThemeSettingsGroupReader;
  /** legacy 来源；省略时取 `site.config.mjs`。 */
  legacy?: ThemeSettingsLegacySources;
  /** hero 图片存在性探测；省略时按当前工作目录读真实文件。 */
  heroImageExists?: ThemeSettingsResolveDeps['heroImageExists'];
  /** `SITE_TIMEZONE` 的当前值；省略时每次读取 `process.env`（与 DEV 行为一致）。 */
  envTimezone?: string | null;
}

export interface ThemeSettingsResolver {
  getThemeSettings: () => ThemeSettingsResolved;
  resetThemeSettingsCache: () => void;
}

/**
 * 解析器工厂：把「读什么（reader）」「怎么缓存（cache）」「legacy/环境从哪来」全部参数化。
 *
 * 无参副作用：不会在读盘之外访问 `import.meta.env` / 缓存全局状态；
 * 默认实例在模块底部构造，供 `getThemeSettings()` / `resetThemeSettingsCache()` 使用。
 */
export const createThemeSettingsResolver = (
  options: ThemeSettingsResolverOptions
): ThemeSettingsResolver => {
  const reader = options.reader ?? readSettingsFileGroup;
  const legacy = options.legacy ?? legacySourcesFromSiteConfig();
  const heroImageExists = options.heroImageExists ?? cwdFileExists;
  let cachedSettings: ThemeSettingsResolved | null = null;

  const readThemeSettings = (): ThemeSettingsResolved => {
    const { raw } = readThemeSettingsSources(reader);
    return resolveThemeSettings(raw, legacy, {
      heroImageExists,
      envTimezone: options.envTimezone === undefined
        ? process.env.SITE_TIMEZONE ?? null
        : options.envTimezone
    });
  };

  return {
    getThemeSettings: () => {
      if (options.cache && cachedSettings) return cachedSettings;
      const resolved = readThemeSettings();
      // DEV 下关闭模块级缓存，避免手改 settings JSON 或切分支后继续读到旧值。
      if (options.cache) cachedSettings = resolved;
      return resolved;
    },
    resetThemeSettingsCache: () => {
      cachedSettings = null;
    }
  };
};

/**
 * 默认解析器的缓存开关：生产打开（`import.meta.env.PROD`）。
 *
 * 开关只在构造默认实例时读一次；`createThemeSettingsResolver({ cache })` 允许测试/后台
 * 自行决定缓存与否，解析器内部不再直接读 `import.meta.env`（FUNC-04）。
 */
export const shouldCacheThemeSettings = import.meta.env.PROD;

const defaultResolver = createThemeSettingsResolver({ cache: shouldCacheThemeSettings });

export const getThemeSettings = (): ThemeSettingsResolved => defaultResolver.getThemeSettings();

export const resetThemeSettingsCache = (): void => defaultResolver.resetThemeSettingsCache();

export const getThemeSettingsReadDiagnostics = (
  resolved: ThemeSettingsResolved = getThemeSettings(),
  reader: ThemeSettingsGroupReader = readSettingsFileGroup
): ThemeSettingsReadDiagnostic[] => {
  const { raw, failures } = readThemeSettingsSources(reader);
  const diagnostics: ThemeSettingsReadDiagnostic[] = failures.map((failure) =>
    createThemeSettingsReadDiagnostic(failure.group, failure.code, failure.detail)
  );
  if (diagnostics.length === 0) {
    diagnostics.push(...collectThemeSettingsSchemaDiagnostics(raw, resolved));
  }

  return cloneThemeSettingsReadDiagnostics(diagnostics);
};

export const getThemeSettingsRevision = (resolved: ThemeSettingsResolved): string =>
  hashEditableThemeSettingsSnapshot(buildEditableThemeSettingsSnapshot(resolved));

export const getEditableThemeSettingsPayload = (
  resolved: ThemeSettingsResolved = getThemeSettings()
): ThemeSettingsEditablePayload => toEditableThemeSettingsPayload(resolved);

export const getEditableThemeSettingsState = (
  resolved?: ThemeSettingsResolved
): ThemeSettingsEditableState => {
  const currentResolved = resolved ?? getThemeSettings();
  const diagnostics = getThemeSettingsReadDiagnostics(currentResolved);
  if (diagnostics.length > 0) {
    return {
      ok: false,
      mode: 'invalid-settings',
      message: THEME_SETTINGS_INVALID_MESSAGE,
      errors: diagnostics.map((diagnostic) => diagnostic.message),
      diagnostics
    };
  }

  return {
    ok: true,
    payload: getEditableThemeSettingsPayload(currentResolved)
  };
};

export const getSiteFaviconLinks = (favicon: SiteFaviconSettings): SiteFaviconLink[] =>
  buildSiteFaviconLinks(favicon, publicAssetFileExists);

export const getSiteFilingIcon = (icon: string | null): { href: string; external: boolean } | null =>
  buildSiteFilingIcon(icon, publicAssetFileExists);
