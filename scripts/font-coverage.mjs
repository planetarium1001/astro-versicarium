import { CJK_RANGES, FONT_FAMILIES, LATIN_RANGES, PATHS } from './font/config.mjs';
import { codePointInRanges } from './font/characters.mjs';
import { collectContentDisplayChars } from './font/content-display.mjs';
import { readDistPages, mergePageRoleCharsets } from './font/dist-pages.mjs';
import { diffRoleCharsets, formatRoleCharsetDiff } from './font/freshness.mjs';
import { formatBytes, readJson } from './font/io.mjs';
import { toCodePoints } from './font/unicode-ranges.mjs';

/* font:coverage：构建后、字体资产已生成时运行。
   扫描 dist 页面字符，判断 full / common 两种覆盖模式下的实际覆盖与系统回退。
   display 角色额外并入 content 的 display 语义字符（frontmatter title / ATX 标题 / 粗体）：
   dev 预览会渲染 draft，这些字不在 dist 里，但字体分片必须覆盖它们（见 scripts/font-roles.mjs）。
   - common 模式缺字（需要 DLC 或源字体缺字）的页面统计；
   - full 模式仍缺字：区分「源字体本来没有」与「管线漏覆盖」（--strict 时后者失败）；
   - 设计范围（CJK + 拉丁/符号）之外的字单独列出，不计入管线错误；
   - --strict 时校验 tools/charset-roles.json 是否与当前 dist 的角色字符集一致：
     内容改了却没重跑 font:build 时字体分片会过期，必须失败并提示重建。 */

const STRICT = process.argv.includes('--strict');
const IN_SCOPE_RANGES = [...CJK_RANGES, ...LATIN_RANGES];

const fail = (message, hint) => {
  console.error(`[font:coverage] ${message}`);
  if (hint) console.error(`- ${hint}`);
  process.exit(1);
};

const unionFaceCodePoints = (faces) => {
  const set = new Set();
  for (const face of faces) for (const codePoint of toCodePoints(face.ranges)) set.add(codePoint);
  return set;
};

const relevantCharsForWeight = (weight, merged) => {
  const chars = new Set();
  if (weight.charRoles.includes('text')) for (const ch of merged.text) chars.add(ch);
  if (weight.charRoles.includes('meta')) for (const ch of merged.meta) chars.add(ch);
  if (weight.charRoles.includes('display')) for (const ch of merged.display) chars.add(ch);
  return chars;
};

const countPagesNeedingDlc = (pages, coverageByWeight) => {
  let pageCount = 0;
  for (const page of pages) {
    let needsDlc = false;
    for (const entry of coverageByWeight) {
      for (const ch of page.roles[entry.roleKey]) {
        if (!entry.baseSet.has(ch.codePointAt(0))) {
          needsDlc = true;
          break;
        }
      }
      if (needsDlc) break;
    }
    if (needsDlc) pageCount += 1;
  }
  return pageCount;
};

const main = async () => {
  let manifest;
  try {
    manifest = await readJson(PATHS.fontManifest);
  } catch {
    fail('缺少 tools/font-manifest.json', '先运行 npm run font:subset（或 npm run font:build）。');
  }
  if (!manifest.faces?.length) fail('manifest 没有 faces。');

  const { fileCount, pages } = await readDistPages(PATHS.dist, {
    onProgress: (done, total) => console.log(`[font:coverage] 解析 ${done}/${total} 页`)
  });
  if (fileCount === 0) {
    fail('dist 中没有 HTML', '覆盖率检查在构建之后运行：先 npm run build。');
  }
  const merged = mergePageRoleCharsets(pages);
  // content display 语义字符（draft 也包含）并入 display：与 font:roles 的快照口径一致，
  // 这样「内容改了但没重跑 font:build」能被 --strict 的过期比对发现。
  const contentDisplay = await collectContentDisplayChars();
  for (const ch of contentDisplay.chars) merged.display.add(ch);
  // charset-roles.json 是 font:roles 从 dist 提取的快照；缺失时无法判断字体资产是否过期。
  let roleSnapshot = null;
  try {
    const parsed = await readJson(PATHS.charsetRoles);
    roleSnapshot = parsed?.charsets ? parsed : null;
  } catch {
    roleSnapshot = null;
  }

  const reports = [];
  const pipelineGaps = [];
  for (const family of manifest.families) {
    for (const weight of family.weights) {
      const faces = manifest.faces.filter(
        (face) => face.fontId === family.id && face.weight === weight.weight
      );
      const baseSet = unionFaceCodePoints(faces.filter((face) => !face.dlc));
      const dlcSet = unionFaceCodePoints(faces.filter((face) => face.dlc));
      const fullSet = new Set([...baseSet, ...dlcSet]);
      const sourceCjk = new Set(toCodePoints(weight.coverage?.sourceCjkRanges ?? []));
      const chars = relevantCharsForWeight(weight, merged);

      const missingBase = [];
      const missingFull = [];
      for (const ch of chars) {
        const codePoint = ch.codePointAt(0);
        if (!baseSet.has(codePoint)) missingBase.push(ch);
        if (!fullSet.has(codePoint)) missingFull.push(ch);
      }
      const dlcCovered = missingBase.filter((ch) => fullSet.has(ch.codePointAt(0)));
      // 设计范围内（CJK + 拉丁/符号）且 source cmap 有该字的，必须被 base/DLC 覆盖；否则是管线漏覆盖。
      const inScopeGaps = missingFull.filter((ch) => sourceCjk.has(ch.codePointAt(0)));
      const fallback = missingFull.filter(
        (ch) =>
          !sourceCjk.has(ch.codePointAt(0)) &&
          (codePointInRanges(ch.codePointAt(0), CJK_RANGES) ||
            codePointInRanges(ch.codePointAt(0), LATIN_RANGES))
      );
      const outOfScope = missingFull.filter(
        (ch) => !sourceCjk.has(ch.codePointAt(0)) && !codePointInRanges(ch.codePointAt(0), IN_SCOPE_RANGES)
      );

      reports.push({
        family: family.id,
        weight: weight.weight,
        chars: chars.size,
        missingBase,
        missingFull,
        dlcCovered,
        fallback,
        outOfScope,
        inScopeGaps
      });
      if (inScopeGaps.length > 0) {
        pipelineGaps.push({ family: family.id, weight: weight.weight, chars: inScopeGaps });
      }
    }
  }

  const pagesNeedingDlc = countPagesNeedingDlc(
    pages,
    reports.map((report) => {
      const weightSpec = FONT_FAMILIES.find((family) => family.id === report.family)?.weights.find(
        (weight) => weight.weight === report.weight
      );
      return {
        roleKey: weightSpec?.charRoles.includes('display') ? 'display' : 'text',
        baseSet: unionFaceCodePoints(
          manifest.faces.filter(
            (face) => !face.dlc && face.fontId === report.family && face.weight === report.weight
          )
        )
      };
    })
  );

  console.log(`[font:coverage] dist 页面: ${fileCount}`);
  console.log(
    `[font:coverage] content display 字符: ${contentDisplay.chars.length}（${contentDisplay.files} 个 md，已并入 display 检查）`
  );
  for (const report of reports) {
    console.log(
      `- ${report.family}@${report.weight}: 字符 ${report.chars}；` +
        `common 需 DLC ${report.dlcCovered.length}；` +
        `full 仍缺 ${report.missingFull.length}` +
        `（源字体缺字 ${report.fallback.length}，设计范围外 ${report.outOfScope.length}，管线漏覆盖 ${report.inScopeGaps.length}）`
    );
  }
  console.log(
    `[font:coverage] common 模式需要额外 DLC 分片的页面: ${pagesNeedingDlc}/${fileCount}` +
      `（其余页面既不请求 DLC，也不需要多列分片）`
  );

  const allOutOfScope = reports.reduce((total, report) => total + report.outOfScope.length, 0);
  if (allOutOfScope > 0) {
    const sample = reports.flatMap((report) => report.outOfScope).slice(0, 40).join('');
    console.log(`[font:coverage] 设计范围外的可用字形（不生成分片，回退系统字体）: ${allOutOfScope} 个，示例: ${sample}`);
  }
  const allFallback = reports.reduce((total, report) => total + report.fallback.length, 0);
  if (allFallback > 0) {
    const sample = reports
      .flatMap((report) => report.fallback)
      .slice(0, 40)
      .join('');
    console.log(`[font:coverage] 源字体缺字（完整模式也回退系统字体）: ${allFallback} 个，示例: ${sample}`);
  }

  let strictFailure = false;
  const staleDiffs = roleSnapshot ? diffRoleCharsets(roleSnapshot.charsets, merged) : null;
  if (staleDiffs === null) {
    console.warn(
      '[font:coverage] 缺少 tools/charset-roles.json（或格式无效）：无法校验字体资产是否与当前 dist 一致'
    );
    if (STRICT) {
      console.error('[font:coverage] --strict 失败：先运行 npm run font:build 生成角色字符集与字体分片。');
      strictFailure = true;
    }
  } else if (staleDiffs.length > 0) {
    console.error('[font:coverage] tools/charset-roles.json 已过期：当前 dist 角色字符集与快照不一致');
    for (const diff of staleDiffs) console.error(`- ${formatRoleCharsetDiff(diff)}`);
    console.error('- fix: 运行 npm run font:build 重新构建 dist、刷新角色字符集并重生成字体分片');
    if (STRICT) {
      console.error('[font:coverage] --strict 失败：字体资产过期，重跑 npm run font:build 后再提交。');
      strictFailure = true;
    }
  }

  if (pipelineGaps.length > 0) {
    for (const gap of pipelineGaps) {
      console.error(
        `[font:coverage] 管线漏覆盖: ${gap.family}@${gap.weight} 有 ${gap.chars.length} 个字在 source cmap 与设计范围内，但没有 base/DLC face 覆盖: ` +
          `${gap.chars.slice(0, 40).join('')}`
      );
    }
    if (STRICT) {
      console.error('[font:coverage] --strict 失败：修复分片范围后重跑 npm run font:subset。');
      strictFailure = true;
    }
  }

  if (strictFailure) process.exit(1);
  console.log('[font:coverage] 完成（默认仅报告；--strict 将过期角色字符集与管线漏覆盖视为失败）');
  console.log(`[font:coverage] manifest base+dlc 总量: ${formatBytes(manifest.summary?.totalBytes ?? 0)}`);
};

await main();
