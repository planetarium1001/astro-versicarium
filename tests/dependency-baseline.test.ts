import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * 依赖基线（SEC-02 / P1-3）：把「本轮升级必须达到的版本与安全底线」冻结成离线测试。
 *
 * 为什么不用 `npm audit`：它需要联网，且 audit 的口径会随 advisory 数据库变化；
 * 这里只断言本仓真实锁定的版本（package.json + package-lock.json）不低于修复版本，
 * 防止有人把安全 override 回退或把依赖降级而不自知。`npm run audit:prod` 仍是权威门禁。
 */

const ROOT = process.cwd();
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
const requirements = readFileSync(path.join(ROOT, 'requirements.txt'), 'utf8');

type Version = number[];

const parseVersion = (value: string): Version | null => {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(value);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
};

const atLeast = (actual: string, floor: string): boolean => {
  const left = parseVersion(actual);
  const right = parseVersion(floor);
  if (!left || !right) throw new Error(`cannot compare versions: ${actual} / ${floor}`);
  for (let index = 0; index < 3; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return true;
};

const declared = (name: string): string => {
  const value = { ...pkg.dependencies, ...pkg.devDependencies }[name];
  if (typeof value !== 'string') throw new Error(`dependency not declared: ${name}`);
  return value.replace(/^[^\d]*/, '');
};

const locked = (name: string): string => {
  const entry = lock.packages?.[`node_modules/${name}`];
  if (!entry?.version) throw new Error(`dependency not locked: ${name}`);
  return String(entry.version);
};

const override = (name: string): string => {
  const value = pkg.overrides?.[name];
  if (typeof value !== 'string') throw new Error(`override not declared: ${name}`);
  return value;
};

describe('依赖基线：安全修复版本不得回退', () => {
  it.each([
    ['astro', '7.4.13'],
    ['@lucide/astro', '1.84.0'],
    ['@astrojs/sitemap', '3.7.6'],
    ['@astrojs/markdown-remark', '7.3.10'],
    ['@astrojs/svelte', '9.1.6'],
    ['sharp', '0.35.6'],
    ['svelte', '5.59.2'],
    ['vitest', '4.1.12']
  ])('%s >= %s', (name, floor) => {
    expect(atLeast(declared(name), floor), `${name} declared ${declared(name)}`).toBe(true);
    expect(atLeast(locked(name), floor), `${name} locked ${locked(name)}`).toBe(true);
  });

  it.each([
    ['undici', '8.14.0'],
    ['fast-uri', '3.1.9'],
    ['fast-xml-parser', '5.12.1'],
    ['devalue', '5.9.4'],
    ['svgo', '4.1.0'],
    ['source-map-js', '1.3.0'],
    ['smol-toml', '1.9.1'],
    ['zod', '4.6.7'],
    ['ajv', '8.20.0'],
    ['postcss', '8.5.34']
  ])('override %s >= %s', (name, floor) => {
    expect(atLeast(override(name), floor), `override ${name}=${override(name)}`).toBe(true);
    expect(atLeast(locked(name), floor), `${name} locked ${locked(name)}`).toBe(true);
  });

  it('不再保留无消费者的 rollup / js-yaml override（死配置）', () => {
    expect(pkg.overrides?.rollup).toBeUndefined();
    expect(pkg.overrides?.['js-yaml']).toBeUndefined();
  });

  it('工具链兼容性 pin 仍在（anymatch.picomatch / h3 / yaml / yaml-language-server / volar-service-yaml）', () => {
    expect((pkg.overrides?.anymatch as Record<string, string> | undefined)?.picomatch).toBe('2.3.2');
    expect(pkg.overrides?.h3).toBe('1.15.9');
    expect(pkg.overrides?.yaml).toBe('2.8.3');
    expect(pkg.overrides?.['yaml-language-server']).toBe('1.20.0');
    expect(pkg.overrides?.['volar-service-yaml']).toBe('0.0.70');
  });

  it('审计脚本与 CI 接线存在', () => {
    expect(pkg.scripts['audit:prod']).toContain('npm audit --omit=dev');
    expect(readFileSync(path.join(ROOT, '.github/workflows/security.yml'), 'utf8')).toContain(
      'npm run audit:prod'
    );
    expect(readFileSync(path.join(ROOT, '.github/dependabot.yml'), 'utf8')).toContain(
      'package-ecosystem: npm'
    );
  });
});

describe('字体工具链版本与已提交产物同源', () => {
  it('requirements.txt 锁定 fonttools 4.67.0 / brotli 1.2.0（116 面产物的生成版本）', () => {
    expect(requirements).toContain('fonttools==4.67.0');
    expect(requirements).toContain('brotli==1.2.0');
  });
});
