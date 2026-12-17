# 常见问题

本篇汇总本地运行、内容排版、配置缓存与构建部署中的典型报错与处理方式（初始化见[安装与运行](install.md)）。

## 时区与日期解析

| 现象 / 报错 | 原因 | 处理方式 |
| --- | --- | --- |
| 报错 `Invalid SITE_TIMEZONE` | 填写了非法时区（如 `Asia/Beijing`） | 改为标准 IANA 名（如 `Asia/Shanghai`）或移除变量 |
| 后台「站点时区」只读 | 环境设置了 `SITE_TIMEZONE` 覆盖配置 | 移除环境变量并重启 `npm run dev` |
| 页面日期与字面相差一天 | 带偏移时刻（如 `Z`）换算本地时区跨午夜 | 改用无偏移写法（如 `2026-12-01 14:30`） |

## 正文排版与列表摘要

### `:::center` 或 `align="center"` 未生效

- **原因**：起止标记未单独成行、块内为空，或在不支持的标签上使用了非法 `align` 值。
- **处理**：确保 `:::center` 与 `:::` 各自独占一行且块内非空。
- **HTML 范围**：`align` 仅保留 `p`、`h1`–`h6`、`div` 上的 `center`、`left`、`right`。

### 列表或归档摘要残留特殊 HTML 实体

- **原因**：首段使用了内置解码表之外的生僻排版实体（常见空白实体与零宽字符已自动清洗）。
- **处理**：将正文首段中的生僻实体直接替换为对应字符或常规空格。

## 本地开发、配置与缓存

| 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| `npm run dev` 端口被占用 | 默认 `4321` 端口已被其他进程占用 | 释放端口或运行 `npm run dev -- --port 4322` |
| 改设置或换字体后刷新未生效 | 在看 `preview`，或改动了启动期加载项 | 本地重启 `dev`（或 `dev:clean`），线上重跑 `build` |
| 后台保存报「外部更新/损坏」 | 磁盘 JSON 被外部修改或存在语法错误 | 合法时点「重新检测」，语法错误先在编辑器修复 |
| 换图标后仍旧图或标签页空白 | 未重跑图标派生、缓存未清或 WAF 拦截 | 重构后无痕验证，代理放行 `/favicon.ico` 与 `/images/site/` |

## 部署、子路径与构建校验

### 分享图显示 `example.invalid` 或 `verify` 失败

- **原因**：未设置 `SITE_URL`，构建回退至占位地址且不生成站点地图。
- **处理**：传入根地址运行 `SITE_URL=<URL> npm run build`，见[部署上线](deploy.md#站点地址与子目录)。

### Windows Git Bash 子目录构建报错或链接含盘符

- **原因**：MSYS 自动将以 `/` 开头的 `ASTRO_VERSICARIUM_BASE_PATH` 转换成了磁盘路径。
- **处理**：在构建命令前前置 `MSYS_NO_PATHCONV=1` 禁用单次路径转换。

### 线上能打开但样式与图片加载失败

- **原因**：子目录部署漏设 `ASTRO_VERSICARIUM_BASE_PATH`，或上传时遗漏了 `dist/` 子目录。
- **处理**：补齐 `ASTRO_VERSICARIUM_BASE_PATH=/<SUBDIR>/` 重新构建，并完整上传整个 `dist/`。

### `npm run build` 或 `npm run verify` 报错退出

- **原因**：Node.js 低于 `22.23.4`、依赖未对齐、frontmatter 校验不过、生僻字未切分或快照未同步。
- **处理**：确认 Node 版本并跑 `npm ci`，按 `HINT` 修正字段、执行 `npm run font:build` 或传 `SITE_URL`。

### `npm run font:build` 缺少 Python 或 `fonttools`

- **原因**：字体切片依赖 Python 3、`fonttools` 与 `brotli`，当前环境尚未安装。
- **处理**：初始化 `.venv`（脚本优先读取，亦可用 `FONT_PYTHON` 指定解释器）：

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```
