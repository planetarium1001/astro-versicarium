---
title: Markdown 居中与摘要清洗
date: 2026-12-01
project: Versicarium
projectSlug: versicarium
kind: feature
description: ":::center 成为正式居中写法，align 值域进白名单，摘要不再输出实体与零宽字符。"
draft: false
---

支持 GitHub 写法这件事，拖到现在才做。README 与 issue 里常见的 `<p align="center">` 粘进正文，过去会被 sanitize 剥掉 align，排出来还是左对齐。这一轮补了两件事：一个正式写法，一套兼容白名单。

正式写法是容器指令：

```markdown
:::center
内容
:::
```

remark 阶段把它转成 `<div class="md-center">`，子节点照常进 mdast → hast，里面的标题、图片、公式都能用。样式落在 `src/styles/components/prose.css`：文本居中、图片居中，块与块之间的间距跟正文一致，窄屏不改对齐。编辑器预览与公开端共用同一条管线，`:::center` 在预览里也居中。

兼容写法是 `align`。sanitize schema 里 `p`、`h1` 到 `h6`、`div` 放行 `align`，值域只有 `center`、`left`、`right`，`div` 另外放行 `md-center` 类名。脚本、事件属性仍在移除名单里。

白名单只开 `align` 这一个属性，`style` 与自由组合的 `class` 没有开口子。`style="text-align:center"` 依旧会被剥掉，想居中就写 `align` 或 `:::center`。iframe 与脚本、事件属性也都不在名单里，安全边界没有松动。空块不渲染一枚空 div，会给一条可读提示，免得作者把占位符留在正文里。

摘要的问题更隐蔽。`cleanMarkdownToText` 以前只把标签替换掉，`&emsp;`、`&thinsp;`、`&nbsp;` 这类实体原样留在摘要里，列表、归档与后台预览都能看见。现在先去标签再解实体，`&#x200b;` 一类零宽字符删掉，只剩空白或标点的片段整个丢弃，`plainText` 与 `excerptText` 走同一套。`deriveMarkdownText` 的两种口径一起改，列表摘要、归档行与后台预览不会再出现只剩空白的片段。

编辑器加了插入按钮与语法示例各一条；`scripts/check-markdown-smoke.mjs` 增加 `.md-center` 的父级断言，构建产物里没有就报错。`:::center` 与提示块、图注、画廊是并列能力，容器内部照常解析，嵌套一层提示块也没问题。测试在 `tests/markdown-center-directive.test.ts`、`tests/markdown-raw-html-align.test.ts`、`tests/excerpt-entities.test.ts` 与 `tests/markdown-pipeline-contract.test.ts`。
