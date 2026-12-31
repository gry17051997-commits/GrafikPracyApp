import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {activityClock,captureActivityEvidence} from '../tripActivityStatus.mjs';
import {createRouteProjectionGuard,isProjectionFailure,isAuthoritativeHiddenRouteError,isExactEarlyProjectionDenial,projectionErrorMessage,projectionNotices} from '../routeProjectionContract.mjs';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const source=read('apiClient.js');
const begin=source.indexOf('function assertHistoryVehicle(');
const listStart=source.indexOf('export async function apiGetGpsTrips(');
const detailStart=source.indexOf('export async function apiGetGpsTrip(');
const next=source.indexOf('export async function apiPatchGpsPoint',detailStart);
const client=source.slice(begin<0?listStart:begin,next).replace(/^export /gm,'');
const memoryStorage=()=>{const values=new Map();return {values,getItem:async k=>values.get(k)??null,setItem:async(k,v)=>{values.set(k,v);},removeItem:async k=>{values.delete(k);},getAllKeys:async()=>[...values.keys()]};};
const createClient=(api,storage=memoryStorage())=>{
 const transport=async(path,options)=>{
  options.readLifecycle?.dispatched?.();
  try{const value=await api(path,options);options.readLifecycle?.response?.();return value;}
  catch(e){if(e?.status)options.readLifecycle?.response?.();else options.readLifecycle?.noResponse?.();throw e;}
 };
 return new Function('api','routeProjectionGuard','isAuthoritativeHiddenRouteError','isExactEarlyProjectionDenial',client+'; return {apiGetGpsTrips,apiGetGpsTripHistoryView,apiGetGpsTrip,acceptHiddenRouteProjection};')(
  transport,createRouteProjectionGuard(storage,'fixture-projection'),isAuthoritativeHiddenRouteError,isExactEarlyProjectionDenial);
};
const verifyRead=async(guard,data,options={})=>{
 const ticket=await guard.beginRead();
 try{return await guard(data,{...options,ticket});}
 catch(e){await guard.failRead(ticket);throw e;}
};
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
const body=panel.slice(first,panel.indexOf('  const openedInitialTrip'))+panel.slice(panel.indexOf('  const routeSelectionRef=useRef(selected)'),panel.indexOf('  const historyStats'));
const compile=new Function('hooks',`
 const {useRef,useState,useEffect,apiGetGpsTripHistoryView,assertCurrentRouteProjection,acceptHiddenRouteProjection,apiGetGpsTrip,apiPatchGpsPoint,setInterval,clearInterval,activityClock,captureActivityEvidence,isProjectionFailure,isAuthoritativeHiddenRouteError,projectionErrorMessage,projectionNotices}=hooks;
 const validTripStops=x=>x||[],getTripWarehouseRoute=()=>({}),warehouseGeo={};
 return vehicleId=>{
 ${body}
 return {trips,selected,loading,refreshing,error,historyError,hasHistory,refreshTrips,openTrip,setHistoryRange,setEditPoint,savePointEdit,projection,routeProjectionNotices,exportRows:exportEvidenceRef.current?.rows??null};
 };`);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function boot(){
 const cells=[],gets=[],details=[],patches=[];
 const guard=createRouteProjectionGuard(memoryStorage(),'fixture-projection');
 let i=0,timer;
 const app=compile({
  activityClock,captureActivityEvidence,isProjectionFailure,isAuthoritativeHiddenRouteError,projectionErrorMessage,projectionNotices,assertCurrentRouteProjection:guard.assertCurrent,acceptHiddenRouteProjection:guard.recordHidden,
  useState(x){const k=i++;if(!(k in cells))cells[k]=x;return [cells[k],v=>cells[k]=v]},
  useRef(x){return cells[i++]??={current:x}},
  useEffect(f,deps){const k=i++,prev=cells[k];if(JSON.stringify(prev?.deps)!==JSON.stringify(deps)){prev?.cleanup?.();cells[k]={deps,cleanup:f()}}},setInterval(fn){timer=fn;return 0;},clearInterval:()=>{},
  apiGetGpsTripHistoryView:(vehicleId,options)=>new Promise((resolve,reject)=>gets.push({vehicleId,options,reject,resolve:value=>{
   const range=options.range==='older'?'older':'recent';
   const raw=Array.isArray(value)?{vehicleId,trips:value}:value;
   Promise.resolve().then(async()=>resolve({...raw,range,...await verifyRead(guard,raw,{range})})).catch(reject);
  }})),
  apiGetGpsTrip:(vehicleId,id,options)=>new Promise((resolve,reject)=>details.push({vehicleId,id,options,reject:error=>{
   if(isAuthoritativeHiddenRouteError(error))Promise.resolve().then(async()=>{const ticket=await guard.beginRead();await guard.failRead(ticket,{hiddenError:error});reject(error);}).catch(reject);
   else reject(error);
  },resolve:value=>{
   Promise.resolve().then(async()=>{
    if((options?.matched||options?.withProjection)&&value?.vehicleId===vehicleId&&value?.trip?.vehicleId===vehicleId&&value?.trip?.id===id)
      await verifyRead(guard,value,{range:options.range==='older'?'older':'recent',detail:true});
    resolve(value);
   }).catch(reject);
  }})),
  apiPatchGpsPoint:(vehicleId,id,payload)=>new Promise((resolve,reject)=>patches.push({vehicleId,id,payload,resolve,reject}))
 });
 const render=(v='A')=>{i=0;return app(v);};
 render();gets.shift().resolve([trip]);await tick();
 return {render,gets,details,patches,guard,timer:()=>timer()};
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


const projectedList=(rows,{vehicleId='A',range='recent',pending=false,review=false,contract='suppression-v1'}={})=>({vehicleId,trips:rows,range,routeProjectionContract:contract,routeCommandPending:pending,routeReviewRequired:review});
const projectedDetail={...detail,routeProjectionContract:'suppression-v1',routeCommandPending:false,routeReviewRequired:false};
test('reader adapter keeps old array caller, exact projected view and durable central downgrade guard',async()=>{
 const storage=memoryStorage(),urls=[];
 const current=projectedList([trip],{range:'older',pending:true,review:true});
 const api=createClient(async(path,options)=>{urls.push({path,options});return current;},storage);
 assert.deepEqual(await api.apiGetGpsTripHistoryView('A',{range:'older'}),current);
 assert.deepEqual(await api.apiGetGpsTrips('A',{range:'older'}),[trip]);
 assert.ok(urls.every(x=>x.path.endsWith('?range=older')&&x.options.cacheNoStore===true&&x.options.headers['Cache-Control']==='no-store'));
 // New client/guard instance on the same persisted non-sensitive marker.
 const restart=createClient(async()=>({vehicleId:'B',trips:[]}),storage);
 await assert.rejects(restart.apiGetGpsTrips('B'),/HISTORY_PROJECTION_DOWNGRADE/);
 const legacy=createClient(async()=>projectedList([],{vehicleId:'B',contract:'legacy-v1'}),storage);
 await assert.rejects(legacy.apiGetGpsTripHistoryView('B'),/HISTORY_PROJECTION_DOWNGRADE/);
 await assert.rejects(createClient(async()=>detail,storage).apiGetGpsTrip('A','trip-1'),/HISTORY_PROJECTION_DOWNGRADE/);
 assert.deepEqual(await createClient(async()=>projectedDetail,storage).apiGetGpsTrip('A','trip-1',{matched:true}),projectedDetail);
});
test('projection metadata is literal, missing legacy is unverified, storage uncertainty never authorizes empty',async()=>{
 const old=await createClient(async()=>list).apiGetGpsTripHistoryView('A');
 assert.equal(old.routeProjectionContract,'unverified');assert.deepEqual(old.trips,[trip]);
 const legacy=await createClient(async()=>projectedList([trip],{contract:'legacy-v1'})).apiGetGpsTripHistoryView('A');
 assert.equal(legacy.routeProjectionContract,'legacy-v1');
 for(const value of [
  {...projectedList([]),range:'older'},{...projectedList([]),routeProjectionContract:'unknown'},
  {...projectedList([]),routeCommandPending:'false'},{...projectedList([],{contract:'legacy-v1'}),routeReviewRequired:true},
  {...list,routeCommandPending:false},{...list,range:'recent'}
 ])await assert.rejects(createClient(async()=>value).apiGetGpsTripHistoryView('A'),/HISTORY_PROJECTION_INVALID/);
 const readFailure={...memoryStorage(),getItem:async()=>{throw Error('fixture');}};
 await assert.rejects(createClient(async()=>({vehicleId:'A',trips:[]}),readFailure).apiGetGpsTrips('A'),/HISTORY_PROJECTION_STORAGE/);
 const writeFailure=memoryStorage();const realSet=writeFailure.setItem;writeFailure.setItem=async(k,v)=>{if(v==='suppression-v1')throw Error('fixture');return realSet(k,v);};
 let response=projectedList([]);
 const broken=createClient(async()=>response,writeFailure);
 await assert.rejects(broken.apiGetGpsTripHistoryView('A'),/HISTORY_PROJECTION_STORAGE/);
 response={vehicleId:'A',trips:[]};
 await assert.rejects(broken.apiGetGpsTrips('A'),/HISTORY_PROJECTION_DOWNGRADE/);
 const noReadback={...memoryStorage(),setItem:async()=>{}};
 await assert.rejects(createClient(async()=>projectedList([]),noReadback).apiGetGpsTrips('A'),/HISTORY_PROJECTION_STORAGE/);
});
test('legacy check cannot race a concurrent verified suppression marker',async()=>{
 const storage=memoryStorage(),get=storage.getItem;
 let release,paused=false;
 storage.getItem=key=>{if(key==='proof'&&paused){paused=false;return new Promise(r=>{release=r;});}return get(key);};
 const guard=createRouteProjectionGuard(storage,'proof');
 const ticket=await guard.beginRead();paused=true;
 const legacy=guard({vehicleId:'A',trips:[]},{ticket});
 const verified=await verifyRead(guard,projectedList([]));
 assert.equal(verified.routeProjectionContract,'suppression-v1');release(null);
 await assert.rejects(legacy,/HISTORY_PROJECTION_DOWNGRADE/);
 assert.throws(()=>guard.assertCurrent({routeProjectionContract:'unverified'}),/HISTORY_PROJECTION_DOWNGRADE/);
});
test('mounted reader (no role gate) shows neutral pending/review only for current fresh scope and exports current rows',async()=>{
 const {render,gets}=await boot();
 const op=render().refreshTrips();gets.shift().resolve(projectedList([trip],{pending:true,review:true}));await op;
 const current=render();
 assert.equal(current.projection.routeProjectionContract,'suppression-v1');
 assert.equal(current.routeProjectionNotices.length,2);
 assert.match(current.routeProjectionNotices[0],/Trwa zmiana historii tras/);
 assert.match(current.routeProjectionNotices[1],/Niejednoznaczne trasy pozostają widoczne/);
 assert.deepEqual(current.exportRows,[trip]);
 const retry=render().refreshTrips();gets.shift().reject({status:503,message:'API_ERROR'});await retry;
 const stale=render();assert.equal(stale.projection,null);assert.deepEqual(stale.routeProjectionNotices,[]);
 assert.deepEqual(stale.trips,[trip]);assert.equal(stale.exportRows,null);assert.equal(stale.historyError,'API_ERROR');
 const old=render().refreshTrips(),pending=gets.shift();
 render('B');gets.shift().resolve(projectedList([{...trip,vehicleId:'B'}],{vehicleId:'B'}));await tick();
 pending.resolve(projectedList([trip],{pending:true,review:true}));await old;
 assert.deepEqual(render('B').routeProjectionNotices,[]);assert.equal(render('B').trips[0].vehicleId,'B');
});
test('mounted reader closes open and in-flight detail on verified same-range absence, cannot reopen stale row',async()=>{
 const {render,gets,details}=await boot();
 const establish=render().refreshTrips();gets.shift().resolve(projectedList([trip]));await establish;
 const open=render().openTrip(trip);details.shift().resolve(projectedDetail);await open;
 assert.equal(render().selected.id,trip.id);
 const hidden=render().refreshTrips();gets.shift().resolve(projectedList([]));await hidden;
 assert.equal(render().selected,null);assert.deepEqual(render().trips,[]);assert.deepEqual(render().exportRows,[]);
 assert.match(render().error,/nie jest już widoczna/);
 await render().openTrip(trip);assert.equal(details.length,0);
 const visible=render().refreshTrips();gets.shift().resolve(projectedList([trip]));await visible;
 const pending=render().openTrip(trip),request=details.shift();
 const removed=render().refreshTrips();gets.shift().resolve(projectedList([]));await removed;
 request.resolve(projectedDetail);await pending;
 assert.equal(render().selected,null);assert.equal(render().loading,false);
});
test('mounted hidden410 closes detail neutrally; downgrade clears data as unavailable, not empty history',async()=>{
 const {render,gets,details}=await boot();
 const establish=render().refreshTrips();gets.shift().resolve(projectedList([trip]));await establish;
 const open=render().openTrip(trip);details.shift().reject({status:410,code:'TRIP_HIDDEN',message:'TRIP_HIDDEN',details:{error:'TRIP_HIDDEN'}});await open;
 assert.equal(render().selected,null);assert.match(render().error,/nie jest już widoczna/);assert.deepEqual(render().trips,[trip]);
 assert.equal(render().hasHistory,true);assert.match(render().historyError,/Odśwież historię/);assert.equal(render().exportRows,null);
 const downgrade=render().refreshTrips();gets.shift().resolve([]);await downgrade;
 assert.equal(render().hasHistory,false);assert.deepEqual(render().trips,[]);assert.equal(render().exportRows,null);
 assert.match(render().historyError,/starszy tryb historii/);assert.deepEqual(render().routeProjectionNotices,[]);
});

test('projection persistence failure is sticky in memory and a later verified write can recover',async()=>{
 const storage=memoryStorage(),set=storage.setItem;let fail=true;
 storage.setItem=async(key,value)=>{if(value==='suppression-v1'&&fail)throw Error('fixture');return set(key,value);};
 const guard=createRouteProjectionGuard(storage,'proof');
 await assert.rejects(verifyRead(guard,projectedList([])),/HISTORY_PROJECTION_STORAGE/);
 await assert.rejects(verifyRead(guard,list),/HISTORY_PROJECTION_DOWNGRADE/);
 fail=false;assert.equal((await verifyRead(guard,projectedList([]))).routeProjectionContract,'suppression-v1');assert.equal(await storage.getItem('proof'),'suppression-v1');
});
test('retained Save handler from a now-hidden projected route cannot dispatch a point edit before rerender',async()=>{
 const {render,gets,details,patches}=await boot();
 const establish=render().refreshTrips();gets.shift().resolve(projectedList([trip]));await establish;
 const open=render().openTrip(trip);details.shift().resolve(projectedDetail);await open;
 render().setEditPoint({id:'p1',latitude:'0',longitude:'0',speedKmh:'',accuracy:''});
 const staleSave=render().savePointEdit;
 const hidden=render().refreshTrips();gets.shift().resolve(projectedList([]));await hidden;
 await staleSave();assert.equal(patches.length,0);
 assert.equal(render().selected,null);
});
test('point PATCH wrapper rechecks captured authority after actual token read and before fetch',async()=>{
 const patchStart=source.indexOf('export async function apiPatchGpsPoint(');
 const patchCode=source.slice(patchStart,source.indexOf('\n',patchStart)).replace(/^export /gm,'');
 let tokenResolve,allowed=true,fetches=0;
 const actual=new Function('fetch','AsyncStorage','API_BASE_URL','API_TOKEN_KEY',apiBody+'; return api;')(
  async()=>{fetches++;return {ok:true,json:async()=>({ok:true})};},
  {getItem:()=>new Promise(r=>{tokenResolve=r;})},'https://fixture.invalid/api','fixture');
 const patch=new Function('api',patchCode+';return apiPatchGpsPoint;')(actual);
 const waiting=patch('A','p1',{latitude:0},{authorize:()=>allowed});
 assert.equal(typeof tokenResolve,'function');allowed=false;tokenResolve('fixture');
 await assert.rejects(waiting,/GPS_POINT_EDIT_STALE/);assert.equal(fetches,0);
 allowed=true;const current=patch('A','p1',{latitude:0},{authorize:()=>allowed});tokenResolve('fixture');
 assert.deepEqual(await current,{ok:true});assert.equal(fetches,1);
});

test('a current hidden410 retires pre-error list and export evidence, only new same-scope list can recover',async()=>{
 const {render,gets,details}=await boot();
 const establish=render().refreshTrips();gets.shift().resolve(projectedList([trip]));await establish;
 const pending=render().refreshTrips(),old=gets.shift();
 const open=render().openTrip(trip);details.shift().reject({status:410,code:'TRIP_HIDDEN',details:{error:'TRIP_HIDDEN'}});await open;
 assert.equal(render().exportRows,null);assert.match(render().historyError,/Odśwież historię/);
 old.resolve(projectedList([trip],{pending:true}));await pending;
 assert.equal(render().exportRows,null);assert.match(render().historyError,/Odśwież historię/);assert.deepEqual(render().routeProjectionNotices,[]);
 const newTrip={...trip,id:'second'};
 const fresh=render().refreshTrips();gets.shift().resolve(projectedList([newTrip]));await fresh;
 assert.deepEqual(render().trips,[newTrip]);assert.deepEqual(render().exportRows,[newTrip]);assert.equal(render().historyError,'');
});
test('late hidden410 from another vehicle never retires fresh current list or export evidence',async()=>{
 const {render,gets,details}=await boot();
 const establish=render().refreshTrips();gets.shift().resolve(projectedList([trip]));await establish;
 const open=render().openTrip(trip),old=details.shift();
 render('B');const other={...trip,id:'other',vehicleId:'B'};
 gets.shift().resolve(projectedList([other],{vehicleId:'B'}));await tick();
 old.reject({status:410,code:'TRIP_HIDDEN',details:{error:'TRIP_HIDDEN'}});await open;
 assert.deepEqual(render('B').trips,[other]);assert.deepEqual(render('B').exportRows,[other]);assert.equal(render('B').historyError,'');
});

const genuineHidden={status:410,code:'TRIP_HIDDEN',details:{error:'TRIP_HIDDEN'}};
test('exact hidden response persists global proof, malformed 410 does not and cannot authorize legacy after proof',async()=>{
 const storage=memoryStorage();
 const guard=createRouteProjectionGuard(storage,'fixture');
 await assert.rejects(guard.recordHidden({...genuineHidden,details:{error:'TRIP_HIDDEN',foreignId:'fixture'}}),/HISTORY_PROJECTION_INVALID/);
 assert.equal((await verifyRead(guard,list)).routeProjectionContract,'unverified');
 const ticket=await guard.beginRead();await guard.failRead(ticket,{hiddenError:genuineHidden});await guard.recordHidden(genuineHidden);
 const restart=createRouteProjectionGuard(storage,'fixture');
 await assert.rejects(verifyRead(restart,list),/HISTORY_PROJECTION_DOWNGRADE/);
 assert.equal((await verifyRead(restart,projectedList([]))).routeProjectionContract,'suppression-v1');
});
test('mounted first genuine hidden410 retires a legacy list and cannot recover from another legacy response',async()=>{
 const {render,gets,details}=await boot();
 const open=render().openTrip(trip);details.shift().reject(genuineHidden);await open;
 assert.equal(render().hasHistory,false);assert.equal(render().exportRows,null);assert.match(render().historyError,/Odśwież historię/);
 const legacy=render().refreshTrips();gets.shift().resolve([trip]);await legacy;
 assert.equal(render().hasHistory,false);assert.match(render().historyError,/starszy tryb historii/);
 const fresh=render().refreshTrips();gets.shift().resolve(projectedList([]));await fresh;
 assert.equal(render().hasHistory,true);assert.deepEqual(render().trips,[]);assert.equal(render().historyError,'');
});
test('mounted first verified detail retires legacy list, preserves verified detail and fresh projected list recovers',async()=>{
 const {render,gets,details}=await boot();
 const open=render().openTrip(trip);details.shift().resolve(projectedDetail);await open;
 assert.equal(render().selected.id,trip.id);assert.equal(render().hasHistory,false);assert.equal(render().exportRows,null);
 assert.match(render().historyError,/nowy tryb historii/);
 const fresh=render().refreshTrips();gets.shift().resolve(projectedList([trip]));await fresh;
 assert.equal(render().selected.id,trip.id);assert.deepEqual(render().exportRows,[trip]);assert.equal(render().historyError,'');
});
test('mounted stale other-scope first hidden410 cannot persist proof but unresolved global intent retires legacy cache',async()=>{
 const {render,gets,details,guard}=await boot();
 const open=render().openTrip(trip),old=details.shift();
 render('B');const other={...trip,id:'other',vehicleId:'B'};gets.shift().resolve([other]);await tick();
 old.reject(genuineHidden);await open;
 // No stale detail state is applied to B, but global unresolved proof cannot
 // leave a legacy view/export admissible even before another fetch.
 assert.equal(render('B').hasHistory,false);assert.deepEqual(render('B').trips,[]);
 assert.match(render('B').historyError,/przerwanym odczycie/);
 assert.throws(()=>guard.assertCurrent({routeProjectionContract:'unverified'}),/HISTORY_PROJECTION_UNRESOLVED/);
 await assert.rejects(verifyRead(guard,{vehicleId:'B',trips:[other]}),/HISTORY_PROJECTION_UNRESOLVED/);
});


test('durable intent precedes network and survives suppression marker write failure plus process restart',async()=>{
 const storage=memoryStorage(),set=storage.setItem;let fail=true,calls=0;
 storage.setItem=async(k,v)=>{if(v==='suppression-v1'&&fail)throw Error('fixture marker write failure');return set(k,v);};
 const first=createClient(async()=>{calls++;assert.ok([...storage.values.entries()].some(([k,v])=>k.includes(':intent:')&&v==='pending-v1'));return projectedList([]);},storage);
 await assert.rejects(first.apiGetGpsTrips('A'),/HISTORY_PROJECTION_STORAGE/);
 assert.equal(calls,1);assert.equal(await storage.getItem('fixture-projection'),null);
 const restart=createClient(async()=>list,storage);
 await assert.rejects(restart.apiGetGpsTrips('A'),/HISTORY_PROJECTION_UNRESOLVED/);
 assert.ok([...storage.values.keys()].some(k=>k.includes(':intent:')));
 fail=false;assert.deepEqual(await createClient(async()=>projectedList([]),storage).apiGetGpsTrips('A'),[]);
 assert.equal(await storage.getItem('fixture-projection'),'suppression-v1');
});
test('crashed read intent and malformed observed response cannot be cleared by a later legacy request',async()=>{
 const storage=memoryStorage(),old=createRouteProjectionGuard(storage,'fixture-projection');
 const abandoned=await old.beginRead();const key=abandoned.key;
 const next=createClient(async()=>list,storage);
 await assert.rejects(next.apiGetGpsTrips('A'),/HISTORY_PROJECTION_UNRESOLVED/);
 assert.equal(await storage.getItem(key),'pending-v1');
 const malformed=memoryStorage();
 await assert.rejects(createClient(async()=>({...list,routeCommandPending:false}),malformed).apiGetGpsTrips('A'),/HISTORY_PROJECTION_INVALID/);
 await assert.rejects(createClient(async()=>list,malformed).apiGetGpsTrips('A'),/HISTORY_PROJECTION_UNRESOLVED/);
});
test('successful legacy and provably unobserved same-request failure retire only their own intent',async()=>{
 const storage=memoryStorage(),guard=createRouteProjectionGuard(storage,'fixture-projection');
 const one=await guard.beginRead(),two=await guard.beginRead();
 assert.equal((await guard(list,{ticket:one})).routeProjectionContract,'unverified');
 assert.equal(await storage.getItem(one.key),null);assert.equal(await storage.getItem(two.key),'pending-v1');
 assert.equal((await guard(list,{ticket:two})).routeProjectionContract,'unverified');
 assert.equal((await storage.getAllKeys()).length,0);
 await assert.rejects(createClient(async()=>{throw Error('before response');},storage).apiGetGpsTrips('A'),/before response/);
 assert.equal((await storage.getAllKeys()).length,0);
 const denial={status:401,code:'AUTH_REQUIRED',details:{error:'AUTH_REQUIRED'}};
 await assert.rejects(createClient(async()=>{throw denial;},storage).apiGetGpsTrips('A'),e=>e===denial);
 assert.equal((await storage.getAllKeys()).length,0);
 assert.deepEqual(await createClient(async()=>list,storage).apiGetGpsTrips('A'),[trip]);
});
test('timeout, unknown denial, failed pending preflight and storage uncertainty are fail-closed',async()=>{
 const timeout=memoryStorage(),error=Object.assign(Error('fixture timeout'),{code:'GPS_READ_TIMEOUT'});
 await assert.rejects(createClient(async()=>{throw error;},timeout).apiGetGpsTrips('A'),/fixture timeout/);
 await assert.rejects(createClient(async()=>list,timeout).apiGetGpsTrips('A'),/HISTORY_PROJECTION_UNRESOLVED/);
 const malformed=memoryStorage(),denial={status:401,code:'AUTH_REQUIRED',details:{error:'AUTH_REQUIRED',extra:'unknown'}};
 await assert.rejects(createClient(async()=>{throw denial;},malformed).apiGetGpsTrips('A'),e=>e===denial);
 await assert.rejects(createClient(async()=>list,malformed).apiGetGpsTrips('A'),/HISTORY_PROJECTION_UNRESOLVED/);
 let calls=0;
 for(const storage of [{...memoryStorage(),getAllKeys:async()=>{throw Error('fixture');}},{...memoryStorage(),setItem:async()=>{throw Error('fixture');}}]){
  await assert.rejects(createClient(async()=>{calls++;return list;},storage).apiGetGpsTrips('A'),/HISTORY_PROJECTION_STORAGE/);
 }
 assert.equal(calls,0);
});
test('hidden proof persistence failure leaves the exact detail intent durable across restart',async()=>{
 const storage=memoryStorage(),set=storage.setItem;
 storage.setItem=async(k,v)=>{if(v==='suppression-v1')throw Error('fixture');return set(k,v);};
 const client=createClient(async()=>{throw genuineHidden;},storage);
 await assert.rejects(client.apiGetGpsTrip('A','trip-1'),e=>e===genuineHidden);
 await assert.rejects(client.acceptHiddenRouteProjection(genuineHidden),/HISTORY_PROJECTION_STORAGE/);
 await assert.rejects(createClient(async()=>list,storage).apiGetGpsTrips('A'),/HISTORY_PROJECTION_UNRESOLVED/);
});

test('actual fetch lifecycle distinguishes no-response retirement from received stalled body',async()=>{
 const real=(fetch,storage,timeoutMs=100)=>{
  const transport=new Function('fetch','AsyncStorage','API_BASE_URL','API_TOKEN_KEY',apiBody+'; return api;')(fetch,storage,'https://fixture.invalid/api','fixture-token');
  const api=(path,options)=>transport(path,{...options,timeoutMs});
  return new Function('api','routeProjectionGuard','isAuthoritativeHiddenRouteError','isExactEarlyProjectionDenial',client+'; return apiGetGpsTrips;')(
   api,createRouteProjectionGuard(storage,'fixture-projection'),isAuthoritativeHiddenRouteError,isExactEarlyProjectionDenial);
 };
 const clean=memoryStorage();
 await assert.rejects(real(async()=>{assert.ok([...clean.values.keys()].some(k=>k.includes(':intent:')));throw Error('fetch rejected');},clean)('A'),/fetch rejected/);
 assert.equal((await clean.getAllKeys()).length,0);
 const ambiguous=memoryStorage();
 await assert.rejects(real(async()=>({ok:true,json:()=>new Promise(()=>{})}),ambiguous,10)('A'),/Przekroczono czas/);
 assert.ok([...ambiguous.values.keys()].some(k=>k.includes(':intent:')));
 await assert.rejects(createClient(async()=>list,ambiguous).apiGetGpsTrips('A'),/HISTORY_PROJECTION_UNRESOLVED/);
 const auth=memoryStorage();
 await assert.rejects(real(async()=>({ok:false,status:401,json:async()=>({error:'AUTH_REQUIRED'})}),auth)('A'),e=>e.code==='AUTH_REQUIRED');
 assert.equal((await auth.getAllKeys()).length,0);
});

test('same-process ambiguous abandoned read immediately retires cached legacy proof, not only after another fetch',async()=>{
 const storage=memoryStorage(),guard=createRouteProjectionGuard(storage,'fixture');
 const legacy=await verifyRead(guard,list);assert.equal(guard.assertCurrent(legacy),legacy);
 const pending=await guard.beginRead();await guard.failRead(pending);
 assert.throws(()=>guard.assertCurrent(legacy),/HISTORY_PROJECTION_UNRESOLVED/);
 assert.equal((await verifyRead(guard,projectedList([]))).routeProjectionContract,'suppression-v1');
 assert.throws(()=>guard.assertCurrent(legacy),/HISTORY_PROJECTION_DOWNGRADE/);
});
test('failed pending readback or safe-legacy retirement also retires cached legacy immediately',async()=>{
 const storage=memoryStorage(),guard=createRouteProjectionGuard(storage,'fixture');
 const legacy=await verifyRead(guard,list);
 const set=storage.setItem;storage.setItem=async(k,v)=>{if(v==='pending-v1')return;return set(k,v);};
 await assert.rejects(guard.beginRead(),/HISTORY_PROJECTION_STORAGE/);
 assert.throws(()=>guard.assertCurrent(legacy),/HISTORY_PROJECTION_UNRESOLVED/);
 const second=memoryStorage(),other=createRouteProjectionGuard(second,'fixture'),cached=await verifyRead(other,list);
 const pending=await other.beginRead();second.removeItem=async()=>{throw Error('fixture');};
 await assert.rejects(other(list,{ticket:pending}),/HISTORY_PROJECTION_STORAGE/);
 assert.throws(()=>other.assertCurrent(cached),/HISTORY_PROJECTION_UNRESOLVED/);
});
