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

test('GPS trip detail uses the shared bounded snapshot and materializes only the selected route', async () => {
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  const read=await readFile(new URL('./tripProjectedRead.js',import.meta.url),'utf8');
  const http=await readFile(new URL('./tripProjectedHttp.js',import.meta.url),'utf8');
  assert.match(server,/mountProjectedTripReadHttp\(app,\{auth,rate:gpsReadLimit,slot:withTripHistorySlot/);
  assert.match(read,/readTripHistoryRows\(query,vehicle.id,\{older,tripAnchorId\}\)/);
  assert.match(read,/detailTripId,maxDetailPoints:MAX_DETAIL/);
  assert.match(read,/trip.pointsOmitted.*status:413/);
  assert.match(read,/const MAX_DETAIL=40000/);
  assert.match(read,/WITH history_window AS/);
  assert.match(read,/ORDER BY observed_at DESC,id DESC LIMIT 120000/);
  assert.match(http,/GPS_TRIP_DETAIL_TOO_LARGE/);
  assert.doesNotMatch(read,/LIMIT 300000/);
});
