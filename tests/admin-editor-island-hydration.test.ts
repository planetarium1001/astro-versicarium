// @vitest-environment jsdom
/**
 * 编辑器岛挂载冒烟：把「岛能不能装配起来」变成一句断言。
 *
 * 背景（0.2.3 P0 回归，任务 20261201-02 / ac-2）：
 *   0.2.3 收敛三编辑器（REUSE-01）时删掉了 `EditorShell.svelte` 的 `focusBodyEditor`
 *   与 `BitsEditorWorkspace.svelte` 的 `editorAdapter`，引用还在 → Svelte 5 把它们
 *   原样 emit 成自由变量 → `client:only="svelte"` 岛在浏览器水合时抛 ReferenceError，
 *   整棵组件树挂掉，DEV 后台 25/27 编辑页白屏。
 *
 * 为什么现有测试抓不到：`tests/admin-editor-*.test.ts` 全是纯 TS 控制器/纯函数行为测试，
 * 没有一条用例把 .svelte 组件真正 mount 起来；`astro check` 跳过 .svelte；
 * `check:svelte` 只 compile 不校验绑定；生产构建不含 DEV-only 岛。
 *
 * 运行方式：`npx vitest run --config tests/vitest.islands.config.ts`
 *   - 该配置带 @sveltejs/vite-plugin-svelte（已是 @astrojs/svelte 的传递依赖）；
 *   - 默认 `vitest.config.ts`（无 svelte 插件）下本文件会**自动跳过**，
 *     从而不影响 `npx vitest run` 的全量绿：svelte 插件缺失时下面的动态 import 会失败，
 *     这里用 describe.skipIf 兜住，而不是让整个 run 变红。
 */
import { describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';

type MountableComponent = Parameters<typeof mount>[0];

/* ------------------------------------------------------------------ *
 * 浏览器 API 打桩：这里只验证「组件能装配/渲染」，不验证网络与布局
 * ------------------------------------------------------------------ */

const jsonResponse = (payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes('/api/admin/preview')) {
    return jsonResponse({
      ok: true,
      result: {
        collection: 'blog',
        html: '<p>probe</p>',
        elapsedMs: 1,
        codeHighlight: 'shiki-rehype',
        warnings: []
      }
    });
  }
  return jsonResponse({ ok: true });
});

vi.stubGlobal('matchMedia', (query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false
}));

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
vi.stubGlobal('ResizeObserver', NoopObserver);
vi.stubGlobal('IntersectionObserver', NoopObserver);

// CodeMirror 在 jsdom 里会摸 Range 的几何 API
const zeroRect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
const originalCreateRange = document.createRange.bind(document);
document.createRange = () => {
  const range = originalCreateRange();
  range.getBoundingClientRect = () => zeroRect as DOMRect;
  range.getClientRects = () => [] as unknown as DOMRectList;
  return range;
};

/* ------------------------------------------------------------------ *
 * 三个编辑器岛：模块能否被加载（缺 svelte 插件时为 null → 整组跳过）
 * ------------------------------------------------------------------ */

const loadComponent = async (
  loader: () => Promise<{ default: unknown }>
): Promise<MountableComponent | null> => {
  try {
    const mod = await loader();
    return (mod.default ?? null) as MountableComponent | null;
  } catch {
    return null;
  }
};

const EditorShell = await loadComponent(
  () => import('../src/components/admin/editor/blog/EditorShell.svelte')
);
const BitsEditorWorkspace = await loadComponent(
  () => import('../src/components/admin/editor/bits/BitsEditorWorkspace.svelte')
);
const AboutEditorWorkspace = await loadComponent(
  () => import('../src/components/admin/editor/fixed-page/AboutEditorWorkspace.svelte')
);

const islandsReady = Boolean(EditorShell && BitsEditorWorkspace && AboutEditorWorkspace);

/** 挂载后断言编辑器壳层真的出现在 DOM 里（水合成功的判据）。 */
const expectShellRendered = (component: MountableComponent, props: Record<string, unknown>) => {
  const target = document.createElement('div');
  document.body.appendChild(target);
  try {
    const instance = mount(component, { target, props: props as never });
    expect(
      target.querySelector('.admin-editor-shell'),
      '编辑器壳层应渲染到宿主节点里（ReferenceError 会让整棵树挂掉）'
    ).not.toBeNull();
    unmount(instance);
  } finally {
    target.remove();
  }
};

const BLOG_PROPS = {
  endpoint: '/api/admin/content/entry/',
  exportEndpoint: '/api/admin/content/export/',
  collection: 'blog',
  deleteEndpoint: '/api/admin/content/delete/',
  previewEndpoint: '/api/admin/preview/',
  imageUploadEndpoint: '/api/admin/images/upload/',
  returnHref: '/admin/content/',
  entryId: '2026-11-23-admin-ux-demo-4',
  relativePath: 'content/blog/2026-11-23-admin-ux-demo-4/index.md',
  defaultPublicSlug: 'admin-ux-demo-4',
  revision: 'revision-for-hydration-smoke',
  initialFrontmatter: { title: '挂载冒烟', date: '2026-11-23', draft: false, tagsText: '' },
  initialBody: '# 挂载冒烟\n\n正文\n'
};

const BITS_PROPS = {
  endpoint: '/api/admin/content/entry/',
  exportEndpoint: '/api/admin/content/export/',
  deleteEndpoint: '/api/admin/content/delete/',
  previewEndpoint: '/api/admin/preview/',
  imageUploadEndpoint: '/api/admin/images/upload/',
  returnHref: '/admin/content/?collection=bits',
  entryId: '2026-10-02-theme-intro',
  relativePath: 'content/bits/2026-10-02-theme-intro/index.md',
  defaultPublicSlug: 'alitm-wdldd',
  revision: 'revision-for-hydration-smoke',
  initialFrontmatter: {
    title: '挂载冒烟',
    date: '2026-11-23',
    draft: false,
    tagsText: '',
    imagesText: '',
    authorName: '',
    authorAvatar: '',
    description: ''
  },
  initialBody: '挂载冒烟\n',
  defaultAuthor: { name: '挂载冒烟', avatar: '' }
};

const ABOUT_PROPS = {
  endpoint: '/api/admin/content/entry/',
  exportEndpoint: '/api/admin/content/export/',
  deleteEndpoint: '/api/admin/content/delete/',
  previewEndpoint: '/api/admin/preview/',
  imageUploadEndpoint: '/api/admin/images/upload/',
  returnHref: '/admin/content/?collection=about',
  entryId: 'index',
  relativePath: 'content/about/index.md',
  defaultPublicSlug: '',
  revision: 'revision-for-hydration-smoke',
  initialBody: '挂载冒烟\n'
};

/**
 * 只在独立的 islands 配置（`npm run test:islands`）里强制要求三个岛都能加载：
 * 默认 vitest 配置不带 svelte 插件，`.svelte` import 必然失败；若把断言放进 skipIf 组，
 * 组件编译失败时整组会静默跳过并 exit 0（门禁假绿）。用 env 区分两种运行模式。
 */
const ISLANDS_MODE = process.env.VITEST_ISLANDS === '1';

describe.skipIf(!ISLANDS_MODE)('编辑器岛加载前提（islands 配置专用，失败必须红）', () => {
  it('三个编辑器岛模块都能被加载（编译失败/插件缺失会在这里红，而不是整组跳过）', () => {
    expect(islandsReady).toBe(true);
  });
});

describe.skipIf(!islandsReady)('编辑器岛挂载（DEV 后台水合回归门禁）', () => {
  it('blog / projects / devlog 共用的 EditorShell 能挂载', () => {
    expectShellRendered(EditorShell as MountableComponent, BLOG_PROPS);
  });

  it('bits 的 BitsEditorWorkspace 能挂载', () => {
    expectShellRendered(BitsEditorWorkspace as MountableComponent, BITS_PROPS);
  });

  it('about 的 AboutEditorWorkspace 能挂载', () => {
    expectShellRendered(AboutEditorWorkspace as MountableComponent, ABOUT_PROPS);
  });
});
