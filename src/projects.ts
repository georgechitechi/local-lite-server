import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { loadCommandsDir, watchCommandsDir } from './commands/loader.js';
import { loadSettings, type ServerSettings } from './config.js';
import { createClusterBroker, type ManagedBroker } from './core/broker.js';
import { safeEqual } from './core/http.js';
import { createDatabase, ensureDatabaseExists, type Database } from './db/client.js';
import { loadLensesFile, resolveLensesFile } from './db/lenses.js';
import { runMigrations } from './db/migrations.js';
import { loadProjectionsFile, resolveProjectionsFile } from './db/projections.js';
import { loadRulesFile, resolveRulesFile } from './db/rules.js';
import { applySchema, loadSchemaFile, resolveSchemaFile } from './db/schema.js';
import { createApp } from './server.js';
import { loadCronsFile, resolveCronsFile } from './services/crons.js';
import { loadOutboxHandlers, resolveOutboxFile } from './services/outbox.js';
import { loadRoutesFile, resolveRoutesFile } from './services/routes.js';

export interface MountedProject {
  slug: string;
  dir: string;
  settings: ServerSettings;
  database: Database;
  broker: ManagedBroker;
  app: ReturnType<typeof createApp>;
  stop: () => Promise<void>;
}

const VALID_SLUG = /^[a-z0-9][a-z0-9-_]{0,62}$/;

export function parseEnvText(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function discoverProjectSlugs(projectsDir: string): string[] {
  if (!fs.existsSync(projectsDir) || !fs.statSync(projectsDir).isDirectory()) {
    return [];
  }
  return fs
    .readdirSync(projectsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && VALID_SLUG.test(d.name))
    .map((d) => d.name)
    .sort();
}

export function buildProjectSettings(
  slug: string,
  projectDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
): ServerSettings {
  const envFile = path.join(projectDir, '.env');
  const fileEnv = fs.existsSync(envFile)
    ? parseEnvText(fs.readFileSync(envFile, 'utf8'))
    : {};
  const merged: NodeJS.ProcessEnv = { ...baseEnv, ...fileEnv };
  const dialect = (merged.DB_DIALECT ?? 'sqlite').toLowerCase();
  if (dialect === 'sqlite' && !fileEnv.DB_PATH && !fileEnv.DB_NAME) {
    merged.DB_PATH = path.join(projectDir, 'data', `${slug}.sqlite`);
  } else if (dialect !== 'sqlite' && !fileEnv.DB_NAME && merged.DB_NAME) {
    merged.DB_NAME = `${merged.DB_NAME}_${slug.replace(/-/g, '_')}`;
  }
  if (!merged.APP_NAME) merged.APP_NAME = slug;
  return loadSettings(merged);
}

/** Loads, migrates, and starts an isolated `local-lite-server` project from `projectDir`. */
export async function mountProject(
  slug: string,
  projectDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
): Promise<MountedProject> {
  if (!VALID_SLUG.test(slug)) {
    throw new Error(`Invalid project slug "${slug}". Use lowercase a-z, 0-9, -, _.`);
  }
  const settings = buildProjectSettings(slug, projectDir, baseEnv);
  const schemaFile = resolveSchemaFile(settings.schemaPath, projectDir);
  const schema = await loadSchemaFile(schemaFile);
  const rulesFile = resolveRulesFile(settings.rulesPath, projectDir);
  const rules = rulesFile ? await loadRulesFile(rulesFile) : {};
  const commands = await loadCommandsDir(settings.commandsDir, projectDir);
  const lensesFile = resolveLensesFile(undefined, projectDir);
  const lenses = lensesFile ? await loadLensesFile(lensesFile) : new Map();
  const projFile = resolveProjectionsFile(undefined, projectDir);
  const projections = projFile ? await loadProjectionsFile(projFile) : new Map();
  const routesFile = resolveRoutesFile(undefined, projectDir);
  const customRoutes = routesFile ? await loadRoutesFile(routesFile) : undefined;
  const cronsFile = resolveCronsFile(settings.cronsPath, projectDir);
  const crons = cronsFile ? await loadCronsFile(cronsFile) : new Map();

  const database = await createDatabase(settings);
  const initDb = async () => {
    await runMigrations(database.executor);
    await applySchema(database.executor, schema);
  };
  try {
    if (settings.autoMigrate) {
      try {
        await initDb();
      } catch (err: any) {
        if (
          (err?.code === 'ER_BAD_DB_ERROR' || err?.code === '3D000') &&
          (await ensureDatabaseExists(settings))
        ) {
          await initDb();
        } else {
          throw err;
        }
      }
    }
  } catch (err) {
    await database.close().catch(() => {});
    throw err;
  }

  const broker = await createClusterBroker(settings, database.executor);
  const app = createApp(
    settings,
    database.executor,
    schema,
    commands,
    rules,
    broker,
    customRoutes,
    lenses,
    projections,
    crons,
  );

  const outboxFile = resolveOutboxFile(undefined, projectDir);
  const outboxHandlers = outboxFile ? await loadOutboxHandlers(outboxFile) : {};
  const { createOutboxWorker } = await import('./services/outbox.js');
  const outboxWorker = createOutboxWorker({
    db: database.executor,
    handlers: outboxHandlers,
    onError: (err, rec) =>
      console.error(`[local-lite-server:${slug}] outbox "${rec.topic}" failed:`, err),
  });
  const stopOutbox = outboxWorker.start();
  const stopCrons = app.cronWorker.start();
  const stopWatch =
    process.env.NODE_ENV === 'production'
      ? () => {}
      : watchCommandsDir(settings.commandsDir, commands, projectDir);

  return {
    slug,
    dir: projectDir,
    settings,
    database,
    broker,
    app,
    stop: async () => {
      stopOutbox();
      stopCrons();
      stopWatch();
      await broker.close().catch(() => {});
      await database.close().catch(() => {});
    },
  };
}

/** Scaffolds a starter project folder under `projectsDir/<slug>/`. */
export function scaffoldProjectDir(
  projectsDir: string,
  slug: string,
  opts: { dialect?: 'sqlite' | 'mysql' | 'postgres'; apiKey?: string } = {},
): string {
  if (!VALID_SLUG.test(slug)) {
    throw new Error(`Invalid project slug "${slug}".`);
  }
  const dir = path.join(projectsDir, slug);
  if (fs.existsSync(dir)) {
    throw new Error(`Project "${slug}" already exists.`);
  }
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const dialect = opts.dialect ?? 'sqlite';
  const apiKey = opts.apiKey ?? crypto.randomBytes(24).toString('hex');
  const appSecret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(
    path.join(dir, '.env'),
    `DB_DIALECT=${dialect}\n${dialect === 'sqlite' ? `DB_PATH=./projects/${slug}/data/${slug}.sqlite\n` : ''}SERVER_API_KEY=${apiKey}\nAPP_SECRET=${appSecret}\nAPP_NAME=${slug}\n`,
  );
  fs.writeFileSync(
    path.join(dir, 'src/schema.ts'),
    `export default {\n  items: {\n    id: 'string',\n    title: 'string',\n    owner_id: 'string',\n    created_at: 'number',\n  },\n};\n`,
  );
  fs.writeFileSync(
    path.join(dir, 'src/rules.ts'),
    `export default {\n  items: { read: 'authenticated', write: 'owner', delete: 'owner' },\n};\n`,
  );
  return dir;
}

function rewriteRequestPath(request: Request, targetPath: string): Request {
  const url = new URL(request.url);
  url.pathname = targetPath;
  const init: RequestInit & { duplex?: string } = {
    method: request.method,
    headers: request.headers,
  };
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.body) {
    init.body = request.body;
    init.duplex = 'half';
  }
  return new Request(url.toString(), init);
}

/**
 * Hosts multiple isolated projects on a single HTTP + WebSocket server.
 * Routes `/p/:slug/...` or `X-Project: <slug>` to each project's `createApp`,
 * while `/` serves the Multi-Project Management Console and `/api/projects`.
 */
export function createMultiProjectHost(opts: {
  projectsDir: string;
  adminApiKey: string;
  baseEnv?: NodeJS.ProcessEnv;
  rootApp?: ReturnType<typeof createApp>;
}) {
  const projects = new Map<string, MountedProject>();
  const baseEnv = opts.baseEnv ?? process.env;

  const isHostAdmin = (request: Request) => {
    const authHdr = request.headers.get('authorization') ?? '';
    const bearer = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
    const token =
      bearer ||
      request.headers.get('x-api-key')?.trim() ||
      new URL(request.url).searchParams.get('token')?.trim() ||
      '';
    return Boolean(token && safeEqual(token, opts.adminApiKey));
  };

  const resolveTarget = (
    rawUrl: string,
    headerSlug?: string | null,
  ): { project: MountedProject; strippedPath: string } | { missing: string } | null => {
    const u = new URL(rawUrl, 'http://localhost');
    const m = u.pathname.match(/^\/p\/([a-z0-9][a-z0-9-_]{0,62})(\/.*)?$/);
    if (m) {
      const slug = m[1];
      const project = projects.get(slug);
      if (!project) return { missing: slug };
      return { project, strippedPath: m[2] || '/' };
    }
    const hdr = headerSlug?.trim() || u.searchParams.get('project')?.trim();
    if (hdr && !u.pathname.startsWith('/api/projects')) {
      const project = projects.get(hdr);
      if (!project) return { missing: hdr };
      return { project, strippedPath: u.pathname };
    }
    return null;
  };

  return {
    projects,
    register(project: MountedProject) {
      projects.set(project.slug, project);
    },
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname === '/api/projects') {
        if (!isHostAdmin(request)) {
          return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }
        if (request.method === 'GET') {
          return Response.json({
            projects: [...projects.values()].map((p) => ({
              slug: p.slug,
              dialect: p.settings.dialect,
              appName: p.settings.appName,
              prefix: `/p/${p.slug}`,
            })),
          });
        }
        if (request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as {
            slug?: string;
            dialect?: 'sqlite' | 'mysql' | 'postgres';
          };
          const slug = String(body.slug ?? '').trim().toLowerCase();
          try {
            const dir = scaffoldProjectDir(opts.projectsDir, slug, {
              dialect: body.dialect,
            });
            const mounted = await mountProject(slug, dir, baseEnv);
            projects.set(slug, mounted);
            return Response.json({
              success: true,
              project: {
                slug: mounted.slug,
                dialect: mounted.settings.dialect,
                prefix: `/p/${mounted.slug}`,
              },
            });
          } catch (err) {
            return Response.json(
              { error: err instanceof Error ? err.message : 'Create project failed.' },
              { status: 400 },
            );
          }
        }
      }

      const target = resolveTarget(request.url, request.headers.get('x-project'));
      if (target && 'missing' in target) {
        return Response.json(
          { error: `Project "${target.missing}" not found.` },
          { status: 404 },
        );
      }
      if (target) {
        return target.project.app.fetch(
          rewriteRequestPath(request, target.strippedPath),
        );
      }

      if (opts.rootApp) return opts.rootApp.fetch(request);
      const first = projects.values().next().value;
      if (first) return first.app.fetch(request);
      return Response.json({ error: 'No projects mounted.' }, { status: 404 });
    },
    async handleUpgrade(
      req: http.IncomingMessage,
      socket: Duplex,
      head: Buffer,
    ) {
      const hdr = Array.isArray(req.headers['x-project'])
        ? req.headers['x-project'][0]
        : req.headers['x-project'];
      const target = resolveTarget(req.url ?? '/', hdr);
      if (target && !('missing' in target)) {
        req.url = target.strippedPath + (req.url?.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
        await target.project.app.handleUpgrade(req, socket, head);
        return;
      }
      const fallback = opts.rootApp ?? projects.values().next().value?.app;
      if (fallback) {
        await fallback.handleUpgrade(req, socket, head);
      } else {
        socket.destroy();
      }
    },
    async closeAll() {
      for (const p of projects.values()) await p.stop();
      projects.clear();
    },
  };
}
