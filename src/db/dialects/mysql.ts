import { createSqlExecutor } from 'local-lite/server';
import type { ServerSettings } from '../../config.js';

export async function createMysqlDatabase(settings: ServerSettings) {
  const { db } = settings;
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

export async function ensureMysqlDatabase(
  settings: ServerSettings,
): Promise<void> {
  const { db } = settings;
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection({
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
  });
  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${db.database.replace(/`/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    );
  } finally {
    await conn.end();
  }
}
