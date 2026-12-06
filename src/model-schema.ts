export interface ModelColumnDeclaration {
  type?: string;
  nullable?: boolean;
  default?: unknown;
  primaryKey?: boolean;
  autoIncrement?: boolean;
}

export interface NormalizedModelColumn {
  name: string;
  type: string;
  nullable: boolean;
  default?: unknown;
  primaryKey?: boolean;
  autoIncrement?: boolean;
}

type ColumnEntry = [string, unknown];

function columnEntries(columns: object): ColumnEntry[] {
  if (Array.isArray(columns)) {
    return columns.flatMap((column) => {
      if (!column || typeof column !== 'object') return [];
      const name = (column as { name?: unknown }).name;
      return typeof name === 'string' && name.length > 0 ? [[name, column] as ColumnEntry] : [];
    });
  }
  return Object.entries(columns as Record<string, unknown>).filter(([name]) => name.length > 0);
}

export function normalizeColumnDeclarations(columns: unknown): NormalizedModelColumn[] | null {
  if (!columns || typeof columns !== 'object') return null;
  return columnEntries(columns).map(([name, rawDef]) => {
    const def = rawDef && typeof rawDef === 'object' ? rawDef as ModelColumnDeclaration : {};
    return {
      name,
      type: typeof def.type === 'string' ? def.type : 'string',
      nullable: typeof def.nullable === 'boolean' ? def.nullable : true,
      ...(def.default !== undefined ? { default: def.default } : {}),
      ...(def.primaryKey ? { primaryKey: true } : {}),
      ...(def.autoIncrement ? { autoIncrement: true } : {})
    };
  });
}

export interface NormalizedModelIndex {
  name: string;
  keyPath: string | string[];
  unique: boolean;
}

function stringsOnly(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((column): column is string => typeof column === 'string' && column.length > 0);
}

function normalizedIndexColumns(rawIndex: unknown, tableName: string): string[] {
  if (!rawIndex || typeof rawIndex !== 'object') return [];
  const index = rawIndex as { keyPath?: unknown; columns?: unknown; name?: unknown };
  if (typeof index.keyPath === 'string' && index.keyPath.length > 0) {
    return [index.keyPath];
  }
  if (Array.isArray(index.keyPath)) {
    const invalidPosition = index.keyPath.findIndex(
      (entry) => typeof entry !== 'string' || entry.length === 0
    );
    if (invalidPosition !== -1) {
      const offending = index.keyPath[invalidPosition];
      const offendingDescription = offending === undefined ? 'undefined' : JSON.stringify(offending);
      const indexDescription = typeof index.name === 'string' && index.name.length > 0
        ? `index "${index.name}"`
        : 'an index';
      throw new Error(
        `Invalid keyPath for ${indexDescription} on table "${tableName}": ` +
        `member at position ${invalidPosition} is ${offendingDescription}, but every keyPath member ` +
        `must be a non-empty string. Use a string or an array of non-empty column names, or omit ` +
        `keyPath and declare columns instead.`
      );
    }
    if (index.keyPath.length > 0) return [...index.keyPath];
  }
  return stringsOnly(index.columns);
}

export function normalizeModelIndexes(indexes: unknown, tableName: string): NormalizedModelIndex[] {
  if (!Array.isArray(indexes)) return [];
  return indexes.flatMap((rawIndex) => {
    const columns = normalizedIndexColumns(rawIndex, tableName);
    if (columns.length === 0) return [];
    const rawName = rawIndex && typeof rawIndex === 'object'
      ? (rawIndex as { name?: unknown }).name
      : undefined;
    const rawUnique = rawIndex && typeof rawIndex === 'object'
      ? (rawIndex as { unique?: unknown }).unique
      : undefined;
    const name = typeof rawName === 'string' && rawName.length > 0
      ? rawName
      : `idx_${tableName}_${columns.join('_')}`;
    return [{
      name,
      keyPath: columns.length === 1 ? columns[0] : [...columns],
      unique: Boolean(rawUnique)
    }];
  });
}
