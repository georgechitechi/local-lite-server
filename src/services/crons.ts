import type { SqlExecutor, SyncEventBroker } from 'local-lite/server';
import type { CommandRuntime } from '../commands/index.js';
import type { MailMessage } from '../core/http.js';
import { loadModuleObject, resolveProjectFile } from '../core/resolve.js';
import type { SchemaDictionary } from '../db/schema.js';

export interface CronContext {
  db: SqlExecutor;
  cmdRuntime: CommandRuntime;
  schema: SchemaDictionary;
  broker: SyncEventBroker;
  sendMail?: (msg: MailMessage) => Promise<void>;
  syncWrite?: (
    table: string,
    rowId: string,
    data: Record<string, unknown>,
  ) => Promise<void>;
  syncDelete?: (table: string, rowId: string) => Promise<void>;
}

export interface CronDef {
  schedule?: string;
  intervalMs?: number;
  enabled?: boolean;
  lockTtlMs?: number;
  handler: (ctx: CronContext) => Promise<void> | void;
}

export type CronRegistry = Map<string, CronDef>;

const SHORTHANDS: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
};

function parseCronField(
  expr: string,
  min: number,
  max: number,
  wrapSevenToZero = false,
): Set<number> {
  const out = new Set<number>();
  for (const part of expr.split(',')) {
    const [rangePart, stepRaw] = part.split('/');
    const step = stepRaw !== undefined ? Number(stepRaw) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`Invalid cron step "${part}".`);
    }
    let start: number;
    let end: number;
    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map(Number);
      start = a;
      end = b;
    } else {
      start = Number(rangePart);
      end = Number(rangePart);
    }
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < min ||
      end > max ||
      start > end
    ) {
      throw new Error(`Invalid cron range "${part}" (expected ${min}-${max}).`);
    }
    for (let v = start; v <= end; v += step) {
      out.add(wrapSevenToZero && v === 7 ? 0 : v);
    }
  }
  return out;
}

export function parseCronExpression(raw: string) {
  const normalized = SHORTHANDS[raw.trim().toLowerCase()] ?? raw.trim();
  const parts = normalized.split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`Cron expression "${raw}" must have 5 fields.`);
  }
  return {
    minutes: parseCronField(parts[0], 0, 59),
    hours: parseCronField(parts[1], 0, 23),
    dom: parseCronField(parts[2], 1, 31),
    months: parseCronField(parts[3], 1, 12),
    dow: parseCronField(parts[4], 0, 7, true),
  };
}

/** Computes the next UTC timestamp (ms) matching a 5-field cron expression after `fromMs`. */
export function nextCronTime(expr: string, fromMs = Date.now()): number {
  const parsed = parseCronExpression(expr);
  let cursor = Math.floor(fromMs / 60_000) * 60_000 + 60_000;
  const maxSteps = 525_960; // ~1 year of minutes
  for (let i = 0; i < maxSteps; i++) {
    const d = new Date(cursor);
    if (
      parsed.minutes.has(d.getUTCMinutes()) &&
      parsed.hours.has(d.getUTCHours()) &&
      parsed.dom.has(d.getUTCDate()) &&
      parsed.months.has(d.getUTCMonth() + 1) &&
      parsed.dow.has(d.getUTCDay())
    ) {
      return cursor;
    }
    cursor += 60_000;
  }
  throw new Error(`Could not find next run within 1 year for "${expr}".`);
}

export function computeNextRun(def: CronDef, fromMs = Date.now()): number {
  if (def.intervalMs !== undefined) {
    return fromMs + Math.max(1000, Math.floor(def.intervalMs));
  }
  if (def.schedule) {
    return nextCronTime(def.schedule, fromMs);
  }
  throw new Error('Cron definition must specify "schedule" or "intervalMs".');
}

export function defineCron(def: CronDef): CronDef {
  if (!def.handler || typeof def.handler !== 'function') {
    throw new Error('defineCron requires a "handler" function.');
  }
  if (!def.schedule && def.intervalMs === undefined) {
    throw new Error('defineCron requires "schedule" or "intervalMs".');
  }
  if (def.schedule) parseCronExpression(def.schedule);
  return def;
}

export function defineCrons(input: Record<string, CronDef>): CronRegistry {
  const registry: CronRegistry = new Map();
  for (const [name, def] of Object.entries(input)) {
    if (def) registry.set(name, defineCron(def));
  }
  return registry;
}

export function resolveCronsFile(
  explicit?: string,
  cwd = process.cwd(),
): string | null {
  return resolveProjectFile(
    explicit,
    'CRONS_PATH',
    ['crons.mjs', 'src/crons.ts', 'crons.ts'],
    cwd,
  );
}

export async function loadCronsFile(file: string): Promise<CronRegistry> {
  const mod = await loadModuleObject<CronRegistry | Record<string, CronDef>>(
    file,
    'must export default defineCrons({ ... }).',
    { allowMap: true },
  );
  return mod instanceof Map ? mod : defineCrons(mod);
}

export interface CronWorkerOptions {
  db: SqlExecutor;
  registry: CronRegistry;
  cmdRuntime: CommandRuntime;
  schema: SchemaDictionary;
  broker: SyncEventBroker;
  sendMail?: (msg: MailMessage) => Promise<void>;
  syncWrite?: (
    table: string,
    rowId: string,
    data: Record<string, unknown>,
  ) => Promise<void>;
  syncDelete?: (table: string, rowId: string) => Promise<void>;
  pollIntervalMs?: number;
  onError?: (err: unknown, name: string) => void;
}

export interface CronWorker {
  processDue(now?: number): Promise<string[]>;
  runNow(name: string): Promise<{ ok: boolean; error?: string; nextRunAt: number }>;
  list(): Promise<
    Array<{
      name: string;
      schedule: string;
      enabled: boolean;
      nextRunAt: number;
      lastRunAt: number | null;
      lastStatus: string | null;
      lastError: string | null;
    }>
  >;
  start(): () => void;
  stop(): void;
}

/**
 * Multi-instance-safe cron scheduler backed by `_lls_crons`.
 * Uses conditional `locked_until` updates inside transactions so only one node runs each due job.
 */
export function createCronWorker(opts: CronWorkerOptions): CronWorker {
  const {
    db,
    registry,
    cmdRuntime,
    schema,
    broker,
    sendMail,
    syncWrite,
    syncDelete,
    pollIntervalMs = 15_000,
    onError,
  } = opts;
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let seeded = false;

  const scheduleLabel = (def: CronDef) =>
    def.schedule ?? `every ${Math.max(1000, Math.floor(def.intervalMs!))}ms`;

  const ensureSeeded = async (now = Date.now()) => {
    if (seeded || registry.size === 0) return;
    for (const [name, def] of registry) {
      const label = scheduleLabel(def);
      const res = await db.execute(
        'UPDATE _lls_crons SET schedule = ? WHERE name = ?',
        [label, name],
      );
      if ((res.affectedRows ?? 0) === 0) {
        try {
          await db.execute(
            'INSERT INTO _lls_crons (name, schedule, next_run_at) VALUES (?, ?, ?)',
            [name, label, computeNextRun(def, now)],
          );
        } catch {
          // Sibling instance inserted concurrently; keep its next_run_at and sync schedule.
          await db.execute(
            'UPDATE _lls_crons SET schedule = ? WHERE name = ?',
            [label, name],
          );
        }
      }
    }
    seeded = true;
  };

  const executeJob = async (name: string, def: CronDef, now = Date.now()) => {
    const startedAt = Date.now();
    let status: 'ok' | 'error' = 'ok';
    let errMsg: string | null = null;
    try {
      await def.handler({ db, cmdRuntime, schema, broker, sendMail, syncWrite, syncDelete });
    } catch (err) {
      status = 'error';
      errMsg = err instanceof Error ? err.message : String(err);
      onError?.(err, name);
    }
    const nextRunAt = computeNextRun(def, Math.max(now, Date.now()));
    await db.execute(
      'UPDATE _lls_crons SET last_run_at = ?, last_status = ?, last_error = ?, next_run_at = ?, locked_until = NULL WHERE name = ?',
      [startedAt, status, errMsg, nextRunAt, name],
    );
    return { ok: status === 'ok', error: errMsg ?? undefined, nextRunAt };
  };

  const processDue = async (now = Date.now()): Promise<string[]> => {
    if (running || registry.size === 0) return [];
    running = true;
    const executed: string[] = [];
    try {
      await ensureSeeded(now);
      const dueRows = await db.query<{ name: string }>(
        'SELECT name FROM _lls_crons WHERE next_run_at <= ? AND (locked_until IS NULL OR locked_until < ?)',
        [now, now],
      );
      if (dueRows.length === 0) return [];
      const dueSet = new Set(dueRows.map((r) => String(r.name)));
      for (const [name, def] of registry) {
        if (def.enabled === false || !dueSet.has(name)) continue;
        const lockUntil = now + (def.lockTtlMs ?? 300_000);
        const claimed = await db.withTransaction(async (tx) => {
          const res = await tx.execute(
            'UPDATE _lls_crons SET locked_until = ? WHERE name = ? AND next_run_at <= ? AND (locked_until IS NULL OR locked_until < ?)',
            [lockUntil, name, now, now],
          );
          return (res.affectedRows ?? 0) > 0;
        });
        if (!claimed) continue;
        await executeJob(name, def, now);
        executed.push(name);
      }
      return executed;
    } finally {
      running = false;
    }
  };

  const runNow = async (name: string) => {
    const def = registry.get(name);
    if (!def) throw new Error(`Cron "${name}" not found.`);
    await ensureSeeded();
    return executeJob(name, def);
  };

  const list = async () => {
    await ensureSeeded();
    const rows = registry.size
      ? await db.query<Record<string, any>>('SELECT * FROM _lls_crons')
      : [];
    const byName = new Map(rows.map((r) => [String(r.name), r]));
    return [...registry.entries()].map(([name, def]) => {
      const r = byName.get(name);
      return {
        name,
        schedule: scheduleLabel(def),
        enabled: def.enabled !== false,
        nextRunAt: Number(r?.next_run_at ?? 0),
        lastRunAt: r?.last_run_at != null ? Number(r.last_run_at) : null,
        lastStatus: r?.last_status ? String(r.last_status) : null,
        lastError: r?.last_error ? String(r.last_error) : null,
      };
    });
  };

  const stop = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const start = () => {
    stop();
    if (registry.size === 0) return stop;
    timer = setInterval(() => {
      void processDue().catch(() => {});
    }, pollIntervalMs);
    timer.unref?.();
    return stop;
  };

  return { processDue, runNow, list, start, stop };
}
