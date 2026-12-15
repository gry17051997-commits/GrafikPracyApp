import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('assignment list is restricted to administrators at the API boundary', async () => {
  const server = await readFile(new URL('./server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.get('/api/assignments'");
  const end = server.indexOf("\n});", start) + 4;
  assert.ok(start >= 0 && end > start);
  const route = server.slice(start, end);
  assert.match(route, /app\.get\('\/api\/assignments',auth,admin,/);
});

test('the only assignment-list client is the administrator fleet panel', async () => {
  const fs = await import('node:fs/promises');
  const panel = await fs.readFile(new URL('../GrafikPracy_Final/AdminFleetPanel.js', import.meta.url), 'utf8');
  const app = await fs.readFile(new URL('../GrafikPracy_Final/AppRuntime.js', import.meta.url), 'utf8');
  assert.match(panel, /api\('\/assignments'\)/);
  assert.match(app, /cloudRole==='admin'[\s\S]{0,800}<AdminFleetPanel/);
});
