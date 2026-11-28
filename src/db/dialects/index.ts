import type { SqlExecutor } from 'local-lite/server';
import type { AppDialect } from '../../config.js';
import { isSqlite } from './sqlite.js';

export interface DialectSpec {
  id: AppDialect;
  autoId: string;
  longText: string;
  boolFalse: string;
  boolTrue: string;
  timestampCol: string;
  inlineIndexes: boolean;
  ifNotExistsIndex: boolean;
  tableOpts: string;
  insertClockSql: string;
  migrationLock?: { acquire: string; release: string };
}

const DIALECT_SPECS: Record<AppDialect, DialectSpec> = {
  mysql: {
    id: 'mysql',
    autoId: 'BIGINT AUTO_INCREMENT PRIMARY KEY',
    longText: 'LONGTEXT',
    boolFalse: 'TINYINT(1) NOT NULL DEFAULT 0',
    boolTrue: 'TINYINT(1) NOT NULL DEFAULT 1',
    timestampCol: '`timestamp`',
    inlineIndexes: true,
    ifNotExistsIndex: false,
    tableOpts: ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci',
    insertClockSql: 'INSERT IGNORE INTO _server_sync_clock (id, checkpoint) VALUES (1, 0)',
    migrationLock: {
      acquire: "SELECT GET_LOCK('lls_migrate', 30)",
      release: "SELECT RELEASE_LOCK('lls_migrate')",
    },
  },
  postgres: {
    id: 'postgres',
    autoId: 'BIGSERIAL PRIMARY KEY',
    longText: 'TEXT',
    boolFalse: 'BOOLEAN NOT NULL DEFAULT FALSE',
    boolTrue: 'BOOLEAN NOT NULL DEFAULT TRUE',
    timestampCol: '"timestamp"',
    inlineIndexes: false,
    ifNotExistsIndex: true,
    tableOpts: '',
    insertClockSql: 'INSERT INTO _server_sync_clock (id, checkpoint) VALUES (1, 0) ON CONFLICT (id) DO NOTHING',
    migrationLock: {
      acquire: 'SELECT pg_advisory_lock(72839104)',
      release: 'SELECT pg_advisory_unlock(72839104)',
    },
  },
  sqlite: {
    id: 'sqlite',
    autoId: 'INTEGER PRIMARY KEY AUTOINCREMENT',
    longText: 'TEXT',
    boolFalse: 'INTEGER NOT NULL DEFAULT 0',
    boolTrue: 'INTEGER NOT NULL DEFAULT 1',
    timestampCol: '"timestamp"',
    inlineIndexes: false,
    ifNotExistsIndex: true,
    tableOpts: '',
    insertClockSql: 'INSERT INTO _server_sync_clock (id, checkpoint) VALUES (1, 0) ON CONFLICT (id) DO NOTHING',
  },
};

export function resolveAppDialect(db: SqlExecutor): AppDialect {
  return isSqlite(db) ? 'sqlite' : db.dialect;
}

export function getDialectSpec(db: SqlExecutor): DialectSpec {
  return DIALECT_SPECS[resolveAppDialect(db)];
}

export { isSqlite } from './sqlite.js';
