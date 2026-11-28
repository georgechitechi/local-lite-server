import { describe, expect, it } from 'vitest';
import { loadSettings } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { createApp } from '../src/server.js';
import {
  defineCrons,
  nextCronTime,
  parseCronExpression,
} from '../src/services/crons.js';

describe('Cron parser and scheduler', () => {
  it('parses 5-field expressions and shorthands and computes next UTC run', () => {
    const parsed = parseCronExpression('*/15 9-11 * * 1-5');
    expect(parsed.minutes.has(0)).toBe(true);
    expect(parsed.minutes.has(15)).toBe(true);
    expect(parsed.minutes.has(10)).toBe(false);
    expect(parsed.hours.has(10)).toBe(true);

    // 2026-11-30 is Monday (dow = 1), 08:50 UTC -> next run at 09:00 UTC
    const monday0850 = Date.UTC(2026, 10, 30, 8, 50, 0);
    expect(nextCronTime('*/15 9-11 * * 1-5', monday0850)).toBe(
      Date.UTC(2026, 10, 30, 9, 0, 0),
    );

    // @daily at 10:00 UTC -> next midnight UTC
    expect(nextCronTime('@daily', Date.UTC(2026, 10, 30, 10, 0, 0))).toBe(
      Date.UTC(2026, 11, 1, 0, 0, 0),
    );

    expect(() => parseCronExpression('bad cron')).toThrow(/5 fields/);
    expect(() => parseCronExpression('70 * * * *')).toThrow(/Invalid cron range/);
  });

  it('claims due jobs atomically, records errors, and serves /api/crons', async () => {
    const settings = loadSettings({
      DB_DIALECT: 'sqlite',
      DB_PATH: ':memory:',
      SERVER_API_KEY: 'cron-admin-key',
    });
    const db = await createDatabase(settings);
    try {
      await runMigrations(db.executor);

      let runs = 0;
      const crons = defineCrons({
        heartbeat: {
          intervalMs: 60_000,
          handler: async () => {
            runs += 1;
          },
        },
        failing: {
          intervalMs: 60_000,
          handler: async () => {
            throw new Error('boom');
          },
        },
      });

      const app = createApp(
        settings,
        db.executor,
        {},
        new Map(),
        {},
        undefined,
        undefined,
        new Map(),
        new Map(),
        crons,
      );

      // Not due yet at t0
      const now = Date.now();
      expect(await app.cronWorker.processDue(now)).toEqual([]);
      expect(runs).toBe(0);

      // Due at now + 65s: runs once, records ok + error, clears lock
      const ran = await app.cronWorker.processDue(now + 65_000);
      expect(ran).toEqual(['heartbeat', 'failing']);
      expect(runs).toBe(1);

      // Same timestamp won't re-run because next_run_at moved forward
      expect(await app.cronWorker.processDue(now + 65_000)).toEqual([]);

      // Dashboard GET /api/crons lists status & error
      const listRes = await app.fetch(
        new Request('http://localhost/api/crons', {
          headers: { Authorization: 'Bearer cron-admin-key' },
        }),
      );
      expect(listRes.status).toBe(200);
      const listed = (await listRes.json()) as { rows: any[] };
      expect(listed.rows.find((r) => r.name === 'heartbeat')?.lastStatus).toBe('ok');
      const failRow = listed.rows.find((r) => r.name === 'failing');
      expect(failRow?.lastStatus).toBe('error');
      expect(failRow?.lastError).toBe('boom');

      // Dashboard POST /api/crons/run triggers manually
      const runRes = await app.fetch(
        new Request('http://localhost/api/crons/run', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer cron-admin-key',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: 'heartbeat' }),
        }),
      );
      expect(runRes.status).toBe(200);
      expect(runs).toBe(2);
    } finally {
      await db.close();
    }
  });
});
