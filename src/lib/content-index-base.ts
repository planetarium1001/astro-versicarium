import { createWithBase } from '../utils/format';

/**
 * 公开 JSON 索引（`/blog/index.json`、`/archive/index.json`）里承载站内链接的字段。
 * 这些 href 会被下游客户端或主题使用者直接当链接使用，因此必须与 HTML 链接同一口径：
 * 部署在子路径（GitHub Pages 项目页）时带 `import.meta.env.BASE_URL` 前缀。
 */
export type PublicIndexHrefCarrier = {
  href: string;
  latestHref?: string;
};

/**
 * 给公开 JSON 索引项的 href / latestHref 补部署 base。
 * base 为 `/` 时保持原样（幂等）；已经带 base 的地址不会被重复前缀。
 */
export const applyPublicBaseToIndexItems = <T extends PublicIndexHrefCarrier>(
  items: readonly T[],
  base: string
): T[] => {
  const withBase = createWithBase(base);
  return items.map((item) => ({
    ...item,
    href: withBase(item.href),
    ...(item.latestHref === undefined ? {} : { latestHref: withBase(item.latestHref) })
  }));
};
