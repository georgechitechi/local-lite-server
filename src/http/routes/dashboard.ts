import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  buildUpsertSql,
  quoteIdent,
  type SqlExecutor,
  type SyncEventBroker,
} from 'local-lite/server';
import { hashPassword, verifyPassword } from 'local-lite/auth/local';
import type { ApiKeyService } from '../../auth/apiKeys.js';
import type { CommandRuntime } from '../../commands/index.js';
import type { ServerSettings } from '../../config.js';
import {
  compactChangeLog,
  newRowId,
  recordChange,
  setRowDeleted,
  upsertTableRow,
} from '../../core/changes.js';
import { extractAuthToken, safeEqual } from '../../core/http.js';
import { importUserModule, resolveProjectFile } from '../../core/resolve.js';
import { createAdminSession } from '../adminSession.js';
import { clampLimit } from '../../core/sql.js';
import type { LensRegistry } from '../../db/lenses.js';
import type { ProjectionRegistry } from '../../db/projections.js';
import type { SchemaDictionary } from '../../db/schema.js';
import { fromDbRow } from '../../db/tableStorage.js';
import type { CronWorker } from '../../services/crons.js';
import type { AuthContext } from '../authContext.js';
import type { WsStats } from '../ws.js';
import { serveDashboardAsset } from './dashboardAssets.js';

export const DASHBOARD_SPA_PATHS = new Set([
  '/', '/data', '/lenses', '/commands', '/outbox', '/crons',
  '/changelog', '/keys', '/storage', '/backups', '/env', '/profile', '/settings',
]);

export function dashboardRoutes(deps: {
  authCtx: AuthContext;
  db: SqlExecutor;
  settings: ServerSettings;
  schema: SchemaDictionary;
  broker: SyncEventBroker;
  apiKeys: ApiKeyService;
  cmdRuntime: CommandRuntime;
  lenses: LensRegistry;
  projections: ProjectionRegistry;
  cronWorker?: CronWorker;
  getWsStats: () => WsStats;
}) {
  const {
    authCtx,
    db,
    settings,
    schema,
    broker,
    apiKeys,
    cmdRuntime,
    lenses,
    projections,
    cronWorker,
    getWsStats,
  } = deps;
  const startedAt = Date.now();
  const q = (n: string) => quoteIdent(n, db.dialect);
  const notDeleted = db.dialect === 'postgres' ? 'FALSE' : '0';

  const STATS_CACHE_TTL_MS = 3_000;
  let statsCache: {
    expiresAt: number;
    sync: { checkpoint: number; compactedFloor: number; changeLogCount: number };
    outbox: { pending: number; delivered: number; deadLetter: number };
    tables: Array<{ name: string; count: number }>;
  } | null = null;

  const adminSession = createAdminSession(settings, db, apiKeys);

  const requireAdmin = async (request: Request) => {
    const session = await adminSession.authenticate(request);
    if (session) return { auth: session };
    const auth = await authCtx.resolveAuth(request, true);
    if (!auth) return { error: authCtx.unauthorized() };
    if (!auth.isAdmin) return { error: authCtx.forbidden('Admin key required.') };
    return { auth };
  };

  const buildStatsPayload = (
    cached: {
      sync: { checkpoint: number; compactedFloor: number; changeLogCount: number };
      outbox: { pending: number; delivered: number; deadLetter: number };
      tables: Array<{ name: string; count: number }>;
    },
    now = Date.now(),
  ) => ({
    server: {
      uptimeMs: now - startedAt,
      dialect: settings.dialect,
      multiInstance: settings.multiInstance,
      nodeVersion: process.version,
      memoryMb: Math.round(process.memoryUsage().rss / 1_048_576),
    },
    sync: cached.sync,
    outbox: cached.outbox,
    ws: getWsStats(),
    tables: cached.tables,
    commands: cmdRuntime.list(),
    lenses: [...lenses.keys()],
    projections: [...projections.keys()],
  });

  const spaHtml = ({ request }: { request: Request }) =>
    serveDashboardAsset('index.html', request);

  const resolveSafePath = (root: string, rel: string): string | null => {
    const absRoot = path.resolve(root);
    const target = path.resolve(absRoot, rel);
    return target.startsWith(absRoot + path.sep) ? target : null;
  };

  const downloadResponse = (buf: Buffer, filename: string, contentType: string) =>
    new Response(new Uint8Array(buf), {
      headers: {
        'content-type': contentType,
        'content-disposition': `attachment; filename="${path.basename(filename)}"`,
      },
    });

  const SPA_PATHS = [...DASHBOARD_SPA_PATHS];

  return {
    ...Object.fromEntries(SPA_PATHS.map((p) => [p, { GET: spaHtml }])),
    '/favicon.svg': {
      GET: ({ request }: { request: Request }) =>
        serveDashboardAsset('favicon.svg', request),
    },
    '/login': {
      GET: ({ request }: { request: Request }) => {
        const url = new URL(request.url);
        const wantsHtml =
          url.searchParams.get('format') !== 'json' &&
          (request.headers.get('accept') ?? '').includes('text/html');
        if (wantsHtml) {
          return serveDashboardAsset('index.html', request);
        }
        return adminSession.getLoginStatus(request);
      },
      POST: ({ request }: { request: Request }) =>
        adminSession.postLogin(request),
    },
    '/logout': {
      POST: async ({ request }: { request: Request }) => {
        const session = await adminSession.authenticate(request).catch(() => null);
        return adminSession.postLogout(request, session);
      },
    },
    '/api/projects': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        return Response.json({ projects: [], multiProject: false });
      },
    },
    '/api/settings': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        return Response.json({
          appName: settings.appName,
          dialect: settings.dialect,
          multiInstance: settings.multiInstance,
          autoMigrate: settings.autoMigrate,
          dashboardEnabled: settings.dashboard,
          allowConsoleSignup: settings.allowConsoleSignup,
          authEnabled: Boolean(settings.appSecret),
          smtpConfigured: Boolean(settings.smtp),
          smtpFrom: settings.smtp?.from ?? null,
          corsOrigins: settings.corsOrigins,
          backupDir: settings.backupDir,
          uploadDir: settings.uploadDir,
        });
      },
    },
    '/api/dashboard-config': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        try {
          const tsFile = resolveProjectFile(
            undefined,
            'DASHBOARD_CONFIG_PATH',
            ['src/dashboard.config.ts', 'dashboard.config.ts', 'dashboard.config.mjs'],
          );
          if (tsFile) {
            const mod = await importUserModule(tsFile, `?t=${Date.now()}`);
            const cfg = (mod as any)?.default ?? mod;
            if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
              return Response.json(cfg);
            }
          }
        } catch {
          // Fall through to JSON fallback / defaults
        }
        try {
          const raw = await fsp.readFile(path.join(process.cwd(), 'dashboard.config.json'), 'utf8');
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return Response.json(parsed);
          }
        } catch {
          // Missing or invalid local config; fall back to built-in dashboard defaults.
        }
        return Response.json({});
      },
    },
    '/api/endpoints': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const endpoints = [
          { method: 'GET', path: '/health', group: 'core' },
          { method: 'GET', path: '/sync', group: 'sync' },
          { method: 'POST', path: '/sync', group: 'sync' },
          { method: 'GET', path: '/sync/events', group: 'realtime' },
          { method: 'WS', path: '/ws', group: 'realtime' },
          { method: 'POST', path: '/auth/*', group: 'auth' },
          { method: 'POST', path: '/email', group: 'email' },
          ...[...lenses.keys()].map((name) => ({
            method: 'GET',
            path: `/sync/lens/${name}`,
            group: 'lenses',
          })),
          ...[...lenses.keys()].map((name) => ({
            method: 'GET',
            path: `/sync/snapshot/${name}`,
            group: 'lenses',
          })),
          ...cmdRuntime.list().map((c) => ({
            method: 'POST',
            path: `/cmd/${c.name}`,
            group: 'commands',
          })),
        ];
        return Response.json({ endpoints });
      },
    },
    '/assets/*': {
      GET: ({ request }: { request: Request }) => {
        const pathname = new URL(request.url).pathname;
        return serveDashboardAsset(pathname.slice(1), request);
      },
    },
    '/stats.json': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;

        const force = new URL(request.url).searchParams.get('force') === '1';
        const now = Date.now();
        if (!force && statsCache && now < statsCache.expiresAt) {
          return Response.json(buildStatsPayload(statsCache, now));
        }

        const tableNames = Object.keys(schema);
        const [clockRes, changesRes, outboxRes, ...tableCounts] = await Promise.all([
          db
            .query<{ checkpoint?: number; compacted_floor?: number }>(
              `SELECT checkpoint, compacted_floor FROM ${q('_server_sync_clock')} WHERE id = 1`,
            )
            .catch(() => [] as Array<{ checkpoint?: number; compacted_floor?: number }>),
          db
            .query<{ n?: number }>(`SELECT COUNT(*) AS n FROM ${q('_server_changes')}`)
            .catch(() => [] as Array<{ n?: number }>),
          db
            .query<{ status: string; n: number }>(
              `SELECT status, COUNT(*) AS n FROM ${q('_server_outbox')} GROUP BY status`,
            )
            .catch(() => [] as Array<{ status: string; n: number }>),
          ...tableNames.map((t) =>
            db
              .query<{ n?: number }>(
                `SELECT COUNT(*) AS n FROM ${q(t)} WHERE ${q('deleted')} = ${notDeleted}`,
              )
              .then((rows) => ({ name: t, count: Number(rows[0]?.n ?? 0) }))
              .catch(() => ({ name: t, count: 0 })),
          ),
        ]);

        const checkpoint = Number(clockRes[0]?.checkpoint ?? 0);
        const compactedFloor = Number(clockRes[0]?.compacted_floor ?? 0);
        const changeLogCount = Number(changesRes[0]?.n ?? 0);

        const outbox = { pending: 0, delivered: 0, deadLetter: 0 };
        for (const r of outboxRes) {
          if (r.status === 'pending') outbox.pending = Number(r.n);
          else if (r.status === 'delivered') outbox.delivered = Number(r.n);
          else if (r.status === 'dead_letter') outbox.deadLetter = Number(r.n);
        }

        const sync = { checkpoint, compactedFloor, changeLogCount };
        statsCache = {
          expiresAt: Date.now() + STATS_CACHE_TTL_MS,
          sync,
          outbox,
          tables: tableCounts,
        };

        return Response.json(buildStatsPayload(statsCache));
      },
    },
    '/api/schema': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        return Response.json({ tables: schema });
      },
    },
    '/api/rows': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const url = new URL(request.url);
        const table = url.searchParams.get('table') ?? '';
        const fields = Object.hasOwn(schema, table) ? schema[table] : undefined;
        if (!fields) {
          return Response.json({ error: `Unknown table "${table}".` }, { status: 400 });
        }
        const limit = clampLimit(url.searchParams.get('limit'), 50, 200);
        const offset = Math.max(Number(url.searchParams.get('offset') || 0), 0);
        const includeDeleted = url.searchParams.get('includeDeleted') === '1';
        const search = (url.searchParams.get('q') ?? '').trim().toLowerCase();
        const clauses: string[] = [];
        const params: unknown[] = [];
        if (!includeDeleted) clauses.push(`${q('deleted')} = ${notDeleted}`);
        if (search) {
          const searchCols = ['id', ...Object.keys(fields).filter((k) => String(fields[k]).includes('string'))];
          const like = `%${search}%`;
          clauses.push(`(${searchCols.map((c) => `LOWER(${q(c)}) LIKE ?`).join(' OR ')})`);
          for (const _ of searchCols) params.push(like);
        }
        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const countRows = await db.query<{ n?: number }>(
          `SELECT COUNT(*) AS n FROM ${q(table)} ${where}`,
          params,
        );
        const raw = await db.query<Record<string, any>>(
          `SELECT * FROM ${q(table)} ${where} ORDER BY ${q('updated_at')} DESC LIMIT ${limit} OFFSET ${offset}`,
          params,
        );
        return Response.json({
          total: Number(countRows[0]?.n ?? 0),
          rows: raw.map((r) => ({ id: String(r.id), ...fromDbRow(fields, r) })),
        });
      },
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const body = (await request.json().catch(() => ({}))) as Record<string, any>;
        const table = String(body.table ?? '');
        const fields = Object.hasOwn(schema, table) ? schema[table] : undefined;
        if (!fields) {
          return Response.json({ error: `Unknown table "${table}".` }, { status: 400 });
        }

        if (body.action === 'insert' || body.action === 'update') {
          const data = body.data && typeof body.data === 'object' ? body.data : {};
          const id =
            body.action === 'update'
              ? String(body.id ?? data.id ?? '')
              : newRowId(data.id);
          if (!id) return Response.json({ error: 'id required.' }, { status: 400 });
          const ts = await db.withTransaction(async (tx) => {
            const existing =
              body.action === 'update'
                ? await tx.query<Record<string, any>>(
                    `SELECT * FROM ${q(table)} WHERE ${q('id')} = ? LIMIT 1`,
                    [id],
                  )
                : [];
            const merged = existing[0]
              ? { ...fromDbRow(fields, existing[0]), ...data }
              : data;
            const op = body.action === 'update' ? 'patch' : 'insert';
            const c = await recordChange(tx, table, id, '_server_changes', '_server_sync_clock', undefined, op);
            await upsertTableRow(tx, table, fields, id, merged, c);
            return c;
          });
          broker.publish({
            scopeId: typeof data.scope_id === 'string' && data.scope_id ? data.scope_id : 'default',
            tableName: table,
            checkpoint: ts,
            rowId: id,
            op: body.action === 'update' ? 'patch' : 'insert',
            changedCols: Object.keys(data),
          });
          statsCache = null;
          return Response.json({ success: true, id, checkpoint: ts });
        }

        if (body.action === 'remove') {
          const id = String(body.id ?? '');
          if (!id) return Response.json({ error: 'id required.' }, { status: 400 });
          const ts = await db.withTransaction(async (tx) => {
            const c = await recordChange(tx, table, id, '_server_changes', '_server_sync_clock', undefined, 'remove');
            await setRowDeleted(tx, table, id, true, c);
            return c;
          });
          broker.publish({
            scopeId: 'default',
            tableName: table,
            checkpoint: ts,
            rowId: id,
            op: 'remove',
          });
          statsCache = null;
          return Response.json({ success: true, checkpoint: ts });
        }

        return Response.json({ error: 'Unsupported action.' }, { status: 400 });
      },
    },
    '/api/outbox': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const status = new URL(request.url).searchParams.get('status') || 'all';
        const where = status !== 'all' ? 'WHERE status = ?' : '';
        const params = status !== 'all' ? [status] : [];
        const rows = await db.query<Record<string, any>>(
          `SELECT * FROM ${q('_server_outbox')} ${where} ORDER BY created_at DESC LIMIT 100`,
          params,
        );
        return Response.json({ rows });
      },
    },
    '/api/outbox/retry': {
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const body = (await request.json().catch(() => ({}))) as { id?: string };
        if (!body.id) return Response.json({ error: 'id required.' }, { status: 400 });
        await db.execute(
          `UPDATE ${q('_server_outbox')} SET status = ?, next_attempt_at = ? WHERE id = ?`,
          ['pending', Date.now(), body.id],
        );
        return Response.json({ success: true });
      },
    },
    '/api/outbox/purge': {
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const res = await db.execute(
          `DELETE FROM ${q('_server_outbox')} WHERE status = ?`,
          ['delivered'],
        );
        return Response.json({ success: true, deleted: Number(res.affectedRows ?? 0) });
      },
    },
    '/api/changes': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const limit = clampLimit(new URL(request.url).searchParams.get('limit'), 50, 200);
        const rows = await db.query<Record<string, any>>(
          `SELECT id, table_name, row_id, operation, ${q('timestamp')} AS ts FROM ${q('_server_changes')} ORDER BY ${q('timestamp')} DESC LIMIT ${limit}`,
        );
        return Response.json({ rows });
      },
    },
    '/api/changes/compact': {
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const body = (await request.json().catch(() => ({}))) as {
          retentionDays?: number;
          cutoffTimestamp?: number;
          purgeTombstones?: boolean;
          tombstoneRetentionDays?: number;
        };
        const res = await compactChangeLog(db, {
          retentionDays: Number(body.retentionDays ?? 30),
          cutoffTimestamp:
            body.cutoffTimestamp != null ? Number(body.cutoffTimestamp) : undefined,
          tombstoneTables: body.purgeTombstones ? Object.keys(schema) : undefined,
          tombstoneRetentionDays:
            body.tombstoneRetentionDays != null
              ? Number(body.tombstoneRetentionDays)
              : undefined,
        });
        statsCache = null;
        return Response.json({ success: true, ...res });
      },
    },
    '/api/auth': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const qStr = (new URL(request.url).searchParams.get('q') ?? '').trim().toLowerCase();
        const keys = await apiKeys.listKeys();
        let accounts: Array<Record<string, any>> = [];
        try {
          const sql = qStr
            ? 'SELECT id, email, display_name, console_role, console_active, failed_login_attempts, locked_until, created_at FROM _local_auth_accounts WHERE LOWER(email) LIKE ? OR LOWER(display_name) LIKE ? ORDER BY created_at DESC LIMIT 100'
            : 'SELECT id, email, display_name, console_role, console_active, failed_login_attempts, locked_until, created_at FROM _local_auth_accounts ORDER BY created_at DESC LIMIT 100';
          accounts = await db.query<Record<string, any>>(
            sql,
            qStr ? [`%${qStr}%`, `%${qStr}%`] : [],
          );
        } catch {
          accounts = [];
        }
        return Response.json({ keys, accounts });
      },
    },
    '/api/auth/users': {
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const body = (await request.json().catch(() => ({}))) as {
          action?: 'lock' | 'unlock' | 'delete' | 'setRole';
          id?: string;
          consoleRole?: 'super_admin' | 'admin' | null;
        };
        const id = String(body.id ?? '').trim();
        if (!id) return Response.json({ error: 'id required.' }, { status: 400 });
        const [target] = await db.query<{ id: string; console_role: string | null }>(
          'SELECT id, console_role FROM _local_auth_accounts WHERE id = ? LIMIT 1',
          [id],
        );
        if (!target) {
          return Response.json({ error: 'Account not found.' }, { status: 404 });
        }
        const isSuperAdmin =
          'consoleRole' in gate.auth && gate.auth.consoleRole === 'super_admin';
        if (body.action === 'setRole') {
          if (!isSuperAdmin) {
            return Response.json(
              { error: 'Only super_admin can change roles.' },
              { status: 403 },
            );
          }
          const nextRole =
            body.consoleRole === 'super_admin' || body.consoleRole === 'admin'
              ? body.consoleRole
              : null;
          if (target.console_role === 'super_admin' && nextRole !== 'super_admin') {
            return Response.json(
              { error: 'Cannot downgrade a super_admin account.' },
              { status: 403 },
            );
          }
          const activeVal =
            db.dialect === 'postgres' ? Boolean(nextRole) : nextRole ? 1 : 0;
          await db.execute(
            'UPDATE _local_auth_accounts SET console_role = ?, console_active = ?, updated_at = ? WHERE id = ?',
            [nextRole, activeVal, Date.now(), id],
          );
          return Response.json({ success: true });
        }
        if (
          (body.action === 'lock' || body.action === 'delete') &&
          target.console_role === 'super_admin' &&
          !isSuperAdmin
        ) {
          return Response.json(
            { error: 'Only super_admin can lock or delete a super_admin account.' },
            { status: 403 },
          );
        }
        if (body.action === 'lock') {
          await db.execute(
            'UPDATE _local_auth_accounts SET locked_until = ?, token_version = token_version + 1 WHERE id = ?',
            [Date.now() + 365 * 86_400_000, id],
          );
          return Response.json({ success: true });
        }
        if (body.action === 'unlock') {
          await db.execute(
            'UPDATE _local_auth_accounts SET locked_until = NULL, failed_login_attempts = 0 WHERE id = ?',
            [id],
          );
          return Response.json({ success: true });
        }
        if (body.action === 'delete') {
          await db.execute('DELETE FROM _local_auth_accounts WHERE id = ?', [id]);
          return Response.json({ success: true });
        }
        return Response.json({ error: 'Unsupported action.' }, { status: 400 });
      },
    },
    '/api/keys/verify': {
      POST: async ({ request }: { request: Request }) => {
        const body = (await request.json().catch(() => ({}))) as { apiKey?: string };
        const candidate = String(body.apiKey ?? extractAuthToken(request)).trim();
        if (!candidate) {
          return Response.json({ valid: false, error: 'apiKey is required.' }, { status: 400 });
        }
        if (safeEqual(candidate, settings.apiKey)) {
          return Response.json({ valid: true, isAdmin: true, role: 'admin' });
        }
        const verified = await apiKeys.verifyKey(candidate);
        if (!verified) {
          return Response.json({ valid: false }, { status: 401 });
        }
        return Response.json({
          valid: true,
          isAdmin: verified.isAdmin,
          role: verified.isAdmin ? 'admin' : 'user',
          userId: verified.userId ?? null,
        });
      },
    },
    '/api/keys/:id/revoke': {
      POST: async ({
        request,
        params,
      }: {
        request: Request;
        params: Record<string, string>;
      }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        await apiKeys.revokeKey(params.id);
        return Response.json({ success: true });
      },
    },
    '/api/keys': {
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const body = (await request.json().catch(() => ({}))) as {
          name?: string;
          role?: 'admin' | 'user';
          expiresInDays?: number | null;
          expiresAt?: number | null;
        };
        const days = Number(body.expiresInDays);
        const expiresAt =
          body.expiresAt && Number(body.expiresAt) > Date.now()
            ? Number(body.expiresAt)
            : Number.isFinite(days) && days > 0
              ? Date.now() + days * 86_400_000
              : null;
        const created = await apiKeys.createKey({
          name: String(body.name ?? 'Dashboard Key'),
          role: body.role === 'user' ? 'user' : 'admin',
          expiresAt,
        });
        return Response.json({ success: true, ...created });
      },
    },
    '/api/keys/:id': {
      DELETE: async ({
        request,
        params,
      }: {
        request: Request;
        params: Record<string, string>;
      }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        await apiKeys.deleteKey(params.id);
        return Response.json({ success: true });
      },
    },
    '/api/crons': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const rows = cronWorker ? await cronWorker.list() : [];
        return Response.json({ rows });
      },
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        if (!cronWorker) {
          return Response.json({ error: 'Crons disabled.' }, { status: 400 });
        }
        const body = (await request.json().catch(() => ({}))) as {
          name?: string;
          schedule?: string;
          enabled?: boolean;
          commandName?: string | null;
          commandArgs?: string | null;
        };
        try {
          await cronWorker.upsert({
            name: String(body.name ?? ''),
            schedule: String(body.schedule ?? ''),
            enabled: body.enabled,
            commandName: body.commandName,
            commandArgs: body.commandArgs,
          });
          return Response.json({ success: true });
        } catch (err) {
          return Response.json(
            { error: err instanceof Error ? err.message : 'Failed to save cron.' },
            { status: 400 },
          );
        }
      },
      DELETE: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        if (!cronWorker) {
          return Response.json({ error: 'Crons disabled.' }, { status: 400 });
        }
        const url = new URL(request.url);
        const name = url.searchParams.get('name') ?? '';
        try {
          await cronWorker.remove(name);
          return Response.json({ success: true });
        } catch (err) {
          return Response.json(
            { error: err instanceof Error ? err.message : 'Failed to delete cron.' },
            { status: 400 },
          );
        }
      },
    },
    '/api/crons/run': {
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        if (!cronWorker) {
          return Response.json({ error: 'Crons disabled.' }, { status: 400 });
        }
        const body = (await request.json().catch(() => ({}))) as { name?: string };
        try {
          const res = await cronWorker.runNow(String(body.name ?? ''));
          return Response.json({ success: true, ...res });
        } catch (err) {
          return Response.json(
            { error: err instanceof Error ? err.message : 'Cron run failed.' },
            { status: 404 },
          );
        }
      },
    },
    '/api/backups': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const url = new URL(request.url);
        const file = url.searchParams.get('file');
        const dir = path.resolve(settings.backupDir);
        if (!file) {
          const rows = await db
            .query<any>(
              'SELECT id, user_id, file_name, status, size_bytes, record_count, created_at FROM _lls_backups WHERE project_id IS NULL ORDER BY created_at DESC LIMIT 50',
            )
            .catch(() => []);
          return Response.json({
            backups: rows.map((b) => ({
              id: String(b.id),
              userId: String(b.user_id),
              fileName: String(b.file_name),
              status: String(b.status),
              sizeBytes: Number(b.size_bytes),
              recordCount: Number(b.record_count),
              createdAt: Number(b.created_at),
            })),
          });
        }
        const target = resolveSafePath(dir, path.basename(file));
        if (!target) {
          return Response.json({ error: 'Backup not found.' }, { status: 404 });
        }
        const raw = await fsp.readFile(target).catch(() => null);
        if (!raw) {
          return Response.json({ error: 'Backup not found.' }, { status: 404 });
        }
        return downloadResponse(raw, target, 'application/json; charset=utf-8');
      },
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const dir = path.resolve(settings.backupDir);
        await fsp.mkdir(dir, { recursive: true });
        const data: Record<string, unknown[]> = {};
        let recordCount = 0;
        const tableEntries = Object.entries(schema);
        const fetchedTables = await Promise.all(
          tableEntries.map(async ([table, fields]) => {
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
          userId: 'console',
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
        return Response.json({ success: true, backup });
      },
      DELETE: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const file = path.basename(new URL(request.url).searchParams.get('file') || '');
        if (!file) return Response.json({ error: 'file required.' }, { status: 400 });
        const target = resolveSafePath(settings.backupDir, file);
        if (target) await fsp.unlink(target).catch(() => {});
        await db.execute(
          'DELETE FROM _lls_backups WHERE file_name = ? AND project_id IS NULL',
          [file],
        );
        return Response.json({ success: true });
      },
    },
    '/api/env': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const rows = await db
          .query<any>(
            'SELECT var_key, var_value, is_secret, updated_at FROM _lls_env_vars WHERE project_id IS NULL ORDER BY var_key ASC',
          )
          .catch(() => []);
        return Response.json({
          vars: rows.map((r) => ({
            key: String(r.var_key),
            value: r.is_secret ? '••••••••' : String(r.var_value),
            isSecret: Boolean(r.is_secret),
            updatedAt: Number(r.updated_at),
          })),
        });
      },
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const body = (await request.json().catch(() => null)) as any;
        const key = String(body?.key ?? '').trim().toUpperCase();
        if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(key)) {
          return Response.json(
            { error: 'Invalid env key (use A-Z, 0-9, _).' },
            { status: 400 },
          );
        }
        const val = String(body?.value ?? '');
        const isSecret = Boolean(body?.isSecret);
        await db.execute(
          buildUpsertSql({
            table: '_lls_env_vars',
            conflictCols: ['var_key'],
            insertCols: ['var_key', 'project_id', 'var_value', 'is_secret', 'updated_at'],
            updateCols: ['project_id', 'var_value', 'is_secret', 'updated_at'],
            dialect: db.dialect,
          }),
          [
            key,
            null,
            val,
            db.dialect === 'postgres' ? isSecret : isSecret ? 1 : 0,
            Date.now(),
          ],
        );
        process.env[key] = val;
        return Response.json({ success: true });
      },
      DELETE: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const key = new URL(request.url).searchParams.get('key') || '';
        if (!key) return Response.json({ error: 'key required.' }, { status: 400 });
        await db.execute(
          'DELETE FROM _lls_env_vars WHERE var_key = ? AND project_id IS NULL',
          [key],
        );
        return Response.json({ success: true });
      },
    },
    '/api/storage': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const url = new URL(request.url);
        const bucket = url.searchParams.get('bucket');
        const limit = clampLimit(url.searchParams.get('limit'), 50);
        const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
        const buckets = await db
          .query<any>(
            'SELECT name, visibility, created_at FROM _lls_storage_buckets WHERE project_id IS NULL ORDER BY name ASC',
          )
          .catch(() => []);
        const where = bucket
          ? 'WHERE project_id IS NULL AND bucket = ?'
          : 'WHERE project_id IS NULL';
        const params = bucket ? [bucket] : [];
        const files = await db
          .query<any>(
            `SELECT * FROM _lls_storage_files ${where} ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`,
            params,
          )
          .catch(() => []);
        const [totals] = await db
          .query<any>(
            `SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS b FROM _lls_storage_files ${where}`,
            params,
          )
          .catch(() => [{ n: 0, b: 0 }]);
        return Response.json({
          buckets: buckets.map((b) => ({
            name: String(b.name),
            visibility: b.visibility === 'public' ? 'public' : 'private',
            createdAt: Number(b.created_at),
          })),
          files,
          totalFiles: Number(totals?.n ?? 0),
          totalBytes: Number(totals?.b ?? 0),
        });
      },
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const body = (await request.json().catch(() => null)) as any;
        const name = String(body?.name ?? '').trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) {
          return Response.json({ error: 'Invalid bucket name.' }, { status: 400 });
        }
        const vis = body?.visibility === 'public' ? 'public' : 'private';
        await db.execute(
          buildUpsertSql({
            table: '_lls_storage_buckets',
            conflictCols: ['name'],
            insertCols: ['name', 'visibility', 'project_id', 'created_at'],
            updateCols: ['visibility', 'project_id'],
            dialect: db.dialect,
          }),
          [name, vis, null, Date.now()],
        );
        return Response.json({ success: true, name, visibility: vis }, { status: 201 });
      },
      DELETE: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const url = new URL(request.url);
        const bucket = url.searchParams.get('bucket');
        const key = url.searchParams.get('key');
        if (bucket) {
          await db.execute(
            'DELETE FROM _lls_storage_buckets WHERE name = ? AND project_id IS NULL',
            [bucket],
          );
          return Response.json({ success: true });
        }
        if (key) {
          const target = resolveSafePath(settings.uploadDir, key);
          if (target) await fsp.unlink(target).catch(() => {});
          await db.execute(
            'DELETE FROM _lls_storage_files WHERE storage_key = ? AND project_id IS NULL',
            [key],
          );
          return Response.json({ success: true });
        }
        return Response.json({ error: 'bucket or key required.' }, { status: 400 });
      },
    },
    '/api/storage/upload': {
      POST: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const form = await request.formData().catch(() => null);
        const file = form?.get('file');
        const bucket = String(form?.get('bucket') ?? 'default')
          .trim()
          .toLowerCase();
        if (!(file instanceof File)) {
          return Response.json({ error: 'file is required.' }, { status: 400 });
        }
        if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(bucket)) {
          return Response.json({ error: 'Invalid bucket name.' }, { status: 400 });
        }
        const safeName = path.basename(file.name || 'upload.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
        const storageKey = `${bucket}/${crypto.randomUUID()}-${safeName}`;
        const target = resolveSafePath(settings.uploadDir, storageKey);
        if (!target) {
          return Response.json({ error: 'Invalid path.' }, { status: 400 });
        }
        await fsp.mkdir(path.dirname(target), { recursive: true });
        const buf = Buffer.from(await file.arrayBuffer());
        await fsp.writeFile(target, buf);
        const now = Date.now();
        const id = crypto.randomUUID();
        const mimeType = file.type || 'application/octet-stream';
        await db.execute(
          'INSERT INTO _lls_storage_files (id, project_id, storage_key, bucket, name, mime_type, size_bytes, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?)',
          [id, storageKey, bucket, file.name || safeName, mimeType, buf.byteLength, now],
        );
        return Response.json(
          {
            success: true,
            file: {
              id,
              storage_key: storageKey,
              bucket,
              name: file.name || safeName,
              mime_type: mimeType,
              size_bytes: buf.byteLength,
              created_at: now,
            },
          },
          { status: 201 },
        );
      },
    },
    '/api/storage/file': {
      GET: async ({ request }: { request: Request }) => {
        const gate = await requireAdmin(request);
        if (gate.error) return gate.error;
        const key = new URL(request.url).searchParams.get('key') || '';
        const target = key ? resolveSafePath(settings.uploadDir, key) : null;
        if (!target) {
          return Response.json({ error: 'File not found.' }, { status: 404 });
        }
        const raw = await fsp.readFile(target).catch(() => null);
        if (!raw) {
          return Response.json({ error: 'File not found.' }, { status: 404 });
        }
        return downloadResponse(raw, target, 'application/octet-stream');
      },
    },
    '/api/profile': {
      GET: async ({ request }: { request: Request }) => {
        const session = await adminSession.authenticate(request);
        if (!session) return authCtx.unauthorized();
        if (!session.userId) {
          return Response.json({
            profile: {
              id: null,
              email: 'API Key Session',
              displayName: 'System Admin',
              consoleRole: session.consoleRole,
              createdAt: null,
              updatedAt: null,
            },
          });
        }
        const [u] = await db.query<any>(
          'SELECT id, email, display_name, console_role, created_at, updated_at FROM _local_auth_accounts WHERE id = ? LIMIT 1',
          [session.userId],
        );
        if (!u) return authCtx.unauthorized();
        return Response.json({
          profile: {
            id: String(u.id),
            email: String(u.email),
            displayName: u.display_name ? String(u.display_name) : '',
            consoleRole: String(u.console_role ?? session.consoleRole),
            createdAt: Number(u.created_at),
            updatedAt: Number(u.updated_at),
          },
        });
      },
      POST: async ({ request }: { request: Request }) => {
        const session = await adminSession.authenticate(request);
        if (!session) return authCtx.unauthorized();
        if (!session.userId) {
          return Response.json(
            { error: 'Profile updates require an email console account.' },
            { status: 400 },
          );
        }
        const body = (await request.json().catch(() => ({}))) as {
          displayName?: string;
          currentPassword?: string;
          newPassword?: string;
        };
        const now = Date.now();
        if (body.newPassword) {
          if (body.newPassword.length < 8) {
            return Response.json(
              { error: 'New password must be at least 8 characters.' },
              { status: 400 },
            );
          }
          const [u] = await db.query<any>(
            'SELECT password_hash, salt, iterations, algorithm FROM _local_auth_accounts WHERE id = ? LIMIT 1',
            [session.userId],
          );
          if (!u) return authCtx.unauthorized();
          const ok = await verifyPassword(
            String(body.currentPassword ?? ''),
            u.password_hash,
            u.salt,
            Number(u.iterations),
            u.algorithm,
          );
          if (!ok) {
            return Response.json(
              { error: 'Current password is incorrect.' },
              { status: 401 },
            );
          }
          const hashed = await hashPassword(body.newPassword, {
            iterations: 100_000,
          });
          await db.execute(
            'UPDATE _local_auth_accounts SET password_hash = ?, salt = ?, iterations = ?, algorithm = ?, updated_at = ? WHERE id = ?',
            [
              hashed.hash,
              hashed.salt,
              hashed.iterations,
              hashed.algorithm,
              now,
              session.userId,
            ],
          );
        }
        if (body.displayName !== undefined) {
          await db.execute(
            'UPDATE _local_auth_accounts SET display_name = ?, updated_at = ? WHERE id = ?',
            [String(body.displayName).trim() || null, now, session.userId],
          );
        }
        return Response.json({ success: true });
      },
    },
  };
}
