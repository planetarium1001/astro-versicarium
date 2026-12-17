---
title: 字库切片不必每次重跑四分钟：不到一秒跳过百余个重复分片
date: 2026-11-15
project: Versicarium
projectSlug: versicarium
kind: perf
description: 给字体切片流程加上输入哈希、百余个 WOFF2 分片文件指纹与生成 CSS 三层比对，没有新增字符时不到 1 秒即可跳过重复切字。
draft: false
---

用 `fonttools` 和 `brotli` 给三套开源中文字体做按角色切片，产出的首屏体积确实漂亮，可全量跑一趟 `font:subset` 的代价也实打实地摆在那里：本机 CPU 满载要跑两百二十多秒，吐出三十多个 `base` 分片与八十多个 `dlc` 分片，合计百余个 WOFF2 文件。平时只是改一行样式或者调一下侧栏开关，要是每次校验都把源字体重新切一遍，谁都会失去耐心。

月中旬专门腾出两天给 `font:subset` 加上了三层增量比对条件：

1. **输入层**：重算 `collectInputHashes()`，核对源字体锁文件、全站提取的常用字表、HTML 角色字符集与切片配置是否和 `tools/font-manifest.json` 里的 `inputs` 完全吻合；
2. **产物层**：逐一核对 `public/fonts/base/` 与 `public/fonts/dlc/` 下全部百余个 WOFF2 文件的字节大小、文件名哈希与 SHA-256，顺带清查目录里有没有多出来的孤儿文件；
3. **派生层**：检查 `src/styles/fonts.generated.css`、`src/styles/fonts.dlc.generated.css` 与 `tools/charset-common.sha256` 戳记是否完好。

三层全部对上号时，脚本不到 `1` 秒便直接跳过重复切字——不改写磁盘文件、不清空 `public/fonts/`，也不会启动 Python 的 `font_ops.py` 切片进程。万一机器上还没配好 Python 环境，完整重建前也会先跑一遍 `--preflight-only` 预检，绝不干「先删光旧字体再报错找不到 `brotli`」的蠢事。配套的 `check:font-incremental` 自动检查脚本还会在测试时临时把 Python 入口换成一个一被调用就报错的假脚本，用来验证缓存命中时确实没有唤醒 Python 进程。

[开发文档](https://github.com/planetarium1001/astro-versicarium/blob/main/docs/developers/development.md) · [仓库](https://github.com/planetarium1001/astro-versicarium)
