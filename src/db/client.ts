import fs from 'node:fs';
import path from 'node:path';
import { createSqlExecutor, type SqlExecutor } from 'local-lite/server';
import type { ServerSettings } from '../config.js';

export interface Database {
  executor: SqlExecutor;
  close(): Promise<void>;
}

const SQLITE_TAG = Symbol('local-lite-sqlite');

export function isSqlite(db: SqlExecutor): boolean {
  return Boolean((db as any)[SQLITE_TAG]);
}

function bindSqliteParams(params: any[] = []): any[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

async function createSqliteDatabase(filePath: string): Promise<Database> {
  const { DatabaseSync } = await import('node:sqlite');
  if (filePath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  }
  const rawDb = new DatabaseSync(filePath);
  if (filePath !== ':memory:') {
    rawDb.exec('PRAGMA journal_mode = WAL;');
  }
  rawDb.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');

  const normalizeSql = (sql: string) =>
    sql.replace(/\s+FOR\s+UPDATE\b/gi, '').trim();

  const runQuery = <T = any>(sql: string, params: any[] = []): T[] => {
    const clean = normalizeSql(sql);
    if (/^SET\s+TRANSACTION\b/i.test(clean)) return [];
    const stmt = rawDb.prepare(clean);
    return stmt.all(...bindSqliteParams(params)) as T[];
  };

  const runExec = (
    sql: string,
    params: any[] = [],
  ): { affectedRows: number } => {
    const clean = normalizeSql(sql);
    if (/^SET\s+TRANSACTION\b/i.test(clean)) return { affectedRows: 0 };
    const stmt = rawDb.prepare(clean);
    const res = stmt.run(...bindSqliteParams(params));
    return { affectedRows: Number(res.changes ?? 0) };
  };

  let txQueue = Promise.resolve();

  const executor: SqlExecutor = {
    // Use Postgres-compatible SQLite quoting ("col") and ON CONFLICT upserts.
    dialect: 'postgres',
    async query<T = any>(sql: string, params?: any[]): Promise<T[]> {
      return runQuery<T>(sql, params);
    },
    async execute(sql: string, params?: any[]) {
      return runExec(sql, params);
    },
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const prev = txQueue;
      let release!: () => void;
      txQueue = new Promise<void>((r) => {
        release = r;
      });
      await prev;
      rawDb.exec('BEGIN IMMEDIATE');
      const txExec: SqlExecutor = {
        dialect: 'postgres',
        async query<R = any>(s: string, p?: any[]) {
          return runQuery<R>(s, p);
        },
        async execute(s: string, p?: any[]) {
          return runExec(s, p);
        },
        async withTransaction<R>(inner: (t: SqlExecutor) => Promise<R>) {
          return inner(txExec);
        },
      };
      (txExec as any)[SQLITE_TAG] = true;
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
  };
  (executor as any)[SQLITE_TAG] = true;

  return {
    executor,
    close: async () => {
      rawDb.close();
    },
  };
}

export function pgClientConfig(
  settings: ServerSettings,
  database = settings.db.database,
) {
  const { db } = settings;
  return {
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
    database,
    ssl: db.ssl ? { rejectUnauthorized: false } : undefined,
  };
}

export async function createDatabase(
  settings: ServerSettings,
): Promise<Database> {
  const { db, dialect } = settings;
  if (dialect === 'sqlite') {
    return createSqliteDatabase(db.database);
  }
  if (dialect === 'postgres') {
    const pg = (await import('pg')).default;
    // Parse Postgres BIGINT as number to match mysql2 (epoch-ms timestamps).
    pg.types.setTypeParser(20, (v: string) => Number(v));
    const pool = new pg.Pool({
      ...pgClientConfig(settings),
      max: db.poolSize,
    });
    return {
      executor: createSqlExecutor(pool, 'postgres'),
      close: () => pool.end(),
    };
  }
  const mysql = (await import('mysql2/promise')).default;
  const pool = mysql.createPool({
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
    database: db.database,
    waitForConnections: true,
    connectionLimit: db.poolSize,
    queueLimit: 0,
  });
  return {
    executor: createSqlExecutor(pool, 'mysql'),
    close: () => pool.end(),
  };
}
