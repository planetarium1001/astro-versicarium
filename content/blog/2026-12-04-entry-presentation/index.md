---
title: 收拾信息行，再给书桌清一次场
description: 调顺日期精度与系列胶囊，排好置顶次序，最后按一份清爽的核对表腾出写第一篇长文的白纸。
date: 2026-12-04
publishedAt: 2026-12-04 21:40
tags: [列表, 整理]
draft: false
series: theme-customization
seriesName: 把站点调顺手
seriesOrder: 3
---

前两晚接连调好了[留白与字库](/blog/2026-12-02-spacing-and-fonts/)、[侧栏招牌与时区图标](/blog/2026-12-03-home-and-sidebar/)，今晚是这组连载的最后一盏茶。真正铺开稿纸写长文之前，还剩两件收尾的小事：一是把列表卡片和标题下方的元信息行筛得干净克制，二是把仓库里自带的示例目录清扫一遍，给新文章腾出空书桌。

## 列表与正文的日期分寸

一屏里到处报时未免嘈杂。「内页设置」把两处显示方式收在 `src/data/settings/ui.json` 里：正文的元信息行只在标题下方出现一次；`cardDateDisplay` 单独管列表卡片显示发布、更新还是两者，而 `articleMeta` 里的日期开关（`showDate`）、前缀（`dateLabel`）、精度到日或到时分（`dateGranularity`）与标签开关（`showTags`）同时作用于列表与正文页，`dateDisplay`、`showWordCount`、`showReadingTime` 则只在正文页展示。日常保持默认 `date` 仅显示年月日最清爽，大修过旧文时在正文亮出更新时间，嫌 `发布于：` 啰嗦就清空前缀；个别文章想精确到分钟，在单篇 frontmatter 加一行 `dateGranularity: datetime` 即可。

## 系列胶囊与 `_order.json` 排序

你读到的这一篇，在列表卡片与正文标题下方的元信息行都会带一枚 `把站点调顺手 3/3` 标记，正文开篇前的「同系列」提示条可展开抽屉按 `1/3`、`2/3`、`3/3` 列出全组并标出当前位置，点一下标记就能去 `/blog/` 筛出整组文章。这由 frontmatter 的 `series`、`seriesName`、`seriesOrder` 配合生成；在后台「条目系列」组（`ui.json` 的 `entrySeriesMode` 与 `entrySeriesOrder`），可随时在元信息行（`meta`）、标题胶囊（`pill`）、标题前缀（`prefix`）或不显示（`hidden`）之间切换，也能单独隐去 `3/3` 序号，不必改动源文件。

列表默认按日期倒序，想让代表作常驻头排，在后台写作页点图钉置顶，或点「调整顺序」拖拽保存，次序都会落进 `content/blog/_order.json`：

```json
{
  "schema": 1,
  "updatedAt": "2026-12-04T21:40:00+08:00",
  "pinned": ["slug:2026-12-01-theme-introduction"],
  "order": []
}
```

`pinned` 稳居列表最前，手工排过的走 `order`，其余新文按日期补齐（项目区也有 `content/projects/_order.json`，只是不设置顶段）。`_` 开头的文件不会被当成内容条目，哪怕删掉整份文件也只是温和退回日期倒序。

## 正式开写前的清场核对表

各处螺丝都已拧顺，写第一篇正式长文前，花五分钟按这张表清一次场：

1. **清理 `content/blog/` 示例文**：移走或删掉本系列三篇、[开篇欢迎](/blog/2026-12-01-theme-introduction/)、[正文排版百宝箱](/blog/2026-11-26-writing-and-markdown/)以及本地草稿 `content/blog/2026-12-08-draft-sample/`（后台删除会先入 `.trash/content/`），并把 `content/blog/_order.json` 里的 `pinned` 与 `order` 清回 `[]`（或直接删掉 `_order.json` 退回按日期倒序，切勿把整份文件改成顶层 `[]`）。
2. **替换动态、项目与日志**：把 `content/bits/` 下的三条示例短记录（日后用 `npm run new:bit` 新建）、`content/projects/versicarium/` 与 `content/devlog/versicarium/` 换成你的作品；若暂不使用 `bits`、`projects` 或 `devlog` 且希望通过 `npm run check` 语料检查，可在对应目录留一条 `draft: true` 的占位草稿，并在 `shell.json` 关掉该栏目的 `visible`。
3. **重写 `content/about/index.md`**：不写 frontmatter，直接换上你的自我介绍、友链与联络方式。
4. **核对站点信息与字库**：检查 `site.json` 的站名、页脚与社交链接；写完第一篇新文后按需跑一次 `npm run font:build`。

合上面板，茶刚好见底。目录里只剩干净的文件夹和闪烁的光标，去写你的第一篇吧。
