import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {
  isDefaultFaviconSource,
  readSiteSettings,
  resolveBrandSourceImage,
  resolveFaviconSourceImage,
  shouldWriteRootIco
} from './favicon-shared.mjs';

const ROOT = process.cwd();
const GENERATED_DIR = path.join(ROOT, 'public', 'images', 'site', 'generated');
const GENERATED_MARKER_FILE = path.join(GENERATED_DIR, '.favicon-generated.json');
const MARKER_FILE = path.join(ROOT, 'tools', 'favicon-generated.json');

/** 暖白实底：与源图徽章内部的 #fbf0ef 同色，徽章四角透明区落上去不留缝。 */
const PLATE_BACKGROUND = { r: 251, g: 240, b: 239, alpha: 1 };
/** 源图外环/笔尖的墨色，16px 专项描边沿用同一色值。 */
const INK_COLOR = '#323338';

/** 从源图原生缩放；不放大、不经过 32px 中间图。 */
const resizeSource = (source, size, kernel = sharp.kernel.lanczos3) =>
  sharp(source, { density: 384 })
    .resize(size, size, { fit: 'fill', kernel })
    .png()
    .toBuffer();

/**
 * 16px 专项派生。
 *
 * 源图外环在 801px 下只有几个像素，缩到 16px 后是亚像素、必然消失；这里用 mks2021
 * 缩放后在圆周补一圈 1px 墨色描边，把「圆环」这一既有结构补回来。
 *
 * 不用 lanczos3 + sharpen：锐化过冲会在环内留 1px 亮 halo，并把三条垄线与源图噪点
 * 压成棋盘格摩尔纹；外环半径取 7.0（外缘 7.5），给位图边界留 0.5px，避免四轴贴边锯齿。
 * 只动外环，不改笔尖/垄线/棕点的母题。
 */
const renderSmall16 = async (source) => {
  const base = await sharp(source, { density: 384 })
    .resize(16, 16, { fit: 'fill', kernel: sharp.kernel.mks2021 })
    .png()
    .toBuffer();
  const ring = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7" fill="none" stroke="${INK_COLOR}" stroke-width="1"/></svg>`
  );
  const masked = await sharp(base)
    .composite([{ input: ring, left: 0, top: 0 }])
    .png()
    .toBuffer();
  // 徽章 alpha 一直铺到 16×16 边缘，环外会留 0.5–1px 纸色镶边；暗底上会读成一圈亮边。
  // 用 r=7.4 的圆裁掉环外纸色（环体 6.5–7.5，只削掉最外 0.1px），浅底无可见差异。
  const mask = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7.4" fill="#fff"/></svg>'
  );
  return sharp(masked)
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
};

/**
 * 暖白实底方图：徽章按 `insetRatio` 内缩居中（每边内缩 size×ratio），
 * 四角用 #fbf0ef 填满后 flatten，输出不透明 PNG（iOS/PWA 不接受透明）。
 *
 * 源图有轻微噪点，真彩色 PNG 能压到 140KB+；量化到 256 色后视觉无差、体积降到 1/3。
 */
const renderPlate = async (source, size, insetRatio) => {
  const inset = Math.round(size * insetRatio);
  const inner = size - inset * 2;
  const badge = await resizeSource(source, inner);
  return sharp({ create: { width: size, height: size, channels: 4, background: PLATE_BACKGROUND } })
    .composite([{ input: badge, left: inset, top: inset }])
    .flatten({ background: PLATE_BACKGROUND })
    .png({ compressionLevel: 9, palette: true, quality: 92, effort: 8 })
    .toBuffer();
};

/** 多尺寸 ICO：帧顺序/尺寸写进目录头，帧体是 32 位 PNG。 */
const createIco = (frames) => {
  const headerSize = 6 + frames.length * 16;
  let offset = headerSize;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);

  frames.forEach(({ size, buffer }, index) => {
    const entryOffset = 6 + index * 16;
    header.writeUInt8(size === 256 ? 0 : size, entryOffset);
    header.writeUInt8(size === 256 ? 0 : size, entryOffset + 1);
    header.writeUInt8(0, entryOffset + 2);
    header.writeUInt8(0, entryOffset + 3);
    header.writeUInt16LE(1, entryOffset + 4);
    header.writeUInt16LE(32, entryOffset + 6);
    header.writeUInt32LE(buffer.length, entryOffset + 8);
    header.writeUInt32LE(offset, entryOffset + 12);
    offset += buffer.length;
  });

  return Buffer.concat([header, ...frames.map((frame) => frame.buffer)]);
};

/**
 * 可移植 favicon.svg：100×100 画布内嵌 64px PNG base64。
 *
 * 不引用外部文件、不内嵌 569KB 源图；浏览器不支持 `<image>` 时由 `<head>` 里的 PNG 兜底。
 */
const buildFaviconSvg = async (source) => {
  const png64 = await resizeSource(source, 64);
  const base64 = png64.toString('base64');
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100" role="img">',
    `  <image href="data:image/png;base64,${base64}" x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid meet"/>`,
    '</svg>',
    ''
  ].join('\n');
  const byteLength = Buffer.byteLength(svg, 'utf8');
  if (byteLength > 32 * 1024) {
    throw new Error(`[favicon] favicon.svg 体积 ${byteLength}B 超过 32KB 上限`);
  }
  return svg;
};

const basePath = (() => {
  const raw = String(process.env.ASTRO_VERSICARIUM_BASE_PATH ?? '/').trim();
  const segment = raw.replace(/^\/+|\/+$/g, '');
  return segment ? `/${segment}/` : '/';
})();

const main = async () => {
  const settings = readSiteSettings(ROOT);
  const favicon = settings.favicon ?? {};
  const source = resolveFaviconSourceImage(ROOT, favicon);
  if (!source) {
    console.warn('[favicon] no source image found; leaving existing icons untouched');
    return;
  }

  // 品牌源图存在时走「品牌矩阵」：从 801px 母图原生派生全部产物，并接管根图标。
  // 否则保持旧矩阵（只写 generated/ 下的栅格图），下游站行为不变。
  const brandSource = resolveBrandSourceImage(ROOT);
  const brandMode = brandSource !== null && source === brandSource;

  mkdirSync(GENERATED_DIR, { recursive: true });
  const generated = {};

  const writeGenerated = async (name, buffer) => {
    writeFileSync(path.join(GENERATED_DIR, name), buffer);
    generated[name] = true;
  };

  // generated/favicon.ico 是死产物（GENERATED_SITE_FAVICON.ico 指向根 /favicon.ico），停止生成并清掉旧文件。
  rmSync(path.join(GENERATED_DIR, 'favicon.ico'), { force: true });

  let rootIcoBuffer;

  if (brandMode) {
    const png16 = await renderSmall16(source);
    const png32 = await resizeSource(source, 32);
    const appleTouch = await renderPlate(source, 180, 0.1);
    const icon192 = await renderPlate(source, 192, 0.14);
    const icon512 = await renderPlate(source, 512, 0.14);
    const icoFrame48 = await resizeSource(source, 48);

    await writeGenerated('favicon-16x16.png', png16);
    await writeGenerated('favicon-32x32.png', png32);
    await writeGenerated('apple-touch-icon.png', appleTouch);
    await writeGenerated('icon-192.png', icon192);
    await writeGenerated('icon-512.png', icon512);

    // 根图标：favicon-32x32.png 是整条栅格链的源，必须从母图重算而不是放大。
    writeFileSync(path.join(ROOT, 'public', 'favicon-32x32.png'), png32);
    writeFileSync(path.join(ROOT, 'public', 'apple-touch-icon.png'), appleTouch);
    writeFileSync(path.join(ROOT, 'public', 'favicon.svg'), await buildFaviconSvg(source));

    // 作者头像：暖白实底 1:1，徽章占 88%（每边内缩 6%），32/48px 仍可辨认。
    const avatarPath = path.join(ROOT, 'public', 'author', 'avatar.png');
    mkdirSync(path.dirname(avatarPath), { recursive: true });
    writeFileSync(avatarPath, await renderPlate(source, 256, 0.06));

    rootIcoBuffer = createIco([
      { size: 16, buffer: png16 },
      { size: 32, buffer: png32 },
      { size: 48, buffer: icoFrame48 }
    ]);
  } else {
    await writeGenerated('favicon-16x16.png', await resizeSource(source, 16));
    await writeGenerated('favicon-32x32.png', await resizeSource(source, 32));
    await writeGenerated('apple-touch-icon.png', await resizeSource(source, 180));
    await writeGenerated('icon-192.png', await resizeSource(source, 192));
    await writeGenerated('icon-512.png', await resizeSource(source, 512));
    rootIcoBuffer = createIco([
      { size: 16, buffer: await resizeSource(source, 16) },
      { size: 32, buffer: await resizeSource(source, 32) },
      { size: 48, buffer: await resizeSource(source, 48) }
    ]);
  }

  const title = typeof settings.title === 'string' && settings.title.trim()
    ? settings.title.trim()
    : 'Versicarium';
  const manifest = {
    name: title,
    short_name: title,
    start_url: basePath,
    scope: basePath,
    display: 'standalone',
    background_color: '#fffefc',
    theme_color: '#b91c1c',
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }
    ]
  };
  writeFileSync(path.join(GENERATED_DIR, 'site.webmanifest'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  generated['site.webmanifest'] = true;

  const rootIco = path.join(ROOT, 'public', 'favicon.ico');
  const previousMarker = (() => {
    try {
      return JSON.parse(readFileSync(MARKER_FILE, 'utf8'));
    } catch {
      return {};
    }
  })();
  const generatedIcoHash = createHash('sha256').update(rootIcoBuffer).digest('hex');
  const currentRootIcoHash = existsSync(rootIco)
    ? createHash('sha256').update(readFileSync(rootIco)).digest('hex')
    : null;
  // 配置了自定义源图（含品牌源图）时以配置为准，避免根 ICO 停在模板默认图标上；
  // 模板默认配置下仍保护用户手工替换的 ICO。
  const sourceIsDefault = isDefaultFaviconSource(ROOT, source);
  const rootIcoIsOurs = shouldWriteRootIco({
    currentHash: currentRootIcoHash,
    generatedHash: generatedIcoHash,
    previousMarker,
    sourceIsDefault
  });
  if (rootIcoIsOurs) {
    writeFileSync(rootIco, rootIcoBuffer);
  }

  const markerPayload = {
    ...generated,
    // 根图标与头像不在 generated/ 目录里，单独标记，便于测试判断「谁接管了这些文件」。
    rootFavicon32: brandMode,
    rootAppleTouchIcon: brandMode,
    rootFaviconSvg: brandMode,
    authorAvatar: brandMode,
    rootIco: rootIcoIsOurs,
    rootIcoHash: createHash('sha256').update(readFileSync(rootIco)).digest('hex'),
    source: path.relative(ROOT, source).replace(/\\/g, '/')
  };
  mkdirSync(path.dirname(MARKER_FILE), { recursive: true });
  writeFileSync(MARKER_FILE, `${JSON.stringify(markerPayload, null, 2)}\n`, 'utf8');
  writeFileSync(GENERATED_MARKER_FILE, `${JSON.stringify(markerPayload, null, 2)}\n`, 'utf8');

  console.log(
    `[favicon] generated icons from ${path.relative(ROOT, source)}${brandMode ? ' (brand matrix)' : ''}`
  );
};

main().catch((error) => {
  console.error('[favicon] generation failed:', error);
  process.exitCode = 1;
});
