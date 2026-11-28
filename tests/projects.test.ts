import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createMultiProjectHost,
  discoverProjectSlugs,
  mountProject,
  scaffoldProjectDir,
} from '../src/projects.js';

describe('Multi-project hosting', () => {
  let tmpDir = '';

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    tmpDir = '';
  });

  it('mounts isolated projects under projects/<slug>/, routes /p/:slug/* & X-Project, and creates projects dynamically', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lls-multi-'));
    const projectsDir = path.join(tmpDir, 'projects');

    scaffoldProjectDir(projectsDir, 'alpha', { apiKey: 'alpha-key' });
    scaffoldProjectDir(projectsDir, 'beta', { apiKey: 'beta-key' });

    // Give beta a distinct schema table to verify complete isolation
    fs.writeFileSync(
      path.join(projectsDir, 'beta/src/schema.ts'),
      `export default { leases: { id: 'string', unit: 'string', owner_id: 'string', created_at: 'number' } };\n`,
    );

    expect(discoverProjectSlugs(projectsDir)).toEqual(['alpha', 'beta']);

    const host = createMultiProjectHost({
      projectsDir,
      adminApiKey: 'host-master-key',
    });

    try {
      for (const slug of ['alpha', 'beta']) {
        host.register(await mountProject(slug, path.join(projectsDir, slug)));
      }

      // 1. Path prefix routing /p/alpha/* vs /p/beta/*
      const alphaSchema = await host.fetch(
        new Request('http://localhost/p/alpha/api/schema', {
          headers: { Authorization: 'Bearer alpha-key' },
        }),
      );
      expect(alphaSchema.status).toBe(200);
      expect(Object.keys(((await alphaSchema.json()) as any).tables)).toEqual(['items']);

      const betaSchema = await host.fetch(
        new Request('http://localhost/p/beta/api/schema', {
          headers: { Authorization: 'Bearer beta-key' },
        }),
      );
      expect(betaSchema.status).toBe(200);
      expect(Object.keys(((await betaSchema.json()) as any).tables)).toEqual(['leases']);

      // Alpha key is rejected on Beta
      const crossKey = await host.fetch(
        new Request('http://localhost/p/beta/api/schema', {
          headers: { Authorization: 'Bearer alpha-key' },
        }),
      );
      expect(crossKey.status).toBe(401);

      // 2. X-Project header routing
      const headerWrite = await host.fetch(
        new Request('http://localhost/sync', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer beta-key',
            'X-Project': 'beta',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            operations: [
              {
                id: 'op1',
                tableName: 'leases',
                rowId: 'l1',
                operation: 'UPDATE',
                payload: { unit: '4B', owner_id: 'admin', created_at: Date.now() },
              },
            ],
          }),
        }),
      );
      expect(headerWrite.status).toBe(200);

      // 3. Unknown project returns 404
      const missing = await host.fetch(
        new Request('http://localhost/p/nope/health'),
      );
      expect(missing.status).toBe(404);

      // 4. /api/projects list + dynamic project creation
      const unauth = await host.fetch(new Request('http://localhost/api/projects'));
      expect(unauth.status).toBe(401);

      const listRes = await host.fetch(
        new Request('http://localhost/api/projects', {
          headers: { Authorization: 'Bearer host-master-key' },
        }),
      );
      expect(listRes.status).toBe(200);
      expect(((await listRes.json()) as any).projects).toHaveLength(2);

      const createRes = await host.fetch(
        new Request('http://localhost/api/projects', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer host-master-key',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ slug: 'gamma', dialect: 'sqlite' }),
        }),
      );
      expect(createRes.status).toBe(200);

      const gammaHealth = await host.fetch(
        new Request('http://localhost/p/gamma/health'),
      );
      expect(gammaHealth.status).toBe(200);
    } finally {
      await host.closeAll();
    }
  });
});
