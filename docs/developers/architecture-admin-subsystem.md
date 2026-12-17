# 管理端子系统化方案

管理端占 `src/` 六成以上代码，与公开静态站共用 Astro 构建；直接拆包会破坏别名、设置共享、静态只读壳与 `check:*` 门禁。

本方案采用**单仓分层收口**：以六层单向依赖、零 `node:*` 传输层与增量门禁收敛边界。

阶段 0 交付 `admin-request.ts` 与两处示范迁移；业务契约见 [admin.md](admin.md)，全局架构见 [architecture.md](architecture.md)。

## 现状基线与既有问题

2026-11-26 质量审计（Q15 / Q24）指出管理端缺统一请求层与状态通道（已有四项 `check:*` 边界与产物门禁）：

| 维度 | 现状描述 |
| --- | --- |
| 代码规模 | 审计基线约 46,610 行（占 `src/` 62.7%）；实时统计命令见文末 |
| 请求与超时 | 散落十余处裸 `fetch()`；阶段 0 为两处示范点补齐超时，其余待阶段 1 迁移 |
| 错误体解析 | 原存三套 `errors[]`/`error`/`message` 提取逻辑；阶段 0 已收敛 `image-client` 与 `settings-transport` |
| 状态通知 | 十余处 `setStatus` 签名不一，`aria-live` 播报与自动清除定时器各自维护 |
| 目录与构建 | `lib/admin-console/` 混放服务端 IO 与纯契约；生产仅输出只读壳与 `Not Found`，但全量源码参与检查 |

## 目标六层架构

```text
  ┌─────────────────────────────────────────────────────────────────────┐
  │ 路由层      src/pages/admin/** , src/pages/api/admin/**             │
  ├──────────────────────────────────┬──────────────────────────────────┤
  │ 视图层      src/components/admin │ 服务端能力层  src/lib/admin-     │
  │             Astro 壳与 Svelte 岛 │ console/** (写锁/事务/索引/S3)   │
  ├──────────────────────────────────┴──────────────────────────────────┤
  │ 客户端控制器 src/scripts/admin-*  (DOM / 表单编解码 / 状态机)       │
  ├─────────────────────────────────────────────────────────────────────┤
  │ 契约层      *-contract.ts / admin-api-paths.ts / content-collections│
  ├─────────────────────────────────────────────────────────────────────┤
  │ 传输层      src/lib/client/admin-request.ts (零 node:* 统一请求)    │
  └─────────────────────────────────────────────────────────────────────┘
```

| 层级 | 代表模块 | 职责 | 允许依赖 |
| --- | --- | --- | --- |
| 传输层 | `src/lib/client/admin-request.ts` | `fetch`、JSON 解析、错误提取、超时与取消 | 零 `node:*`，仅纯工具函数 |
| 契约层 | `*-contract.ts`、`admin-api-paths.ts`、`content-collections.ts` | 路径常量、请求/响应类型与集合能力表 | 纯 TS，禁引 IO 模块 |
| 服务端能力层 | `src/lib/admin-console/**`（写锁/事务/索引/S3） | 文件与外部存储副作用，仅服务端求值 | 契约层 + `node:*`；公开页禁引 |
| 客户端控制器层 | `src/scripts/admin-{console,content,data,resources}/**` | DOM 绑定、表单编解码、状态机与请求编排 | 传输层 + 契约层；禁引服务端 IO |
| 视图层 | `src/components/admin/**` | Astro 壳与 Svelte 岛渲染、事件与无障碍 | 契约层；目标态禁直接 `fetch` |
| 路由层 | `src/pages/admin/**`、`src/pages/api/admin/**` | 页面装配与 HTTP API handler | 服务端能力层 + 契约层 |

依赖纪律：

1. **公开端隔离**：公开页禁引后台业务模块，由 `check:import-boundary` 校验。
2. **传输层环境无关**：禁引 `node:*`、Astro 运行时与服务端能力层。
3. **契约层零副作用**：磁盘 IO 与环境变量读取留在服务端能力层。
4. **增量收敛**：请求由控制器编排，迁移期内禁止新增绕过传输层的裸 `fetch`。

## 统一请求层（阶段 0 已交付）

| 导出项 | 功能说明 |
| --- | --- |
| `adminRequest(input, options)` | 返回 `{ response, status, httpOk, payload, errors, errorMessage }` |
| `AdminRequestError` | 传输异常类，`kind` 取 `'aborted' \| 'timeout' \| 'network'` |
| `extractAdminPayloadErrors(payload)` | 错误提取唯一实现，优先级 `errors[]` > `error` > `message` |
| `isAdminPayloadOk(payload)` | 校验业务字段 `ok === true` |
| `ADMIN_REQUEST_DEFAULT_TIMEOUT_MS` | 默认超时阈值（30 秒） |

- **4xx / 5xx 不抛错**：调用方用 `httpOk` 与 `isAdminPayloadOk` 消费 `409` 基线或 `400` `issues`。
- **仅传输断裂抛错**：网络失败、超时与取消分别映射为 `network`、`timeout`、`aborted`。
- **超时与取消归因**：内部计时器与外部 `signal` 共用 `AbortController`，按触发源区分 `kind`。
- **请求头与互斥**：默认 `no-store` 与 `Accept: application/json`；`json` 自动序列化，`FormData` 保原生 boundary。
- **保底解析与阈值**：空体返 `null`，非 JSON 保原串；耗时请求可调大 `timeoutMs` 或传 `<= 0` 关闭。

### 阶段 0 示范迁移与阶段 1 清单

| 阶段与范围 | 涉及模块与测试覆盖 |
| --- | --- |
| 阶段 0 已迁 | `admin-shared/image-client.ts`（`fetchAdminImageJson`）与 `admin-console/settings-transport.ts`（`requestSettingsWrite`），签名与 `409` 分支零改动 |
| 阶段 1 待迁 | `editor-image-upload.ts`、`admin-console/controller.ts`、`favicon-uploads.ts`、`admin-data/index.ts`、`list-actions/**`、`admin-resources/**` 默认 `fetch` |
| 单元测试 | `tests/admin-request.test.ts` 覆盖正常/4xx/纯文本响应、请求头互斥、三类异常竞态、定时器清理与两处示范回归 |

## 状态通道设计（后续阶段规划）

| 状态类别 | 典型场景 | 职责归属 |
| --- | --- | --- |
| 传输状态 | 加载中、超时、已取消、网络异常、HTTP 错误 | 统一请求层 + 页面状态通道 |
| 领域状态 | 未保存修改、`revision` 冲突、无效设置只读锁、校验 `issues`、`dryRun` | 各页面业务控制器 |
| 视图状态 | 弹窗开合、焦点恢复、滚动锁定、按钮忙碌态 | 视图组件与 DOM 绑定层 |

- 阶段 2 拟增 `admin-status.ts`（`createAdminStatusChannel`），固定 `idle|loading|ok|warn|error` 五态。
- 单实例托管唯一 `aria-live`（同文案去重）、`autoClear` 定时器及 `AdminRequestError.kind` 标准文案映射。
- 各页独立实例化并通过 props 传入 Svelte 岛，按「资源 → 快照 → 主题 → 内容与编辑器」渐进接入。

## 子系统化技术路线评估

| 候选路线 | 核心评估 | 结论 |
| --- | --- | --- |
| A. 单仓分层 + 边界门禁 | 粒度小、支持单文件渐进迁移、兼容现有构建链与静态壳 | **近期采用** |
| B. 独立 workspace 子包 | 包级物理隔离；需改造别名、共享设置/字体与多项 `check:*` | **按需评估** |
| C. 生产构建期源码剔除 | 破坏 `/admin/**` 只读壳生成与 `check:prod-artifacts` 契约 | **不采用** |

## 分阶段迁移步骤与风险控制

| 阶段 | 实施内容 | 验收口径 | 回退方式 |
| --- | --- | --- | --- |
| 阶段 0（已交付） | `admin-request.ts` + 单测 + 两处示范 + 本文档 + 引用门禁 | 单测、`check-doc-citations` 与 `check` 通过 | 回退新增文件与两处内部实现 |
| 阶段 1 | 单文件迁移剩余裸 `fetch`（保 boundary/`409`/竞态守卫，放宽上传 `timeoutMs`） | 定向 Vitest + 页面手工验证 | 单文件独立回退 |
| 阶段 2 | 落地状态通道与统一传输错误映射 | 通道单测 + 页面与 `aria-live` 验证 | 按页面回退控制器 |
| 阶段 3 | 视图层禁 `fetch` / 传输层禁 `node:*` 门禁入 `check` | 含负向自检，CI 全绿 | 先告警后阻断，可独立回退 |
| 阶段 4 | 评估独立 workspace 子包与构建隔离 | 耗时、体积与发布改造对比报告 | 仅评估不改生产代码 |

| 风险项 | 缓解措施 |
| --- | --- |
| 错误文案偏移或漏判 `httpOk` | 业务文案留调用方；结果分离 `httpOk` 与 `payload`，单文件逐页回归 |
| 旧环境缺 `AbortSignal.any` 或定时器泄漏 | 用标准 `AbortController`；`finally` 清理定时器并用 fake timers 断言 |
| 30s 默认超时中断上传/导出 | 大图上传与快照导出显式放宽（如 120s）或关闭 `timeoutMs`，`Blob` 按需扩展 |

## 验收与规模复算

```bash
npx vitest run tests/admin-request.test.ts
node scripts/check-doc-citations.mjs && node scripts/check-import-boundary.mjs
node scripts/check-admin-content-source-boundary.mjs && node scripts/check-admin-console-style.mjs

# 实时复算管理端行数与存量裸 fetch
find src/lib/admin-console src/components/admin src/pages/admin src/pages/api/admin src/scripts \
  -type f \( -name '*.ts' -o -name '*.svelte' -o -name '*.astro' -o -name '*.mjs' \) -print0 | xargs -0 cat | wc -l
grep -rn "fetch(" src/components/admin src/scripts/admin-* src/pages/admin \
  --include='*.ts' --include='*.svelte' --include='*.astro' | grep -v "\.fetch("
```

## 后续待决事项

- 排期阶段 2 状态通道，先补齐单元测试再按模块耦合度逐页替换。
- 协调客户端边界门禁在 `package.json` `check` 链中的注册位置。
- 以构建耗时、管理端代码占比与发布打包需求作为阶段 4 评估触发条件。
