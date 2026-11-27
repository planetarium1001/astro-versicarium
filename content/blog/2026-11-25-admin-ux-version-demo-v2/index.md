---
title: 版本组演示修订
description: 版本组演示的第二版：在初稿基础上补一条修订说明。
date: 2026-11-25
publishedAt: 2026-11-25
tags: [后台, 演示, 版本]
versionGroup: admin-ux-version-demo
versionLabel: v2.0
versionName: 修订
versionOrder: 2
draft: true
---

修订版在初稿上补两处：一是说明版本顺序由 `versionOrder` 决定，日期只用来区分新旧；二是说明同组条目共享 `versionGroup` 键，所以列表里它们算一个展示单元。

版本组不会出现在系列拖拽里，把组内成员拖来拖去也不会改变「当前版本」的判断——当前版本永远是 `versionOrder` 最大的那一版。

如果只想留一版，删掉旧目录即可；后台会在删除前提示这会让版本组少一个成员。
