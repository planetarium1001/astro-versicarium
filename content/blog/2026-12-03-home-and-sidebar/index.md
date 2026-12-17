---
title: 推门第一眼：挂上招牌、导语与时间刻度
description: 换上自己的侧栏招牌与首页门面，再校准时区落款和站点图标，让刚搭好的新书房真正认主。
date: 2026-12-03
publishedAt: 2026-12-03 21:00
tags: [首页, 侧栏]
draft: false
series: theme-customization
seriesName: 把站点调顺手
seriesOrder: 2
---

昨晚在[上一篇](/blog/2026-12-02-spacing-and-fonts/)里把边距与字体安顿妥当，今晚续上一壶茶，该撤掉模板自带的门牌，换上自己的名字了。读者推门进来，最先落进眼里的就几处笔触：侧栏立着的站名、首页头顶的画幅与导语、标签页的小图标，还有标题下方那枚时间戳。

## 侧栏招牌与首页门面

侧栏是每页都露面的招牌，配置在 `src/data/settings/shell.json`。`brandTitle` 支持多行 HTML 片段，默认用一左一右两行排开中英文站名；缩到手机窄屏时，顶栏自动切为 `titleNarrow` 里的短名，免得长标题挤乱导航。底部 `quote` 留给两三行常看常新的短句，`nav` 数组管着六个栏目的 `label`、`ornament`、`order` 与 `visible`——暂时没攒够项目或开发日志的话，先把 `visible` 关掉就能体面收起。

首页迎客话写在 `src/data/settings/home.json`：`introLead` 是主文案，`introMore` 与 `introMoreLinks` 组成「更多」筛选入口，两段各有 `showIntroLead`、`showIntroMore` 开关，想留白随时可关。头顶画幅默认走 `heroPresetId` 内置图案；想换自己拍的照片，把路径填进 `heroImageSrc` 并补上 `heroImageAlt` 即可。顺手去 `page.json` 把六个内页的 `title` 与 `subtitle` 改成自己的口吻，前厅后院就呼应上了。

## 站点时区与旅途中的单篇落款

写字的人大多在意落款时刻。深夜十一点半收笔的随笔，若因构建环境在零时区被算进次日，连归档月份都会错位。

后台「站点设置」里的时区框支持搜索 IANA 名称，下方实时显示当前本地时间与偏移，并带来源徽标。取值优先级只有一条直线：环境变量 `SITE_TIMEZONE` > `site.json` 的 `timezone` > 默认值 `Asia/Shanghai`。在后台存进 `site.json` 后重启一次 `npm run dev`，编辑器的日期控件就会按新时区显示；若被 `SITE_TIMEZONE` 覆盖，输入框会自动只读并标明来源。

偶尔旅居异地深夜写稿，也不必动全站设置，只要在单篇 frontmatter 顶层加上 `timezone` 并开启时分显示：

```yaml
date: 2026-12-03 23:40
timezone: Asia/Tokyo
dateGranularity: datetime
```

这篇里无偏移的时间就按东京时间解释，配上 `dateGranularity: datetime` 显示出具体时分后，跨时区访客读到时还会看到 `UTC+9` 短标；没写 `timezone` 的日常文章则继续跟随站点时区。

## 换头像与图标的省心路径

`public/images/brand/versicarium-logo.png` 是主题预置的 `801×801` 品牌源图：只要这张图还在，`predev` 与 `prebuild` 自动跑 `scripts/favicon.mjs` 时就会优先用它生成默认图标与默认头像 `public/author/avatar.png`（仓库里的 `scripts/brand-images.mjs` 则专用于生成主题自身的演示分享图）。

换自己的站点图标时，先移走或删掉 `public/images/brand/versicarium-logo.png`，再去后台「站点设置 → 站点图标」上传一张 `16`–`512` 像素、`256KB` 以内的正方形 PNG（如不用 SVG 图标，顺手把 `site.json` 的 `favicon.svg` 设为 `null`，或换成自己的 SVG），重启 `npm run dev` 即可；首页图与默认分享图分别在后台「首页设置」和替换 `public/og-default.png` 中更新，动态默认署名与头像则在 `page.json` 的 `bits.defaultAuthor` 里修改。门面与时辰都认了主，明天最后一篇去收拾[列表信息行与开写前的清场清单](/blog/2026-12-04-entry-presentation/)。
