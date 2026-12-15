import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('assignment list and mutations are restricted to administrators at the API boundary', async () => {
  const server = await readFile(new URL('./server.js', import.meta.url), 'utf8');
  const readStart = server.indexOf("app.get('/api/assignments'");
  const readEnd = server.indexOf("\n});", readStart) + 4;
  assert.ok(readStart >= 0 && readEnd > readStart);
  assert.match(server.slice(readStart, readEnd), /app\.get\('\/api\/assignments',auth,admin,/);
  const writeStart = server.indexOf("app.post('/api/assignments'");
  const writeEnd = server.indexOf("\n});", writeStart) + 4;
  assert.ok(writeStart >= 0 && writeEnd > writeStart);
  assert.match(server.slice(writeStart, writeEnd), /app\.post\('\/api\/assignments',auth,admin,/);
});
