import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {activityClock,captureActivityEvidence} from '../tripActivityStatus.mjs';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const source=read('apiClient.js');
const begin=source.indexOf('function assertHistoryVehicle(');
const listStart=source.indexOf('export async function apiGetGpsTrips(');
const detailStart=source.indexOf('export async function apiGetGpsTrip(');
const next=source.indexOf('\n',detailStart);
const client=source.slice(begin<0?listStart:begin,next).replace(/^export /gm,'');
const createClient=api=>new Function('api',client+'; return {apiGetGpsTrips,apiGetGpsTrip};')(api);
const trip={vehicleId:'A',id:'trip-1',points:[{id:'p1'}]};
const list={vehicleId:'A',trips:[trip]};
const detail={vehicleId:'A',trip,matched:false};
for(const [name,value] of [
 ['wrong envelope',{...list,vehicleId:'B'}],
 ['wrong row',{...list,trips:[{...trip,vehicleId:'B'}]}],
 ['missing rows',{vehicleId:'A'}],
 ['null rows',{vehicleId:'A',trips:null}]
])test('list rejects '+name,async()=>{
 const api=createClient(async()=>value);
 await assert.rejects(api.apiGetGpsTrips('A'),/HISTORY_/);
});
test('list accepts valid rows and empty array; archive query preserved',async()=>{
 const urls=[];const api=createClient(async path=>{urls.push(path);return path.includes('older')?list:{vehicleId:'A',trips:[]};});
 assert.deepEqual(await api.apiGetGpsTrips('A'),[]);
 assert.deepEqual(await api.apiGetGpsTrips('A',{range:'older'}),[trip]);
 assert.ok(urls[1].endsWith('?range=older'));
});
for(const [name,value] of [
 ['wrong envelope',{...detail,vehicleId:'B'}],
 ['wrong inner vehicle',{...detail,trip:{...trip,vehicleId:'B'}}],
 ['wrong trip id',{...detail,trip:{...trip,id:'trip-2'}}],
 ['missing trip',{vehicleId:'A'}]
])for(const matched of [false,true])test('detail rejects '+name+' matched='+matched,async()=>{
 const api=createClient(async()=>value);
 await assert.rejects(api.apiGetGpsTrip('A','trip-1',{matched}),/HISTORY_/);
});
test('valid detail preserves matched and unwrapped shapes',async()=>{
 const api=createClient(async()=>detail);
 assert.deepEqual(await api.apiGetGpsTrip('A','trip-1',{matched:true}),detail);
 assert.deepEqual(await api.apiGetGpsTrip('A','trip-1'),trip);
});

const panel=read('TripHistoryPanel.js');
const first=panel.indexOf('  const [tripRows')>=0?panel.indexOf('  const [tripRows'):panel.indexOf('  const [trips');
const body=panel.slice(first,panel.indexOf('  const openedInitialTrip'))+panel.slice(panel.indexOf('  const savePointEdit='),panel.indexOf('  const historyStats'));
const compile=new Function('hooks',`
 const {useRef,useState,useEffect,apiGetGpsTrips,apiGetGpsTrip,apiPatchGpsPoint,setInterval,clearInterval,activityClock,captureActivityEvidence}=hooks;
 const validTripStops=x=>x||[],getTripWarehouseRoute=()=>({}),warehouseGeo={};
 return vehicleId=>{
 ${body}
 return {trips,selected,loading,refreshing,error,historyError,hasHistory,refreshTrips,openTrip,setHistoryRange,setEditPoint,savePointEdit};
 };`);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function boot(){
 const cells=[],gets=[],details=[],patches=[];
 let i=0,timer;
 const app=compile({
  activityClock,captureActivityEvidence,
  useState(x){const k=i++;if(!(k in cells))cells[k]=x;return [cells[k],v=>cells[k]=v]},
  useRef(x){return cells[i++]??={current:x}},
  useEffect(f,deps){const k=i++,prev=cells[k];if(JSON.stringify(prev?.deps)!==JSON.stringify(deps)){prev?.cleanup?.();cells[k]={deps,cleanup:f()}}},setInterval(fn){timer=fn;return 0;},clearInterval:()=>{},
  apiGetGpsTrips:(vehicleId,options)=>new Promise((resolve,reject)=>gets.push({vehicleId,options,resolve,reject})),
  apiGetGpsTrip:(vehicleId,id,options)=>new Promise((resolve,reject)=>details.push({vehicleId,id,options,resolve,reject})),
  apiPatchGpsPoint:(vehicleId,id,payload)=>new Promise((resolve,reject)=>patches.push({vehicleId,id,payload,resolve,reject}))
 });
 const render=(v='A')=>{i=0;return app(v);};
 render();gets.shift().resolve([trip]);await tick();
 return {render,gets,details,patches,timer:()=>timer()};
}
test('manual refresh keeps older range and late old context never updates list',async()=>{
 const {render,gets}=await boot();render().setHistoryRange('older');render();
 gets.shift().resolve([trip]);await tick();
 const operation=render().refreshTrips();assert.equal(gets[0].options?.range,'older');
 render('B');gets.pop().resolve([{vehicleId:'B',id:'trip-2'}]);await tick();
 gets.shift().resolve([trip]);await operation;assert.equal(render('B').trips[0].vehicleId,'B');
});
test('wrong detail does not open a modal',async()=>{
 const {render,details}=await boot();
 const op=render().openTrip(trip);details.shift().resolve({...detail,trip:{...trip,vehicleId:'B'}});await op;
 assert.equal(render().selected,null);assert.ok(render().error);
});
test('late detail from previous vehicle never opens modal',async()=>{
 const {render,details,gets}=await boot();const op=render().openTrip(trip);render('B');gets.shift().resolve([]);await tick();
 details.shift().resolve(detail);await op;assert.equal(render('B').selected,null);assert.equal(render('B').loading,false);
});
test('auth denial on refresh removes previously visible history',async()=>{
 const {render,gets}=await boot();const op=render().refreshTrips();gets.shift().reject({status:403,message:'FORBIDDEN'});await op;assert.deepEqual(render().trips,[]);
});

test('foreign row in a valid list clears data and reports invalid history',async()=>{
 const {render,gets}=await boot();const op=render().refreshTrips();gets.shift().resolve([{...trip,vehicleId:'B'}]);await op;
 assert.deepEqual(render().trips,[]);assert.equal(render().hasHistory,false);assert.equal(render().historyError,'HISTORY_VEHICLE_MISMATCH');
});
test('transient failure retains only valid same-context list as stale',async()=>{
 const {render,gets}=await boot();const op=render().refreshTrips();gets.shift().reject({status:503,message:'API_ERROR'});await op;
 assert.deepEqual(render().trips,[trip]);assert.equal(render().hasHistory,true);assert.equal(render().historyError,'API_ERROR');
});
test('pending valid detail cannot revive history after list denial',async()=>{
 const {render,gets,details}=await boot();const op=render().openTrip(trip);const refresh=render().refreshTrips();
 gets.shift().reject({status:403});await refresh;details.shift().resolve(detail);await op;
 assert.equal(render().selected,null);assert.deepEqual(render().trips,[]);
});
test('edit is blocked if stale point is not in the authorized detail',async()=>{
 const {render,patches,details}=await boot();const op=render().openTrip(trip);details.shift().resolve(detail);await op;
 render().setEditPoint({id:'foreign',latitude:'0',longitude:'0',speedKmh:'',accuracy:''});
 await render().savePointEdit();assert.equal(patches.length,0);
});
test('late point edit acknowledgement does not reload another vehicle',async()=>{
 const {render,patches,details,gets}=await boot();const op=render().openTrip(trip);details.shift().resolve(detail);await op;
 render().setEditPoint({id:'p1',latitude:'0',longitude:'0',speedKmh:'',accuracy:''});
 const edit=render().savePointEdit();assert.equal(patches.length,1);assert.equal(patches[0].vehicleId,'A');
 render('B');gets.shift().resolve([]);await tick();patches.shift().resolve({ok:true});await edit;
 assert.equal(details.length,0);assert.equal(render('B').selected,null);assert.deepEqual(render('B').trips,[]);
});

for(const status of [401,403]){
 test('detail '+status+' invalidates pending list and manual spinner',async()=>{
  const {render,gets,details}=await boot();
  const refresh=render().refreshTrips(),old=gets.shift();
  const open=render().openTrip(trip);details.shift().reject({status});await open;
  assert.deepEqual(render().trips,[]);
  old.resolve([trip]);await refresh;
  assert.deepEqual(render().trips,[]);assert.equal(render().hasHistory,false);
  assert.equal(render().refreshing,false);assert.equal(render().loading,false);
  assert.ok(render().historyError);
 });
 test('fresh authorized list can recover after detail '+status+' before old GET settles',async()=>{
  const {render,gets,details}=await boot();
  const refresh=render().refreshTrips(),old=gets.shift();
  const open=render().openTrip(trip);details.shift().reject({status});await open;
  assert.equal(render().refreshing,false);
  const retry=render().refreshTrips();assert.equal(gets.length,1);
  const fresh=gets.shift();assert.equal(render().refreshing,true);
  old.resolve([trip]);await refresh;
  assert.deepEqual(render().trips,[]);assert.equal(render().refreshing,true);
  const newTrip={...trip,id:'new'};
  fresh.resolve([newTrip]);await retry;
  assert.deepEqual(render().trips,[newTrip]);assert.equal(render().historyError,'');
  assert.equal(render().refreshing,false);
 });
 test('list '+status+' invalidates pending detail and permits timer recovery',async()=>{
  const {render,gets,details,timer}=await boot();
  const open=render().openTrip(trip),pending=details.shift();
  const refresh=render().refreshTrips();gets.shift().reject({status});await refresh;
  assert.equal(render().loading,false);
  const recovery=timer();assert.equal(gets.length,1);
  gets.shift().resolve([trip]);await recovery;
  pending.resolve(detail);await open;
  assert.equal(render().selected,null);assert.deepEqual(render().trips,[trip]);
  assert.equal(render().historyError,'');
 });
 test('point edit '+status+' invalidates pending list',async()=>{
  const {render,gets,details,patches}=await boot();
  const open=render().openTrip(trip);details.shift().resolve(detail);await open;
  render().setEditPoint({id:'p1',latitude:'0',longitude:'0',speedKmh:'',accuracy:''});
  const refresh=render().refreshTrips(),old=gets.shift();
  const edit=render().savePointEdit();patches.shift().reject({status});await edit;
  old.resolve([trip]);await refresh;
  assert.deepEqual(render().trips,[]);assert.equal(render().selected,null);
 });
 test('late detail '+status+' from old range or vehicle cannot revoke fresh context',async()=>{
  const {render,gets,details}=await boot();
  const open=render().openTrip(trip),old=details.shift();
  render().setHistoryRange('older');render('B');
  const newTrip={vehicleId:'B',id:'B-trip'};
  gets.shift().resolve([newTrip]);await tick();
  old.reject({status});await open;
  assert.deepEqual(render('B').trips,[newTrip]);assert.equal(render('B').historyError,'');
 });
}
test('superseded detail denial still invalidates the authorized context',async()=>{
 const {render,gets,details}=await boot();
 const first=render().openTrip(trip),old=details.shift();
 const second=render().openTrip(trip),current=details.shift();
 old.reject({status:403});await first;
 current.resolve(detail);await second;
 assert.equal(render().selected,null);assert.deepEqual(render().trips,[]);
});
test('stale denied epoch cannot overwrite a newly authorized result',async()=>{
 const {render,gets,details,timer}=await boot();
 const first=render().refreshTrips(),old=gets.shift();
 const open=render().openTrip(trip);details.shift().reject({status:403});await open;
 const recovery=timer();assert.equal(gets.length,1);
 gets.shift().resolve([trip]);await recovery;
 old.reject({status:401});await first;
 assert.deepEqual(render().trips,[trip]);assert.equal(render().historyError,'');
});

test('manual refresh during automatic polling is coalesced into one fresh request',async()=>{
 const {render,gets,timer}=await boot();
 const automatic=timer(),old=gets.shift();
 const manual=render().refreshTrips();
 assert.equal(render().refreshing,true);
 const repeated=render().refreshTrips();assert.equal(gets.length,0);
 old.resolve([trip]);await automatic;await tick();
 assert.equal(gets.length,1);const next={...trip,id:'updated'};
 gets.shift().resolve([next]);await Promise.all([manual,repeated]);
 assert.equal(render().refreshing,false);assert.equal(render().trips[0].id,'updated');
});

test('manual queued refresh starts after transient failure, then recovers',async()=>{
 const {render,gets,timer}=await boot();
 const automatic=timer(),pending=gets.shift();
 const manual=render().refreshTrips();assert.equal(render().refreshing,true);
 pending.reject(new Error('Przekroczono czas pobierania danych GPS.'));await automatic;await tick();
 assert.equal(gets.length,1);gets.shift().resolve([trip]);await manual;
 assert.equal(render().historyError,'');assert.equal(render().refreshing,false);
});

const apiBody=source.slice(source.indexOf('async function token()'),source.indexOf('export async function apiLogin(')).replace(/^export /gm,'');
const createRealApi=fetch=>new Function('fetch','AsyncStorage','API_BASE_URL','API_TOKEN_KEY',apiBody+'; return api;')(fetch,{getItem:async()=>null},'https://fixture.invalid/api','fixture');
test('optional read deadline settles a hung fetch and aborts it',async()=>{
 let signal;const api=createRealApi(async(_,options)=>{signal=options.signal;return new Promise(()=>{});});
 const settled=await Promise.race([api('/gps/vehicles',{timeoutMs:10}).then(()=>({valid:false}),error=>({code:error.code})),new Promise(resolve=>setTimeout(()=>resolve({hung:true}),150))]);
 assert.equal(settled.code,'GPS_READ_TIMEOUT');assert.equal(signal.aborted,true);
});
test('read deadline also bounds a stalled JSON body and preserves normal GET success',async()=>{
 let signal;const api=createRealApi(async(_,options)=>{signal=options.signal;return {ok:true,json:()=>new Promise(()=>{})};});
 const settled=await Promise.race([api('/gps/vehicles',{timeoutMs:10}).then(()=>({valid:false}),error=>({code:error.code})),new Promise(resolve=>setTimeout(()=>resolve({hung:true}),150))]);
 assert.equal(settled.code,'GPS_READ_TIMEOUT');assert.equal(signal.aborted,true);
 const normal=createRealApi(async()=>({ok:true,json:async()=>({vehicles:[]})}));
 assert.deepEqual(await normal('/gps/vehicles',{timeoutMs:100}),{vehicles:[]});
});

test('actual fleet client and resolver clear malformed HTTP 200 envelope without changing transport status',async()=>{
 const {resolveHistoryVehicles,fleetFailureState}=await import('../historyVehicleSelection.mjs');
 const fleetCode=source.slice(source.indexOf('export async function apiGetGps()'),source.indexOf('export async function apiGetMatchedHistory(')).replace(/^export /gm,'');
 const createFleet=fetch=>new Function('api',fleetCode+';return apiGetGps;')(createRealApi(fetch));
 for(const response of [
  {ok:true,json:async()=>null},
  {ok:true,json:async()=>({vehicles:null})},
  {ok:true,json:async()=>({vehicles:{}})},
  {ok:true,json:async()=>({})},
  {ok:true,json:async()=>{throw new SyntaxError('invalid JSON')}}
 ])await assert.rejects(async()=>{
  const rows=await createFleet(async()=>response)();
  return resolveHistoryVehicles(rows,'');
 },error=>error.message==='FLEET_INVALID_RESPONSE'&&fleetFailureState(error).clear);
 assert.deepEqual(await createFleet(async()=>({ok:true,json:async()=>({vehicles:{}})}))(),{});
 assert.equal(await createFleet(async()=>({ok:true,json:async()=>({vehicles:null})}))(),null);
 assert.deepEqual(await createFleet(async()=>({ok:true,json:async()=>({vehicles:[]})}))(),[]);
 for(const status of [401,403,503])await assert.rejects(createFleet(async()=>({ok:false,status,json:async()=>({error:'FIXTURE'})}))(),error=>error.status===status&&fleetFailureState(error).clear===(status!==503));
});

test('activity status label expires stale cached evidence and stays neutral on malformed or legacy payload',async()=>{
 const {captureActivityEvidence,activityStatusLabel}=await import('../tripActivityStatus.mjs');
 const observed=Date.parse('2030-01-01T10:00:00Z');
 const row={...trip,completed:false,endedAt:new Date(observed).toISOString(),activityStatus:'recent_open',activityAsOf:observed+1000,activityExpiresAt:observed+180000};
 const start={wall:observed+900,mono:1000};
 const stamped=captureActivityEvidence(row,start);
 assert.match(activityStatusLabel(stamped,{wall:observed+1200,mono:1300}),/Aktualne dane GPS/);
 assert.doesNotMatch(activityStatusLabel(stamped,{wall:observed+180000,mono:181000}),/Aktualne dane GPS/);
 assert.doesNotMatch(activityStatusLabel(stamped,{wall:observed+1200,mono:181000}),/Aktualne dane GPS/);
 assert.doesNotMatch(activityStatusLabel(stamped,{wall:observed+800,mono:1300}),/Aktualne dane GPS/);
 for(const malformed of [{...row,activityExpiresAt:row.activityExpiresAt+1},{...row,activityAsOf:observed-1},{...row,activityAsOf:undefined},{...row,activityStatus:undefined},{...row,completed:true},{...row,endedAt:'invalid'}]){
  assert.doesNotMatch(activityStatusLabel(captureActivityEvidence(malformed,start),{wall:observed+1200,mono:1300}),/Aktualne dane GPS/);
 }
 assert.doesNotMatch(activityStatusLabel(captureActivityEvidence(row,{wall:observed-600000,mono:1000}),{wall:observed-599000,mono:2000}),/Aktualne dane GPS/);
 assert.doesNotMatch(activityStatusLabel(captureActivityEvidence({...row,_activityEvidence:start},null),{wall:observed+1200,mono:1300}),/Aktualne dane GPS/);
 assert.match(activityStatusLabel({completed:false}),/niepotwierdzony/);
 assert.match(activityStatusLabel({completed:true,activityStatus:'completed'}),/Zakończona/);
 assert.doesNotMatch(activityStatusLabel({completed:false,activityStatus:'completed'}),/Zakończona/);
});

test('detail may never claim recent activity beyond independent current list evidence',async()=>{
 const {captureActivityEvidence,activityStatusLabel}=await import('../tripActivityStatus.mjs');
 const observed=Date.parse('2030-01-01T10:00:00Z');
 const row={...trip,completed:false,endedAt:new Date(observed).toISOString(),activityStatus:'recent_open',activityAsOf:observed,activityExpiresAt:observed+180000};
 const detail=captureActivityEvidence(row,{wall:observed+1000,mono:1000});
 const now={wall:observed+1200,mono:1200};
 const malformed={...row,activityExpiresAt:observed+180001};
 const expired=captureActivityEvidence({...row,activityAsOf:observed+179900},{wall:observed+1000,mono:1000});
 for(const listTrip of [null,malformed,expired,{...row,completed:true},row]){
  assert.doesNotMatch(activityStatusLabel(detail,now,true,listTrip),/Aktualne dane GPS/);
 }
 assert.match(activityStatusLabel(detail,now,true,detail),/Aktualne dane GPS/);
});

test('detail completed label is neutral if refreshed current list disagrees or is unavailable',async()=>{
 const {activityStatusLabel}=await import('../tripActivityStatus.mjs');
 const completed={...trip,completed:true,activityStatus:'completed'};
 const now={wall:Date.now(),mono:0};
 assert.match(activityStatusLabel(completed,now),/Zakończona/);
 assert.match(activityStatusLabel(completed,now,true,completed),/Zakończona/);
 for(const listTrip of [null,{...trip,completed:false,activityStatus:'recent_open'},{...trip,completed:true},{...trip,completed:false,activityStatus:'completed'},{...completed,vehicleId:'B'}]){
  assert.doesNotMatch(activityStatusLabel(completed,now,true,listTrip),/Zakończona/);
 }
});

test('legacy completed boolean with explicit unconfirmed activity stays neutral on list and detail',async()=>{
 const {activityStatusLabel}=await import('../tripActivityStatus.mjs');
 const row={...trip,completed:true,activityStatus:'historical_unconfirmed'};
 assert.equal(activityStatusLabel(row),'Koniec niepotwierdzony');
 assert.equal(activityStatusLabel(row,undefined,true,row),'Koniec niepotwierdzony');
 assert.doesNotMatch(activityStatusLabel({...row,activityStatus:'recent_open'}),/Aktualne dane GPS|Zakończona/);
 const confirmed={...row,activityStatus:'completed'};
 assert.doesNotMatch(activityStatusLabel(confirmed,undefined,true,row),/Zakończona/);
 assert.equal(activityStatusLabel(confirmed,undefined,true,confirmed),'Zakończona');
});
