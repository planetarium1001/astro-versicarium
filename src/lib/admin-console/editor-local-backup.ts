/**
 * 本机备份：未保存内容 1 秒内写进 `localStorage`，24 小时后过期。
 *
 * 为什么不是「自动保存到磁盘」：写 `content/**` 会把半截内容变成工作树里可提交的改动，
 * 还要和写锁、多标签 409 抢锁。localStorage 覆盖同一批丢失场景（崩溃 / 误关标签 / 刷新），
 * 且零写入风险。
 *
 * 恢复白名单（硬约束）：备份里**不含** `draft` / `publishedAt`。恢复动作不得改变发布状态，
 * 否则「恢复 + 保存」就能把草稿发上线。
 *
 * 键含 `entryId` 与 tabId 两段：同一标签页刷新后仍能读到自己的备份（tabId 存在 sessionStorage），
 * 不同标签页之间互不覆盖。
 *
 * 纯函数 + 注入 `storage` / `now` / 计时器：node 环境可直接测，不需要 jsdom。
 */

export const EDITOR_LOCAL_BACKUP_VERSION = 1;
export const EDITOR_LOCAL_BACKUP_TTL_MS = 24 * 60 * 60 * 1000;
export const EDITOR_LOCAL_BACKUP_MAX_BYTES = 1024 * 1024;
export const EDITOR_LOCAL_BACKUP_DEBOUNCE_MS = 1000;
export const EDITOR_LOCAL_BACKUP_KEY_PREFIX = 'astro-whono:admin-editor:backup';

/** 备份里存的字段：`draft` / `publishedAt` 永不入内（恢复不改发布状态）。 */
export type EditorLocalBackup = {
  v: typeof EDITOR_LOCAL_BACKUP_VERSION;
  collection: string;
  entryId: string;
  tabId: string;
  /** 写入时的 `currentRevision`，用来提示「基于旧版本」。 */
  revision: string;
  frontmatter: Record<string, unknown>;
  body: string;
  savedAt: number;
};

export type EditorLocalBackupStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type EditorLocalBackupStorageWithKeys = EditorLocalBackupStorage & Pick<Storage, 'key' | 'length'>;

export const getEditorLocalBackupKey = (input: {
  collection: string;
  entryId: string;
  tabId: string;
}): string => `${EDITOR_LOCAL_BACKUP_KEY_PREFIX}:${input.collection}:${input.tabId}:${input.entryId}`;

const ENTRY_KEY_PREFIX = (collection: string): string =>
  `${EDITOR_LOCAL_BACKUP_KEY_PREFIX}:${collection}:`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 只保留可回填的字段：白名单里没有 `draft` / `publishedAt`。 */
export const pickBackupFrontmatter = (
  values: Readonly<Record<string, unknown>>
): Record<string, unknown> => {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (key === 'draft' || key === 'publishedAt') continue;
    copy[key] = value;
  }
  return copy;
};

const parseBackup = (text: string | null): EditorLocalBackup | null => {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return null;
    if (parsed.v !== EDITOR_LOCAL_BACKUP_VERSION) return null;
    if (typeof parsed.collection !== 'string' || typeof parsed.entryId !== 'string') return null;
    if (typeof parsed.tabId !== 'string') return null;
    if (typeof parsed.revision !== 'string') return null;
    if (typeof parsed.body !== 'string') return null;
    if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) return null;
    if (!isRecord(parsed.frontmatter)) return null;
    return {
      v: EDITOR_LOCAL_BACKUP_VERSION,
      collection: parsed.collection,
      entryId: parsed.entryId,
      tabId: parsed.tabId,
      revision: parsed.revision,
      frontmatter: pickBackupFrontmatter(parsed.frontmatter),
      body: parsed.body,
      savedAt: parsed.savedAt
    };
  } catch {
    return null;
  }
};

export type WriteEditorLocalBackupInput = Omit<EditorLocalBackup, 'v' | 'frontmatter'> & {
  frontmatter: Readonly<Record<string, unknown>>;
};

/**
 * 写备份。超过 1MB / 配额不足 / 结构化失败都只降级（返回 false），不阻塞编辑。
 */
export const writeEditorLocalBackup = (
  storage: EditorLocalBackupStorage,
  backup: WriteEditorLocalBackupInput
): boolean => {
  const payload: EditorLocalBackup = {
    ...backup,
    v: EDITOR_LOCAL_BACKUP_VERSION,
    frontmatter: pickBackupFrontmatter(backup.frontmatter)
  };
  const serialized = JSON.stringify(payload);
  if (serialized.length > EDITOR_LOCAL_BACKUP_MAX_BYTES) return false;

  try {
    storage.setItem(
      getEditorLocalBackupKey({
        collection: payload.collection,
        entryId: payload.entryId,
        tabId: payload.tabId
      }),
      serialized
    );
    return true;
  } catch {
    return false;
  }
};

export const isEditorLocalBackupExpired = (
  backup: Pick<EditorLocalBackup, 'savedAt'>,
  now: number
): boolean => now - backup.savedAt > EDITOR_LOCAL_BACKUP_TTL_MS;

export type ReadEditorLocalBackupResult = {
  backup: EditorLocalBackup;
  /** revision 与当前不一致：保存时会先走冲突合并。 */
  stale: boolean;
  /** 读到的不是本标签页写的（跨标签页兜底恢复）。 */
  fromOtherTab: boolean;
};

/**
 * 读某个条目的最新未过期备份。
 *
 * 优先本标签页自己写的；本标签页没有时回退到同一 entryId 的其它标签页备份
 * （崩溃后重开页面时 tabId 会变，用户仍应能找回内容）。
 */
export const readEditorLocalBackup = (
  storage: EditorLocalBackupStorageWithKeys,
  input: { collection: string; entryId: string; tabId: string; revision: string; now: number }
): ReadEditorLocalBackupResult | null => {
  const prefix = ENTRY_KEY_PREFIX(input.collection);
  const candidates: EditorLocalBackup[] = [];
  const length = typeof storage.length === 'number' ? storage.length : 0;

  for (let index = 0; index < length; index += 1) {
    const key = storage.key(index);
    if (!key || !key.startsWith(prefix) || !key.endsWith(`:${input.entryId}`)) continue;
    const backup = parseBackup(storage.getItem(key));
    if (!backup || backup.entryId !== input.entryId || backup.collection !== input.collection) continue;
    if (isEditorLocalBackupExpired(backup, input.now)) {
      storage.removeItem(key);
      continue;
    }
    candidates.push(backup);
  }

  if (candidates.length === 0) return null;

  candidates.sort((left, right) => {
    const sameTab = (candidate: EditorLocalBackup) => (candidate.tabId === input.tabId ? 0 : 1);
    return sameTab(left) - sameTab(right) || right.savedAt - left.savedAt;
  });

  const backup = candidates[0]!;
  return {
    backup,
    stale: backup.revision !== input.revision,
    fromOtherTab: backup.tabId !== input.tabId
  };
};

export const clearEditorLocalBackup = (
  storage: EditorLocalBackupStorageWithKeys,
  input: { collection: string; entryId: string; tabId?: string }
): void => {
  if (input.tabId) {
    storage.removeItem(
      getEditorLocalBackupKey({ collection: input.collection, entryId: input.entryId, tabId: input.tabId })
    );
  }
  const prefix = ENTRY_KEY_PREFIX(input.collection);
  const length = typeof storage.length === 'number' ? storage.length : 0;
  const keys: string[] = [];
  for (let index = 0; index < length; index += 1) {
    const key = storage.key(index);
    if (key && key.startsWith(prefix) && key.endsWith(`:${input.entryId}`)) keys.push(key);
  }
  keys.forEach((key) => storage.removeItem(key));
};

/** 备份值与当前值没有差别时不值得恢复（也就没有提示条）。 */
export const isEditorLocalBackupWorthRestoring = (
  backup: Pick<EditorLocalBackup, 'frontmatter' | 'body'>,
  current: { frontmatter: Readonly<Record<string, unknown>>; body: string }
): boolean => {
  if (backup.body !== current.body) return true;
  const restored = pickBackupFrontmatter(backup.frontmatter);
  const currentValues = pickBackupFrontmatter(current.frontmatter);
  const keys = new Set([...Object.keys(restored), ...Object.keys(currentValues)]);
  for (const key of keys) {
    if (JSON.stringify(restored[key]) !== JSON.stringify(currentValues[key])) return true;
  }
  return false;
};

/** 恢复值：备份的字段 + 当前的发布状态（`draft` / `publishedAt` 跟磁盘走）。 */
export const buildEditorRestoredValues = (
  backup: Pick<EditorLocalBackup, 'frontmatter'>,
  current: Readonly<Record<string, unknown>>
): Record<string, unknown> => ({
  ...pickBackupFrontmatter(backup.frontmatter),
  ...(Object.prototype.hasOwnProperty.call(current, 'draft') ? { draft: current.draft } : {}),
  ...(Object.prototype.hasOwnProperty.call(current, 'publishedAt') ? { publishedAt: current.publishedAt } : {})
});

/** 恢复条上的相对时间：今天 HH:mm / 昨天 HH:mm / MM-DD HH:mm。 */
export const formatEditorBackupSavedAt = (savedAt: number, now: number): string => {
  const saved = new Date(savedAt);
  const current = new Date(now);
  const pad = (value: number): string => String(value).padStart(2, '0');
  const time = `${pad(saved.getHours())}:${pad(saved.getMinutes())}`;
  const savedDay = new Date(saved.getFullYear(), saved.getMonth(), saved.getDate()).getTime();
  const currentDay = new Date(current.getFullYear(), current.getMonth(), current.getDate()).getTime();
  const dayDiff = Math.round((currentDay - savedDay) / (24 * 60 * 60 * 1000));
  if (dayDiff === 0) return `今天 ${time}`;
  if (dayDiff === 1) return `昨天 ${time}`;
  return `${pad(saved.getMonth() + 1)}-${pad(saved.getDate())} ${time}`;
};

export type EditorBackupScheduler = {
  touch: () => void;
  flush: () => void;
  cancel: () => void;
  dispose: () => void;
};

/** 1 秒防抖调度器：`touch` 排一次写，`flush` 立即写（pagehide / 守卫拦截前）。 */
export const createEditorBackupScheduler = (input: {
  write: () => void;
  clear?: () => void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
  debounceMs?: number;
}): EditorBackupScheduler => {
  const setTimer = input.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = input.clearTimeout ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const debounceMs = input.debounceMs ?? EDITOR_LOCAL_BACKUP_DEBOUNCE_MS;
  let timer: unknown = null;

  const cancel = () => {
    if (timer === null) return;
    clearTimer(timer);
    timer = null;
  };

  const flush = () => {
    if (timer === null) return;
    cancel();
    input.write();
  };

  return {
    touch: () => {
      cancel();
      timer = setTimer(() => {
        timer = null;
        input.write();
      }, debounceMs);
    },
    flush,
    cancel,
    dispose: () => {
      cancel();
    }
  };
};
