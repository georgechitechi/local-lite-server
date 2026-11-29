import crypto from 'node:crypto';
import {
  buildUpsertSql,
  quoteIdent,
  type SqlExecutor,
} from 'local-lite/server';
import type { SchemaFieldType } from '../db/schema.js';
import { toDbValue } from '../db/tableStorage.js';

const SYSTEM_COLS = new Set(['id', 'updated_at', 'deleted']);

/** Locks and reads `_server_sync_clock` inside an active transaction. */
export async function lockClock(
  tx: SqlExecutor,
  clockTable = '_server_sync_clock',
): Promise<number> {
  const q = (n: string) => quoteIdent(n, tx.dialect);
  const clock = await tx.query<{ checkpoint: number }>(
    `SELECT checkpoint FROM ${q(clockTable)} WHERE id = 1 FOR UPDATE`,
  );
  return Number(clock[0]?.checkpoint ?? 0);
}

/** Appends a row entry to `_server_changes` with an already-computed timestamp. */
export async function appendChangeLog(
  tx: SqlExecutor,
  table: string,
  rowId: string,
  timestamp: number,
  changesTable = '_server_changes',
  projectId?: string | null,
  operation?: string | null,
): Promise<void> {
  const q = (n: string) => quoteIdent(n, tx.dialect);
  if (projectId) {
    await tx.execute(
      `INSERT INTO ${q(changesTable)} (table_name, row_id, operation, ${q('timestamp')}, project_id) VALUES (?, ?, ?, ?, ?)`,
      [table, rowId, operation ?? null, timestamp, projectId],
    );
  } else {
    await tx.execute(
      `INSERT INTO ${q(changesTable)} (table_name, row_id, operation, ${q('timestamp')}) VALUES (?, ?, ?, ?)`,
      [table, rowId, operation ?? null, timestamp],
    );
  }
}

/** Updates `_server_sync_clock` to `timestamp`. */
export async function commitClock(
  tx: SqlExecutor,
  timestamp: number,
  clockTable = '_server_sync_clock',
): Promise<void> {
  const q = (n: string) => quoteIdent(n, tx.dialect);
  await tx.execute(`UPDATE ${q(clockTable)} SET checkpoint = ? WHERE id = 1`, [
    timestamp,
  ]);
}

/** Advances `_server_sync_clock` inside an active transaction and logs to `_server_changes`. */
export async function recordChange(
  tx: SqlExecutor,
  table: string,
  rowId: string,
  changesTable = '_server_changes',
  clockTable = '_server_sync_clock',
  projectId?: string | null,
  operation?: string | null,
): Promise<number> {
  const prev = await lockClock(tx, clockTable);
  const ts = Math.max(Date.now(), prev + 1);
  await appendChangeLog(tx, table, rowId, ts, changesTable, projectId, operation);
  await commitClock(tx, ts, clockTable);
  return ts;
}

/** Upserts a row into a schema-defined table using dialect-safe column conversion. */
export async function upsertTableRow(
  tx: SqlExecutor,
  table: string,
  fields: Record<string, SchemaFieldType>,
  rowId: string,
  data: Record<string, any>,
  timestamp: number,
): Promise<void> {
  const dialect = tx.dialect;
  const autoCreatedAt =
    Object.hasOwn(fields, 'created_at') && data.created_at == null;
  const cols = Object.keys(fields).filter(
    (c) =>
      !SYSTEM_COLS.has(c) &&
      Object.hasOwn(data, c) &&
      !(autoCreatedAt && c === 'created_at'),
  );
  const insertCols = [
    'id',
    ...cols,
    'updated_at',
    'deleted',
    ...(autoCreatedAt ? ['created_at'] : []),
  ];
  const params: unknown[] = [
    rowId,
    ...cols.map((c) => toDbValue(fields[c], data[c], dialect)),
    timestamp,
    dialect === 'postgres' ? Boolean(data.deleted) : data.deleted ? 1 : 0,
    ...(autoCreatedAt
      ? [
          fields.created_at.startsWith('number')
            ? timestamp
            : new Date(timestamp).toISOString(),
        ]
      : []),
  ];
  await tx.execute(
    buildUpsertSql({
      table,
      conflictCols: ['id'],
      insertCols,
      updateCols: [...cols, 'updated_at', 'deleted'],
      dialect,
    }),
    params,
  );
}

/** Updates specified schema columns on an existing row. */
export async function patchTableRow(
  tx: SqlExecutor,
  table: string,
  fields: Record<string, SchemaFieldType>,
  rowId: string,
  patch: Record<string, any>,
  timestamp: number,
): Promise<void> {
  const q = (n: string) => quoteIdent(n, tx.dialect);
  const cols = Object.keys(fields).filter(
    (c) => !SYSTEM_COLS.has(c) && Object.hasOwn(patch, c),
  );
  const sets = [...cols.map((c) => `${q(c)} = ?`), `${q('updated_at')} = ?`];
  const params = [
    ...cols.map((c) => toDbValue(fields[c], patch[c], tx.dialect)),
    timestamp,
    rowId,
  ];
  await tx.execute(
    `UPDATE ${q(table)} SET ${sets.join(', ')} WHERE ${q('id')} = ?`,
    params,
  );
}

/** Soft-deletes or restores a row in a schema-defined table. */
export async function setRowDeleted(
  tx: SqlExecutor,
  table: string,
  rowId: string,
  deleted: boolean,
  timestamp: number,
): Promise<void> {
  const q = (n: string) => quoteIdent(n, tx.dialect);
  const delVal = tx.dialect === 'postgres' ? deleted : deleted ? 1 : 0;
  await tx.execute(
    `UPDATE ${q(table)} SET ${q('deleted')} = ?, ${q('updated_at')} = ? WHERE ${q('id')} = ?`,
    [delVal, timestamp, rowId],
  );
}

export function newRowId(raw?: unknown): string {
  return typeof raw === 'string' && raw.trim()
    ? raw.trim()
    : crypto.randomUUID();
}

/** Reads the compacted checkpoint floor from `_server_sync_clock` (0 if unset). */
export async function getCompactedFloor(
  db: SqlExecutor,
  clockTable = '_server_sync_clock',
): Promise<number> {
  const q = (n: string) => quoteIdent(n, db.dialect);
  try {
    const rows = await db.query<{ compacted_floor?: number }>(
      `SELECT compacted_floor FROM ${q(clockTable)} WHERE id = 1`,
    );
    return Number(rows[0]?.compacted_floor ?? 0);
  } catch {
    return 0;
  }
}

/**
 * Prunes `_server_changes` entries older than `cutoffTimestamp` (or `retentionDays`)
 * and advances `compacted_floor` so stale clients receive `resyncRequired: true`.
 */
export async function compactChangeLog(
  db: SqlExecutor,
  opts: {
    retentionDays?: number;
    cutoffTimestamp?: number;
    tombstoneTables?: string[];
    tombstoneRetentionDays?: number;
    changesTable?: string;
    clockTable?: string;
  } = {},
): Promise<{ deleted: number; compactedFloor: number; tombstonesPurged?: number }> {
  const changesTable = opts.changesTable ?? '_server_changes';
  const clockTable = opts.clockTable ?? '_server_sync_clock';
  const days = Math.max(1, opts.retentionDays ?? 30);
  const cutoff =
    opts.cutoffTimestamp ?? Date.now() - days * 86_400_000;
  const q = (n: string) => quoteIdent(n, db.dialect);
  const deletedVal = db.dialect === 'postgres' ? 'TRUE' : '1';

  return db.withTransaction(async (tx) => {
    const rows = await tx.query<{
      checkpoint: number;
      compacted_floor?: number;
    }>(
      `SELECT checkpoint, compacted_floor FROM ${q(clockTable)} WHERE id = 1 FOR UPDATE`,
    );
    const currentCheckpoint = Number(rows[0]?.checkpoint ?? 0);
    const prevFloor = Number(rows[0]?.compacted_floor ?? 0);
    const safeCutoff = Math.min(cutoff, currentCheckpoint);
    let deleted = 0;
    let compactedFloor = prevFloor;
    if (safeCutoff > prevFloor) {
      const res = await tx.execute(
        `DELETE FROM ${q(changesTable)} WHERE ${q('timestamp')} <= ?`,
        [safeCutoff],
      );
      await tx.execute(
        `UPDATE ${q(clockTable)} SET compacted_floor = ? WHERE id = 1`,
        [safeCutoff],
      );
      deleted = Number(res.affectedRows ?? 0);
      compactedFloor = safeCutoff;
    }

    let tombstonesPurged = 0;
    if (opts.tombstoneTables?.length && compactedFloor > 0) {
      const tombCutoff = Math.min(
        compactedFloor,
        opts.tombstoneRetentionDays != null
          ? Date.now() - Math.max(1, opts.tombstoneRetentionDays) * 86_400_000
          : compactedFloor,
      );
      for (const table of opts.tombstoneTables) {
        const res = await tx.execute(
          `DELETE FROM ${q(table)} WHERE ${q('deleted')} = ${deletedVal} AND ${q('updated_at')} <= ?`,
          [tombCutoff],
        );
        tombstonesPurged += Number(res.affectedRows ?? 0);
      }
    }

    return opts.tombstoneTables?.length
      ? { deleted, compactedFloor, tombstonesPurged }
      : { deleted, compactedFloor };
  });
}

export interface DeltaPageEntry {
  table: string;
  id: string;
  ts: number;
}

export interface DeltaPageResult {
  resync?: {
    changes: { timestamp: number; changes: any[] };
    cursor: number;
    hasMore: boolean;
    resyncRequired: true;
    minCheckpoint: number;
    serverTime: number;
  };
  empty: boolean;
  cursor: number;
  hasMore: boolean;
  entries: DeltaPageEntry[];
  rows: Map<string, Record<string, any>>;
}

/**
 * Shared delta-sync query pipeline used by `TableSyncStorage.getDeltas` and `getLensDeltas`:
 * checks `compacted_floor`, reads `_server_changes`, collapses repeated edits per row,
 * and batch-fetches current rows in chunks of 400.
 */
export async function fetchDeltaChangePage(opts: {
  db: SqlExecutor;
  tables: string[];
  checkpoint: number;
  limit: number;
  changesTable?: string;
  clockTable?: string;
  projectId?: string | null;
  extraWhere?: string;
  extraParams?: unknown[];
}): Promise<DeltaPageResult> {
  const {
    db,
    tables,
    checkpoint,
    limit,
    changesTable = '_server_changes',
    clockTable = '_server_sync_clock',
    projectId = null,
    extraWhere = '',
    extraParams = [],
  } = opts;
  const emptyResult: DeltaPageResult = {
    empty: true,
    cursor: checkpoint,
    hasMore: false,
    entries: [],
    rows: new Map(),
  };
  if (!tables.length) return emptyResult;

  const q = (n: string) => quoteIdent(n, db.dialect);
  const projectWhere = projectId ? 'project_id = ?' : 'project_id IS NULL';
  const projectParams = projectId ? [projectId] : [];
  const changesSql =
    `SELECT table_name, row_id, ${q('timestamp')} AS ts FROM ${q(changesTable)} ` +
    `WHERE ${q('timestamp')} > ? AND ${projectWhere} AND table_name IN (${tables.map(() => '?').join(', ')}) ` +
    `ORDER BY ${q('timestamp')} ASC LIMIT ${limit + 1}`;
  const changesParams = [checkpoint, ...projectParams, ...tables];

  const [compactedFloor, raw] = await Promise.all([
    checkpoint > 0 ? getCompactedFloor(db, clockTable) : Promise.resolve(0),
    db.query<{ table_name: string; row_id: string; ts: number }>(changesSql, changesParams),
  ]);

  if (compactedFloor > 0 && checkpoint > 0 && checkpoint < compactedFloor) {
    return {
      ...emptyResult,
      resync: {
        changes: { timestamp: compactedFloor, changes: [] },
        cursor: compactedFloor,
        hasMore: false,
        resyncRequired: true,
        minCheckpoint: compactedFloor,
        serverTime: Date.now(),
      },
    };
  }
  const hasMore = raw.length > limit;
  const page = hasMore ? raw.slice(0, limit) : raw;
  if (!page.length) return emptyResult;

  const latest = new Map<string, DeltaPageEntry>();
  for (const c of page) {
    const key = `${c.table_name}\u0000${c.row_id}`;
    latest.delete(key);
    latest.set(key, {
      table: c.table_name,
      id: String(c.row_id),
      ts: Number(c.ts),
    });
  }

  const byTable = new Map<string, string[]>();
  for (const e of latest.values()) {
    const ids = byTable.get(e.table) ?? [];
    ids.push(e.id);
    byTable.set(e.table, ids);
  }
  const rows = new Map<string, Record<string, any>>();
  const chunkQueries: Array<Promise<{ table: string; found: Record<string, any>[] }>> = [];
  for (const [table, ids] of byTable) {
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      chunkQueries.push(
        db
          .query<Record<string, any>>(
            `SELECT * FROM ${q(table)} WHERE ${q('id')} IN (${chunk.map(() => '?').join(', ')})${extraWhere}`,
            [...chunk, ...extraParams],
          )
          .then((found) => ({ table, found })),
      );
    }
  }
  for (const { table, found } of await Promise.all(chunkQueries)) {
    for (const r of found) rows.set(`${table}\u0000${r.id}`, r);
  }

  return {
    empty: false,
    cursor: Number(page[page.length - 1].ts),
    hasMore,
    entries: [...latest.values()],
    rows,
  };
}
