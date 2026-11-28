import { describe, expect, it } from 'vitest';
import { loadSettings } from '../../src/config.js';
import { createDatabase } from '../../src/db/client.js';
import {
  CommandRejection,
  defineCommand,
  type CommandRegistry,
} from '../../src/commands/index.js';
import { compactChangeLog } from '../../src/core/changes.js';
import { defineLens, defineLenses } from '../../src/db/lenses.js';
import { runMigrations } from '../../src/db/migrations.js';
import { defineProjection, defineProjections } from '../../src/db/projections.js';
import { defineRules } from '../../src/db/rules.js';
import { applySchema, normalizeSchema } from '../../src/db/schema.js';
import { createApp } from '../../src/server.js';
import { createOutboxWorker } from '../../src/services/outbox.js';

function parseDbUrl(dialect: 'mysql' | 'postgres' | 'sqlite', rawUrl: string) {
  if (dialect === 'sqlite') {
    return loadSettings({
      DB_DIALECT: 'sqlite',
      DB_PATH: rawUrl,
      SERVER_API_KEY: 'it-admin-key',
      APP_SECRET: 'it-secret-key-0123456789abcdef0123',
    });
  }
  const u = new URL(rawUrl);
  return loadSettings({
    DB_DIALECT: dialect,
    DB_HOST: u.hostname,
    DB_PORT: u.port || (dialect === 'postgres' ? '5432' : '3306'),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
    DB_NAME: u.pathname.replace(/^\//, ''),
    SERVER_API_KEY: 'it-admin-key',
    APP_SECRET: 'it-secret-key-0123456789abcdef0123',
  });
}

async function runEngineSuite(dialect: 'mysql' | 'postgres' | 'sqlite', rawUrl: string) {
  const settings = parseDbUrl(dialect, rawUrl);
  const database = await createDatabase(settings);
  try {
    await runMigrations(database.executor);
    const schema = normalizeSchema({
      it_notes: { title: 'string', user_id: 'string', pinned: 'boolean' },
      it_stats: { user_id: 'string', count: 'number' },
    });
    await applySchema(database.executor, schema);

    const rules = defineRules({
      it_notes: {
        read: 'owner',
        write: 'owner',
      },
      it_stats: {
        read: 'owner',
      },
    });
    const cmds: CommandRegistry = new Map([
      [
        'notes/create',
        defineCommand<{ title: string; user_id: string; pinned?: boolean; reject?: boolean }>({
          isolation: 'serializable',
          handler: async ({ db, emit }, args) => {
            if (args.reject) {
              throw new CommandRejection('BAD_NOTE', 'Rejected by domain rule');
            }
            const row = await db.insert('it_notes', {
              title: args.title,
              user_id: args.user_id,
              pinned: Boolean(args.pinned),
            });
            emit('note.created', { id: row.id });
            return row;
          },
        }),
      ],
    ]);
    const lenses = defineLenses({
      myNotes: defineLens({
        table: 'it_notes',
        where: ({ auth }) => ({ user_id: auth.userId ?? '' }),
      }),
    });
    const projections = defineProjections({
      userNoteCount: defineProjection({
        on: 'it_notes',
        handler: async ({ db }, change) => {
          if (change.op !== 'insert' || !change.after) return;
          const sid = `stat_${change.after.user_id}`;
          const existing = await db.get('it_stats', sid);
          if (!existing) {
            await db.insert('it_stats', {
              id: sid,
              user_id: change.after.user_id,
              count: 1,
            });
          } else {
            await db.patch('it_stats', sid, {
              count: Number(existing.count) + 1,
            });
          }
        },
      }),
    });
    const app = createApp(
      settings,
      database.executor,
      schema,
      cmds,
      rules,
      undefined,
      undefined,
      lenses,
      projections,
    );

    const signup = await app.fetch(
      new Request('http://x/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'signup',
          email: `it-${Date.now()}@example.com`,
          password: 'password123',
        }),
      }),
    );
    expect(signup.status).toBe(200);
    const { token, user } = (await signup.json()) as {
      token: string;
      user: { id: string };
    };

    // RLS blocks writing another user's row
    const blocked = await app.fetch(
      new Request('http://x/sync', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          operations: [
            {
              id: 'op1',
              tableName: 'it_notes',
              rowId: 'r-bad',
              operation: 'INSERT',
              timestamp: 1,
              payload: { title: 'No', user_id: 'other', pinned: false },
            },
          ],
        }),
      }),
    );
    expect(blocked.status).toBe(403);

    // Command execution against real SQL engine with Idempotency-Key + projection + outbox
    const created = await app.fetch(
      new Request('http://x/cmd/notes/create', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'idempotency-key': `it-idem-${Date.now()}`,
        },
        body: JSON.stringify({
          args: { title: 'Live DB', user_id: user.id, pinned: true },
        }),
      }),
    );
    expect(created.status).toBe(200);
    const createdBody = (await created.json()) as any;
    expect(createdBody.checkpoint).toBeGreaterThan(0);

    // Rejected command returns 409 and rolls back atomically
    const rejected = await app.fetch(
      new Request('http://x/cmd/notes/create', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          args: { title: 'Nope', user_id: user.id, reject: true },
        }),
      }),
    );
    expect(rejected.status).toBe(409);

    // Lens delta pull + snapshot with RLS SQL pushdown
    const lensPull = await app.fetch(
      new Request('http://x/sync/lens/myNotes?since=0', {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(lensPull.status).toBe(200);
    const lensData = (await lensPull.json()) as any;
    expect(
      lensData.changes.changes.some((c: any) => c.payload?.title === 'Live DB'),
    ).toBe(true);

    const snap = await app.fetch(
      new Request('http://x/sync/snapshot/myNotes?format=json', {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(snap.status).toBe(200);
    const snapData = (await snap.json()) as any;
    expect(snapData.rows.some((r: any) => r.title === 'Live DB')).toBe(true);

    // Outbox worker delivers emitted event from real DB
    const delivered: string[] = [];
    const worker = createOutboxWorker({
      db: database.executor,
      handlers: {
        'note.created': async (ev) => {
          delivered.push(ev.topic);
        },
      },
    });
    const obRes = await worker.processBatch(Date.now() + 1000);
    expect(obRes.delivered).toBeGreaterThanOrEqual(1);
    expect(delivered).toContain('note.created');

    // Compaction + resyncRequired check against real DB
    await compactChangeLog(database.executor, {
      cutoffTimestamp: createdBody.checkpoint,
    });
    const stalePull = await app.fetch(
      new Request('http://x/sync/lens/myNotes?since=1', {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    const staleData = (await stalePull.json()) as any;
    expect(staleData.resyncRequired).toBe(true);
  } finally {
    await database.close();
  }
}

describe('Live SQLite integration', () => {
  it('runs migrations, RLS, lenses, snapshots, commands, projections, outbox, and compaction', async () => {
    await runEngineSuite('sqlite', ':memory:');
  });
});

describe.runIf(Boolean(process.env.TEST_MYSQL_URL))(
  'Live MySQL integration',
  () => {
    it('runs migrations, RLS, lenses, snapshots, commands, projections, outbox, and compaction', async () => {
      await runEngineSuite('mysql', process.env.TEST_MYSQL_URL!);
    });
  },
);

describe.runIf(Boolean(process.env.TEST_POSTGRES_URL))(
  'Live PostgreSQL integration',
  () => {
    it('runs migrations, RLS, lenses, snapshots, commands, projections, outbox, and compaction', async () => {
      await runEngineSuite('postgres', process.env.TEST_POSTGRES_URL!);
    });
  },
);
