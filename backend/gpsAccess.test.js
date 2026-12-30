import test from 'node:test';
import assert from 'node:assert/strict';
import {canReadVehicleTelemetry} from './gpsAccess.js';

test('admin can read fleet telemetry',()=>{
  assert.equal(canReadVehicleTelemetry({role:'admin',userId:'admin-1'}),true);
});

test('employee retains current fleet dashboard access',()=>{
  assert.equal(canReadVehicleTelemetry({role:'employee',userId:'employee-1',personKey:'P'}),true);
});

test('locator can read only their assigned vehicle',()=>{
  assert.equal(canReadVehicleTelemetry({role:'locator',userId:'driver-1',assignedUserId:'driver-1'}),true);
  assert.equal(canReadVehicleTelemetry({role:'locator',userId:'driver-1',assignedUserId:'driver-2'}),false);
  assert.equal(canReadVehicleTelemetry({role:'locator',userId:'driver-1',assignedUserId:null}),false);
});

test('unknown and guest roles are denied',()=>{
  assert.equal(canReadVehicleTelemetry({role:'guest',userId:'guest-1'}),false);
  assert.equal(canReadVehicleTelemetry({role:'unknown',userId:'user-1'}),false);
});

test('stale GPS observations cannot replace the current vehicle position', async()=>{
  const fs=await import('node:fs/promises');
  const server=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/WHERE gps_current\.observed_at < EXCLUDED\.observed_at/);
  assert.match(server,/currentUpdated:Number\(currentResult\.rowCount\)>0/);
});


test('3GF vehicle list is scoped to active locator assignments', async()=>{
  const fs=await import('node:fs/promises');
  const server=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/req\.user\.role==='locator'[\s\S]{0,700}EXISTS \(SELECT 1 FROM assignments a WHERE a\.vehicle_id=v\.id AND a\.user_id=\$1 AND a\.active=true\)/);
  assert.match(server,/Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate/);
});

test('GPS trip list returns verified vehicle identity expected by 3GF', async()=>{
  const fs=await import('node:fs/promises');
  const server=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/res\.json\(\{vehicleId:vehicle\.id,registration:vehicle\.registration,name:vehicle\.name,trips:trips\.filter\(trip=>!projection\.hidden\.has\(trip\.id\)\),warehouseStops,suppressionReviewRequired:projection\.reviewRequired,suppressionRevision:projection\.revision,/);
  assert.match(server,/app\.get\('\/api\/gps\/:vehicleId\/trips',auth,gpsReadLimit,withTripHistorySlot/);
  const list=server.slice(server.indexOf("app.get('/api/gps/:vehicleId/trips',"),server.indexOf('const clearGpsTripHistory='));
  assert.match(list,/Cache-Control/);
  assert.ok(list.indexOf('canReadGpsVehicle(req.user,vehicle.id,query)')>=0&&list.indexOf('canReadGpsVehicle(req.user,vehicle.id,query)')<list.indexOf('fetchProjection(query,vehicle.id'));
  assert.match(list,/GPS_VEHICLE_FORBIDDEN/);
});

test('GPS trip details return vehicle identity for response isolation', async()=>{
  const fs=await import('node:fs/promises');
  const server=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/res\.json\(\{vehicleId:vehicle\.id,registration:vehicle\.registration,name:vehicle\.name,trip,suppressionRevision:projection\.revision\}\)/);
  assert.match(server,/return res\.json\(\{vehicleId:vehicle\.id,registration:vehicle\.registration,name:vehicle\.name,trip,suppressionRevision:projection\.revision,matchedSegments:/);
  const detail=server.slice(server.indexOf("app.get('/api/gps/:vehicleId/trips/:tripId',"),server.indexOf("app.get('/api/gps/:vehicleId/history',"));
  assert.match(detail,/app\.get\('\/api\/gps\/:vehicleId\/trips\/:tripId',auth,gpsReadLimit,withTripHistorySlot/);
  assert.ok(detail.indexOf('canReadGpsVehicle(req.user,vehicle.id,query)')>=0&&detail.indexOf('canReadGpsVehicle(req.user,vehicle.id,query)')<detail.indexOf('fetchProjection(query,vehicle.id'));
  assert.match(detail,/GPS_VEHICLE_FORBIDDEN/);
});

test('legacy employee sessions without a verified staff link cannot read fleet GPS',()=>{
  for(const personKey of [undefined,null,'','unknown']){
    assert.equal(canReadVehicleTelemetry({role:'employee',userId:'old',assignedUserId:'old',personKey}),false);
  }
});
