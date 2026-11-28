import crypto from 'node:crypto';
import type { SqlExecutor } from 'local-lite/server';
import { hashPassword, verifyPassword } from 'local-lite/auth/local';
import { createSignedToken, verifySignedToken } from 'local-lite/keys';
import type { ApiKeyService } from '../auth/apiKeys.js';
import type { ServerSettings } from '../config.js';
import { extractAuthToken, safeEqual } from '../core/http.js';

const COOKIE_NAME = 'lls_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface AdminSession {
  userId?: string;
  email?: string;
  consoleRole: 'super_admin' | 'admin';
  isAdmin: true;
}

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx !== -1 && part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

function makeCookie(req: Request, val: string, maxAgeSec: number): string {
  const secure =
    req.url.startsWith('https://') ||
    req.headers.get('x-forwarded-proto') === 'https';
  return `${COOKIE_NAME}=${encodeURIComponent(val)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

export function createAdminSession(
  settings: ServerSettings,
  db: SqlExecutor,
  apiKeys?: ApiKeyService,
) {
  const sessionSecret = crypto
    .createHmac('sha256', settings.appSecret || settings.apiKey)
    .update('lls-admin-session-v1')
    .digest('hex');

  const boolTrue = db.dialect === 'postgres' ? true : 1;
  const userCache = new Map<
    string,
    {
      expiresAt: number;
      user: { id: string; email: string; consoleRole: 'super_admin' | 'admin'; tv: number } | null;
    }
  >();

  async function authenticate(req: Request): Promise<AdminSession | null> {
    const bearer =
      extractAuthToken(req) ?? new URL(req.url).searchParams.get('token') ?? '';
    if (bearer) {
      if (safeEqual(bearer, settings.apiKey)) {
        return { consoleRole: 'super_admin', isAdmin: true };
      }
      if (apiKeys) {
        const keyAuth = await apiKeys.verifyKey(bearer);
        if (keyAuth?.isAdmin) {
          return { consoleRole: 'admin', isAdmin: true };
        }
      }
    }

    const token = readCookie(req, COOKIE_NAME);
    if (!token) return null;

    const verified = verifySignedToken<{
      sub?: string;
      consoleRole?: 'super_admin' | 'admin';
      tv?: number;
    }>(token, sessionSecret);
    const payload = verified.valid ? verified.payload : null;
    if (!payload?.sub || !payload.consoleRole) return null;

    const now = Date.now();
    const cached = userCache.get(payload.sub);
    if (cached && cached.expiresAt > now) {
      if (!cached.user || cached.user.tv !== Number(payload.tv ?? 1)) return null;
      return {
        userId: cached.user.id,
        email: cached.user.email,
        consoleRole: cached.user.consoleRole,
        isAdmin: true,
      };
    }

    const rows = await db.query<any>(
      'SELECT id, email, console_role, console_active, token_version FROM _local_auth_accounts WHERE id = ? LIMIT 1',
      [payload.sub],
    );
    const u = rows[0];
    if (!u || !u.console_active || !u.console_role) {
      userCache.set(payload.sub, { expiresAt: now + 5_000, user: null });
      return null;
    }
    const role: 'super_admin' | 'admin' =
      u.console_role === 'super_admin' ? 'super_admin' : 'admin';
    const tv = Number(u.token_version ?? 1);
    if (userCache.size > 500) userCache.clear();
    userCache.set(payload.sub, {
      expiresAt: now + 10_000,
      user: { id: String(u.id), email: String(u.email), consoleRole: role, tv },
    });
    if (tv !== Number(payload.tv ?? 1)) return null;

    return {
      userId: String(u.id),
      email: String(u.email),
      consoleRole: role,
      isAdmin: true,
    };
  }

  return {
    authenticate,
    invalidateUser(userId: string) {
      userCache.delete(userId);
    },

    async getLoginStatus(request: Request) {
      const activeCond =
        db.dialect === 'postgres'
          ? 'console_active IS TRUE'
          : 'console_active != 0';
      const rows = await db.query<any>(
        `SELECT COUNT(*) AS n FROM _local_auth_accounts WHERE console_role IS NOT NULL AND ${activeCond}`,
      );
      const session = await authenticate(request).catch(() => null);
      return Response.json({
        hasConsoleAdmins: Number(rows[0]?.n ?? 0) > 0,
        allowConsoleSignup: settings.allowConsoleSignup,
        authenticated: Boolean(session),
        consoleRole: session?.consoleRole ?? null,
        email: session?.email ?? null,
      });
    },

    async postLogin(request: Request) {
      const body = (await request.json().catch(() => null)) as Record<
        string,
        any
      > | null;

      const email = String(body?.email ?? '')
        .trim()
        .toLowerCase();
      const password = String(body?.password ?? '');
      if (!email || !password) {
        return Response.json(
          { error: 'Email and password are required.' },
          { status: 400 },
        );
      }

      if (body?.action === 'signup') {
        if (!settings.allowConsoleSignup) {
          return Response.json(
            { error: 'Console self-signup is disabled.' },
            { status: 403 },
          );
        }
        if (password.length < 8) {
          return Response.json(
            { error: 'Password must be at least 8 characters.' },
            { status: 400 },
          );
        }
        const existing = await db.query<any>(
          'SELECT id FROM _local_auth_accounts WHERE email = ? AND project_id IS NULL LIMIT 1',
          [email],
        );
        if (existing[0]) {
          return Response.json(
            { error: 'An account with this email already exists.' },
            { status: 409 },
          );
        }
        const now = Date.now();
        const userId = crypto.randomUUID();
        const displayName =
          String(body?.displayName ?? '').trim() || email.split('@')[0];
        const hashed = await hashPassword(password, { iterations: 100_000 });
        await db.execute(
          `INSERT INTO _local_auth_accounts (id, email, display_name, password_hash, salt, iterations, algorithm, failed_login_attempts, locked_until, token_version, console_role, console_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, 1, 'admin', ?, ?, ?)`,
          [
            userId,
            email,
            displayName,
            hashed.hash,
            hashed.salt,
            hashed.iterations,
            hashed.algorithm,
            boolTrue,
            now,
            now,
          ],
        );
        const token = createSignedToken({
          secret: sessionSecret,
          expiresInMs: SESSION_TTL_MS,
          payload: { sub: userId, email, consoleRole: 'admin', tv: 1 },
        });
        return Response.json(
          { ok: true, success: true, consoleRole: 'admin', email },
          {
            headers: {
              'Set-Cookie': makeCookie(request, token, SESSION_TTL_MS / 1000),
            },
          },
        );
      }

      if (body?.action === 'bootstrap') {
        const sec = String(body.secret ?? '').trim();
        const validSecret =
          (settings.appSecret && safeEqual(sec, settings.appSecret)) ||
          safeEqual(sec, settings.apiKey);
        if (!validSecret) {
          return Response.json(
            { error: 'Invalid APP_SECRET / SERVER_API_KEY.' },
            { status: 403 },
          );
        }
        if (password.length < 8) {
          return Response.json(
            { error: 'Password must be at least 8 characters.' },
            { status: 400 },
          );
        }
        const existing = await db.query<any>(
          'SELECT id, token_version FROM _local_auth_accounts WHERE email = ? AND project_id IS NULL LIMIT 1',
          [email],
        );
        const now = Date.now();
        let userId: string;
        let tv = 1;
        if (existing[0]) {
          userId = String(existing[0].id);
          tv = Number(existing[0].token_version ?? 1);
          const hashed = await hashPassword(password, { iterations: 100_000 });
          await db.execute(
            'UPDATE _local_auth_accounts SET password_hash = ?, salt = ?, iterations = ?, algorithm = ?, console_role = ?, console_active = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
            [
              hashed.hash,
              hashed.salt,
              hashed.iterations,
              hashed.algorithm,
              'super_admin',
              boolTrue,
              now,
              userId,
            ],
          );
        } else {
          userId = crypto.randomUUID();
          const hashed = await hashPassword(password, { iterations: 100_000 });
          await db.execute(
            `INSERT INTO _local_auth_accounts (id, email, display_name, password_hash, salt, iterations, algorithm, failed_login_attempts, locked_until, token_version, console_role, console_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, 1, ?, ?, ?, ?)`,
            [
              userId,
              email,
              email.split('@')[0],
              hashed.hash,
              hashed.salt,
              hashed.iterations,
              hashed.algorithm,
              'super_admin',
              boolTrue,
              now,
              now,
            ],
          );
        }
        const token = createSignedToken({
          secret: sessionSecret,
          expiresInMs: SESSION_TTL_MS,
          payload: { sub: userId, email, consoleRole: 'super_admin', tv },
        });
        return Response.json(
          { ok: true, success: true, consoleRole: 'super_admin', email },
          {
            headers: {
              'Set-Cookie': makeCookie(request, token, SESSION_TTL_MS / 1000),
            },
          },
        );
      }

      const rows = await db.query<any>(
        'SELECT * FROM _local_auth_accounts WHERE email = ? AND project_id IS NULL LIMIT 1',
        [email],
      );
      const user = rows[0];
      if (!user || !user.console_active || !user.console_role) {
        return Response.json(
          { error: 'Invalid console credentials.' },
          { status: 401 },
        );
      }

      const ok = await verifyPassword(
        password,
        user.password_hash,
        user.salt,
        Number(user.iterations),
        user.algorithm,
      );
      if (!ok) {
        return Response.json(
          { error: 'Invalid console credentials.' },
          { status: 401 },
        );
      }

      const role =
        user.console_role === 'super_admin' ? 'super_admin' : 'admin';
      const token = createSignedToken({
        secret: sessionSecret,
        expiresInMs: SESSION_TTL_MS,
        payload: {
          sub: String(user.id),
          email,
          consoleRole: role,
          tv: Number(user.token_version ?? 1),
        },
      });
      return Response.json(
        { ok: true, success: true, consoleRole: role, email },
        {
          headers: {
            'Set-Cookie': makeCookie(request, token, SESSION_TTL_MS / 1000),
          },
        },
      );
    },

    async postLogout(request: Request, session: AdminSession | null) {
      if (
        new URL(request.url).searchParams.get('all') === '1' &&
        session?.userId
      ) {
        await db.execute(
          'UPDATE _local_auth_accounts SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?',
          [session.userId],
        );
      }
      return Response.json(
        { ok: true, success: true },
        { headers: { 'Set-Cookie': makeCookie(request, '', 0) } },
      );
    },
  };
}
