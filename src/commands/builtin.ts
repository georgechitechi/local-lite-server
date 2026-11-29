import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { quoteIdent, type SqlExecutor } from 'local-lite/server';
import type { ServerSettings } from '../config.js';
import { compactChangeLog } from '../core/changes.js';
import type { SchemaDictionary } from '../db/schema.js';
import { fromDbRow } from '../db/tableStorage.js';
import { CommandError, defineCommand, type CommandRegistry } from './types.js';

function assertAdmin(isAdmin: boolean): void {
  if (!isAdmin) {
    throw new CommandError('Admin access required.', 403);
  }
}

/**
 * Registers built-in `_lls/*` maintenance commands on a copy of `registry`
 * without mutating or overriding user-defined commands.
 */
export function withBuiltinCommands(
  registry: CommandRegistry,
  opts: {
    settings: ServerSettings;
    db: SqlExecutor;
    schema: SchemaDictionary;
  },
): CommandRegistry {
  const { settings, db, schema } = opts;
  const q = (n: string) => quoteIdent(n, db.dialect);
  const merged: CommandRegistry = new Map(registry);

  const registerIfAbsent = (name: string, def: ReturnType<typeof defineCommand<any, any>>) => {
    if (!merged.has(name)) merged.set(name, def);
  };

  registerIfAbsent(
    '_lls/compactChanges',
    defineCommand<{ retentionDays?: number }>({
      handler: async (ctx, args) => {
        assertAdmin(ctx.auth.isAdmin);
        const days = Number(args.retentionDays ?? 30);
        const retentionDays = Number.isFinite(days) && days > 0 ? days : 30;
        return compactChangeLog(db, { retentionDays });
      },
    }),
  );

  registerIfAbsent(
    '_lls/purgeOutbox',
    defineCommand({
      handler: async (ctx) => {
        assertAdmin(ctx.auth.isAdmin);
        const res = await db.execute(
          `DELETE FROM ${q('_server_outbox')} WHERE status = ?`,
          ['delivered'],
        );
        return { purged: res.affectedRows ?? 0 };
      },
    }),
  );

  registerIfAbsent(
    '_lls/createBackup',
    defineCommand({
      handler: async (ctx) => {
        assertAdmin(ctx.auth.isAdmin);
        const dir = path.resolve(settings.backupDir);
        await fsp.mkdir(dir, { recursive: true });
        const data: Record<string, unknown[]> = {};
        let recordCount = 0;
        const fetchedTables = await Promise.all(
          Object.entries(schema).map(async ([table, fields]) => {
            const rows = await db.query<Record<string, any>>(
              `SELECT * FROM ${q(table)}`,
            );
            return [
              table,
              rows.map((r) => ({ id: String(r.id), ...fromDbRow(fields, r) })),
            ] as const;
          }),
        );
        for (const [table, rows] of fetchedTables) {
          data[table] = rows;
          recordCount += rows.length;
        }
        const now = Date.now();
        const fileName = `backup-${settings.appName}-${now}.json`;
        const json = JSON.stringify(
          {
            version: 2,
            dialect: settings.dialect,
            exportedAt: now,
            tables: data,
          },
          null,
          2,
        );
        await fsp.writeFile(path.join(dir, fileName), json);
        const backup = {
          id: crypto.randomUUID(),
          userId: ctx.auth.userId || 'cron',
          fileName,
          status: 'completed',
          sizeBytes: Buffer.byteLength(json),
          recordCount,
          createdAt: now,
        };
        await db.execute(
          'INSERT INTO _lls_backups (id, project_id, user_id, file_name, status, size_bytes, record_count, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?)',
          [
            backup.id,
            backup.userId,
            backup.fileName,
            backup.status,
            backup.sizeBytes,
            backup.recordCount,
            backup.createdAt,
          ],
        );
        return { backup };
      },
    }),
  );

  registerIfAbsent(
    '_lls/cleanupAuth',
    defineCommand({
      handler: async (ctx) => {
        assertAdmin(ctx.auth.isAdmin);
        const now = Date.now();
        const otpRes = await db.execute(
          `DELETE FROM ${q('_local_auth_reset_otps')} WHERE expires_at < ? OR used_at IS NOT NULL`,
          [now],
        );
        const rateRes = await db.execute(
          `DELETE FROM ${q('_lls_rate_limits')} WHERE reset_at < ?`,
          [now],
        );
        return {
          deletedOtps: otpRes.affectedRows ?? 0,
          deletedRateLimits: rateRes.affectedRows ?? 0,
        };
      },
    }),
  );

  return merged;
}
