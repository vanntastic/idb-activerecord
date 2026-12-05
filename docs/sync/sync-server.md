# Sync Server

`SyncServer` is a ready-to-use HTTP server for sync adapters. It provides REST endpoints for schema operations, pull/push, and soft deletes. Adapter-agnostic — works with any sync adapter.

**Note:** `SyncServer` is Node.js-only and must be imported directly. The default health endpoint is already provided; if you override it, your handler must end the response:

```typescript
import { createClient } from '@libsql/client';
import { TursoAdapter } from 'idb-activerecord/turso-adapter';
import { SyncServer } from 'idb-activerecord/sync-server';
import { verifySessionToken } from './auth'; // Implement with Clerk/Auth.js/etc.

const client = createClient({ url: 'libsql://my-db.turso.io', authToken });
const adapter = new TursoAdapter();
await adapter.connect({ client });

const server = new SyncServer({
  port: 3002,
  // Defaults to loopback. Set host explicitly only after configuring authentication.
  host: '127.0.0.1',
  adapter,
  // Required outside explicit local development mode. Verify the session with
  // Clerk/Auth.js/etc. and return the verified user id; never trust x-user-id.
  getSessionUser: async (req) => verifySessionToken(req),
  // Optional: customize routes
  routes: {
    health: async (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
    }
  }
});

await server.init();
```

**Security:** `/schema`, `/migrations`, and data routes require authentication unless `allowUnauthenticatedDevMode: true` is set. Development mode is intended only for loopback demos; do not expose it beyond localhost.

**Endpoints:**
- `GET /health` — health check
- `GET /schema/:table` — get table schema
- `POST /schema` — create/alter table
- `GET /:table` — pull records scoped to the authenticated owner (supports `since` and `include_deleted`; `owner_id` query override is available only in explicit unauthenticated local development mode)
- `POST /:table` — push records
- `DELETE /:table/:id` — soft delete
- `POST /migrations` — migrations (no-op by default)
