---
title: README 与文档重写
date: 2026-12-01
project: Versicarium
projectSlug: versicarium
kind: docs
description: README 整篇替换，docs 分使用、开发、Agent 三层，命令与截图按 0.2.6 核对。
draft: false
---

文档这一轮整篇替换。README 按使用者的动作重排：这是什么东西、怎么跑起来、常用命令、目录结构、时区与写作、部署、后台。旧 README 里那套功能清单拆开，塞回各自该在的段落，命令一条条对着 `package.json` 跑。

docs 分成三层，每层有各自的读者。使用文档 8 篇，写给拿主题建站的人；开发文档 10 篇，写内容模型、路由边界、字体管线与发布流程；Agent 文档 5 篇，给本地模型一份仓库地图与事实台账。三层都有 README 做索引。

文档里的命令都带上下文：在哪个目录跑、要什么环境变量、失败先看哪一步。部署与更新两篇写清 `SITE_URL`、`ASTRO_VERSICARIUM_BASE_PATH` 与 `theme:update` 的合并范围，免得站点按旧教程部署到错误的子路径。

事实先记成台账再落笔：版本号、字段名、路由、门禁数量、设置组数、字体产物路径，每条标上「已验证」或「用户确认」，不确定的不写。开发文档重写的是契约：时区优先级、条目时区解析、归档分组用日期文本、`:::center` 与 `align` 白名单、摘要清洗规则、新门禁与测试位置。Agent 文档保留仓库地图、事实台账与改动入口，台账里的版本号与字段名跟代码同步。写完把 `scripts/check-doc-contracts.mjs` 的 needles 一起改掉——这份契约把 `docs/admin.md` 与 `CHANGELOG` 最新段钉住，文案与文档对不上时它会拦。

截图一并重拍：12 张，覆盖首页、文章、归档、后台与项目弹窗的亮暗，再加移动端的首页与文章。亮暗靠 `prefers-color-scheme` 切，移动端按 390×844 出图。截图里的内容必须是这一版生产构建的样子，所以先构建再抓，图片引用路径保持原样。

demo 的 README 另写一份：站点定位、main 与 demo 的分工、本地运行、内容结构与部署入口，两边不互相抄。

文档改完跑 `npm run check:doc-contracts`，再让 `npm run verify` 兜底。契约里的 needles 是文案的锚点，改文案就改 needles，别让两边漂。
