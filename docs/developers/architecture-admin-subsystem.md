# 管理端子系统化方案

## 范围

本篇覆盖：管理端（后台）的现状判据、目标分层与模块边界、统一请求层（本期已落地）、状态层方案、目录与构建子系统化的选项、分阶段迁移步骤与风险。前置：`npm run dev` 能启动后台，后台行为契约见 [admin.md](admin.md)，全局分层见 [architecture.md](architecture.md)。

本篇是**方案与阶段记录**，不是一次性迁移清单：本期只落地 `src/lib/client/admin-request.ts`、两处示范迁移与本文档；不搬目录、不改 package 结构、不做构建期剔除。

## 现状判据

2026-11-26 质量审计（Q15/Q24）给出的判断是「管理端没有客户端传输层，且与公开主题共用同一构建图」。当前仓库仍然成立的事实：

| 维度 | 现状 |
| --- | --- |
| 规模 | 审计时管理端约 46,610 行，占 `src/` 的 62.7%；之后继续增长，复算命令见文末 |
| 请求 | 后台目录仍有十余处裸 `fetch()`：列表操作、图片上传、设置加载/保存、数据快照、资源页运行时注入 |
| 错误体 | 此前至少三套解析：`src/scripts/admin-content/entry-transport.ts`、`src/scripts/admin-shared/image-client.ts`、`src/scripts/admin-console/settings-transport.ts`，对 `errors[]`、`error`、`message` 的覆盖不一致；本期已把后两者收口到请求层，`entry-transport` 继续承担内容 payload 的领域解析 |
| 超时/取消 | 只有编辑器预览守卫（`editor-preview-request-guard.ts`）与云端上传（`image-cloud-storage.ts` 的 deadline）显式处理；本期请求层给两个示范调用方补上超时，其余请求仍会一直挂到浏览器放弃 |
| 状态 | 后台有十余份 `setStatus` / `uiState.setStatus`，签名与状态词表各不相同，`aria-live` 通告与自动清除各自实现 |
| 目录 | `src/lib/admin-console/` 同时放服务端 IO（写锁、文件事务、S3、索引）与可被浏览器复用的纯契约/视图模型；`src/scripts/admin-*` 是浏览器控制器；`src/components/admin/` 是 Astro 壳与 Svelte 岛 |
| 构建图 | 后台页面/岛屿与公开页同属一个 Astro 构建；生产构建只产出只读壳与 `/api/admin/**` 的 `Not Found` 占位，但源码路径、类型与门禁仍全部参与 |

已有的边界守卫：`check:import-boundary`（公开三页闭包里的管理端模块行数 ≤300，完整闭包 ≤2,600）、`check:admin-content-source-boundary`、`check:admin-console-style`、`check:prod-artifacts`。缺口是「请求层」与「状态通道」没有可执行契约。

## 目标分层

目标不是把后台搬进独立仓库，而是先把**可执行的边界**立起来。目标态分六层：

| 层 | 目录 / 模块 | 职责 | 允许依赖 |
| --- | --- | --- | --- |
| 传输层 | `src/lib/client/admin-request.ts` | fetch、JSON 解析、错误体、超时、取消 | 零 `node:*`；只依赖纯函数（如 `isRecord`） |
| 契约层 | `src/lib/admin-console/*-contract.ts`、`admin-api-paths.ts`、`image-contract.ts`、`content-collections.ts` | 端点、类型、守卫、能力表；服务端与客户端共用 | 纯 TS，不 import IO 层 |
| 服务端能力层 | `src/lib/admin-console/**` 的写锁、事务、索引、S3、设置读写 | 只在服务端求值 | 可 import 契约层与 `node:*`；不得被公开页 import |
| 客户端控制器层 | `src/scripts/admin-{console,content,data,resources}/**` | DOM 绑定、表单编解码、页面状态机、请求编排 | 传输层 + 契约层；不 import 服务端 IO |
| 视图层 | `src/components/admin/**` | Astro 壳与 Svelte 岛，只做渲染、事件与可访问性 | 契约层；目标态不允许直接 `fetch`（迁移期例外） |
| 路由层 | `src/pages/admin/**`、`src/pages/api/admin/**` | 页面组装与 API handler | 服务端能力层 |

边界规则（按优先级）：

- 公开端不得 import 管理端；这条已由 `check:import-boundary` 守，新增依赖会直接红。
- 传输层不得 import `node:*`、Astro 运行时或服务端能力层，保证它能被浏览器、Svelte 岛与 Vitest 同时使用。
- 契约层不得 import IO 层；需要读盘/写盘的函数留在服务端能力层。
- 视图层不直接发请求；请求由控制器编排，组件只接收结果与状态回调。
- 迁移期允许旧代码暂时违反上述规则，但每迁移一个文件就把该文件加入「已迁移」清单，不能新增例外。

## 统一请求层（本期已落地）

`src/lib/client/admin-request.ts` 是后台请求的唯一入口，API 很小：

| 导出 | 用途 |
| --- | --- |
| `adminRequest(input, options)` | 发起请求，返回 `AdminRequestResult`：`response`、`status`、`httpOk`、`payload`、`errors`、`errorMessage` |
| `AdminRequestError` | 传输层失败；`kind` 为 `aborted` / `timeout` / `network` |
| `extractAdminPayloadErrors(payload)` | 传输层错误体提取唯一实现：`errors[]` > `error` > `message` |
| `isAdminPayloadOk(payload)` | 断言业务字段 `ok === true`（HTTP 200 不代表业务成功） |
| `ADMIN_REQUEST_DEFAULT_TIMEOUT_MS` | 默认超时 30s |

关键语义与理由：

- **HTTP 4xx/5xx 不抛错**：错误体要交给界面展示，抛错会丢 `status`、`errors` 与 `issues`。调用方统一看 `httpOk` 与 `isAdminPayloadOk`。
- **只有传输失败抛错**：网络失败、超时、调用方取消分别对应 `network` / `timeout` / `aborted`，便于统一映射成可读文案与重试策略。
- **超时与取消分开**：超时覆盖「请求 + 读响应体」全程；计时器与调用方 `signal` 共用一个内部 `AbortController`，但错误类型按来源区分，界面不会把用户主动取消显示成超时。
- **默认 `cache: 'no-store'`、`Accept: application/json`**：后台数据不读缓存；调用方可覆盖。
- **`json` 与 `body` 二选一**：`json` 自动序列化并设置 `Content-Type`；FormData 不覆盖浏览器生成的 multipart boundary。
- **解析失败保留原文**：空体为 `null`，非 JSON 响应返回文本（如生产占位的 `Not Found`），不丢服务端信息。
- **默认 30s 超时**：正常后台 JSON 读写远低于此；上传等长请求由调用方显式放宽，传 `timeoutMs <= 0` 关闭超时。

### 本期示范迁移

选的是两个纯传输 helper，调用方签名不变、行为可对照：

| 文件 | 函数 | 迁移前 | 迁移后 |
| --- | --- | --- | --- |
| `src/scripts/admin-shared/image-client.ts` | `fetchAdminImageJson()` | 裸 `fetch` + `response.json().catch()` + 本地错误过滤 | `adminRequest()` + `result.httpOk` / `result.errors`，错误文案与状态码兜底保持 |
| `src/scripts/admin-console/settings-transport.ts` | `requestSettingsWrite()` | 裸 `fetch` + `response.json().catch()` | `adminRequest()`，仍把 `response` 与 `payload` 原样交回，409 / 无效设置分支不用改 |

未迁移的同类调用方（阶段 1 清单）：`src/components/admin/editor/media-insert/editor-image-upload.ts`（FormData）、`src/scripts/admin-console/controller.ts` 的 GET、`src/scripts/admin-console/favicon-uploads.ts`（FormData）、`src/scripts/admin-data/index.ts` 的导入/导出、`src/components/admin/editor/list-actions/**` 的列表操作，以及 `src/scripts/admin-resources/**` 里通过运行时注入的默认 fetch。

### 测试

`tests/admin-request.test.ts` 覆盖：成功响应、HTTP 4xx 保留完整 `errors`、`error` / `message` / 纯文本错误体、空响应、JSON 与 FormData 的请求头差异、自定义 `Accept`、network / aborted / timeout 三类传输错误、超时与取消的区分、计时器清理、错误体提取顺序，以及两处示范迁移调用方的行为。

## 状态层方案（未实施）

后台状态可以拆成三类，混在一起是当前文案与 `aria-live` 分叉的根源：

| 状态 | 例子 | 归属 |
| --- | --- | --- |
| 传输状态 | 加载中、超时、取消、网络失败、HTTP 错误 | 请求层 + 页面状态通道 |
| 领域状态 | 表单脏、revision 冲突、无效设置、校验 issues、dry-run 通过 | 各页面控制器 |
| 视图状态 | 弹窗开合、焦点归还、滚动锁、按钮忙碌 | 组件和 DOM 绑定 |

目标方案（下一阶段，不在本期实施）：

1. 新增 `src/lib/client/admin-status.ts`（暂定名）：`createAdminStatusChannel({ announcer, scheduler })` 返回统一的 `set(state, text, { announce, autoClear })`，负责：
   - 状态词表固定为 `idle | loading | ok | warn | error`；
   - 同一通道只保留一个 `aria-live` 区域，重复文案去重；
   - `autoClear` 的计时器由通道持有并在页面卸载时清理；
   - `AdminRequestError.kind` → 用户文案的唯一映射（超时/取消/网络失败各一句）。
2. 每个页面控制器持有自己的通道实例，Svelte 岛通过 props 接收回调；不做全局单例，避免多个页面同时存在时互相覆盖。
3. 迁移顺序按耦合度从低到高：资源页（自包含脚本）→ 快照页 → 主题控制台 → 内容列表/编辑器 Svelte 岛。每步保留原文案，只替换通道与错误映射。
4. 验收：现有页面测试不改断言；新增通道单测（去重、计时器清理、错误映射）；后台手测清单覆盖保存冲突、上传失败、超时、取消。

## 目录与构建子系统化的选项

| 方案 | 做法 | 收益 | 风险 | 结论 |
| --- | --- | --- | --- | --- |
| A. 分层 + 边界脚本（推荐近期） | 保持单仓，按上文六层收口；新增 `check-admin-client-boundary` 类脚本禁止视图层 `fetch`、禁止传输层 `node:*` | 改动小、可增量、与 Astro 构建兼容 | 依赖自觉 + 门禁维护 | 近期采用 |
| B. 独立 workspace 包 | 把 `admin-console` 能力层与客户端控制器抽成 `packages/admin` | 边界靠包解析强制，构建可独立 | 需要处理路径别名、字体/设置读取、发布打包与多处 `check:*` 脚本的路径假设 | 触发条件：后台占比继续上升或需要独立构建时再评估 |
| C. 构建期 include 剔除 | 生产构建不编译后台目录，只保留只读壳 | 产物最小 | Astro 静态路由仍要生成只读页；会破坏现有 `/admin/**` 只读壳与 `check:prod-artifacts` 契约；双路由目录维护成本高 | 不推荐 |

无论选哪个方案，先完成 A 的分层与请求层；B 只在有明确构建时间/包边界收益时启动，并另立任务评估。

## 迁移步骤

| 阶段 | 内容 | 验收 | 回滚 |
| --- | --- | --- | --- |
| 0（本期） | 请求层 + 测试 + 两处示范迁移 + 本方案 + `.env.example` + 文档引用守卫 | `npx vitest run tests/admin-request.test.ts`；`node scripts/check-doc-citations.mjs`；构建服务器 `npm run check` | 撤回新增文件与两处 helper 改动；调用方签名未变 |
| 1 | 迁移剩余裸 `fetch`，每文件一次小改动 | 定向 Vitest + 手测页面；不改变错误文案与交互 | 单文件回退 |
| 2 | 状态通道与错误映射 | 通道单测 + 页面手测 + `aria-live` 断言 | 页面级回退 |
| 3 | 把「视图层禁 fetch / 传输层禁 node」纳入 `check` 链 | 新守卫脚本自带负向自检；CI 全绿 | 脚本独立，可先 warn 后阻断 |
| 4 | 评估 workspace 包与构建隔离 | 构建时间、产物体积、发布流程对比数据 | 不实施即无变更 |

阶段 1 的单文件检查清单：

- 请求参数（method、headers、cache、body）与迁移前等价；FormData 不手工设置 `Content-Type`。
- HTTP 错误分支仍能拿到完整 `errors` 与 `status`；`409` 的冲突分支文案不变。
- 网络失败/超时/取消的界面文案符合预期；必要时调用方显式设置 `timeoutMs`（上传建议 120s）。
- 导出/下载类请求若需要 `Blob`，先确认是否要扩展请求层（例如增加 `responseType`），不要在半路读两次 body。
- 原有请求竞态守卫（`editor-preview-request-guard.ts`、列表加载 token）保留；请求层只负责传输，不替代业务竞态控制。

## 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 迁移后错误文案变化 | 用户看到与测试断言不同的提示 | 传输层只统一兜底文案；领域文案在各调用方保留；迁移以文件为单位手测 |
| `AbortSignal` 兼容性 | 旧浏览器不支持 `AbortSignal.any` / `AbortSignal.timeout` | 传输层用 `new AbortController()` + 手动监听，不依赖新 API |
| 超时误伤长请求 | 大图上传/快照导出被 30s 打断 | 上传显式放宽 `timeoutMs`；导出类如需要可关闭超时；默认值只覆盖 JSON 读写 |
| 调用方忘记检查 HTTP/业务状态 | 失败被当成成功 | 返回结构强制 `httpOk` 与 `payload` 分离；迁移清单逐项核对；后续可在视图层加守卫 |
| 计时器/监听器泄漏 | 页面切换后仍有待触发 abort | 请求在 `finally` 清理计时器与监听器；单测用 fake timers 断言 `vi.getTimerCount()` |
| FormData 被错误设置 `Content-Type` | multipart boundary 丢失，上传 400 | 传输层只在 `json` 分支设置 `Content-Type`；单测覆盖 |
| 请求层与业务竞态混在一起 | 旧请求晚到覆盖新状态 | 请求层不负责取消策略；保留各页面现有的 token / AbortController 守卫 |
| 边界脚本误伤 | `check` 链变红 | 新守卫先以 warn 上线、带负向自检，再切阻断；与 CI 单元协调 |
| 大迁移不可回滚 | 前后端契约同时改动 | 分阶段、单文件迁移；请求层不改变 API 契约 |

## 验收与复算

定向验收：

```bash
npx vitest run tests/admin-request.test.ts
node scripts/check-doc-citations.mjs
node scripts/check-import-boundary.mjs
node scripts/check-admin-content-source-boundary.mjs
node scripts/check-admin-console-style.mjs
```

管理端规模与请求点的复算（数字不写死在文档里，按需重跑）：

```bash
find src/lib/admin-console src/components/admin src/pages/admin src/pages/api/admin src/scripts \
  -type f \( -name '*.ts' -o -name '*.svelte' -o -name '*.astro' -o -name '*.mjs' \) \
  -print0 | xargs -0 cat | wc -l
grep -rn "fetch(" src/components/admin src/scripts/admin-* src/pages/admin \
  --include='*.ts' --include='*.svelte' --include='*.astro' | grep -v "\.fetch("
```

## 后续决策

- 状态通道是否按上文拆分、归哪个单元实施；需要先补通道单测再动页面。
- 是否把「视图层禁 `fetch`」「传输层禁 `node:*`」纳入 `check` 链；需与 CI/测试单元协调新脚本的注册位置。
- 是否引入独立 workspace 包；以构建时间、后台占比、发布打包需求为触发条件，不凭规模感觉决定。
- `docs/developers/README.md` 的篇目表、`architecture.md` / `admin.md` 的交叉链接与 `package.json` 的 `check:doc-citations` 脚本行由批次收口时补，本单元不越界修改这些共享文件。
