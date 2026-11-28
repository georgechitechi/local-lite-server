import {
  quoteIdent,
  type SqlDialect,
  type SqlExecutor,
} from 'local-lite/server';
import { fetchDeltaChangePage } from '../core/changes.js';
import { loadModuleObject, resolveProjectFile } from '../core/resolve.js';
import { clampLimit } from '../core/sql.js';
import {
  resolveOwnerColumn,
  type RuleContext,
  type RowPredicate,
  type RulesDictionary,
} from './rules.js';
import type { SchemaDictionary, SchemaFieldType } from './schema.js';
import { ClientError, fromDbRow, toDbValue } from './tableStorage.js';

export type LensFilterValue =
  | string
  | number
  | boolean
  | null
  | Array<string | number>;

export type LensFilter = Record<string, LensFilterValue>;

export interface LensContext {
  auth: RuleContext;
}

export interface LensDefinition<TArgs = Record<string, unknown>> {
  table: string;
  columns?: string[];
  where?: (ctx: LensContext, args: TArgs) => LensFilter | Promise<LensFilter>;
  authorize?: (ctx: LensContext, args: TArgs) => boolean | Promise<boolean>;
}

export type LensRegistry = Map<string, LensDefinition<any>>;

/** Defines a single declarative Sync Lens for scoped, RLS-enforced delta sync. */
export function defineLens<TArgs = Record<string, unknown>>(
  def: LensDefinition<TArgs>,
): LensDefinition<TArgs> {
  if (!def.table || typeof def.table !== 'string') {
    throw new Error('defineLens requires a valid "table" name.');
  }
  return def;
}

/** Builds a LensRegistry from a named dictionary of lens definitions. */
export function defineLenses(
  input: Record<string, LensDefinition<any>>,
): LensRegistry {
  const registry: LensRegistry = new Map();
  for (const [name, def] of Object.entries(input)) {
    if (def) registry.set(name, defineLens(def));
  }
  return registry;
}

export function resolveLensesFile(
  explicit?: string,
  cwd = process.cwd(),
): string | null {
  return resolveProjectFile(
    explicit,
    'LENSES_PATH',
    ['lenses.mjs', 'src/lenses.ts', 'lenses.ts'],
    cwd,
  );
}

export async function loadLensesFile(file: string): Promise<LensRegistry> {
  const mod = await loadModuleObject<LensRegistry | Record<string, LensDefinition<any>>>(
    file,
    'must export default defineLenses({ ... }).',
    { allowMap: true },
  );
  return mod instanceof Map ? mod : defineLenses(mod);
}

export interface CompiledSqlFilter {
  clauses: string[];
  params: unknown[];
  denied: boolean;
  needsJsCheck: boolean;
}

/**
 * Compiles declarative rule presets (`authenticated`, `admin`, `none`, `owner`,
 * `owner:<col>`) into SQL WHERE clauses so DB indexes filter rows before Node.
 */
export function compileRlsSqlFilter(
  rule: RowPredicate | undefined,
  auth: RuleContext,
  fields: Record<string, SchemaFieldType>,
  dialect: SqlDialect,
): CompiledSqlFilter {
  if (!rule || auth.isAdmin) {
    return { clauses: [], params: [], denied: false, needsJsCheck: false };
  }
  const preset = rule.__rulePreset;
  if (!preset) {
    return { clauses: [], params: [], denied: false, needsJsCheck: true };
  }
  const q = (col: string) => quoteIdent(col, dialect);

  if (preset === 'none' || preset === 'admin') {
    return { clauses: [], params: [], denied: true, needsJsCheck: false };
  }
  if (preset === 'authenticated') {
    return auth.userId
      ? { clauses: [], params: [], denied: false, needsJsCheck: false }
      : { clauses: [], params: [], denied: true, needsJsCheck: false };
  }
  if (!auth.userId) {
    return { clauses: [], params: [], denied: true, needsJsCheck: false };
  }
  if (preset === 'owner' || preset.startsWith('owner:')) {
    const col = resolveOwnerColumn(preset, (c) => Object.hasOwn(fields, c));
    if (!col) {
      return { clauses: [], params: [], denied: true, needsJsCheck: false };
    }
    return {
      clauses: [`${q(col)} = ?`],
      params: [auth.userId],
      denied: false,
      needsJsCheck: false,
    };
  }
  return { clauses: [], params: [], denied: false, needsJsCheck: true };
}

/** Compiles a lens `where` filter dictionary into parameterized SQL WHERE clauses. */
export function compileLensWhereSql(
  where: LensFilter,
  fields: Record<string, SchemaFieldType>,
  dialect: SqlDialect,
): { clauses: string[]; params: unknown[]; empty: boolean } {
  const q = (col: string) => quoteIdent(col, dialect);
  const clauses: string[] = [];
  const params: unknown[] = [];

  for (const [col, val] of Object.entries(where)) {
    if (col !== 'id' && !Object.hasOwn(fields, col)) {
      throw new ClientError(`Unknown lens filter column "${col}".`);
    }
    const fieldType: SchemaFieldType =
      col === 'id' ? 'string' : fields[col];
    if (val === null) {
      clauses.push(`${q(col)} IS NULL`);
    } else if (Array.isArray(val)) {
      if (val.length === 0) {
        return { clauses: [], params: [], empty: true };
      }
      clauses.push(`${q(col)} IN (${val.map(() => '?').join(', ')})`);
      for (const item of val) {
        params.push(toDbValue(fieldType, item, dialect));
      }
    } else {
      clauses.push(`${q(col)} = ?`);
      params.push(toDbValue(fieldType, val, dialect));
    }
  }
  return { clauses, params, empty: false };
}

function projectColumns(
  row: Record<string, any>,
  columns?: string[],
): Record<string, any> {
  if (!columns || columns.length === 0) return row;
  const out: Record<string, any> = {
    updated_at: row.updated_at,
    deleted: row.deleted,
  };
  for (const col of columns) {
    if (Object.hasOwn(row, col)) out[col] = row[col];
  }
  return out;
}

export interface LensDeltasResult {
  changes: {
    timestamp: number;
    changes: Array<{
      tableName: string;
      rowId: string;
      operation: 'UPDATE' | 'DELETE';
      payload: Record<string, any> | null;
      timestamp: number;
    }>;
  };
  cursor: number;
  hasMore: boolean;
  resyncRequired?: boolean;
  minCheckpoint?: number;
  serverTime: number;
}

export async function getLensDeltas(opts: {
  db: SqlExecutor;
  schema: SchemaDictionary;
  rules: RulesDictionary;
  lens: LensDefinition<any>;
  args: Record<string, unknown>;
  since: number;
  limit?: number;
  auth: RuleContext;
  changesTable?: string;
}): Promise<LensDeltasResult> {
  const { db, schema, rules, lens, args, since, auth } = opts;
  const fields = Object.hasOwn(schema, lens.table)
    ? schema[lens.table]
    : undefined;
  if (!fields) {
    throw new ClientError(`Lens references unknown table "${lens.table}".`);
  }

  if (lens.authorize && !(await lens.authorize({ auth }, args))) {
    throw new ClientError('Lens access denied.');
  }

  const checkpoint =
    Number.isFinite(since) && since >= 0 ? Math.floor(since) : 0;
  const empty: LensDeltasResult = {
    changes: { timestamp: checkpoint, changes: [] },
    cursor: checkpoint,
    hasMore: false,
    serverTime: Date.now(),
  };

  const readRule = !auth.isAdmin
    ? (rules[lens.table] ?? rules['*'])?.read
    : undefined;
  const rlsSql = compileRlsSqlFilter(readRule, auth, fields, db.dialect);
  if (rlsSql.denied) return empty;

  const lensFilter = lens.where ? await lens.where({ auth }, args) : {};
  const lensSql = compileLensWhereSql(lensFilter, fields, db.dialect);
  if (lensSql.empty) return empty;

  const extraClauses = [...lensSql.clauses, ...rlsSql.clauses];
  const page = await fetchDeltaChangePage({
    db,
    tables: [lens.table],
    checkpoint,
    limit: clampLimit(opts.limit, 500, 2000),
    changesTable: opts.changesTable,
    extraWhere: extraClauses.length ? ` AND ${extraClauses.join(' AND ')}` : '',
    extraParams: [...lensSql.params, ...rlsSql.params],
  });
  if (page.resync) return page.resync;
  if (page.empty) return empty;

  const changes: LensDeltasResult['changes']['changes'] = [];
  for (const entry of page.entries) {
    const row = page.rows.get(`${entry.table}\u0000${entry.id}`);
    const gone = !row || Boolean(row.deleted);
    const payload = row
      ? projectColumns(fromDbRow(fields, row), lens.columns)
      : null;

    if (rlsSql.needsJsCheck && readRule) {
      const subject = { id: entry.id, ...(payload ?? { deleted: true }) };
      if (!(await readRule(auth, subject))) continue;
    }

    changes.push({
      tableName: lens.table,
      rowId: entry.id,
      operation: gone ? 'DELETE' : 'UPDATE',
      payload,
      timestamp: entry.ts,
    });
  }

  return {
    changes: { timestamp: page.cursor, changes },
    cursor: page.cursor,
    hasMore: page.hasMore,
    serverTime: Date.now(),
  };
}

export interface LensSnapshotResult {
  checkpoint: number;
  rows: Array<Record<string, any>>;
}

/**
 * Exports a consistent snapshot of all non-deleted rows matching a Sync Lens
 * at a single `REPEATABLE READ` checkpoint so new clients can bootstrap without
 * replaying historical `_server_changes`.
 */
export async function getLensSnapshot(opts: {
  db: SqlExecutor;
  schema: SchemaDictionary;
  rules: RulesDictionary;
  lens: LensDefinition<any>;
  args: Record<string, unknown>;
  auth: RuleContext;
  clockTable?: string;
}): Promise<LensSnapshotResult> {
  const { db, schema, rules, lens, args, auth } = opts;
  const fields = Object.hasOwn(schema, lens.table)
    ? schema[lens.table]
    : undefined;
  if (!fields) {
    throw new ClientError(`Lens references unknown table "${lens.table}".`);
  }
  if (lens.authorize && !(await lens.authorize({ auth }, args))) {
    throw new ClientError('Lens access denied.');
  }

  const readRule = !auth.isAdmin
    ? (rules[lens.table] ?? rules['*'])?.read
    : undefined;
  const rlsSql = compileRlsSqlFilter(readRule, auth, fields, db.dialect);
  if (rlsSql.denied) return { checkpoint: 0, rows: [] };

  const lensFilter = lens.where ? await lens.where({ auth }, args) : {};
  const lensSql = compileLensWhereSql(lensFilter, fields, db.dialect);
  if (lensSql.empty) return { checkpoint: 0, rows: [] };

  const q = (name: string) => quoteIdent(name, db.dialect);
  const clockTable = opts.clockTable ?? '_server_sync_clock';
  const notDeleted = db.dialect === 'postgres' ? 'FALSE' : '0';
  const clauses = [
    `${q('deleted')} = ${notDeleted}`,
    ...lensSql.clauses,
    ...rlsSql.clauses,
  ];
  const params = [...lensSql.params, ...rlsSql.params];

  return db.withTransaction(async (tx) => {
    // Postgres requires SET TRANSACTION after BEGIN; MySQL InnoDB already defaults to REPEATABLE READ and errors if set mid-tx.
    if (tx.dialect === 'postgres') {
      await tx.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    }
    const clockRows = await tx.query<{ checkpoint?: number }>(
      `SELECT checkpoint FROM ${q(clockTable)} WHERE id = 1`,
    );
    const checkpoint = Number(clockRows[0]?.checkpoint ?? 0);
    const rawRows = await tx.query<Record<string, any>>(
      `SELECT * FROM ${q(lens.table)} WHERE ${clauses.join(' AND ')} ORDER BY ${q('updated_at')} ASC`,
      params,
    );

    const rows: Array<Record<string, any>> = [];
    for (const r of rawRows) {
      const normalized = {
        id: String(r.id),
        ...projectColumns(fromDbRow(fields, r), lens.columns),
      };
      if (rlsSql.needsJsCheck && readRule && !(await readRule(auth, normalized))) {
        continue;
      }
      rows.push(normalized);
    }
    return { checkpoint, rows };
  });
}

export {
  matchesLensEvent,
  streamLensSnapshot,
  subscribeLens,
} from './lensStream.js';
