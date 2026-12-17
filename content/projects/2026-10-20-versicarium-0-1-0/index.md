---
title: Versicarium
subtitle: 初代目录式写作骨架
description: 回看 0.1.0 刚跑通时的模样：第一次把二十多兆的中文字库切成薄片装进静态站，也第一次在本地端口搭起五页可写的后台雏形。
type: 主题
date: 2026-10-20
slug: versicarium
versionLabel: "0.1.0"
versionName: "字库切片与后台初成"
versionSummary: "跑通按字频切片的自托管中文字体与五页本地开发后台。"
versionOrder: 1
icon: images/icon.png
image: images/preview.webp
draft: false
---

十月中旬把 `0.1.0` 打上标记的那天晚上，终端里终于跑通了第一轮完整的静态构建。在此之前，仓库里只有 `0.0.1` 留下的几个空集合目录和一份草草画在纸上的路由草图；到了这一版，垄录才算真正立起了两根支柱。

第一根支柱是自托管中文字体。中文网页最难伺候的就是字重与加载速度难以兼得：挂公共 CDN 怕外链失效，整包塞进仓库又嫌体积惊人。`0.1.0` 第一次接通了 Python `fonttools` 与 `brotli` 子集管线，拿三千五百常用字垫底，按字频把思源宋体、霞鹜文楷与思源黑体切成小片。看着网络面板里首屏字体从十几兆降到几百 KB、标题依然带着温润的衬线笔锋，那种踏实感至今记得清楚。

第二根支柱是只在 `npm run dev` 下苏醒的本地后台。放弃服务端数据库后，改配置和传配图得在本地找个趁手界面。这一版先把概览、主题、写作、资源、快照五个路由搭了起来，用同源校验与文件事务锁护住 `content/` 和 `src/data/settings/` 里的 JSON。那时的信息弹窗还没有排成 6 列网格，时区也写死在东八区，手工排位的 `_order.json` 和条目时区都要等后续版本慢慢长出来，但它已经证明：纯静态文件夹与顺手的图形化编辑，本来就可以握手言和。

[GitHub 仓库](https://github.com/planetarium1001/astro-versicarium) · [在线演示](https://planetarium1001.github.io/astro-versicarium/)
