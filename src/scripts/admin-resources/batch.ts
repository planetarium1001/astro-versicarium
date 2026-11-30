import { getPayload, readPayloadError } from './format';
import { isRecord } from '../../lib/is-record';
import {
  openResourceConfirm,
  openResourceModal,
  validateMediaFileName,
  validateMediaTargetDirectory,
  type ResourceModalValidation
} from './dialogs';
import type { ResourcesRuntime } from './runtime';

type BatchAction = 'rename' | 'move' | 'delete';

const fileNameOf = (path: string): string => path.split('/').pop() ?? path;

const uniqueNameValidation = (
  values: Record<string, string>,
  paths: readonly string[]
): ResourceModalValidation | null => {
  const seen = new Map<string, string>();
  for (const path of paths) {
    const value = values[path] ?? '';
    const error = validateMediaFileName(value, fileNameOf(path));
    if (error) return { message: `${fileNameOf(path)}：${error}`, field: path };
    const normalized = value.trim().toLowerCase();
    const duplicate = seen.get(normalized);
    if (duplicate) return { message: `${fileNameOf(path)} 与 ${duplicate} 重名`, field: path };
    seen.set(normalized, fileNameOf(path));
  }
  return null;
};

/** 交互阶段：把所有 window.prompt/confirm 换成 .admin-modal；取消返回 null。 */
const collectBatchItems = async (
  runtime: ResourcesRuntime,
  action: BatchAction,
  paths: string[]
): Promise<Array<Record<string, unknown>> | null> => {
  if (action === 'rename') {
    if (paths.length === 1) {
      const path = paths[0] ?? '';
      const current = fileNameOf(path);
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
      if (!values) return null;
      return [{ path, name: (values.name ?? '').trim() }];
    }
    const values = await openResourceModal(runtime, {
      title: `批量重命名（${paths.length} 个文件）`,
      description: '逐个填写完整文件名，扩展名保持不变；与详情重命名语义一致。',
      fields: paths.map((path) => ({ name: path, label: fileNameOf(path), value: fileNameOf(path) })),
      confirmLabel: '重命名',
      validate: (input) => uniqueNameValidation(input, paths)
    });
    if (!values) return null;
    return paths.map((path) => ({ path, name: (values[path] ?? '').trim() }));
  }

  if (action === 'move') {
    const { collection } = runtime.model.state;
    const values = await openResourceModal(runtime, {
      title: paths.length === 1 ? '移动资源' : `批量移动（${paths.length} 个文件）`,
      description: '目标目录必须位于 content/ 或 public/images/ 下。',
      fields: [{
        name: 'target',
        label: '目标目录',
        value: collection ? `content/${collection}/` : '',
        placeholder: 'content/projects/example/images'
      }],
      confirmLabel: '移动',
      validate: (input) => {
        const error = validateMediaTargetDirectory(input.target ?? '');
        return error ? { message: error, field: 'target' } : null;
      }
    });
    if (!values) return null;
    const target = (values.target ?? '').trim();
    const normalized = target.replace(/\\/g, '/').replace(/\/+$/, '');
    return paths.map((path) => ({ path, to: normalized }));
  }

  const names = paths.map((path) => fileNameOf(path));
  const details = names.length <= 8
    ? names
    : [...names.slice(0, 8), `…还有 ${names.length - 8} 个文件`];
  const confirmed = await openResourceConfirm(runtime, {
    title: paths.length === 1 ? '删除资源' : `删除 ${paths.length} 个文件`,
    message: paths.length === 1
      ? `确定删除 ${names[0] ?? ''}？此操作不可撤销。`
      : `确定删除 ${paths.length} 个文件？此操作不可撤销。`,
    confirmLabel: '删除',
    danger: true,
    details
  });
  if (!confirmed) return null;
  return paths.map((path) => ({ path }));
};

export const runResourceBatch = async (
  runtime: ResourcesRuntime,
  action: BatchAction
): Promise<void> => {
  const paths = [...runtime.model.selectedPaths];
  if (paths.length === 0) return;
  const items = await collectBatchItems(runtime, action, paths);
  if (!items) return;

  runtime.setStatus('正在处理批量操作…', 'loading');
  try {
    const response = await runtime.deps.fetch(runtime.endpoints.batch, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, items })
    });
    const payload = getPayload(await response.json());
    const result = payload && isRecord(payload.result) ? payload.result : null;
    if (!response.ok || !payload || payload.ok !== true || !result) {
      throw new Error(readPayloadError(payload, '批量操作失败'));
    }
    const failed = Array.isArray(result.results)
      ? result.results.filter((item) => isRecord(item) && item.ok === false)
      : [];
    runtime.model.selectedPaths.clear();
    await runtime.load();
    if (failed.length > 0) {
      const firstFailure = failed[0] as Record<string, unknown>;
      runtime.setStatus(`${failed.length} 个文件失败：${String(firstFailure.error ?? '未知错误')}`, 'error');
    } else {
      runtime.setStatus(`已完成 ${paths.length} 个文件的批量操作`, 'ok');
    }
  } catch (error) {
    runtime.setStatus(error instanceof Error ? error.message : '批量操作失败', 'error');
  }
};

export const bindResourceBatchActions = (runtime: ResourcesRuntime): void => {
  runtime.root.querySelectorAll<HTMLElement>('[data-resources-batch]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.dataset.resourcesBatch;
      if (action === 'rename' || action === 'move' || action === 'delete') {
        void runResourceBatch(runtime, action);
      }
    });
  });
};

export type { BatchAction };
