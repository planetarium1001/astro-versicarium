# 依赖与工具链基线

本页记录仓库依赖安全基线、`overrides` 约束、残余豁免与升级复测规程。实时声明与锁定版本以 `package.json`、`package-lock.json` 与 `requirements.txt` 为准。

## 1. 安全水位与双层门禁

- **生产依赖（`npm audit --omit=dev`）**：`0 vulnerabilities`（0 critical / 0 high / 0 low）。
- **全量依赖（`npm audit`）**：仅余 4 项 `low`，全部集中在构建期 KaTeX 公式转译链，不进入生产产物。
- **在线周检**：`npm run audit:prod` 由 `security.yml` 每周一 03:30 或手动执行，不纳入 PR `ci.yml`。
- **离线门禁**：`tests/dependency-baseline.test.ts` 断言关键依赖、`overrides` 与 Python 工具链不低于基线，并禁绝死配置回流。

## 2. 直接依赖与 overrides 基线

关键直接依赖均在同主版本内锁定下限：

| 包 | 版本基线 | 覆盖范围与约束 |
| --- | --- | --- |
| `astro` | `^7.4.13` | 覆盖 AVIF、base 鉴权、JSX/MDX、View Transitions 与 image endpoint 安全修复 |
| `@astrojs/markdown-remark` / `@astrojs/svelte` | `^7.3.10` / `^9.1.6` | 对齐 `astro@7.4.13` 精确 peer 版本 |
| `@astrojs/check` / `@astrojs/sitemap` | `^0.9.12` / `^3.7.6` | 同步语言服务诊断链并收敛传递依赖安全通告 |
| `@lucide/astro` / `sharp` | `^1.84.0` / `^0.35.6` | 覆盖 1.x critical 修复与 `>=0.35.5` 底层图像库修复 |
| `svelte` / `vitest` | `^5.59.2` / `^4.1.12` | 5.x 框架与 4.x 测试运行器基线 |

`overrides` 仅用于上游未放宽范围时的传递链兜底，由 `tests/dependency-baseline.test.ts` 机械校验：

| 类别 | 包与最低版本约束 | 说明 |
| --- | --- | --- |
| 安全 pin（前 5 项） | `undici` `8.14.0`、`fast-xml-parser` `5.12.1`、`fast-uri` `3.1.9`、`ajv` `8.20.0`、`postcss` `8.5.34` | 越过传递面通告下限，避免锁死旧版阻断上游自动拉取修复 |
| 安全 pin（后 5 项） | `svgo` `4.1.0`、`source-map-js` `1.3.0`、`smol-toml` `1.9.1`、`zod` `4.6.7`、`devalue` `5.9.4` | 收敛 Astro 与 Svelte 传递面通告 |
| 兼容固定项（5 项） | `anymatch.picomatch`、`h3`、`yaml`、`yaml-language-server`、`volar-service-yaml` | 语言服务与构建器兼容性固定，由单测与 `npm run check` 覆盖 |
| 禁用死配置 | `rollup`、`js-yaml` | Vite 8 已切至 Rolldown 且依赖树无消费者，单测断言不得存在 |

## 3. 字体工具链与残余豁免

已入库 WOFF2 分片与 `tools/font-manifest.json` 严格对齐 `requirements.txt` 版本：

```text
fonttools==4.67.0
brotli==1.2.0
```

升级任一 Python 包前须先本地执行 `npm run font:build`。若输出字节改变，须在独立提交中同步更新字体产物、清单、`facts.md` 与 `requirements.txt`。

| 豁免包（dev-only） | 严重度与通告 | 豁免依据与重评条件 |
| --- | --- | --- |
| `katex` | `low`（`GHSA-238p-pmpm-9mq7`，`<0.18.2`） | 仅构建期静态转译 HTML/MathML，不进客户端；待 `rehype-katex` 放宽 `katex ^0.16` peer 限制后跟进 |
| `rehype-katex` / `remark-math` / `micromark-extension-math` | `low`（由 `katex` 传导） | 同属构建期 Markdown 转译插件，不进生产产物，随 `katex` 同步评估 |

## 4. 复测与升级规程

```bash
npm run audit:prod
npx vitest run tests/dependency-baseline.test.ts
npm run check && npx vitest run
SITE_URL=https://planetarium1001.github.io npm run build && node scripts/check-perf-budget.mjs
```

1. **同步精确 peer**：升级 `astro` 时成套同步 `@astrojs/markdown-remark` 与 `@astrojs/svelte`。
2. **核对生成物**：升级 `sharp` 或 `svgo` 后检查派生图标目录与 `tests/fixtures/**` 变更。
3. **隔离提交**：依赖升级与字体子集重建拆分为独立提交，避免前端 chunk 与 WOFF2 哈希混杂。
4. **审慎移除 override**：移除前用 `npm ls <package>` 确认传递链均已原生达标，并同步更新单测与本页。
