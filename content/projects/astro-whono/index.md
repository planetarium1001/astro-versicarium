---
title: astro-whono
subtitle: Versicarium 的上游设计起点与灵感来源
description: 一座克制温润的开源 Astro 写作主题，为垄录提供了最初的双栏纸面阅读骨架与本地创作灵感。
type: 上游致敬
date: 2026-10-18
slug: astro-whono
versionLabel: "1.0.0"
icon: https://raw.githubusercontent.com/cxro/astro-whono/main/public/author/avatar.webp
image: https://raw.githubusercontent.com/cxro/astro-whono/main/public/preview-light.png
draft: false
---

每一座长期生长的文字书房，往往都始于一扇让人眼前一亮的门。对 Versicarium（垄录）而言，这处安静而清爽的设计起点正是开源主题 `cxro/astro-whono`。

最初动心将个人写作迁回纯静态目录时，最打动人的便是 `astro-whono` 在版式上的克制分寸：没有喧宾夺主的横幅与悬浮挂件，左侧导航与右侧正文以从容的双栏比例展开，留白和行距都透着耐看的纸面阅读质感。更难得的是，它早早勾勒出了几条极具启发性的技术线索——不依赖云端数据库也能在本地开发端口打理稿件的管理台构想、兼顾长文阅读与技术笔记的 Markdown 排版扩展，以及把庞大中文字体切分子集自托管的早期思路。

垄录正是在这份扎实底稿上一步步生长出来的。在完整保留 MIT 许可与原作者 `cxro` 版权声明的基础上，后续迭代沿着「长期修订与多集合归档」的方向继续深耕：把纯文本目录模型扩展为独立的文章版本组（`versionGroup`）、多版本项目弹窗与有序内容系列（`series`），补齐站点与单篇条目的两级 IANA 时区刻度，并为分层中文字库切片、单向主题升级与纯静态产物边界配上了成体系的自动化检查脚本。饮水思源，谨以此卡致敬这座温润优雅的上游开源作品。

[GitHub 仓库](https://github.com/cxro/astro-whono) · [在线演示](https://astro.whono.me) · [MIT 许可](https://github.com/cxro/astro-whono/blob/main/LICENSE)
