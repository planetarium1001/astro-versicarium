import { describe, expect, it } from 'vitest';
import {
  buildEditorRestoredValues,
  clearEditorLocalBackup,
  createEditorBackupScheduler,
  EDITOR_LOCAL_BACKUP_KEY_PREFIX,
  EDITOR_LOCAL_BACKUP_MAX_BYTES,
  EDITOR_LOCAL_BACKUP_TTL_MS,
  formatEditorBackupSavedAt,
  getEditorLocalBackupKey,
  isEditorLocalBackupWorthRestoring,
  pickBackupFrontmatter,
  readEditorLocalBackup,
  writeEditorLocalBackup,
  type EditorLocalBackupStorageWithKeys
} from '../src/lib/admin-console/editor-local-backup';

class MemoryStorage implements EditorLocalBackupStorageWithKeys {
  private readonly map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const now = 1_766_000_000_000;

const backupInput = (overrides: Partial<Parameters<typeof writeEditorLocalBackup>[1]> = {}) => ({
  collection: 'blog',
  entryId: '2026-11-05-post',
  tabId: 'tab-1',
  revision: 'r-1',
  frontmatter: { title: '标题', draft: true, publishedAt: '2026-11-05 14:30', seriesOrder: '3' },
  body: '正文',
  savedAt: now,
  ...overrides
});

describe('键与跨标签页隔离', () => {
  it('键含 collection + tabId + entryId', () => {
    expect(getEditorLocalBackupKey({ collection: 'blog', entryId: 'a/b', tabId: 'tab-9' }))
      .toBe(`${EDITOR_LOCAL_BACKUP_KEY_PREFIX}:blog:tab-9:a/b`);
  });

  it('不同标签页各写各的键，互不覆盖', () => {
    const storage = new MemoryStorage();
    writeEditorLocalBackup(storage, backupInput({ tabId: 'tab-1', body: 'tab1 正文' }));
    writeEditorLocalBackup(storage, backupInput({ tabId: 'tab-2', body: 'tab2 正文' }));

    expect(storage.length).toBe(2);
    expect(storage.getItem(getEditorLocalBackupKey({ collection: 'blog', entryId: '2026-11-05-post', tabId: 'tab-1' })))
      .toContain('tab1 正文');
    expect(storage.getItem(getEditorLocalBackupKey({ collection: 'blog', entryId: '2026-11-05-post', tabId: 'tab-2' })))
      .toContain('tab2 正文');
  });

  it('读备份优先本标签页，跨标签页也能兜底找回', () => {
    const storage = new MemoryStorage();
    writeEditorLocalBackup(storage, backupInput({ tabId: 'tab-1', body: 'tab1 正文', savedAt: now - 10 }));
    writeEditorLocalBackup(storage, backupInput({ tabId: 'tab-2', body: 'tab2 正文', savedAt: now }));

    const own = readEditorLocalBackup(storage, {
      collection: 'blog',
      entryId: '2026-11-05-post',
      tabId: 'tab-1',
      revision: 'r-1',
      now
    });
    expect(own?.backup.body).toBe('tab1 正文');
    expect(own?.fromOtherTab).toBe(false);

    const reopened = readEditorLocalBackup(storage, {
      collection: 'blog',
      entryId: '2026-11-05-post',
      tabId: 'tab-new',
      revision: 'r-1',
      now
    });
    // 新标签页没有自己的备份：回退到最近写入的那份。
    expect(reopened?.backup.body).toBe('tab2 正文');
    expect(reopened?.fromOtherTab).toBe(true);
  });
});

describe('TTL 与超限', () => {
  it('24 小时后过期，且读的时候顺手清掉', () => {
    const storage = new MemoryStorage();
    writeEditorLocalBackup(storage, backupInput({ savedAt: now - EDITOR_LOCAL_BACKUP_TTL_MS - 1 }));

    const result = readEditorLocalBackup(storage, {
      collection: 'blog',
      entryId: '2026-11-05-post',
      tabId: 'tab-1',
      revision: 'r-1',
      now
    });
    expect(result).toBeNull();
    expect(storage.length).toBe(0);
  });

  it('刚好 24 小时内仍可恢复', () => {
    const storage = new MemoryStorage();
    writeEditorLocalBackup(storage, backupInput({ savedAt: now - EDITOR_LOCAL_BACKUP_TTL_MS + 1000 }));
    expect(
      readEditorLocalBackup(storage, {
        collection: 'blog',
        entryId: '2026-11-05-post',
        tabId: 'tab-1',
        revision: 'r-1',
        now
      })?.backup.body
    ).toBe('正文');
  });

  it('超过 1MB 跳过写入，不抛错也不阻塞编辑', () => {
    const storage = new MemoryStorage();
    const written = writeEditorLocalBackup(
      storage,
      backupInput({ body: 'x'.repeat(EDITOR_LOCAL_BACKUP_MAX_BYTES + 10) })
    );
    expect(written).toBe(false);
    expect(storage.length).toBe(0);
  });

  it('storage 配额异常时静默降级', () => {
    const storage = new MemoryStorage();
    storage.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    expect(writeEditorLocalBackup(storage, backupInput())).toBe(false);
  });

  it('revision 不同标记 stale（保存时会先合并外部修改）', () => {
    const storage = new MemoryStorage();
    writeEditorLocalBackup(storage, backupInput({ revision: 'r-old' }));
    const result = readEditorLocalBackup(storage, {
      collection: 'blog',
      entryId: '2026-11-05-post',
      tabId: 'tab-1',
      revision: 'r-new',
      now
    });
    expect(result?.stale).toBe(true);
  });
});

describe('恢复字段白名单：不改发布状态', () => {
  it('draft / publishedAt 永不写入备份', () => {
    const storage = new MemoryStorage();
    writeEditorLocalBackup(storage, backupInput());
    const raw = storage.getItem(
      getEditorLocalBackupKey({ collection: 'blog', entryId: '2026-11-05-post', tabId: 'tab-1' })
    ) ?? '';
    expect(raw).not.toContain('"draft"');
    expect(raw).not.toContain('"publishedAt"');
    expect(pickBackupFrontmatter({ draft: false, publishedAt: 'x', title: 't' })).toEqual({ title: 't' });
  });

  it('恢复值 = 备份字段 + 当前发布状态', () => {
    const storage = new MemoryStorage();
    writeEditorLocalBackup(storage, backupInput());
    const read = readEditorLocalBackup(storage, {
      collection: 'blog',
      entryId: '2026-11-05-post',
      tabId: 'tab-1',
      revision: 'r-1',
      now
    });
    const restored = buildEditorRestoredValues(read!.backup, {
      title: '磁盘标题',
      draft: false,
      publishedAt: '2026-11-01 08:00',
      seriesOrder: '9'
    });

    expect(restored.title).toBe('标题');
    expect(restored.seriesOrder).toBe('3');
    // 发布状态跟磁盘走：恢复动作不得把草稿变已发布。
    expect(restored.draft).toBe(false);
    expect(restored.publishedAt).toBe('2026-11-01 08:00');
  });

  it('与当前值无差异时不值得恢复', () => {
    const backup = { frontmatter: { title: '标题' }, body: '正文' };
    expect(isEditorLocalBackupWorthRestoring(backup, { frontmatter: { title: '标题' }, body: '正文' }))
      .toBe(false);
    expect(isEditorLocalBackupWorthRestoring(backup, { frontmatter: { title: '别的' }, body: '正文' }))
      .toBe(true);
    expect(isEditorLocalBackupWorthRestoring(backup, { frontmatter: { title: '标题' }, body: '改过' }))
      .toBe(true);
  });

  it('丢弃 / 恢复后清除该条目的全部备份键', () => {
    const storage = new MemoryStorage();
    writeEditorLocalBackup(storage, backupInput({ tabId: 'tab-1' }));
    writeEditorLocalBackup(storage, backupInput({ tabId: 'tab-2' }));
    clearEditorLocalBackup(storage, { collection: 'blog', entryId: '2026-11-05-post' });
    expect(storage.length).toBe(0);
  });

  it('相对时间：今天 / 昨天 / MM-DD', () => {
    const base = new Date(2026, 10, 27, 16, 42).getTime();
    expect(formatEditorBackupSavedAt(base, base + 60_000)).toBe('今天 16:42');
    expect(formatEditorBackupSavedAt(base - 24 * 60 * 60 * 1000, base)).toBe('昨天 16:42');
    expect(formatEditorBackupSavedAt(new Date(2026, 10, 3, 9, 5).getTime(), base)).toBe('11-03 09:05');
  });
});

describe('1 秒防抖调度器', () => {
  const createTimers = () => {
    const timers = new Map<number, () => void>();
    let id = 0;
    return {
      timers,
      setTimeout: (fn: () => void) => {
        id += 1;
        timers.set(id, fn);
        return id;
      },
      clearTimeout: (timerId: unknown) => {
        timers.delete(timerId as number);
      }
    };
  };

  it('touch 后不立即写，1 秒后写一次；连续 touch 只写一次', () => {
    const { timers, setTimeout, clearTimeout } = createTimers();
    let writes = 0;
    const scheduler = createEditorBackupScheduler({
      write: () => {
        writes += 1;
      },
      setTimeout,
      clearTimeout
    });

    scheduler.touch();
    scheduler.touch();
    scheduler.touch();
    expect(writes).toBe(0);
    expect(timers.size).toBe(1);

    // 只保留最后一次排期。
    timers.forEach((fn) => fn());
    expect(writes).toBe(1);
  });

  it('flush 立即写（pagehide / 守卫拦截前）', () => {
    const { setTimeout, clearTimeout } = createTimers();
    let writes = 0;
    const scheduler = createEditorBackupScheduler({
      write: () => {
        writes += 1;
      },
      setTimeout,
      clearTimeout
    });

    scheduler.touch();
    scheduler.flush();
    expect(writes).toBe(1);
    // 已经 flush 过，计时器不再触发第二次写。
    scheduler.flush();
    expect(writes).toBe(1);
  });

  it('cancel / dispose 取消排期', () => {
    const { timers, setTimeout, clearTimeout } = createTimers();
    let writes = 0;
    const scheduler = createEditorBackupScheduler({
      write: () => {
        writes += 1;
      },
      setTimeout,
      clearTimeout
    });

    scheduler.touch();
    scheduler.cancel();
    expect(timers.size).toBe(0);

    scheduler.touch();
    scheduler.dispose();
    expect(timers.size).toBe(0);
    expect(writes).toBe(0);
  });
});
