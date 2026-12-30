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

test('manual history choice stays separate from live automatic target and includes no-fix vehicles',async()=>{
 const {updateHistorySelection,chooseHistoryVehicle}=await import('../historyVehicleSelection.mjs');
 const c=vehicle('c','GHI',11,11,'2026-01-01T11:00:00Z');
 const result=resolveHistoryVehicles([a,b,c],'DEF');
 assert.deepEqual(result.authorized.map(x=>x.id),['a','b','c']);
 let state=updateHistorySelection({},result);
 assert.equal(state.historyVehicle.id,'b');
 state=chooseHistoryVehicle(state,'a');
 assert.equal(state.historyVehicle.id,'a');
 assert.equal(result.location.id,'b');
 const poll=resolveHistoryVehicles([c,b,a],'DEF','b');
 state=updateHistorySelection(state,poll);
 assert.equal(state.historyVehicle.id,'a');
 assert.equal(poll.location.id,'b');
 assert.equal(state.manualVehicleId,'a');
});

test('removed or denied vehicles drop manual choice; stale or foreign selection cannot revive it',async()=>{
 const {updateHistorySelection,chooseHistoryVehicle}=await import('../historyVehicleSelection.mjs');
 let state=updateHistorySelection({},resolveHistoryVehicles([a,b],'DEF'));
 state=chooseHistoryVehicle(state,'a');
 state=updateHistorySelection(state,resolveHistoryVehicles([b],'DEF'));
 assert.equal(state.historyVehicle.id,'b');assert.equal(state.manualVehicleId,'');
 assert.equal(chooseHistoryVehicle(state,'a'),state);
 state=updateHistorySelection(state,resolveHistoryVehicles([],'DEF'));
 assert.equal(state.historyVehicle,null);assert.deepEqual(state.authorized,[]);
 state=updateHistorySelection(state,resolveHistoryVehicles([a,b],'DEF'));
 assert.equal(state.historyVehicle.id,'b');
});

test('rapid A→B→A advances mount revision even when updates are batched',async()=>{
 const {updateHistorySelection,chooseHistoryVehicle}=await import('../historyVehicleSelection.mjs');
 let state=updateHistorySelection({},resolveHistoryVehicles([a,b],'ABC'));
 const first=state.revision;
 state=chooseHistoryVehicle(state,'b');
 state=chooseHistoryVehicle(state,'a');
 assert.equal(state.historyVehicle.id,'a');assert.equal(state.revision,first+2);
 assert.equal(chooseHistoryVehicle(state,'invalid'),state);
 assert.equal(chooseHistoryVehicle(state,'a').revision,state.revision);
});

test('malformed or ambiguous fleet cannot authorize selection and clears context',()=>{
 for(const rows of [
  [{vehicle_id:'A',id:'B',registration:'FIX-A'}],
  [{vehicle_id:'A',registration:'FIX-A'},{id:'A',registration:'FIX-B'}],
  [{id:' '}],[{id:{unexpected:true}}],[{vehicle_id:'',id:'A'}]
 ])assert.throws(()=>resolveHistoryVehicles(rows,''),/FLEET_INVALID_RESPONSE/);
 assert.equal(resolveHistoryVehicles([{vehicle_id:'A',id:'A'}],'').historyVehicle.id,'A');
 const invalid=fleetFailureState(new Error('FLEET_INVALID_RESPONSE'));
 assert.equal(invalid.clear,true);
 assert.match(invalid.message,/Nieprawidłowa/);
 assert.equal(fleetFailureState({status:503}).clear,false);
});

test('selector exposes pressed state on web and native selected state',async()=>{
 const {readFileSync}=await import('node:fs');
 const dashboard=readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
 assert.match(dashboard,/accessibilityState=\{\{selected\}\} aria-pressed=\{Platform\.OS==='web'\?selected:undefined\}/);
});

test('live dashboard forwards the current authorized actor to the sole mounted history panel',async()=>{
 const {readFileSync}=await import('node:fs');
 const dashboard=readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
 assert.match(dashboard,/if\(!user\?\.uid\|\|user\.disabled\)return/);
 assert.match(dashboard,/LiveLocationDashboardSession key=\{JSON\.stringify\(\[user\.uid,user\.role,user\.personKey\]\)\}/);
 assert.equal((dashboard.match(/<TripHistoryPanel\b/g)||[]).length,1);
 assert.match(dashboard,/<TripHistoryPanel key=\{JSON\.stringify\(\[String\(historyVehicleId\),revision\]\)\} vehicleId=\{historyVehicleId\} cloudUser=\{cloudUser\} unresolvedMutationRef=\{unresolvedMutationRef\}/);
 assert.match(dashboard,/const unresolvedMutationRef=useRef\(new Map\(\)\)/);
});
