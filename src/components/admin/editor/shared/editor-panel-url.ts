/**
 * 编辑页 `?panel=info[&group=<id>]` 深链的 URL 同步（纯函数）。
 *
 * 打开弹窗用 `replaceState` 写入、关闭时清理：不给历史栈加条目（返回键行为不变），
 * 刷新后仍保持打开，也不会出现「关了又弹」。
 */

const PANEL_PARAM = 'panel';
const GROUP_PARAM = 'group';

const URL_BASE = 'http://admin.local.invalid';

const isAbsoluteHref = (href: string): boolean => /^[a-z][a-z0-9+.-]*:/iu.test(href);

/**
 * 写入 / 清理 `panel`（与可选 `group`）查询参数，保留其余参数与 hash。
 * 相对地址输入返回相对地址，绝对地址输入返回绝对地址。
 */
export const setEditorPanelQuery = (
  href: string,
  panel: 'info' | null,
  group?: string | null
): string => {
  const absolute = isAbsoluteHref(href);
  const url = new URL(href, URL_BASE);

  if (panel) {
    url.searchParams.set(PANEL_PARAM, panel);
  } else {
    url.searchParams.delete(PANEL_PARAM);
  }

  const groupId = group?.trim() ?? '';
  if (panel && groupId) {
    url.searchParams.set(GROUP_PARAM, groupId);
  } else {
    url.searchParams.delete(GROUP_PARAM);
  }

  return absolute
    ? url.toString()
    : `${url.pathname}${url.search}${url.hash}`;
};

/** 从地址读取面板状态：刷新 / 从钉住的链接进入时恢复展开的组。 */
export const readEditorPanelQuery = (
  href: string
): { panel: 'info' | null; group: string | null } => {
  const url = new URL(href, URL_BASE);
  const panel = url.searchParams.get(PANEL_PARAM) === 'info' ? 'info' : null;
  const group = url.searchParams.get(GROUP_PARAM)?.trim() ?? '';
  return { panel, group: group || null };
};

export const EDITOR_PANEL_QUERY_KEYS = [PANEL_PARAM, GROUP_PARAM] as const;
