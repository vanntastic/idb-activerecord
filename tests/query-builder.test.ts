import { describe, it, expect } from 'vitest';
import { QueryBuilder } from '../src/query-builder';
import { ActiveRecord } from '../src/activerecord';
import { MockIDBDatabase } from './mocks/indexeddb';

describe('QueryBuilder', () => {
  describe('where', () => {
    it('should add a condition', () => {
      const qb = new QueryBuilder<any>('test', null);
      const result = qb.where('name', '=', 'John');
      expect(result).toBe(qb);
      expect((qb as any).conditions).toHaveLength(1);
    });

    it('should support shorthand syntax', () => {
      const qb = new QueryBuilder<any>('test', null);
      qb.where('name', 'John');
      expect((qb as any).conditions[0]).toEqual({ field: 'name', operator: '=', value: 'John' });
    });

    it('should chain multiple where conditions', () => {
      const qb = new QueryBuilder<any>('test', null);
      qb.where('age', '>', 18).where('name', 'John');
      expect((qb as any).conditions).toHaveLength(2);
    });
  });

  describe('orderBy', () => {
    it('should add order clause', () => {
      const qb = new QueryBuilder<any>('test', null);
      const result = qb.orderBy('name', 'asc');
      expect(result).toBe(qb);
      expect((qb as any).orderByClause).toEqual({ field: 'name', direction: 'asc' });
    });

    it('should default to ascending order', () => {
      const qb = new QueryBuilder<any>('test', null);
      qb.orderBy('name');
      expect((qb as any).orderByClause).toEqual({ field: 'name', direction: 'asc' });
    });
  });

  describe('limit', () => {
    it('should add limit clause', () => {
      const qb = new QueryBuilder<any>('test', null);
      const result = qb.limit(10);
      expect(result).toBe(qb);
      expect((qb as any).limitValue).toBe(10);
    });
  });

  describe('chaining', () => {
    it('should support method chaining', () => {
      const qb = new QueryBuilder<any>('test', null);
      const result = qb.where('age', '>', 18).orderBy('name').limit(10);
      expect(result).toBe(qb);
      expect((qb as any).conditions).toHaveLength(1);
      expect((qb as any).orderByClause).toBeDefined();
      expect((qb as any).limitValue).toBe(10);
    });
  });

  describe('hydration', () => {
    class Task extends ActiveRecord<any> {
      static tableName = 'tasks';
      customMethod(): string { return 'hydrated'; }
    }

    function setupDb(): IDBDatabase {
      const db = new MockIDBDatabase('test', 1) as unknown as IDBDatabase;
      (db as any).createObjectStore('tasks', { keyPath: 'id', autoIncrement: true });
      const tx = db.transaction(['tasks'], 'readwrite');
      const store = tx.objectStore('tasks');
      store.add({ id: 1, title: 'A', owner_id: 'alice' });
      store.add({ id: 2, title: 'B', owner_id: 'alice' });
      store.add({ id: 3, title: 'C', owner_id: 'bob' });
      return db;
    }

    it('returns plain objects when no modelClass provided', async () => {
      const db = setupDb();
      const qb = new QueryBuilder<any>('tasks', db);
      const results = await qb.where('owner_id', '=', 'alice').all();
      expect(results).toHaveLength(2);
      // No model class, no instance methods
      expect((results[0] as any).customMethod).toBeUndefined();
    });

    it('hydrates results into model instances when modelClass provided', async () => {
      const db = setupDb();
      const qb = new QueryBuilder<any>('tasks', db, Task);
      const results = await qb.where('owner_id', '=', 'alice').all();
      expect(results).toHaveLength(2);
      // All results should be instances of Task with the customMethod
      for (const r of results) {
        expect(r).toBeInstanceOf(Task);
        expect((r as any).customMethod()).toBe('hydrated');
      }
    });

    it('static where() passes model class to QueryBuilder', async () => {
      const db = setupDb();
      Task.setDatabase(db);
      const qb = Task.where('owner_id', '=', 'alice');
      expect((qb as any).modelClass).toBe(Task);
    });
  });


  describe('model-backed mutation bookkeeping', () => {
    class SyncTask extends ActiveRecord<any> {
      static tableName = 'sync_tasks';
      static enableSync = true;
      static softDelete = true;
      static versioning = true;
      static timestamps = true;
    }

    function setupSyncDb() {
      const db = new MockIDBDatabase('test', 1) as unknown as IDBDatabase;
      (db as any).createObjectStore('sync_tasks', { keyPath: 'id' });
      const changeStore = (db as any).createObjectStore('__sync_changes', { keyPath: 'id', autoIncrement: true });
      changeStore.createIndex('table', 'table', { unique: false });
      changeStore.createIndex('synced', 'synced', { unique: false });
      SyncTask.setDatabase(db);
      SyncTask.setStorage(null);
      return db;
    }

    async function getAllRows(db: IDBDatabase, storeName: string): Promise<any[]> {
      return new Promise((resolve, reject) => {
        const req = db.transaction([storeName], 'readonly').objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result as any[]);
        req.onerror = () => reject(req.error);
      });
    }

    it('update() uses the hydrated model path so versioning and sync logging are preserved', async () => {
      const db = setupSyncDb();
      const store = db.transaction(['sync_tasks'], 'readwrite').objectStore('sync_tasks');
      store.add({ id: 'task-1', title: 'A', owner_id: 'alice', done: false, _version: 1 });
      await new Promise(r => setTimeout(r, 5));

      await new QueryBuilder<any>('sync_tasks', db, SyncTask)
        .where('owner_id', '=', 'alice')
        .update({ done: true });

      const rows = await getAllRows(db, 'sync_tasks');
      expect(rows[0].done).toBe(true);
      expect(rows[0]._version).toBe(2);
      expect(rows[0].updatedAt).toBeTruthy();

      await new Promise(r => setTimeout(r, 5));
      const changes = await getAllRows(db, '__sync_changes');
      expect(changes).toHaveLength(1);
      expect(changes[0].action).toBe('update');
      expect(changes[0].recordId).toBe('task-1');
    });

    it('destroyAll() uses destroy() so soft-delete version metadata and sync deletion are preserved', async () => {
      const db = setupSyncDb();
      const store = db.transaction(['sync_tasks'], 'readwrite').objectStore('sync_tasks');
      store.add({ id: 'task-1', title: 'A', owner_id: 'alice', _version: 1 });
      await new Promise(r => setTimeout(r, 5));

      await new QueryBuilder<any>('sync_tasks', db, SyncTask)
        .where('owner_id', '=', 'alice')
        .destroyAll();

      const rows = await getAllRows(db, 'sync_tasks');
      expect(rows[0]._deletedAt).toBeTruthy();
      expect(rows[0]._version).toBe(2);
      expect(rows[0].updatedAt).toBeTruthy();

      await new Promise(r => setTimeout(r, 5));
      const changes = await getAllRows(db, '__sync_changes');
      expect(changes).toHaveLength(1);
      expect(changes[0].action).toBe('delete');
    });

    it('filters tombstones even when the model uses hard-delete writes', async () => {
      class HardTask extends ActiveRecord<any> {
        static tableName = 'hard_tasks';
        static softDelete = false;
      }
      const db = new MockIDBDatabase('test', 1) as unknown as IDBDatabase;
      (db as any).createObjectStore('hard_tasks', { keyPath: 'id' });
      const store = db.transaction(['hard_tasks'], 'readwrite').objectStore('hard_tasks');
      store.add({ id: 'live', title: 'Live' });
      store.add({ id: 'remote-tombstone', title: 'Deleted', _deletedAt: new Date().toISOString() });
      await new Promise(r => setTimeout(r, 5));

      const rows = await new QueryBuilder<any>('hard_tasks', db, HardTask).all();
      expect(rows.map(r => r.id)).toEqual(['live']);
    });
  });
});
