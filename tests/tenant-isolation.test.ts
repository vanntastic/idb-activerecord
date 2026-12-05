import { describe, it, expect } from 'vitest';
import { SQLiteAdapter } from '../src/adapters/sqlite-adapter';
import { createSyncHandler } from '../src/server';

const DatabaseSync = (process as any).getBuiltinModule?.('node:sqlite')?.DatabaseSync;
const sqliteIt = DatabaseSync ? it : it.skip;

async function makeAdapter() {
  if (!DatabaseSync) throw new Error('node:sqlite is unavailable in this Node runtime');
  const db = new DatabaseSync(':memory:');
  const adapter = new SQLiteAdapter();
  await adapter.connect({ client: db as any });
  await adapter.ensureTable('tasks', [
    { name: 'id', type: 'string', primaryKey: true, nullable: false },
    { name: 'updatedAt', type: 'datetime', nullable: false },
    { name: 'version', type: 'integer', nullable: false, default: 1 },
    { name: 'deleted_at', type: 'datetime', nullable: true },
    { name: 'owner_id', type: 'string', nullable: true, default: 'demo' },
    { name: 'sync_seq', type: 'integer', nullable: false, default: 0 },
    { name: 'title', type: 'string', nullable: false }
  ]);
  return { db, adapter };
}

describe('tenant isolation against real SQLite upserts', () => {
  sqliteIt('uses monotonic server commit sequences so offline client timestamps cannot hide pushes', async () => {
    const { adapter } = await makeAdapter();
    const oldClientTime = '2020-01-01T00:00:00.000Z';

    await adapter.push([
      { id: 'first', title: 'first', _version: 1, owner_id: 'alice', updatedAt: oldClientTime } as any
    ], { table: 'tasks' });
    const firstPull = await adapter.pull<any>({ table: 'tasks', sinceSeq: 0, includeDeleted: true });
    expect(firstPull.map(r => r.id)).toEqual(['first']);
    const watermark = (firstPull as any).serverSeq;
    expect(watermark).toBe(1);

    await adapter.push([
      { id: 'offline-edit', title: 'offline edit', _version: 1, owner_id: 'alice', updatedAt: oldClientTime } as any
    ], { table: 'tasks' });
    const secondPull = await adapter.pull<any>({ table: 'tasks', sinceSeq: watermark, includeDeleted: true });
    expect(secondPull.map(r => r.id)).toEqual(['offline-edit']);
    expect((secondPull as any).serverSeq).toBe(2);
    expect(secondPull[0].updatedAt).toBe(oldClientTime);
    await adapter.disconnect();
  });

  sqliteIt('does not overwrite another tenant row even when the client inflates _version', async () => {
    const { db, adapter } = await makeAdapter();
    await adapter.push([
      { id: 'victim-1', title: 'victim', _version: 1, owner_id: 'alice', updatedAt: new Date().toISOString() } as any
    ], { table: 'tasks' });

    const attack = await adapter.push([
      { id: 'victim-1', title: 'attacker overwrite', _version: 999, owner_id: 'bob', updatedAt: new Date().toISOString() } as any
    ], { table: 'tasks' });

    expect(attack.pushed).toBe(0);
    expect(attack.conflicts).toBe(1);
    expect(attack.errors[0]!.error).toContain('tenant_conflict');
    const row = db.prepare('SELECT title, version, owner_id FROM tasks WHERE id = ?').get('victim-1') as any;
    expect(row).toMatchObject({ title: 'victim', version: 1, owner_id: 'alice' });
    await adapter.disconnect();
  });

  sqliteIt('uses a strictly increasing server version for honest optimistic concurrency', async () => {
    const { adapter } = await makeAdapter();
    await adapter.push([
      { id: 'task-1', title: 'v1', _version: 1, owner_id: 'alice', updatedAt: new Date().toISOString() } as any
    ], { table: 'tasks' });

    const replay = await adapter.push([
      { id: 'task-1', title: 'replay', _version: 1, owner_id: 'alice', updatedAt: new Date().toISOString() } as any
    ], { table: 'tasks' });
    expect(replay.pushed).toBe(0);
    expect(replay.conflicts).toBe(1);

    const update = await adapter.push([
      { id: 'task-1', title: 'v2', _version: 2, owner_id: 'alice', updatedAt: new Date().toISOString() } as any
    ], { table: 'tasks' });
    expect(update.pushed).toBe(1);
    const rows = await adapter.pull<any>({ table: 'tasks' });
    expect(rows[0].title).toBe('v2');
    await adapter.disconnect();
  });

  sqliteIt('does not let DELETE fabricate a tombstone over another tenant row', async () => {
    const { db, adapter } = await makeAdapter();
    await adapter.push([
      { id: 'victim-1', title: 'victim', _version: 1, owner_id: 'alice', updatedAt: new Date().toISOString() } as any
    ], { table: 'tasks' });

    const { handler } = createSyncHandler({
      adapter,
      getSessionUser: (req) => req.headers.get('x-test-user')
    });

    const bobDelete = await handler(new Request('http://localhost/tasks/victim-1', {
      method: 'DELETE',
      headers: { 'x-test-user': 'bob' }
    }));
    expect(bobDelete.status).toBe(404);

    let row = db.prepare('SELECT title, deleted_at, owner_id FROM tasks WHERE id = ?').get('victim-1') as any;
    expect(row.title).toBe('victim');
    expect(row.deleted_at).toBeNull();
    expect(row.owner_id).toBe('alice');

    const aliceDelete = await handler(new Request('http://localhost/tasks/victim-1', {
      method: 'DELETE',
      headers: { 'x-test-user': 'alice' }
    }));
    expect(aliceDelete.status).toBe(200);

    row = db.prepare('SELECT title, deleted_at, owner_id, version FROM tasks WHERE id = ?').get('victim-1') as any;
    expect(row.owner_id).toBe('alice');
    expect(row.version).toBe(2);
    expect(row.deleted_at).toBeTruthy();
    await adapter.disconnect();
  });
});
