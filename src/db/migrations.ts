import type { SqlExecutor } from 'local-lite/server';
import { ensureColumn } from '../core/sql.js';
import { getDialectSpec, type DialectSpec } from './dialects/index.js';

interface TableDef {
  columns: string;
  indexes?: Record<string, string>;
}

const CORE_TABLES: Record<string, TableDef> = {
  _server_sync_clock: {
    columns: `
      id INT PRIMARY KEY,
      checkpoint BIGINT NOT NULL,
      compacted_floor BIGINT NOT NULL DEFAULT 0
    `,
  },
  _server_outbox: {
    columns: `
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      topic VARCHAR(128) NOT NULL,
      payload_json {LONGTEXT} NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      attempts INT NOT NULL DEFAULT 0,
      next_attempt_at BIGINT NOT NULL,
      last_error TEXT NULL,
      created_at BIGINT NOT NULL,
      delivered_at BIGINT NULL
    `,
    indexes: {
      idx_outbox_status_next: 'status, next_attempt_at',
    },
  },
  _server_changes: {
    columns: `
      id {AUTO_ID},
      project_id VARCHAR(64) NULL,
      table_name VARCHAR(128) NOT NULL,
      row_id VARCHAR(128) NOT NULL,
      operation VARCHAR(16) NULL,
      {TS} BIGINT NOT NULL
    `,
    indexes: {
      idx_changes_ts: '{TS}',
      idx_changes_project_ts: 'project_id, {TS}',
      idx_changes_table_row: 'table_name, row_id',
    },
  },
  _lls_schema_state: {
    columns: `
      id INT PRIMARY KEY,
      state {LONGTEXT} NOT NULL
    `,
  },
  _local_auth_accounts: {
    columns: `
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      project_id VARCHAR(64) NULL,
      email VARCHAR(255) NOT NULL,
      display_name VARCHAR(255) NULL,
      password_hash VARCHAR(255) NOT NULL,
      salt VARCHAR(128) NOT NULL,
      iterations INT NOT NULL,
      algorithm VARCHAR(64) NOT NULL,
      failed_login_attempts INT NOT NULL DEFAULT 0,
      locked_until BIGINT NULL,
      token_version INT NOT NULL DEFAULT 1,
      console_role VARCHAR(32) NULL,
      console_active {BOOL_FALSE},
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    `,
    indexes: { idx_auth_project_email: 'project_id, email' },
  },
  _local_auth_reset_otps: {
    columns: `
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      project_id VARCHAR(64) NULL,
      user_id VARCHAR(64) NOT NULL,
      email VARCHAR(255) NOT NULL,
      otp_hash VARCHAR(128) NOT NULL,
      attempts INT NOT NULL DEFAULT 0,
      expires_at BIGINT NOT NULL,
      used_at BIGINT NULL,
      created_at BIGINT NOT NULL
    `,
    indexes: { idx_otp_project_email: 'project_id, email' },
  },
  _lls_rate_limits: {
    columns: `
      rate_key VARCHAR(128) NOT NULL PRIMARY KEY,
      hits INT NOT NULL DEFAULT 0,
      reset_at BIGINT NOT NULL
    `,
  },
  _lls_api_keys: {
    columns: `
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      project_id VARCHAR(64) NULL,
      name VARCHAR(128) NOT NULL,
      key_prefix VARCHAR(24) NOT NULL,
      key_hash VARCHAR(128) NOT NULL UNIQUE,
      role VARCHAR(16) NOT NULL DEFAULT 'admin',
      user_id VARCHAR(64) NULL,
      created_by VARCHAR(64) NULL,
      last_used_at BIGINT NULL,
      expires_at BIGINT NULL,
      revoked_at BIGINT NULL,
      created_at BIGINT NOT NULL
    `,
    indexes: { idx_api_keys_project: 'project_id' },
  },
  _lls_crons: {
    columns: `
      name VARCHAR(128) NOT NULL PRIMARY KEY,
      schedule VARCHAR(64) NOT NULL,
      enabled INT NOT NULL DEFAULT 1,
      command_name VARCHAR(128) NULL,
      command_args TEXT NULL,
      next_run_at BIGINT NOT NULL,
      last_run_at BIGINT NULL,
      last_status VARCHAR(16) NULL,
      last_error TEXT NULL,
      locked_until BIGINT NULL
    `,
    indexes: { idx_crons_next_run: 'next_run_at' },
  },
  _lls_storage_buckets: {
    columns: `
      name VARCHAR(128) NOT NULL PRIMARY KEY,
      project_id VARCHAR(64) NULL,
      visibility VARCHAR(16) NOT NULL DEFAULT 'private',
      created_at BIGINT NOT NULL
    `,
    indexes: { idx_buckets_project: 'project_id' },
  },
  _lls_storage_files: {
    columns: `
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      project_id VARCHAR(64) NULL,
      storage_key VARCHAR(255) NOT NULL UNIQUE,
      bucket VARCHAR(128) NOT NULL,
      name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(128) NOT NULL,
      size_bytes BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    `,
    indexes: {
      idx_files_bucket: 'bucket',
      idx_files_project: 'project_id',
    },
  },
  _lls_env_vars: {
    columns: `
      var_key VARCHAR(128) NOT NULL PRIMARY KEY,
      project_id VARCHAR(64) NULL,
      var_value TEXT NOT NULL,
      is_secret {BOOL_FALSE},
      updated_at BIGINT NOT NULL
    `,
  },
  _lls_backups: {
    columns: `
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      project_id VARCHAR(64) NULL,
      user_id VARCHAR(64) NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      status VARCHAR(32) NOT NULL,
      size_bytes BIGINT NOT NULL,
      record_count INT NOT NULL,
      created_at BIGINT NOT NULL
    `,
    indexes: { idx_backups_project: 'project_id' },
  },
};

function expandTokens(sql: string, spec: DialectSpec): string {
  return sql
    .replaceAll('{AUTO_ID}', spec.autoId)
    .replaceAll('{LONGTEXT}', spec.longText)
    .replaceAll('{BOOL_FALSE}', spec.boolFalse)
    .replaceAll('{TS}', spec.timestampCol);
}

function buildTableStatements(
  table: string,
  def: { columns: string; indexes?: Record<string, string> },
  spec: DialectSpec,
): string[] {
  const stmts: string[] = [];
  const cols = expandTokens(def.columns.trim(), spec);
  const indexes = Object.entries(def.indexes ?? {});
  const inlineIdx = spec.inlineIndexes
    ? indexes.map(([idx, expr]) => `,\n      INDEX ${idx} (${expandTokens(expr, spec)})`).join('')
    : '';
  stmts.push(`CREATE TABLE IF NOT EXISTS ${table} (\n      ${cols}${inlineIdx}\n    )${spec.tableOpts}`);
  if (!spec.inlineIndexes) {
    for (const [idx, expr] of indexes) {
      stmts.push(`CREATE INDEX IF NOT EXISTS ${idx} ON ${table} (${expandTokens(expr, spec)})`);
    }
  }
  return stmts;
}

function buildCoreStatements(spec: DialectSpec): string[] {
  const stmts: string[] = [];
  for (const [table, def] of Object.entries(CORE_TABLES)) {
    stmts.push(...buildTableStatements(table, def, spec));
  }
  stmts.push(spec.insertClockSql);
  return stmts;
}

export const MIGRATIONS = [
  { id: '20261127081945_core_schema' },
  { id: '20261128000000_crons_and_columns' },
  { id: '20261128120000_outbox_and_console' },
  { id: '20261128140000_admin_tables' },
  { id: '20261129000000_cron_crud_columns' },
  { id: '20261129120000_changes_operation_col' },
];

const PROJECT_SCOPED_TABLES = [
  '_server_changes',
  '_local_auth_accounts',
  '_local_auth_reset_otps',
  '_lls_api_keys',
];

async function withMigrationLock<T>(
  db: SqlExecutor,
  spec: DialectSpec,
  fn: () => Promise<T>,
): Promise<T> {
  if (!spec.migrationLock) return fn();
  await db.query(spec.migrationLock.acquire).catch(() => {});
  try {
    return await fn();
  } finally {
    await db.query(spec.migrationLock.release).catch(() => {});
  }
}

function isMissingTableError(err: unknown): boolean {
  const e = err as { errno?: number; code?: string; message?: string } | null;
  if (!e) return false;
  if (e.errno === 1146 || e.code === 'ER_NO_SUCH_TABLE' || e.code === '42P01') return true;
  return typeof e.message === 'string' && e.message.toLowerCase().includes('no such table');
}

async function tableExists(db: SqlExecutor, table: string): Promise<boolean> {
  try {
    await db.query(`SELECT 1 FROM ${table} LIMIT 0`);
    return true;
  } catch (err) {
    if (isMissingTableError(err)) return false;
    throw err;
  }
}

async function ensureMissingCoreTables(db: SqlExecutor, spec: DialectSpec): Promise<string[]> {
  const repaired: string[] = [];
  for (const [table, def] of Object.entries(CORE_TABLES)) {
    if (await tableExists(db, table)) continue;
    for (const stmt of buildTableStatements(table, def, spec)) {
      await db.execute(stmt);
    }
    if (table === '_server_sync_clock') {
      await db.execute(spec.insertClockSql);
    }
    repaired.push(table);
  }
  return repaired;
}

export async function runMigrations(db: SqlExecutor): Promise<{ applied: string[]; repaired: string[] }> {
  const spec = getDialectSpec(db);
  return withMigrationLock(db, spec, async () => {
    await db.execute(
      `CREATE TABLE IF NOT EXISTS _lls_migrations (id VARCHAR(128) PRIMARY KEY, applied_at BIGINT NOT NULL)${spec.tableOpts}`,
    );
    const done = new Set((await db.query<{ id: string }>('SELECT id FROM _lls_migrations')).map((r) => r.id));
    const applied: string[] = [];
    if (!done.has(MIGRATIONS[0].id)) {
      for (const stmt of buildCoreStatements(spec)) await db.execute(stmt);
      await db.execute('INSERT INTO _lls_migrations (id, applied_at) VALUES (?, ?)', [MIGRATIONS[0].id, Date.now()]);
      applied.push(MIGRATIONS[0].id);
    }
    if (!done.has(MIGRATIONS[1].id)) {
      for (const t of PROJECT_SCOPED_TABLES) {
        await ensureColumn(db, t, 'project_id', 'VARCHAR(64) NULL');
      }
      await ensureColumn(db, '_server_sync_clock', 'compacted_floor', 'BIGINT NOT NULL DEFAULT 0');
      await ensureColumn(db, '_local_auth_accounts', 'console_role', 'VARCHAR(32) NULL');
      await ensureColumn(db, '_local_auth_accounts', 'console_active', spec.boolFalse);
      for (const stmt of buildTableStatements('_lls_crons', CORE_TABLES._lls_crons, spec)) {
        await db.execute(stmt);
      }
      await db.execute('INSERT INTO _lls_migrations (id, applied_at) VALUES (?, ?)', [MIGRATIONS[1].id, Date.now()]);
      applied.push(MIGRATIONS[1].id);
    }
    if (!done.has(MIGRATIONS[2].id)) {
      for (const stmt of buildTableStatements('_server_outbox', CORE_TABLES._server_outbox, spec)) {
        await db.execute(stmt);
      }
      await ensureColumn(db, '_local_auth_accounts', 'console_role', 'VARCHAR(32) NULL');
      await ensureColumn(db, '_local_auth_accounts', 'console_active', spec.boolFalse);
      await db.execute('INSERT INTO _lls_migrations (id, applied_at) VALUES (?, ?)', [MIGRATIONS[2].id, Date.now()]);
      applied.push(MIGRATIONS[2].id);
    }
    if (!done.has(MIGRATIONS[3].id)) {
      for (const t of ['_lls_storage_buckets', '_lls_storage_files', '_lls_env_vars', '_lls_backups'] as const) {
        for (const stmt of buildTableStatements(t, CORE_TABLES[t], spec)) {
          await db.execute(stmt);
        }
      }
      await db.execute('INSERT INTO _lls_migrations (id, applied_at) VALUES (?, ?)', [MIGRATIONS[3].id, Date.now()]);
      applied.push(MIGRATIONS[3].id);
    }
    if (!done.has(MIGRATIONS[4].id)) {
      await ensureColumn(db, '_lls_crons', 'enabled', 'INT NOT NULL DEFAULT 1');
      await ensureColumn(db, '_lls_crons', 'command_name', 'VARCHAR(128) NULL');
      await ensureColumn(db, '_lls_crons', 'command_args', 'TEXT NULL');
      await db.execute('INSERT INTO _lls_migrations (id, applied_at) VALUES (?, ?)', [MIGRATIONS[4].id, Date.now()]);
      applied.push(MIGRATIONS[4].id);
    }
    if (!done.has(MIGRATIONS[5].id)) {
      await ensureColumn(db, '_server_changes', 'operation', 'VARCHAR(16) NULL');
      await db.execute('INSERT INTO _lls_migrations (id, applied_at) VALUES (?, ?)', [MIGRATIONS[5].id, Date.now()]);
      applied.push(MIGRATIONS[5].id);
    }
    const repaired = await ensureMissingCoreTables(db, spec);
    if (repaired.length) {
      console.log('[local-lite-server] repaired missing core tables:', repaired.join(', '));
    }
    return { applied, repaired };
  });
}

export async function coreMigrationStatus(db: SqlExecutor) {
  try {
    const done = new Set((await db.query<{ id: string }>('SELECT id FROM _lls_migrations')).map((r) => r.id));
    return {
      applied: MIGRATIONS.filter((m) => done.has(m.id)).map((m) => m.id),
      pending: MIGRATIONS.filter((m) => !done.has(m.id)).map((m) => m.id),
    };
  } catch {
    return { applied: [], pending: MIGRATIONS.map((m) => m.id) };
  }
}
