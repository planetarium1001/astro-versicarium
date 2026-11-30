import { lockScrollFor, unlockScrollFor } from '../modal-scroll-lock';
import { getPayload, readPayloadError, SHARED_ENTRY_ID, SHARED_LABEL, getCollectionLabel } from './format';
import type { ResourcesRuntime } from './runtime';

/** 后台弹窗统一入口：打开时锁住页面，关闭事件里解锁。 */
export const openAdminDialog = (dialog: HTMLDialogElement): void => {
  if (dialog.open) return;
  dialog.showModal();
  lockScrollFor(dialog);
};

const uploadResource = async (runtime: ResourcesRuntime): Promise<void> => {
  const { uploadDialog, uploadForm } = runtime.elements;
  const { fileUpload, imageUpload } = runtime.endpoints;
  const { state } = runtime.model;
  const data = new FormData(uploadForm);
  const kind = data.get('kind') === 'file' ? 'file' : 'image';
  const file = data.get('file');
  if (!state.collection || !state.entry) {
    runtime.setStatus('请先选择版本或条目', 'error');
    return;
  }
  if (!(file instanceof File) || file.size === 0) {
    runtime.setStatus('请选择文件', 'error');
    return;
  }
  const formData = new FormData();
  formData.set('collection', state.collection);
  formData.set('entryId', state.entry);
  formData.set(kind === 'image' ? 'image' : 'file', file);
  runtime.setStatus('正在上传…', 'loading');
  try {
    const endpoint = kind === 'image' ? imageUpload : fileUpload;
    const response = await runtime.deps.fetch(endpoint, { method: 'POST', body: formData });
    const payload = getPayload(await response.json());
    if (!response.ok || !payload || payload.ok !== true) {
      throw new Error(readPayloadError(payload, '上传失败'));
    }
    uploadDialog.close();
    uploadForm.reset();
    await runtime.load();
    runtime.setStatus('上传完成', 'ok');
  } catch (error) {
    runtime.setStatus(error instanceof Error ? error.message : '上传失败', 'error');
  }
};

const importResources = async (runtime: ResourcesRuntime): Promise<void> => {
  const { importDialog, importForm } = runtime.elements;
  const file = new FormData(importForm).get('file');
  if (!(file instanceof File) || file.size === 0) {
    runtime.setStatus('请选择 ZIP 文件', 'error');
    return;
  }
  const formData = new FormData();
  formData.set('file', file);
  runtime.setStatus('正在导入…', 'loading');
  try {
    const response = await runtime.deps.fetch(runtime.endpoints.import, { method: 'POST', body: formData });
    const payload = getPayload(await response.json());
    if (!response.ok || !payload || payload.ok !== true) {
      throw new Error(readPayloadError(payload, '导入失败'));
    }
    importDialog.close();
    importForm.reset();
    await runtime.load();
    runtime.setStatus('导入完成', 'ok');
  } catch (error) {
    runtime.setStatus(error instanceof Error ? error.message : '导入失败', 'error');
  }
};

export const bindResourceUploadActions = (runtime: ResourcesRuntime): void => {
  const { uploadDialog, uploadForm, uploadTarget, importDialog, importForm } = runtime.elements;
  const root = runtime.root;
  const { state } = runtime.model;

  root.querySelectorAll<HTMLElement>('[data-resources-upload-open]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!state.collection || !state.entry) {
        runtime.setStatus('请先从左侧选择一个版本或条目，再上传资源', 'error');
        return;
      }
      const entryLabel = state.entry === SHARED_ENTRY_ID ? SHARED_LABEL : state.entry;
      uploadTarget.textContent = `上传到 ${getCollectionLabel(state.collection)} / ${entryLabel}`;
      openAdminDialog(uploadDialog);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-resources-import-open]').forEach((button) => {
    button.addEventListener('click', () => openAdminDialog(importDialog));
  });
  root.querySelectorAll<HTMLElement>('[data-resources-close]').forEach((button) => {
    button.addEventListener('click', () => button.closest('dialog')?.close());
  });
  root.querySelectorAll<HTMLDialogElement>('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    // 所有关闭路径（按钮、遮罩、Esc、脚本）都会触发 close，统一在这里解锁。
    dialog.addEventListener('close', () => unlockScrollFor(dialog));
  });

  uploadForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void uploadResource(runtime);
  });
  importForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void importResources(runtime);
  });
};
