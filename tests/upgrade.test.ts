import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runDoctor, runUpgrade } from '../src/upgrade.js';

describe('runUpgrade', () => {
  it('pulls missing template files, adds missing scripts, and flags broken files', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lls-upgrade-'));
    try {
      // Minimal existing project missing scripts, .env, node_modules, and with broken schema
      fs.writeFileSync(
        path.join(tmp, 'package.json'),
        JSON.stringify({ name: 'demo', type: 'module', scripts: { start: 'npx local-lite-server start' } }),
      );
      fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'src', 'schema.ts'), 'export default "not-an-object";\n');

      const res = await runUpgrade({ cwd: tmp, install: false });

      // Pulled missing infra template files without adding demo notes files or overwriting schema.ts
      expect(res.addedFiles).toContain('.env.example');
      expect(res.addedFiles).toContain('tsconfig.json');
      expect(res.addedFiles).not.toContain('src/commands/notes.ts');
      expect(fs.readFileSync(path.join(tmp, 'src', 'schema.ts'), 'utf8')).toContain('not-an-object');

      // Added missing package.json scripts
      expect(res.updatedFiles).toContain('package.json');
      const pkg = JSON.parse(fs.readFileSync(path.join(tmp, 'package.json'), 'utf8'));
      expect(pkg.scripts.upgrade).toBe('npx local-lite-server upgrade');

      // Flagged broken / missing items
      expect(res.issues.some((i) => i.includes('Missing .env'))).toBe(true);
      expect(res.issues.some((i) => i.includes('Missing node_modules/local-lite-server'))).toBe(true);
      expect(res.issues.some((i) => i.includes('Broken schema'))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('appends missing keys to .env without clearing existing keys', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lls-upgrade-env-'));
    try {
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'demo', type: 'module' }));
      fs.writeFileSync(
        path.join(tmp, '.env.example'),
        'SERVER_HOST=127.0.0.1\nMY_APP_CUSTOM_VAR=hello\n',
      );
      fs.writeFileSync(
        path.join(tmp, '.env'),
        'DB_DIALECT=sqlite\nDB_PATH=:memory:\nSERVER_API_KEY=my-secret-key\nCUSTOM_FLAG=keep-me\n',
      );
      const res = await runUpgrade({ cwd: tmp, install: false });
      expect(res.updatedFiles).toContain('.env');
      expect(res.updatedFiles).toContain('.env.example');
      const exampleText = fs.readFileSync(path.join(tmp, '.env.example'), 'utf8');
      expect(exampleText).toContain('MY_APP_CUSTOM_VAR=hello');
      expect(exampleText).toContain('SERVER_PORT=3000');
      const envText = fs.readFileSync(path.join(tmp, '.env'), 'utf8');
      expect(envText).toContain('SERVER_API_KEY=my-secret-key');
      expect(envText).toContain('CUSTOM_FLAG=keep-me');
      expect(envText).toContain('SERVER_HOST=127.0.0.1');
      expect(envText).toContain('SERVER_PORT=3000');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('runDoctor checks health without writing files', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lls-doctor-'));
    try {
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'doc', type: 'module' }));
      const res = await runDoctor({ cwd: tmp });
      expect(res.addedFiles).toEqual([]);
      expect(res.updatedFiles).toEqual([]);
      expect(fs.existsSync(path.join(tmp, '.env.example'))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
