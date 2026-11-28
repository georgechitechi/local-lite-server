import crypto from 'node:crypto';
import type http from 'node:http';
import type { Duplex } from 'node:stream';
import type { SqlExecutor, SyncChangeEvent, SyncEventBroker } from 'local-lite/server';
import type { CommandRuntime } from '../commands/index.js';
import {
  getLensDeltas,
  matchesLensEvent,
  type LensRegistry,
} from '../db/lenses.js';
import type { RulesDictionary } from '../db/rules.js';
import type { SchemaDictionary } from '../db/schema.js';
import type { AuthContext, ResolvedAuth } from './authContext.js';
import {
  decodeWsFrames,
  encodeWsFrame,
  PresenceHub,
  WS_GUID,
} from './wsCodec.js';

export { decodeWsFrames, encodeWsFrame, PresenceHub };

export interface WsStats {
  connectedClients: number;
  activeLensSubs: number;
  presenceRooms: number;
  presenceMembers: number;
}

export function createWsUpgradeHandler(deps: {
  authCtx: AuthContext;
  db: SqlExecutor;
  schema: SchemaDictionary;
  rules: RulesDictionary;
  lenses: LensRegistry;
  broker: SyncEventBroker;
  cmdRuntime: CommandRuntime;
  presence?: PresenceHub;
}) {
  const { authCtx, db, schema, rules, lenses, broker, cmdRuntime } = deps;
  const presence = deps.presence ?? new PresenceHub();
  const activeSubs = new Map<string, Set<string>>();
  let connectedClients = 0;

  const handler = async (
    req: http.IncomingMessage,
    socket: Duplex,
    _head: Buffer,
  ): Promise<void> => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    if (!key || Array.isArray(key)) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'),
    );

    const clientId = crypto.randomUUID();
    connectedClients += 1;
    const sendJson = (obj: unknown) => {
      if (socket.destroyed) return;
      socket.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify(obj))));
    };

    // Attempt header/query auth upfront; also allow explicit `{ type: 'auth', token }` frame.
    let connAuth: ResolvedAuth | null = await authCtx
      .resolveAuth(
        new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/ws'}`, {
          headers: req.headers as Record<string, string>,
        }),
        true,
      )
      .catch(() => null);

    if (connAuth) {
      sendJson({ type: 'ready', clientId });
    }

    interface LensSub {
      id: string;
      lensName: string;
      args: Record<string, unknown>;
      cursor: number;
      filterCols: string[];
      table: string;
      columns?: string[];
      timer: ReturnType<typeof setTimeout> | null;
    }
    const subs = new Map<string, LensSub>();

    const flushSub = async (sub: LensSub) => {
      sub.timer = null;
      if (!connAuth || socket.destroyed) return;
      const lens = lenses.get(sub.lensName);
      if (!lens) return;
      try {
        const next = await getLensDeltas({
          db,
          schema,
          rules,
          lens,
          args: sub.args,
          since: sub.cursor,
          auth: connAuth,
        });
        if (next.cursor > sub.cursor) sub.cursor = next.cursor;
        if (next.changes.changes.length > 0 || next.resyncRequired) {
          sendJson({ type: 'deltas', id: sub.id, ...next });
        }
      } catch (err) {
        sendJson({
          type: 'error',
          id: sub.id,
          message: err instanceof Error ? err.message : 'Lens sync failed.',
        });
      }
    };

    const unsubBroker = broker.subscribe((ev: SyncChangeEvent) => {
      for (const sub of subs.values()) {
        if (
          !matchesLensEvent(
            { table: sub.table, columns: sub.columns },
            sub.filterCols,
            ev,
          )
        ) {
          continue;
        }
        if (!sub.timer) {
          sub.timer = setTimeout(() => void flushSub(sub), 15);
        }
      }
    });

    const handleMessage = async (msg: Record<string, any>) => {
      const type = String(msg.type ?? '');
      if (type === 'ping') {
        sendJson({ type: 'pong' });
        return;
      }

      if (type === 'auth') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        connAuth = await authCtx.resolveAuth(
          new Request('http://localhost/ws', {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          }),
        );
        if (!connAuth) {
          sendJson({ type: 'error', message: 'Unauthorized' });
          return;
        }
        sendJson({ type: 'ready', clientId });
        return;
      }

      if (!connAuth) {
        sendJson({ type: 'error', reqId: msg.reqId, message: 'Unauthorized' });
        return;
      }

      if (type === 'subscribeLens') {
        const id = String(msg.id ?? '');
        const lensName = String(msg.lens ?? '');
        const lens = lenses.get(lensName);
        if (!id || !lens) {
          sendJson({
            type: 'error',
            id,
            message: `Lens "${lensName}" not found.`,
          });
          return;
        }
        const args =
          msg.args && typeof msg.args === 'object' ? msg.args : {};
        const since = Number(msg.since ?? 0);
        const filterCols = lens.where
          ? Object.keys(await lens.where({ auth: connAuth }, args))
          : [];
        const initial = await getLensDeltas({
          db,
          schema,
          rules,
          lens,
          args,
          since,
          auth: connAuth,
        });
        subs.set(id, {
          id,
          lensName,
          args,
          cursor: initial.cursor,
          filterCols,
          table: lens.table,
          columns: lens.columns,
          timer: null,
        });
        let clientSubs = activeSubs.get(clientId);
        if (!clientSubs) {
          clientSubs = new Set();
          activeSubs.set(clientId, clientSubs);
        }
        clientSubs.add(id);
        sendJson({ type: 'deltas', id, ...initial });
        return;
      }

      if (type === 'unsubscribeLens') {
        const id = String(msg.id ?? '');
        const existing = subs.get(id);
        if (existing?.timer) clearTimeout(existing.timer);
        subs.delete(id);
        activeSubs.get(clientId)?.delete(id);
        return;
      }

      if (type === 'call') {
        const reqId = msg.reqId;
        const cmd = String(msg.cmd ?? '');
        const args =
          msg.args && typeof msg.args === 'object' ? msg.args : {};
        const idempotencyKey =
          typeof msg.idempotencyKey === 'string'
            ? msg.idempotencyKey
            : undefined;
        try {
          const runRes = await cmdRuntime.run(cmd, args, connAuth, {
            idempotencyKey,
          });
          sendJson({ type: 'commandResult', reqId, ...runRes });
        } catch (err) {
          sendJson({
            type: 'error',
            reqId,
            message: err instanceof Error ? err.message : 'Command failed.',
          });
        }
        return;
      }

      if (type === 'presence.join') {
        const room = String(msg.room ?? '').trim();
        if (room) presence.join(room, clientId, msg.state ?? {}, sendJson);
        return;
      }
      if (type === 'presence.leave') {
        const room = String(msg.room ?? '').trim();
        if (room) presence.leave(room, clientId);
        return;
      }
      if (type === 'presence.broadcast') {
        const room = String(msg.room ?? '').trim();
        if (room) {
          presence.broadcast(
            room,
            clientId,
            String(msg.event ?? 'message'),
            msg.data,
          );
        }
      }
    };

    let buffer: Buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const { frames, rest } = decodeWsFrames(buffer);
      buffer = rest;
      for (const frame of frames) {
        if (frame.opcode === 0x8) {
          socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
          return;
        }
        if (frame.opcode === 0x9) {
          socket.write(encodeWsFrame(0xa, frame.payload));
          continue;
        }
        if (frame.opcode === 0x1) {
          try {
            const parsed = JSON.parse(frame.payload.toString('utf8'));
            if (parsed && typeof parsed === 'object') {
              void handleMessage(parsed);
            }
          } catch {
            sendJson({ type: 'error', message: 'Invalid JSON frame.' });
          }
        }
      }
    });

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      connectedClients = Math.max(0, connectedClients - 1);
      activeSubs.delete(clientId);
      unsubBroker();
      presence.leaveAll(clientId);
      for (const sub of subs.values()) {
        if (sub.timer) clearTimeout(sub.timer);
      }
      subs.clear();
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  };

  const getStats = (): WsStats => {
    let activeLensSubs = 0;
    for (const s of activeSubs.values()) activeLensSubs += s.size;
    const p = presence.getStats();
    return {
      connectedClients,
      activeLensSubs,
      presenceRooms: p.rooms,
      presenceMembers: p.members,
    };
  };

  return Object.assign(handler, { getStats });
}
