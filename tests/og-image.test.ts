import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import {

  DEFAULT_OG_IMAGE_PATH,
  resolveOgImageAltText,
  resolveOgImageUrl,
  resolveOgImageWithDefault
} from '../src/utils/og-image';

import { isThemeSourceRepo } from '../scripts/lib/repo-identity.mjs';

/** 示例内容/品牌资产的断言只在主题源仓库成立；站点实例用自己的内容与资产。 */
const THEME_SOURCE_REPO = isThemeSourceRepo();

const SITE = 'https://example.com';

describe('resolveOgImageUrl', () => {
  it('外链原样返回', () => {
    expect(resolveOgImageUrl('https://cdn.example.com/a.webp', '/', SITE)).toBe(
      'https://cdn.example.com/a.webp'
    );
  });

  it('根路径部署时直接拼接站点地址', () => {
    expect(resolveOgImageUrl('/images/share.webp', '/', SITE)).toBe(
      `${SITE}/images/share.webp`
    );
  });

  it('子路径部署时为站点自己的公开路径补 base', () => {
    expect(resolveOgImageUrl('/images/share.webp', '/blog/', SITE)).toBe(
      `${SITE}/blog/images/share.webp`
    );
  });

  it('图片元数据已带 base 时不重复拼接', () => {
    expect(
      resolveOgImageUrl('/astro-versicarium/_astro/hero.abc.webp', '/astro-versicarium/', SITE)
    ).toBe(`${SITE}/astro-versicarium/_astro/hero.abc.webp`);
  });

  it('缺少前导斜杠的图片元数据也会正确补 base', () => {
    expect(resolveOgImageUrl('_astro/hero.abc.webp', '/blog/', SITE)).toBe(
      `${SITE}/blog/_astro/hero.abc.webp`
    );
  });
});

describe('resolveOgImageWithDefault：显式分享图 > 站点默认 > 无 origin 不输出', () => {
  it('显式传入的分享图优先于站点默认图', () => {
    expect(resolveOgImageWithDefault('/images/share.webp', '/', SITE)).toBe(
      `${SITE}/images/share.webp`
    );
  });

  it('没有显式分享图时回退到站点默认 /og-default.png', () => {
    expect(DEFAULT_OG_IMAGE_PATH).toBe('/og-default.png');
    expect(resolveOgImageWithDefault(undefined, '/', SITE)).toBe(`${SITE}/og-default.png`);
    expect(resolveOgImageWithDefault(null, '/', SITE)).toBe(`${SITE}/og-default.png`);
    // 后台清空 frontmatter 字段后传进来的是空串，同样走默认图
    expect(resolveOgImageWithDefault('', '/', SITE)).toBe(`${SITE}/og-default.png`);
    expect(resolveOgImageWithDefault('   ', '/', SITE)).toBe(`${SITE}/og-default.png`);
  });

  it('子路径部署时为默认分享图补 base', () => {
    expect(resolveOgImageWithDefault(undefined, '/blog/', SITE)).toBe(
      `${SITE}/blog/og-default.png`
    );
  });

  it('外链分享图原样返回', () => {
    expect(resolveOgImageWithDefault('https://cdn.example.com/a.webp', '/', SITE)).toBe(
      'https://cdn.example.com/a.webp'
    );
  });

  it('拿不到站点 origin 时返回 null（不输出相对地址的 og:image）', () => {
    expect(resolveOgImageWithDefault('/images/share.webp', '/', null)).toBeNull();
    expect(resolveOgImageWithDefault(undefined, '/', undefined)).toBeNull();
    expect(resolveOgImageWithDefault(undefined, '/', '')).toBeNull();
  });
});

describe('resolveOgImageAltText：显式 alt > 站点描述 > null', () => {
  it('显式 alt 优先（去掉首尾空白）', () => {
    expect(resolveOgImageAltText('  封面图  ', '站点描述')).toBe('封面图');
  });

  it('未传 alt 时回退站点描述', () => {
    expect(resolveOgImageAltText(undefined, '  站点描述  ')).toBe('站点描述');
    expect(resolveOgImageAltText('', '站点描述')).toBe('站点描述');
    expect(resolveOgImageAltText('   ', '站点描述')).toBe('站点描述');
  });

  it('两者都为空时返回 null，不输出空 alt', () => {
    expect(resolveOgImageAltText(undefined, undefined)).toBeNull();
    expect(resolveOgImageAltText(null, '   ')).toBeNull();
  });
});

interface InkBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const ROOT = process.cwd();
const OG_FILE = 'public/og-default.png';
const HERO_FILE = 'src/assets/hero.png';
const BRAND_MARKER = 'tools/brand-images.json';
/**
 * 墨迹判据：底色 #fbf0ef 的亮度约 243（0.299×251 + 0.587×240 + 0.114×239），
 * 墨色 #323338 约 51、棕 #9f6e46 约 120；取 232 作阈值只收墨迹与抗锯齿内缘，
 * 暖白纸色与它的轻微色偏（#fcf0f0 等）都落在阈值之上。
 */
const INK_LUMINANCE_MAX = 232;
/** 首页 hero 显示盒 1091×260（4.19:1），2100×900 源图 object-fit: cover 后的可见带。 */
const HERO_SAFE_TOP = 200;
const HERO_SAFE_BOTTOM = 700;
/** 分享图文字与装饰到画布右/下缘的最小留白，防止文字溢出或贴边被裁。 */
const OG_MIN_PADDING = 48;
const REGENERATE_HINT = '先跑 node scripts/brand-images.mjs 重新生成品牌图';
const createSha256 = (buffer: Buffer): string =>
  createHash('sha256').update(buffer).digest('hex');

const readInkBox = async (relativePath: string): Promise<InkBox | null> => {
  const { data, info } = await sharp(path.join(ROOT, relativePath))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let top = -1;
  let bottom = -1;
  let left = info.width;
  let right = -1;
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      const luminance =
        0.299 * data.readUInt8(offset) +
        0.587 * data.readUInt8(offset + 1) +
        0.114 * data.readUInt8(offset + 2);
      if (luminance > INK_LUMINANCE_MAX) continue;
      if (top < 0) top = y;
      bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
    }
  }
  return top < 0 ? null : { top, bottom, left, right };
};

describe('品牌分享图产物（由 scripts/brand-images.mjs 生成）', () => {
  it('public/og-default.png 是 1200×630 的分享图', async () => {
    const meta = await sharp(path.join(ROOT, OG_FILE)).metadata();
    expect({ width: meta.width, height: meta.height }, REGENERATE_HINT).toEqual({
      width: 1200,
      height: 630
    });
  });

  it('src/assets/hero.png 是 2100×900 的首页主视觉', async () => {
    const meta = await sharp(path.join(ROOT, HERO_FILE)).metadata();
    expect({ width: meta.width, height: meta.height }, REGENERATE_HINT).toEqual({
      width: 2100,
      height: 900
    });
  });

  it('hero 的墨迹外接框落在 4.19:1 显示盒的可见带 y=200..700 内', async () => {
    const box = await readInkBox(HERO_FILE);
    expect(box, REGENERATE_HINT).not.toBeNull();
    if (!box) return;
    // 上下各留 30px 余量：cover 裁切按比例取中间带，边界像素不能再当「有意义的墨迹」
    expect(box.top, `${REGENERATE_HINT}；墨迹顶部 ${box.top} 会落在可见带之外`).toBeGreaterThanOrEqual(
      HERO_SAFE_TOP
    );
    expect(
      box.bottom,
      `${REGENERATE_HINT}；墨迹底部 ${box.bottom} 会落在可见带之外`
    ).toBeLessThanOrEqual(HERO_SAFE_BOTTOM);
  });

  it('og 的墨迹到右/下缘留白不少于 48px（文字不溢出、不裁切）', async () => {
    const box = await readInkBox(OG_FILE);
    expect(box, REGENERATE_HINT).not.toBeNull();
    if (!box) return;
    expect(1200 - 1 - box.right, `${REGENERATE_HINT}；文字右侧溢出`).toBeGreaterThanOrEqual(
      OG_MIN_PADDING
    );
    expect(630 - 1 - box.bottom, `${REGENERATE_HINT}；文字底部溢出`).toBeGreaterThanOrEqual(
      OG_MIN_PADDING
    );
  });

  it.runIf(THEME_SOURCE_REPO)('tools/brand-images.json 的 sha256 与当前产物、源图对齐', async () => {
    const marker = JSON.parse(
      readFileSync(path.join(ROOT, BRAND_MARKER), 'utf8')
    ) as {
      source: { path: string; sha256: string };
      artifacts: Record<string, { sha256: string }>;
    };
    const hashOf = (relativePath: string) =>
      createSha256(readFileSync(path.join(ROOT, relativePath)));
    expect(marker.source.path, REGENERATE_HINT).toBe(
      'public/images/brand/versicarium-logo.png'
    );
    expect(marker.source.sha256, REGENERATE_HINT).toBe(hashOf(marker.source.path));
    expect(marker.artifacts[OG_FILE]?.sha256, REGENERATE_HINT).toBe(hashOf(OG_FILE));
    expect(marker.artifacts[HERO_FILE]?.sha256, REGENERATE_HINT).toBe(hashOf(HERO_FILE));
  });
});
