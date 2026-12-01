import type { APIRoute } from 'astro';
import { getBlogDerivedText, getVisibleBlogListItems } from '../../lib/content';
import { getSeriesTagKey } from '../../lib/blog-series';
import { applyPublicBaseToIndexItems } from '../../lib/content-index-base';

export const prerender = true;

export const GET: APIRoute = async () => {
  const items = await getVisibleBlogListItems();
  const index = items.map(({ entry, href, isLatest, latestHref, versionLabel }) => {
    const { text } = getBlogDerivedText(entry);
    // 系列键只来自 frontmatter：列表项本身不带系列信息，系列呈现另有系列索引。
    const series = entry.data.series?.trim() || null;
    return {
      slug: entry.id,
      href,
      isLatest,
      latestHref,
      series,
      /*
        系列键是命名空间化的标签键（`series:<slug>`），客户端把它并进同一个键集合，
        于是系列与标签共用同一条筛选表达式与同一个 `+` / `/` 开关。
      */
      seriesKeys: series ? [getSeriesTagKey(series)] : [],
      versionLabel,
      title: entry.data.title ?? '',
      description: entry.data.description ?? '',
      tags: entry.data.tags ?? [],
      text,
      date: entry.data.date ? entry.data.date.toISOString() : null
    };
  });
  const cacheControl = import.meta.env.DEV
    ? 'no-store'
    : 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';

  // JSON 索引是公开数据源：站内 href 必须与 HTML 链接同口径带部署 base，
  // 否则子路径部署（如 GitHub Pages 项目页）下消费方拿到的链接会指向域名根。
  const basedIndex = applyPublicBaseToIndexItems(index, import.meta.env.BASE_URL ?? '/');

  return new Response(JSON.stringify(basedIndex), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl
    }
  });
};
