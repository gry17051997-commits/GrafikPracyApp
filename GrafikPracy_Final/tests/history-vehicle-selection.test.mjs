import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveHistoryVehicles, fleetFailureState} from '../historyVehicleSelection.mjs';
const vehicle=(id,registration,latitude=null,longitude=null,observed_at=null)=>({id,registration,latitude,longitude,observed_at});
const a=vehicle('a','ABC'),b=vehicle('b','DEF',10,10,'2026-01-01T10:00:00Z');
test('history uses authorized requested vehicle even without current coordinates',()=>{
 const result=resolveHistoryVehicles([a,b],'ABC');
 assert.equal(result.historyVehicle.id,'a'); assert.equal(result.location.id,'b');
 assert.equal(resolveHistoryVehicles([a],'ABC').location,null); assert.deepEqual(result.fleet.map(x=>x.id),['b']);
});
test('history selection stays stable independent of last GPS and row order',()=>{
 assert.equal(resolveHistoryVehicles([a,b],'','b').historyVehicle.id,'b');
 assert.equal(resolveHistoryVehicles([b,a],'','a').historyVehicle.id,'a');
 assert.equal(resolveHistoryVehicles([b],'','a').historyVehicle.id,'b');
});
test('valid empty list is distinct from malformed response and retained stale access',()=>{
 assert.equal(resolveHistoryVehicles([],'','a').historyVehicle,null);
 assert.throws(()=>resolveHistoryVehicles({vehicles:[]},''),/FLEET_INVALID_RESPONSE/);
 assert.throws(()=>resolveHistoryVehicles([{}],''),/FLEET_INVALID_RESPONSE/);
 for(const status of [401,403])assert.equal(fleetFailureState({status}).clear,true);
 for(const status of [429,500])assert.equal(fleetFailureState({status}).clear,false);
});
test('null, blank, nonfinite and out-of-range positions do not become map markers',()=>{
 const result=resolveHistoryVehicles([a,vehicle('c','C','',10),vehicle('d','D',Infinity,10),vehicle('e','E',100,10),b],'ABC');
 assert.deepEqual(result.fleet.map(x=>x.id),['b']); assert.equal(result.historyVehicle.id,'a');
});

test('dashboard labels fallback vehicle explicitly and suppresses unrelated report suggestions',async()=>{
 const {readFileSync}=await import('node:fs');
 const dashboard=readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
 assert.match(dashboard,/const fallbackPosition=/);
 assert.match(dashboard,/if\(location&&!stale&&!fallbackPosition\)/);
 assert.match(dashboard,/Brak pozycji GPS wybranego pojazdu/);
 assert.match(dashboard,/POZYCJA POJAZDU:/);
});

test('fleet retry is visibly busy while the bounded read is running',async()=>{
 const {readFileSync}=await import('node:fs');
 const dashboard=readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
 const client=readFileSync(new URL('../apiClient.js',import.meta.url),'utf8');
 assert.match(dashboard,/inFlight=true;setFleetLoading\(true\)/);
 assert.match(dashboard,/finally\{inFlight=false;if\(active\)setFleetLoading\(false\)/);
 assert.match(dashboard,/disabled=\{fleetLoading\}/);
 assert.match(dashboard,/POBIERANIE POJAZDÓW…/);
 assert.match(client,/api\('\/gps\/vehicles',\{timeoutMs:20000\}\)/);
});
