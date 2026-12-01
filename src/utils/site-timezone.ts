import { DEFAULT_SITE_TIMEZONE } from '../../site.config.mjs';
import { isValidIanaTimeZone } from './timezone';
import { getProjectRoot } from '../lib/project-root';

/**
 * 站点时区：`SITE_TIMEZONE` > `src/data/settings/site.json` 的 `timezone` > `site.config.mjs` 的默认值。
 *
 * 优先级只在 `resolveSiteTimezone` 一处实现（ARCH-03）：服务端读取、主题设置的 resolved 值、
 * 构建期注入浏览器岛的快照都必须走同一口径，否则同一篇内容在编辑器与构建期会被解释成不同时刻。
 */

type NodeFs = typeof import('node:fs');
type NodePath = typeof import('node:path');

let cachedProductionTimezone: string | null = null;

/**
 * 该模块被编辑器等 Svelte 岛间接引入，不能静态 import node:fs / node:path：
 * Vite 的浏览器外部化会在模块求值时抛错。服务端用 process.getBuiltinModule 同步取用。
 */
const getNodeBuiltin = <T>(id: string): T | null => {
  if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') {
    return null;
  }

  try {
    return (process.getBuiltinModule(id) as T | undefined) ?? null;
  } catch {
    return null;
  }
};

export const isValidTimeZone = isValidIanaTimeZone;

/** 生效时区的来源：环境变量覆盖 / site.json / 默认值。 */
export type SiteTimezoneSource = 'env' | 'site-json' | 'default';

export type ResolvedSiteTimezone = {
  /** 生效的 IANA 时区名。 */
  timezone: string;
  source: SiteTimezoneSource;
};

/**
 * 站点时区优先级的唯一实现（纯函数，不读环境/文件，由调用方提供候选值）。
 *
 * - 非空 `envTimezone` 合法 → 用它（`source: 'env'`）；
 * - 非空但非法的 `envTimezone` → 直接抛错。拼错的 `SITE_TIMEZONE` 必须在启动/构建期就炸，
 *   不能静默回退到 site.json（那会让「设了却没生效」变成难查的日期错位）；
 * - `siteJsonTimezone` 合法 → 用它（`source: 'site-json'`）；
 * - 都没有 → `fallback`（默认 `DEFAULT_SITE_TIMEZONE`）。
 *
 * 浏览器岛没有 `process.env`，由 `astro.config.mjs` 在配置期用同一个函数算出快照再注入。
 */
export const resolveSiteTimezone = ({
  envTimezone,
  siteJsonTimezone,
  fallback = DEFAULT_SITE_TIMEZONE
}: {
  envTimezone?: string | null;
  siteJsonTimezone?: unknown;
  fallback?: string;
}): ResolvedSiteTimezone => {
  const envText = typeof envTimezone === 'string' ? envTimezone.trim() : '';
  if (envText) {
    if (!isValidIanaTimeZone(envText)) {
      throw new Error(`Invalid SITE_TIMEZONE: ${envText}`);
    }
    return { timezone: envText, source: 'env' };
  }

  const siteJsonText = typeof siteJsonTimezone === 'string' ? siteJsonTimezone.trim() : '';
  if (siteJsonText && isValidIanaTimeZone(siteJsonText)) {
    return { timezone: siteJsonText, source: 'site-json' };
  }

  return { timezone: fallback, source: 'default' };
};

const readConfiguredTimezone = (): string | null => {
  if (typeof window !== 'undefined') return null;

  const fs = getNodeBuiltin<NodeFs>('fs');
  const path = getNodeBuiltin<NodePath>('path');
  if (!fs || !path) return null;

  const siteJsonPath = path.join(getProjectRoot(), 'src', 'data', 'settings', 'site.json');
  if (!fs.existsSync(siteJsonPath)) return null;

  try {
    const parsed = JSON.parse(fs.readFileSync(siteJsonPath, 'utf8')) as { timezone?: unknown };
    return typeof parsed.timezone === 'string' ? parsed.timezone : null;
  } catch {
    return null;
  }
};

/**
 * 浏览器端没有进程环境与文件系统，使用 Astro 配置期注入的站点时区快照。
 * 快照必须由 `resolveSiteTimezone` 算出（含 `SITE_TIMEZONE` 覆盖），否则编辑器会与构建期不一致。
 * 修改 site.json 的 timezone 或 `SITE_TIMEZONE` 后需要重启 dev server 才会同步到编辑器岛。
 */
const getBrowserTimezone = (): string => {
  const injected = String(import.meta.env.ASTRO_WHONO_SITE_TIMEZONE ?? '').trim();
  return injected && isValidTimeZone(injected) ? injected : DEFAULT_SITE_TIMEZONE;
};

export const getSiteTimezone = (): string => {
  if (typeof window !== 'undefined') return getBrowserTimezone();

  const envTimezone = process.env.SITE_TIMEZONE;
  if (typeof envTimezone === 'string' && envTimezone.trim()) {
    // 走同一份优先级实现：非法值在这里直接抛错（与构建期一致）。
    return resolveSiteTimezone({ envTimezone }).timezone;
  }

  const readFromDisk = (): string =>
    resolveSiteTimezone({ siteJsonTimezone: readConfiguredTimezone() }).timezone;

  if (process.env.NODE_ENV === 'production') {
    if (!cachedProductionTimezone) {
      cachedProductionTimezone = readFromDisk();
    }
    return cachedProductionTimezone;
  }

  return readFromDisk();
};
