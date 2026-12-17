---
title: Astro
subtitle: 驱动本站的现代静态站点框架
description: 以内容为中心、默认输出零冗余静态 HTML 的现代 Web 框架，稳稳托起本站的目录归档与本地写作后台。
type: 底层框架
date: 2026-11-12
slug: astro
versionLabel: "7.4.13"
icon: https://astro.build/assets/press/astro-icon-light-gradient.png
image: https://raw.githubusercontent.com/withastro/astro/main/.github/assets/banner.jpg
draft: false
---

想要同时拥有「纯文本文件夹随拷随走」的踏实感，又不愿放弃本地图形化写作台的顺手体验，底层框架的分寸感至关重要。整座 Versicarium 演示站正构建在现代静态站点框架 Astro `7.4.13` 之上，将这两种看似相悖的诉求妥帖地合为一处。

在内容组织一侧，Astro 的 Content Layer 允许主题编写自定义目录加载器，直接按「一个条目一个文件夹、主文件固定为 `index.md`、配图与附件就近同放」的清晰约定扫描仓库根目录下的 `content/`。文章、项目、动态、开发日志与零 frontmatter 的关于页，都能在构建期走完严谨的字段类型、历史版本约束与两级 IANA 时区校验，既不用把配图拆去遥远的公共目录，也不会放过任何一处拼错的元数据。

在交互与发布的边界上，Astro 的按需岛屿架构同样恰到好处。平时在终端执行 `npm run dev`，仅在本地开发模式唤醒的 Svelte 编辑器组件、实时预览面板与管理路由会完整挂载，让写稿、拖拽排位和主题设置都在浏览器里即改即见；一旦执行生产构建发布上线，后台写接口与重型编辑器脚本便干脆退场，线上只输出零冗余的纯静态 HTML 与轻巧样式。「本地顺手写稿、线上纯粹静态」的从容体验，正是由 Astro 稳稳托起的底座。

[官方网站](https://astro.build) · [官方文档](https://docs.astro.build) · [GitHub 仓库](https://github.com/withastro/astro)
