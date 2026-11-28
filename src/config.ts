import type { SqlDialect } from 'local-lite/server';

export type AppDialect = SqlDialect | 'sqlite';

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export interface ServerSettings {
  port: number | string;
  dialect: AppDialect;
  db: {
    host: string;
    port: number;
    user: string;
    password: string;
    database: string;
    ssl: boolean;
    poolSize: number;
  };
  autoMigrate: boolean;
  dashboard: boolean;
  allowConsoleSignup: boolean;
  schemaPath?: string;
  rulesPath?: string;
  commandsDir?: string;
  cronsPath?: string;
  projectsDir?: string;
  backupDir: string;
  uploadDir: string;
  multiInstance: boolean;
  apiKey: string;
  /** Signs user tokens. Enables /auth when set. */
  appSecret?: string;
  appName: string;
  smtp?: SmtpSettings;
  corsOrigins: string[];
}

export function loadSettings(
  env: NodeJS.ProcessEnv = process.env,
): ServerSettings {
  const dialect = (env.DB_DIALECT ?? 'mysql').toLowerCase();
  if (dialect !== 'mysql' && dialect !== 'postgres' && dialect !== 'sqlite') {
    throw new Error(
      `DB_DIALECT must be "mysql", "postgres", or "sqlite", got "${dialect}".`,
    );
  }
  const required =
    dialect === 'sqlite'
      ? ['SERVER_API_KEY']
      : ['DB_HOST', 'DB_USER', 'DB_NAME', 'SERVER_API_KEY'];
  const missing = required.filter((k) => !env[k]);
  if (missing.length) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}`,
    );
  }
  const rawPort = env.PORT || env.SERVER_PORT || '3000';
  const smtpPort = Number(env.SMTP_PORT || 465);
  return {
    port: /^\d+$/.test(rawPort) ? Number(rawPort) : rawPort,
    dialect,
    db: {
      host: env.DB_HOST ?? '',
      port: Number(
        env.DB_PORT || (dialect === 'postgres' ? 5432 : dialect === 'mysql' ? 3306 : 0),
      ),
      user: env.DB_USER ?? '',
      password: env.DB_PASSWORD ?? '',
      database:
        dialect === 'sqlite'
          ? env.DB_PATH || env.DB_NAME || './data/local-lite.sqlite'
          : env.DB_NAME!,
      ssl: env.DB_SSL === 'true',
      poolSize: Number(env.DB_POOL_SIZE || 5),
    },
    autoMigrate: env.AUTO_MIGRATE !== 'false',
    dashboard: env.DASHBOARD_ENABLED !== 'false',
    allowConsoleSignup: env.ALLOW_CONSOLE_SIGNUP === 'true',
    schemaPath: env.SCHEMA_PATH || undefined,
    rulesPath: env.RULES_PATH || undefined,
    commandsDir: env.COMMANDS_DIR || undefined,
    cronsPath: env.CRONS_PATH || undefined,
    projectsDir: env.PROJECTS_DIR || undefined,
    backupDir: env.BACKUP_DIR || './backups',
    uploadDir: env.UPLOAD_DIR || './uploads',
    multiInstance: env.MULTI_INSTANCE === 'true',
    apiKey: env.SERVER_API_KEY!,
    appSecret: env.APP_SECRET?.trim() || undefined,
    appName: env.APP_NAME || 'local-lite-server',
    smtp: env.SMTP_HOST
      ? {
          host: env.SMTP_HOST,
          port: smtpPort,
          secure: env.SMTP_SECURE
            ? env.SMTP_SECURE === 'true'
            : smtpPort === 465,
          user: env.SMTP_USER || undefined,
          pass: env.SMTP_PASS || undefined,
          from: env.SMTP_FROM || env.SMTP_USER || 'no-reply@localhost',
        }
      : undefined,
    corsOrigins: (env.CORS_ORIGINS ?? '*')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}
