import type {
  ThemeSettingsEditableErrorState,
  ThemeSettingsEditablePayload
} from '@/lib/theme-settings';
import { adminRequest } from '../../lib/client/admin-request';
import type { EditableSettings } from './form-codec';
import { isRecord } from '../../lib/is-record';

export const extractSettingsPayload = (payload: unknown): ThemeSettingsEditablePayload | null => {
  if (!isRecord(payload)) return null;
  if (typeof payload.revision === 'string' && isRecord(payload.settings)) {
    return payload as unknown as ThemeSettingsEditablePayload;
  }

  const nestedPayload = payload.payload;
  if (
    isRecord(nestedPayload)
    && typeof nestedPayload.revision === 'string'
    && isRecord(nestedPayload.settings)
  ) {
    return nestedPayload as unknown as ThemeSettingsEditablePayload;
  }
  return null;
};

export const extractInvalidSettingsState = (payload: unknown): ThemeSettingsEditableErrorState | null => {
  if (!isRecord(payload)) return null;
  if (payload.ok !== false || payload.mode !== 'invalid-settings') return null;
  if (typeof payload.message !== 'string' || !Array.isArray(payload.errors)) return null;
  return payload as unknown as ThemeSettingsEditableErrorState;
};

export const getPayloadMessage = (payload: unknown): string | null =>
  isRecord(payload) && typeof payload.message === 'string' ? payload.message : null;

export const getPayloadErrors = (payload: unknown): string[] => {
  if (!isRecord(payload) || !Array.isArray(payload.errors)) return [];
  return payload.errors.filter((error): error is string => typeof error === 'string' && error.length > 0);
};

const buildSettingsRequestUrl = (
  endpoint: string,
  currentUrl: string,
  options: { dryRun?: boolean } = {}
): string => {
  const requestUrl = new URL(endpoint, currentUrl);
  if (options.dryRun) {
    requestUrl.searchParams.set('dryRun', '1');
  } else {
    requestUrl.searchParams.delete('dryRun');
  }
  return requestUrl.toString();
};

const createSettingsRequestPayload = (
  revision: string | null,
  settings: EditableSettings
): { revision: string; settings: EditableSettings } | null => {
  if (!revision) return null;
  return { revision, settings };
};

export const requestSettingsWrite = async ({
  endpoint,
  currentUrl,
  revision,
  settings,
  dryRun
}: {
  endpoint: string;
  currentUrl: string;
  revision: string | null;
  settings: EditableSettings;
  dryRun?: boolean;
}): Promise<{ response: Response; payload: unknown }> => {
  const requestPayload = createSettingsRequestPayload(revision, settings);
  if (!requestPayload) {
    throw new Error('missing-revision');
  }

  // 统一走 adminRequest：超时/取消/错误体解析与其余后台请求同一口径；
  // 这里仍把 response 与 payload 原样交回，调用方的 409/无效设置分支不需要改。
  const { response, payload } = await adminRequest(
    buildSettingsRequestUrl(endpoint, currentUrl, dryRun === undefined ? {} : { dryRun }),
    {
      method: 'POST',
      json: requestPayload
    }
  );

  return { response, payload };
};
