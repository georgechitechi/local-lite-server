import { createSqlExecutor } from 'local-lite/server';
import type { ServerSettings } from '../../config.js';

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

export async function createPostgresDatabase(settings: ServerSettings) {
  const pg = (await import('pg')).default;
  // Parse Postgres BIGINT as number to match mysql2 (epoch-ms timestamps).
  pg.types.setTypeParser(20, (v: string) => Number(v));
  const pool = new pg.Pool({
    ...pgClientConfig(settings),
    max: settings.db.poolSize,
  });
  return {
    executor: createSqlExecutor(pool, 'postgres'),
    close: () => pool.end(),
  };
}

export async function ensurePostgresDatabase(
  settings: ServerSettings,
): Promise<void> {
  const pg = (await import('pg')).default;
  const client = new pg.Client(pgClientConfig(settings, 'postgres'));
  await client.connect();
  try {
    await client.query(
      `CREATE DATABASE "${settings.db.database.replace(/"/g, '')}"`,
    );
  } finally {
    await client.end();
  }
}
