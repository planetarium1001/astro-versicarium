import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  clearFrontmatterDialogStatus,
  createFrontmatterDialogStatus,
  IDLE_FRONTMATTER_DIALOG_STATUS,
  setFrontmatterDialogStatus,
  type FrontmatterDialogStatusState
} from '../src/components/admin/editor/shared/frontmatter-panel-state';

const readSource = async (file: string): Promise<string> =>
  readFile(path.join(process.cwd(), file), 'utf8');

const LIST_ACTIONS = 'src/components/admin/editor/list-actions/ContentListActions.svelte';
const INFO_DIALOG = 'src/components/admin/editor/frontmatter/ArticleInfoDialog.svelte';

const extractBlock = (source: string, anchor: string, endAnchor: string): string => {
  const start = source.indexOf(anchor);
  if (start === -1) throw new Error(`未找到锚点：${anchor}`);
  const end = source.indexOf(endAnchor, start + anchor.length);
  if (end === -1) throw new Error(`未找到结束锚点：${endAnchor}`);
  return source.slice(start, end);
};

/** 列表页弹窗里状态行的四个关键函数 / 片段，测试直接读它们而不是只找字面量。 */
const readListActionParts = async () => {
  const source = await readSource(LIST_ACTIONS);
  const successStart = source.indexOf('revision = entryPayload.revision;');
  expect(successStart).toBeGreaterThan(-1);

  return {
    source,
    clearStatusBody: extractBlock(source, 'const clearStatus = () => {', 'const setStatus = ('),
    setStatusBody: extractBlock(source, 'const setStatus = (', 'const buildEntryEndpoint = '),
    openEditorBody: extractBlock(source, 'const openEditor = async (', 'const saveEditor = async ('),
    // 成功分支：加载成功后到 catch 之间（含 tick 与 clearStatus 的先后顺序）。
    loadSuccessBody: source.slice(
      successStart,
      source.indexOf('} catch {', successStart)
    ),
    closeDialogBody: extractBlock(source, 'const closeDialog = () => {', 'const openCreateDialog = async ('),
    closeInfoTruncatedBody: extractBlock(source, 'const closeInfoTruncated = () => {', 'const resetToBaseline = () =>'),
    dialogUsage: source.slice(
      source.indexOf('<ArticleInfoDialog'),
      source.indexOf('{/if}', source.indexOf('<ArticleInfoDialog'))
    )
  };
};

describe('列表页信息弹窗的状态行（缺陷 1：残留「正在加载」）', () => {
  const STATUS_STATES: readonly FrontmatterDialogStatusState[] = [
    'idle',
    'loading',
    'ready',
    'ok',
    'warn',
    'error'
  ];

  it('setStatus 同时写文案与状态，clearStatus 把两者一起归位', async () => {
    const parts = await readListActionParts();

    // 背景状态条与弹窗状态行必须同源：只 dispatch 事件那条路径就是缺陷本身。
    expect(parts.clearStatusBody).toContain("dispatchAdminContentStatus('idle', '')");
    expect(parts.clearStatusBody).toContain('dialogStatus = clearFrontmatterDialogStatus()');

    expect(parts.setStatusBody).toContain('dispatchAdminContentStatus(state, text, options)');
    expect(parts.setStatusBody).toContain('dialogStatus = setFrontmatterDialogStatus(state, text)');

    // 旧实现的残留字段不许回来。
    expect(parts.source).not.toContain('dialogStatusText');
  });

  it('加载成功分支：先灌值 + tick，再结束 loading 并清状态行', async () => {
    const parts = await readListActionParts();
    const { loadSuccessBody } = parts;

    const valuesIndex = loadSuccessBody.indexOf('frontmatter = cloneInfoFrontmatter(entryPayload.values);');
    const tickIndex = loadSuccessBody.indexOf('await tick();');
    const loadedIndex = loadSuccessBody.indexOf('loadingEntry = false;');
    const clearIndex = loadSuccessBody.indexOf('clearStatus();');

    expect(valuesIndex).toBeGreaterThan(-1);
    // 顺序 = 真实弹窗时序：值先落地 → 结束 loading（侧栏按已加载的值挂载）→ tick → 清状态行。
    expect(valuesIndex).toBeLessThan(loadedIndex);
    expect(loadedIndex).toBeLessThan(tickIndex);
    expect(tickIndex).toBeLessThan(clearIndex);
    expect(parts.openEditorBody.indexOf('getInfoPayload(')).toBeLessThan(
      parts.openEditorBody.indexOf('loadingEntry = false;')
    );
  });

  it('关闭弹窗与复位分支也清掉状态行（换条目不会带出上一条的文案）', async () => {
    const parts = await readListActionParts();

    expect(parts.closeInfoTruncatedBody).toContain('dialogStatus = clearFrontmatterDialogStatus()');
    // closeDialog 先关开关再复位；加载中关闭还会作废请求并清状态。
    const closeBodyWithoutComments = parts.closeDialogBody.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '');
    expect(closeBodyWithoutComments).toContain('open = false;');
    expect(closeBodyWithoutComments).toContain('closeInfoTruncated();');
    expect(closeBodyWithoutComments).toContain('clearStatus();');
  });

  it('弹窗拿同源状态而非按 errors 猜：statusState / statusText 都读 dialogStatus', async () => {
    const parts = await readListActionParts();
    const { dialogUsage } = parts;

    expect(dialogUsage).toContain('statusState={dialogStatus.state}');
    expect(dialogUsage).toContain("statusText={open ? dialogStatus.text : ''}");
    // 丢掉 loading 态的旧写法（errors 非空才是 error，其余都当 idle）不许回来。
    expect(dialogUsage).not.toContain("errors.length > 0 ? 'error' : 'idle'");
    expect(parts.source).toContain('let dialogStatus = $state<FrontmatterDialogStatus>(createFrontmatterDialogStatus());');
  });

  it('清空后的状态行一定是「无文案」：idle 不会渲染出「正在加载」', () => {
    const loading = setFrontmatterDialogStatus('loading', '正在加载');
    expect(loading).toEqual({ state: 'loading', text: '正在加载' });

    const cleared = clearFrontmatterDialogStatus();
    expect(cleared).toEqual(IDLE_FRONTMATTER_DIALOG_STATUS);
    expect(cleared).toEqual({ state: 'idle', text: '' });
    // 弹窗渲染条件是 `{#if statusText}`：空文案 = 不渲染那一行。
    expect(cleared.text).toBe('');
    expect(cleared.state).not.toBe('loading');
  });

  it('新弹窗起手就是空状态，不继承上一个实例', () => {
    expect(createFrontmatterDialogStatus()).toEqual({ state: 'idle', text: '' });
    expect(createFrontmatterDialogStatus({ state: 'error', text: '保存失败' }))
      .toEqual({ state: 'error', text: '保存失败' });
  });

  it('状态词表与 StatusState 一致（防两处漂移）', () => {
    for (const state of STATUS_STATES) {
      expect(setFrontmatterDialogStatus(state, 'x').state).toBe(state);
    }
    expect(STATUS_STATES).toHaveLength(6);
  });
});

describe('ArticleInfoDialog 的 loading / 状态行渲染', () => {
  it('加载中只渲染 loading 块，状态行在「已加载」分支里', async () => {
    const dialog = await readSource(INFO_DIALOG);
    const loadingStart = dialog.indexOf('{#if loading}');
    const elseStart = dialog.indexOf('{:else}', loadingStart);
    const feedbackStart = dialog.indexOf('data-dialog-feedback');

    expect(loadingStart).toBeGreaterThan(-1);
    expect(elseStart).toBeGreaterThan(loadingStart);
    expect(feedbackStart).toBeGreaterThan(elseStart);
    // loading 块是唯一的加载文案出口，且带 role=status。
    expect(dialog.slice(loadingStart, elseStart)).toContain('role="status"');
    expect(dialog.slice(loadingStart, elseStart)).toContain('loadingText');
    // 状态行读的是调用方传进来的 statusText，不会自己拼「正在加载」。
    const statusBlock = dialog.slice(feedbackStart, dialog.indexOf('{#if bodyDirtyHint}', feedbackStart));
    expect(statusBlock).toContain('{#if statusText}');
    expect(statusBlock).toContain('data-dialog-status={statusTone}');
    expect(statusBlock).not.toContain('正在加载');
  });

  it('加载失败不会被画成「正在加载」：色调由 statusState 决定，loading 单列', async () => {
    const dialog = await readSource(INFO_DIALOG);
    const toneBlock = extractBlock(dialog, 'const statusTone = $derived(', 'const closeDialog = () => {');

    expect(toneBlock).toContain("statusState === 'error'");
    expect(toneBlock).toContain("statusState === 'warn'");
    expect(toneBlock).toContain("statusState === 'loading'");
    expect(toneBlock).toContain("'error'");
    // 状态行本身不带写死的文案：失败文案来自调用方（setStatus('error', '加载失败')）。
    expect(dialog).not.toContain('>正在加载<');
    expect(dialog).toContain('aria-busy={loading ?');
  });
});
