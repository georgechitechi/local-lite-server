import { quoteIdent, type SqlExecutor } from 'local-lite/server';
import { getDialectSpec } from '../db/dialects/index.js';

/** Idempotently adds a column to a table across MySQL, Postgres, and SQLite. */
export async function ensureColumn(
  db: SqlExecutor,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  const q = (n: string) => quoteIdent(n, db.dialect);
  try {
    await db.execute(
      `ALTER TABLE ${q(table)} ADD COLUMN ${q(column)} ${definition}`,
    );
  } catch (err: any) {
    // Ignore "duplicate column" (MySQL ER_DUP_FIELDNAME=1060, Postgres 42701, SQLite).
    if (
      err?.errno === 1060 ||
      err?.code === 'ER_DUP_FIELDNAME' ||
      err?.code === '42701' ||
      (typeof err?.message === 'string' &&
        err.message.toLowerCase().includes('duplicate column'))
    )
      return;
    throw err;
  }
}

/** Idempotently creates an index across MySQL, Postgres, and SQLite. */
export async function ensureIndex(
  db: SqlExecutor,
  table: string,
  indexName: string,
  columns: string[],
): Promise<void> {
  const q = (n: string) => quoteIdent(n, db.dialect);
  const colsSql = columns.map((c) => q(c)).join(', ');
  if (getDialectSpec(db).ifNotExistsIndex) {
    await db.execute(
      `CREATE INDEX IF NOT EXISTS ${q(indexName)} ON ${q(table)} (${colsSql})`,
    );
    return;
  }
  const existing = await db.query<any>(
    `SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? LIMIT 1`,
    [table, indexName],
  );
  if (!existing.length) {
    await db.execute(
      `CREATE INDEX ${q(indexName)} ON ${q(table)} (${colsSql})`,
    );
  }
}

/** Clamps a user-supplied limit parameter into `[1, max]` with a fallback default. */
export function clampLimit(
  raw: unknown,
  fallback = 500,
  max = 2000,
): number {
  const n = Math.floor(Number(raw));
  return Math.max(1, Math.min(max, Number.isFinite(n) && n > 0 ? n : fallback));
}
