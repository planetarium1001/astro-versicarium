import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promises as fs } from 'node:fs';

import { PATHS } from './font/config.mjs';
import { serializeManifest } from './font/manifest.mjs';
import { collectPageCharsets, withPageCharsets } from './font/page-charsets.mjs';

/* font:build：字体资产重建编排。
   顺序：font:fetch（缓存命中不联网）→ font:charset → build（取得 dist）→ font:roles →
        font:subset → 逐页角色字符集 → 最终 build。
   说明：
   - dist 是角色字符集的唯一来源，roles 之前必须有一次完整构建；
   - subset 会改写生成 CSS，最终再构建一次让页面产物引用最新 CSS；
   - 逐页角色字符集（manifest 的 pageCharsets）同样只能从 dist 取：BaseLayout 构建期按路由
     判断本页要不要加载 DLC CSS（0 命中页不加载），所以它必须写回清单，供之后的普通 build 复用；
     这一步即使 font:subset 走了增量短路也要跑（页面分布可能变了而字符集没变）；
   - 维护者提交字体资产，CI 不运行 font:build（.github/workflows/font.yml 例外：label 触发，用来复核产物）。
   - --force 会转发给 font:subset，强制完整重建：font:subset 默认在「输入未变且 116 面齐全」时短路，
     而 CI 需要真的跑一遍 Python 管线才能复核产物，所以 font.yml 必须带 --force。 */

const args = new Set(process.argv.slice(2));
const SKIP_FETCH = args.has('--skip-fetch');
const SKIP_BUILD = args.has('--skip-build');
const SKIP_FINAL_BUILD = args.has('--skip-final-build');
// 转发给 font:subset 的额外参数。
const SUBSET_ARGS = args.has('--force') ? ['--force'] : [];

const run = (label, command, commandArgs) => {
  console.log(`\n[font:build] ===> ${label}: ${command} ${commandArgs.join(' ')}`);
  const result = spawnSync(command, commandArgs, { stdio: 'inherit' });
  if (result.error) {
    console.error(`[font:build] ${label} 启动失败: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[font:build] ${label} 失败（退出码 ${result.status}）`);
    process.exit(result.status ?? 1);
  }
};

const npm = (script, extraArgs = []) => {
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  run(script, command, ['run', script, ...(extraArgs.length ? ['--', ...extraArgs] : [])]);
};

/**
 * 把 dist 的逐页角色字符集写入 tools/font-manifest.json。
 *
 * 为什么由这里写而不是 font:subset：字符集是 subset 的输入，逐页字符集是 subset 输出的
 * 页面级事实（需要 dist + 新分片覆盖），两者生成时机不同；`font:subset` 单独跑时清单会
 * 丢掉 pageCharsets，BaseLayout 会退回全站兜底口径（行为与 0.2.6 相同），不会静默丢字形。
 */
const recordPageCharsets = async () => {
  if (!existsSync(PATHS.dist)) {
    console.warn('[font:build] 跳过 pageCharsets：dist 不存在（先跑一次 npm run build）');
    return;
  }
  const pageCharsets = await collectPageCharsets({ distDir: PATHS.dist });
  const manifest = JSON.parse(await fs.readFile(PATHS.fontManifest, 'utf8'));
  await fs.writeFile(PATHS.fontManifest, serializeManifest(withPageCharsets(manifest, pageCharsets)), 'utf8');
  console.log(`[font:build] pageCharsets：记录 ${Object.keys(pageCharsets).length} 个公开路由（DLC CSS 按页命中）`);
};

if (!SKIP_FETCH) npm('font:fetch');
else console.log('[font:build] 跳过 font:fetch（--skip-fetch）');

npm('font:charset');

if (!SKIP_BUILD) npm('build');
else console.log('[font:build] 跳过首次 build（--skip-build）：dist 必须已存在且最新');

npm('font:roles');
npm('font:subset', SUBSET_ARGS);
await recordPageCharsets();

if (!SKIP_FINAL_BUILD) npm('build');
else console.log('[font:build] 跳过最终 build（--skip-final-build）');

console.log('\n[font:build] 完成：提交 public/fonts/base|dlc、src/styles/fonts*.generated.css、tools/font-manifest.json、tools/charset-*.json/txt');
