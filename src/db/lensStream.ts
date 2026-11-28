import type {
  SqlExecutor,
  SyncChangeEvent,
  SyncEventBroker,
} from 'local-lite/server';
import {
  getLensDeltas,
  getLensSnapshot,
  type LensDefinition,
} from './lenses.js';
import type { RuleContext, RulesDictionary } from './rules.js';
import type { SchemaDictionary } from './schema.js';

/** Streams a lens snapshot as `application/x-ndjson` (header, rows, footer). */
export async function streamLensSnapshot(opts: {
  db: SqlExecutor;
  schema: SchemaDictionary;
  rules: RulesDictionary;
  lens: LensDefinition<any>;
  lensName: string;
  args: Record<string, unknown>;
  auth: RuleContext;
  clockTable?: string;
}): Promise<Response> {
  const { checkpoint, rows } = await getLensSnapshot(opts);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `${JSON.stringify({ type: 'header', lens: opts.lensName, checkpoint })}\n`,
        ),
      );
      for (const row of rows) {
        controller.enqueue(
          encoder.encode(`${JSON.stringify({ type: 'row', row })}\n`),
        );
      }
      controller.enqueue(
        encoder.encode(
          `${JSON.stringify({ type: 'footer', checkpoint, count: rows.length })}\n`,
        ),
      );
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  });
}

/** Returns true if a `SyncChangeEvent` can affect a lens with `filterCols`. */
export function matchesLensEvent(
  lens: Pick<LensDefinition<any>, 'table' | 'columns'>,
  filterCols: string[],
  ev: SyncChangeEvent,
): boolean {
  if (ev.tableName !== lens.table) return false;
  if (
    ev.op === 'patch' &&
    ev.changedCols &&
    filterCols.length > 0 &&
    lens.columns &&
    lens.columns.length > 0
  ) {
    return ev.changedCols.some(
      (c) => filterCols.includes(c) || lens.columns!.includes(c),
    );
  }
  return true;
}

/**
 * Streams live delta batches over SSE for a Sync Lens, coalescing bursts
 * and skipping events that cannot affect the lens's static filter.
 */
export async function subscribeLens(opts: {
  db: SqlExecutor;
  schema: SchemaDictionary;
  rules: RulesDictionary;
  broker: SyncEventBroker;
  lens: LensDefinition<any>;
  args: Record<string, unknown>;
  since: number;
  auth: RuleContext;
}): Promise<Response> {
  const { lens, auth, args, broker } = opts;
  const initial = await getLensDeltas({ ...opts });
  let cursor = initial.cursor;
  const filterCols = lens.where ? Object.keys(await lens.where({ auth }, args)) : [];

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let flushing = false;
  let queued = false;

  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup?.();
        }
      };

      send(`event: connected\ndata: ${JSON.stringify({ cursor })}\n\n`);
      if (initial.changes.changes.length > 0) {
        send(`event: deltas\ndata: ${JSON.stringify(initial)}\n\n`);
      }

      const flush = async () => {
        flushTimer = null;
        if (flushing) {
          queued = true;
          return;
        }
        flushing = true;
        try {
          const next = await getLensDeltas({ ...opts, since: cursor });
          if (next.cursor > cursor) cursor = next.cursor;
          if (next.changes.changes.length > 0) {
            send(`event: deltas\ndata: ${JSON.stringify(next)}\n\n`);
          }
        } catch (err) {
          send(
            `event: error\ndata: ${JSON.stringify({ error: err instanceof Error ? err.message : 'Lens sync failed.' })}\n\n`,
          );
        } finally {
          flushing = false;
          if (queued) {
            queued = false;
            scheduleFlush();
          }
        }
      };

      const scheduleFlush = () => {
        if (flushTimer) return;
        flushTimer = setTimeout(() => void flush(), 15);
      };

      const unsub = broker.subscribe((ev) => {
        if (matchesLensEvent(lens, filterCols, ev)) scheduleFlush();
      });
      const heartbeat = setInterval(() => send(': keep-alive\n\n'), 25_000);

      cleanup = () => {
        if (flushTimer) clearTimeout(flushTimer);
        clearInterval(heartbeat);
        unsub();
        try {
          controller.close();
        } catch {}
      };
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
