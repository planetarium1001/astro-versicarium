# 依赖与工具链基线

> 适用版本：0.2.6。本页记录 SEC-02（P1-3）依赖安全债的修复口径、当前锁定版本、残余豁免与复测方法；0.2.4–0.2.6 没有改动依赖集合与 override，基线仍按 0.2.3 的修复口径。命令与版本以 `package.json` / `package-lock.json` / `requirements.txt` 为准。

## 1. 结论

- 生产依赖 `npm audit --omit=dev`：修复前 **22 项（2 critical / 18 high / 2 low）** → 修复后 **0 项（0 critical / 0 high / 0 low）**。
- 全量 `npm audit`：修复前 30 条 advisory、修复后仅 **4 项 low**，全部在 dev-only 的 KaTeX 数学渲染链（`katex` / `rehype-katex` / `remark-math` / `micromark-extension-math`），见 §4 豁免。
- 生产依赖 0 漏洞的机械门禁：`npm run audit:prod`（`--audit-level=high`）已接入 `.github/workflows/security.yml`（每周一 03:30 + `workflow_dispatch`），并新增 `.github/dependabot.yml` 周检。

## 2. 升级内容（0.2.3）

| 包 | 0.2.2 | 0.2.3 | 说明 |
|---|---|---|---|
| `astro` | ^7.1.6 → 实装 7.1.6 | ^7.4.13 | 修掉 6 条 direct advisory（AVIF RCE、base 剥离鉴权、JSX/MDX XSS、View Transitions CSS 注入、动态标签 XSS、image endpoint 越界）；in-major，无主版本跳变 |
| `@lucide/astro` | ^1.28.0 | ^1.84.0 | critical advisory 修复（in-major 1.x） |
| `@astrojs/sitemap` | ^3.7.3 | ^3.7.6 | 传递面修复 |
| `@astrojs/markdown-remark` | ^7.2.2 | ^7.3.10 | 跟随 astro 7.4.13 的精确 peer |
| `@astrojs/svelte` | ^9.0.1 | ^9.1.6 | 跟随 astro peer |
| `@astrojs/check` | ^0.9.8 | ^0.9.12 | 跟随 language-server 链 |
| `sharp` | ^0.35.3 | ^0.35.6 | libheif/librsvg advisory 修复（<0.35.5） |
| `svelte` | ^5.55.5 | ^5.59.2 | in-major |
| `vitest` | ^4.1.2 | ^4.1.12 | in-major |

### overrides（安全 pin 与死配置治理）

| override | 0.2.2 | 0.2.3 | 原因 |
|---|---|---|---|
| `undici` | — | `8.14.0` | `unifont` / `jsdom` 传递面 8.11.2 有 8 条 high advisory（<8.12.2） |
| `fast-xml-parser` | `5.7.0` 钉死 | `5.12.1` | 钉死版本落在 low advisory（≤5.11.2）；旧 pin 阻挡了 `@astrojs/rss` 自取修复版本 |
| `fast-uri` | `3.1.5` | `3.1.9` | 传递面 10 条 advisory（<3.1.9） |
| `ajv` | `8.18.0` | `8.20.0` | 传递面 advisory；同时解决 `yaml-language-server` 的 high（其 via 为 ajv 链） |
| `postcss` | `8.5.26` | `8.5.34` | patch 更新 |
| `svgo` | — | `4.1.0` | astro 依赖 ^4.1.0；旧锁 4.0.2 有 removeScripts 绕过 advisory |
| `source-map-js` | — | `1.3.0` | advisory <1.2.2 |
| `smol-toml` | — | `1.9.1` | advisory ≤1.8.0 |
| `zod` | — | `4.6.7` | advisory <4.6.6 |
| `devalue` | — | `5.9.4` | svelte/astro 传递面 8 条 advisory（≤5.9.2） |
| `rollup` | `4.59.0` 钉死 | **删除** | vite 8 用 rolldown，整树无 rollup 消费者，属死配置 |
| `js-yaml` | `4.3.2`（曾计划） | **不添加** | astro 7.4 的依赖树里没有 js-yaml 消费者；加 override 只会制造死配置，故不保留（`tests/dependency-baseline.test.ts` 断言其不存在） |

> 安全 pin 中的 undici / fast-uri / fast-xml-parser / devalue / svgo / source-map-js / smol-toml / zod / ajv / postcss 全部写进 `tests/dependency-baseline.test.ts` 的版本下限断言；`rollup` 与 `js-yaml` 断言为「不存在」。`anymatch.picomatch` / `h3` / `yaml` / `yaml-language-server` / `volar-service-yaml` 是工具链兼容性 pin（非安全修复），由 `npm run check`（astro check / language server）与依赖安装成功间接覆盖。回退任一安全 pin 会被离线测试拦住。

## 3. 字体工具链（requirements.txt）

`tools/font-manifest.json` 的 117 面产物由本机 `.venv` 的 **fontTools 4.67.0 / brotli 1.2.0** 生成；0.2.2 的 `requirements.txt` 仍锁 4.59.0/1.1.0，与已提交产物不同源，会让 CI 重建与提交字节不一致。0.2.3 将锁定版本对齐到生成产物版本：

```
fonttools==4.67.0
brotli==1.2.0
```

升级任一版本前必须先用新版本重跑 `npm run font:build` 并确认 117 面 sha256 不变，否则 `public/fonts/**` 会整体改名。

## 4. 残余豁免（仅 dev-only，不影响生产依赖）

| 包 | 严重度 | advisory | 为何不修 / 再评估 |
|---|---|---|---|
| `katex` | low | GHSA-238p-pmpm-9mq7（<0.18.2） | KaTeX 数学渲染链仅在建期使用（devDependency）；上游 `rehype-katex@7.0.1` 仍要求 `katex ^0.16`，升级到 0.19 需等上游放宽 peer；不进入生产依赖。再评估：上游发布支持 0.19 的版本时 |
| `rehype-katex` / `remark-math` / `micromark-extension-math` | low | 随 katex 链推导 | 同上；转译期插件，不进入客户端产物 |

机械证据：`npm audit --omit=dev` → `total: 0`；`npm audit` → 仅上述 4 项 low。

## 5. 复测与升级流程

```bash
# 生产依赖（权威门禁；CI 每周跑）
npm run audit:prod

# 离线基线（版本不得回退）
npx vitest run tests/dependency-baseline.test.ts

# 升级后全量门禁（依赖变更可能改构建产物）
npm run check && npx vitest run
SITE_URL=https://planetarium1001.github.io npm run build
node scripts/check-perf-budget.mjs
```

升级注意事项：

1. `astro` 升级可能同步抬高 `@astrojs/markdown-remark` 的精确 peer，必须一起升；
2. `sharp` / `svgo` 升级会重写已提交的 favicon/OG 图片与 CSS 字节，需确认 `tests/fixtures/**` 与 `public/images/site/generated/**` 的预期 diff；
3. 依赖升级与字体分片变更分两次提交，避免 `117 面改名` 与 `chunk 哈希变化` 混在一起无法归因；
4. 不要为了让 audit 变绿而删除 override —— 先确认上游已修；override 的动机写在这里与 `package.json` 注释（如有）。
