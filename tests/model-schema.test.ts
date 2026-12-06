import { describe, it, expect } from 'vitest';
import { normalizeModelIndexes } from '../src/model-schema.js';

describe('normalizeModelIndexes', () => {
  it('keeps a valid single-column string keyPath unchanged', () => {
    const indexes = normalizeModelIndexes(
      [{ name: 'idx_users_email', keyPath: 'email', unique: true }],
      'users'
    );

    expect(indexes).toEqual([
      { name: 'idx_users_email', keyPath: 'email', unique: true }
    ]);
  });

  it('keeps a valid composite keyPath unchanged', () => {
    const indexes = normalizeModelIndexes(
      [{ name: 'idx_users_tenant_email', keyPath: ['tenantId', 'email'], unique: true }],
      'users'
    );

    expect(indexes).toEqual([
      { name: 'idx_users_tenant_email', keyPath: ['tenantId', 'email'], unique: true }
    ]);
  });

  it('falls back to legacy columns when keyPath is absent', () => {
    const indexes = normalizeModelIndexes(
      [{ name: 'idx_users_tenant_email', columns: ['tenantId', 'email'] }],
      'users'
    );

    expect(indexes).toEqual([
      { name: 'idx_users_tenant_email', keyPath: ['tenantId', 'email'], unique: false }
    ]);
  });

  it('rejects a composite keyPath containing a non-string member', () => {
    expect(() =>
      normalizeModelIndexes(
        [{ name: 'idx_users_tenant_email', keyPath: ['tenantId', 42, 'email'] }],
        'users'
      )
    ).toThrow(/Invalid keyPath for index "idx_users_tenant_email" on table "users"/);
  });

  it('rejects a composite keyPath containing null and empty members', () => {
    expect(() =>
      normalizeModelIndexes([{ keyPath: [null, ''] }], 'accounts')
    ).toThrow(/Invalid keyPath for an index on table "accounts"/);
  });

  it('rejects a malformed composite keyPath instead of dropping the index', () => {
    expect(() =>
      normalizeModelIndexes(
        [{ name: 'idx_accounts_tenant_email', keyPath: [null, ''], columns: ['tenantId', 'email'], unique: true }],
        'accounts'
      )
    ).toThrow(/member at position 0 is null/);
  });
});
