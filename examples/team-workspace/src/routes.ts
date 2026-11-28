import fs from 'node:fs';
import path from 'node:path';
import type { CustomRoutesFactory } from '../../../dist/index.js';

const routes: CustomRoutesFactory = () => ({
  '/app': {
    GET: async () => {
      const file = path.resolve(import.meta.dirname, '../public/index.html');
      return new Response(fs.readFileSync(file, 'utf8'), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  },
});

export default routes;
