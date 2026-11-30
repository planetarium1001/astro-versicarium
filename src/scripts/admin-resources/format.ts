import { ADMIN_CONTENT_COLLECTION_COPY } from '../../lib/admin-console/content-copy';
import { isRecord } from '../../lib/is-record';
import type { MediaItem, ReferenceStatus } from './types';

export const REFERENCE_LABELS: Record<ReferenceStatus, string> = {
  referenced: '已引用',
  unreferenced: '未引用',
  orphan: '孤儿'
};

/**
 * 引用状态 → `.admin-badge[data-tone]` 的语义色。
 * 「已引用」是正向状态（success），不能用主题强调色/危险色冒充：旧实现给 --ok 用 --accent，
 * 默认主题里是红色，徽标看起来像错误。颜色交给 shell.css 的状态 token。
 */
export const REFERENCE_TONES: Record<ReferenceStatus, 'success' | 'neutral' | 'warning'> = {
  referenced: 'success',
  unreferenced: 'neutral',
  orphan: 'warning'
};

export const getReferenceTone = (
  status: ReferenceStatus
): 'success' | 'neutral' | 'warning' => REFERENCE_TONES[status];

export const SHARED_ENTRY_ID = '_shared';
export const SHARED_LABEL = '共享资源';

export const COLLECTION_LABELS: Record<string, string> = {
  blog: ADMIN_CONTENT_COLLECTION_COPY.blog.label,
  projects: ADMIN_CONTENT_COLLECTION_COPY.projects.label,
  bits: ADMIN_CONTENT_COLLECTION_COPY.bits.label,
  devlog: ADMIN_CONTENT_COLLECTION_COPY.devlog.label,
  about: ADMIN_CONTENT_COLLECTION_COPY.about.label
};

export const TEXT_PREVIEW_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'mdx', 'json', 'yml', 'yaml', 'csv', 'tsv',
  'log', 'toml', 'xml', 'html', 'css', 'js', 'ts', 'sh'
]);

export const getPayload = (value: unknown): Record<string, unknown> | null =>
  isRecord(value) ? value : null;

/**
 * 统一解析 `{ ok: false, errors: [...] }`：旧实现把同一段解码写了 7 遍，
 * 每处各带一条 fallback 文案。`payload` 非对象或 errors 非数组时回退 fallback。
 */
export const readPayloadError = (
  payload: Record<string, unknown> | null,
  fallback: string
): string => (payload && Array.isArray(payload.errors) ? String(payload.errors[0]) : fallback);

export const normalize = (value: string): string => value.trim().toLowerCase();

export const fuzzyScore = (label: string, query: string): number => {
  const haystack = normalize(label);
  const needle = normalize(query);
  if (!needle) return 0;
  const direct = haystack.indexOf(needle);
  if (direct >= 0) return 100 + Math.max(0, 40 - direct);
  let cursor = 0;
  let gaps = 0;
  for (const character of needle) {
    const found = haystack.indexOf(character, cursor);
    if (found < 0) return -1;
    gaps += found - cursor;
    cursor = found + 1;
  }
  return Math.max(1, 60 - gaps);
};

export const getCollectionLabel = (collection: string): string =>
  COLLECTION_LABELS[collection] ?? collection;

export const getItemValue = (item: MediaItem): string => {
  if (item.path.startsWith('content/')) {
    const prefix = `content/${item.collection}/${item.entryId}/`;
    const relative = item.path.startsWith(prefix) ? item.path.slice(prefix.length) : item.path;
    return relative.startsWith('./') ? relative : `./${relative}`;
  }
  if (item.path.startsWith('public/')) return `/${item.path.slice('public/'.length)}`;
  return item.path;
};

export const getMarkdownReference = (item: MediaItem): string =>
  item.kind === 'image'
    ? `![${item.fileName}](${getItemValue(item)})`
    : `[${item.fileName}](${getItemValue(item)})`;
