import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

/**
 * 判断某个目录是不是「主题源仓库」本身。
 *
 * 判据：`theme.json` 的 `repository` 与本仓 `origin` 指向同一个仓库，且当前分支不是 `demo` 演示分支。
 * - 主题源仓库：同仓且处于 `main`、功能开发分支、PR 合并引用或发布标签；
 * - 站点实例：`origin` 指向别的仓库，或同仓内处于 `demo` 演示分支工作树。
 *
 * 为什么需要这个判据：一批守卫是「示例内容/示例配置」口径（示例内容不演示版本组、
 * 字体面数按主题默认字体集固定），它们只对主题仓库成立；真实站点用版本组、少选几个
 * 字体家族都是合法的。这些规则用同一个判据收口，站点侧不会误报。
 *
 * 读不到 git / 没有 origin / 没有 theme.json 时一律按「不是主题源仓库」处理：
 * 宁可少报一条示例规则，也不要让真实站点被误判。
 */
export const isThemeSourceRepo = (root = process.cwd()) => {
  try {
    const themePath = path.join(root, 'theme.json');
    if (!existsSync(themePath)) return false;
    const theme = JSON.parse(readFileSync(themePath, 'utf8'));
    const declared = String(theme?.repository ?? '').trim();
    if (!declared) return false;
    const remote = execFileSync('git', ['-C', root, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (!remote) return false;
    // 归一化：先剥离协议、可选用户信息、SCP 冒号，再去尾斜杠与 `.git` 后缀，只比 host/owner/repo。
    const normalize = (value) =>
      String(value)
        .trim()
        .replace(/^[a-z][a-z0-9+.-]*:\/\//iu, '')
        .replace(/^[^@/]+@/u, '')
        .replace(/^([^/:]+):/u, '$1/')
        .replace(/\/+$/u, '')
        .replace(/\.git$/u, '')
        .replace(/\/+$/u, '')
        .toLowerCase();
    if (normalize(declared) !== normalize(remote)) return false;

    let currentBranch = '';
    try {
      currentBranch = execFileSync('git', ['-C', root, 'symbolic-ref', '--quiet', '--short', 'HEAD'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim();
    } catch {
      if (path.resolve(root) === path.resolve(process.cwd())) {
        if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
          currentBranch = String(process.env.GITHUB_BASE_REF ?? '').trim();
        } else if (!String(process.env.GITHUB_REF ?? '').startsWith('refs/tags/')) {
          currentBranch = String(process.env.GITHUB_REF_NAME ?? '').trim();
        }
      }
    }

    if (currentBranch === 'demo') return false;

    return true;
  } catch {
    return false;
  }
};
