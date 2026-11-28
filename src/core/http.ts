import crypto from 'node:crypto';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { createNodemailerHandler } from 'local-lite/server';
import type { ServerSettings, SmtpSettings } from '../config.js';

export interface MailMessage {
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
  attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
}

export function smtpTransportConfig(smtp: SmtpSettings) {
  return {
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
  };
}

/** Creates a cached Nodemailer dispatcher backed by `local-lite/server`'s `createNodemailerHandler`. */
export function createSmtpSender(smtp: SmtpSettings) {
  const dispatch = createNodemailerHandler(smtpTransportConfig(smtp), {
    defaultFrom: smtp.from,
  });
  return async (msg: MailMessage): Promise<void> => {
    await dispatch(msg as any, {} as any, {} as any);
  };
}

const MAX_BODY_BYTES = 6_000_000;

/** Extracts a bearer token, `x-api-key`, or optional `?token=` query parameter from a request. */
export function extractAuthToken(request: Request, allowQuery = false): string {
  const authHdr = request.headers.get('authorization') ?? '';
  const bearer = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  return (
    bearer ||
    request.headers.get('x-api-key')?.trim() ||
    (allowQuery ? (new URL(request.url).searchParams.get('token')?.trim() ?? '') : '')
  );
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function corsHeaders(
  request: Request,
  s: ServerSettings,
): Record<string, string> {
  const origin = request.headers.get('origin');
  const allowAll = s.corsOrigins.includes('*');
  const allowed = allowAll
    ? '*'
    : origin && s.corsOrigins.includes(origin)
      ? origin
      : '';
  const h: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization,Content-Type,X-API-Key,X-Captcha-Token,Idempotency-Key',
    'Access-Control-Max-Age': '600',
  };
  if (allowed) h['Access-Control-Allow-Origin'] = allowed;
  if (allowed && allowed !== '*')
    h['Access-Control-Allow-Credentials'] = 'true';
  if (!allowAll) h['Vary'] = 'Origin';
  return h;
}

/** Node `http.Server` -> Web `Request`/`Response` bridge with streaming SSE & WebSocket support. */
export function createHttpServer(app: {
  fetch(req: Request): Promise<Response>;
  handleUpgrade?(
    req: http.IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> | void;
}) {
  const server = http.createServer(async (req, res) => {
    try {
      const proto =
        req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
      const url = `${proto}://${req.headers.host ?? 'localhost'}${req.url}`;
      const chunks: Buffer[] = [];
      let size = 0;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Request body is too large.' }));
            return;
          }
          chunks.push(chunk);
        }
      }
      const init: RequestInit & { duplex?: string } = {
        method: req.method,
        headers: req.headers as Record<string, string>,
      };
      if (chunks.length) {
        init.body = Buffer.concat(chunks);
        init.duplex = 'half';
      }
      const response = await app.fetch(new Request(url, init));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (!response.body) return void res.end();
      const reader = response.body.getReader();
      res.on('close', () => void reader.cancel().catch(() => {}));
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      res.end();
    } catch (error) {
      console.error('[local-lite-server]', error);
      if (!res.headersSent)
        res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Request failed.' }));
    }
  });

  if (app.handleUpgrade) {
    server.on('upgrade', (req, socket, head) => {
      void app.handleUpgrade!(req, socket, head);
    });
  }

  return server;
}
