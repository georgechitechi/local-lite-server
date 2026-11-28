import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { defineCommand } from '../src/commands/index.js';
import { loadSettings } from '../src/config.js';
import { defineLens, defineLenses } from '../src/db/lenses.js';
import { defineProjection, defineProjections } from '../src/db/projections.js';
import { normalizeSchema } from '../src/db/schema.js';
import { createApp } from '../src/server.js';

const env = {
  DB_DIALECT: 'mysql',
  DB_HOST: 'h',
  DB_USER: 'u',
  DB_NAME: 'n',
  SERVER_API_KEY: 'admin-key',
} as NodeJS.ProcessEnv;

const schema = normalizeSchema({
  notes: { title: 'string' },
});

describe('Full v2 Dashboard & APIs', () => {
  it('serves /dashboard, /stats, /stats.json, and all dashboard management APIs', async () => {
    const notes = new Map<string, any>([
      ['n1', { id: 'n1', title: 'Hello', updated_at: 10, deleted: 0 }],
    ]);
    const outbox = new Map<string, any>([
      ['ob1', { id: 'ob1', topic: 'rent.paid', payload_json: '{}', status: 'dead_letter', attempts: 3, last_error: 'timeout', created_at: 5 }],
      ['ob2', { id: 'ob2', topic: 'ok', payload_json: '{}', status: 'delivered', attempts: 1, last_error: null, created_at: 6 }],
    ]);
    let checkpoint = 42;
    let compactedFloor = 10;

    const db: any = {
      dialect: 'mysql',
      query: async (sql: string, params: any[] = []) => {
        if (sql.includes('SELECT checkpoint, compacted_floor')) {
          return [{ checkpoint, compacted_floor: compactedFloor }];
        }
        if (sql.includes('FOR UPDATE')) return [{ checkpoint }];
        if (sql.includes('SELECT COUNT(*) AS n FROM `_server_changes`')) return [{ n: 7 }];
        if (sql.includes('FROM `_server_outbox` GROUP BY status')) {
          return [
            { status: 'dead_letter', n: 1 },
            { status: 'delivered', n: 1 },
          ];
        }
        if (sql.includes('FROM `_server_outbox`')) return [...outbox.values()];
        if (sql.includes('FROM `_server_changes`')) {
          return [{ id: 1, table_name: 'notes', row_id: 'n1', ts: 42 }];
        }
        if (sql.includes('SELECT COUNT(*) AS n FROM `notes`')) {
          return [{ n: [...notes.values()].filter((r) => !r.deleted).length }];
        }
        if (sql.includes('FROM `notes`')) return [...notes.values()].filter((r) => !r.deleted);
        if (sql.includes('FROM _lls_api_keys')) return [];
        if (sql.includes('FROM _local_auth_accounts')) return [];
        return [];
      },
      execute: async (sql: string, params: any[] = []) => {
        if (sql.startsWith('UPDATE `_server_sync_clock` SET checkpoint')) {
          checkpoint = Number(params[0]);
        } else if (sql.startsWith('UPDATE `_server_sync_clock` SET compacted_floor')) {
          compactedFloor = Number(params[0]);
        } else if (sql.startsWith('INSERT INTO `notes`')) {
          notes.set(params[0], { id: params[0], title: params[1], updated_at: params[2], deleted: params[3] });
        } else if (sql.startsWith('UPDATE `notes` SET `deleted`')) {
          const r = notes.get(params[2]);
          if (r) r.deleted = params[0];
        } else if (sql.startsWith('UPDATE `_server_outbox` SET status = ?, next_attempt_at = ?')) {
          const r = outbox.get(params[2]);
          if (r) r.status = params[0];
        } else if (sql.startsWith('DELETE FROM `_server_outbox`')) {
          for (const [k, v] of outbox) if (v.status === params[0]) outbox.delete(k);
        }
        return { affectedRows: 1 };
      },
      withTransaction: async (fn: any) => fn(db),
    };

    const app = createApp(
      loadSettings(env),
      db,
      schema,
      new Map([['notes/add', defineCommand({ handler: () => ({}) })]]),
      {},
      undefined,
      undefined,
      defineLenses({ allNotes: defineLens({ table: 'notes' }) }),
      defineProjections({ countNotes: defineProjection({ on: 'notes', handler: () => {} }) }),
    );

    const authHeader = { Authorization: 'Bearer admin-key' };

    // HTML route at /
    const rootHtml = await app.fetch(new Request('http://localhost/'));
    expect(rootHtml.status).toBe(200);
    expect(await rootHtml.text()).toContain('local-lite-server — Dashboard');

    // Unauthorized guard
    expect((await app.fetch(new Request('http://localhost/stats.json'))).status).toBe(401);
    expect((await app.fetch(new Request('http://localhost/api/rows?table=notes'))).status).toBe(401);

    // /stats.json
    const statsJson = (await (await app.fetch(new Request('http://localhost/stats.json', { headers: authHeader }))).json()) as any;
    expect(statsJson.sync.checkpoint).toBe(42);
    expect(statsJson.lenses).toEqual(['allNotes']);

    // Data browser insert + list + remove
    const ins = await app.fetch(
      new Request('http://localhost/api/rows', {
        method: 'POST',
        headers: { ...authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'insert', table: 'notes', data: { title: 'Inserted' } }),
      }),
    );
    expect(ins.status).toBe(200);
    const listed = (await (await app.fetch(new Request('http://localhost/api/rows?table=notes', { headers: authHeader }))).json()) as any;
    expect(listed.rows).toHaveLength(2);

    // Outbox retry + purge
    await app.fetch(
      new Request('http://localhost/api/outbox/retry', {
        method: 'POST',
        headers: { ...authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'ob1' }),
      }),
    );
    expect(outbox.get('ob1').status).toBe('pending');
    await app.fetch(new Request('http://localhost/api/outbox/purge', { method: 'POST', headers: authHeader }));
    expect(outbox.has('ob2')).toBe(false);

    // Change log + compaction
    const ch = (await (await app.fetch(new Request('http://localhost/api/changes', { headers: authHeader }))).json()) as any;
    expect(ch.rows).toHaveLength(1);
    const cmp = (await (await app.fetch(
      new Request('http://localhost/api/changes/compact', {
        method: 'POST',
        headers: { ...authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({ retentionDays: 1 }),
      }),
    )).json()) as any;
    expect(cmp.success).toBe(true);

    // Auth & keys
    const authData = (await (await app.fetch(new Request('http://localhost/api/auth', { headers: authHeader }))).json()) as any;
    expect(Array.isArray(authData.keys)).toBe(true);

    // Disabled via DASHBOARD_ENABLED=false
    const disabledApp = createApp(
      loadSettings({ ...env, DASHBOARD_ENABLED: 'false' }),
      db,
      schema,
    );
    expect((await disabledApp.fetch(new Request('http://localhost/'))).status).toBe(404);
    expect((await disabledApp.fetch(new Request('http://localhost/stats.json', { headers: authHeader }))).status).toBe(404);
  });
});

describe('Console Login, Bootstrap, Signup, Session Cookie & Logout', () => {
  it('supports HTML SPA serving, JSON status probe, bootstrap, signup, email login, apiKey login, cookie auth, and logout', async () => {
    const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lls-uploads-'));
    const settings = loadSettings({
      DB_DIALECT: 'sqlite',
      DB_NAME: ':memory:',
      SERVER_API_KEY: 'admin-key',
      APP_SECRET: 'super-secret',
      ALLOW_CONSOLE_SIGNUP: 'true',
      UPLOAD_DIR: uploadDir,
    });
    const { executor: db, close } = await createDatabase(settings);
    const appSchema = normalizeSchema({ notes: { title: 'string' } });
    await runMigrations(db);

    const app = createApp(settings, db, appSchema);

    // 1. HTML navigation to /login and /lenses serves dashboard SPA
    const htmlRes = await app.fetch(
      new Request('http://localhost/login', {
        headers: { Accept: 'text/html' },
      }),
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-type')).toContain('text/html');

    const lensesHtml = await app.fetch(new Request('http://localhost/lenses'));
    expect(lensesHtml.status).toBe(200);
    expect(lensesHtml.headers.get('content-type')).toContain('text/html');

    // 2. JSON probe returns initial bootstrap state
    const probe1 = (await (
      await app.fetch(
        new Request('http://localhost/login', {
          headers: { Accept: 'application/json' },
        }),
      )
    ).json()) as any;
    expect(probe1).toMatchObject({
      hasConsoleAdmins: false,
      allowConsoleSignup: true,
      authenticated: false,
      consoleRole: null,
    });

    // 3. Bootstrap super_admin
    const bootRes = await app.fetch(
      new Request('http://localhost/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'bootstrap',
          email: 'owner@example.com',
          password: 'Password123!',
          secret: 'super-secret',
        }),
      }),
    );
    expect(bootRes.status).toBe(200);
    const bootBody = (await bootRes.json()) as any;
    expect(bootBody.consoleRole).toBe('super_admin');
    const setCookie = bootRes.headers.get('set-cookie') || '';
    expect(setCookie).toContain('lls_admin_session=');
    const cookieHeader = setCookie.split(';')[0];

    // 4. Cookie authenticates /stats.json & /login JSON probe
    const statsRes = await app.fetch(
      new Request('http://localhost/stats.json', {
        headers: { Cookie: cookieHeader },
      }),
    );
    expect(statsRes.status).toBe(200);

    const probe2 = (await (
      await app.fetch(
        new Request('http://localhost/login?format=json', {
          headers: { Cookie: cookieHeader },
        }),
      )
    ).json()) as any;
    expect(probe2).toMatchObject({
      hasConsoleAdmins: true,
      authenticated: true,
      consoleRole: 'super_admin',
      email: 'owner@example.com',
    });

    // 5. Self-signup creates admin account
    const signupRes = await app.fetch(
      new Request('http://localhost/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'signup',
          email: 'team@example.com',
          displayName: 'Team Admin',
          password: 'TeamPassword123!',
        }),
      }),
    );
    expect(signupRes.status).toBe(200);
    expect(((await signupRes.json()) as any).consoleRole).toBe('admin');

    // 6. Invalid password fails; valid email+password succeeds; API key login rejected
    const badLogin = await app.fetch(
      new Request('http://localhost/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'owner@example.com',
          password: 'wrong-password',
        }),
      }),
    );
    expect(badLogin.status).toBe(401);

    const goodLogin = await app.fetch(
      new Request('http://localhost/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'owner@example.com',
          password: 'Password123!',
        }),
      }),
    );
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.headers.get('set-cookie')).toContain('lls_admin_session=');

    const keyLogin = await app.fetch(
      new Request('http://localhost/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'admin-key' }),
      }),
    );
    expect(keyLogin.status).toBe(400);

    // Profile GET + POST (displayName) using session cookie
    const goodCookie = (goodLogin.headers.get('set-cookie') || '').split(';')[0];
    const prof1 = (await (
      await app.fetch(
        new Request('http://localhost/api/profile', {
          headers: { Cookie: goodCookie },
        }),
      )
    ).json()) as any;
    expect(prof1.profile.email).toBe('owner@example.com');

    const profUpd = await app.fetch(
      new Request('http://localhost/api/profile', {
        method: 'POST',
        headers: { Cookie: goodCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Root Owner' }),
      }),
    );
    expect(profUpd.status).toBe(200);
    const prof2 = (await (
      await app.fetch(
        new Request('http://localhost/api/profile', {
          headers: { Cookie: goodCookie },
        }),
      )
    ).json()) as any;
    expect(prof2.profile.displayName).toBe('Root Owner');

    // 7. Logout clears cookie
    const logoutRes = await app.fetch(
      new Request('http://localhost/logout', {
        method: 'POST',
        headers: { Cookie: cookieHeader },
      }),
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');

    // 8. Storage buckets, Env vars, Backups, and User Console Role management
    const adminHdr = { Authorization: 'Bearer admin-key', 'Content-Type': 'application/json' };
    const mkBucket = await app.fetch(
      new Request('http://localhost/api/storage', {
        method: 'POST',
        headers: adminHdr,
        body: JSON.stringify({ name: 'avatars', visibility: 'public' }),
      }),
    );
    expect(mkBucket.status).toBe(201);
    const storageList = (await (
      await app.fetch(new Request('http://localhost/api/storage', { headers: adminHdr }))
    ).json()) as any;
    expect(storageList.buckets[0].name).toBe('avatars');

    // Multipart upload, download & delete
    const form = new FormData();
    form.append('bucket', 'avatars');
    form.append('file', new File(['hello-bytes'], 'avatar.txt', { type: 'text/plain' }));
    const upRes = await app.fetch(
      new Request('http://localhost/api/storage/upload', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-key' },
        body: form,
      }),
    );
    expect(upRes.status).toBe(201);
    const upBody = (await upRes.json()) as any;
    expect(upBody.file.name).toBe('avatar.txt');

    const dlRes = await app.fetch(
      new Request(`http://localhost/api/storage/file?key=${encodeURIComponent(upBody.file.storage_key)}`, {
        headers: { Authorization: 'Bearer admin-key' },
      }),
    );
    expect(dlRes.status).toBe(200);
    expect(await dlRes.text()).toBe('hello-bytes');

    const delFile = await app.fetch(
      new Request(`http://localhost/api/storage?key=${encodeURIComponent(upBody.file.storage_key)}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer admin-key' },
      }),
    );
    expect(delFile.status).toBe(200);

    const mkEnv = await app.fetch(
      new Request('http://localhost/api/env', {
        method: 'POST',
        headers: adminHdr,
        body: JSON.stringify({ key: 'MY_SECRET', value: 'topsecret', isSecret: true }),
      }),
    );
    expect(mkEnv.status).toBe(200);
    const envList = (await (
      await app.fetch(new Request('http://localhost/api/env', { headers: adminHdr }))
    ).json()) as any;
    expect(envList.vars[0]).toMatchObject({ key: 'MY_SECRET', value: '••••••••', isSecret: true });

    const authBefore = (await (
      await app.fetch(new Request('http://localhost/api/auth', { headers: adminHdr }))
    ).json()) as any;
    const targetUser = authBefore.accounts.find((a: any) => a.email === 'team@example.com');
    const roleRes = await app.fetch(
      new Request('http://localhost/api/auth/users', {
        method: 'POST',
        headers: adminHdr,
        body: JSON.stringify({ id: targetUser.id, action: 'setRole', consoleRole: 'super_admin' }),
      }),
    );
    expect(roleRes.status).toBe(200);

    await close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });
});
