import fs from 'node:fs';
import path from 'node:path';
import type { SqlExecutor } from 'local-lite/server';

export const SQLITE_TAG = Symbol('local-lite-sqlite');

export function isSqlite(db: SqlExecutor): boolean {
  return Boolean((db as any)[SQLITE_TAG]);
}

function bindParams(params: any[] = []): any[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

function cleanSql(sql: string): string {
  return sql.replace(/\s+FOR\s+UPDATE\b/gi, '').trim();
}

export async function createSqliteDatabase(filePath: string) {
  const { DatabaseSync } = await import('node:sqlite');
  if (filePath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  }
  const rawDb = new DatabaseSync(filePath);
  if (filePath !== ':memory:') {
    rawDb.exec('PRAGMA journal_mode = WAL;');
  }
  rawDb.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');

  const query = async <T = any>(sql: string, params?: any[]): Promise<T[]> => {
    const clean = cleanSql(sql);
    if (/^SET\s+TRANSACTION\b/i.test(clean)) return [];
    return rawDb.prepare(clean).all(...bindParams(params)) as T[];
  };

  const execute = async (sql: string, params?: any[]) => {
    const clean = cleanSql(sql);
    if (/^SET\s+TRANSACTION\b/i.test(clean)) return { affectedRows: 0 };
    const res = rawDb.prepare(clean).run(...bindParams(params));
    return { affectedRows: Number(res.changes ?? 0) };
  };

  const tag = <T extends SqlExecutor>(ex: T): T => {
    (ex as any)[SQLITE_TAG] = true;
    return ex;
  };

  let txQueue = Promise.resolve();

  const executor: SqlExecutor = tag({
    // Use Postgres-compatible SQLite quoting ("col") and ON CONFLICT upserts.
    dialect: 'postgres',
    query,
    execute,
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const prev = txQueue;
      let release!: () => void;
      txQueue = new Promise<void>((r) => {
        release = r;
      });
      await prev;
      rawDb.exec('BEGIN IMMEDIATE');
      const txExec: SqlExecutor = tag({
        dialect: 'postgres',
        query,
        execute,
        withTransaction: (inner) => inner(txExec),
      });
      try {
        const out = await fn(txExec);
        rawDb.exec('COMMIT');
        return out;
      } catch (err) {
        try {
          rawDb.exec('ROLLBACK');
        } catch {}
        throw err;
      } finally {
        release();
      }
    },
  });

  return {
    executor,
    close: async () => {
      rawDb.close();
    },
  };
}
