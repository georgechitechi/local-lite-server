import crypto from 'node:crypto';
import {
  createEmailEndpoint,
  createServer,
  createSyncEventBroker,
  type SqlExecutor,
  type SyncEventBroker,
} from 'local-lite/server';
import { createApiKeyService } from './auth/apiKeys.js';
import { createAuthService } from './auth/auth.js';
import { handleOAuthTokenExchange } from './auth/oauth.js';
import { createDistributedRateLimiter } from './auth/rateLimit.js';
import {
  createCommandRuntime,
  type CommandRegistry,
} from './commands/index.js';
import type { ServerSettings } from './config.js';
import {
  corsHeaders,
  createHttpServer,
  createSmtpSender,
  smtpTransportConfig,
  type MailMessage,
} from './core/http.js';
import type { LensRegistry } from './db/lenses.js';
import type { ProjectionRegistry } from './db/projections.js';
import type { RulesDictionary } from './db/rules.js';
import type { SchemaDictionary } from './db/schema.js';
import { TableSyncStorage } from './db/tableStorage.js';
import { createAuthContext } from './http/authContext.js';
import { dashboardRoutes } from './http/routes/dashboard.js';
import { syncRoutes } from './http/routes/sync.js';
import { createWsUpgradeHandler, PresenceHub } from './http/ws.js';
import {
  createCronWorker,
  type CronRegistry,
} from './services/crons.js';
import type {
  CustomRoutesFactory,
  CustomRoutesMap,
} from './services/routes.js';

export { createHttpServer };

export function createApp(
  settings: ServerSettings,
  executor: SqlExecutor,
  schema: SchemaDictionary,
  commands: CommandRegistry = new Map(),
  rules: RulesDictionary = {},
  brokerOverride?: SyncEventBroker,
  customRoutesInput?: CustomRoutesMap | CustomRoutesFactory,
  lenses: LensRegistry = new Map(),
  projections: ProjectionRegistry = new Map(),
  crons: CronRegistry = new Map(),
) {
  const broker = brokerOverride ?? createSyncEventBroker();
  const storage = new TableSyncStorage(executor, { schema, rules, broker });
  const auth = createAuthService(settings, executor, null);
  const apiKeys = createApiKeyService(executor);
  const cmdRuntime = createCommandRuntime({
    registry: commands,
    db: executor,
    schema,
    broker,
    projections,
  });
  const smtpSender = settings.smtp ? createSmtpSender(settings.smtp) : null;
  const emailEndpoint = settings.smtp
    ? createEmailEndpoint({
        transport: smtpTransportConfig(settings.smtp),
        defaultFrom: settings.smtp.from,
      })
    : null;
  const sendMail = async (msg: MailMessage) => {
    if (!smtpSender) {
      throw new Error('SMTP is not configured (set SMTP_HOST etc.).');
    }
    await smtpSender(msg);
  };
  const syncWrite = async (
    tableName: string,
    rowId: string,
    payload: Record<string, unknown>,
  ) => {
    await storage.applyOperations(
      [{ id: crypto.randomUUID(), tableName, rowId, operation: 'UPDATE', payload }],
      undefined,
      { isAdmin: true },
    );
  };
  const syncDelete = async (tableName: string, rowId: string) => {
    await storage.applyOperations(
      [{ id: crypto.randomUUID(), tableName, rowId, operation: 'DELETE', payload: {} }],
      undefined,
      { isAdmin: true },
    );
  };

  const cronWorker = createCronWorker({
    db: executor,
    registry: crons,
    cmdRuntime,
    schema,
    broker,
    sendMail,
    syncWrite,
    syncDelete,
    onError: (err, name) =>
      console.error(`[local-lite-server] cron "${name}" failed:`, err),
  });
  const authLimiter = createDistributedRateLimiter(
    executor,
    20,
    60_000,
    settings.multiInstance,
  );
  const authCtx = createAuthContext({ settings, apiKeys, auth, authLimiter });

  const customRoutes =
    typeof customRoutesInput === 'function'
      ? customRoutesInput({
          db: executor,
          settings,
          schema,
          broker,
          resolveAuth: (req, allowQuery) =>
            authCtx.resolveAuth(req, allowQuery),
          sendMail,
          syncWrite,
          syncDelete,
        })
      : (customRoutesInput ?? {});

  const presence = new PresenceHub();
  const handleUpgrade = createWsUpgradeHandler({
    authCtx,
    db: executor,
    schema,
    rules,
    lenses,
    broker,
    cmdRuntime,
    presence,
  });

  const api = createServer({
    config: {},
    middleware: [
      async ({ request }, next) => {
        const started = performance.now();
        const cors = corsHeaders(request, settings);
        if (request.method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: cors });
        }
        let res: Response;
        try {
          res = await next();
        } catch (err) {
          console.error('[local-lite-server]', err);
          return Response.json(
            {
              error:
                err instanceof Error ? err.message : 'Internal Server Error',
            },
            { status: 500, headers: cors },
          );
        }
        const out = new Response(res.body, res);
        for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
        out.headers.set(
          'X-Response-Time',
          `${(performance.now() - started).toFixed(1)}ms`,
        );
        return out;
      },
    ],
    onError: (error) => console.error('[local-lite-server]', error),
    endpoints: {
      ...customRoutes,
      '/health': {
        GET: async () => {
          try {
            await executor.query('SELECT 1');
            return Response.json({
              ok: true,
              timestamp: new Date().toISOString(),
            });
          } catch {
            return Response.json(
              { ok: false, timestamp: new Date().toISOString() },
              { status: 503 },
            );
          }
        },
      },
      '/auth/google-token': {
        POST: async ({ request }) =>
          (await authCtx.rateLimited(request)) ??
          handleOAuthTokenExchange(request),
      },
      '/auth/github-token': {
        POST: async ({ request }) =>
          (await authCtx.rateLimited(request)) ??
          handleOAuthTokenExchange(request),
      },
      '/auth/api-keys': {
        GET: async ({ request }) => {
          const userAuth = await authCtx.resolveAuth(request);
          if (!userAuth?.userId) return authCtx.unauthorized();
          const requests = await apiKeys.listRequests({ userId: userAuth.userId });
          return Response.json({ requests });
        },
      },
      '/auth/api-keys/request': {
        POST: async ({ request }) => {
          const limited = await authCtx.rateLimited(request);
          if (limited) return limited;
          const userAuth = await authCtx.resolveAuth(request);
          if (!userAuth?.userId) return authCtx.unauthorized();
          const body = (await request.json().catch(() => ({}))) as {
            name?: string;
            note?: string;
            projectId?: string;
          };
          const [acct] = await executor.query<{ email: string }>(
            'SELECT email FROM _local_auth_accounts WHERE id = ? LIMIT 1',
            [userAuth.userId],
          );
          try {
            const reqRecord = await apiKeys.requestKey({
              userId: userAuth.userId,
              userEmail: acct?.email ?? userAuth.userId,
              name: String(body.name ?? ''),
              note: body.note ?? null,
              projectId: body.projectId ?? settings.appName,
            });
            return Response.json({ success: true, request: reqRecord }, { status: 201 });
          } catch (err: any) {
            return Response.json({ error: err?.message || 'Invalid request.' }, { status: 400 });
          }
        },
      },
      '/auth/api-keys/:id/claim': {
        POST: async ({ request, params }) => {
          const userAuth = await authCtx.resolveAuth(request);
          if (!userAuth?.userId) return authCtx.unauthorized();
          const key = await apiKeys.claimIssuedKey(params.id, userAuth.userId);
          if (!key) {
            return Response.json(
              { error: 'No unclaimed key found for this request.' },
              { status: 404 },
            );
          }
          return Response.json({ success: true, key });
        },
      },
      '/auth/*': {
        POST: async ({ request }) =>
          (await authCtx.rateLimited(request)) ?? auth.handler(request),
      },
      '/email': {
        POST: async (ctx) => {
          if (!(await authCtx.resolveAuth(ctx.request))) {
            return authCtx.unauthorized();
          }
          if (!emailEndpoint?.POST) {
            return Response.json(
              { error: 'SMTP is not configured (set SMTP_HOST etc.).' },
              { status: 503 },
            );
          }
          return emailEndpoint.POST(ctx);
        },
      },
      ...syncRoutes({
        authCtx,
        db: executor,
        schema,
        rules,
        lenses,
        storage,
        broker,
        cmdRuntime,
      }),
      ...(settings.dashboard
        ? dashboardRoutes({
            authCtx,
            db: executor,
            settings,
            schema,
            broker,
            apiKeys,
            cmdRuntime,
            lenses,
            projections,
            cronWorker,
            getWsStats: handleUpgrade.getStats,
          })
        : {}),
    },
  });

  return {
    fetch: (req: Request) => api.fetch(req),
    handleUpgrade,
    presence,
    broker,
    cmdRuntime,
    cronWorker,
  };
}
