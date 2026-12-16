import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('admin role and assignment endpoints enforce the backend authorization boundary', async () => {
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/app\.get\('\/api\/assignments',auth,admin,/);
  assert.match(server,/app\.post\('\/api\/assignments',auth,admin,/);
  assert.match(server,/app\.post\('\/api\/users',auth,admin,/);
  assert.match(server,/canCreateUserWithRole\(role\)/);
});

test('first admin bootstrap, managed user writes and admin removal share one advisory lock', async () => {
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  const registration=await readFile(new URL('./authRegistration.js',import.meta.url),'utf8');
  assert.ok(server.includes('pg_advisory_xact_lock($1)'));
  assert.ok(registration.includes('pg_advisory_xact_lock'));
  assert.ok(server.includes('async function createManagedUser'));
  assert.ok(server.includes('async function updateUserWithAdminGuard'));
  assert.ok(server.includes('async function disableUserWithAdminGuard'));
});

test('document store deletion enforces collection allowlist', async () => {
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  const start=server.indexOf("app.delete('/api/store/:collection/:id'");
  const end=server.indexOf('\n});',start)+4;
  assert.ok(start>=0&&end>start);
  assert.match(server.slice(start,end),/assertCollectionName\(req\.params\.collection\)/);
});

test('vehicle deletion reports missing and referenced vehicles safely', async () => {
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  const start=server.indexOf("app.delete('/api/vehicles/:id'");
  const end=server.indexOf('\n});',start)+4;
  assert.ok(start>=0&&end>start);
  const route=server.slice(start,end);
  assert.match(route,/RETURNING id/);
  assert.match(route,/VEHICLE_NOT_FOUND/);
  assert.match(route,/VEHICLE_IN_USE/);
});

test('GPS trip detail query has a bounded time window and point count', async () => {
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  const start=server.indexOf("app.get('/api/gps/:vehicleId/trips/:tripId'");
  const end=server.indexOf("app.get('/api/gps/:vehicleId/history'",start);
  const route=server.slice(start,end);
  assert.ok(route.includes('tripId.match(/^trip-(\\\\d+)$/)'));
  assert.ok(route.includes("INTERVAL '18 hours'"));
  assert.ok(route.includes('LIMIT 40000'));
  assert.ok(!route.includes('LIMIT 300000'));
});
