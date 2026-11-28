import {
  quoteIdent,
  type SqlExecutor,
  type SyncEventBroker,
} from 'local-lite/server';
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

  return {
    '/': { GET: () => serveDashboardAsset('index.html') },
    '/admin': { GET: () => serveDashboardAsset('index.html') },
    '/admin/login': {
      GET: ({ request }: { request: Request }) => {
        const url = new URL(request.url);
        const wantsHtml =
          url.searchParams.get('format') !== 'json' &&
          (request.headers.get('accept') ?? '').includes('text/html');
        if (wantsHtml) {
          return serveDashboardAsset('index.html');
        }
        return adminSession.getLoginStatus(request);
      },
      POST: ({ request }: { request: Request }) =>
        adminSession.postLogin(request),
    },
    '/admin/logout': {
      POST: async ({ request }: { request: Request }) => {
        const session = await adminSession.authenticate(request).catch(() => null);
        return adminSession.postLogout(request, session);
      },
    },
    '/admin/*': { GET: () => serveDashboardAsset('index.html') },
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
        return serveDashboardAsset(pathname.slice(1));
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

        let checkpoint = 0;
        let compactedFloor = 0;
        let changeLogCount = 0;
        try {
          const clock = await db.query<{
            checkpoint?: number;
            compacted_floor?: number;
          }>(
            `SELECT checkpoint, compacted_floor FROM ${q('_server_sync_clock')} WHERE id = 1`,
          );
          checkpoint = Number(clock[0]?.checkpoint ?? 0);
          compactedFloor = Number(clock[0]?.compacted_floor ?? 0);
          const cnt = await db.query<{ n?: number }>(
            `SELECT COUNT(*) AS n FROM ${q('_server_changes')}`,
          );
          changeLogCount = Number(cnt[0]?.n ?? 0);
        } catch {
          // ignore if uninitialized in minimal mocks
        }

        const outbox = { pending: 0, delivered: 0, deadLetter: 0 };
        try {
          const ob = await db.query<{ status: string; n: number }>(
            `SELECT status, COUNT(*) AS n FROM ${q('_server_outbox')} GROUP BY status`,
          );
          for (const r of ob) {
            if (r.status === 'pending') outbox.pending = Number(r.n);
            else if (r.status === 'delivered') outbox.delivered = Number(r.n);
            else if (r.status === 'dead_letter') outbox.deadLetter = Number(r.n);
          }
        } catch {
          // ignore if uninitialized
        }

        const tables: Array<{ name: string; count: number }> = [];
        for (const t of Object.keys(schema)) {
          try {
            const rows = await db.query<{ n?: number }>(
              `SELECT COUNT(*) AS n FROM ${q(t)} WHERE ${q('deleted')} = ${notDeleted}`,
            );
            tables.push({ name: t, count: Number(rows[0]?.n ?? 0) });
          } catch {
            tables.push({ name: t, count: 0 });
          }
        }

        const sync = { checkpoint, compactedFloor, changeLogCount };
        statsCache = {
          expiresAt: Date.now() + STATS_CACHE_TTL_MS,
          sync,
          outbox,
          tables,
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
            const c = await recordChange(tx, table, id);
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
            const c = await recordChange(tx, table, id);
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
          `SELECT id, table_name, row_id, ${q('timestamp')} AS ts FROM ${q('_server_changes')} ORDER BY ${q('timestamp')} DESC LIMIT ${limit}`,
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
            ? 'SELECT id, email, display_name, failed_login_attempts, locked_until, created_at FROM _local_auth_accounts WHERE LOWER(email) LIKE ? OR LOWER(display_name) LIKE ? ORDER BY created_at DESC LIMIT 100'
            : 'SELECT id, email, display_name, failed_login_attempts, locked_until, created_at FROM _local_auth_accounts ORDER BY created_at DESC LIMIT 100';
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
          action?: 'lock' | 'unlock' | 'delete';
          id?: string;
        };
        const id = String(body.id ?? '').trim();
        if (!id) return Response.json({ error: 'id required.' }, { status: 400 });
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
  };
}
