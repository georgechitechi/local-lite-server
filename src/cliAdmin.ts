import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from 'local-lite/auth/local';
import { quoteIdent } from 'local-lite/server';
import { createApiKeyService } from './auth/apiKeys.js';
import { loadSettings } from './config.js';
import { createDatabase } from './db/client.js';
import { fromDbRow, toDbValue } from './db/tableStorage.js';
import { loadSchema } from './start.js';

export async function runBackupCli(sub: string | undefined, arg: string | undefined) {
  const settings = loadSettings();
  const schema = await loadSchema(settings);
  const database = await createDatabase(settings);
  const db = database.executor;
  const q = (n: string) => quoteIdent(n, db.dialect);
  const dir = path.resolve(settings.backupDir);

  try {
    const action = sub ?? 'create';
    if (action === 'list') {
      const rows = await db.query<any>(
        'SELECT file_name, record_count, size_bytes, created_at FROM _lls_backups WHERE project_id IS NULL ORDER BY created_at DESC LIMIT 50',
      );
      if (rows.length === 0) {
        console.log('No backups found.');
        return;
      }
      for (const r of rows) {
        console.log(
          `${r.file_name}  (${r.record_count} rows, ${r.size_bytes} B, ${new Date(Number(r.created_at)).toISOString()})`,
        );
      }
      return;
    }

    if (action === 'restore') {
      if (!arg) throw new Error('Usage: local-lite-server backup restore <file>');
      const filePath = fs.existsSync(arg) ? path.resolve(arg) : path.join(dir, path.basename(arg));
      if (!fs.existsSync(filePath)) throw new Error(`Backup file not found: ${filePath}`);
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
        tables?: Record<string, Array<Record<string, any>>>;
      };
      const tables = parsed.tables ?? {};
      let restored = 0;
      for (const [table, rows] of Object.entries(tables)) {
        const fields = schema[table];
        if (!fields || !Array.isArray(rows) || rows.length === 0) continue;
        const colNames = ['id', ...Object.keys(fields), 'updated_at', 'deleted'];
        const colsSql = colNames.map(q).join(', ');
        const placeholders = colNames.map(() => '?').join(', ');
        for (const row of rows) {
          const id = String(row.id);
          const values = [
            id,
            ...Object.entries(fields).map(([k, colType]) => toDbValue(colType, row[k], db.dialect)),
            Number(row.updated_at ?? Date.now()),
            db.dialect === 'postgres' ? Boolean(row.deleted) : row.deleted ? 1 : 0,
          ];
          await db.execute(`DELETE FROM ${q(table)} WHERE id = ?`, [id]);
          await db.execute(
            `INSERT INTO ${q(table)} (${colsSql}) VALUES (${placeholders})`,
            values,
          );
          restored++;
        }
      }
      console.log(`Restored ${restored} row(s) from ${path.basename(filePath)}.`);
      return;
    }

    // Default: create
    fs.mkdirSync(dir, { recursive: true });
    const tables: Record<string, unknown[]> = {};
    let recordCount = 0;
    for (const [table, fields] of Object.entries(schema)) {
      const rows = await db.query<Record<string, any>>(`SELECT * FROM ${q(table)}`);
      tables[table] = rows.map((r) => ({ id: String(r.id), ...fromDbRow(fields, r) }));
      recordCount += rows.length;
    }
    const now = Date.now();
    const fileName = `backup-${settings.appName}-${now}.json`;
    const json = JSON.stringify({ version: 2, appName: settings.appName, exportedAt: now, tables }, null, 2);
    const dest = path.join(dir, fileName);
    fs.writeFileSync(dest, json);
    await db.execute(
      'INSERT INTO _lls_backups (id, project_id, user_id, file_name, status, size_bytes, record_count, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), 'cli', fileName, 'completed', Buffer.byteLength(json), recordCount, now],
    );
    console.log(`Backup saved: ${dest} (${recordCount} rows)`);
  } finally {
    await database.close();
  }
}

export async function runAdminCli(emailArg: string | undefined, passwordArg: string | undefined) {
  const email = String(emailArg ?? '').trim().toLowerCase();
  const password = String(passwordArg ?? '');
  if (!email || !email.includes('@')) {
    throw new Error('Usage: local-lite-server admin:reset <email> <password>');
  }
  if (password.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }
  const settings = loadSettings();
  const database = await createDatabase(settings);
  const db = database.executor;
  const boolTrue = db.dialect === 'postgres' ? true : 1;
  try {
    const hashed = await hashPassword(password, { iterations: 100_000 });
    const existing = await db.query<any>(
      'SELECT id FROM _local_auth_accounts WHERE email = ? AND project_id IS NULL LIMIT 1',
      [email],
    );
    const now = Date.now();
    if (existing[0]) {
      await db.execute(
        'UPDATE _local_auth_accounts SET password_hash = ?, salt = ?, iterations = ?, algorithm = ?, console_role = ?, console_active = ?, failed_login_attempts = 0, locked_until = NULL, token_version = token_version + 1, updated_at = ? WHERE id = ?',
        [hashed.hash, hashed.salt, hashed.iterations, hashed.algorithm, 'super_admin', boolTrue, now, existing[0].id],
      );
      console.log(`Updated super_admin password for ${email}.`);
    } else {
      await db.execute(
        `INSERT INTO _local_auth_accounts (id, email, display_name, password_hash, salt, iterations, algorithm, failed_login_attempts, locked_until, token_version, console_role, console_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, 1, ?, ?, ?, ?)`,
        [crypto.randomUUID(), email, email.split('@')[0], hashed.hash, hashed.salt, hashed.iterations, hashed.algorithm, 'super_admin', boolTrue, now, now],
      );
      console.log(`Created super_admin account for ${email}.`);
    }
  } finally {
    await database.close();
  }
}

export async function runKeysCli(
  sub: string | undefined,
  arg: string | undefined,
  role: 'admin' | 'user' = 'admin',
) {
  const settings = loadSettings();
  const database = await createDatabase(settings);
  const apiKeys = createApiKeyService(database.executor);
  try {
    const action = sub ?? 'list';
    if (action === 'list') {
      const list = await apiKeys.listKeys();
      if (list.length === 0) {
        console.log('No API keys found.');
        return;
      }
      for (const k of list) {
        const status = k.revokedAt ? 'revoked' : k.expiresAt && k.expiresAt <= Date.now() ? 'expired' : 'active';
        console.log(`${k.id}  ${k.keyPrefix}  [${k.role}]  ${status}  ${k.name}`);
      }
      return;
    }
    if (action === 'create') {
      const name = (arg ?? '').trim();
      if (!name) throw new Error('Usage: local-lite-server keys create <name> [--role admin|user]');
      const created = await apiKeys.createKey({ name, role });
      console.log(`Created ${role} key (${created.record.id}):`);
      console.log(created.key);
      return;
    }
    if (action === 'revoke') {
      if (!arg) throw new Error('Usage: local-lite-server keys revoke <id>');
      const ok = await apiKeys.revokeKey(arg);
      console.log(ok ? `Revoked key ${arg}.` : `Key ${arg} not found or already revoked.`);
      return;
    }
    throw new Error('Usage: local-lite-server keys <list | create <name> [--role admin|user] | revoke <id>>');
  } finally {
    await database.close();
  }
}
