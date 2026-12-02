import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, fontProviders } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import svelte from '@astrojs/svelte';
import { createPublicMarkdownConfig } from './src/plugins/markdown-pipeline.mjs';
import { contentAssets } from './src/integrations/content-assets.mjs';
import { siteFavicon } from './src/integrations/site-favicon.mjs';
import {
  getSelectedAstroApiFonts,
  resolveTypographyFromRawUiSettings
} from './src/lib/fonts/registry';
import { collectCanonicalBlogPaths, filterSitemapXml } from './src/lib/sitemap-blog-filter.mjs';
import { site, hasSiteUrl, DEFAULT_SITE_TIMEZONE } from './site.config.mjs';

const isProductionBuild = process.env.NODE_ENV === 'production';
const SITEMAP_ROUTE_ROOTS = new Set(['about', 'admin', 'archive', 'bits', 'checks', 'blog', 'devlog', 'projects']);
const rawDeploymentBase = process.env.ASTRO_VERSICARIUM_BASE_PATH ?? '/';
const trimmedDeploymentBase = String(rawDeploymentBase).trim();

// Git Bash 的 MSYS 路径转换会把 "/blog" 这类值改写成 "C:/Program Files/Git/blog"，
// 导致深处的 "Missing parameter" 预渲染错误；在配置期直接报可读错误。
// 规避：命令前加 MSYS_NO_PATHCONV=1（或 MSYS2_ENV_CONV_EXCL=ASTRO_VERSICARIUM_BASE_PATH）。
if (/[:\s]/.test(trimmedDeploymentBase)) {
  throw new Error(
    `Invalid ASTRO_VERSICARIUM_BASE_PATH "${rawDeploymentBase}": looks like a filesystem path, not a URL base. ` +
      'If running under Git Bash, prefix the command with MSYS_NO_PATHCONV=1 to stop MSYS path conversion.',
  );
}

const normalizeDeploymentBase = (value) => {
  const segment = String(value ?? '').trim().replace(/^\/+|\/+$/g, '');
  return segment ? `/${segment}/` : '/';
};

const deploymentBase = normalizeDeploymentBase(rawDeploymentBase);

const normalizeSitemapPathname = (page) => {
  let pathname = '/';

  try {
    pathname = new URL(page).pathname;
  } catch {
    [pathname = '/'] = page.split(/[?#]/, 1);
  }

  const normalizedPathname = pathname.replace(/\/+$/, '') || '/';
  const segments = normalizedPathname.split('/').filter(Boolean);
  const routeRootIndex = segments.findIndex((segment) => SITEMAP_ROUTE_ROOTS.has(segment));

  if (routeRootIndex > 0) {
    return `/${segments.slice(routeRootIndex).join('/')}`;
  }

  return normalizedPathname;
};

const isExcludedSitemapPathname = (pathname) =>
  pathname === '/admin'
  || pathname.startsWith('/admin/')
  || pathname === '/checks'
  || pathname.startsWith('/checks/')
  || pathname === '/bits/draft-dialog';

const isExcludedSitemapEntry = (page) => isExcludedSitemapPathname(normalizeSitemapPathname(page));

/**
 * @astrojs/sitemap 只看到 URL，不知道博客版本关系。
 * 构建结束后用 /blog/index.json 的最新版 allowlist 移除旧版本与最新版 dated alias。
 *
 * 比对口径统一到「无部署 base 的站内路径」：index.json 的 href 与 sitemap 的 <loc> 都带 base，
 * 两边由 `src/lib/sitemap-blog-filter.mjs` 各自剥一次。早先只剥 sitemap 一侧，子路径部署下
 * 永不命中、会把全部博客 URL 当旧版本删光（FWS-01）。
 */
const createSitemapBlogFilter = () => ({
  name: 'astro-whono:sitemap-blog-filter',
  hooks: {
    'astro:build:done': async ({ dir, logger }) => {
      const distDirectory = fileURLToPath(dir);
      const indexPath = path.join(distDirectory, 'blog', 'index.json');
      if (!existsSync(indexPath)) return;

      const items = JSON.parse(readFileSync(indexPath, 'utf8'));
      const canonicalPaths = collectCanonicalBlogPaths(items, deploymentBase);
      if (canonicalPaths.size === 0) return;

      const sitemapFiles = readdirSync(distDirectory).filter((name) => /^sitemap-\d+\.xml$/.test(name));
      let removed = 0;

      for (const fileName of sitemapFiles) {
        const filePath = path.join(distDirectory, fileName);
        const xml = readFileSync(filePath, 'utf8');
        const filtered = filterSitemapXml(xml, { canonicalPaths, base: deploymentBase });
        if (filtered.xml === xml) continue;

        writeFileSync(filePath, filtered.xml, 'utf8');
        removed += filtered.removed.length;
      }

      if (removed > 0) {
        logger.info(`removed ${removed} non-canonical blog URL(s) from sitemap`);
      }
    }
  }
});

const integrations = [
  contentAssets(),
  siteFavicon(),
  ...(!isProductionBuild ? [svelte()] : []),
  ...(hasSiteUrl ? [sitemap({ filter: (page) => !isExcludedSitemapEntry(page) }), createSitemapBlogFilter()] : [])
];

// ui.typography 选中 astro-fonts-api 字体时，构建期由 Astro Fonts API 下载自托管；
// 只下载被选中的条目，默认配置下 fonts 数组为空。config 期手读 ui.json（dev 下改字体需重启）。
const FONT_PROVIDERS = {
  google: () => fontProviders.google(),
  fontsource: () => fontProviders.fontsource()
};

const readUiSettingsRaw = () => {
  try {
    return JSON.parse(readFileSync(new URL('./src/data/settings/ui.json', import.meta.url), 'utf8'));
  } catch {
    return undefined;
  }
};

// 编辑器岛在浏览器里解析日期时需要站点时区；浏览器读不到 site.json，配置期注入快照。
// 优先级与 server 侧 `resolveSiteTimezone` 一致：`SITE_TIMEZONE` > site.json 的 timezone > 默认值，
// 否则设了 env 的站点会出现「构建期/编辑器」两套时区。
const readSiteTimezoneForClient = () => {
  const envTimezone = String(process.env.SITE_TIMEZONE ?? '').trim();
  if (envTimezone) {
    try {
      // 校验 IANA 时区；拼错时在启动/构建期直接炸，不静默回退。
      new Intl.DateTimeFormat('en-US', { timeZone: envTimezone });
      return envTimezone;
    } catch {
      throw new Error(
        `Invalid SITE_TIMEZONE "${envTimezone}": expected an IANA timezone name such as "Asia/Shanghai".`
      );
    }
  }
  try {
    const parsed = JSON.parse(readFileSync(new URL('./src/data/settings/site.json', import.meta.url), 'utf8'));
    const timezone = typeof parsed?.timezone === 'string' ? parsed.timezone.trim() : '';
    return timezone || DEFAULT_SITE_TIMEZONE;
  } catch {
    return DEFAULT_SITE_TIMEZONE;
  }
};

const selectedApiFonts = getSelectedAstroApiFonts(resolveTypographyFromRawUiSettings(readUiSettingsRaw()));
const fonts = selectedApiFonts.flatMap((entry) => {
  if (!entry.familyName) return [];

  if (entry.provider === 'local') {
    if (!entry.localVariants?.length) return [];
    return [{
      provider: fontProviders.local(),
      name: entry.familyName,
      cssVariable: `--font-${entry.id}`,
      options: {
        variants: entry.localVariants.map((variant) => ({
          weight: variant.weight,
          style: variant.style,
          src: [variant.src]
        }))
      }
    }];
  }

  if (!entry.provider || !FONT_PROVIDERS[entry.provider]) return [];
  return [{
    provider: FONT_PROVIDERS[entry.provider](),
    name: entry.familyName,
    cssVariable: `--font-${entry.id}`,
    weights: [...entry.weights],
    styles: ['normal'],
    subsets: entry.subsets ? [...entry.subsets] : ['latin']
  }];
});

export default defineConfig({
  // RSS 生成需要 site；优先取 SITE_URL，未设置时回退 example.invalid，保证构建不中断。
  site: site.url,
  base: deploymentBase,
  // DEV 使用 server output 允许 Theme Console 的 /api/admin/settings/ 处理读写；
  // 构建阶段回到 static，让 /admin/ 保持只读提示，并避免把该路径当作生产公开 API。
  output: isProductionBuild ? 'static' : 'server',
  integrations,
  ...(fonts.length ? { fonts } : {}),
  // 开发/热更新预览默认隐藏 Astro 内置 dev toolbar（底部圆角工具条）；
  // 需要时用 ASTRO_DEV_TOOLBAR=1 临时打开，构建产不受影响。
  devToolbar: { enabled: process.env.ASTRO_DEV_TOOLBAR === '1' },
  trailingSlash: 'always',
  redirects: {
    // 重定向目标写部署 base：Astro 只为源路径推导 base，不会改写 redirect 目标。
    '/admin/images': `${deploymentBase}admin/resources/`
  },
  // Astro 7 起 compressHTML 默认值改为 'jsx'(按 JSX 规则吞行内空格);
  // 显式固定为 v6 的 HTML-aware 压缩,避免中英混排的行内空格被移除。
  compressHTML: true,
  build: {
    inlineStylesheets: 'auto'
  },
  vite: {
    // 本次启动实际注册进 fonts[] 的 cssVariable 快照。BaseLayout 据此过滤 <Font> 渲染：
    // dev 下 ui.json 热改字体（config 期快照不含新条目）时跳过渲染而非让 Astro 抛
    // FontFamilyNotFound 崩掉全站；重启后生效。
    define: {
      'import.meta.env.ASTRO_WHONO_FONT_CSS_VARIABLES': JSON.stringify(
        fonts.map((font) => font.cssVariable).join(',')
      ),
      'import.meta.env.ASTRO_WHONO_SITE_TIMEZONE': JSON.stringify(readSiteTimezoneForClient())
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url))
      }
    },
    optimizeDeps: {
      include: [
        'emoji-picker-element',
        '@lucide/svelte/icons/*',
        '@codemirror/commands',
        '@codemirror/lang-markdown',
        '@codemirror/language',
        '@codemirror/state',
        '@codemirror/view',
        '@lezer/highlight'
      ]
    }
  },
  markdown: createPublicMarkdownConfig({ base: deploymentBase })
});
