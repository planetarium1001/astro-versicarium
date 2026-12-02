import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { buildFaceCoverageIndex } from './font-payload.mjs';

/* BaseLayout 构建期要用的字体载荷事实：清单 + 两份生成 CSS + 工具字符集。

   为什么要缓存：Astro 构建期每个页面都会渲染一次 BaseLayout，如果每次都读 2MB 清单和
   2.4MB DLC CSS，23 个页面就是几十 MB 的重复 IO/解析。这里按「项目根 + 文件 mtime/size」
   做进程内缓存：构建期只读一次；dev 下重跑 font:build 或手改生成 CSS 后，下一次页面渲染
   会自动失效，不需要重启 dev server。

   清单缺失/损坏时不抛错：调用方（BaseLayout）会退回全站兜底口径或保守加载，构建不该因为
   字体资产没生成而失败——字体门禁由 font:check / font:coverage 单独负责。 */

const SOURCE_PATHS = Object.freeze({
  manifest: 'tools/font-manifest.json',
  baseFontsCss: 'src/styles/fonts.generated.css',
  dlcFontsCss: 'src/styles/fonts.dlc.generated.css',
  charset: 'tools/charset-common.txt'
});

const readTextIfPresent = (root, relativePath) => {
  try {
    return readFileSync(path.join(root, ...relativePath.split('/')), 'utf8');
  } catch {
    return null;
  }
};

const fileStamp = (root, relativePath) => {
  try {
    const stats = statSync(path.join(root, ...relativePath.split('/')));
    return `${stats.mtimeMs}:${stats.size}`;
  } catch {
    return 'missing';
  }
};

/** @type {{ key: string, facts: any } | null} */
let cached = null;

/**
 * 读取（并缓存）字体载荷事实。路径固定为项目根相对路径，与 font:build 的产物位置一致。
 * @param {string} [root]
 * @returns {{
 *   manifest: any | null,
 *   pageCharsets: Record<string, Record<string, string>> | null,
 *   coverageIndex: Map<string, any>,
 *   baseFontsCss: string | null,
 *   dlcFontsCss: string | null,
 *   charsetText: string | null
 * }}
 */
export const loadFontPayloadFacts = (root = process.cwd()) => {
  const key = `${path.resolve(root)}|${Object.values(SOURCE_PATHS)
    .map((relativePath) => `${relativePath}=${fileStamp(root, relativePath)}`)
    .join('|')}`;
  if (cached?.key === key) return cached.facts;

  let manifest = null;
  const manifestText = readTextIfPresent(root, SOURCE_PATHS.manifest);
  if (manifestText) {
    try {
      manifest = JSON.parse(manifestText);
    } catch {
      // 坏 JSON 由 font:check 报错；这里按「事实缺失」处理，走保守兜底。
      manifest = null;
    }
  }

  const rawPageCharsets = manifest?.pageCharsets;
  const pageCharsets =
    rawPageCharsets && typeof rawPageCharsets === 'object' && !Array.isArray(rawPageCharsets)
      ? rawPageCharsets
      : null;

  const facts = {
    manifest,
    pageCharsets,
    coverageIndex: buildFaceCoverageIndex(manifest?.faces ?? []),
    baseFontsCss: readTextIfPresent(root, SOURCE_PATHS.baseFontsCss),
    dlcFontsCss: readTextIfPresent(root, SOURCE_PATHS.dlcFontsCss),
    charsetText: readTextIfPresent(root, SOURCE_PATHS.charset)
  };
  cached = { key, facts };
  return facts;
};
