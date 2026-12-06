import { describe, it, expect, afterEach } from 'vitest';
import { ActiveRecord } from '../src/activerecord';
import { MockIDBDatabase } from './mocks/indexeddb';

describe('ActiveRecord', () => {
  describe('setDatabase', () => {
    it('should set the database connection', () => {
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
      }
      const mockDb = {} as IDBDatabase;
      TestModel.setDatabase(mockDb);
      expect((TestModel as any).db).toBe(mockDb);
    });
  });

  describe('validation', () => {
    it('should validate presence', async () => {
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static validates = {
          name: { presence: true }
        };
      }

      const record = Object.create(TestModel.prototype);
      Object.assign(record, { name: '' });
      
      const isValid = await record.isValid();
      expect(isValid).toBe(false);
      expect(record.errors).toContain('name cannot be blank');
    });

    it('should validate length minimum', async () => {
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static validates = {
          name: { length: { minimum: 3 } }
        };
      }

      const record = Object.create(TestModel.prototype);
      Object.assign(record, { name: 'ab' });
      
      const isValid = await record.isValid();
      expect(isValid).toBe(false);
      expect(record.errors.some((e: string) => e.includes('too short'))).toBe(true);
    });

    it('should validate format', async () => {
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static validates = {
          email: { format: /@/ }
        };
      }

      const record = Object.create(TestModel.prototype);
      Object.assign(record, { email: 'invalid' });
      
      const isValid = await record.isValid();
      expect(isValid).toBe(false);
      expect(record.errors).toContain('email is invalid');
    });

    it('should pass valid data', async () => {
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static validates = {
          name: { presence: true, length: { minimum: 2 } },
          email: { format: /@/ }
        };
      }

      const record = Object.create(TestModel.prototype);
      Object.assign(record, { name: 'Test', email: 'test@example.com' });
      
      const isValid = await record.isValid();
      expect(isValid).toBe(true);
      expect(record.errors.length).toBe(0);
    });

    it('should validate length maximum', async () => {
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static validates = {
          name: { length: { maximum: 5 } }
        };
      }

      const record = Object.create(TestModel.prototype);
      Object.assign(record, { name: 'toolong' });
      
      const isValid = await record.isValid();
      expect(isValid).toBe(false);
      expect(record.errors.some((e: string) => e.includes('too long'))).toBe(true);
    });
  });

  describe('callbacks', () => {
    it('should call beforeCreate callback', async () => {
      let beforeCreateCalled = false;
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static beforeCreate = (record: any) => {
          beforeCreateCalled = true;
          record.createdAt = new Date();
        };
      }

      const data = { name: 'Test' };
      (TestModel as any).beforeCreate?.(data);
      expect(beforeCreateCalled).toBe(true);
      expect(data.createdAt).toBeDefined();
    });

    it('should call afterCreate callback', async () => {
      let afterCreateCalled = false;
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static afterCreate = (record: any) => {
          afterCreateCalled = true;
        };
      }

      const record = { name: 'Test' };
      (TestModel as any).afterCreate?.(record);
      expect(afterCreateCalled).toBe(true);
    });

    it('should call beforeUpdate callback', async () => {
      let beforeUpdateCalled = false;
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static beforeUpdate = (record: any) => {
          beforeUpdateCalled = true;
        };
      }

      const record = { name: 'Test' };
      (TestModel as any).beforeUpdate?.(record);
      expect(beforeUpdateCalled).toBe(true);
    });

    it('should call afterUpdate callback', async () => {
      let afterUpdateCalled = false;
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static afterUpdate = (record: any) => {
          afterUpdateCalled = true;
        };
      }

      const record = { name: 'Test' };
      (TestModel as any).afterUpdate?.(record);
      expect(afterUpdateCalled).toBe(true);
    });

    it('should call beforeDestroy callback', async () => {
      let beforeDestroyCalled = false;
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static beforeDestroy = (record: any) => {
          beforeDestroyCalled = true;
        };
      }

      const record = { name: 'Test' };
      (TestModel as any).beforeDestroy?.(record);
      expect(beforeDestroyCalled).toBe(true);
    });

    it('should call afterDestroy callback', async () => {
      let afterDestroyCalled = false;
      class TestModel extends ActiveRecord<any> {
        static tableName = 'test_models';
        static afterDestroy = (record: any) => {
          afterDestroyCalled = true;
        };
      }

      const record = { name: 'Test' };
      (TestModel as any).afterDestroy?.(record);
      expect(afterDestroyCalled).toBe(true);
    });
  });

  describe('getColumnDefs', () => {
    it('returns null when no columns are declared', () => {
      class NoSchema extends ActiveRecord<any> {
        static tableName = 'no_schema';
      }
      expect(NoSchema.getColumnDefs()).toBeNull();
    });

    it('normalizes declared columns into ColumnDef array with defaults', () => {
      class Task extends ActiveRecord<any> {
        static tableName = 'tasks';
        static columns = {
          title: { type: 'string', nullable: false },
          priority: { type: 'integer', default: 0 },
          done: {} // type defaults to 'string', nullable defaults to true
        };
      }
      const cols = Task.getColumnDefs()!;
      expect(cols).toHaveLength(3);

      const title = cols.find(c => c.name === 'title')!;
      expect(title.type).toBe('string');
      expect(title.nullable).toBe(false);

      const priority = cols.find(c => c.name === 'priority')!;
      expect(priority.type).toBe('integer');
      expect(priority.default).toBe(0);
      expect(priority.nullable).toBe(true);

      const done = cols.find(c => c.name === 'done')!;
      expect(done.type).toBe('string');
      expect(done.nullable).toBe(true);
      expect(done.default).toBeUndefined();
    });

    it('preserves primaryKey and autoIncrement flags', () => {
      class Custom extends ActiveRecord<any> {
        static tableName = 'custom';
        static columns = {
          uuid: { type: 'string', primaryKey: true, nullable: false },
          seq: { type: 'integer', autoIncrement: true }
        };
      }
      const cols = Custom.getColumnDefs()!;
      expect(cols.find(c => c.name === 'uuid')!.primaryKey).toBe(true);
      expect(cols.find(c => c.name === 'seq')!.autoIncrement).toBe(true);
    });

    it('normalizes legacy array-shaped column declarations without numeric keys', () => {
      class LegacyGenerated extends ActiveRecord<any> {
        static tableName = 'legacy_generated';
        static columns = [
          { name: 'title', type: 'string', nullable: false },
          { name: 'priority', type: 'integer', default: 0 }
        ] as any;
      }

      const cols = LegacyGenerated.getColumnDefs()!;
      expect(cols.map(c => c.name)).toEqual(['title', 'priority']);
      expect(cols.find(c => c.name === 'title')!.nullable).toBe(false);
      expect(cols.find(c => c.name === 'priority')!.default).toBe(0);
      expect(cols.some(c => c.name === '0')).toBe(false);
    });
  });

  describe('change listener (auto-sync hook)', () => {
    afterEach(() => {
      ActiveRecord.setChangeListener(null);
    });

    function makeDbWithSyncStores(): IDBDatabase {
      const db = new MockIDBDatabase('test', 1) as unknown as IDBDatabase;
      (db as any).createObjectStore('__sync_changes', { keyPath: 'id', autoIncrement: true });
      (db as any).createObjectStore('items', { keyPath: 'id', autoIncrement: true });
      return db;
    }

    it('invokes the change listener with the table name after a sync-tracked create', async () => {
      class Item extends ActiveRecord<any> {
        static tableName = 'items';
        static enableSync = true;
      }
      Item.setDatabase(makeDbWithSyncStores());

      const calls: string[] = [];
      ActiveRecord.setChangeListener((table) => calls.push(table));

      await Item.create({ title: 'A' });
      // Wait for tx commit (mock fires oncomplete after ~5ms)
      await new Promise(r => setTimeout(r, 30));

      expect(calls).toContain('items');
    });

    it('does not invoke the listener when enableSync is false', async () => {
      class Local extends ActiveRecord<any> {
        static tableName = 'items';
        // enableSync defaults to false
      }
      Local.setDatabase(makeDbWithSyncStores());

      const calls: string[] = [];
      ActiveRecord.setChangeListener((table) => calls.push(table));

      await Local.create({ title: 'A' });
      await new Promise(r => setTimeout(r, 30));

      expect(calls).toHaveLength(0);
    });

    it('setChangeListener(null) removes the listener', async () => {
      class Item extends ActiveRecord<any> {
        static tableName = 'items';
        static enableSync = true;
      }
      Item.setDatabase(makeDbWithSyncStores());

      const calls: string[] = [];
      ActiveRecord.setChangeListener((table) => calls.push(table));
      ActiveRecord.setChangeListener(null);

      await Item.create({ title: 'A' });
      await new Promise(r => setTimeout(r, 30));

      expect(calls).toHaveLength(0);
    });

    it('listener errors do not break the change-logging path', async () => {
      class Item extends ActiveRecord<any> {
        static tableName = 'items';
        static enableSync = true;
      }
      Item.setDatabase(makeDbWithSyncStores());

      ActiveRecord.setChangeListener(() => {
        throw new Error('listener boom');
      });

      // Should not throw
      await expect(Item.create({ title: 'A' })).resolves.toBeDefined();
      await new Promise(r => setTimeout(r, 30));
    });
  });
});
