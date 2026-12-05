// SyncEngine - Multi-user sync orchestration
// Handles bidirectional sync with conflict resolution, change tracking,
// and soft-delete propagation across devices.

import {
  SyncAdapter,
  SyncQuery,
  SyncResult,
  ConflictStrategy,
  ColumnDef,
  IndexDef
} from './sync-adapter.js';
import { ActiveRecord } from './activerecord.js';

const SYNC_META_FIELDS = new Set([
  'id', 'updatedAt', 'version', 'deleted_at', 'owner_id', 'sync_seq', '_version', '_deletedAt'
]);

// Sync protocol meta columns — declared client-side so any backend that
// honors POST /schema can host a sync target without hardcoding these fields.
const SYNC_META_COLUMNS: ColumnDef[] = [
  { name: 'id', type: 'string', nullable: false, primaryKey: true },
  { name: 'updatedAt', type: 'datetime', nullable: false, default: '' },
  { name: 'version', type: 'integer', nullable: false, default: 1 },
  { name: 'deleted_at', type: 'datetime', nullable: true },
  { name: 'owner_id', type: 'string', nullable: true, default: 'demo' },
  { name: 'sync_seq', type: 'integer', nullable: false, default: 0 }
];

export interface SyncMeta {
  table: string;
  lastPushAt: string | null;
  lastPullAt: string | null;
  lastSyncCursor: string | null;
  lastSyncSeq?: number;
  syncedRecordIds?: string[];
}

export interface SyncChange {
  id?: number;
  table: string;
  recordId: string;
  action: 'create' | 'update' | 'delete';
  data: any;
  timestamp: string;
  synced: boolean;
}

export interface SyncOptions {
  strategy?: ConflictStrategy;
  batchSize?: number;
  onProgress?: (message: string) => void;
  /**
   * Explicit user-column schema. When provided, used as the source of truth
   * (merged with sync meta columns) and passed to adapter.ensureTable().
   * If omitted, columns are inferred from pending records.
   */
  columns?: ColumnDef[];
  /** Optional index definitions forwarded to adapter.ensureTable(). */
  indexes?: IndexDef[];
}

export class SyncEngine {
  private db: IDBDatabase | null = null;
  private syncUser: string | null = null;

  setDatabase(db: IDBDatabase): void {
    this.db = db;
  }

  setUser(userId: string): void {
    this.syncUser = userId;
  }

  getUser(): string | null {
    return this.syncUser;
  }

  // ------------------------------------------------------------------
  // Sync Meta helpers
  // ------------------------------------------------------------------

  private async getSyncMeta(table: string): Promise<SyncMeta> {
    if (!this.db) throw new Error('Database not connected');
    if (!this.db.objectStoreNames.contains('__sync_meta')) {
      throw new Error('__sync_meta store missing. Bump database version to recreate stores.');
    }

    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(['__sync_meta'], 'readonly');
      const store = tx.objectStore('__sync_meta');
      const req = store.get(table);

      req.onsuccess = () => {
        resolve(req.result || {
          table,
          lastPushAt: null,
          lastPullAt: null,
          lastSyncCursor: null,
          lastSyncSeq: 0,
          syncedRecordIds: []
        });
      };
      req.onerror = () => reject(req.error);
    });
  }

  private async setSyncMeta(table: string, updates: Partial<SyncMeta>): Promise<void> {
    if (!this.db) throw new Error('Database not connected');

    const existing = await this.getSyncMeta(table);
    const merged = { ...existing, ...updates, table };

    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(['__sync_meta'], 'readwrite');
      const store = tx.objectStore('__sync_meta');
      const req = store.put(merged);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  // ------------------------------------------------------------------
  // Change log helpers
  // ------------------------------------------------------------------

  private async getPendingChanges(table: string): Promise<SyncChange[]> {
    if (!this.db) throw new Error('Database not connected');
    if (!this.db.objectStoreNames.contains('__sync_changes')) return [];

    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(['__sync_changes'], 'readonly');
      const store = tx.objectStore('__sync_changes');
      const index = store.index('table');
      const req = index.getAll(table);

      req.onsuccess = () => {
        const all = (req.result as SyncChange[]).filter(c => !c.synced);
        resolve(all);
      };
      req.onerror = () => reject(req.error);
    });
  }

  private async getAllChanges(table: string): Promise<SyncChange[]> {
    if (!this.db) throw new Error('Database not connected');
    if (!this.db.objectStoreNames.contains('__sync_changes')) return [];

    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(['__sync_changes'], 'readonly');
      const store = tx.objectStore('__sync_changes');
      const index = store.index('table');
      const req = index.getAll(table);
      req.onsuccess = () => resolve(req.result as SyncChange[]);
      req.onerror = () => reject(req.error);
    });
  }

  private async markChangesSynced(ids: number[]): Promise<void> {
    if (!this.db || ids.length === 0) return;

    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(['__sync_changes'], 'readwrite');
      const store = tx.objectStore('__sync_changes');

      let completed = 0;
      ids.forEach(id => {
        const getReq = store.get(id);
        getReq.onsuccess = () => {
          if (getReq.result) {
            const putReq = store.put({ ...getReq.result, synced: true });
            putReq.onsuccess = () => {
              completed++;
              if (completed === ids.length) resolve();
            };
            putReq.onerror = () => reject(putReq.error);
          } else {
            completed++;
            if (completed === ids.length) resolve();
          }
        };
        getReq.onerror = () => reject(getReq.error);
      });
    });
  }

  private async pruneSyncedChanges(table: string): Promise<void> {
    if (!this.db) return;
    if (!this.db.objectStoreNames.contains('__sync_changes')) return;

    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(['__sync_changes'], 'readwrite');
      const store = tx.objectStore('__sync_changes');
      const index = store.index('table');
      const req = index.openCursor();

      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const change = cursor.value as SyncChange;
        if (change.table === table && change.synced) {
          cursor.delete();
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  // ------------------------------------------------------------------
  // Core sync orchestration
  // ------------------------------------------------------------------

  async sync(table: string, adapter: SyncAdapter, options: SyncOptions = {}): Promise<SyncResult> {
    const strategy = options.strategy || ConflictStrategy.LAST_WRITE_WINS;
    const onProgress = options.onProgress || (() => {});

    const result: SyncResult = {
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      errors: [],
      timestamp: new Date()
    };

    if (!adapter.isConnected()) {
      result.errors.push({ record: null, error: 'Adapter not connected' });
      return result;
    }

    // 1. Ensure the remote table exists with full schema (sync meta + user columns).
    //    If `options.columns` is provided, it is the strict source of truth — no
    //    inferred columns are added. Otherwise we infer columns from pending records.
    let userColumns: ColumnDef[];
    if (options.columns && options.columns.length > 0) {
      userColumns = options.columns;
    } else {
      const pendingForSchema = await this.getPendingChanges(table);
      userColumns = this.deriveColumns(pendingForSchema.map(c => c.data));
    }
    await adapter.ensureTable(table, [...SYNC_META_COLUMNS, ...userColumns], options.indexes);

    // 2. Push local pending changes
    onProgress('Pushing local changes...');
    const pushResult = await this.pushChanges(table, adapter);
    result.pushed = pushResult.pushed;
    result.conflicts = pushResult.conflicts;
    result.errors.push(...pushResult.errors);

    // 3. Pull remote changes
    onProgress('Pulling remote changes...');
    const remoteRecords = await this.pullChanges(table, adapter);
    result.pulled = remoteRecords.length;

    // 4. Merge remote into local with conflict resolution
    onProgress('Merging changes...');
    const mergeResult = await this.mergeChanges(table, remoteRecords, adapter, strategy);
    result.conflicts += mergeResult.conflicts;
    result.errors.push(...mergeResult.errors);

    // 5. Update sync metadata
    const pullTimestamp =
      (remoteRecords as any).serverTime ||
      (adapter.state?.lastPullAt ? adapter.state.lastPullAt.toISOString() : null) ||
      new Date().toISOString();

    const metaUpdates: Partial<SyncMeta> = {
      lastPushAt: new Date().toISOString(),
      lastPullAt: pullTimestamp,
      lastSyncCursor: (remoteRecords as any).cursor ?? null
    };
    if (typeof (remoteRecords as any).serverSeq === 'number') {
      metaUpdates.lastSyncSeq = (remoteRecords as any).serverSeq;
    }
    await this.setSyncMeta(table, metaUpdates);

    onProgress('Sync complete.');
    return result;
  }

  // ------------------------------------------------------------------
  // Schema derivation: infer columns from local record samples
  // ------------------------------------------------------------------

  private deriveColumns(records: any[]): ColumnDef[] {
    const colMap = new Map<string, ColumnDef>();
    for (const record of records) {
      if (!record || typeof record !== 'object') continue;
      for (const [key, val] of Object.entries(record)) {
        if (SYNC_META_FIELDS.has(key)) continue;
        if (colMap.has(key)) continue;
        let type = 'string';
        if (typeof val === 'number') type = 'integer';
        else if (typeof val === 'boolean') type = 'boolean';
        else if (val instanceof Date) type = 'datetime';
        else if (Array.isArray(val) || (typeof val === 'object' && val !== null)) type = 'json';
        colMap.set(key, { name: key, type, nullable: true });
      }
    }
    return Array.from(colMap.values());
  }

  // ------------------------------------------------------------------
  // Push: send local pending changes to remote
  // ------------------------------------------------------------------

  async pushChanges(table: string, adapter: SyncAdapter): Promise<SyncResult> {
    const result: SyncResult = {
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      errors: [],
      timestamp: new Date()
    };

    const pending = await this.getPendingChanges(table);
    if (pending.length === 0) return result;

    // Build payload from latest change per recordId (only the most recent action matters)
    const latestById = new Map<string, SyncChange>();
    for (const change of pending) {
      latestById.set(change.recordId, change);
    }

    const payload = Array.from(latestById.values()).map(c => c.data);
    const pushResult = await adapter.push(payload, { table });

    result.pushed = pushResult.pushed;
    result.conflicts = pushResult.conflicts;
    result.errors = pushResult.errors;

    const failedRecordIds = new Set<string>();
    let hasUnattributedError = false;
    for (const error of pushResult.errors) {
      const errorRecord = error.record as { id?: unknown } | null | undefined;
      if (errorRecord && errorRecord.id !== undefined && errorRecord.id !== null) {
        failedRecordIds.add(String(errorRecord.id));
      } else {
        hasUnattributedError = true;
      }
    }

    if (!hasUnattributedError) {
      const syncedChanges = pending.filter(c => !failedRecordIds.has(c.recordId));
      const syncedIds = syncedChanges
        .map(c => c.id!)
        .filter(Boolean);
      const syncedRecordIds = syncedChanges.map(c => String(c.recordId));
      await this.markChangesSynced(syncedIds);
      if (syncedRecordIds.length > 0) {
        const meta = await this.getSyncMeta(table);
        await this.setSyncMeta(table, {
          syncedRecordIds: Array.from(new Set([
            ...(meta.syncedRecordIds ?? []),
            ...syncedRecordIds
          ]))
        });
      }
      await this.pruneSyncedChanges(table);
    }

    return result;
  }

  // ------------------------------------------------------------------
  // Pull: fetch remote changes since last sync
  // ------------------------------------------------------------------

  async pullChanges(table: string, adapter: SyncAdapter): Promise<any[]> {
    const meta = await this.getSyncMeta(table);
    const allRecords: any[] = [];
    const seenIds = new Set<string>();
    const pageSize = 1000;
    const maxPages = 1000; // safety max-page guard against infinite loops
    let page = 0;
    let cursor: string | undefined = undefined;
    let latestServerTime: string | null = null;
    let latestServerSeq: number | null = null;
    let latestCursor: string | null = meta.lastSyncCursor ?? null;
    let completed = false;
    let incomplete = false;

    while (page < maxPages) {
      page++;
      const query: SyncQuery = {
        table,
        since: meta.lastPullAt ? new Date(meta.lastPullAt) : undefined,
        sinceSeq: meta.lastSyncSeq ?? 0,
        cursor,
        limit: pageSize,
        includeDeleted: true // sync must see tombstones to propagate deletions
      };

      if (this.syncUser) {
        query.where = { owner_id: this.syncUser };
      }

      const response = await adapter.pull(query);
      const records: any[] = Array.isArray(response) ? response : (response as any).records ?? [];
      const respCursor = (response as any).cursor;
      const respServerTime = (response as any).serverTime;
      if (respServerTime) {
        latestServerTime = respServerTime;
      }
      if (typeof (response as any).serverSeq === 'number') {
        latestServerSeq = (response as any).serverSeq;
      }
      if (respCursor) {
        latestCursor = respCursor;
      }

      if (records.length === 0) {
        completed = true;
        break;
      }

      // Check if adapter ignored pagination cursor and returned already-seen records
      if (cursor !== undefined && records.length > 0) {
        const firstId = String(records[0]?.id);
        if (seenIds.has(firstId)) {
          incomplete = true;
          break;
        }
      }

      for (const rec of records) {
        if (rec && rec.id !== undefined) {
          seenIds.add(String(rec.id));
        }
      }
      allRecords.push(...records);

      const hasMoreExplicit = (response as any).hasMore;
      if (hasMoreExplicit === false) {
        completed = true;
        break;
      }
      if (records.length < pageSize && hasMoreExplicit !== true) {
        completed = true;
        break;
      }

      if (respCursor) {
        cursor = respCursor;
      } else if (records.length > 0) {
        const last = records[records.length - 1];
        const lastUpdated = last.updatedAt || last.updated_at;
        if (lastUpdated && last.id) {
          cursor = `${lastUpdated}__${last.id}`;
        } else {
          incomplete = true;
          break;
        }
      } else {
        incomplete = true;
        break;
      }
    }

    if (!completed && !incomplete) {
      incomplete = true;
    }
    if (incomplete) {
      throw new Error(`Incomplete pull for table ${table}; refusing to advance sync watermark`);
    }

    (allRecords as any).serverTime = latestServerTime;
    (allRecords as any).serverSeq = latestServerSeq;
    (allRecords as any).cursor = latestCursor;

    return allRecords;
  }

  // ------------------------------------------------------------------
  // Merge: integrate remote records into local database
  // ------------------------------------------------------------------

  async mergeChanges(
    table: string,
    remoteRecords: any[],
    adapter: SyncAdapter,
    strategy: ConflictStrategy
  ): Promise<SyncResult> {
    const result: SyncResult = {
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      errors: [],
      timestamp: new Date()
    };

    if (!this.db) throw new Error('Database not connected');

    for (const remote of remoteRecords) {
      try {
        await this.mergeSingleRecord(table, remote, adapter, strategy);
      } catch (err) {
        result.conflicts++;
        result.errors.push({
          record: remote,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
    if (remoteRecords.length > 0) {
      ActiveRecord.notifySubscribers({ table, action: 'sync' });
    }

    return result;
  }

  private async mergeSingleRecord(
    table: string,
    remote: any,
    adapter: SyncAdapter,
    strategy: ConflictStrategy
  ): Promise<void> {
    if (!this.db) throw new Error('Database not connected');

    // Pre-fetch pending changes to avoid nested transactions
    const pending = await this.getPendingChanges(table);
    const hasLocalPending = pending.some(c => c.recordId === remote.id);

    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction([table], 'readwrite');
      const store = tx.objectStore(table);
      const localReq = store.get(remote.id);

      localReq.onsuccess = async () => {
        const local = localReq.result;

        // Case 1: Remote is a tombstone (soft deleted)
        if (remote._deletedAt) {
          if (local) {
            if (hasLocalPending) {
              // Local has un-pushed changes: resolve conflict
              const winner = await adapter.resolveConflict(local, remote, strategy);
              if ((winner as any)._deletedAt) {
                store.put({ ...local, _deletedAt: remote._deletedAt, updatedAt: remote.updatedAt });
              }
              // else keep local (it's the winner)
            } else {
              // No local pending changes: apply remote deletion
              store.put({ ...local, _deletedAt: remote._deletedAt, updatedAt: remote.updatedAt });
            }
          }
          resolve();
          return;
        }

        // Case 2: No local record — insert remote
        if (!local) {
          store.add(remote);
          resolve();
          return;
        }

        // Case 3: Both exist — compare versions/timestamps
        const localVersion = local._version || 0;
        const remoteVersion = remote._version || 0;

        if (remoteVersion > localVersion) {
          store.put(remote);
          resolve();
          return;
        }

        if (localVersion > remoteVersion) {
          resolve();
          return;
        }

        // Same version — check timestamps
        const localTime = new Date(local.updatedAt || 0);
        const remoteTime = new Date(remote.updatedAt || 0);

        if (remoteTime > localTime) {
          store.put(remote);
        }

        resolve();
      };
      localReq.onerror = () => reject(localReq.error);
    });
  }

  // ------------------------------------------------------------------
  // Utilities
  // ------------------------------------------------------------------

  async getPendingCount(table: string): Promise<number> {
    const pending = await this.getPendingChanges(table);
    return pending.length;
  }

  async clearSyncData(table: string): Promise<void> {
    if (!this.db) throw new Error('Database not connected');

    await this.setSyncMeta(table, {
      lastPushAt: null,
      lastPullAt: null,
      lastSyncCursor: null
    });

    const changes = await this.getAllChanges(table);
    for (const change of changes) {
      if (change.id !== undefined) {
        await new Promise<void>((resolve, reject) => {
          const tx = this.db!.transaction(['__sync_changes'], 'readwrite');
          const store = tx.objectStore('__sync_changes');
          const req = store.delete(change.id!);
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
        });
      }
    }
  }

  /**
   * Backfill local pre-existing records into __sync_changes so they are staged for sync.
   * Updates local records with missing updatedAt and _version (default 1).
   * Idempotent: skips records that already have pending changes.
   */
  async backfill(table: string): Promise<{ queuedCount: number; skippedCount: number }> {
    if (!this.db) throw new Error('Database not connected');
    if (!this.db.objectStoreNames.contains(table)) {
      throw new Error(`Table ${table} does not exist in database`);
    }
    if (!this.db.objectStoreNames.contains('__sync_changes')) {
      throw new Error('Sync stores not initialized');
    }

    const pending = await this.getPendingChanges(table);
    const pendingRecordIds = new Set(pending.map(c => String(c.recordId)));
    const meta = await this.getSyncMeta(table);
    const syncedRecordIds = new Set(meta.syncedRecordIds ?? []);

    const records = await new Promise<any[]>((resolve, reject) => {
      const tx = this.db!.transaction([table], 'readonly');
      const store = tx.objectStore(table);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error);
    });

    let queuedCount = 0;
    let skippedCount = 0;
    const now = new Date().toISOString();
    const recordsToUpdateInStore: any[] = [];
    const changesToQueue: any[] = [];

    for (const record of records) {
      const recordId = String(record.id);
      if (pendingRecordIds.has(recordId) || syncedRecordIds.has(recordId)) {
        skippedCount++;
        continue;
      }

      let modified = false;
      if (!record._version) {
        record._version = 1;
        modified = true;
      }
      if (!record.updatedAt) {
        record.updatedAt = now;
        modified = true;
      }
      if (modified) {
        recordsToUpdateInStore.push(record);
      }

      changesToQueue.push({
        table,
        recordId: record.id,
        action: record._deletedAt ? 'delete' : 'create',
        data: record,
        timestamp: record.updatedAt || now,
        synced: false
      });
      pendingRecordIds.add(recordId);
      queuedCount++;
    }

    if (recordsToUpdateInStore.length > 0) {
      await new Promise<void>((resolve, reject) => {
        const tx = this.db!.transaction([table], 'readwrite');
        const store = tx.objectStore(table);
        for (const rec of recordsToUpdateInStore) {
          store.put(rec);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    if (changesToQueue.length > 0) {
      await new Promise<void>((resolve, reject) => {
        const tx = this.db!.transaction(['__sync_changes'], 'readwrite');
        const store = tx.objectStore('__sync_changes');
        for (const change of changesToQueue) {
          store.add(change);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    return { queuedCount, skippedCount };
  }
}
