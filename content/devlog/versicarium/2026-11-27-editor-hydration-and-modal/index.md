---
title: 修好编辑器加载白屏之后，顺手把信息弹窗排成 6 列网格
date: 2026-11-27
project: Versicarium
projectSlug: versicarium
kind: fix
description: 补上 Svelte 未声明变量扫描与组件真实挂载测试堵住编辑页白屏，再把拥挤的元信息弹窗舒展成 960px 的 6 列网格布局。
draft: false
---

十一月下旬合并编辑器重构分支时踩了一次惊险的坑：删掉两个废弃辅助变量后，`astro check` 和 `svelte/compiler` 的编译检查全都绿灯放行，结果切到 `npm run dev` 点开后台编辑页，Svelte 5 把残留的标识符当成全局自由变量原样输出，浏览器当场抛出 `ReferenceError`，整块 `client:only` 编辑器在页面加载时直接白屏。

痛定思痛补上了两道自动检查。一道是静态源码层的 `scripts/check-svelte-bindings.mjs`，用 Acorn 加 TypeScript 插件把 `.svelte` 的脚本与模板指令建成词法作用域树，只要出现「引用了却从未声明或导入」的变量立刻报错拦截；另一道是运行时的 `npm run test:islands`，在测试环境里把文章、动态、关于页三个编辑器工作区实打实 `mount` 挂载并跑完前端初始化，再也不盲信「编译过了就是没坏」。

修完底座，顺手把看了一阵子总觉得憋屈的「修改信息」弹窗彻底重排了一遍。旧弹窗只有单双列硬切，短小的下拉框占掉半行，右边空出一大片白，长 slug 在窄屏上又容易撑出横向滚动条。新弹窗把默认宽度定在 `960px`，内部划成 **6 列网格**：日期与短选项各占 `1` 到 `2` 列，成对出现的系列名与序号各分 `3` 列，摘要与长文本稳稳铺满 `6` 列；可折叠分组的组头带上「最新 v2.0 · 2026-11-25 · 草稿」样式的实时摘要，折叠起来也能一眼看清家底。到了 `680px` 以下的窄屏，所有分栏自动退化为单列满宽，底部按钮守住 `44px` 触控热区，手机上临时改个草稿状态也一样顺手。

[后台实现文档](https://github.com/planetarium1001/astro-versicarium/blob/main/docs/developers/admin.md) · [仓库](https://github.com/planetarium1001/astro-versicarium)
