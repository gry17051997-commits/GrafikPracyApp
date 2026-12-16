import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('store delete route validates the collection against the server allowlist', async () => {
  const server = await readFile(new URL('./server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.delete('/api/store/:collection/:id'");
  const end = server.indexOf("\n});", start) + 4;
  assert.ok(start >= 0 && end > start);
  const route = server.slice(start, end);
  assert.match(route, /assertCollectionName\(req\.params\.collection\)/);
  assert.match(route, /catch\(e\)\{res\.status\(400\)\.json\(\{error:e\.message\}\);\}/);
});
