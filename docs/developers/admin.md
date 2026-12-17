# 后台

Versicarium 后台直接读写本地 Markdown 与设置 JSON，依托补丁零 diff 写盘、串行写锁 + `revision` 乐观锁 + 原子事务、以及回环与 `HttpOnly` token 门禁保护源文件。

读写仅在 `npm run dev`（`server`）启用；生产构建（`static`）下 `/api/admin/**` 统一输出 9 字节 `Not Found` 占位。

生产构建的五个管理页面退化为带 `noindex,nofollow` 的只读说明壳；集合 schema 见 [content.md](content.md)。

```text
  浏览器 / Svelte 编辑器岛 (Blog / Bits / About)
     │  共享控制器：editor-write-controller.ts / editor-preview-controller.ts
     ▼
  src/middleware.ts + requireDevOnly (PROD 短路 404；DEV 校验回环 + HttpOnly token + 同源头)
     ▼
  串行写队列 createAdminWriteQueue (分业务域隔离) + revision 乐观锁 (冲突返 409)
     ▼
  补丁级写盘计划 content-write-plan.ts (生成 FrontmatterPatch，未改字段零 diff)
     ▼
  原子文件事务 persistAdminFileTransaction (临时文件 → 备份原文件 → 原子改名，失败逆序回滚)
```

## 页面与路由

`routes.ts`（`ADMIN_ROUTES`）定义五个管理页面，`AdminLayout.astro` 仅在 DEV 渲染后台导航（`/admin/images` 重定向至 `/admin/resources/`）：

| 页面 | 路由 | 源码文件 | 职责 |
| --- | --- | --- | --- |
| 概览 | `/admin/` | `pages/admin/index.astro` | 统计、标签、字数与最近条目（PROD 按 `adminOverview.publicVisible` 控制） |
| 主题 | `/admin/theme/` | `pages/admin/theme/index.astro` | 八组设置表单、dry-run 预检、原子保存与读取诊断 |
| 写作 | `/admin/content/` 及 `<集合>/_edit/<ID>/` | `content/index.astro`、`[...entryId].astro` | 列表筛选、置顶排序与单条目编辑 |
| 资源 | `/admin/resources/` | `pages/admin/resources/index.astro` | 单页媒体工作区（`admin-resources/index.ts`），上传、批处理与引用计数 |
| 快照 | `/admin/data/` | `pages/admin/data/index.astro` | 设置快照导出、manifest 校验、dry-run 预览与导入 |

## 八组设置与写入文件

八组表单映射到 `src/data/settings/` 的五个 JSON 文件（`SETTINGS_FILE_GROUPS`），前后端共用 `theme-shared/guards.ts` 归一化：

| 分组 | 写入文件 | 主要配置项 |
| --- | --- | --- |
| 站点设置 | `site.json` | 标题、语言、时区、页脚备案、概览公开开关、社交链接、图标（仅限 `<= 256KB` PNG 上传）与页面间隙 |
| 侧栏 / 首页设置 | `shell.json`、`ui.json` / `home.json` | 站点名、引语、导航顺序、分隔线与操作按钮；首页头图、导语与更多链接 |
| 内页设置 | `page.json`、`ui.json` | 页面标题、归档版本模式（`all`/`latest`）、默认作者、元信息、浏览数据、浮动按钮与分页（`1`–`100`） |
| 版本 / 系列 / 代码 / 字体 | `ui.json` | `entryVersionName`、`entrySeriesMode/Order`、`codeBlock` 行号、四角色字体与 `fontCoverage` |

## 站点时区控件

- **站点时区候选**：`#site-timezone` 置顶常用时区并拼接 `Intl.supportedValuesOf`，生效顺序同 `SITE_TIMEZONE` 优先级。
- **三态预览**：`describeSiteTimezoneControl()` 输出预览与 `default`/`new`/`env`（只读）三态；非法值禁存，清空回退默认。

## 检查、保存与冲突

- **读取诊断**：`GET /api/admin/settings` 返回快照与 `revision`；异常时返 `ok: false` 与 `diagnostics` 并禁存。
- **dry-run 预检**：`POST /api/admin/settings` 验 JSON 与同源头；带 `?dryRun=1` 仅返回按文件组的差异 `results`。
- **乐观锁**：保存须带 `revision`，`withAdminSettingsWriteLock` 内比对磁盘，冲突返 `409` 并保留本地草稿供重置或重检。
- **原子事务**：变更文件经 `persistAdminFileTransaction` 写临时文件、备份原文件并原子改名，成功后清缓存重验。

## 写作与写盘计划

集合操作能力定义在 `content-collections.ts`（载荷契约位于 `content-entry-contract.ts`）：

| 集合 | 新建 / 删除 / 草稿 | 正文传图 | 图片选择器 | 导出 |
| --- | --- | --- | --- | --- |
| `blog` | 是 | 是 | 否 | 是 |
| `projects` / `devlog` | 是 | 是 | 是 | 是 |
| `bits` | 是 | 否 | 是 | 是 |
| `about` | 否 | 否 | 否 | 是 |

- **共享控制器**：三类岛共用无 runes 的 `editor-write-controller` 与预览控制器（工具栏内置 `:::center`）。
- **零 diff 写盘**：`content-write-plan.ts` 生成 `FrontmatterPatch[]` 原地更新，无改动零 diff，并拒存缺本地图的 `blog`。
- **新建版本**：`content-create-version.ts` 复制最新版为 `draft: true` 草稿，继承版本组、`slug` 与源 `timezone`。
- **排序与回收站**：`content/order/` 以 SHA-256 指纹更新 `_order.json`；删除移入 `.trash/content/<时间戳>/`。

### 条目时区与字段文案

- **条目时区**：`date-field.ts` 仅在异于站点时区时写 `timezone`，切回跟随自动生成 `delete` 补丁，非法值报标准 IANA 错误。
- **自动时间与文案**：有实际 diff 的保存自动更新 `updatedAt` 并使 `updateCount + 1`；字段文案同源于 `content-copy.ts`。

## 资源

- **媒体索引**：`media-index/` 标注 `referenced`/`unreferenced`/`orphan` 与 `_shared`。
- **批处理与归档**：`media-batch.ts`（上限 100 项）同步改写引用；`content-archive.ts` 负责防越界 ZIP 导入导出。
- **元数据保护**：索引跳过集合根 `_*.json`（如 `_order.json`），批处理返 `system-metadata`（400）拒绝修改。
- **无障碍与存储**：目录树实现 WAI-ARIA tree（样式仅 DEV 加载）；配 `ASTRO_WHONO_IMAGE_STORAGE=s3` 后接入 S3 对象存储。

## 快照

- **设置快照**：`data/settings` 导出 `schemaVersion: 1` 纯设置快照；导入先验 manifest 与 dry-run 再加锁落盘。

## API 分组与写入安全边界

| 路由前缀（`admin-api-paths.ts`） | 说明 |
| --- | --- |
| `/api/admin/settings`、`data/settings` | 设置读取、dry-run、原子保存与快照导出 |
| `/api/admin/content/*`、`content/files/*` | 条目增删改、新版本、`order/` 排序、导入导出与条目文件管理 |
| `/api/admin/images/*`、`media/*` | 图片管理、统一媒体索引、批处理与纯文本预览 |
- **短路与回环**：非 DEV（`VITEST` 除外）返 9 字节 `Not Found`；DEV 仅放行回环（或 `ASTRO_WHONO_ADMIN_DEV_ALLOW`）。
- **Token 与同源**：访问 `/admin/**` 注入 `HttpOnly; SameSite=Strict` cookie，写接口强验 token、同源头与类型。
- **分域写队列**：`createAdminWriteQueue()` 分业务域串行并核对 `revision`，版本或路径不匹配一律返 `409`。

## 生产边界

- `astro.config.mjs` 在生产构建切换 `output: 'static'`，后台页面仅输出 `noindex,nofollow` 只读壳，API 仅输出 404 占位。
- 界面偏好存 `localStorage`（`ui-prefs-keys.ts`）；`check:prod-artifacts` 等门禁校验生产包零后台资源泄漏。

## 相关命令与测试

```bash
npm run dev
npm run check:prod-artifacts   # 需已有 dist/ 产物
npm run verify
```

后台测试位于 `tests/admin-*.test.ts` 与 `tests/entry-version-admin.test.ts`，通过 `npm test` 执行。

设置解析见 [architecture.md](architecture.md#设置解析)；传输层演进见[管理端子系统化](architecture-admin-subsystem.md)。
