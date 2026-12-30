import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {TripReadUnavailable} from './tripReadDb.js';

test('legacy raw clear kept byte-for-byte, new individual routes are admin-authorized and use the reversible writer',async()=>{
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/app\.post\('\/api\/gps\/:vehicleId\/trips\/clear',auth,admin,clearGpsTripHistory\)/);
  assert.match(server,/app\.delete\('\/api\/gps\/:vehicleId\/trips',auth,admin,clearGpsTripHistory\)/);
  assert.match(server,/gpsHistoryClearRevision:'v1',gpsTripSuppressionMutation:true/);
  assert.match(server,/app\.post\('\/api\/gps\/:vehicleId\/trips\/:tripId\/suppress',auth,admin,suppressionWriteLimit/);
  assert.match(server,/app\.post\('\/api\/gps\/:vehicleId\/trip-suppressions\/:id\/restore',auth,admin,suppressionWriteLimit/);
  assert.match(server,/withSuppressionWrite\(pool,query=>suppressOne/);
  assert.match(server,/const readSuppressionVisibleRows=requested=>async query=>\(await readTripHistoryRows\(requested\.vehicleId,\{older:requested\.range==='older'\},query\)\)\.rows/);
  assert.match(server,/fetchProjection\(query,vehicle\.id,older\?'older':'recent',await getSuppressionGeneratorRevision\(\),r\.rows\)/);
  assert.match(server,/withSuppressionWrite\(pool,query=>restoreOne/);
  assert.match(server,/trips:trips\.filter\(trip=>!projection\.hidden\.has\(trip\.id\)\)/);
  assert.match(server,/if\(projection\.hidden\.has\(tripId\)\)return res\.status\(410\)/);
});
test('staging ledger migration has restrictive audit FKs and the account removal proof includes its exact inventory',async()=>{
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  const migration=await readFile(new URL('./migrations/224-trip-suppressions.sql',import.meta.url),'utf8');
  const inventory=await readFile(new URL('./employeeRemovalSchema.js',import.meta.url),'utf8');
  const removal=await readFile(new URL('./employeeRemoval.js',import.meta.url),'utf8');
  assert.match(server,/migrations\/224-trip-suppressions\.sql/);
  assert.match(migration,/CREATE TABLE IF NOT EXISTS gps_trip_suppressions/);
  assert.match(migration,/vehicle_id UUID NOT NULL REFERENCES vehicles\(id\) ON DELETE RESTRICT/);
  assert.match(migration,/created_by UUID NOT NULL REFERENCES users\(id\) ON DELETE RESTRICT/);
  assert.match(migration,/restored_by UUID REFERENCES users\(id\) ON DELETE RESTRICT/);
  assert.doesNotMatch(migration,/\bINSERT INTO\b|\bUPDATE\b|\bDELETE FROM\b/);
  assert.match(inventory,/gps_trip_suppressions:'id:u! vehicle_id:u! trip_anchor_id:l!/);
  for(const fk of ['gps_trip_suppressions:vehicle_id>vehicles:id:r','gps_trip_suppressions:created_by>users:id:r','gps_trip_suppressions:restored_by>users:id:r'])
    assert.ok(inventory.includes(fk));
  assert.match(removal,/LOCK TABLE documents,schedules,gps_trip_suppressions IN SHARE MODE/);
  assert.match(removal,/EXISTS \(SELECT 1 FROM gps_trip_suppressions WHERE created_by=\$1 OR restored_by=\$1/);
  assert.doesNotMatch(server,/INSERT INTO gps_trip_suppressions|UPDATE gps_trip_suppressions|DELETE FROM gps_trip_suppressions/);
});
