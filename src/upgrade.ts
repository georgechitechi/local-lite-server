import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadCommandsDir } from './commands/index.js';
import { loadSettings, type ServerSettings } from './config.js';
import { createDatabase } from './db/client.js';
import { loadLensesFile, resolveLensesFile } from './db/lenses.js';
import { coreMigrationStatus } from './db/migrations.js';
import { loadRulesFile, resolveRulesFile } from './db/rules.js';
import { planSchema } from './db/schema.js';
import { parseEnvText } from './projects.js';
import { loadSchema } from './start.js';

export function collectFiles(dir: string, root = dir): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(abs, root));
    else out.push(path.relative(root, abs));
  }
  return out;
}

export function buildTemplateVars(cwd: string, version: string): Record<string, string> {
  return {
    PKG_NAME:
      path
        .basename(cwd)
        .toLowerCase()
        .replace(/[^a-z0-9-_]/g, '-') || 'my-local-lite-server',
    VERSION: version,
    API_KEY: crypto.randomBytes(24).toString('hex'),
    APP_SECRET: crypto.randomBytes(32).toString('hex'),
  };
}

export function renderTemplate(srcPath: string, vars: Record<string, string>): string {
  let content = fs.readFileSync(srcPath, 'utf8');
  for (const [k, v] of Object.entries(vars)) {
    content = content.replaceAll(`{{${k}}}`, v);
  }
  return content;
}

function appendMissingEnvKeys(
  filePath: string,
  sourceMap: Record<string, string>,
  resolveValue?: (key: string, defaultVal: string) => string,
): string[] {
  const prev = fs.readFileSync(filePath, 'utf8');
  const current = parseEnvText(prev);
  const missing = Object.keys(sourceMap).filter((k) => !(k in current));
  if (missing.length === 0) return [];
  const lines = missing.map((k) => `${k}=${resolveValue ? resolveValue(k, sourceMap[k]) : sourceMap[k]}`);
  const sep = prev.length > 0 && !prev.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(filePath, `${prev}${sep}\n# Added by local-lite-server upgrade\n${lines.join('\n')}\n`);
  return missing;
}

export interface UpgradeResult {
  issues: string[];
  warnings: string[];
  addedFiles: string[];
  updatedFiles: string[];
}

export async function runUpgrade(opts: {
  cwd?: string;
  version?: string;
  install?: boolean;
  dryCheck?: boolean;
  pkgRoot?: string;
} = {}): Promise<UpgradeResult> {
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  const pkgRoot = opts.pkgRoot ?? path.resolve(import.meta.dirname, '..');
  const tplRoot = path.join(pkgRoot, 'templates');
  const pkgPath = path.join(cwd, 'package.json');

  const oks: string[] = [];
  const issues: string[] = [];
  const warnings: string[] = [];
  const addedFiles: string[] = [];
  const updatedFiles: string[] = [];

  const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
  const c = (code: string, text: string) =>
    useColor ? `\x1b[${code}m${text}\x1b[0m` : text;

  const logAdd = (file: string) => console.log(`${c('32', 'add')}    ${file}`);
  const logUpdate = (file: string) => console.log(`${c('36', 'update')} ${file}`);
  const logOk = (msg: string) => oks.push(msg);
  const logIssue = (msg: string) => issues.push(msg);
  const logWarn = (msg: string) => warnings.push(msg);

  // 1. Upgrade npm package if package.json exists (skipped in doctor/dryCheck mode)
  if (fs.existsSync(pkgPath)) {
    if (!opts.dryCheck && opts.install !== false) {
      console.log('Upgrading local-lite-server package...');
      const res =
        process.platform === 'win32'
          ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm install local-lite-server@latest'], {
              cwd,
              stdio: 'inherit',
            })
          : spawnSync('npm', ['install', 'local-lite-server@latest'], {
              cwd,
              stdio: 'inherit',
            });
      if (res.status !== 0) {
        logWarn('npm install local-lite-server@latest failed; continuing with local checks.');
      }
    }

    // Sync missing default scripts in package.json
    try {
      const userPkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const tplPkg = JSON.parse(fs.readFileSync(path.join(tplRoot, 'package.json'), 'utf8'));
      if (userPkg.type !== 'module') {
        logIssue('package.json is missing "type": "module".');
      }
      userPkg.scripts = userPkg.scripts ?? {};
      let pkgChanged = false;
      for (const [k, v] of Object.entries(tplPkg.scripts ?? {})) {
        if (!userPkg.scripts[k]) {
          userPkg.scripts[k] = v;
          pkgChanged = true;
        }
      }
      if (!opts.dryCheck && pkgChanged) {
        fs.writeFileSync(pkgPath, JSON.stringify(userPkg, null, 2) + '\n');
        updatedFiles.push('package.json');
        logUpdate('package.json (added missing scripts)');
      }
    } catch (err: any) {
      logIssue(`Invalid package.json: ${err?.message || err}`);
    }
  } else {
    logIssue(`No package.json found in ${cwd}. Run "npx local-lite-server init" first.`);
  }

  // 2. Pull new infra/config template files (skipped in doctor/dryCheck mode)
  const vars = buildTemplateVars(cwd, opts.version ?? '0.1.0');
  if (!opts.dryCheck) {
    const INFRA_TEMPLATES = new Set([
      '.env.example',
      '.gitignore',
      'tsconfig.json',
      'src/dashboard.config.ts',
    ]);
    for (const rel of collectFiles(tplRoot)) {
      const outRel = (rel === 'gitignore' ? '.gitignore' : rel).replaceAll('\\', '/');
      if (!INFRA_TEMPLATES.has(outRel)) continue;
      const dest = path.join(cwd, outRel);
      const nextContent = renderTemplate(path.join(tplRoot, rel), vars);
      if (!fs.existsSync(dest)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, nextContent);
        addedFiles.push(outRel);
        logAdd(outRel);
      } else if (outRel === '.env.example') {
        const added = appendMissingEnvKeys(dest, parseEnvText(nextContent));
        if (added.length > 0) {
          updatedFiles.push(outRel);
          logUpdate(`${outRel} (added ${added.join(', ')})`);
        }
      }
    }

    // Refresh .agents/skills if already installed
    const skillsDir = path.join(cwd, '.agents', 'skills');
    const srcSkills = path.join(pkgRoot, 'skills');
    if (fs.existsSync(skillsDir) && fs.existsSync(srcSkills)) {
      for (const rel of collectFiles(srcSkills)) {
        const dest = path.join(skillsDir, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(srcSkills, rel), dest);
      }
      updatedFiles.push('.agents/skills');
      logUpdate('.agents/skills');
    }
  }

  // 3. Check .env against .env.example
  const envFile = path.join(cwd, '.env');
  const envExampleFile = path.join(cwd, '.env.example');
  let envMap: Record<string, string> = {};
  if (!fs.existsSync(envFile)) {
    logIssue('Missing .env file. Copy .env.example to .env and configure DB/auth.');
  } else {
    envMap = parseEnvText(fs.readFileSync(envFile, 'utf8'));
    if (envMap.SERVER_API_KEY === 'change-me' || envMap.APP_SECRET === 'change-me') {
      logWarn('.env still uses placeholder "change-me" for SERVER_API_KEY or APP_SECRET.');
    }
    if (fs.existsSync(envExampleFile)) {
      const exampleMap = parseEnvText(fs.readFileSync(envExampleFile, 'utf8'));
      const missingKeys = Object.keys(exampleMap).filter((k) => !(k in envMap));
      if (missingKeys.length > 0) {
        if (opts.dryCheck) {
          logWarn(`New keys in .env.example missing from .env: ${missingKeys.join(', ')}`);
        } else {
          const added = appendMissingEnvKeys(envFile, exampleMap, (k, def) => {
            const val =
              k === 'SERVER_API_KEY' && def === 'change-me'
                ? vars.API_KEY
                : k === 'APP_SECRET' && def === 'change-me'
                  ? vars.APP_SECRET
                  : def;
            envMap[k] = val;
            return val;
          });
          if (added.length > 0) {
            updatedFiles.push('.env');
            logUpdate(`.env (added ${added.join(', ')})`);
          }
        }
      }
    }
  }

  // 4. Flag broken dependencies, config, schema, rules, commands, lenses, and pending migrations
  if (fs.existsSync(pkgPath) && !fs.existsSync(path.join(cwd, 'node_modules', 'local-lite-server'))) {
    logIssue('Missing node_modules/local-lite-server. Run "npm install" (or "npm link local-lite-server").');
  }

  let settings: ServerSettings | null = null;
  try {
    settings = loadSettings({ ...process.env, ...envMap });
  } catch (err: any) {
    logIssue(`Invalid config: ${err?.message || err}`);
  }

  let schema: Record<string, any> = {};
  try {
    schema = await loadSchema(settings ?? ({ schemaPath: undefined } as ServerSettings), cwd);
    logOk(`schema (${Object.keys(schema).length} table(s))`);
  } catch (err: any) {
    logIssue(`Broken schema: ${err?.message || err}`);
  }

  try {
    const rulesFile = resolveRulesFile(settings?.rulesPath, cwd);
    if (rulesFile) await loadRulesFile(rulesFile);
    logOk('rules');
  } catch (err: any) {
    logIssue(`Broken rules: ${err?.message || err}`);
  }

  try {
    const cmds = await loadCommandsDir(
      path.resolve(cwd, settings?.commandsDir ?? 'src/commands'),
    );
    logOk(`commands (${cmds.size} loaded)`);
  } catch (err: any) {
    logIssue(`Broken commands: ${err?.message || err}`);
  }

  try {
    const lensesFile = resolveLensesFile(undefined, cwd);
    if (lensesFile) await loadLensesFile(lensesFile);
    logOk('lenses');
  } catch (err: any) {
    logIssue(`Broken lenses: ${err?.message || err}`);
  }

  if (settings) {
    try {
      const db = await createDatabase(settings);
      try {
        const coreStatus = await coreMigrationStatus(db.executor);
        if (coreStatus.pending.length > 0) {
          logWarn(`Pending core migrations (${coreStatus.pending.length}): run "npm run migrate".`);
        }
        const plan = await planSchema(db.executor, schema).catch(() => null);
        if (!plan) {
          logWarn('Database not initialized yet: run "npm run migrate".');
        } else {
          if (plan.up.length > 0) {
            logWarn(`Pending schema changes (${plan.up.length}): run "npm run migrate".`);
          }
          for (const w of plan.warnings) logWarn(`Schema warning: ${w}`);
        }
        logOk('database connection');
      } finally {
        await db.close();
      }
    } catch (err: any) {
      logIssue(`Database check failed: ${err?.message || err}`);
    }
  }

  for (const msg of oks) console.log(`${c('32', '[ok]')}   ${msg}`);
  for (const msg of warnings) console.warn(`${c('33', '[warn]')} ${msg}`);
  for (const msg of issues) console.error(`${c('31', '[fail]')} ${msg}`);

  const warnText = warnings.length ? c('33', `${warnings.length} warning(s)`) : `${warnings.length} warning(s)`;
  const issueText = issues.length ? c('31', `${issues.length} issue(s)`) : c('32', '0 issue(s)');
  const label = opts.dryCheck ? 'Doctor summary:' : 'Upgrade summary:';
  const filePart = opts.dryCheck ? '' : ` ${addedFiles.length} added, ${updatedFiles.length} updated,`;
  console.log(
    `\n${c('1', label)}${filePart} ${warnText}, ${issueText}.`,
  );
  return { issues, warnings, addedFiles, updatedFiles };
}

export const runDoctor = (opts: { cwd?: string; pkgRoot?: string } = {}) =>
  runUpgrade({ ...opts, install: false, dryCheck: true });
