---
title: 文档重写
date: 2026-12-01
project: Versicarium
projectSlug: versicarium
kind: docs
description: README 完全替换，docs 按使用、开发与 Agent 三层重写。
draft: false
---

README 与 docs 这一轮是替换式重写，不再在旧文上补丁。

## README

README 从「是什么、跑起来、怎么发布」重新排了一遍：定位、特性、快速开始、常用命令、目录结构、站点地址与部署、后台、文档入口。命令逐条跑过，路径与仓库地址逐条核对；`npm run verify` 需要 `SITE_URL` 这类容易漏掉的前提，写在紧邻命令的位置。

## 三层文档

- 使用文档按安装、内容、设置、后台、部署、更新、常见问题的顺序重写，面向用主题建站的人。
- 开发文档讲代码结构与数据流：时区优先级、条目时区解析、归档分组口径、`:::center` 与 `align` 白名单、摘要清洗、门禁与测试位置。
- Agent 文档保留仓库地图、事实台账与常见改动入口，这一轮把版本号、字段、路由与新门禁补齐。

## 写法

写之前先建事实台账：版本、命令、字段、路由、限制逐条标注来源，拿不准的不写。命令在本地跑一遍再落进文档，路径与链接按仓库现状核对；做不到的写成限制，不写成建议。

0.2.6 的新事实进文档的有四处：站点时区的来源优先级与选择器、条目 frontmatter 的 `timezone` 与写回规则、`:::center` 与 `align` 的写法与白名单、摘要的实体清洗。开发文档补实现位置与测试文件，使用文档补操作路径与字段说明。

## 旧文档怎么处理

旧文档没有逐段改，直接按新事实重写；删除与替换的对照写进交付说明，避免同一事实在几处出现不同说法。链接指向仓库里的真实文件，不写占位地址；篇幅长的说明用折叠块收起来，命令与字段留在正文里。

## 契约与检查

`scripts/check-doc-contracts.mjs` 的 needle 跟着新文案更新，测试里的断言同步；`CHANGELOG.md` 的最新段也要带同样的关键词，版本号在 `package.json`、发布清单与事实台账之间对齐。文档里的命令抽几条实测，链接逐条可达，失败就在提交前改掉。

## 截图与版本

docs 里的 12 张截图按 0.2.6 的生产构建重拍，亮色、暗色与移动端各就各位；README 与文档引用同一批路径，改图不用改文。品牌图从同一份源图派生，分享图与首页 hero 一起更新。

[文档](https://github.com/planetarium1001/astro-versicarium/tree/main/docs) · [README](https://github.com/planetarium1001/astro-versicarium/blob/main/README.md)
