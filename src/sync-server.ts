// Sync Server
// Provides a ready-to-use HTTP server for sync adapters with REST endpoints
// for schema operations, pull/push, and soft deletes. Adapter-agnostic.

import http from 'node:http';
import type { BaseAdapter } from './sync-adapter.js';

export interface SyncServerConfig {
  /** Port to listen on (default: 3002) */
  port?: number;
  /** Host/interface to bind to (default: 127.0.0.1). Do not use 0.0.0.0 without authentication. */
  host?: string;
  /** Adapter to use for storage operations */
  adapter: BaseAdapter;
  /** Custom route handlers (override defaults) */
  routes?: SyncServerRoutes;
  /**
   * Optional server-side session user resolver for authentication.
   * Return userId string, { userId: string }, or null if unauthenticated.
   */
  getSessionUser?: (req: http.IncomingMessage) => Promise<string | { userId: string } | null | undefined> | string | { userId: string } | null | undefined;
  /** Alias for getSessionUser */
  auth?: (req: http.IncomingMessage) => Promise<string | { userId: string } | null | undefined> | string | { userId: string } | null | undefined;
  /**
   * If true, allows requests without an authenticated session.
   */
  allowUnauthenticatedDevMode?: boolean;
  defaultOwnerId?: string;
}

export interface SyncServerRoutes {
  /** Override GET /health */
  health?: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void;
  /** Override GET /schema/:table */
  getSchema?: (req: http.IncomingMessage, res: http.ServerResponse, table: string) => Promise<void> | void;
  /** Override POST /schema */
  postSchema?: (req: http.IncomingMessage, res: http.ServerResponse, body: any) => Promise<void> | void;
  /** Override POST /migrations */
  postMigrations?: (req: http.IncomingMessage, res: http.ServerResponse, body: any) => Promise<void> | void;
  /** Override GET /:table */
  getTable?: (req: http.IncomingMessage, res: http.ServerResponse, table: string, url: URL) => Promise<void> | void;
  /** Override POST /:table */
  postTable?: (req: http.IncomingMessage, res: http.ServerResponse, table: string, records: any[]) => Promise<void> | void;
  /** Override DELETE /:table/:id */
  deleteItem?: (req: http.IncomingMessage, res: http.ServerResponse, table: string, id: string) => Promise<void> | void;
}

const TABLE_RE = /^[a-z_][a-z0-9_]*$/i;

function sendJson(res: http.ServerResponse, status: number, data: unknown, extraHeaders: Record<string, string> = {}): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export class SyncServer {
  private server?: http.Server;
  private port: number;
  private host: string;
  private adapter: BaseAdapter;
  private routes: SyncServerRoutes;
  private config: SyncServerConfig;

  constructor(config: SyncServerConfig) {
    this.config = config;
    this.port = config.port ?? 3002;
    this.host = config.host ?? '127.0.0.1';
    this.adapter = config.adapter;
    this.routes = config.routes ?? {};
  }

  async init(): Promise<void> {
    this.server = http.createServer(async (req, res) => {
      try {
        await this.handleRequest(req, res);
      } catch (err) {
        console.error('Request error:', err);
        sendJson(res, 500, { error: 'Internal server error' });
      }
    });

    return new Promise<void>((resolve) => {
      this.server!.listen(this.port, this.host, () => {
        if (!this.config.getSessionUser && !this.config.auth && !this.config.allowUnauthenticatedDevMode) {
          console.warn('SyncServer is running without authentication; data routes will return 401.');
        } else if (!this.config.getSessionUser && !this.config.auth) {
          console.warn('SyncServer is in unauthenticated development mode. Do not expose it beyond localhost.');
        }
        console.log(`\n🚀 Schema Server running at http://${this.host}:${this.port}`);
        console.log(`\nEndpoints:`);
        console.log(`  GET    /health`);
        console.log(`  GET    /schema/:table`);
        console.log(`  POST   /schema`);
        console.log(`  GET    /:table`);
        console.log(`  POST   /:table`);
        console.log(`  DELETE /:table/:id`);
        console.log(`  POST   /migrations`);
        console.log(`\nPress Ctrl+C to stop\n`);
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server!.close(() => resolve());
      });
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url!, `http://localhost:${this.port}`);
    const pathname = url.pathname;
    const method = req.method!;

    console.log(`${method} ${pathname}`);

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key'
      });
      res.end();
      return;
    }

    // GET /health
    if (pathname === '/health' && method === 'GET') {
      if (this.routes.health) {
        return this.routes.health(req, res);
      }
      return sendJson(res, 200, { status: 'ok', timestamp: new Date().toISOString() });
    }

    let ownerId: string | null = null;
    const authFn = this.config.getSessionUser || this.config.auth;
    if (authFn) {
      const user = await authFn(req);
      if (typeof user === 'string' && user.length > 0) {
        ownerId = user;
      } else if (user && typeof user === 'object' && typeof user.userId === 'string' && user.userId.length > 0) {
        ownerId = user.userId;
      }
    }

    if (!ownerId) {
      if (!this.config.allowUnauthenticatedDevMode) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }
      ownerId = this.config.defaultOwnerId || url.searchParams.get('owner_id') || 'demo';
    }

    // GET /schema/:table
    if (pathname.startsWith('/schema/') && method === 'GET') {
      const table = pathname.slice('/schema/'.length);
      if (!TABLE_RE.test(table)) return sendJson(res, 400, { error: 'Invalid table name' });
      if (this.routes.getSchema) {
        return this.routes.getSchema(req, res, table);
      }
      try {
        const schema = await this.adapter.getRemoteSchema(table);
        return sendJson(res, 200, schema);
      } catch (err) {
        console.error('Error getting remote schema:', err);
        return sendJson(res, 500, { error: 'Internal server error' });
      }
    }

    // POST /schema
    if (pathname === '/schema' && method === 'POST') {
      const body = await readBody(req);
      const table = body.name ?? body.table;
      if (!TABLE_RE.test(table || '')) {
        return sendJson(res, 400, { error: 'Invalid or missing table name' });
      }
      const columns = Array.isArray(body.columns) ? body.columns : [];
      if (columns.length === 0) return sendJson(res, 400, { error: 'columns array is required' });
      if (this.routes.postSchema) {
        return this.routes.postSchema(req, res, body);
      }
      try {
        await this.adapter.ensureTable(table, columns);
        return sendJson(res, 200, { table, ensured: true });
      } catch (err) {
        console.error('Error ensuring table schema:', err);
        return sendJson(res, 500, { error: 'Internal server error' });
      }
    }

    // POST /migrations
    if (pathname === '/migrations' && method === 'POST') {
      const body = await readBody(req);
      if (this.routes.postMigrations) {
        return this.routes.postMigrations(req, res, body);
      }
      return sendJson(res, 200, { applied: true, version: body.version, note: 'no-op by default' });
    }

    // GET /:table
    const tableMatch = pathname.match(/^\/([a-z_][a-z0-9_]*)$/i)?.[1];
    if (tableMatch && method === 'GET') {
      if (this.routes.getTable) {
        return this.routes.getTable(req, res, tableMatch, url);
      }
      const since = url.searchParams.get('since');
      if (since && Number.isNaN(new Date(since).getTime())) {
        return sendJson(res, 400, { error: 'Invalid since parameter' });
      }
      const includeDeleted = url.searchParams.get('include_deleted') === 'true';
      const sinceSeqParam = url.searchParams.get('since_seq');
      const sinceSeq = sinceSeqParam !== null ? Number(sinceSeqParam) : undefined;
      if (sinceSeq !== undefined && (!Number.isInteger(sinceSeq) || sinceSeq < 0)) {
        return sendJson(res, 400, { error: 'Invalid since_seq parameter' });
      }
      try {
        const rows = await this.adapter.pull({
          table: tableMatch,
          since: since ? new Date(since) : undefined,
          sinceSeq,
          where: ownerId ? { owner_id: ownerId } : undefined,
          includeDeleted
        });
        const serverSeq = typeof (rows as any).serverSeq === 'number' ? (rows as any).serverSeq : 0;
        return sendJson(res, 200, rows, { 'X-Sync-Seq': String(serverSeq) });
      } catch (err) {
        console.error('Error pulling records:', err);
        return sendJson(res, 500, { error: 'Internal server error' });
      }
    }

    // POST /:table
    if (tableMatch && method === 'POST') {
      const body = await readBody(req);
      const records = Array.isArray(body) ? body : [body];
      for (const r of records) {
        if (r && typeof r === 'object') {
          r.owner_id = (authFn && ownerId) ? ownerId : (r.owner_id || ownerId || 'demo');
        }
      }
      if (this.routes.postTable) {
        return this.routes.postTable(req, res, tableMatch, records);
      }
      try {
        const result = await this.adapter.push(records, { table: tableMatch });
        return sendJson(res, 200, {
          pushed: result.pushed,
          rejected: result.errors.map((e) => ({
            id: (e.record as any)?.id,
            reason: e.error
          }))
        });
      } catch (err) {
        console.error('Error pushing records:', err);
        return sendJson(res, 500, { error: 'Internal server error' });
      }
    }

    // DELETE /:table/:id
    const itemMatch = pathname.match(/^\/([a-z_][a-z0-9_]*)\/([^\/]+)$/i);
    if (itemMatch && method === 'DELETE') {
      const [, table, idStr] = itemMatch;
      if (this.routes.deleteItem) {
        return this.routes.deleteItem(req, res, table, idStr);
      }
      try {
        const existingRows = await this.adapter.pull({
          table,
          where: { owner_id: ownerId, id: idStr },
          includeDeleted: true,
          limit: 1
        });
        const existing = (existingRows as any[]).find(row => String(row.id) === String(idStr));
        if (!existing) {
          return sendJson(res, 404, { error: 'Not Found' });
        }
        const now = new Date().toISOString();
        const result = await this.adapter.push([{
          ...existing,
          id: idStr,
          _deletedAt: now,
          _version: ((existing._version as number) || 0) + 1,
          updatedAt: now,
          owner_id: ownerId
        } as any], { table });
        const writeError = result.errors[0]?.error;
        return sendJson(res, writeError ? 409 : 200, { deleted: result.pushed, ...(writeError ? { error: writeError } : {}) });
      } catch (err) {
        console.error('Error deleting record:', err);
        return sendJson(res, 500, { error: 'Internal server error' });
      }
    }

    sendJson(res, 404, { error: 'Not Found', path: pathname, method });
  }
}
