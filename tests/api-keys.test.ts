import { describe, expect, it, vi } from 'vitest';
import { createApiKeyService } from '../src/auth/apiKeys.js';
import { loadSettings } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { normalizeSchema } from '../src/db/schema.js';
import { createApp } from '../src/server.js';
import { migrate } from '../src/start.js';

const base = {
  DB_DIALECT: 'mysql',
  DB_HOST: 'h',
  DB_USER: 'u',
  DB_NAME: 'n',
  SERVER_API_KEY: 'master-secret',
} as NodeJS.ProcessEnv;

const schema = normalizeSchema({
  notes: { title: 'string', owner_id: 'string' },
});

function apiKeysExecutor() {
  const keys = new Map<string, any>();
  const ex: any = {
    dialect: 'mysql',
    query: async (sql: string, params: any[] = []) => {
      if (sql.includes('FROM _lls_api_keys WHERE key_hash = ?')) {
        for (const row of keys.values()) {
          if (row.key_hash === params[0]) return [row];
        }
        return [];
      }
      if (sql.includes('FROM _lls_api_keys')) {
        return Array.from(keys.values()).sort(
          (a, b) => b.created_at - a.created_at,
        );
      }
      return [];
    },
    execute: async (sql: string, params: any[] = []) => {
      if (sql.startsWith('INSERT INTO _lls_api_keys')) {
        keys.set(params[0], {
          id: params[0],
          name: params[1],
          key_prefix: params[2],
          key_hash: params[3],
          role: params[4],
          user_id: params[5],
          project_id: params[6],
          created_by: params[7],
          last_used_at: null,
          expires_at: params[8],
          revoked_at: null,
          created_at: params[9],
        });
        return { affectedRows: 1 };
      }
      if (sql.startsWith('UPDATE _lls_api_keys SET revoked_at')) {
        const row = keys.get(params[1]);
        if (!row || row.revoked_at != null) return { affectedRows: 0 };
        row.revoked_at = params[0];
        return { affectedRows: 1 };
      }
      if (sql.startsWith('UPDATE _lls_api_keys SET last_used_at')) {
        const row = keys.get(params[1]);
        if (row) row.last_used_at = params[0];
        return { affectedRows: 1 };
      }
      if (sql.startsWith('DELETE FROM _lls_api_keys')) {
        const existed = keys.delete(params[0]);
        return { affectedRows: existed ? 1 : 0 };
      }
      return { affectedRows: 0 };
    },
    withTransaction: async (fn: any) => fn(ex),
  };
  return ex;
}

describe('apiKeys', () => {
  it('creates, verifies, authenticates requests, and revokes/deletes API keys', async () => {
    const db = apiKeysExecutor();
    const svc = createApiKeyService(db);
    const app = createApp(loadSettings(base), db, schema);

    const created = await svc.createKey({ name: 'Mobile App', role: 'admin' });
    expect(created.key).toMatch(/^lls_/);
    expect(created.record.keyPrefix).toContain('lls_');

    // Bearer header works
    const resBearer = await app.fetch(
      new Request('http://x/cmd', {
        headers: { Authorization: `Bearer ${created.key}` },
      }),
    );
    expect(resBearer.status).toBe(200);

    // X-API-Key header works
    const resHeader = await app.fetch(
      new Request('http://x/cmd', {
        headers: { 'X-API-Key': created.key },
      }),
    );
    expect(resHeader.status).toBe(200);

    // Revoking immediately blocks access
    expect(await svc.revokeKey(created.record.id)).toBe(true);
    const resRevoked = await app.fetch(
      new Request('http://x/cmd', {
        headers: { Authorization: `Bearer ${created.key}` },
      }),
    );
    expect(resRevoked.status).toBe(401);

    // Deleting removes it from listKeys
    expect(await svc.deleteKey(created.record.id)).toBe(true);
    expect(await svc.listKeys()).toHaveLength(0);
  });

  it('supports user-scoped keys and rejects expired keys', async () => {
    const db = apiKeysExecutor();
    const svc = createApiKeyService(db);

    const userKey = await svc.createKey({
      name: 'User Scoped',
      role: 'user',
      userId: 'user_42',
    });
    const verified = await svc.verifyKey(userKey.key);
    expect(verified).toEqual({
      id: userKey.record.id,
      isAdmin: false,
      userId: 'user_42',
    });

    // Expired key cannot verify
    const now = Date.now();
    const expiredKey = await svc.createKey({
      name: 'Short Lived',
      role: 'admin',
      expiresAt: now + 10_000,
    });
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 20_000);
    try {
      expect(await svc.verifyKey(expiredKey.key)).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('lets a registered user request a project-scoped key, admin approve it, user claim once, and access data', async () => {
    const settings = loadSettings({
      DB_DIALECT: 'sqlite',
      DB_PATH: ':memory:',
      SERVER_API_KEY: 'master-secret',
      APP_SECRET: 'test-app-secret',
      APP_NAME: 'proj-alpha',
    });
    const db = await createDatabase(settings);
    await migrate(settings, db, schema);
    const app = createApp(settings, db.executor, schema);

    try {
      // 1. User registers and logs in (no dashboard access)
      const regRes = await app.fetch(
        new Request('http://localhost/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'signup',
            email: 'alice@example.com',
            password: 'Password123!',
          }),
        }),
      );
      expect(regRes.ok).toBe(true);
      const { token: userToken } = (await regRes.json()) as { token: string };

      // 2. User requests a key for proj-alpha
      const reqRes = await app.fetch(
        new Request('http://localhost/auth/api-keys/request', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${userToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: 'Alice Mobile', note: 'Sync app' }),
        }),
      );
      expect(reqRes.status).toBe(201);
      const { request: keyReq } = (await reqRes.json()) as { request: { id: string } };

      // 3. Admin sees it and approves it
      const listRes = await app.fetch(
        new Request('http://localhost/api/auth', {
          headers: { Authorization: 'Bearer master-secret' },
        }),
      );
      const listBody = (await listRes.json()) as { keyRequests: Array<{ id: string; status: string }> };
      expect(listBody.keyRequests.some((r) => r.id === keyReq.id && r.status === 'pending')).toBe(true);

      const approveRes = await app.fetch(
        new Request(`http://localhost/api/key-requests/${keyReq.id}/approve`, {
          method: 'POST',
          headers: { Authorization: 'Bearer master-secret', 'Content-Type': 'application/json' },
          body: JSON.stringify({ expiresInDays: 30 }),
        }),
      );
      expect(approveRes.status).toBe(200);

      // 4. User claims the issued key once
      const claimRes = await app.fetch(
        new Request(`http://localhost/auth/api-keys/${keyReq.id}/claim`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${userToken}` },
        }),
      );
      expect(claimRes.status).toBe(200);
      const { key: issuedKey } = (await claimRes.json()) as { key: string };
      expect(issuedKey.startsWith('lls_')).toBe(true);

      // Second claim returns 404
      const claimAgain = await app.fetch(
        new Request(`http://localhost/auth/api-keys/${keyReq.id}/claim`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${userToken}` },
        }),
      );
      expect(claimAgain.status).toBe(404);

      // 5. Issued key can access app sync data, but cannot access admin dashboard
      const pullRes = await app.fetch(
        new Request('http://localhost/sync?since=0', {
          headers: { Authorization: `Bearer ${issuedKey}` },
        }),
      );
      expect(pullRes.status).toBe(200);

      const adminRes = await app.fetch(
        new Request('http://localhost/api/auth', {
          headers: { Authorization: `Bearer ${issuedKey}` },
        }),
      );
      expect(adminRes.status).toBe(403);

      // 6. Key scoped to another project is rejected
      const svc = createApiKeyService(db.executor);
      const otherProjKey = await svc.createKey({
        name: 'Other Project',
        role: 'user',
        userId: 'u_other',
        projectId: 'proj-beta',
      });
      const wrongProjRes = await app.fetch(
        new Request('http://localhost/sync?since=0', {
          headers: { Authorization: `Bearer ${otherProjKey.key}` },
        }),
      );
      expect(wrongProjRes.status).toBe(401);
    } finally {
      await db.close();
    }
  });
});
