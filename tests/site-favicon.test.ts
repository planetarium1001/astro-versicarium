import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  BRAND_SOURCE_IMAGE,
  FAVICON_DEFAULT_PATHS,
  resolveFaviconProbePlan,
  resolveFaviconSourceImage,
  shouldWriteRootIco
} from '../scripts/favicon-shared.mjs';
import { applyFaviconProbePlanToDist } from '../src/integrations/site-favicon.mjs';

import { isThemeSourceRepo } from '../scripts/lib/repo-identity.mjs';

/** 示例内容/品牌资产的断言只在主题源仓库成立；站点实例用自己的内容与资产。 */
const THEME_SOURCE_REPO = isThemeSourceRepo();


const tempDirs: string[] = [];

interface ProjectFixture {
  favicon?: Record<string, unknown>;
  publicFiles?: Record<string, string | Buffer>;
}

const defaultPublicFiles = (): Record<string, string | Buffer> => ({
  'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg" />',
  'favicon-32x32.png': Buffer.from('default-png-32'),
  'apple-touch-icon.png': Buffer.from('default-apple-touch-icon'),
  'favicon.ico': Buffer.from('default-ico')
});

/** 在临时目录里搭出生成器需要的最小项目结构：site.json + public 文件。 */
const createProject = ({
  favicon = {},
  publicFiles = defaultPublicFiles()
}: ProjectFixture = {}): string => {
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'astro-versicarium-favicon-'));
  tempDirs.push(projectRoot);

  const settingsDir = path.join(projectRoot, 'src', 'data', 'settings');
  mkdirSync(settingsDir, { recursive: true });
  writeFileSync(path.join(settingsDir, 'site.json'), JSON.stringify({ favicon }, null, 2), 'utf8');

  for (const [relativePath, content] of Object.entries(publicFiles)) {
    const target = path.join(projectRoot, 'public', relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }

  return projectRoot;
};

const createDist = (
  projectRoot: string,
  files: Record<string, string | Buffer>
): string => {
  const distDirectory = path.join(projectRoot, 'dist');
  for (const [relativePath, content] of Object.entries(files)) {
    const target = path.join(distDirectory, relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return distDirectory;
};

const resolvePlan = (projectRoot: string) => {
  const plan = resolveFaviconProbePlan(projectRoot);
  if (!plan) throw new Error('expected resolveFaviconProbePlan to return a plan');
  return plan;
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('resolveFaviconProbePlan', () => {
  it('returns null for the template default configuration', () => {
    const projectRoot = createProject({
      favicon: { ...FAVICON_DEFAULT_PATHS, appleTouchIcon: '/apple-touch-icon.png' }
    });

    expect(resolveFaviconProbePlan(projectRoot)).toBeNull();
  });

  it('returns null when every favicon field is null', () => {
    const projectRoot = createProject({
      favicon: {
        svg: null,
        png: null,
        appleTouchIcon: null,
        source: null,
        ico: null,
        manifest: null
      }
    });

    expect(resolveFaviconProbePlan(projectRoot)).toBeNull();
  });

  it('removes the default svg and replaces png targets for a custom png', () => {
    const projectRoot = createProject({
      favicon: { svg: FAVICON_DEFAULT_PATHS.svg, png: '/brand/icon.png', appleTouchIcon: null },
      publicFiles: { ...defaultPublicFiles(), 'brand/icon.png': Buffer.from('custom-png') }
    });

    expect(resolveFaviconProbePlan(projectRoot)).toEqual({
      '/favicon.svg': { remove: true },
      '/favicon-32x32.png': { type: 'image/png', generated: 'favicon-32x32.png' },
      '/apple-touch-icon.png': { type: 'image/png', generated: 'apple-touch-icon.png' }
    });
  });

  it('serves a custom svg from its absolute public path', () => {
    const projectRoot = createProject({
      favicon: { svg: '/brand/icon.svg', png: FAVICON_DEFAULT_PATHS.png },
      publicFiles: {
        ...defaultPublicFiles(),
        'brand/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" />'
      }
    });

    expect(resolveFaviconProbePlan(projectRoot)).toEqual({
      '/favicon.svg': {
        type: 'image/svg+xml',
        source: path.join(projectRoot, 'public', 'brand', 'icon.svg')
      },
      '/favicon-32x32.png': { type: 'image/png', generated: 'favicon-32x32.png' },
      '/apple-touch-icon.png': { type: 'image/png', generated: 'apple-touch-icon.png' }
    });
  });

  it('returns null when the configured custom files do not exist', () => {
    const projectRoot = createProject({
      favicon: { svg: '/brand/missing.svg', png: '/brand/missing.png' }
    });

    expect(resolveFaviconProbePlan(projectRoot)).toBeNull();
  });
});

describe('shouldWriteRootIco', () => {
  const baseState = {
    currentHash: 'current',
    generatedHash: 'generated',
    previousMarker: null as { rootIco?: boolean; rootIcoHash?: string } | null,
    sourceIsDefault: true
  };

  it('writes when the root ico is missing', () => {
    expect(shouldWriteRootIco({ ...baseState, currentHash: null })).toBe(true);
  });

  it('writes when the current ico already matches the generated one', () => {
    expect(shouldWriteRootIco({ ...baseState, currentHash: 'generated' })).toBe(true);
  });

  it('writes when the previous marker proves the ico is generated', () => {
    expect(
      shouldWriteRootIco({
        ...baseState,
        previousMarker: { rootIco: true, rootIcoHash: 'current' }
      })
    ).toBe(true);
  });

  it('writes when the source image is not the template default', () => {
    expect(shouldWriteRootIco({ ...baseState, sourceIsDefault: false })).toBe(true);
  });

  it('keeps a user-replaced ico when none of the write conditions hold', () => {
    expect(
      shouldWriteRootIco({
        ...baseState,
        previousMarker: { rootIco: true, rootIcoHash: 'other' }
      })
    ).toBe(false);
  });
});

describe('applyFaviconProbePlanToDist', () => {
  it('removes the default svg and copies generated png bytes into dist', () => {
    const projectRoot = createProject({
      favicon: { svg: null, png: '/brand/icon.png', appleTouchIcon: null },
      publicFiles: { 'brand/icon.png': Buffer.from('custom-png') }
    });
    const plan = resolvePlan(projectRoot);
    const distDirectory = createDist(projectRoot, {
      'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg" />',
      'favicon-32x32.png': 'default-png-32',
      'apple-touch-icon.png': 'default-apple-touch-icon',
      [path.join('images', 'site', 'generated', 'favicon-32x32.png')]: 'generated-png-32',
      [path.join('images', 'site', 'generated', 'apple-touch-icon.png')]:
        'generated-apple-touch-icon'
    });
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});

    applyFaviconProbePlanToDist(plan, distDirectory);

    expect(existsSync(path.join(distDirectory, 'favicon.svg'))).toBe(false);
    expect(readFileSync(path.join(distDirectory, 'favicon-32x32.png'), 'utf8')).toBe(
      'generated-png-32'
    );
    expect(readFileSync(path.join(distDirectory, 'apple-touch-icon.png'), 'utf8')).toBe(
      'generated-apple-touch-icon'
    );
    expect(info).toHaveBeenCalledTimes(1);
  });

  it('deletes the default targets when the generated files are missing', () => {
    const projectRoot = createProject({
      favicon: { svg: null, png: '/brand/icon.png', appleTouchIcon: null },
      publicFiles: { 'brand/icon.png': Buffer.from('custom-png') }
    });
    const plan = resolvePlan(projectRoot);
    const distDirectory = createDist(projectRoot, {
      'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg" />',
      'favicon-32x32.png': 'default-png-32',
      'apple-touch-icon.png': 'default-apple-touch-icon'
    });
    vi.spyOn(console, 'info').mockImplementation(() => {});

    applyFaviconProbePlanToDist(plan, distDirectory);

    expect(existsSync(path.join(distDirectory, 'favicon.svg'))).toBe(false);
    expect(existsSync(path.join(distDirectory, 'favicon-32x32.png'))).toBe(false);
    expect(existsSync(path.join(distDirectory, 'apple-touch-icon.png'))).toBe(false);
  });
});

describe('resolveFaviconSourceImage：品牌源图优先', () => {
  it('品牌源图存在时优先于站点自定义 favicon 槽位', () => {
    const projectRoot = createProject({
      favicon: { svg: '/brand/icon.svg', png: '/brand/icon.png', appleTouchIcon: null },
      publicFiles: {
        ...defaultPublicFiles(),
        'brand/icon.png': Buffer.from('custom-png'),
        'brand/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" />',
        'images/brand/versicarium-logo.png': Buffer.from('brand-source')
      }
    });

    expect(BRAND_SOURCE_IMAGE).toBe('/images/brand/versicarium-logo.png');
    expect(
      resolveFaviconSourceImage(projectRoot, { svg: '/brand/icon.svg', png: '/brand/icon.png' })
    ).toBe(path.join(projectRoot, 'public', 'images', 'brand', 'versicarium-logo.png'));
  });

  it('品牌源图缺失时保持旧顺序：favicon.png → favicon.source → favicon.svg → 默认 png → 默认 svg', () => {
    const projectRoot = createProject();
    // 没有站点自定义槽位：回退模板默认 32px PNG，行为与旧导出一致。
    expect(resolveFaviconSourceImage(projectRoot, {})).toBe(
      path.join(projectRoot, 'public', 'favicon-32x32.png')
    );

    // 站点自定义 png 仍优先于默认值。
    const customRoot = createProject({
      favicon: { png: '/brand/icon.png', source: null },
      publicFiles: { ...defaultPublicFiles(), 'brand/icon.png': Buffer.from('custom-png') }
    });
    expect(resolveFaviconSourceImage(customRoot, { png: '/brand/icon.png' })).toBe(
      path.join(customRoot, 'public', 'brand', 'icon.png')
    );
  });

  it('默认 PNG 缺失时仍能回退到默认 SVG', () => {
    const projectRoot = createProject({
      publicFiles: { 'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg" />' }
    });

    expect(resolveFaviconSourceImage(projectRoot, {})).toBe(
      path.join(projectRoot, 'public', 'favicon.svg')
    );
  });

  it('没有任何候选源图时返回 null', () => {
    const projectRoot = createProject({
      publicFiles: { 'apple-touch-icon.png': Buffer.from('only-touch-icon') }
    });

    expect(resolveFaviconSourceImage(projectRoot, {})).toBeNull();
  });
});

/**
 * 品牌图标产物守门：断言的是「生成后的仓库状态」，不是生成逻辑本身。
 * 任何一条失败都说明产物过期或生成链退化，重新跑 `node scripts/favicon.mjs`。
 */
describe('品牌图标产物守门', () => {
  const REGENERATE_HINT = '产物缺失或过期：先跑 node scripts/favicon.mjs';
  const publicPath = (...segments: string[]): string => path.resolve('public', ...segments);

  interface PngAlphaStats {
    width: number;
    height: number;
    minAlpha: number;
    cornerAlpha: number[];
  }

  const readPngAlphaStats = async (filePath: string): Promise<PngAlphaStats> => {
    const { data, info } = await sharp(filePath)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const { width, height, channels } = info;
    // noUncheckedIndexedAccess 下按下标取 Buffer 会是 number | undefined，
    // 这里读的是已经 toBuffer 出来的完整像素，越界值按 0 处理即可。
    const alphaAt = (x: number, y: number): number =>
      data[(y * width + x) * channels + 3] ?? 0;
    let minAlpha = 255;
    for (let index = 3; index < data.length; index += channels) {
      minAlpha = Math.min(minAlpha, data[index] ?? 0);
    }
    return {
      width,
      height,
      minAlpha,
      cornerAlpha: [alphaAt(0, 0), alphaAt(width - 1, 0), alphaAt(0, height - 1), alphaAt(width - 1, height - 1)]
    };
  };

  const readPngSize = async (filePath: string): Promise<[number | undefined, number | undefined]> => {
    const meta = await sharp(filePath).metadata();
    return [meta.width, meta.height];
  };

  const readPngSizeFromBuffer = async (
    buffer: Buffer
  ): Promise<[number | undefined, number | undefined]> => {
    const meta = await sharp(buffer).metadata();
    return [meta.width, meta.height];
  };

  interface IcoFrame {
    width: number;
    height: number;
    bitCount: number;
    byteLength: number;
    offset: number;
  }

  /** 只解析 ICO 目录头，够判断帧数与帧尺寸。 */
  const readIcoFrames = (buffer: Buffer): IcoFrame[] => {
    expect(buffer.readUInt16LE(0), 'ICO reserved 字段应为 0').toBe(0);
    expect(buffer.readUInt16LE(2), 'ICO type 应为 1（图标）').toBe(1);
    const count = buffer.readUInt16LE(4);
    return Array.from({ length: count }, (_, index) => {
      const entry = 6 + index * 16;
      const dimension = (value: number): number => (value === 0 ? 256 : value);
      return {
        width: dimension(buffer.readUInt8(entry)),
        height: dimension(buffer.readUInt8(entry + 1)),
        bitCount: buffer.readUInt16LE(entry + 6),
        byteLength: buffer.readUInt32LE(entry + 8),
        offset: buffer.readUInt32LE(entry + 12)
      };
    });
  };

  it('根 favicon-32x32.png 是 32×32 RGBA 且四角透明', async () => {
    const filePath = publicPath('favicon-32x32.png');
    expect(existsSync(filePath), `${filePath} 不存在；${REGENERATE_HINT}`).toBe(true);
    const [width, height] = await readPngSize(filePath);
    expect([width, height], `${filePath} 尺寸应为 32×32；${REGENERATE_HINT}`).toEqual([32, 32]);
    const stats = await readPngAlphaStats(filePath);
    expect(stats.cornerAlpha, '徽章四角应保留透明（alpha=0）').toEqual([0, 0, 0, 0]);
  });

  it('根 favicon.ico 是 16/32/48 三帧，且每帧都是 32 位 PNG 编码', () => {
    const filePath = publicPath('favicon.ico');
    expect(existsSync(filePath), `${filePath} 不存在；${REGENERATE_HINT}`).toBe(true);
    const buffer = readFileSync(filePath);
    const frames = readIcoFrames(buffer);
    expect(
      frames.map((frame) => [frame.width, frame.height]),
      `根 ICO 应为 16/32/48 三帧；${REGENERATE_HINT}`
    ).toEqual([
      [16, 16],
      [32, 32],
      [48, 48]
    ]);
    for (const frame of frames) {
      expect(frame.bitCount, 'ICO 帧应为 32 位').toBe(32);
      const frameBytes = buffer.subarray(frame.offset, frame.offset + frame.byteLength);
      // sharp 输出 PNG 帧：PNG 魔数 89 50 4E 47
      expect([...frameBytes.subarray(0, 4)], 'ICO 帧应是 PNG 编码（8 89 50 4E 47）').toEqual([
        0x89, 0x50, 0x4e, 0x47
      ]);
    }
  });

  it.runIf(THEME_SOURCE_REPO)('根 ICO 与生成标记一致（rootIco:true、source 指向品牌源图）', () => {
    const markerPath = path.resolve('tools', 'favicon-generated.json');
    expect(existsSync(markerPath), `${markerPath} 不存在；${REGENERATE_HINT}`).toBe(true);
    const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as {
      rootIco?: boolean;
      rootIcoHash?: string;
      source?: string;
    };
    expect(marker.rootIco, '生成器应接管根 /favicon.ico（rootIco:true）').toBe(true);
    expect(marker.source, '源图应指向品牌源图').toBe('public/images/brand/versicarium-logo.png');
    const rootIcoHash = createHash('sha256')
      .update(readFileSync(publicPath('favicon.ico')))
      .digest('hex');
    expect(marker.rootIcoHash, '生成标记里的 ICO 哈希应等于当前根 ICO').toBe(rootIcoHash);
  });

  it('favicon.svg 内嵌 64px PNG base64，≤32KB 且不引用外部资源', async () => {
    const filePath = publicPath('favicon.svg');
    expect(existsSync(filePath), `${filePath} 不存在；${REGENERATE_HINT}`).toBe(true);
    const svg = readFileSync(filePath, 'utf8');

    expect(svg).toContain('viewBox="0 0 100 100"');
    expect(svg).toContain('data:image/png;base64,');
    expect(
      Buffer.byteLength(svg, 'utf8'),
      'favicon.svg 超过 32KB，说明内嵌了过大的位图'
    ).toBeLessThanOrEqual(32 * 1024);
    expect(svg, 'SVG 不得引用 569KB 源图').not.toContain('versicarium-logo.png');
    // xmlns 是命名空间声明，不是外部引用；去掉后再检查外链。
    const withoutNamespaceDeclarations = svg.replace(/xmlns(:\w+)?="[^"]*"/g, '');
    expect(withoutNamespaceDeclarations, 'SVG 不得引用任何 http(s) 外部资源').not.toMatch(
      /https?:\/\//
    );

    const base64 = svg.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)?.[1] ?? '';
    expect(base64.length, 'SVG 里没有可解析的 base64 PNG').toBeGreaterThan(0);
    const embedded = Buffer.from(base64, 'base64');
    const [width, height] = await readPngSizeFromBuffer(embedded);
    expect([width, height], '内嵌 PNG 应为 64×64').toEqual([64, 64]);
  });

  it('根 apple-touch-icon.png 是 180×180 不透明暖白实底', async () => {
    const filePath = publicPath('apple-touch-icon.png');
    expect(existsSync(filePath), `${filePath} 不存在；${REGENERATE_HINT}`).toBe(true);
    const [width, height] = await readPngSize(filePath);
    expect([width, height], `${filePath} 尺寸应为 180×180`).toEqual([180, 180]);
    const stats = await readPngAlphaStats(filePath);
    expect(stats.minAlpha, 'iOS 主屏图标必须不透明（alpha 全 255）').toBe(255);
  });

  it('generated/favicon-16x16.png 是 16×16 且四角透明', async () => {
    const filePath = publicPath('images', 'site', 'generated', 'favicon-16x16.png');
    expect(existsSync(filePath), `${filePath} 不存在；${REGENERATE_HINT}`).toBe(true);
    const [width, height] = await readPngSize(filePath);
    expect([width, height], `${filePath} 尺寸应为 16×16`).toEqual([16, 16]);
    const stats = await readPngAlphaStats(filePath);
    expect(stats.cornerAlpha, '16px 图标四角应保持透明').toEqual([0, 0, 0, 0]);
  });

  it.runIf(THEME_SOURCE_REPO)('generated 的 32px 与 apple-touch 与根文件逐字节相同', () => {
    const pairs: Array<[string, string]> = [
      ['favicon-32x32.png', path.join('images', 'site', 'generated', 'favicon-32x32.png')],
      ['apple-touch-icon.png', path.join('images', 'site', 'generated', 'apple-touch-icon.png')]
    ];
    for (const [rootName, generatedName] of pairs) {
      const rootPath = publicPath(rootName);
      const generatedPath = publicPath(generatedName);
      expect(existsSync(generatedPath), `${generatedPath} 不存在；${REGENERATE_HINT}`).toBe(true);
      expect(
        readFileSync(generatedPath).equals(readFileSync(rootPath)),
        `${generatedName} 应与根 ${rootName} 同图（同一函数产出）`
      ).toBe(true);
    }
  });

  it.runIf(THEME_SOURCE_REPO)('PWA 图标 192/512 不透明，且 manifest 结构不变', async () => {
    for (const size of [192, 512]) {
      const filePath = publicPath('images', 'site', 'generated', `icon-${size}.png`);
      expect(existsSync(filePath), `${filePath} 不存在；${REGENERATE_HINT}`).toBe(true);
      const [width, height] = await readPngSize(filePath);
      expect([width, height], `${filePath} 尺寸应为 ${size}×${size}`).toEqual([size, size]);
      const stats = await readPngAlphaStats(filePath);
      expect(stats.minAlpha, 'PWA 图标（maskable 安全圆）必须不透明').toBe(255);
    }

    const manifestPath = publicPath('images', 'site', 'generated', 'site.webmanifest');
    expect(existsSync(manifestPath), `${manifestPath} 不存在；${REGENERATE_HINT}`).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      icons: Array<{ src: string; sizes: string; type: string }>;
      background_color: string;
      theme_color: string;
      display: string;
    };
    expect(manifest.icons).toEqual([
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }
    ]);
    expect(manifest.background_color).toBe('#fffefc');
    expect(manifest.theme_color).toBe('#b91c1c');
    expect(manifest.display).toBe('standalone');
  });

  it.runIf(THEME_SOURCE_REPO)('停止生成死产物 generated/favicon.ico', () => {
    expect(
      existsSync(path.resolve('public', 'images', 'site', 'generated', 'favicon.ico')),
      'generated/favicon.ico 无任何引用（GENERATED_SITE_FAVICON.ico 指向根 /favicon.ico），不应再生成'
    ).toBe(false);
  });

  it.runIf(THEME_SOURCE_REPO)('作者头像 public/author/avatar.png 是 256×256 不透明暖白实底', async () => {
    const filePath = publicPath('author', 'avatar.png');
    expect(
      existsSync(filePath),
      `${filePath} 不存在（头像已从 author/avatar.svg 迁到 author/avatar.png）；${REGENERATE_HINT}`
    ).toBe(true);
    const [width, height] = await readPngSize(filePath);
    expect([width, height], `${filePath} 应为 1:1 的 256×256`).toEqual([256, 256]);
    const stats = await readPngAlphaStats(filePath);
    expect(stats.minAlpha, '头像用暖白实底，必须不透明（明暗两种背景上都不开洞）').toBe(255);
  });
});
