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
const createClient=(api,token=async()=>null)=>new Function('api','token',client+'; return {apiGetGpsTrips,apiGetGpsTrip};')(api,token);
const trip={vehicleId:'A',id:'trip-1',points:[{id:'p1',latitude:51,longitude:17,speedKmh:0,accuracy:5,observedAt:'2026-01-01T10:00:00Z'}]};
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

test('projection list preserves additive current revision, old server ordinary reads, and admin health capability only',async()=>{
 const revision='a'.repeat(64),actor={uid:'actor',role:'admin',disabled:false,personKey:'P'},calls=[];
 const response={...list,suppressionRevision:revision,suppressionReviewRequired:false,suppressedRoutes:[{id:'00000000-0000-4000-8000-000000000001',tripId:'trip-20',revision:'1',startedAt:'2026-01-01T10:00:00Z',endedAt:'2026-01-01T11:00:00Z'}]};
 const api=createClient(async(path,options)=>{calls.push({path,options});if(path==='/me')return {user:actor};if(path==='/health')return {gpsTripSuppressionMutation:true};return response;},async()=> 'session');
 const projected=await api.apiGetGpsTrips('A',{includeProjection:true,expectedUser:actor});
 assert.equal(projected.suppressionRevision,revision);assert.equal(projected.suppressionAvailable,true);assert.equal(projected.suppressedRoutes.length,1);
 assert.ok(calls.every(call=>call.options.expectedToken==='session'));
 const old=createClient(async path=>path==='/me'?{user:actor}:list,async()=> 'session');
 const compatible=await old.apiGetGpsTrips('A',{includeProjection:true,expectedUser:actor});
 assert.deepEqual(compatible.trips,[trip]);assert.equal(compatible.suppressionRevision,null);assert.equal(compatible.suppressionAvailable,false);
 const employee={...actor,role:'employee'};
 const ordinary=createClient(async path=>path==='/me'?{user:employee}:response,async()=> 'session');
 const employeeView=await ordinary.apiGetGpsTrips('A',{includeProjection:true,expectedUser:employee});
 assert.deepEqual(employeeView.suppressedRoutes,[]);assert.equal(employeeView.suppressionAvailable,false);
});
test('projection detail passes exact revision, rejects mismatches and switched authenticated session',async()=>{
 const revision='a'.repeat(64),actor={uid:'actor',role:'admin',disabled:false,personKey:'P'},paths=[];
 const api=createClient(async(path)=>{paths.push(path);return path==='/me'?{user:actor}:{...detail,suppressionRevision:revision};},async()=> 'session');
 const result=await api.apiGetGpsTrip('A','trip-1',{matched:true,includeProjection:true,suppressionRevision:revision,expectedUser:actor});
 assert.equal(result.suppressionRevision,revision);assert.ok(paths.at(-1).includes('suppressionRevision='+revision));
 const wrong=createClient(async path=>path==='/me'?{user:actor}:{...detail,suppressionRevision:'b'.repeat(64)},async()=> 'session');
 await assert.rejects(wrong.apiGetGpsTrip('A','trip-1',{suppressionRevision:revision,expectedUser:actor}),/ROUTE_PROJECTION_STALE/);
 let token='session';const swapped=createClient(async path=>{if(path==='/me')return {user:actor};token='new';return list;},async()=>token);
 await assert.rejects(swapped.apiGetGpsTrips('A',{expectedUser:actor,includeProjection:true}),/HISTORY_SESSION_CHANGED/);
});
test('actual point PATCH requires current admin session and final synchronous guard after token checks',async()=>{
 const apiStart=source.indexOf('export async function api('),apiEnd=source.indexOf('export async function apiLogin',apiStart);
 const patchStart=source.indexOf('export async function apiPatchGpsPoint('),patchEnd=source.indexOf('\n',patchStart);
 const raw=source.slice(apiStart,apiEnd).replace(/^export /gm,'')+source.slice(begin,patchEnd).replace(/^export /gm,'');
 const actor={uid:'actor',role:'admin',disabled:false,personKey:'P'},calls=[];
 let token='fixture-session',authorized=true;
 const fetch=async(url,options)=>{calls.push({url,options});if(url.endsWith('/me'))return {ok:true,json:async()=>({user:actor})};return {ok:true,json:async()=>({ok:true})};};
 const api=new Function('fetch','token','API_BASE_URL',raw+';return {apiPatchGpsPoint};')(fetch,async()=>token,'https://fixture.invalid/api');
 await api.apiPatchGpsPoint('A','21',{latitude:51,longitude:17},{expectedUser:actor,authorize:()=>authorized});
 assert.equal(calls.filter(x=>x.options.method==='PATCH').length,1);assert.equal(calls.at(-1).options.headers.Authorization,'Bearer fixture-session');
 authorized=false;await assert.rejects(api.apiPatchGpsPoint('A','21',{latitude:51,longitude:17},{expectedUser:actor,authorize:()=>authorized}),/ROUTE_POINT_EDIT_STALE/);
 await assert.rejects(api.apiPatchGpsPoint('A','21',{latitude:51,longitude:17},{expectedUser:{...actor,role:'employee'},authorize:()=>true}),/HISTORY_SESSION_CHANGED/);
 assert.equal(calls.filter(x=>x.options.method==='PATCH').length,1);
});
const panel=read('TripHistoryPanel.js');
const first=panel.indexOf('  const [tripRows')>=0?panel.indexOf('  const [tripRows'):panel.indexOf('  const [trips');
const body=panel.slice(first,panel.indexOf('  const openedInitialTrip'))+panel.slice(panel.indexOf('  const renderedEditTicket='),panel.indexOf('  const historyStats'));
const compile=new Function('hooks',`
 const {useRef,useState,useEffect,apiGetGpsTrips,apiGetGpsTrip,apiPatchGpsPoint,setInterval,clearInterval,activityClock,captureActivityEvidence}=hooks;
 const validTripStops=x=>x||[],getTripWarehouseRoute=()=>({}),warehouseGeo={};
 return (vehicleId,cloudUser=undefined,unresolvedMutationRef=undefined)=>{
 ${body}
 return {trips,selected,loading,refreshing,error,historyError,hasHistory,refreshTrips,openTrip,setHistoryRange,setEditPoint,selectActualPoint,beginPointEdit,savePointEdit};
 };`);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const editAdmin={uid:'actor',role:'admin',disabled:false,personKey:'P'};
async function boot({user=undefined}={}){
 const cells=[],gets=[],details=[],patches=[];
 let i=0,timer;
 const app=compile({
  activityClock,captureActivityEvidence,
  useState(x){const k=i++;if(!(k in cells))cells[k]=x;return [cells[k],v=>cells[k]=v]},
  useRef(x){return cells[i++]??={current:x}},
  useEffect(f,deps){const k=i++,prev=cells[k];if(JSON.stringify(prev?.deps)!==JSON.stringify(deps)){prev?.cleanup?.();cells[k]={deps,cleanup:f()}}},setInterval(fn){timer=fn;return 0;},clearInterval:()=>{},
  apiGetGpsTrips:(vehicleId,options)=>new Promise((resolve,reject)=>gets.push({vehicleId,options,resolve,reject})),
  apiGetGpsTrip:(vehicleId,id,options)=>new Promise((resolve,reject)=>details.push({vehicleId,id,options,resolve,reject})),
  apiPatchGpsPoint:(vehicleId,id,payload,options)=>new Promise((resolve,reject)=>patches.push({vehicleId,id,payload,options,resolve,reject}))
 });
 const render=(v='A')=>{i=0;return app(v,user);};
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
 const {render,patches,details,gets}=await boot({user:editAdmin});const op=render().openTrip(trip);details.shift().resolve(detail);await op;
 render().selectActualPoint(trip.points[0]);render().beginPointEdit();
 const edit=render().savePointEdit();assert.equal(patches.length,1);assert.equal(patches[0].vehicleId,'A');assert.equal(patches[0].options.expectedUser.uid,editAdmin.uid);assert.equal(patches[0].options.authorize(),true);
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
  const {render,gets,details,patches}=await boot({user:editAdmin});
  const open=render().openTrip(trip);details.shift().resolve(detail);await open;
  render().selectActualPoint(trip.points[0]);render().beginPointEdit();
  const edit=render().savePointEdit(),patch=patches.shift();assert.ok(patch);
  const refresh=render().refreshTrips(),old=gets.shift();
  patch.reject({status});await edit;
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

test('timing evidence validation rejects inconsistent partitions and never derives average from legacy values',async()=>{
 const {readTripTiming,formatTripPeriod,aggregateTripTiming}=await import('../tripTimingEvidence.mjs');
 const row={...trip,startedAt:'2030-01-01T08:00:00Z',endedAt:'2030-01-02T17:46:00Z',durationSeconds:26220,distanceKm:11,averageSpeedKmh:999,
 timingEvidence:{version:1,wallMs:121560000,recognizedDrivingMs:1800000,recognizedDrivingDistanceMeters:10000,verifiedStationaryMs:600000,longSampleGapMs:100000000,unclassifiedMs:19160000}};
 const timing=readTripTiming(row);assert.ok(timing.evidence);assert.equal(timing.averageKmh,20);assert.equal(timing.wallMs,121560000);
 assert.ok(formatTripPeriod(row).includes('2030'));assert.match(formatTripPeriod(row),/01\.01\.2030.*02\.01\.2030/);
 for(const patch of [{version:2},{wallMs:121560001},{unclassifiedMs:0},{recognizedDrivingDistanceMeters:-1},{recognizedDrivingDistanceMeters:1e9},{recognizedDrivingMs:0}]){
  const invalid=readTripTiming({...row,timingEvidence:{...row.timingEvidence,...patch}});
  assert.equal(invalid.evidence,null);assert.equal(invalid.averageKmh,null);
 }
 assert.equal(readTripTiming({...row,timingEvidence:undefined}).averageKmh,null);
 const aggregate=aggregateTripTiming([row,{...row,timingEvidence:null}]);
 assert.equal(aggregate.timingCount,1);assert.equal(aggregate.count,2);assert.equal(aggregate.recognizedDrivingMs,1800000);
});

test('impossible positive timing category thresholds invalidate the entire evidence partition',async()=>{
 const {readTripTiming}=await import('../tripTimingEvidence.mjs');
 const row={...trip,startedAt:'2030-01-01T10:00:00Z',endedAt:'2030-01-01T10:20:00Z',
  timingEvidence:{version:1,wallMs:1200000,recognizedDrivingMs:0,recognizedDrivingDistanceMeters:0,verifiedStationaryMs:600000,longSampleGapMs:120001,unclassifiedMs:479999}};
 assert.ok(readTripTiming(row).evidence);
 for(const patch of [{verifiedStationaryMs:1},{verifiedStationaryMs:599999},{longSampleGapMs:1},{longSampleGapMs:120000}]){
  const ev={...row.timingEvidence,...patch};
  ev.unclassifiedMs=ev.wallMs-ev.recognizedDrivingMs-ev.verifiedStationaryMs-ev.longSampleGapMs;
  assert.equal(readTripTiming({...row,timingEvidence:ev}).evidence,null);
 }
});

test('timing endpoints require genuine ISO dates and preserve legitimate UTC offsets',async()=>{
 const {readTripTiming,formatTripPeriod}=await import('../tripTimingEvidence.mjs');
 for(const startedAt of ['2030-02-30T10:00:00Z','1/2/2030','2030-01-01T24:00:00Z','2030-01-01', '2030-01-01T10:00:00']){
  const row={...trip,startedAt,endedAt:'2030-03-01T10:00:00Z'};
  assert.equal(readTripTiming(row).wallMs,null);
  assert.match(formatTripPeriod(row),/brak danych/);
 }
 assert.equal(readTripTiming({...trip,startedAt:'2030-01-01T10:00:00+01:00',endedAt:'2030-01-01T09:00:00.500Z'}).wallMs,500);
});

test('recognized distance formatter never rounds a positive strict short movement to zero',async()=>{
 const {formatRecognizedDistance}=await import('../tripTimingEvidence.mjs');
 assert.equal(formatRecognizedDistance(0),'0 m');
 assert.equal(formatRecognizedDistance(12),'12 m');
 assert.equal(formatRecognizedDistance(49.9),'50 m');
 assert.equal(formatRecognizedDistance(1971.1),'1.97 km');
 assert.equal(formatRecognizedDistance(null),'brak danych');
});
