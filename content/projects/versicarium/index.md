---
title: Versicarium
subtitle: 一行一垄，一版一录的静态写作主题
description: 为长期写作者与开发者打磨的目录式 Astro 主题：把长文版本、项目演进与随手札记都安放进纯文本文件夹，再配一扇只在本机推开的开发后台。
type: 主题
date: 2026-12-05
slug: versicarium
versionLabel: "0.2.6"
versionName: "时区与排版定稿"
versionSummary: "两级 IANA 时区、居中容器指令、实体摘要清洗与全站手记重写。"
versionOrder: 3
icon: images/icon.png
image: images/preview.webp
draft: false
versions:
  - label: "0.0.1"
    name: "原型破土"
    date: 2026-10-05
    summary: "确定五个内容集合与纯静态输出边界。"
    order: 0
---

写得越久，越怕把十年攒下的文章交给一座随时可能关停的云端后台。Versicarium（中文名「垄录」）从第一行代码起就守着一条朴素的规矩：一个条目就是一个文件夹，里面躺着 `index.md` 和配图附件；构建完只剩一叠干净的纯静态文件，迁去哪台机器都只是 `git clone` 一下的事。

很多人以为纯文本目录只能写流水账，垄录偏想把「长期修订」做出书卷气。同一篇长文大改几轮，可用 `versionGroup` 留住每版旧稿，又让最新定稿停在固定地址；按顺序阅读的专题，则交给 `series` 串成带页码的目录。项目页也是如此——你点开的这张卡片，把 `0.2.6` 定稿、`0.1.0` 独立历史文档和写在 `versions[]` 里的 `0.0.1` 原型记录合在一处，版本脉络一眼看清。

中文字体向来是静态站的痛点。整包字库动辄二十多兆，直接塞给浏览器只会拖慢首屏；全靠系统字体，不同屏幕上的字重和行距又参差不齐。垄录在构建期扫一遍全站用字，按标题、正文、元信息与生僻字把开源字库切成百余枚薄片，常用页首屏只需取走三百多 KB，冷僻字再借 `unicode-range` 按需补齐。

日常写稿也不必硬背裸 YAML 字段。在终端敲下 `npm run dev`，侧栏底下便亮起一扇只在本地响应的后台门：五页工作区把八组主题设置、实时预览、拖拽排位与资源清点都收在手边。到了 `0.2.6`，站点与条目都有了独立的 IANA 时区刻度，正文补齐 `:::center` 居中容器，摘要提取器也把残留空白实体清扫干净。线上依旧零数据库、零后台接口泄漏，所有热闹都留在你自己的书桌里。

[GitHub 仓库](https://github.com/planetarium1001/astro-versicarium) · [在线演示](https://planetarium1001.github.io/astro-versicarium/)
