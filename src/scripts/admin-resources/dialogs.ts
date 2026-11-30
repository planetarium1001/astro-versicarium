import { lockScrollFor, unlockScrollFor } from '../modal-scroll-lock';
import { getPayload, readPayloadError, SHARED_ENTRY_ID, SHARED_LABEL, getCollectionLabel } from './format';
import type { ResourcesRuntime } from './runtime';

/** 后台弹窗统一入口：打开时锁住页面、焦点落到表单首个控件，关闭事件里解锁。 */
export const openAdminDialog = (dialog: HTMLDialogElement): void => {
  if (dialog.open) return;
  dialog.showModal();
  lockScrollFor(dialog);
  const focusTarget = dialog.querySelector<HTMLElement>(
    '.admin-modal__body :is(input, select, textarea)'
  ) ?? dialog.querySelector<HTMLElement>('[data-resources-close], [data-modal-close], .admin-modal__close');
  focusTarget?.focus();
};

/**
 * 资源页统一文案校验：与 `media-batch.ts` 的服务端规则同口径，前端先拦一次，
 * 避免把非法名字发给接口再等 400（详情重命名与批量重命名共用）。
 */
export const validateMediaFileName = (value: string, currentFileName: string): string | null => {
  const name = value.trim();
  if (!name) return '文件名不能为空';
  if (name === '.' || name === '..') return '文件名不能是 . 或 ..';
  if (/[/\\]/.test(name)) return '文件名不能包含路径分隔符';
  if (/[<>:"|?*\u0000-\u001f]/.test(name)) return '文件名不能包含 < > : " | ? * 等字符';
  if (name.startsWith('.')) return '文件名不能以 . 开头';
  const currentDot = currentFileName.lastIndexOf('.');
  const nextDot = name.lastIndexOf('.');
  const currentExtension = currentDot > 0 ? currentFileName.slice(currentDot) : '';
  const nextExtension = nextDot > 0 ? name.slice(nextDot) : '';
  if (currentExtension.toLowerCase() !== nextExtension.toLowerCase()) {
    return `扩展名必须保持不变（${currentExtension || '无扩展名'}）`;
  }
  if (name === currentFileName) return '新文件名与原文件名相同';
  return null;
};

export const validateMediaTargetDirectory = (value: string): string | null => {
  const directory = sanitizeTargetDirectory(value);
  if (!directory) return '目标目录不能为空';
  if (!/^(?:content|public\/images)(?:\/|$)/.test(directory)) {
    return '目标目录必须位于 content/ 或 public/images/ 下';
  }
  const segments = directory.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    return '目标目录不能包含 . 或 ..';
  }
  if (directory === 'content' || directory === 'public/images') return '请选择更具体的目标目录';
  return null;
};

export const sanitizeTargetDirectory = (value: string): string =>
  value.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');

/* ---------------- 动态弹窗（重命名 / 移动 / 删除确认） ---------------- */

export type ResourceModalField = {
  /** 表单键；批量重命名时直接用文件 path 做键，保证唯一。 */
  name: string;
  label: string;
  value: string;
  placeholder?: string;
};

export type ResourceModalValidation = { message: string; field?: string };

export type ResourceModalOptions = {
  title: string;
  description?: string;
  fields: readonly ResourceModalField[];
  confirmLabel: string;
  danger?: boolean;
  validate: (values: Record<string, string>) => ResourceModalValidation | string | null;
};

export type ResourceConfirmOptions = {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  details?: readonly string[];
};

let modalSequence = 0;

const createErrorElement = (): HTMLElement => {
  const error = document.createElement('p');
  error.className = 'admin-status admin-status--inline';
  error.dataset.state = 'error';
  error.dataset.modalError = '';
  error.setAttribute('role', 'alert');
  error.hidden = true;
  return error;
};

const findOrCreateError = (dialog: HTMLDialogElement): HTMLElement => {
  const existing = dialog.querySelector<HTMLElement>('[data-modal-error]');
  if (existing) return existing;
  const error = createErrorElement();
  const body = dialog.querySelector<HTMLElement>('.admin-modal__body');
  body?.prepend(error);
  return error;
};

const setDialogError = (dialog: HTMLDialogElement, message: string | null): void => {
  const error = findOrCreateError(dialog);
  error.textContent = message ?? '';
  error.hidden = !message;
  dialog.querySelectorAll<HTMLInputElement>('.admin-field__control').forEach((input) => {
    input.removeAttribute('aria-invalid');
  });
};

/** 清掉上传/导入/确认弹窗里的内联错误与 pending 态。 */
export const resetDialogFeedback = (dialog: HTMLDialogElement): void => {
  const error = dialog.querySelector<HTMLElement>('[data-modal-error]');
  if (error) {
    error.textContent = '';
    error.hidden = true;
  }
  dialog.querySelectorAll<HTMLInputElement>('.admin-field__control').forEach((input) => {
    input.removeAttribute('aria-invalid');
  });
  dialog.querySelectorAll<HTMLButtonElement>('button[type="submit"]').forEach((button) => {
    button.disabled = false;
  });
};

/**
 * 在 `runtime.root` 里创建统一弹窗壳：head + body + actions，复用 `.admin-modal` 原语。
 * 返回 submit 按钮，便于调用方在 pending 时禁用。
 */
type ShellOptions = {
  title: string;
  description?: string | undefined;
  confirmLabel: string;
  danger?: boolean | undefined;
};

const createShell = (
  options: ShellOptions
): { dialog: HTMLDialogElement; body: HTMLElement; submit: HTMLButtonElement } => {
  const titleId = `resources-modal-title-${(modalSequence += 1)}`;
  const dialog = document.createElement('dialog');
  dialog.className = 'admin-modal resources-modal';
  dialog.setAttribute('aria-labelledby', titleId);

  const form = document.createElement('form');
  form.method = 'dialog';
  form.className = 'admin-modal__panel';
  form.noValidate = true;

  const head = document.createElement('header');
  head.className = 'admin-modal__head';
  const headCopy = document.createElement('div');
  const title = document.createElement('h2');
  title.className = 'admin-modal__title';
  title.id = titleId;
  title.textContent = options.title;
  headCopy.append(title);
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'admin-modal__close';
  closeButton.dataset.modalClose = '';
  closeButton.setAttribute('aria-label', '关闭');
  closeButton.textContent = '×';
  head.append(headCopy, closeButton);

  const body = document.createElement('div');
  body.className = 'admin-modal__body';
  if (options.description) {
    const hint = document.createElement('p');
    hint.className = 'resources-modal__hint';
    hint.textContent = options.description;
    body.append(hint);
  }
  body.append(createErrorElement());

  const footer = document.createElement('footer');
  footer.className = 'admin-modal__actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'admin-btn admin-btn--tool admin-btn--compact';
  cancel.dataset.modalClose = '';
  cancel.textContent = '取消';
  const submit = document.createElement('button');
  submit.type = 'submit';
  const toneClass = options.danger ? 'admin-btn--danger' : 'admin-btn--primary';
  submit.className = `admin-btn ${toneClass} admin-btn--compact`;
  submit.textContent = options.confirmLabel ?? '确定';
  footer.append(cancel, submit);

  form.append(head, body, footer);
  dialog.append(form);
  return { dialog, body, submit };
};

const openCreatedDialog = (runtime: ResourcesRuntime, dialog: HTMLDialogElement): void => {
  runtime.root.append(dialog);
  openAdminDialog(dialog);
  const focusTarget = dialog.querySelector<HTMLElement>('input') ?? dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
  focusTarget?.focus();
};

/**
 * 统一表单弹窗：返回提交后的键值对；取消 / Esc / 遮罩返回 null。
 * 校验失败只更新弹窗内错误，不发请求、不关闭。
 */
export const openResourceModal = (
  runtime: ResourcesRuntime,
  options: ResourceModalOptions
): Promise<Record<string, string> | null> => new Promise((resolve) => {
  const { dialog, body } = createShell(options);
  const fields = document.createElement('div');
  const inputs = new Map<string, HTMLInputElement>();
  for (const field of options.fields) {
    const label = document.createElement('label');
    label.className = 'admin-field';
    const text = document.createElement('span');
    text.className = 'admin-field__label';
    text.textContent = field.label;
    const input = document.createElement('input');
    input.className = 'admin-field__control';
    input.name = field.name;
    input.value = field.value;
    input.autocomplete = 'off';
    input.spellcheck = false;
    if (field.placeholder) input.placeholder = field.placeholder;
    inputs.set(field.name, input);
    label.append(text, input);
    fields.append(label);
  }
  body.append(fields);

  let settled = false;
  let result: Record<string, string> | null = null;
  const finish = (value: Record<string, string> | null): void => {
    if (settled) return;
    settled = true;
    result = value;
    if (dialog.open) dialog.close();
    else {
      unlockScrollFor(dialog);
      dialog.remove();
      resolve(result);
    }
  };

  dialog.addEventListener('close', () => {
    unlockScrollFor(dialog);
    dialog.remove();
    resolve(settled ? result : null);
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) finish(null);
  });
  dialog.querySelectorAll<HTMLElement>('[data-modal-close]').forEach((button) => {
    button.addEventListener('click', () => finish(null));
  });
  dialog.querySelector('form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const values: Record<string, string> = {};
    for (const [name, input] of inputs) values[name] = input.value;
    const validation = options.validate(values);
    if (validation) {
      const message = typeof validation === 'string' ? validation : validation.message;
      const fieldName = typeof validation === 'string' ? undefined : validation.field;
      setDialogError(dialog, message);
      const target = fieldName ? inputs.get(fieldName) : inputs.values().next().value;
      target?.setAttribute('aria-invalid', 'true');
      target?.focus();
      return;
    }
    setDialogError(dialog, null);
    finish(values);
  });

  openCreatedDialog(runtime, dialog);
});

/**
 * 统一确认弹窗（删除等不可撤销操作）：返回 true / false。
 * `details` 用文件名列表把「删的是谁」写清楚，替换原来的 window.confirm。
 */
export const openResourceConfirm = (
  runtime: ResourcesRuntime,
  options: ResourceConfirmOptions
): Promise<boolean> => new Promise((resolve) => {
  const { dialog, body } = createShell({
    title: options.title,
    description: options.message,
    confirmLabel: options.confirmLabel ?? '确定',
    danger: options.danger
  });
  if (options.details && options.details.length > 0) {
    const list = document.createElement('ul');
    list.className = 'resources-modal__confirm-list';
    for (const detail of options.details) {
      const item = document.createElement('li');
      item.textContent = detail;
      list.append(item);
    }
    body.append(list);
  }

  let settled = false;
  let confirmed = false;
  const finish = (value: boolean): void => {
    if (settled) return;
    settled = true;
    confirmed = value;
    if (dialog.open) dialog.close();
    else {
      unlockScrollFor(dialog);
      dialog.remove();
      resolve(confirmed);
    }
  };

  dialog.addEventListener('close', () => {
    unlockScrollFor(dialog);
    dialog.remove();
    resolve(settled ? confirmed : false);
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) finish(false);
  });
  dialog.querySelectorAll<HTMLElement>('[data-modal-close]').forEach((button) => {
    button.addEventListener('click', () => finish(false));
  });
  dialog.querySelector('form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    finish(true);
  });

  openCreatedDialog(runtime, dialog);
});

/* ---------------- 上传 / 导入 ---------------- */

const setPending = (dialog: HTMLDialogElement, pending: boolean): void => {
  dialog.querySelectorAll<HTMLButtonElement>('button[type="submit"]').forEach((button) => {
    button.disabled = pending;
  });
};

const uploadResource = async (runtime: ResourcesRuntime): Promise<void> => {
  const { uploadDialog, uploadForm } = runtime.elements;
  const { fileUpload, imageUpload } = runtime.endpoints;
  // 0.2.3 回归修复：状态必须在事件发生时读取（bind 时快照在导航后是旧值）。
  const state = runtime.model.state;
  resetDialogFeedback(uploadDialog);
  if (!state.collection || !state.entry) {
    setDialogError(uploadDialog, '请先从左侧选择一个版本或条目，再上传资源');
    runtime.setStatus('请先选择版本或条目', 'error');
    return;
  }
  const data = new FormData(uploadForm);
  const kind = data.get('kind') === 'file' ? 'file' : 'image';
  const file = data.get('file');
  if (!(file instanceof File) || file.size === 0) {
    setDialogError(uploadDialog, '请选择要上传的文件');
    runtime.setStatus('请选择文件', 'error');
    return;
  }
  const formData = new FormData();
  formData.set('collection', state.collection);
  formData.set('entryId', state.entry);
  formData.set(kind === 'image' ? 'image' : 'file', file);
  runtime.setStatus('正在上传…', 'loading');
  setPending(uploadDialog, true);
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
    const message = error instanceof Error ? error.message : '上传失败';
    setDialogError(uploadDialog, message);
    runtime.setStatus(message, 'error');
  } finally {
    setPending(uploadDialog, false);
  }
};

const importResources = async (runtime: ResourcesRuntime): Promise<void> => {
  const { importDialog, importForm } = runtime.elements;
  resetDialogFeedback(importDialog);
  const file = new FormData(importForm).get('file');
  if (!(file instanceof File) || file.size === 0) {
    setDialogError(importDialog, '请选择要导入的 ZIP 文件');
    runtime.setStatus('请选择 ZIP 文件', 'error');
    return;
  }
  const formData = new FormData();
  formData.set('file', file);
  runtime.setStatus('正在导入…', 'loading');
  setPending(importDialog, true);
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
    const message = error instanceof Error ? error.message : '导入失败';
    setDialogError(importDialog, message);
    runtime.setStatus(message, 'error');
  } finally {
    setPending(importDialog, false);
  }
};

export const bindResourceUploadActions = (runtime: ResourcesRuntime): (() => void) => {
  const { uploadDialog, uploadForm, uploadTarget, importDialog, importForm } = runtime.elements;
  const root = runtime.root;
  const cleanups: Array<() => void> = [];
  const listen = (
    element: Element | null,
    type: string,
    handler: (event: Event) => void
  ): void => {
    if (!element) return;
    element.addEventListener(type, handler);
    cleanups.push(() => element.removeEventListener(type, handler));
  };

  root.querySelectorAll<HTMLElement>('[data-resources-upload-open]').forEach((button) => {
    listen(button, 'click', () => {
      // 实时读状态（导航后 model.state 是新对象，不能沿用 bind 时的解构）。
      const state = runtime.model.state;
      if (!state.collection || !state.entry) {
        runtime.setStatus('请先从左侧选择一个版本或条目，再上传资源', 'error');
        return;
      }
      const entryLabel = state.entry === SHARED_ENTRY_ID ? SHARED_LABEL : state.entry;
      uploadTarget.textContent = `上传到 ${getCollectionLabel(state.collection)} / ${entryLabel}`;
      resetDialogFeedback(uploadDialog);
      openAdminDialog(uploadDialog);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-resources-import-open]').forEach((button) => {
    listen(button, 'click', () => {
      resetDialogFeedback(importDialog);
      openAdminDialog(importDialog);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-resources-close]').forEach((button) => {
    listen(button, 'click', () => button.closest('dialog')?.close());
  });
  root.querySelectorAll<HTMLDialogElement>('dialog').forEach((dialog) => {
    listen(dialog, 'click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    // 所有关闭路径（按钮、遮罩、Esc、脚本）都会触发 close，统一在这里解锁 + 重置表单。
    listen(dialog, 'close', () => {
      unlockScrollFor(dialog);
      resetDialogFeedback(dialog);
      if (dialog === uploadDialog) uploadForm.reset();
      if (dialog === importDialog) importForm.reset();
    });
  });

  listen(uploadForm, 'submit', (event) => {
    event.preventDefault();
    void uploadResource(runtime);
  });
  listen(importForm, 'submit', (event) => {
    event.preventDefault();
    void importResources(runtime);
  });

  return () => {
    for (const cleanup of cleanups) cleanup();
  };
};
