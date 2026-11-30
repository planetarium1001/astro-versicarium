#!/usr/bin/env node
/**
 * brand-images：从唯一品牌源图派生站点分享图与首页主视觉。
 *
 * 源图：public/images/brand/versicarium-logo.png（801×801 RGBA，圆形徽章）
 * 产物：public/og-default.png（1200×630）、src/assets/hero.png（2100×900）
 * 标记：tools/brand-images.json（源图/产物 sha256、尺寸、hero 安全区参数）
 *
 * 实现要点：
 * 1. 仓内没有 Playwright，改用 sharp 光栅化「脚本内联 SVG 模板」：SVG 只是中间模板，
 *    交付物是 PNG；中英文文字由 librsvg + 系统字体（Georgia / Songti SC）栅格化。
 *    本文件在 scripts/ 下，不参与 font:charset 扫描，因此不会给字体分片引入新字符。
 * 2. 任何交付的 .svg 资产都不含 <text>（本脚本不产出 SVG 资产）。
 * 3. hero 的显示盒是 1091×260（4.19:1），CSS object-fit: cover 会上下裁切，
 *    可见源图行范围约 y=200..700：所有有意义的墨迹都必须落在这条带子里。
 *
 * 用法：
 *   node scripts/brand-images.mjs            # 重新生成两张图并写标记
 *   node scripts/brand-images.mjs --check    # 校验产物、尺寸、sha256 与 hero 墨迹安全区
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import sharp from 'sharp';

const ROOT = process.cwd();

const PAPER = '#fbf0ef';
const INK = '#323338';
const BROWN = '#9f6e46';

const FONT_LATIN = 'Georgia, Times New Roman, serif';
// 系统衬线中文：macOS 自带 Songti SC；Noto Serif SC / STSong 作跨平台兜底。
const FONT_CJK = 'Songti SC, Noto Serif SC, STSong, serif';

const SOURCE_REL = 'public/images/brand/versicarium-logo.png';
const MARKER_REL = 'tools/brand-images.json';
const SOURCE_WIDTH = 801;
const SOURCE_HEIGHT = 801;

/** 墨迹判据：暖白纸色亮度约 243，墨色约 51、棕色约 120；232 只收墨迹与抗锯齿内缘。 */
const INK_LUMINANCE_MAX = 232;

/**
 * hero 显示盒（1091×260）换算到 2100×900 源图的可见行范围：
 * 可见高度 = 2100 × 260 / 1091 ≈ 500.5，居中即 y ≈ 199.8..700.2，取整为 200..700。
 */
const HERO_SAFE = { top: 200, bottom: 700 };

const SPECS = {
  og: {
    file: 'public/og-default.png',
    width: 1200,
    height: 630,
    logo: { size: 400, x: 180, y: 115 },
    /** 正文列起点与分割细线的横坐标。 */
    ruleX: 628,
    textX: 664,
    minPadding: 48
  },
  hero: {
    file: 'src/assets/hero.png',
    width: 2100,
    height: 900,
    logo: { size: 400, x: 850, y: 250 }
  }
};

/** OG 文字排版：基线位置与字号集中在这里，方便按视觉结果微调。 */
const OG_TEXT = {
  /** 竖分隔线：从站名上方到题眼下方，与正文块对齐。 */
  dividerTop: 150,
  dividerHeight: 320,
  dividerWidth: 2,
  nameBaseline: 226,
  nameSize: 64,
  cjkNameBaseline: 282,
  cjkNameSize: 34,
  cjkNameLetterSpacing: 10,
  /** 中文名与题眼之间的横向细线。 */
  hairlineY: 320,
  hairlineWidth: 88,
  hairlineHeight: 2,
  taglineBaseline: 386,
  taglineSize: 30,
  structureBaseline: 442,
  structureSize: 20,
  structureLetterSpacing: 2
};

/** hero 两侧的棕色垄线：镜像对称，全部落在可见带内。 */
const HERO_FURROWS = [
  { y: 340, length: 438, width: 3 },
  { y: 450, length: 538, width: 4 },
  { y: 560, length: 338, width: 3 }
];
const HERO_FURROW_GAP = 102;

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const abs = (relative) => path.join(ROOT, relative);

const formatBytes = (bytes) => `${bytes.toLocaleString('en-US')} B`;

const readSource = () => {
  const file = abs(SOURCE_REL);
  if (!existsSync(file)) {
    throw new Error(`找不到品牌源图：${SOURCE_REL}`);
  }
  const buffer = readFileSync(file);
  return { buffer, hash: sha256(buffer) };
};

const assertSourceShape = async (buffer) => {
  const meta = await sharp(buffer).metadata();
  if (meta.width !== SOURCE_WIDTH || meta.height !== SOURCE_HEIGHT) {
    throw new Error(
      `品牌源图尺寸变了：${meta.width}×${meta.height}，脚本按 ${SOURCE_WIDTH}×${SOURCE_HEIGHT} 排版`
    );
  }
};

const buildOgSvg = () => {
  const { width, height, ruleX, textX } = SPECS.og;
  const text = OG_TEXT;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="${ruleX}" y="${text.dividerTop}" width="${text.dividerWidth}" height="${text.dividerHeight}" fill="${BROWN}" opacity="0.7"/>
  <text x="${textX}" y="${text.nameBaseline}" font-family="${FONT_LATIN}" font-size="${text.nameSize}" fill="${INK}">Versicarium</text>
  <text x="${textX + 2}" y="${text.cjkNameBaseline}" font-family="${FONT_CJK}" font-size="${text.cjkNameSize}" fill="${BROWN}" letter-spacing="${text.cjkNameLetterSpacing}">垄录</text>
  <rect x="${textX}" y="${text.hairlineY}" width="${text.hairlineWidth}" height="${text.hairlineHeight}" fill="${BROWN}"/>
  <text x="${textX}" y="${text.taglineBaseline}" font-family="${FONT_CJK}" font-size="${text.taglineSize}" fill="${INK}">一行一垄，一版一录。</text>
  <text x="${textX}" y="${text.structureBaseline}" font-family="${FONT_CJK}" font-size="${text.structureSize}" fill="${BROWN}" letter-spacing="${text.structureLetterSpacing}">文章 · 项目版本 · 开发日志 · 动态</text>
</svg>`;
};

const buildHeroSvg = () => {
  const { width, height } = SPECS.hero;
  const { size, x } = SPECS.hero.logo;
  const leftEdge = x - HERO_FURROW_GAP;
  const rightEdge = x + size + HERO_FURROW_GAP;
  const furrows = HERO_FURROWS.map((furrow) => {
    const cap = furrow.width / 2;
    return [
      `<line x1="${leftEdge - furrow.length}" y1="${furrow.y}" x2="${leftEdge - cap}" y2="${furrow.y}" stroke="${BROWN}" stroke-width="${furrow.width}" stroke-linecap="round"/>`,
      `<line x1="${rightEdge + cap}" y1="${furrow.y}" x2="${rightEdge + furrow.length}" y2="${furrow.y}" stroke="${BROWN}" stroke-width="${furrow.width}" stroke-linecap="round"/>`
    ].join('\n  ');
  }).join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  ${furrows}
</svg>`;
};

/** 把暖白底、logo 与矢量叠层合成一张 PNG。 */
const composePng = async (spec, overlaySvg) => {
  const { buffer } = readSource();
  const logo = await sharp(buffer)
    .resize(spec.logo.size, spec.logo.size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const overlay = Buffer.from(overlaySvg);
  const png = await sharp({
    create: { width: spec.width, height: spec.height, channels: 3, background: PAPER }
  })
    .composite([
      { input: logo, left: spec.logo.x, top: spec.logo.y },
      { input: overlay, left: 0, top: 0 }
    ])
    // 调色板 256 色 + quality 100：源图纸纹与文字抗锯齿都是同一暖白色系，
    // 8 位调色板能砍掉一半体积，2× 最近邻放大对比肉眼无差（通道最大偏差 16/255）。
    .png({ palette: true, quality: 100, colours: 256, effort: 10 })
    .toBuffer();
  return png;
};

/**
 * 墨迹外接框：亮度低于阈值的像素范围。
 * 只用来判断「有意义的墨迹」是否落在 hero 可见带内，不区分颜色。
 */
const inkBoxOf = async (file) => {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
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
  return top < 0 ? null : { top, left, right, bottom };
};

const markerPayload = async (sourceHash) => {
  const artifacts = {};
  for (const [key, spec] of Object.entries(SPECS)) {
    const file = abs(spec.file);
    const buffer = readFileSync(file);
    const meta = await sharp(buffer).metadata();
    artifacts[spec.file] = {
      width: meta.width,
      height: meta.height,
      bytes: buffer.length,
      sha256: sha256(buffer),
      inkBox: await inkBoxOf(file)
    };
  }
  return {
    source: {
      path: SOURCE_REL,
      width: SOURCE_WIDTH,
      height: SOURCE_HEIGHT,
      sha256: sourceHash
    },
    artifacts,
    og: {
      logo: SPECS.og.logo,
      textColumnX: SPECS.og.textX,
      ruleX: SPECS.og.ruleX,
      fontLatin: FONT_LATIN,
      fontCjk: FONT_CJK,
      inkLuminanceMax: INK_LUMINANCE_MAX
    },
    hero: {
      safeArea: { top: HERO_SAFE.top, bottom: HERO_SAFE.bottom, displayBox: '1091x260', displayAspect: '4.19:1' },
      logo: { diameter: SPECS.hero.logo.size, centerX: SPECS.hero.logo.x + SPECS.hero.logo.size / 2, centerY: SPECS.hero.logo.y + SPECS.hero.logo.size / 2 },
      furrowGap: HERO_FURROW_GAP,
      inkLuminanceMax: INK_LUMINANCE_MAX
    },
    generatedAt: new Date().toISOString()
  };
};

const generate = async () => {
  const source = readSource();
  await assertSourceShape(source.buffer);

  const og = await composePng(SPECS.og, buildOgSvg());
  writeFileSync(abs(SPECS.og.file), og);

  const hero = await composePng(SPECS.hero, buildHeroSvg());
  writeFileSync(abs(SPECS.hero.file), hero);

  const payload = await markerPayload(source.hash);
  mkdirSync(path.dirname(abs(MARKER_REL)), { recursive: true });
  writeFileSync(abs(MARKER_REL), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  console.log(
    `[brand-images] generated ${SPECS.og.file} (${formatBytes(og.length)}) 与 ${SPECS.hero.file} (${formatBytes(hero.length)})`
  );
  console.log(`[brand-images] marker ${MARKER_REL}；source sha256 ${source.hash.slice(0, 12)}…`);
};

const fail = (problems) => {
  for (const problem of problems) console.error(`[brand-images] ✗ ${problem}`);
  console.error(`[brand-images] check failed：先跑 node scripts/brand-images.mjs 重新生成品牌图`);
  process.exitCode = 1;
};

const check = async () => {
  const problems = [];

  if (!existsSync(abs(MARKER_REL))) {
    fail([`缺少生成标记 ${MARKER_REL}`]);
    return;
  }
  const marker = JSON.parse(readFileSync(abs(MARKER_REL), 'utf8'));

  const source = readSource();
  if (marker.source?.path !== SOURCE_REL) {
    problems.push(`标记里的源图路径是 ${marker.source?.path}，应为 ${SOURCE_REL}`);
  }
  if (marker.source?.sha256 !== source.hash) {
    problems.push(`源图 sha256 与标记不一致（源图改过，需要重新生成）`);
  }

  for (const [key, spec] of Object.entries(SPECS)) {
    const file = abs(spec.file);
    if (!existsSync(file)) {
      problems.push(`缺少产物 ${spec.file}`);
      continue;
    }
    const buffer = readFileSync(file);
    const meta = await sharp(buffer).metadata();
    if (meta.width !== spec.width || meta.height !== spec.height) {
      problems.push(`${spec.file} 尺寸是 ${meta.width}×${meta.height}，应为 ${spec.width}×${spec.height}`);
    }
    const recorded = marker.artifacts?.[spec.file];
    if (!recorded) {
      problems.push(`标记里缺少 ${spec.file} 的记录`);
      continue;
    }
    if (recorded.width !== meta.width || recorded.height !== meta.height) {
      problems.push(`标记里 ${spec.file} 的尺寸记录与文件不一致`);
    }
    if (recorded.sha256 !== sha256(buffer)) {
      problems.push(`${spec.file} 的 sha256 与标记不一致（产物过期或手改过）`);
    }
    const box = await inkBoxOf(file);
    if (!box) {
      problems.push(`${spec.file} 没有检出任何墨迹`);
      continue;
    }
    if (JSON.stringify(recorded.inkBox) !== JSON.stringify(box)) {
      problems.push(`标记里 ${spec.file} 的 inkBox 与实测不一致`);
    }
    if (key === 'hero') {
      if (box.top < HERO_SAFE.top) {
        problems.push(`hero 墨迹顶部 ${box.top} 越出可见带（应 ≥ ${HERO_SAFE.top}）`);
      }
      if (box.bottom > HERO_SAFE.bottom) {
        problems.push(`hero 墨迹底部 ${box.bottom} 越出可见带（应 ≤ ${HERO_SAFE.bottom}）`);
      }
    }
    if (key === 'og') {
      // 文字不溢出、不裁切：四边留白都不得低于下限
      const margins = {
        left: box.left,
        top: box.top,
        right: spec.width - 1 - box.right,
        bottom: spec.height - 1 - box.bottom
      };
      for (const [side, margin] of Object.entries(margins)) {
        if (margin < spec.minPadding) {
          problems.push(`og 墨迹${side} 留白 ${margin}px，低于下限 ${spec.minPadding}px`);
        }
      }
    }
  }

  if (problems.length > 0) {
    fail(problems);
    return;
  }
  console.log(
    `[brand-images] check ok：${Object.keys(SPECS).length} 个产物尺寸/sha256 与标记对齐，hero 墨迹落在 y=${HERO_SAFE.top}..${HERO_SAFE.bottom}`
  );
};

const main = async () => {
  const isCheck = process.argv.includes('--check');
  if (isCheck) {
    await check();
    return;
  }
  await generate();
};

main().catch((error) => {
  console.error('[brand-images] failed:', error);
  process.exitCode = 1;
});
