// Turso (libSQL / SQLite) Sync Adapter
// Talks directly to a Turso/libSQL/SQLite database.
//
// Accepts a raw `@libsql/client` instance directly, or a custom client matching
// the `TursoClient` interface for other drivers (e.g. `@tursodatabase/database`).

import {
  BaseAdapter,
  AdapterConfig,
  SyncQuery,
  PushOptions,
  SyncResult,
  TableSchema,
  SyncMigration,
  SyncStatus,
  ColumnDef,
  IndexDef
} from '../sync-adapter.js';
import { ActiveRecord } from '../activerecord.js';

/**
 * Minimal subset of the `@tursodatabase/database` client API this adapter uses.
 * Compatible with any driver exposing prepared statements with `.run()` and
 * `.all()` methods (sync or async). Used for custom clients.
 */
export interface TursoClient {
  prepare(sql: string): TursoStatement;
  close?(): void | Promise<void>;
}

export interface TursoStatement {
  run(...args: unknown[]): unknown | Promise<unknown>;
  all(...args: unknown[]): unknown[] | Promise<unknown[]>;
}

/**
 * Raw `@libsql/client` interface for type detection.
 * Only the methods we need are declared.
 */
interface LibsqlClient {
  execute(options: { sql: string; args?: unknown[] }): Promise<{
    rows: unknown[];
    rowsAffected: number;
    lastInsertRowid?: number;
    columns: string[];
  }>;
  batch?(
    statements: Array<{ sql: string; args?: unknown[] }>,
    mode?: 'write' | 'read' | 'deferred'
  ): Promise<unknown[]>;
  close(): void;
}

export { TursoStorageAdapter, TursoStorageAdapterConfig } from './turso-storage-adapter.js';

export interface TursoAdapterConfig extends AdapterConfig {
  /**
   * A connected Turso/libSQL/SQLite client.
   * Pass a raw `@libsql/client` instance directly, or a custom client matching
   * the `TursoClient` interface for other drivers.
   *
   * If not provided, the adapter runs in HTTP mode and expects `url` to be set.
   */
  client?: LibsqlClient | TursoClient;
  /**
   * Base URL for HTTP mode (e.g., 'http://localhost:3002').
   * If provided, the adapter makes HTTP requests instead of using a direct client.
   */
  url?: string;
  /**
   * Endpoint pattern for HTTP mode (e.g., '/{table}').
   * Replaces '{table}' with the actual table name.
   */
  endpointPattern?: string;
  /** Default owner_id when a record doesn't carry one (defaults to 'demo'). */
  defaultOwnerId?: string;
  /** Custom request headers for HTTP mode */
  headers?: Record<string, string>;
  /** Async or sync function providing dynamic auth headers (e.g. Bearer token) for HTTP mode */
  getAuthHeaders?: () => Promise<Record<string, string>> | Record<string, string>;
  /** Request credentials for fetch in HTTP mode ('include', 'same-origin', 'omit') */
  credentials?: RequestCredentials;
}

// SQL columns reserved for sync meta — excluded from user-column discovery.
const META_COLS = new Set(['id', 'updatedAt', 'version', 'deleted_at', 'owner_id', 'sync_seq']);

/**
 * Turso (libSQL / SQLite) sync adapter.
 *
 * Provisions tables via `CREATE TABLE IF NOT EXISTS`, propagates schema
 * changes via `ALTER TABLE ADD COLUMN`, and handles push/pull with
 * version-based conflict detection. Maps the wire fields `_version` /
 * `_deletedAt` to the SQL columns `version` / `deleted_at`.
 *
 * @example
 * ```ts
 * import { createClient } from '@libsql/client';
 * import { TursoAdapter } from 'idb-activerecord';
 *
 * const client = createClient({ url: 'libsql://my-db.turso.io', authToken });
 * const adapter = new TursoAdapter();
 * await adapter.connect({ client });
 *
 * db.enableAutoSync(adapter, { debounceMs: 500 });
 * ```
 */
export class TursoAdapter extends BaseAdapter {
  private client?: TursoClient;
  private rawClient?: LibsqlClient;
  private httpUrl?: string;
  private httpEndpointPattern?: string;
  private useHttp = false;

  async connect(config: TursoAdapterConfig): Promise<void> {
    if (!config) {
      throw new Error('TursoAdapter.connect() requires a config object.');
    }
    this.config = config;

    // HTTP mode: use url/endpointPattern to make HTTP requests
    if (config.url) {
      this.httpUrl = config.url;
      this.httpEndpointPattern = config.endpointPattern ?? '/{table}';
      this.useHttp = true;
      this.connected = true;
      this.updateState({ status: SyncStatus.IDLE });
      return;
    }

    // Direct client mode: use a database client
    if (!config.client) {
      throw new Error(
        'TursoAdapter.connect() requires either a `url` for HTTP mode or a `client` for direct mode. ' +
        'Create one with `createClient(...)` from @libsql/client or your Turso/libSQL driver first.'
      );
    }

    // Detect if the client is already a TursoClient-compatible instance (has prepare).
    // If not, assume it's a raw @libsql/client and shim it.
    const raw = config.client as LibsqlClient;
    if (typeof (config.client as TursoClient).prepare === 'function') {
      // Already a TursoClient-compatible instance
      this.client = config.client as TursoClient;
    } else {
      // Raw @libsql/client — shim to TursoClient interface
      this.rawClient = raw;
      this.client = this.shimLibsqlClient(raw);
    }

    this.connected = true;
    this.updateState({ status: SyncStatus.IDLE });
  }

  async disconnect(): Promise<void> {
    // Close the raw libsql client if we have one (it has its own close method)
    if (this.rawClient) {
      this.rawClient.close();
    } else if (this.client && this.client.close) {
      await this.client.close();
    }
    this.connected = false;
    this.updateState({ status: SyncStatus.IDLE });
  }


  private async ensureSyncSequenceTable(): Promise<void> {
    await this.exec(
      'CREATE TABLE IF NOT EXISTS __sync_sequences (table_name TEXT PRIMARY KEY, value INTEGER NOT NULL)'
    );
  }

  private async currentSyncSeq(table: string): Promise<number> {
    await this.ensureSyncSequenceTable();
    const rows = await this.queryAll<{ value: number }>(
      'SELECT value FROM __sync_sequences WHERE table_name = ?',
      [table]
    );
    return Number(rows[0]?.value ?? 0);
  }

  private async advanceSyncSeq(table: string): Promise<void> {
    await this.exec(
      `INSERT INTO __sync_sequences (table_name, value) VALUES (?, 1)
       ON CONFLICT(table_name) DO UPDATE SET value = value + 1`,
      [table]
    );
  }

  private syncSeqExpression(table: string): string {
    const literal = table.replace(/'/g, "''");
    return `(SELECT value FROM __sync_sequences WHERE table_name = '${literal}')`;
  }

  private resolveHttpUrl(endpoint: string): URL {
    const rawBase = this.httpUrl!;
    let base: URL;
    if (/^[a-z][a-z0-9+.-]*:/i.test(rawBase)) {
      base = new URL(rawBase);
    } else if (typeof window !== 'undefined' && window.location?.origin) {
      base = new URL(rawBase, window.location.origin);
    } else {
      throw new Error('Relative sync URLs require a browser location; use an absolute URL in non-browser environments.');
    }
    if (!base.pathname.endsWith('/')) {
      base.pathname = `${base.pathname}/`;
    }
    const relativeEndpoint = endpoint.startsWith('/') ? endpoint.slice(1) : endpoint;
    return new URL(relativeEndpoint, base);
  }

  private async getHttpHeaders(extraHeaders?: Record<string, string>): Promise<Record<string, string>> {
    const authHeaders = (this.config as TursoAdapterConfig).getAuthHeaders
      ? await (this.config as TursoAdapterConfig).getAuthHeaders!()
      : {};
    return {
      'Content-Type': 'application/json',
      ...this.config.headers,
      ...authHeaders,
      ...extraHeaders
    };
  }

  /**
   * Create the table if missing, or ALTER TABLE ADD COLUMN for any newly
   * declared columns. Also provisions declared indexes.
   */
  async ensureTable(
    tableOrSchema: string | TableSchema,
    columns: ColumnDef[] = [],
    indexes: IndexDef[] = []
  ): Promise<void> {
    this.requireConnected();

    let table: string;
    let cols: ColumnDef[];
    let idxs: IndexDef[];

    if (typeof tableOrSchema === 'object' && tableOrSchema !== null) {
      table = tableOrSchema.name;
      cols = tableOrSchema.columns ?? [];
      idxs = tableOrSchema.indexes ?? [];
    } else {
      table = tableOrSchema;
      cols = columns ?? [];
      idxs = indexes ?? [];
    }

    if (cols.length === 0 && idxs.length === 0) return;

    if (this.useHttp) {
      // HTTP mode: POST /schema to create/alter table
      const url = this.resolveHttpUrl('/schema').toString();
      const body = JSON.stringify({ name: table, columns: cols, indexes: idxs });
      const headers = await this.getHttpHeaders();
      const res = await fetch(url, {
        method: 'POST',
        headers,
        credentials: (this.config as TursoAdapterConfig).credentials,
        body
      });
      if (!res.ok) {
        const err = await res.text();
        throw new Error(`Failed to ensure table: ${err}`);
      }
      return;
    }

    const safeTable = this.identifier(table);
    const existing = await this.queryAll<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type='table' AND name = ?`,
      [table]
    );

    if (existing.length === 0 && cols.length > 0) {
      const colDefs = cols.map(c => this.columnSql(c)).join(',\n  ');
      await this.exec(`CREATE TABLE ${safeTable} (\n  ${colDefs}\n)`);
    } else if (cols.length > 0) {
      const info = await this.queryAll<{ name: string }>(
        `PRAGMA table_info(${safeTable})`
      );
      const have = new Set(info.map(r => r.name));
      for (const col of cols) {
        if (!have.has(col.name)) {
          await this.exec(
            `ALTER TABLE ${safeTable} ADD COLUMN ${this.columnSql(col)}`
          );
          if (col.name === 'sync_seq') {
            await this.exec(`UPDATE ${safeTable} SET sync_seq = 0 WHERE sync_seq IS NULL`);
          }
        }
      }
    }

    // Provision declared indexes
    if (idxs && idxs.length > 0) {
      for (const idx of idxs) {
        const indexCols = idx.columns;
        for (const c of indexCols) {
          if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(c)) {
            throw new Error(`Invalid index column identifier: ${c}`);
          }
        }
        if (idx.name && !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(idx.name)) {
          throw new Error(`Invalid index name: ${idx.name}`);
        }
        const indexName = idx.name || `idx_${table}_${indexCols.join('_')}`;
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(indexName)) {
          throw new Error(`Invalid index name: ${indexName}`);
        }
        const unique = idx.unique ? 'UNIQUE ' : '';
        const colList = indexCols.map(c => this.identifier(c)).join(', ');
        await this.exec(
          `CREATE ${unique}INDEX IF NOT EXISTS ${this.identifier(indexName)} ON ${safeTable} (${colList})`
        );
      }
    }
  }

  async pull<T extends ActiveRecord>(query: SyncQuery): Promise<T[]> {
    this.requireConnected();
    this.updateState({ status: SyncStatus.SYNCING });

    try {
      if (this.useHttp) {
        // HTTP mode: GET /:table with query params
        if (!/^[a-z_][a-z0-9_]*$/i.test(query.table)) {
          throw new Error(`Invalid table name: ${query.table}`);
        }
        const safeTable = encodeURIComponent(query.table);
        const endpoint = this.httpEndpointPattern!.replace('{table}', safeTable);
        const url = this.resolveHttpUrl(endpoint);
        if (query.cursor) {
          url.searchParams.set('cursor', query.cursor);
        } else if (query.sinceSeq !== undefined) {
          url.searchParams.set('since_seq', String(query.sinceSeq));
        } else if (query.since) {
          url.searchParams.set('since', query.since.toISOString());
        }
        if (query.where) {
          for (const [k, v] of Object.entries(query.where)) {
            url.searchParams.set(k, String(v));
          }
        }
        if (!query.includeDeleted) url.searchParams.set('includeDeleted', 'false');
        if (query.limit) url.searchParams.set('limit', String(query.limit));
        if (query.offset) url.searchParams.set('offset', String(query.offset));

        const headers = await this.getHttpHeaders();
        const res = await fetch(url.toString(), {
          headers,
          credentials: (this.config as TursoAdapterConfig).credentials
        });
        if (!res.ok) {
          const err = await res.text();
          throw new Error(`Pull failed: ${err}`);
        }
        const body = await res.json();
        const rawRows: any[] = Array.isArray(body) ? body : (body.records ?? []);
        const serverTime = res.headers?.get?.('x-server-time') || (body && body.serverTime) || undefined;
        const cursor = res.headers?.get?.('x-cursor') || (body && body.cursor) || undefined;
        const hasMore = body && typeof body.hasMore === 'boolean' ? body.hasMore : (rawRows.length >= (query.limit ?? 1000));

        const rows = rawRows as T[];
        Object.defineProperties(rows, {
          serverTime: { value: serverTime, writable: true, configurable: true, enumerable: false },
          serverSeq: { value: Number(res.headers?.get?.('x-sync-seq') || (body && body.serverSeq) || 0), writable: true, configurable: true, enumerable: false },
          cursor: { value: cursor, writable: true, configurable: true, enumerable: false },
          hasMore: { value: hasMore, writable: true, configurable: true, enumerable: false }
        });

        this.updateState({ lastPullAt: new Date(), status: SyncStatus.IDLE });
        return rows;
      }

      const existing = await this.queryAll<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name = ?`,
        [query.table]
      );
      if (existing.length === 0) {
        this.updateState({ lastPullAt: new Date(), status: SyncStatus.IDLE });
        return [] as T[];
      }

      const info = await this.queryAll<{ name: string; type: string }>(
        `PRAGMA table_info(${this.identifier(query.table)})`
      );
      const hasSyncSeq = info.some(c => c.name === 'sync_seq');
      const serverSeq = hasSyncSeq ? await this.currentSyncSeq(query.table) : 0;
      const seqColumn = 'COALESCE(sync_seq, 0)';
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (query.cursor) {
        let raw = query.cursor;
        try {
          raw = typeof atob === 'function' ? atob(query.cursor) : Buffer.from(query.cursor, 'base64').toString('utf-8');
        } catch {}
        const idx = raw.indexOf('__');
        if (idx >= 0) {
          const cursorValue = raw.slice(0, idx);
          const cursorId = raw.slice(idx + 2);
          if (hasSyncSeq) {
            const cursorSeq = Number(cursorValue);
            if (Number.isFinite(cursorSeq)) {
              conditions.push(`(${seqColumn} > ? OR (${seqColumn} = ? AND id > ?))`);
              params.push(cursorSeq, cursorSeq, cursorId);
            }
          } else {
            conditions.push(`(updatedAt > ? OR (updatedAt = ? AND id > ?))`);
            params.push(cursorValue, cursorValue, cursorId);
          }
        }
      } else if (hasSyncSeq && query.sinceSeq !== undefined) {
        conditions.push(`${seqColumn} ${query.sinceSeq <= 0 ? '>=' : '>'} ?`);
        params.push(query.sinceSeq);
      } else if (query.since) {
        conditions.push('updatedAt > ?');
        params.push(query.since.toISOString());
      }
      if (query.where) {
        for (const [k, v] of Object.entries(query.where)) {
          conditions.push(`${this.identifier(k)} = ?`);
          params.push(v);
        }
      }
      if (!query.includeDeleted) {
        conditions.push('deleted_at IS NULL');
      }

      const orderColumn = hasSyncSeq ? seqColumn : 'updatedAt';
      let sql = `SELECT * FROM ${this.identifier(query.table)}`;
      if (conditions.length > 0) sql += ` WHERE ${conditions.join(' AND ')}`;
      sql += ` ORDER BY ${orderColumn} ASC, id ASC`;
      if (query.limit) sql += ` LIMIT ${Number(query.limit)}`;
      if (query.offset) sql += ` OFFSET ${Number(query.offset)}`;

      const rows = await this.queryAll<Record<string, unknown>>(sql, params);
      const jsonCols = new Set(info.filter(c => (c.type || '').toUpperCase() === 'JSON').map(c => c.name));
      const boolCols = new Set(info.filter(c => (c.type || '').toUpperCase() === 'BOOLEAN').map(c => c.name));

      // Map SQL columns -> SyncEngine wire format (_version, _deletedAt) & deserialize JSON/BOOLEAN
      const mapped = rows.map(row => {
        const item: Record<string, unknown> = {
          ...row,
          _version: row.version,
          _deletedAt: (row.deleted_at ?? null) as string | null
        };
        for (const col of jsonCols) {
          if (item[col] !== null && typeof item[col] === 'string') {
            try {
              item[col] = JSON.parse(item[col] as string);
            } catch {
              // preserve plain string if parse fails
            }
          }
        }
        for (const col of boolCols) {
          if (item[col] !== null && item[col] !== undefined) {
            item[col] = Boolean(item[col]);
          }
        }
        return item;
      }) as unknown as T[];

      const hasMore = query.limit !== undefined && rows.length >= query.limit;
      let nextCursor: string | undefined = undefined;
      if (hasMore && rows.length > 0) {
        const lastRow = rows[rows.length - 1];
        const cursorHead = hasSyncSeq ? String(lastRow.sync_seq ?? 0) : String(lastRow.updatedAt || '');
        const raw = `${cursorHead}__${lastRow.id || ''}`;
        nextCursor = typeof btoa === 'function' ? btoa(raw) : Buffer.from(raw).toString('base64');
      }

      Object.defineProperties(mapped, {
        serverTime: { value: new Date().toISOString(), writable: true, configurable: true, enumerable: false },
        serverSeq: { value: serverSeq, writable: true, configurable: true, enumerable: false },
        cursor: { value: nextCursor, writable: true, configurable: true, enumerable: false },
        hasMore: { value: hasMore, writable: true, configurable: true, enumerable: false }
      });

      this.updateState({ lastPullAt: new Date(), status: SyncStatus.IDLE });
      return mapped;

      this.updateState({ lastPullAt: new Date(), status: SyncStatus.IDLE });
      return mapped;
    } catch (err) {
      this.updateState({ status: SyncStatus.ERROR });
      throw err;
    }
  }

  async push<T extends ActiveRecord>(
    records: T[],
    options: PushOptions = {}
  ): Promise<SyncResult> {
    this.requireConnected();
    const result: SyncResult = {
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      errors: [],
      timestamp: new Date()
    };
    if (records.length === 0) return result;

    this.updateState({ status: SyncStatus.SYNCING });

    try {
      const first = records[0]!;
      const RecordClass = first.constructor as typeof ActiveRecord;
      const table =
        options.table ||
        (RecordClass as unknown as { tableName?: string }).tableName;
      if (!table) throw new Error('Cannot push records without tableName');

      if (this.useHttp) {
        // HTTP mode: POST /:table with records
        const endpoint = this.httpEndpointPattern!.replace('{table}', table);
        const url = this.resolveHttpUrl(endpoint).toString();
        const headers = await this.getHttpHeaders();
        const res = await fetch(url, {
          method: 'POST',
          headers,
          credentials: (this.config as TursoAdapterConfig).credentials,
          body: JSON.stringify(records)
        });
        if (!res.ok) {
          const err = await res.text();
          throw new Error(`Push failed: ${err}`);
        }
        const pushResult = await res.json();
        result.pushed = pushResult.pushed ?? records.length;
        result.conflicts = pushResult.conflicts ?? 0;
        const remoteErrors = pushResult.errors ?? pushResult.rejected ?? [];
        result.errors = remoteErrors.map((error: { id?: unknown; error?: string; reason?: string }) => ({
          record: records.find(rec => String((rec as unknown as { id?: unknown }).id) === String(error.id)),
          error: error.error ?? error.reason ?? 'push_rejected'
        }));

        this.updateState({
          lastPushAt: new Date(),
          pendingOperations: 0,
          status: SyncStatus.IDLE
        });
        return result;
      }

      const now = new Date().toISOString();
      const defaultOwnerId =
        (this.config as TursoAdapterConfig).defaultOwnerId ?? 'demo';

      // Discover user columns from PRAGMA so we only write columns that exist.
      const info = await this.queryAll<{ name: string }>(
        `PRAGMA table_info(${this.identifier(table)})`
      );
      const userCols = info.map(r => r.name).filter(c => !META_COLS.has(c));
      const hasSyncSeqColumn = info.some(r => r.name === 'sync_seq');

      const statementsToExecute: Array<{ sql: string; args: unknown[]; record: T }> = [];

      for (const record of records) {
        const data = record as unknown as Record<string, unknown>;
        const incomingVersion = (data._version as number) || 1;
        const deletedAt = (data._deletedAt as string | null) ?? null;
        const ownerId = (data.owner_id as string) || defaultOwnerId;
        const updatedAt = (data.updatedAt as string) || now;

        // Optimistic concurrency: reject if server version is newer.
        if (data.id !== undefined && data.id !== null) {
          const existing = await this.queryAll<{ version: number; owner_id?: string | null }>(
            `SELECT version, owner_id FROM ${this.identifier(table)} WHERE id = ?`,
            [data.id]
          );
          if (existing.length > 0) {
            const existingOwner = existing[0]!.owner_id ?? defaultOwnerId;
            if (existingOwner !== ownerId) {
              result.conflicts += 1;
              result.errors.push({
                record,
                error: 'tenant_conflict: record belongs to a different owner'
              });
              continue;
            }
            if ((existing[0]!.version as number) >= incomingVersion) {
              result.conflicts += 1;
              result.errors.push({
                record,
                error: `version_conflict: server=${existing[0]!.version} client=${incomingVersion}`
              });
              continue;
            }
          }
        }

        const userVals = userCols.map(c => this.toSqlValue(data[c]));
        const allCols = [
          ...userCols,
          'updatedAt',
          'version',
          'deleted_at',
          'owner_id',
          ...(hasSyncSeqColumn ? ['sync_seq'] : [])
        ];
        const allVals = [
          ...userVals,
          updatedAt,
          incomingVersion,
          deletedAt,
          ownerId
        ];

        if (data.id !== undefined && data.id !== null) {
          const cols = ['id', ...allCols];
          const vals = [data.id, ...allVals];
          const placeholders = cols
            .map(c => c === 'sync_seq' ? this.syncSeqExpression(table) : '?')
            .join(', ');
          const setClauses = allCols
            .map(c => `${this.identifier(c)} = excluded.${this.identifier(c)}`)
            .join(', ');
          statementsToExecute.push({
            sql: `INSERT INTO ${this.identifier(table)} (${cols
              .map(c => this.identifier(c))
              .join(', ')}) VALUES (${placeholders}) ` +
              `ON CONFLICT(id) DO UPDATE SET ${setClauses} ` +
              `WHERE COALESCE(owner_id, ?) = excluded.owner_id AND version < excluded.version`,
            args: [...vals, defaultOwnerId],
            record
          });
        } else {
          const placeholders = allCols
            .map(c => c === 'sync_seq' ? this.syncSeqExpression(table) : '?')
            .join(', ');
          statementsToExecute.push({
            sql: `INSERT INTO ${this.identifier(table)} (${allCols
              .map(c => this.identifier(c))
              .join(', ')}) VALUES (${placeholders})`,
            args: allVals,
            record
          });
        }
      }

      if (statementsToExecute.length > 0) {
        const writeOutcomes: unknown[] = [];
        if (this.rawClient?.batch) {
          await this.ensureSyncSequenceTable();
          const batchResults = await this.rawClient.batch(
            [
              {
                sql: `INSERT INTO __sync_sequences (table_name, value) VALUES (?, 1)
                      ON CONFLICT(table_name) DO UPDATE SET value = value + 1`,
                args: [table]
              },
              ...statementsToExecute.map(({ sql, args }) => ({ sql, args }))
            ],
            'write'
          );
          if (Array.isArray(batchResults)) writeOutcomes.push(...batchResults.slice(1));
        } else {
          await this.ensureSyncSequenceTable();
          await this.exec('BEGIN');
          try {
            await this.advanceSyncSeq(table);
            for (const stmt of statementsToExecute) {
              writeOutcomes.push(await this.exec(stmt.sql, stmt.args));
            }
            await this.exec('COMMIT');
          } catch (err) {
            try {
              await this.exec('ROLLBACK');
            } catch {
              // ignore rollback failure
            }
            throw err;
          }
        }

        if (writeOutcomes.length === statementsToExecute.length) {
          for (let i = 0; i < statementsToExecute.length; i++) {
            const outcome = writeOutcomes[i] as { changes?: unknown; rowsAffected?: unknown } | undefined;
            const rawAffected = typeof outcome?.changes === 'number' || typeof outcome?.changes === 'bigint'
              ? outcome.changes
              : outcome?.rowsAffected;
            const affected = typeof rawAffected === 'number' || typeof rawAffected === 'bigint'
              ? Number(rawAffected)
              : undefined;
            if (affected === undefined || affected > 0) {
              result.pushed += 1;
            } else {
              result.conflicts += 1;
              result.errors.push({
                record: statementsToExecute[i]!.record,
                error: 'write_conflict: server owner or version changed concurrently'
              });
            }
          }
        } else {
          result.pushed = statementsToExecute.length;
        }
      }

      this.updateState({
        lastPushAt: new Date(),
        pendingOperations: 0,
        status: SyncStatus.IDLE
      });
      return result;
    } catch (err) {
      this.updateState({ status: SyncStatus.ERROR });
      throw err;
    }
  }

  async getRemoteSchema(table: string): Promise<TableSchema> {
    this.requireConnected();

    if (this.useHttp) {
      // HTTP mode: GET /schema/:table
      const url = this.resolveHttpUrl(`/schema/${table}`).toString();
      const headers = await this.getHttpHeaders();
      const res = await fetch(url, {
        headers,
        credentials: (this.config as TursoAdapterConfig).credentials
      });
      if (!res.ok) {
        const err = await res.text();
        throw new Error(`Failed to get schema: ${err}`);
      }
      return await res.json();
    }

    const rows = await this.queryAll<{
      name: string;
      type: string;
      notnull: number;
      pk: number;
      dflt_value: unknown;
    }>(`PRAGMA table_info(${this.identifier(table)})`);

    const columns: ColumnDef[] = rows.map(r => ({
      name: r.name,
      type: this.fromSqliteType(r.type),
      nullable: r.notnull === 0,
      ...(r.pk === 1 ? { primaryKey: true } : {}),
      ...(r.dflt_value !== null && r.dflt_value !== undefined
        ? { default: r.dflt_value }
        : {})
    }));

    return { name: table, columns, indexes: [] };
  }

  async applyMigration(_migration: SyncMigration): Promise<void> {
    // No-op for Turso. Schema is provisioned via `ensureTable`. Override this
    // method in a subclass if you need to track applied migrations server-side.
  }

  // ------------------------------------------------------------------
  // SQL helpers
  // ------------------------------------------------------------------

  private requireConnected(): void {
    if (!this.isConnected()) {
      throw new Error('Adapter not connected. Call connect() first.');
    }
  }

  private async exec(sql: string, params: unknown[] = []): Promise<unknown> {
    if (this.useHttp) {
      throw new Error('exec() is not supported in HTTP mode. Use the adapter methods directly.');
    }
    const stmt = this.client!.prepare(sql);
    return await Promise.resolve(stmt.run(...params));
  }

  private async queryAll<R>(
    sql: string,
    params: unknown[] = []
  ): Promise<R[]> {
    if (this.useHttp) {
      throw new Error('queryAll() is not supported in HTTP mode. Use the adapter methods directly.');
    }
    const stmt = this.client!.prepare(sql);
    const rows = await Promise.resolve(stmt.all(...params));
    return rows as R[];
  }

  /**
   * Quote a SQL identifier (table or column). Uses double-quote SQLite syntax.
   * Throws on names containing double quotes or non-string input to prevent
   * injection through user-supplied table/column names.
   */
  private identifier(name: string): string {
    if (typeof name !== 'string' || name.length === 0 || name.includes('"')) {
      throw new Error(`Invalid SQL identifier: ${String(name)}`);
    }
    return `"${name}"`;
  }

  private columnSql(col: ColumnDef): string {
    const sqlType = this.toSqliteType(col.type);
    const parts = [`${this.identifier(col.name)} ${sqlType}`];
    if (col.primaryKey) parts.push('PRIMARY KEY');
    if (col.autoIncrement) parts.push('AUTOINCREMENT');
    if (col.nullable === false) parts.push('NOT NULL');
    if (col.default !== undefined) {
      parts.push(`DEFAULT ${this.formatDefault(col.default)}`);
    }
    return parts.join(' ');
  }

  private toSqliteType(t: string | undefined): string {
    switch ((t ?? 'string').toLowerCase()) {
      case 'integer':
        return 'INTEGER';
      case 'boolean':
        return 'BOOLEAN';
      case 'real':
      case 'float':
      case 'number':
        return 'REAL';
      case 'json':
      case 'array':
      case 'object':
        return 'JSON';
      case 'datetime':
      case 'string':
      case 'text':
      default:
        return 'TEXT';
    }
  }

  private fromSqliteType(t: string): string {
    const u = (t ?? '').toUpperCase();
    if (u === 'INTEGER') return 'integer';
    if (u === 'REAL' || u === 'NUMERIC') return 'real';
    if (u === 'BOOLEAN') return 'boolean';
    if (u === 'JSON') return 'json';
    return 'string';
  }

  private formatDefault(v: unknown): string {
    if (v === null) return 'NULL';
    if (typeof v === 'number') return String(v);
    if (typeof v === 'boolean') return v ? '1' : '0';
    return `'${String(v).replace(/'/g, "''")}'`;
  }

  private toSqlValue(v: unknown): unknown {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Date) return v.toISOString();
    if (Array.isArray(v) || (typeof v === 'object' && v !== null)) {
      return JSON.stringify(v);
    }
    return v;
  }

  /**
   * Shim a raw `@libsql/client` instance to the TursoClient interface.
   * @libsql/client uses `execute({ sql, args })` while TursoClient expects
   * `prepare(sql).run(...args)` / `.all(...args)`.
   */
  private shimLibsqlClient(client: LibsqlClient): TursoClient {
    return {
      prepare(sql: string): TursoStatement {
        return {
          async run(...args: unknown[]) {
            const result = await client.execute({ sql, args });
            return {
              changes: result.rowsAffected,
              lastInsertRowid: result.lastInsertRowid
            };
          },
          async all(...args: unknown[]) {
            const result = await client.execute({ sql, args });
            // libSQL returns rows as plain objects keyed by column name. Drop the
            // numeric-indexed entries so JSON.stringify yields clean output.
            return result.rows.map((row: unknown) => {
              const obj: Record<string, unknown> = {};
              const rowObj = row as Record<string, unknown>;
              for (const col of result.columns) obj[col] = rowObj[col];
              return obj;
            });
          }
        };
      },
      close(): void {
        client.close();
      }
    };
  }
}
