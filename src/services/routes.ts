import type { SqlExecutor, SyncEventBroker } from 'local-lite/server';
import type { CommandAuth } from '../commands/index.js';
import type { ServerSettings } from '../config.js';
import type { MailMessage } from '../core/http.js';
import { loadModuleObject, resolveProjectFile } from '../core/resolve.js';
import type { SchemaDictionary } from '../db/schema.js';

export interface CustomRoutesContext {
  db: SqlExecutor;
  settings: ServerSettings;
  schema: SchemaDictionary;
  broker: SyncEventBroker;
  resolveAuth: (
    request: Request,
    allowQuery?: boolean,
  ) => Promise<CommandAuth | null>;
  sendMail: (msg: MailMessage) => Promise<void>;
  syncWrite: (
    table: string,
    rowId: string,
    data: Record<string, unknown>,
  ) => Promise<void>;
  syncDelete: (table: string, rowId: string) => Promise<void>;
}

export type CustomRoutesMap = Record<
  string,
  Record<string, (ctx: any) => Promise<Response> | Response>
>;
export type CustomRoutesFactory = (ctx: CustomRoutesContext) => CustomRoutesMap;

export function resolveRoutesFile(
  explicit?: string,
  cwd = process.cwd(),
): string | null {
  return resolveProjectFile(
    explicit,
    'ROUTES_PATH',
    ['routes.mjs', 'src/routes.ts', 'routes.ts'],
    cwd,
  );
}

export async function loadRoutesFile(
  file: string,
): Promise<CustomRoutesMap | CustomRoutesFactory> {
  return loadModuleObject<CustomRoutesMap | CustomRoutesFactory>(
    file,
    'must export default an endpoints object or factory function.',
    { allowFunction: true },
  );
}
