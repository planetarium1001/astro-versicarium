import { getPayload, readPayloadError } from './format';
import { isRecord } from '../../lib/is-record';
import type { ResourcesRuntime } from './runtime';

type BatchAction = 'rename' | 'move' | 'delete';

const buildBatchItems = (
  runtime: ResourcesRuntime,
  action: BatchAction,
  paths: string[]
): Array<Record<string, unknown>> | null => {
  const defaultItems = paths.map((path) => ({ path }));
  if (action === 'rename') {
    const prefix = runtime.deps.prompt('输入新文件名前缀（结果：前缀-原文件名，扩展名不变）');
    const normalized = (prefix ?? '').trim();
    if (!normalized) return null;
    if (!runtime.deps.confirm(`确定重命名 ${paths.length} 个文件？`)) return null;
    return paths.map((path) => ({ path, name: `${normalized}-${path.split('/').pop() ?? ''}` }));
  }
  if (action === 'move') {
    const target = runtime.deps.prompt(
      '输入目标目录（必须位于 content/ 或 public/images/）',
      `content/${runtime.model.state.collection}/`
    );
    const normalized = (target ?? '').trim().replace(/\/+$/, '');
    if (!normalized) return null;
    if (!/^(?:content|public\/images)(?:\/|$)/.test(normalized)) {
      runtime.setStatus('目标目录必须位于 content/ 或 public/images/ 下', 'error');
      return null;
    }
    if (!runtime.deps.confirm(`确定移动 ${paths.length} 个文件到 ${normalized}？`)) return null;
    return paths.map((path) => ({ path, to: normalized }));
  }
  if (!runtime.deps.confirm(`确定删除 ${paths.length} 个文件？此操作不可撤销。`)) return null;
  return defaultItems;
};

export const runResourceBatch = async (
  runtime: ResourcesRuntime,
  action: BatchAction
): Promise<void> => {
  const paths = [...runtime.model.selectedPaths];
  if (paths.length === 0) return;
  const items = buildBatchItems(runtime, action, paths);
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
