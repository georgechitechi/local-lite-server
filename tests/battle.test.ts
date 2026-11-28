import { describe, expect, it } from 'vitest';
import { createSyncEventBroker } from 'local-lite/server';
import { createApiKeyService } from '../src/auth/apiKeys.js';
import { defineCommand, type CommandRegistry } from '../src/commands/index.js';
import { loadSettings } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { defineLenses } from '../src/db/lenses.js';
import { runMigrations } from '../src/db/migrations.js';
import { defineProjection, defineProjections } from '../src/db/projections.js';
import { normalizeSchema } from '../src/db/schema.js';
import { decodeWsFrames, encodeWsFrame, PresenceHub } from '../src/http/ws.js';
import { createApp } from '../src/server.js';
import { createCronWorker, defineCrons } from '../src/services/crons.js';
import { createOutboxWorker } from '../src/services/outbox.js';

const env = {
  DB_DIALECT: 'mysql',
  DB_HOST: 'h',
  DB_USER: 'u',
  DB_NAME: 'n',
  SERVER_API_KEY: 'admin-key',
  APP_SECRET: 's'.repeat(32),
} as NodeJS.ProcessEnv;

const schema = normalizeSchema({
  items: { name: 'string' },
});

describe('Battle Tests: Security, Limits, Framing & Concurrency', () => {
  it('encodes and decodes 16-bit (>126B) and 64-bit (>65KB) RFC 6455 frames', () => {
    const med = Buffer.alloc(300, 'a');
    const medDecoded = decodeWsFrames(encodeWsFrame(0x1, med));
    expect(medDecoded.frames).toHaveLength(1);
    expect(medDecoded.frames[0].payload.equals(med)).toBe(true);

    const large = Buffer.alloc(70_000, 'b');
    const largeFrame = encodeWsFrame(0x1, large);
    // Partial buffer returns 0 frames and preserves bytes in rest
    const partial = decodeWsFrames(largeFrame.subarray(0, 100));
    expect(partial.frames).toHaveLength(0);
    expect(partial.rest.length).toBe(100);

    const full = decodeWsFrames(largeFrame);
    expect(full.frames).toHaveLength(1);
    expect(full.frames[0].payload.equals(large)).toBe(true);
  });

  it('tracks PresenceHub rooms, stats, and cleans up on leaveAll', () => {
    const hub = new PresenceHub();
    const inboxA: any[] = [];
    const inboxB: any[] = [];
    hub.join('room1', 'a', { cursor: 1 }, (m) => inboxA.push(m));
    hub.join('room1', 'b', { cursor: 2 }, (m) => inboxB.push(m));
    expect(hub.getStats()).toEqual({ rooms: 1, members: 2 });

    hub.broadcast('room1', 'a', 'ping', { ok: true });
    expect(inboxB.some((m) => m.type === 'presence.event' && m.from === 'a')).toBe(true);
    expect(inboxA.some((m) => m.type === 'presence.event')).toBe(false);

    hub.leaveAll('a');
    expect(hub.getStats()).toEqual({ rooms: 1, members: 1 });
    hub.leaveAll('b');
    expect(hub.getStats()).toEqual({ rooms: 0, members: 0 });
  });

  it('blocks path traversal on /assets/* and rejects non-admin access on /stats.json and /api/*', async () => {
    const keys = new Map<string, any>();
    const db: any = {
      dialect: 'mysql',
      query: async (sql: string, params: any[] = []) => {
        if (sql.includes('FROM _lls_api_keys WHERE key_hash')) {
          for (const k of keys.values()) {
            if (k.key_hash === params[0]) return [k];
          }
        }
        return [];
      },
      execute: async (sql: string, p: any[] = []) => {
        if (sql.startsWith('INSERT INTO _lls_api_keys')) {
          keys.set(p[0], {
            id: p[0],
            name: p[1],
            key_prefix: p[2],
            key_hash: p[3],
            role: p[4],
            user_id: p[5],
            project_id: p[6],
            expires_at: p[7],
            revoked_at: null,
            last_used_at: null,
            created_at: p[8],
          });
        }
        return { affectedRows: 1 };
      },
      withTransaction: async (fn: any) => fn(db),
    };
    const app = createApp(loadSettings(env), db, schema);

    // Path traversal attempt must never leak .env
    const trav = await app.fetch(new Request('http://localhost/assets/../../.env'));
    expect(trav.status).not.toBe(200);
    const body = await trav.text();
    expect(body).not.toContain('SERVER_API_KEY');

    // Non-admin user key is rejected with 403 on admin dashboard APIs
    const svc = createApiKeyService(db);
    const { key: userKey } = await svc.createKey({
      name: 'Readonly User',
      role: 'user',
      userId: 'u1',
    });

    const statsRes = await app.fetch(
      new Request('http://localhost/stats.json', {
        headers: { Authorization: `Bearer ${userKey}` },
      }),
    );
    expect(statsRes.status).toBe(403);

    const apiRes = await app.fetch(
      new Request('http://localhost/api/rows?table=items', {
        headers: { Authorization: `Bearer ${userKey}` },
      }),
    );
    expect(apiRes.status).toBe(403);
  });

  it('caps recursive projections at depth 4 and returns 404 for unknown commands', async () => {
    const rows = new Map<string, any>();
    let checkpoint = 0;
    const db: any = {
      dialect: 'mysql',
      query: async (sql: string, params: any[] = []) => {
        if (sql.includes('FOR UPDATE')) return [{ checkpoint }];
        if (sql.includes('FROM `items` WHERE `id` = ?')) {
          const r = rows.get(params[0]);
          return r ? [r] : [];
        }
        return [];
      },
      execute: async (sql: string, params: any[] = []) => {
        if (sql.startsWith('UPDATE `_server_sync_clock`')) checkpoint = Number(params[0]);
        else if (sql.startsWith('INSERT INTO `items`')) {
          rows.set(params[0], { id: params[0], name: params[1], updated_at: params[2], deleted: params[3] });
        }
        return { affectedRows: 1 };
      },
      withTransaction: async (fn: any) => fn(db),
    };

    let projCalls = 0;
    const projections = defineProjections({
      looping: defineProjection({
        on: 'items',
        handler: async ({ db: txDb }) => {
          projCalls += 1;
          await txDb.insert('items', { name: `depth-${projCalls}` });
        },
      }),
    });
    const commands: CommandRegistry = new Map([
      ['items/add', defineCommand({ handler: ({ db: txDb }) => txDb.insert('items', { name: 'root' }) })],
    ]);

    const app = createApp(
      loadSettings(env),
      db,
      schema,
      commands,
      {},
      createSyncEventBroker(),
      undefined,
      new Map(),
      projections,
    );

    const unknown = await app.fetch(
      new Request('http://localhost/cmd/items/missing', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-key' },
      }),
    );
    expect(unknown.status).toBe(404);

    const ok = await app.fetch(
      new Request('http://localhost/cmd/items/add', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-key' },
      }),
    );
    expect(ok.status).toBe(200);
    // Recursion guard stops at depth 4 instead of overflowing the stack
    expect(projCalls).toBe(4);
  });

  it('prevents concurrent outbox worker re-entrancy', async () => {
    let slowQueries = 0;
    const db: any = {
      dialect: 'mysql',
      query: async () => {
        slowQueries += 1;
        await new Promise((r) => setTimeout(r, 30));
        return [];
      },
      execute: async () => ({ affectedRows: 0 }),
    };

    const worker = createOutboxWorker({ db, handlers: {} });
    const [r1, r2] = await Promise.all([worker.processBatch(), worker.processBatch()]);
    expect(slowQueries).toBe(1);
    expect(r1).toEqual({ processed: 0, delivered: 0, failed: 0 });
    expect(r2).toEqual({ processed: 0, delivered: 0, failed: 0 });
  });

  it('serializes concurrent SQLite write transactions and prevents multi-worker cron double-execution', async () => {
    const sqliteSettings = loadSettings({
      DB_DIALECT: 'sqlite',
      DB_PATH: ':memory:',
      SERVER_API_KEY: 'admin-key',
      APP_SECRET: 's'.repeat(32),
    });
    const db = await createDatabase(sqliteSettings);
    try {
      await runMigrations(db.executor);
      await db.executor.execute(
        'CREATE TABLE IF NOT EXISTS "items" ("id" VARCHAR(128) PRIMARY KEY, "name" TEXT, "updated_at" BIGINT NOT NULL, "deleted" INTEGER NOT NULL DEFAULT 0)',
      );

      let cronRuns = 0;
      const registry = defineCrons({
        syncJob: {
          intervalMs: 60_000,
          handler: async () => {
            cronRuns += 1;
            await new Promise((r) => setTimeout(r, 15));
          },
        },
      });
      const lenses = defineLenses({
        allItems: { table: 'items' },
      });
      const app = createApp(
        sqliteSettings,
        db.executor,
        schema,
        new Map(),
        {},
        undefined,
        undefined,
        lenses,
        new Map(),
        registry,
      );

      // 10 parallel sync writes on SQLite must serialize cleanly with monotonic timestamps
      const syncResponses = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          app.fetch(
            new Request('http://localhost/sync', {
              method: 'POST',
              headers: {
                Authorization: 'Bearer admin-key',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                operations: [
                  {
                    id: `op-${i}`,
                    tableName: 'items',
                    rowId: `row-${i}`,
                    operation: 'UPDATE',
                    payload: { name: `Item ${i}` },
                  },
                ],
              }),
            }),
          ),
        ),
      );
      expect(syncResponses.every((r) => r.status === 200)).toBe(true);

      // Seed at t0, then race two competing cron workers at t0 + 120s
      await app.cronWorker.list();
      const w2 = createCronWorker({
        db: db.executor,
        registry,
        cmdRuntime: app.cmdRuntime,
        schema,
        broker: app.broker,
      });
      const future = Date.now() + 120_000;
      const [a, b] = await Promise.all([
        app.cronWorker.processDue(future),
        w2.processDue(future),
      ]);
      expect(cronRuns).toBe(1);
      expect([...a, ...b]).toEqual(['syncJob']);

      // Malformed inputs return 400/404, never 500
      const badArgs = await app.fetch(
        new Request('http://localhost/sync/lens/allItems?args={broken', {
          headers: { Authorization: 'Bearer admin-key' },
        }),
      );
      expect(badArgs.status).toBe(400);

      const missingCron = await app.fetch(
        new Request('http://localhost/api/crons/run', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer admin-key',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: 'nope' }),
        }),
      );
      expect(missingCron.status).toBe(404);
    } finally {
      await db.close();
    }
  });

  it('verifies API keys via /api/keys/verify, supports syncWrite/syncDelete on routes & crons, and purges tombstones on compact', async () => {
    const sqliteSettings = loadSettings({
      DB_DIALECT: 'sqlite',
      DB_PATH: ':memory:',
      SERVER_API_KEY: 'admin-key',
      APP_SECRET: 's'.repeat(32),
    });
    const db = await createDatabase(sqliteSettings);
    try {
      await runMigrations(db.executor);
      await db.executor.execute(
        'CREATE TABLE IF NOT EXISTS "items" ("id" VARCHAR(128) PRIMARY KEY, "name" TEXT, "updated_at" BIGINT NOT NULL, "deleted" INTEGER NOT NULL DEFAULT 0)',
      );

      const crons = defineCrons({
        cronWrite: {
          intervalMs: 60_000,
          handler: async (ctx) => {
            await ctx.syncWrite?.('items', 'from-cron', { name: 'Cron Item' });
          },
        },
      });
      const app = createApp(
        sqliteSettings,
        db.executor,
        schema,
        new Map(),
        {},
        undefined,
        (ctx) => ({
          '/custom-sync': {
            POST: async () => {
              await ctx.syncWrite('items', 'from-route', { name: 'Route Item' });
              await ctx.syncWrite('items', 'old-deleted', { name: 'Gone' });
              await ctx.syncDelete('items', 'old-deleted');
              return Response.json({ ok: true });
            },
          },
        }),
        new Map(),
        new Map(),
        crons,
      );

      // 1. /api/keys/verify
      const emptyVerify = await app.fetch(
        new Request('http://localhost/api/keys/verify', { method: 'POST', body: '{}' }),
      );
      expect(emptyVerify.status).toBe(400);

      const masterVerify = await app.fetch(
        new Request('http://localhost/api/keys/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: 'admin-key' }),
        }),
      );
      expect(masterVerify.status).toBe(200);
      expect(await masterVerify.json()).toMatchObject({ valid: true, isAdmin: true });

      const createKeyRes = await app.fetch(
        new Request('http://localhost/api/keys', {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-key', 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Worker', role: 'user' }),
        }),
      );
      const created = (await createKeyRes.json()) as {
        key: string;
        record: { id: string };
      };
      const userVerify = await app.fetch(
        new Request('http://localhost/api/keys/verify', {
          method: 'POST',
          headers: { 'x-api-key': created.key },
        }),
      );
      expect(userVerify.status).toBe(200);
      expect(await userVerify.json()).toMatchObject({ valid: true, isAdmin: false });

      await app.fetch(
        new Request(`http://localhost/api/keys/${created.record.id}/revoke`, {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-key' },
        }),
      );
      const revokedVerify = await app.fetch(
        new Request('http://localhost/api/keys/verify', {
          method: 'POST',
          headers: { 'x-api-key': created.key },
        }),
      );
      expect(revokedVerify.status).toBe(401);

      // 2. syncWrite/syncDelete on custom route & cron
      const routeRes = await app.fetch(new Request('http://localhost/custom-sync', { method: 'POST' }));
      expect(routeRes.status).toBe(200);
      await app.cronWorker.runNow('cronWrite');

      const activeRows = await db.executor.query<{ id: string }>('SELECT id FROM items WHERE deleted = 0');
      expect(activeRows.map((r) => r.id).sort()).toEqual(['from-cron', 'from-route']);

      // 3. compactChangeLog with purgeTombstones
      const compactRes = await app.fetch(
        new Request('http://localhost/api/changes/compact', {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-key', 'Content-Type': 'application/json' },
          body: JSON.stringify({ cutoffTimestamp: Date.now() + 10_000, purgeTombstones: true }),
        }),
      );
      expect(compactRes.status).toBe(200);
      const compactJson = (await compactRes.json()) as any;
      expect(compactJson.tombstonesPurged).toBe(1);
      // 4. /email endpoint requires auth and returns 503 when SMTP is unconfigured
      const unauthEmail = await app.fetch(
        new Request('http://localhost/email', { method: 'POST', body: '{}' }),
      );
      expect(unauthEmail.status).toBe(401);

      const noSmtpEmail = await app.fetch(
        new Request('http://localhost/email', {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-key', 'Content-Type': 'application/json' },
          body: JSON.stringify({ to: 'a@b.com', subject: 'Hi', text: 'Test' }),
        }),
      );
      expect(noSmtpEmail.status).toBe(503);
    } finally {
      await db.close();
    }
  });
});
