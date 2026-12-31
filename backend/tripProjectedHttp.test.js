import test from 'node:test';
import assert from 'node:assert/strict';
import {mountProjectedTripReadHttp,mountLegacyTripClearHttp} from './tripProjectedHttp.js';
const v='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222';
function harness({reads,clear,ready=async()=>true}={}){
 const mounted=new Map(),app=Object.fromEntries(['get','post','delete'].map(method=>[method,(path,...stack)=>mounted.set(method+path,stack)]));
 const next=(req,res,n)=>n(),slot=h=>h;
 let matched=0;
 mountProjectedTripReadHttp(app,{auth:next,rate:next,slot,ready,reads:reads??{list:async()=>({status:503,body:{error:'GPS_TRIP_READ_UNAVAILABLE'}}),detail:async()=>({status:410,body:{error:'TRIP_HIDDEN'}})},matcher:()=>{matched++;throw Error('must not match');}});
 mountLegacyTripClearHttp(app,{auth:next,admin:next,rate:next,slot,ready,clear:clear??(()=>({status:409,body:{error:'ROUTE_COMMAND_PENDING'}}))});
 return {matched:()=>matched,async run(method,path){
  const stack=mounted.get(method+'/api/gps/:vehicleId/trips'+path),req={method:method.toUpperCase(),params:{vehicleId:v,tripId:'trip-20'},user:{id:actor,role:'admin',disabled:false},headers:{authorization:'Bearer fixture'},query:{matched:'1'}};
  const result={status:200,headers:{}},res={set(k,x){result.headers[k]=x;return this;},status(x){result.status=x;return this;},json(x){result.body=x;return this;}};
  let i=0;const n=()=>stack[i++]?.(req,res,n);await n();return result;
 }};
}
test('legacy detail cap and retry responses preserve status/headers; hidden never matches',async()=>{
 const cap=harness({reads:{list:async()=>({status:503,body:{error:'GPS_TRIP_READ_UNAVAILABLE'}}),detail:async()=>({status:413,body:{error:'GPS_TRIP_DETAIL_TOO_LARGE',pointCount:40001,maxPoints:40000}})}});
 const r=await cap.run('get','/:tripId');assert.equal(r.status,413);assert.deepEqual(r.body,{error:'GPS_TRIP_DETAIL_TOO_LARGE',pointCount:40001,maxPoints:40000});assert.equal(cap.matched(),0);
 const retry=await cap.run('get','');assert.equal(retry.status,503);assert.deepEqual(retry.body,{error:'GPS_TRIP_READ_UNAVAILABLE',retryAfter:2});assert.equal(retry.headers['Retry-After'],'2');
 const hidden=harness();assert.equal((await hidden.run('get','/:tripId')).status,410);assert.equal(hidden.matched(),0);
});
test('malformed DTO/read readiness and failed clear do not expose private fields or success header',async()=>{
 const h=harness({reads:{list:async()=>({status:200,body:{vehicleId:v,registration:'fixture',name:'',routeCommandPending:false,routeReviewRequired:false,routeProjectionContract:'suppression-v1',range:'recent',trips:[],warehouseStops:[],management:[actor]}}),detail:async()=>({status:410,body:{error:'TRIP_HIDDEN',id:actor}})},clear:async()=>({status:409,body:{error:'ROUTE_COMMAND_PENDING',commandId:actor}})});
 for(const p of ['', '/:tripId'])assert.deepEqual((await h.run('get',p)).body,{error:'GPS_TRIP_READ_UNAVAILABLE',retryAfter:2});
 const malformed=await h.run('post','/clear');assert.equal(malformed.status,503);assert.deepEqual(malformed.body,{error:'ROUTE_COMMAND_UNAVAILABLE'});assert.equal(malformed.headers['X-GPS-History-Clear'],undefined);
 const denied=await harness().run('delete','');assert.equal(denied.status,409);assert.equal(denied.headers['X-GPS-History-Clear'],undefined);
 const missing=await harness({ready:async()=>false}).run('delete','');assert.equal(missing.status,503);assert.equal(missing.headers['X-GPS-History-Clear'],undefined);
});

test('ordinary list projection marker and requested normalized range are exact and neutral',async()=>{
 const body={vehicleId:v,registration:'fixture',name:'',routeCommandPending:false,routeReviewRequired:false,routeProjectionContract:'suppression-v1',range:'recent',trips:[],warehouseStops:[]};
 const run=body=>harness({reads:{list:async()=>({status:200,body}),detail:async()=>({status:410,body:{error:'TRIP_HIDDEN'}})}}).run('get','');
 assert.deepEqual((await run(body)).body,body);
 const legacy={...body,routeProjectionContract:'legacy-v1'};
 assert.deepEqual((await run(legacy)).body,legacy);
 for(const invalid of [{...body,range:'older'},{...body,routeProjectionContract:'unknown'},{...legacy,routeCommandPending:true},{...body,gateRevision:'1'}]){
  assert.equal((await run(invalid)).status,503);
 }
});
