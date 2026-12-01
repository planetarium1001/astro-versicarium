import { formatSize, formatTime, getMediaFileExtension } from '../../lib/admin-console/media-file-visual';
import { getCollectionLabel, getMarkdownReference, getPayload, readPayloadError, REFERENCE_LABELS, TEXT_PREVIEW_EXTENSIONS } from './format';
import {
  openResourceConfirm,
  openResourceModal,
  validateMediaFileName,
  validateMediaTargetDirectory
} from './dialogs';
import { selectCurrentDetailItem } from './dom';
import { createResourceThumb } from './list';
import type { ResourcesRuntime } from './runtime';
import type { MediaItem } from './types';

const renderTextPreview = (runtime: ResourcesRuntime, item: MediaItem): HTMLElement => {
  const { text: textEndpoint } = runtime.endpoints;
  const box = document.createElement('pre');
  box.className = 'resources-drawer__text';
  box.textContent = '正在读取文本…';
  box.setAttribute('aria-label', `${item.fileName} 文本预览`);
  const loadPreview = async () => {
    try {
      const response = await runtime.deps.fetch(`${textEndpoint}?path=${encodeURIComponent(item.path)}`);
      const payload = getPayload(await response.json());
      if (!response.ok || payload?.ok !== true) {
        throw new Error(readPayloadError(payload, '文本读取失败'));
      }
      const result = payload && payload.result && typeof payload.result === 'object'
        ? payload.result as Record<string, unknown>
        : {};
      const text = String(result.text ?? '');
      box.textContent = text.length ? text : '（空文件）';
      if (result.truncated) {
        const note = document.createElement('span');
        note.className = 'resources-drawer__text-note';
        note.textContent = '文件较大，仅显示前 256 KB。';
        box.after(note);
      }
    } catch (error) {
      box.textContent = error instanceof Error ? error.message : '文本读取失败';
    }
  };
  void loadPreview();
  return box;
};

const canExportItem = (item: MediaItem): boolean => Boolean(item.entryId) && item.entryExists;

const syncExportAvailability = (detailDialog: HTMLDialogElement, item: MediaItem): void => {
  const button = detailDialog.querySelector<HTMLButtonElement>('[data-resources-detail-export]');
  if (!button) return;
  const enabled = canExportItem(item);
  button.disabled = !enabled;
  button.setAttribute('aria-disabled', String(!enabled));
  button.title = enabled ? '' : '未归属条目没有可导出的条目目录';
};

const openResourceDetail = (runtime: ResourcesRuntime, item: MediaItem): void => {
  const { detailDialog } = runtime.elements;
  detailDialog.dataset.path = item.path;
  syncExportAvailability(detailDialog, item);
  const kindEl = detailDialog.querySelector<HTMLElement>('[data-resources-detail-kind]');
  if (kindEl) kindEl.textContent = item.kind === 'image' ? '图片' : '附件';
  const titleEl = detailDialog.querySelector<HTMLElement>('[data-resources-detail-title]');
  if (titleEl) titleEl.textContent = item.fileName;
  const preview = detailDialog.querySelector<HTMLElement>('[data-resources-detail-preview]');
  if (preview) {
    const textPreview = item.kind === 'file' && TEXT_PREVIEW_EXTENSIONS.has(getMediaFileExtension(item.fileName));
    preview.replaceChildren(textPreview
      ? renderTextPreview(runtime, item)
      : createResourceThumb(item, 'resources-drawer__preview-inner'));
  }
  const meta = detailDialog.querySelector<HTMLElement>('[data-resources-detail-meta]');
  if (meta) {
    meta.replaceChildren();
    const scopeLabel = item.hasVersionGroup
      ? `${getCollectionLabel(item.collection)} / ${item.versionGroupLabel} / ${item.versionLabel}`
      : `${getCollectionLabel(item.collection)} / ${item.entryLabel}`;
    const rows: Array<[string, string]> = [
      ['所属', scopeLabel],
      ['路径', item.path],
      ['类型', item.mimeType ?? '未知类型'],
      ['大小', formatSize(item.size)],
      ['修改时间', formatTime(item.mtimeMs)],
      ['引用', item.referenceStatus === 'referenced' ? `${item.referenceCount} 处` : REFERENCE_LABELS[item.referenceStatus]]
    ];
    for (const [label, value] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      meta.append(dt, dd);
    }
  }
  runtime.openDialog(detailDialog);
};

const copyText = async (runtime: ResourcesRuntime, value: string, message: string): Promise<void> => {
  try {
    const clipboard = runtime.deps.window.navigator?.clipboard;
    if (!clipboard) throw new Error('clipboard unavailable');
    await clipboard.writeText(value);
    runtime.setStatus(message, 'ok');
  } catch {
    runtime.setStatus('复制失败，请手动选择路径', 'error');
  }
};

const runDetailBatch = async (
  runtime: ResourcesRuntime,
  action: 'rename' | 'move' | 'delete',
  payloadItem: Record<string, unknown>,
  failureText: string
): Promise<void> => {
  const { batch: batchEndpoint } = runtime.endpoints;
  const { detailDialog } = runtime.elements;
  try {
    const response = await runtime.deps.fetch(batchEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, items: [payloadItem] })
    });
    const payload = getPayload(await response.json());
    if (!response.ok || !payload || payload.ok !== true) {
      runtime.setStatus(readPayloadError(payload, failureText), 'error');
      return;
    }
    detailDialog.close();
    await runtime.load();
    runtime.setStatus(
      action === 'rename' ? '重命名完成' : action === 'move' ? '移动完成' : '删除完成',
      'ok'
    );
  } catch (error) {
    runtime.setStatus(error instanceof Error ? error.message : failureText, 'error');
  }
};

/** 详情弹窗的复制/导出/改名/移动/删除动作。 */
export const bindResourceDetailActions = (runtime: ResourcesRuntime): (() => void) => {
  const { detailDialog } = runtime.elements;
  const exportEndpoint = runtime.endpoints.export;
  const getItem = (): MediaItem | null => selectCurrentDetailItem(detailDialog, runtime.model.lastResult);

  const detailClose = runtime.root.querySelector<HTMLElement>('[data-resources-detail-close]');
  const onClose = () => detailDialog.close();
  detailClose?.addEventListener('click', onClose);
  const onBackdropClick = (event: MouseEvent) => {
    if (event.target === detailDialog) detailDialog.close();
  };
  detailDialog.addEventListener('click', onBackdropClick);

  const onCopyPath = () => {
    const item = getItem();
    if (item) void copyText(runtime, item.path, '路径已复制');
  };
  const onCopyMarkdown = () => {
    const item = getItem();
    if (item) void copyText(runtime, getMarkdownReference(item), '引用已复制');
  };
  const onExport = () => {
    const item = getItem();
    if (!item) return;
    if (!canExportItem(item)) {
      runtime.setStatus('未归属条目没有可导出的条目目录', 'error');
      return;
    }
    const params = new URLSearchParams({ collection: item.collection, entryId: item.entryId, format: 'archive' });
    runtime.deps.window.location.href = `${exportEndpoint}?${params.toString()}`;
  };
  const onRename = async () => {
    const item = getItem();
    if (!item) return;
    const current = item.fileName;
    const values = await openResourceModal(runtime, {
      title: '重命名资源',
      description: `完整文件名（扩展名保持不变）：${current}`,
      fields: [{ name: 'name', label: '新文件名', value: current }],
      confirmLabel: '重命名',
      validate: (input) => {
        const error = validateMediaFileName(input.name ?? '', current);
        return error ? { message: error, field: 'name' } : null;
      }
    });
    if (!values) return;
    const next = (values.name ?? '').trim();
    if (next === current) return;
    void runDetailBatch(runtime, 'rename', { path: item.path, name: next }, '重命名失败');
  };
  const onMove = async () => {
    const item = getItem();
    if (!item) return;
    const defaultTarget = item.entryId
      ? `content/${item.collection}/${item.entryId}/${item.kind === 'image' ? 'images' : 'files'}`
      : `content/${item.collection}/`;
    const values = await openResourceModal(runtime, {
      title: '移动资源',
      description: '目标目录必须位于 content/ 或 public/images/ 下。',
      fields: [{ name: 'target', label: '目标目录', value: defaultTarget }],
      confirmLabel: '移动',
      validate: (input) => {
        const error = validateMediaTargetDirectory(input.target ?? '');
        return error ? { message: error, field: 'target' } : null;
      }
    });
    if (!values) return;
    const target = (values.target ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
    void runDetailBatch(runtime, 'move', { path: item.path, to: target }, '移动失败');
  };
  const onDelete = async () => {
    const item = getItem();
    if (!item) return;
    const confirmed = await openResourceConfirm(runtime, {
      title: '删除资源',
      message: `确定删除 ${item.fileName}？此操作不可撤销。`,
      confirmLabel: '删除',
      danger: true,
      details: [item.path]
    });
    if (!confirmed) return;
    void runDetailBatch(runtime, 'delete', { path: item.path }, '删除失败');
  };

  const bindings: Array<[string, () => void]> = [
    ['[data-resources-detail-copy-path]', onCopyPath],
    ['[data-resources-detail-copy-md]', onCopyMarkdown],
    ['[data-resources-detail-export]', onExport],
    ['[data-resources-detail-rename]', onRename],
    ['[data-resources-detail-move]', onMove],
    ['[data-resources-detail-delete]', onDelete]
  ];
  for (const [selector, handler] of bindings) {
    runtime.root.querySelectorAll<HTMLElement>(selector).forEach((button) => {
      button.addEventListener('click', handler);
    });
  }

  return () => {
    detailClose?.removeEventListener('click', onClose);
    detailDialog.removeEventListener('click', onBackdropClick);
  };
};

export { openResourceDetail };
