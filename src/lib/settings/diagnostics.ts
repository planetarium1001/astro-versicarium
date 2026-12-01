/**
 * settings 读取诊断的构造助手（纯函数）。
 *
 * 读层用它描述「文件坏了」，后台层用它描述「文件能读但字段会被静默修补」；
 * 两处共用同一段文案与 JSON 错误位置解析。
 */
import { SETTINGS_RELATIVE_PATHS, type ThemeSettingsFileGroup, type ThemeSettingsReadDiagnostic } from './schema';

export const toReadErrorDetail = (error: unknown): string =>
  error instanceof Error ? error.message.trim() : String(error).trim();

export const extractDiagnosticLocation = (
  detail?: string
): { line?: number; column?: number } => {
  if (!detail) return {};

  const match = detail.match(/\(line\s+(\d+)\s+column\s+(\d+)\)\s*$/i);
  if (!match) return {};

  const line = Number.parseInt(match[1] ?? '', 10);
  const column = Number.parseInt(match[2] ?? '', 10);
  const location: { line?: number; column?: number } = {};
  if (Number.isFinite(line)) {
    location.line = line;
  }
  if (Number.isFinite(column)) {
    location.column = column;
  }
  return location;
};

export const createThemeSettingsReadDiagnostic = (
  group: ThemeSettingsFileGroup,
  code: ThemeSettingsReadDiagnostic['code'],
  detail?: string
): ThemeSettingsReadDiagnostic => {
  const path = SETTINGS_RELATIVE_PATHS[group];
  const message =
    code === 'invalid-json'
      ? `${path} 不是合法 JSON`
      : code === 'invalid-root'
        ? `${path} 的根节点必须是 JSON 对象`
        : code === 'schema-mismatch'
          ? `${path} 存在无效或非规范配置值`
          : `${path} 读取失败`;
  const location = extractDiagnosticLocation(detail);

  return {
    group,
    path,
    code,
    message,
    ...(detail ? { detail } : {}),
    ...location
  };
};
