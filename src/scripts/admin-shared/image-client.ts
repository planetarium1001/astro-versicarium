import {
  isAdminImageOrigin,
  type AdminImageOrigin
} from '../../lib/admin-console/image-contract';
import { adminRequest } from '../../lib/client/admin-request';
import { isRecord } from '../../lib/is-record';

export type AdminImageClientItem = {
  path: string;
  value: string;
  origin: AdminImageOrigin;
  fileName: string;
  width: number | null;
  height: number | null;
  size: number | null;
  mimeType: string | null;
  previewSrc: string | null;
};

export type AdminImageClientMeta = {
  kind: 'local' | 'remote';
  path: string | null;
  value: string;
  origin: AdminImageOrigin | null;
  width: number | null;
  height: number | null;
  size: number | null;
  mimeType: string | null;
  previewSrc: string | null;
};

type AdminImageListPage<TItem> = {
  items: TItem[];
  page: number;
  totalPages: number;
  totalCount: number;
};

export const isNullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';
export const isNullableNumber = (value: unknown): value is number | null => value === null || typeof value === 'number';

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

export const formatAdminImageBytes = (size: number | null): string => {
  if (!size || size <= 0) return '大小未知';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

export const getAdminImageOriginLabel = (origin: AdminImageClientMeta['origin']): string => {
  if (origin === 'public') return '公开资源';
  if (origin === 'src/assets') return '站点素材';
  if (origin === 'content') return '文章附件';
  if (origin === 'cloud') return '云端资源';
  return '本地资源';
};

export const formatAdminImageMetaSummary = (
  meta: Pick<AdminImageClientMeta, 'kind' | 'origin' | 'width' | 'height' | 'size'>
): string => {
  if (meta.kind === 'remote') {
    return '远程图片；不自动读取本地尺寸';
  }

  const originLabel = getAdminImageOriginLabel(meta.origin);
  const sizeLabel = formatAdminImageBytes(meta.size);
  if (meta.width && meta.height) {
    return `${originLabel} · ${meta.width}×${meta.height} · ${sizeLabel}`;
  }
  return `${originLabel} · 尺寸未知 · ${sizeLabel}`;
};

const isAdminImageClientItem = (item: unknown): item is AdminImageClientItem =>
  isRecord(item)
  && typeof item.path === 'string'
  && typeof item.value === 'string'
  && isAdminImageOrigin(item.origin)
  && typeof item.fileName === 'string'
  && isNullableNumber(item.width)
  && isNullableNumber(item.height)
  && isNullableNumber(item.size)
  && isNullableString(item.mimeType)
  && isNullableString(item.previewSrc);

const parseAdminImageClientItem = (item: unknown): AdminImageClientItem => {
  if (!isAdminImageClientItem(item)) {
    throw new Error('图片列表响应格式无效');
  }

  return item;
};

const isAdminImageClientMeta = (meta: unknown): meta is AdminImageClientMeta =>
  isRecord(meta)
  && (meta.kind === 'local' || meta.kind === 'remote')
  && isNullableString(meta.path)
  && typeof meta.value === 'string'
  && (meta.origin === null || isAdminImageOrigin(meta.origin))
  && isNullableNumber(meta.width)
  && isNullableNumber(meta.height)
  && isNullableNumber(meta.size)
  && isNullableString(meta.mimeType)
  && isNullableString(meta.previewSrc);

export const parseAdminImageListResponse = (payload: unknown): AdminImageListPage<AdminImageClientItem> => {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.result) || !Array.isArray(payload.result.items)) {
    throw new Error('图片列表响应格式无效');
  }

  if (
    !isPositiveInteger(payload.result.page)
    || !isPositiveInteger(payload.result.totalPages)
    || !isNonNegativeInteger(payload.result.totalCount)
  ) {
    throw new Error('图片列表响应格式无效');
  }

  return {
    items: payload.result.items.map(parseAdminImageClientItem),
    page: payload.result.page,
    totalPages: payload.result.totalPages,
    totalCount: payload.result.totalCount
  };
};

export const parseAdminImageMetaResponse = (payload: unknown): AdminImageClientMeta => {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.result) || !isAdminImageClientMeta(payload.result)) {
    throw new Error('图片元数据响应格式无效');
  }

  return payload.result;
};

export const fetchAdminImageJson = async (url: string, fallbackMessage = '图片接口请求失败'): Promise<unknown> => {
  const { httpOk, status, payload, errors } = await adminRequest(url);

  if (httpOk && isRecord(payload) && payload.ok === true) {
    return payload;
  }

  if (!httpOk) {
    throw new Error(errors[0] ?? `${fallbackMessage}（HTTP ${status}）`);
  }

  throw new Error(errors[0] ?? fallbackMessage);
};
