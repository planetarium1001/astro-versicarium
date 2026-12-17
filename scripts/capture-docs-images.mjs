#!/usr/bin/env node
/**
 * capture-docs-images：用系统 Chrome（CDP）重拍 docs/images 的 12 张站点截图。
 *
 * 为什么不引依赖
 * - 仓库不带 Playwright / Puppeteer，也不该为了 12 张图背一个浏览器驱动；
 *   Chrome 自带 DevTools Protocol：`--remote-debugging-port=0` 让 Chrome 自己挑端口，
 *   端口从 `<user-data-dir>/DevToolsActivePort` 第一行读回，Node 22+ 自带全局 WebSocket，
 *   直连 page target 即可，不需要中间层。
 *
 * 为什么图不能「随便截」
 * - 字体是自托管的 woff2 子集，字体就位前后字宽会跳；每张都等 `document.fonts.ready`，
 *   等页面上已经发起加载的 `<img>` 落地（懒加载图有超时兜底），最后多停 800ms。
 * - 亮/暗不是点主题按钮，而是 `Emulation.setEmulatedMedia` 直接改
 *   `prefers-color-scheme`：首屏内联脚本按 matchMedia 写 `data-theme`，一导航就是正确主题。
 *
 * 两个服务
 * - 生产构建（dist/）：自动起 `python3 -m http.server`；用 `--base=` 可以复用已起的服务。
 * - 后台页面只在 DEV 存在：dist 里的 `/admin/**` 只是一句「请跑 npm run dev」的说明，
 *   所以 admin-* 两张要 dev server。不传 `--dev-base` 时脚本自己起 `npm run dev`，
 *   传了就复用（适合先起服务、反复调构图）。
 *
 * 用法
 *   node scripts/capture-docs-images.mjs                       # 12 张全部重拍
 *   node scripts/capture-docs-images.mjs --only=home-light,mobile-home
 *   node scripts/capture-docs-images.mjs --base=http://127.0.0.1:8099
 *   node scripts/capture-docs-images.mjs --dev-base=http://127.0.0.1:4322 --only=admin-light
 *   node scripts/capture-docs-images.mjs --list                # 只列截图名字、页面与视口
 *   node scripts/capture-docs-images.mjs --keep                # 保留 Chrome profile 与 PNG
 *
 * 脚本自带诊断：主文档 HTTP 状态、4xx/5xx 资源、console error、未捕获异常、破图、
 * Vite/Astro 报错浮层、出图尺寸与平均色；任何一张失败都会打印原因并以退出码 1 结束
 * （其余图继续拍），成功时打印可抄进 handoff 的汇总表。
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import sharp from 'sharp';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
/** Astro 7 的 dev server 锁文件（.gitignore 覆盖）：里面记着已在运行的地址。 */
const DEV_LOCK_FILE = path.join(ROOT, '.astro', 'dev.json');
const DEFAULT_OUT_DIR = 'docs/images';
const DEFAULT_QUALITY = 76;
const DEFAULT_STATIC_PORT = 8099;
const DEFAULT_DEV_PORT = 4322;
/** 字体与图片就位后再等一会儿：留出抗锯齿、Web 字体 fallback 与滚动锚定的余量。 */
const SETTLE_MS = 800;
/** 懒加载图可能一直不触发 load，等它们要有上限。 */
const IMAGE_WAIT_MS = 5_000;
const NAV_TIMEOUT_MS = 60_000;
const CDP_TIMEOUT_MS = 30_000;

const DESKTOP = { width: 1440, height: 810, deviceScaleFactor: 1, mobile: false };
/** 390×844 @2 → 780×1688，与 `docs/images/mobile-*.webp` 的既有尺寸一致。 */
const MOBILE = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };

/**
 * 12 张截图。文件名被 README 与 docs/*.md 直接引用，改名字要同步改文档。
 *
 * server：build = 生产构建（dist）；dev = 开发服务器（后台页面只在 DEV 存在）。
 * click / waitFor：先点击再等目标出现（项目页用 `<dialog>` 打开项目卡）。
 * hide：截图前隐藏的元素选择器（dev server 的浮动工具栏不进图）。
 */
const ARTICLE_SHOT_PATH = existsSync(path.join(DIST_DIR, 'blog', 'why-versicarium', 'index.html'))
  ? '/blog/why-versicarium/'
  : '/blog/2026-12-01-theme-introduction/';

const SHOTS = [
  { name: 'home-light', server: 'build', path: '/', scheme: 'light', viewport: DESKTOP, note: '首页' },
  { name: 'home-dark', server: 'build', path: '/', scheme: 'dark', viewport: DESKTOP, note: '首页' },
  {
    name: 'article-light',
    server: 'build',
    path: ARTICLE_SHOT_PATH,
    scheme: 'light',
    viewport: DESKTOP,
    note: '文章页'
  },
  {
    name: 'article-dark',
    server: 'build',
    path: ARTICLE_SHOT_PATH,
    scheme: 'dark',
    viewport: DESKTOP,
    note: '文章页'
  },
  { name: 'archive-light', server: 'build', path: '/archive/', scheme: 'light', viewport: DESKTOP, note: '归档页' },
  { name: 'archive-dark', server: 'build', path: '/archive/', scheme: 'dark', viewport: DESKTOP, note: '归档页' },
  {
    name: 'admin-light',
    server: 'dev',
    path: '/admin/theme/',
    scheme: 'light',
    viewport: DESKTOP,
    hide: ['astro-dev-toolbar'],
    note: '后台主题设置（站点时区选择器）'
  },
  {
    name: 'admin-dark',
    server: 'dev',
    path: '/admin/theme/',
    scheme: 'dark',
    viewport: DESKTOP,
    hide: ['astro-dev-toolbar'],
    note: '后台主题设置（站点时区选择器）'
  },
  {
    name: 'projects-dialog-light',
    server: 'build',
    path: '/projects/',
    scheme: 'light',
    viewport: DESKTOP,
    click: '[data-project-open]',
    waitFor: 'dialog[open]',
    settleMs: 700,
    note: '项目页 + 项目卡弹窗'
  },
  {
    name: 'projects-dialog-dark',
    server: 'build',
    path: '/projects/',
    scheme: 'dark',
    viewport: DESKTOP,
    click: '[data-project-open]',
    waitFor: 'dialog[open]',
    settleMs: 700,
    note: '项目页 + 项目卡弹窗'
  },
  { name: 'mobile-home', server: 'build', path: '/', scheme: 'light', viewport: MOBILE, note: '移动端首页' },
  {
    name: 'mobile-article',
    server: 'build',
    path: ARTICLE_SHOT_PATH,
    scheme: 'light',
    viewport: MOBILE,
    note: '移动端文章页'
  }
];

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
].filter(Boolean);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const formatBytes = (bytes) => `${bytes.toLocaleString('en-US')} B`;

const toPosix = (value) => value.split(path.sep).join('/');

/** 相对路径出了仓库根就退回绝对路径，日志里不出现一串 ../../。 */
const describePath = (target) => {
  const relative = path.relative(ROOT, target);
  return relative && !relative.startsWith('..') ? toPosix(relative) : toPosix(target);
};

const log = (message) => console.log(`[capture] ${message}`);
const warn = (message) => console.warn(`[capture] ! ${message}`);

// ---------------------------------------------------------------------------
// 命令行参数
// ---------------------------------------------------------------------------

const HELP = `用法：node scripts/capture-docs-images.mjs [选项]

  --only=<名字[,名字]>  只重拍指定截图（见 --list）
  --base=<url>          复用已起的静态服务（dist 根地址），不再自己起 python3
  --dev-base=<url>      复用已起的 dev server（后台截图用），不再自己起 npm run dev
  --out=<dir>           输出目录，默认 ${DEFAULT_OUT_DIR}
  --quality=<1-100>     webp 质量，默认 ${DEFAULT_QUALITY}
  --port=<n>            自己起静态服务时的起始端口，默认 ${DEFAULT_STATIC_PORT}（占用则往后找）
  --dev-port=<n>        自己起 dev server 时的起始端口，默认 ${DEFAULT_DEV_PORT}（占用则往后找）
  --strict              console error 也算失败（默认只打印警告）
  --keep                保留 Chrome profile 与中间 PNG（调试构图用）
  --list                只列出截图名字、页面与视口
  --help                显示本说明
`;

const parsePort = (value, flag) => {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${flag} 需要 1-65535 的整数，收到 ${value}`);
  }
  return port;
};

const parseArgs = (argv) => {
  const options = {
    only: [],
    base: null,
    devBase: null,
    outDir: DEFAULT_OUT_DIR,
    quality: DEFAULT_QUALITY,
    staticPort: DEFAULT_STATIC_PORT,
    devPort: DEFAULT_DEV_PORT,
    strict: false,
    keep: false,
    list: false,
    help: false
  };

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--list') {
      options.list = true;
      continue;
    }
    if (arg === '--strict') {
      options.strict = true;
      continue;
    }
    if (arg === '--keep') {
      options.keep = true;
      continue;
    }
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) throw new Error(`不认识的参数：${arg}（--help 看用法）`);
    const [, key, rawValue] = match;
    const value = rawValue ?? '';
    switch (key) {
      case 'only':
        options.only.push(
          ...value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
        );
        break;
      case 'base':
        options.base = value.replace(/\/+$/, '') || null;
        break;
      case 'dev-base':
        options.devBase = value.replace(/\/+$/, '') || null;
        break;
      case 'out':
        options.outDir = value || DEFAULT_OUT_DIR;
        break;
      case 'quality': {
        const quality = Number(value);
        if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
          throw new Error(`--quality 需要 1-100 的整数，收到 ${value}`);
        }
        options.quality = quality;
        break;
      }
      case 'port':
        options.staticPort = parsePort(value, '--port');
        break;
      case 'dev-port':
        options.devPort = parsePort(value, '--dev-port');
        break;
      default:
        throw new Error(`不认识的参数：--${key}（--help 看用法）`);
    }
  }

  return options;
};

const selectShots = (options) => {
  if (options.only.length === 0) return SHOTS;
  const known = new Set(SHOTS.map((shot) => shot.name));
  const unknown = options.only.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new Error(`--only 里有不存在的截图：${unknown.join(', ')}（--list 看可选项）`);
  }
  const wanted = new Set(options.only);
  return SHOTS.filter((shot) => wanted.has(shot.name));
};

const printShotList = () => {
  console.log('name                        server  scheme  viewport       path');
  for (const shot of SHOTS) {
    const viewport = `${shot.viewport.width}×${shot.viewport.height}@${shot.viewport.deviceScaleFactor}`;
    console.log(
      `${shot.name.padEnd(27)} ${shot.server.padEnd(6)}  ${shot.scheme.padEnd(6)}  ${viewport.padEnd(14)} ${shot.path}  # ${shot.note}`
    );
  }
};

// ---------------------------------------------------------------------------
// 端口与 HTTP 探测
// ---------------------------------------------------------------------------

const isPortFree = (port) =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => {
      probe.close(() => resolve(true));
    });
    probe.listen(port, '127.0.0.1');
  });

const findFreePort = async (start) => {
  for (let port = start; port < start + 40; port += 1) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(`从 ${start} 起找不到空闲端口；用 --port/--dev-port 指定别的起始端口`);
};

const probeHttp = async (url) => {
  try {
    const response = await fetch(url, { redirect: 'manual' });
    return response.status;
  } catch {
    return 0;
  }
};

const waitForHttp = async (url, { timeoutMs, label, onPoll }) => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const status = await probeHttp(url);
    if (status >= 200 && status < 400) return;
    if (onPoll) onPoll();
    await sleep(250);
  }
  throw new Error(`${label} 在 ${Math.round(timeoutMs / 1000)}s 内没有就绪：${url}`);
};

// ---------------------------------------------------------------------------
// 静态服务 / dev server
// ---------------------------------------------------------------------------

/** 从 dist 的 HTML 反推部署 base：Astro 的 base 只改 URL，不搬家产物目录。 */
const detectDeployBase = () => {
  const html = readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8');
  const match = /(?:href|src)="([^"]*?)\/_astro\/[^"]+\.(?:css|js)"/.exec(html);
  if (!match) return '/';
  const base = match[1] || '/';
  return base.endsWith('/') ? base : `${base}/`;
};

const startStaticServer = async (port, sessionDir) => {
  if (!existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error(
      '找不到 dist/index.html；先在仓库根跑一次 npm run build（SITE_URL 必填，见 docs/deploy.md）'
    );
  }
  const deployBase = detectDeployBase();

  // 产物目录不含 base（GitHub Pages 把 dist 铺到子路径下），所以 base 非根时
  // 在临时目录里放一个同名符号链接，让 URL 与文件路径对得上。
  let serveRoot = DIST_DIR;
  if (deployBase !== '/') {
    const mirrorDir = path.join(sessionDir, 'www');
    // 去掉首尾斜杠：带尾斜杠的 symlink 目标会被内核当成「必须已存在的目录」。
    const leaf = path.join(mirrorDir, deployBase.replace(/^\/+|\/+$/g, ''));
    mkdirSync(path.dirname(leaf), { recursive: true });
    symlinkSync(DIST_DIR, leaf, 'dir');
    serveRoot = mirrorDir;
    log(`部署 base 为 ${deployBase}，用符号链接把 dist 挂到临时根下`);
  }

  const child = spawn(
    'python3',
    ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', serveRoot],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let output = '';
  const collect = (chunk) => {
    output = (output + chunk.toString()).slice(-4000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  let spawnError = null;
  child.on('error', (error) => {
    spawnError = error;
  });

  const url = `http://127.0.0.1:${port}${deployBase}`;
  try {
    await waitForHttp(url, {
      timeoutMs: 15_000,
      label: '静态服务',
      onPoll: () => {
        if (spawnError) throw new Error(`python3 启动失败：${spawnError.message}`);
        if (child.exitCode !== null) {
          throw new Error(
            output.includes('Address already in use')
              ? `端口 ${port} 被占用；用 --port 换一个`
              : `python3 -m http.server 已退出（退出码 ${child.exitCode}）`
          );
        }
      }
    });
  } catch (error) {
    child.kill('SIGTERM');
    throw new Error(
      `${error.message}\n静态服务输出：\n${output.trim() || '(无)'}\n` +
        '需要 python3（先确认 `python3 --version` 可用），或用 --base= 复用已起的服务。'
    );
  }

  log(`静态服务 ${url}（python3 -m http.server ${port}，root ${describePath(serveRoot)}）`);
  return {
    url,
    stop: () => {
      child.kill('SIGTERM');
    }
  };
};

/**
 * Astro 7 起一个项目同时只允许一个 dev server：第二个会打印「Another astro dev server
 * is already running」并带上已在运行的那个地址。遇到这种情况直接复用更省事——
 * dev server 看图即所得，截图要的正是当前工作树。
 */
const reuseRunningDevServer = async () => {
  let url = null;
  try {
    const lock = JSON.parse(readFileSync(DEV_LOCK_FILE, 'utf8'));
    if (typeof lock.url === 'string' && lock.url) url = lock.url.replace(/\/+$/, '');
  } catch {
    return null;
  }
  if (!url) return null;
  const status = await probeHttp(`${url}/admin/theme/`);
  if (status < 200 || status >= 400) return null;
  log(`检测到已在运行的 dev server ${url}（${toPosix(path.relative(ROOT, DEV_LOCK_FILE))}），直接复用`);
  return { url, stop: () => {} };
};

/** 启动失败时兜底：从报错文本里抠出已在运行的地址。 */
const findRunningDevServer = (output) => {
  const match = /Another astro dev server is already running[\s\S]{0,400}?URL:\s*(https?:\/\/\S+)/.exec(
    output
  );
  return match ? match[1].replace(/\/+$/, '') : null;
};

const isProcessAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * dev server 被 SIGTERM 收掉时来不及自己删锁文件；确认锁里的 pid 已经不在，
 * 就把 `.astro/dev.json` 清掉，避免下次 `astro dev` 看到一条假记录。
 * 别人的 dev server 还活着时不动它。
 */
const pruneStaleDevLock = () => {
  try {
    const lock = JSON.parse(readFileSync(DEV_LOCK_FILE, 'utf8'));
    if (typeof lock.pid === 'number' && !isProcessAlive(lock.pid)) {
      rmSync(DEV_LOCK_FILE, { force: true });
      log('清理了过期的 dev server 锁文件（.astro/dev.json）');
    }
  } catch {
    // 没有锁文件、或锁文件不是 JSON：都不需要处理
  }
};

const startDevServer = async (port) => {
  const running = await reuseRunningDevServer();
  if (running) return running;

  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  // detached：npm 会再拉 astro/vite 子进程，独立进程组才能在结束时一起收掉。
  const child = spawn(npmCommand, ['run', 'dev', '--', '--port', String(port), '--host', '127.0.0.1'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true
  });
  const output = [];
  const collect = (chunk) => {
    output.push(chunk.toString());
    if (output.length > 80) output.shift();
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);

  let spawnError = null;
  child.on('error', (error) => {
    spawnError = error;
  });

  const url = `http://127.0.0.1:${port}`;
  const startedAt = Date.now();
  try {
    await waitForHttp(`${url}/admin/theme/`, {
      timeoutMs: 120_000,
      label: 'dev server',
      onPoll: () => {
        if (spawnError) throw new Error(`npm 启动失败：${spawnError.message}`);
        if (child.exitCode !== null) {
          throw new Error(`npm run dev 已退出（退出码 ${child.exitCode}）`);
        }
      }
    });
  } catch (error) {
    child.kill('SIGTERM');
    const collected = output.join('');
    const runningUrl = findRunningDevServer(collected);
    if (runningUrl) {
      const reachable = await probeHttp(`${runningUrl}/admin/theme/`);
      if (reachable >= 200 && reachable < 400) {
        log(`已有 dev server 在 ${runningUrl}，直接复用它（下次可用 --dev-base 显式指定）`);
        return { url: runningUrl, stop: () => {} };
      }
    }
    throw new Error(
      `${error.message}\n启动 ${Math.round((Date.now() - startedAt) / 1000)}s 后放弃。dev server 输出：\n` +
        `${collected.trim() || '(无)'}\n` +
        '也可以先起 `npm run dev -- --port 4322`，再用 --dev-base=http://127.0.0.1:4322 复用。'
    );
  }

  log(`dev server ${url}（npm run dev -- --port ${port}）`);
  return {
    url,
    stop: () => {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
    }
  };
};

// ---------------------------------------------------------------------------
// Chrome 与 CDP
// ---------------------------------------------------------------------------

const resolveChromeBinary = () => {
  for (const candidate of CHROME_CANDIDATES) {
    if (candidate.includes(path.sep) && !existsSync(candidate)) continue;
    return candidate;
  }
  throw new Error('找不到 Chrome；用 CHROME_PATH=/path/to/chrome 指定浏览器可执行文件');
};

const launchChrome = async (profileDir) => {
  const binary = resolveChromeBinary();
  const child = spawn(
    binary,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--hide-scrollbars',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-breakpad',
      '--force-color-profile=srgb',
      '--window-size=1440,900',
      'about:blank'
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
  });
  let spawnError = null;
  child.on('error', (error) => {
    spawnError = error;
  });

  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const startedAt = Date.now();
  let port = 0;
  while (Date.now() - startedAt < 30_000) {
    if (spawnError) throw new Error(`Chrome 启动失败：${spawnError.message}`);
    if (child.exitCode !== null) {
      throw new Error(`Chrome 启动后立刻退出（退出码 ${child.exitCode}）：\n${stderr.trim()}`);
    }
    if (existsSync(portFile)) {
      const [firstLine] = readFileSync(portFile, 'utf8').split('\n');
      if (firstLine) {
        port = Number(firstLine);
        if (port > 0) break;
      }
    }
    await sleep(100);
  }
  if (!port) throw new Error(`Chrome 30s 内没有写出 DevToolsActivePort：\n${stderr.trim()}`);

  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((target) => target.type === 'page');
  if (!page) throw new Error('Chrome 里没有 page target（--remote-debugging-port 打开了吗）');

  return { child, port, version: version.Browser ?? 'unknown', pageTarget: page };
};

class CdpConnection {
  #ws;
  #nextId = 1;
  #pending = new Map();
  #listeners = new Map();
  #closed = false;

  static async connect(wsUrl, { timeoutMs = 20_000 } = {}) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP WebSocket 连接超时')), timeoutMs);
      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      ws.addEventListener(
        'error',
        (event) => {
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket 连接失败：${event?.message ?? 'unknown'}`));
        },
        { once: true }
      );
    });
    return new CdpConnection(ws);
  }

  constructor(ws) {
    this.#ws = ws;
    ws.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (typeof message.id === 'number') {
        const pending = this.#pending.get(message.id);
        if (!pending) return;
        this.#pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.error) {
          pending.reject(new Error(`${pending.method}：${message.error.message ?? JSON.stringify(message.error)}`));
        } else {
          pending.resolve(message.result ?? {});
        }
        return;
      }
      for (const listener of this.#listeners.get(message.method) ?? []) {
        listener(message.params ?? {});
      }
    });
    ws.addEventListener('close', () => {
      this.#closed = true;
      for (const pending of this.#pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(`${pending.method}：CDP 连接已断开`));
      }
      this.#pending.clear();
    });
  }

  send(method, params = {}, { timeoutMs = CDP_TIMEOUT_MS } = {}) {
    if (this.#closed) return Promise.reject(new Error(`${method}：CDP 连接已关闭`));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`${method}：${Math.round(timeoutMs / 1000)}s 内没有响应`));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer, method });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, listener) {
    if (!this.#listeners.has(method)) this.#listeners.set(method, new Set());
    this.#listeners.get(method).add(listener);
  }

  off(method, listener) {
    this.#listeners.get(method)?.delete(listener);
  }

  waitEvent(method, { timeoutMs = 15_000, label = method } = {}) {
    return new Promise((resolve, reject) => {
      const listeners = this.#listeners.get(method) ?? new Set();
      const handler = (params) => {
        cleanup();
        resolve(params);
      };
      const cleanup = () => {
        listeners.delete(handler);
        clearTimeout(timer);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`等待 ${label} 超时（${Math.round(timeoutMs / 1000)}s）`));
      }, timeoutMs);
      listeners.add(handler);
      this.#listeners.set(method, listeners);
    });
  }

  close() {
    try {
      this.#ws.close();
    } catch {
      // 已经断开
    }
  }
}

// ---------------------------------------------------------------------------
// 页面操作
// ---------------------------------------------------------------------------

const evaluate = async (cdp, expression, { timeoutMs = CDP_TIMEOUT_MS } = {}) => {
  const result = await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    { timeoutMs }
  );
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails;
    const text = detail.exception?.description ?? detail.text ?? JSON.stringify(detail);
    throw new Error(`页面内脚本抛错：${String(text).split('\n')[0]}`);
  }
  return result.result?.value;
};

/** 单张图的诊断收集器；每张图建一个，用完 dispose 掉，避免监听器越积越多。 */
const createDiagnostics = (cdp) => {
  const state = { consoleErrors: [], exceptions: [], failedResponses: [], loadingFailures: [] };

  const onConsole = (params) => {
    if (params.type !== 'error' && params.type !== 'assert') return;
    const text = (params.args ?? [])
      .map((arg) => arg.value ?? arg.description ?? arg.preview?.description ?? '')
      .filter(Boolean)
      .join(' ');
    if (text) state.consoleErrors.push(text.slice(0, 300));
  };
  const onException = (params) => {
    const detail = params.exceptionDetails ?? {};
    const text = detail.exception?.description ?? detail.text ?? '未捕获异常';
    state.exceptions.push(String(text).split('\n')[0].slice(0, 300));
  };
  const onResponse = (params) => {
    const response = params.response ?? {};
    if (typeof response.status !== 'number' || response.status < 400) return;
    const url = response.url ?? '';
    // 页面没有声明图标时浏览器会顺手要根目录 /favicon.ico；子路径部署的临时静态根里
    // 本来就没有这个文件，图标由页面里 <link rel="icon"> 的地址单独校验。
    if (/\/favicon\.ico$/.test(url)) return;
    state.failedResponses.push(`${response.status} ${params.type ?? ''} ${url}`.trim());
  };
  const onLoadingFailed = (params) => {
    // 导航/切换时被取消的请求不是页面问题（dev server 的 HMR 尤其常见）。
    if (/ERR_ABORTED|NS_BINDING_ABORTED/.test(params.errorText ?? '')) return;
    state.loadingFailures.push(`${params.errorText ?? '加载失败'} ${params.type ?? ''}`.trim());
  };
  const onLogEntry = (params) => {
    const entry = params.entry ?? {};
    if (entry.level !== 'error') return;
    // 网络类错误在 failedResponses 里已有更具体的一条。
    if (/^Failed to load resource/.test(entry.text ?? '')) return;
    state.consoleErrors.push(String(entry.text ?? '').slice(0, 300));
  };

  cdp.on('Runtime.consoleAPICalled', onConsole);
  cdp.on('Runtime.exceptionThrown', onException);
  cdp.on('Network.responseReceived', onResponse);
  cdp.on('Network.loadingFailed', onLoadingFailed);
  cdp.on('Log.entryAdded', onLogEntry);

  return {
    state,
    dispose: () => {
      cdp.off('Runtime.consoleAPICalled', onConsole);
      cdp.off('Runtime.exceptionThrown', onException);
      cdp.off('Network.responseReceived', onResponse);
      cdp.off('Network.loadingFailed', onLoadingFailed);
      cdp.off('Log.entryAdded', onLogEntry);
    }
  };
};

const applyViewport = async (cdp, viewport) => {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: viewport.deviceScaleFactor,
    mobile: viewport.mobile
  });
};

const applyMedia = async (cdp, scheme) => {
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value: scheme },
      // 截图不要过渡动画：遮罩、弹窗与主题切换停在半途的概率归零。
      { name: 'prefers-reduced-motion', value: 'reduce' }
    ]
  });
};

const navigate = async (cdp, url) => {
  const loaded = cdp.waitEvent('Page.loadEventFired', { timeoutMs: NAV_TIMEOUT_MS, label: 'Page.loadEventFired' });
  const result = await cdp.send('Page.navigate', { url });
  if (result.errorText) throw new Error(`导航失败（${url}）：${result.errorText}`);
  await loaded;
};

/** 字体 + 已发起的图片 + 额外停留：字体子集没就位时字宽会跳，必须等。 */
const waitForRender = async (cdp, extraSettleMs) => {
  const report = await evaluate(
    cdp,
    `(async () => {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      // 没有来源的 <img>（灯箱占位、模板留白）不算图：它们 complete 但 naturalWidth 是 0。
      const images = Array.from(document.images).filter((img) => {
        return Boolean(img.currentSrc || img.getAttribute('src') || img.getAttribute('srcset'));
      });
      const pending = images.filter((img) => !img.complete);
      await Promise.race([
        Promise.all(pending.map((img) => new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener('error', resolve, { once: true });
        }))),
        new Promise((resolve) => setTimeout(resolve, ${IMAGE_WAIT_MS}))
      ]);
      const overlay = document.querySelector('vite-error-overlay, astro-error-overlay');
      return {
        fonts: document.fonts ? document.fonts.status : 'unsupported',
        images: images.length,
        broken: images.filter((img) => img.complete && img.naturalWidth === 0).map((img) => img.currentSrc || img.src),
        overlay: overlay ? (overlay.shadowRoot?.textContent ?? overlay.textContent ?? '存在').slice(0, 300) : null
      };
    })()`,
    { timeoutMs: NAV_TIMEOUT_MS }
  );
  await sleep(extraSettleMs ?? SETTLE_MS);
  return report;
};

const mainDocumentStatus = async (cdp) => {
  const status = await evaluate(
    cdp,
    `(() => {
      const [navigation] = performance.getEntriesByType('navigation');
      return navigation && typeof navigation.responseStatus === 'number' ? navigation.responseStatus : 0;
    })()`
  );
  return typeof status === 'number' ? status : 0;
};

const clickSelector = async (cdp, selector) => {
  const clicked = await evaluate(
    cdp,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.click();
      return true;
    })()`
  );
  if (!clicked) throw new Error(`点击目标不存在：${selector}`);
};

const waitForSelector = async (cdp, selector, { timeoutMs = 10_000 } = {}) => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const found = await evaluate(cdp, `Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (found) return;
    await sleep(100);
  }
  throw new Error(`等待元素出现超时（${Math.round(timeoutMs / 1000)}s）：${selector}`);
};

/** 截图前的卫生处理：隐藏指定元素（如 dev server 的浮动工具栏）。 */
const hideSelectors = async (cdp, selectors) => {
  if (!selectors || selectors.length === 0) return;
  await evaluate(
    cdp,
    `(() => {
      const style = document.createElement('style');
      style.textContent = ${JSON.stringify(`${selectors.join(', ')} { display: none !important; }`)};
      document.head.append(style);
      return true;
    })()`
  );
};

const scrollToTop = async (cdp) => {
  await evaluate(
    cdp,
    `(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      return true;
    })()`
  );
};

/** 平均色与标准差：几乎没有变化的图基本是白屏/纯色，直接判失败。 */
const inspectPng = async (pngBuffer) => {
  const meta = await sharp(pngBuffer).metadata();
  const stats = await sharp(pngBuffer).stats();
  const [r, g, b] = stats.channels.slice(0, 3).map((channel) => Math.round(channel.mean));
  const variance =
    stats.channels.slice(0, 3).reduce((sum, channel) => sum + channel.stdev ** 2, 0) /
    Math.max(1, Math.min(3, stats.channels.length));
  return { width: meta.width, height: meta.height, mean: [r, g, b], stdev: Math.sqrt(variance) };
};

// ---------------------------------------------------------------------------
// 单张截图
// ---------------------------------------------------------------------------

const captureShot = async ({ cdp, shot, serverUrl, outDir, quality, pngDir }) => {
  const diagnostics = createDiagnostics(cdp);
  const failures = [];
  const url = `${serverUrl.replace(/\/+$/, '')}${shot.path}`;

  try {
    await applyViewport(cdp, shot.viewport);
    await applyMedia(cdp, shot.scheme);
    await navigate(cdp, url);

    const status = await mainDocumentStatus(cdp);
    if (status >= 400) failures.push(`主文档 HTTP ${status}`);

    await hideSelectors(cdp, shot.hide);
    const render = await waitForRender(cdp, shot.settleMs);
    if (render.overlay) failures.push(`页面出现报错浮层：${render.overlay.split('\n')[0]}`);
    if (render.broken.length > 0) {
      failures.push(`破图 ${render.broken.length} 张：${render.broken.slice(0, 3).join('、')}`);
    }

    await scrollToTop(cdp);
    if (shot.click) {
      await clickSelector(cdp, shot.click);
      await waitForSelector(cdp, shot.waitFor ?? 'html', { timeoutMs: 15_000 });
      await sleep(shot.settleMs ?? 500);
    }

    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false
    });
    const png = Buffer.from(data, 'base64');
    mkdirSync(pngDir, { recursive: true });
    const pngFile = path.join(pngDir, `${shot.name}.png`);
    await sharp(png).toFile(pngFile);

    const inspected = await inspectPng(png);
    const expectedWidth = shot.viewport.width * shot.viewport.deviceScaleFactor;
    const expectedHeight = shot.viewport.height * shot.viewport.deviceScaleFactor;
    if (inspected.width !== expectedWidth || inspected.height !== expectedHeight) {
      failures.push(
        `出图尺寸 ${inspected.width}×${inspected.height}，应为 ${expectedWidth}×${expectedHeight}`
      );
    }
    if (inspected.stdev < 2) {
      failures.push(`页面几乎是纯色（stdev=${inspected.stdev.toFixed(2)}），可能白屏或未渲染`);
    }

    const webpFile = path.join(outDir, `${shot.name}.webp`);
    const previousBytes = existsSync(webpFile) ? readFileSync(webpFile).length : null;
    const webp = await sharp(png).webp({ quality, effort: 6, smartSubsample: true }).toBuffer();
    mkdirSync(outDir, { recursive: true });
    // 直接写 buffer：再过一次 sharp().toFile() 会按默认参数重编码，体积与质量都对不上。
    writeFileSync(webpFile, webp);

    const written = await sharp(webpFile).metadata();
    if (written.width !== expectedWidth || written.height !== expectedHeight) {
      failures.push(`落盘 webp 尺寸 ${written.width}×${written.height}，应为 ${expectedWidth}×${expectedHeight}`);
    }

    const { failedResponses, exceptions, loadingFailures, consoleErrors } = diagnostics.state;
    if (failedResponses.length > 0) {
      failures.push(`资源 4xx/5xx ${failedResponses.length} 个：${failedResponses.slice(0, 2).join(' / ')}`);
    }
    if (exceptions.length > 0) failures.push(`未捕获异常：${exceptions[0]}`);
    if (loadingFailures.length > 0) {
      failures.push(`资源加载失败 ${loadingFailures.length} 个：${loadingFailures.slice(0, 2).join(' / ')}`);
    }

    return {
      shot,
      url,
      failures,
      consoleErrors,
      bytes: webp.length,
      previousBytes,
      mean: inspected.mean,
      file: toPosix(path.relative(ROOT, webpFile)),
      pngFile: toPosix(path.relative(ROOT, pngFile))
    };
  } finally {
    diagnostics.dispose();
  }
};

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

const printSummary = (results) => {
  log('截图汇总');
  console.log(
    '  ' +
      '文件'.padEnd(24) +
      '  ' +
      '页面路径'.padEnd(38) +
      '  ' +
      '亮暗'.padEnd(6) +
      '  ' +
      '视口'.padEnd(12) +
      '  ' +
      '体积'.padStart(10) +
      '  变化           平均色'
  );
  for (const result of results) {
    const { shot } = result;
    const viewport = `${shot.viewport.width}×${shot.viewport.height}@${shot.viewport.deviceScaleFactor}`;
    const delta =
      result.previousBytes === null
        ? '新增'
        : `${result.previousBytes > result.bytes ? '-' : '+'}${Math.abs(result.previousBytes - result.bytes).toLocaleString('en-US')} B`;
    console.log(
      '  ' +
        result.shot.name.padEnd(24) +
        '  ' +
        shot.path.padEnd(38) +
        '  ' +
        shot.scheme.padEnd(6) +
        '  ' +
        viewport.padEnd(12) +
        '  ' +
        formatBytes(result.bytes).padStart(10) +
        `  ${delta.padEnd(14)} rgb(${result.mean.join(',')})`
    );
  }
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (options.list) {
    printShotList();
    return;
  }

  const shots = selectShots(options);
  const needsBuild = shots.some((shot) => shot.server === 'build');
  const needsDev = shots.some((shot) => shot.server === 'dev');

  const sessionDir = mkdtempSync(path.join(tmpdir(), 'docs-shots-'));
  const pngDir = path.join(sessionDir, 'png');
  mkdirSync(pngDir, { recursive: true });
  const chromeProfile = path.join(sessionDir, 'chrome-profile');
  mkdirSync(chromeProfile, { recursive: true });

  const servers = [];
  let chrome = null;
  let cdp = null;

  const cleanup = async () => {
    if (cdp) cdp.close();
    if (chrome) chrome.child.kill('SIGTERM');
    for (const server of servers) server.stop();
    await sleep(400);
    pruneStaleDevLock();
    if (!options.keep) rmSync(sessionDir, { recursive: true, force: true });
  };

  const onSignal = async (signal) => {
    warn(`收到 ${signal}，清理 Chrome 与服务`);
    await cleanup();
    process.exit(130);
  };
  process.once('SIGINT', () => void onSignal('SIGINT'));
  process.once('SIGTERM', () => void onSignal('SIGTERM'));

  const results = [];
  const failures = [];

  try {
    log(`共 ${shots.length} 张：${shots.map((shot) => shot.name).join(' ')}`);

    let buildServerUrl = options.base;
    if (needsBuild && !buildServerUrl) {
      const port = await findFreePort(options.staticPort);
      const server = await startStaticServer(port, sessionDir);
      servers.push(server);
      buildServerUrl = server.url;
    } else if (needsBuild) {
      log(`复用静态服务 ${buildServerUrl}`);
    }

    let devServerUrl = options.devBase;
    if (needsDev && !devServerUrl) {
      const port = await findFreePort(options.devPort);
      const server = await startDevServer(port);
      servers.push(server);
      devServerUrl = server.url;
    } else if (needsDev) {
      log(`复用 dev server ${devServerUrl}`);
    }

    const launched = await launchChrome(chromeProfile);
    chrome = launched;
    cdp = await CdpConnection.connect(launched.pageTarget.webSocketDebuggerUrl);
    log(`Chrome ${launched.version}；CDP page target 已连接（端口 ${launched.port}）`);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Log.enable');

    const outDir = path.resolve(ROOT, options.outDir);
    mkdirSync(outDir, { recursive: true });

    for (const shot of shots) {
      const serverUrl = shot.server === 'dev' ? devServerUrl : buildServerUrl;
      if (!serverUrl) throw new Error(`${shot.name} 需要 ${shot.server} 服务，但没有可用地址`);
      let result;
      try {
        result = await captureShot({ cdp, shot, serverUrl, outDir, quality: options.quality, pngDir });
      } catch (error) {
        failures.push({ name: shot.name, reasons: [error.message] });
        warn(`${shot.name} 失败：${error.message}`);
        continue;
      }
      results.push(result);
      if (result.failures.length > 0) {
        failures.push({ name: shot.name, reasons: result.failures });
        for (const reason of result.failures) warn(`${shot.name}：${reason}`);
      } else {
        console.log(
          `  ✓ ${shot.name.padEnd(24)} ${formatBytes(result.bytes).padStart(10)}  ← ${result.url} (${shot.scheme})`
        );
      }
      if (result.consoleErrors.length > 0) {
        const unique = [...new Set(result.consoleErrors)];
        const label = options.strict ? 'console error（--strict 计入失败）' : 'console error（仅警告）';
        warn(`${shot.name} 有 ${label} ${unique.length} 条：${unique.slice(0, 3).join(' / ')}`);
        if (options.strict) failures.push({ name: shot.name, reasons: [`console error：${unique[0]}`] });
      }
    }

    if (results.length > 0) printSummary(results);
    if (options.keep) log(`中间产物保留在 ${sessionDir}`);

    if (failures.length > 0) {
      console.error(`\n[capture] ✗ ${failures.length} 张截图有问题：`);
      for (const { name, reasons } of failures) {
        console.error(`  - ${name}`);
        for (const reason of reasons) console.error(`      ${reason}`);
      }
      process.exitCode = 1;
    } else {
      log(`${results.length} 张截图全部写入 ${options.outDir}（webp quality ${options.quality}）`);
    }
  } finally {
    await cleanup();
  }
};

main().catch((error) => {
  console.error(`[capture] ✗ ${error.message}`);
  process.exitCode = 1;
});
