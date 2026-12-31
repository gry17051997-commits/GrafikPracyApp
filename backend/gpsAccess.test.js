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
  const adapter=await fs.readFile(new URL('./tripProjectedHttp.js',import.meta.url),'utf8');
  const reads=await fs.readFile(new URL('./tripProjectedRead.js',import.meta.url),'utf8');
  assert.match(server,/mountProjectedTripReadHttp\(app,\{auth,rate:gpsReadLimit,slot:withTripHistorySlot,/);
  assert.match(adapter,/const base='\/api\/gps\/:vehicleId\/trips'/);
  assert.match(adapter,/app\.get\(base,noStore,auth,rate,wrap\(false\)\)/);
  assert.match(adapter,/Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate/);
  assert.match(reads,/const base=\{vehicleId:vehicle\.id,registration:vehicle\.registration,name:vehicle\.name,/);
  assert.match(reads,/body:\{\.\.\.base,trips,warehouseStops\}/);
});

test('GPS trip details return vehicle identity for response isolation', async()=>{
  const fs=await import('node:fs/promises');
  const server=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
  const adapter=await fs.readFile(new URL('./tripProjectedHttp.js',import.meta.url),'utf8');
  const reads=await fs.readFile(new URL('./tripProjectedRead.js',import.meta.url),'utf8');
  assert.match(server,/mountProjectedTripReadHttp\(app,\{auth,rate:gpsReadLimit,slot:withTripHistorySlot,/);
  assert.match(adapter,/app\.get\(base\+'\/:tripId',noStore,auth,rate,wrap\(true\)\)/);
  assert.match(reads,/body:\{\.\.\.base,trip\}/);
  assert.match(adapter,/return res\.json\(\{\.\.\.b,matchedSegments:matched\.matchedSegments,matched:matched\.matched\}\)/);
});

test('legacy employee sessions without a verified staff link cannot read fleet GPS',()=>{
  for(const personKey of [undefined,null,'','unknown']){
    assert.equal(canReadVehicleTelemetry({role:'employee',userId:'old',assignedUserId:'old',personKey}),false);
  }
});
