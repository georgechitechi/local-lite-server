import type { SqlExecutor } from 'local-lite/server';
import type { ServerSettings } from '../config.js';
import { createMysqlDatabase, ensureMysqlDatabase } from './dialects/mysql.js';
import {
  createPostgresDatabase,
  ensurePostgresDatabase,
  pgClientConfig,
} from './dialects/postgres.js';
import { createSqliteDatabase, isSqlite } from './dialects/sqlite.js';

export interface Database {
  executor: SqlExecutor;
  close(): Promise<void>;
}

export { isSqlite, pgClientConfig };

export async function createDatabase(
  settings: ServerSettings,
): Promise<Database> {
  if (settings.dialect === 'sqlite') {
    return createSqliteDatabase(settings.db.database);
  }
  if (settings.dialect === 'postgres') {
    return createPostgresDatabase(settings);
  }
  return createMysqlDatabase(settings);
}

export async function ensureDatabaseExists(
  settings: ServerSettings,
): Promise<boolean> {
  if (settings.dialect === 'sqlite') return true;
  try {
    if (settings.dialect === 'postgres') {
      await ensurePostgresDatabase(settings);
    } else {
      await ensureMysqlDatabase(settings);
    }
    return true;
  } catch {
    return false;
  }
}
