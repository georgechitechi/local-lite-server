#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { loadSettings } from './config.js';
import { createDatabase } from './db/client.js';
import { coreMigrationStatus } from './db/migrations.js';
import { planSchema } from './db/schema.js';
import { loadSchema, migrate, start } from './start.js';
import { loadCommandsDir } from './commands/index.js';
import { loadLensesFile, resolveLensesFile } from './db/lenses.js';
import { writeClientCode } from './services/codegen.js';
import {
  buildTemplateVars,
  collectFiles,
  renderTemplate,
  runDoctor,
  runUpgrade,
} from './upgrade.js';
import { runAdminCli, runBackupCli, runKeysCli } from './cliAdmin.js';

if (fs.existsSync('.env')) {
  (process as { loadEnvFile?: (p?: string) => void }).loadEnvFile?.('.env');
}

const rawCmd = process.argv[2];
const rawSub = process.argv[3];

function readPackageVersion(): string {
  const pkgPath = [
    path.resolve(import.meta.dirname, 'package.json'),
    path.resolve(import.meta.dirname, '../package.json'),
  ].find((p) => fs.existsSync(p));
  if (!pkgPath) return '0.0.0';
  return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version ?? '0.0.0';
}

function resolveInitDir(
  targetDir: string | undefined,
  force: boolean,
): { cwd: string; relLabel?: string } {
  if (targetDir) {
    return { cwd: path.resolve(process.cwd(), targetDir), relLabel: targetDir };
  }
  const here = process.cwd();
  const hasFiles = fs.readdirSync(here).some((f) => !f.startsWith('.'));
  if (!hasFiles || force) return { cwd: here };
  let name = 'local-lite-server';
  let n = 2;
  while (fs.existsSync(path.join(here, name)))
    name = `local-lite-server-${n++}`;
  console.log(`Current directory is not empty; creating ./${name}/`);
  return { cwd: path.join(here, name), relLabel: name };
}

function runInit(targetDir: string | undefined, force: boolean) {
  const { cwd, relLabel } = resolveInitDir(targetDir, force);
  fs.mkdirSync(cwd, { recursive: true });
  const tplRoot = path.resolve(import.meta.dirname, '../templates');
  const vars = buildTemplateVars(cwd, readPackageVersion());

  for (const rel of collectFiles(tplRoot)) {
    const outRel = rel === 'gitignore' ? '.gitignore' : rel;
    const dest = path.join(cwd, outRel);
    if (fs.existsSync(dest) && !force) {
      console.log(
        `skip  ${relLabel ? path.join(relLabel, outRel) : outRel} (already exists)`,
      );
      continue;
    }
    const content = renderTemplate(path.join(tplRoot, rel), vars);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
    console.log(`write ${relLabel ? path.join(relLabel, outRel) : outRel}`);
  }

  const cdStep = relLabel ? `  1. cd ${relLabel}\n` : '';
  const n = relLabel ? 2 : 1;
  console.log(
    `\nNext:\n${cdStep}  ${n}. Edit .env with your MySQL/Postgres credentials\n  ${n + 1}. Run: npm install\n  ${n + 2}. Run: npm run start  (or npx local-lite-server start)`,
  );
}

interface CliAction {
  cmd: string;
  sub?: string;
  label: string;
  desc: string;
}

const ACTIONS: CliAction[] = [
  { cmd: 'init', label: 'init', desc: 'Scaffold a new project' },
  { cmd: 'start', label: 'start', desc: 'Start the server & dashboard' },
  { cmd: 'migrate', label: 'migrate', desc: 'Apply pending database migrations' },
  { cmd: 'migrate', sub: 'status', label: 'migrate status', desc: 'Check core & schema migration status' },
  { cmd: 'codegen', label: 'codegen', desc: 'Generate typed client SDK' },
  { cmd: 'upgrade', label: 'upgrade', desc: 'Upgrade package, pull infra updates & check health' },
  { cmd: 'doctor', label: 'doctor', desc: 'Run read-only project & database health checks' },
  { cmd: 'backup', sub: 'create', label: 'backup', desc: 'Create a JSON backup of all schema tables' },
  { cmd: 'keys', sub: 'list', label: 'keys list', desc: 'List issued API keys' },
  { cmd: 'admin:reset', label: 'admin:reset', desc: 'Create or reset a super_admin account' },
  { cmd: 'install-skills', label: 'install-skills', desc: 'Install agent skills into .agents/skills' },
  { cmd: 'build:cpanel', label: 'build:cpanel', desc: 'Build standalone cPanel bundle' },
];

async function selectAction(): Promise<CliAction | null> {
  const hasEnv = fs.existsSync('.env') || Boolean(process.env.SERVER_API_KEY);
  let idx = hasEnv ? 1 : 0;

  console.log(`\nLocal Lite Server v${readPackageVersion()}`);
  console.log(`Directory: ${process.cwd()}${hasEnv ? '' : ' (no .env found)'}`);
  console.log(`Select an action (↑/↓ + Enter, 1-${ACTIONS.length}, or q to quit):\n`);

  const render = (first: boolean) => {
    if (!first) {
      process.stdout.write(`\x1b[${ACTIONS.length}A\x1b[J`);
    }
    for (let i = 0; i < ACTIONS.length; i++) {
      const a = ACTIONS[i];
      const active = i === idx;
      const pointer = active ? '>' : ' ';
      const num = `${i + 1}.`;
      const name = a.label.padEnd(16);
      const line = `  ${pointer} ${num} ${name} ${a.desc}`;
      console.log(active ? `\x1b[36m${line}\x1b[0m` : line);
    }
  };

  render(true);

  return new Promise((resolve) => {
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    const cleanup = () => {
      process.stdin.off('keypress', onKey);
      process.stdin.setRawMode(false);
      process.stdin.pause();
    };

    const onKey = (str: string, key: readline.Key) => {
      if (key.ctrl && key.name === 'c') {
        cleanup();
        resolve(null);
        return;
      }
      if (key.name === 'q' || key.name === 'escape') {
        cleanup();
        resolve(null);
        return;
      }
      if (key.name === 'up' || key.name === 'k') {
        idx = (idx - 1 + ACTIONS.length) % ACTIONS.length;
        render(false);
        return;
      }
      if (key.name === 'down' || key.name === 'j') {
        idx = (idx + 1) % ACTIONS.length;
        render(false);
        return;
      }
      if (key.name === 'return' || key.name === 'enter') {
        cleanup();
        console.log('');
        resolve(ACTIONS[idx]);
        return;
      }
      if (str && /^[1-9]$/.test(str)) {
        const picked = Number(str) - 1;
        if (picked < ACTIONS.length) {
          idx = picked;
          render(false);
          cleanup();
          console.log('');
          resolve(ACTIONS[idx]);
        }
      }
    };

    process.stdin.on('keypress', onKey);
  });
}

async function promptLine(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function dispatch(cmd: string, sub?: string, interactive = false) {
  if (cmd === 'init') {
    let dirArg = process.argv.slice(3).find((a) => !a.startsWith('-'));
    if (interactive && !dirArg) {
      dirArg = (await promptLine('Target directory (leave blank for default): ')) || undefined;
    }
    runInit(dirArg, process.argv.includes('--force'));
  } else if (cmd === 'start') {
    if (!fs.existsSync('.env') && !process.env.SERVER_API_KEY) {
      console.error(
        `No .env found in ${process.cwd()}.\nRun "npx local-lite-server init" first to scaffold a new project.`,
      );
      process.exit(1);
    }
    await start();
  } else if (cmd === 'migrate') {
    const settings = loadSettings();
    const schema = await loadSchema(settings);
    const db = await createDatabase(settings);
    try {
      if (sub === 'status' || sub === 'diff') {
        console.log('core:', await coreMigrationStatus(db.executor));
        const plan = await planSchema(db.executor, schema).catch(() => null);
        if (!plan) console.log('schema: not initialised (run `migrate`)');
        else {
          console.log(`schema: ${plan.up.length} pending change(s)`);
          if (sub === 'diff') for (const s of plan.up) console.log(`\n${s}`);
          for (const w of plan.warnings) console.log('warning:', w);
        }
      } else {
        await migrate(settings, db, schema);
        console.log('Migrations up to date.');
      }
    } finally {
      await db.close();
    }
  } else if (cmd === 'codegen') {
    const outIdx = process.argv.indexOf('--out');
    const outFile =
      outIdx !== -1 && process.argv[outIdx + 1]
        ? process.argv[outIdx + 1]
        : 'src/client.ts';
    const settings = loadSettings();
    const schema = await loadSchema(settings);
    const commands = await loadCommandsDir(settings.commandsDir);
    const lensesFile = resolveLensesFile();
    const lenses = lensesFile ? await loadLensesFile(lensesFile) : new Map();
    const abs = writeClientCode(outFile, schema, commands, lenses);
    console.log(`Generated typed client SDK: ${abs}`);
  } else if (cmd === 'install-skills') {
    const dirIdx = process.argv.indexOf('--dir');
    const isGlobal = process.argv.includes('--global');
    const targetBase =
      dirIdx !== -1 && process.argv[dirIdx + 1]
        ? path.resolve(process.cwd(), process.argv[dirIdx + 1])
        : path.join(isGlobal ? os.homedir() : process.cwd(), '.agents', 'skills');
    const srcRoot = path.resolve(import.meta.dirname, '../skills');
    for (const rel of collectFiles(srcRoot)) {
      const dest = path.join(targetBase, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(srcRoot, rel), dest);
      console.log(`installed ${path.relative(process.cwd(), dest) || dest}`);
    }
  } else if (cmd === 'build:cpanel') {
    const pkgRoot = [
      path.resolve(import.meta.dirname, '..'),
      path.resolve(import.meta.dirname),
    ].find((d) => fs.existsSync(path.join(d, 'scripts/build-cpanel.mjs')));
    if (!pkgRoot) {
      console.error('Could not locate scripts/build-cpanel.mjs');
      process.exit(1);
    }
    const res = spawnSync(
      process.execPath,
      [path.join(pkgRoot, 'scripts/build-cpanel.mjs'), ...process.argv.slice(3)],
      { stdio: 'inherit', cwd: process.cwd() },
    );
    process.exit(res.status ?? 1);
  } else if (cmd === 'upgrade') {
    const result = await runUpgrade({
      version: readPackageVersion(),
      install: !process.argv.includes('--no-install'),
    });
    if (result.issues.length > 0) process.exit(1);
  } else if (cmd === 'doctor') {
    const result = await runDoctor();
    if (result.issues.length > 0) process.exit(1);
  } else if (cmd === 'backup') {
    await runBackupCli(sub, process.argv[4]);
  } else if (cmd === 'admin:reset' || cmd === 'admin:create') {
    let email = process.argv[3];
    let password = process.argv[4];
    if (interactive && !email) email = await promptLine('Admin email: ');
    if (interactive && !password) password = await promptLine('New password (min 8 chars): ');
    await runAdminCli(email, password);
  } else if (cmd === 'keys') {
    const roleIdx = process.argv.indexOf('--role');
    const role = roleIdx !== -1 && process.argv[roleIdx + 1] === 'user' ? 'user' : 'admin';
    await runKeysCli(sub, process.argv[4], role);
  } else if (cmd === '-v' || cmd === '--version') {
    console.log(readPackageVersion());
  } else {
    const isHelp = cmd === '-h' || cmd === '--help' || cmd === 'help';
    const bold = (s: string) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[1m${s}\x1b[0m` : s);
    const cyan = (s: string) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[36m${s}\x1b[0m` : s);
    console.log(
      [
        `${bold(`Local Lite Server v${readPackageVersion()}`)}`,
        '',
        `${bold('Usage:')}`,
        '  npx local-lite-server [command] [options]',
        '  (Run with no arguments for interactive menu)',
        '',
        `${bold('Commands:')}`,
        `  ${cyan('init [dir] [--force]'.padEnd(38))} Scaffold a new project`,
        `  ${cyan('start'.padEnd(38))} Start the server & dashboard`,
        `  ${cyan('upgrade [--no-install]'.padEnd(38))} Upgrade package, pull infra updates & check health`,
        `  ${cyan('doctor'.padEnd(38))} Run read-only project & database health checks`,
        `  ${cyan('migrate [status|diff]'.padEnd(38))} Apply or inspect database migrations`,
        `  ${cyan('backup [create|list|restore <file>]'.padEnd(38))} Create, list, or restore JSON backups`,
        `  ${cyan('keys [list|create <name>|revoke <id>]'.padEnd(38))} Manage API keys from the terminal`,
        `  ${cyan('admin:reset <email> <password>'.padEnd(38))} Create or reset a super_admin account`,
        `  ${cyan('codegen [--out file]'.padEnd(38))} Generate typed client SDK`,
        `  ${cyan('install-skills [--dir p] [--global]'.padEnd(38))} Install agent skills`,
        `  ${cyan('build:cpanel [outDir]'.padEnd(38))} Build standalone cPanel bundle`,
        '',
        `${bold('Options:')}`,
        `  ${cyan('-v, --version'.padEnd(38))} Print version`,
        `  ${cyan('-h, --help'.padEnd(38))} Show this help message`,
      ].join('\n'),
    );
    process.exit(isHelp ? 0 : 1);
  }
}

if (!rawCmd) {
  if (process.stdin.isTTY && process.stdout.isTTY) {
    const picked = await selectAction();
    if (!picked) process.exit(0);
    await dispatch(picked.cmd, picked.sub, true);
  } else {
    await dispatch('help');
  }
} else {
  await dispatch(rawCmd, rawSub);
}
