import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {TripReadUnavailable} from './tripReadDb.js';

const v='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000002';
const list='/api/gps/:vehicleId/trips',previewPath=list+'/:tripId/suppression-preview';
async function routeHarness(){
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  const clearStart=server.indexOf('const clearGpsTripHistory=');
  const clearEnd=server.indexOf("app.get('/api/gps/:vehicleId/trips/:tripId'",clearStart);
  const previewStart=server.indexOf("app.get('/api/gps/:vehicleId/trips/:tripId/suppression-preview'");
  const previewEnd=server.indexOf('// Compatibility routes',previewStart);
  assert.ok(clearStart>=0&&clearEnd>clearStart&&previewStart>clearEnd&&previewEnd>previewStart,'read-only preview route not wired');
  const routes=new Map(),calls=[];
  const auth=()=>{},admin=()=>{},suppressionPreviewLimit=()=>{};
  const app={get:(path,...handlers)=>routes.set('GET '+path,handlers),post:(path,...handlers)=>routes.set('POST '+path,handlers),delete:(path,...handlers)=>routes.set('DELETE '+path,handlers)};
  const tripReadDb={read:async(work,options)=>{calls.push(['isolation',options]);return work('query-placeholder');}};
  const withTripHistorySlot=handler=>handler;
  const validSuppressionPreviewRequest=()=>true;
  const hashToken=raw=>raw==='fixture-token'?'fixture-hash':'bad-token';
  const getSuppressionGeneratorRevision=async()=> 'generator';
  const readSuppressionPreviewSnapshot=async value=>{calls.push(['snapshot',value]);return {vehicleId:v};};
  const deriveSuppressionPreview=(snapshot,value)=>{calls.push(['derived',snapshot,value]);return {status:200,body:{eligibility:'PREVIEW_ONLY',mutationEnabled:false}};};
  new Function('app','auth','admin','suppressionPreviewLimit','withTripHistorySlot','tripReadDb','validSuppressionPreviewRequest','hashToken',
    'getSuppressionGeneratorRevision','readSuppressionPreviewSnapshot','deriveSuppressionPreview','TripReadUnavailable',
    server.slice(clearStart,clearEnd)+server.slice(previewStart,previewEnd))(app,auth,admin,suppressionPreviewLimit,withTripHistorySlot,tripReadDb,
    validSuppressionPreviewRequest,hashToken,getSuppressionGeneratorRevision,readSuppressionPreviewSnapshot,deriveSuppressionPreview,TripReadUnavailable);
  async function invoke(path){
    const stack=routes.get(path);assert.ok(stack,path);assert.equal(stack[0],auth);assert.equal(stack[1],admin);
    const out={statusCode:200};await stack.at(-1)({params:{vehicleId:v,tripId:'trip-20'},user:{id:actor,role:'admin'},
      headers:{authorization:'Bearer fixture-token'},query:{range:'recent'}},{
      set(){},status(code){out.statusCode=code;return this;},json(body){out.body=body;return this;}
    });return out;
  }
  return {invoke,calls,server,routes};
}
test('legacy bulk clear routes are fail-closed, preview is admin-authenticated and issues only repeatable read',async()=>{
  const {invoke,calls,routes,server}=await routeHarness();
  for(const path of ['POST '+list+'/clear','DELETE '+list]){
    const response=await invoke(path);assert.equal(response.statusCode,409);
    assert.deepEqual(response.body,{error:'GPS_HISTORY_CLEAR_UPGRADE_REQUIRED',mutationEnabled:false});
  }
  assert.equal(calls.length,0);
  const result=await invoke('GET '+previewPath);assert.equal(result.statusCode,200);assert.equal(result.body.mutationEnabled,false);
  assert.deepEqual(calls[0],['isolation',{repeatable:true}]);assert.equal(calls[1][1].actorId,actor);assert.equal(calls[1][1].tokenHash,'fixture-hash');
  assert.equal(calls[2][2].range,'recent');
  assert.equal(routes.has('POST '+previewPath),false);assert.equal(routes.has('DELETE '+previewPath),false);
  assert.match(server,/gpsHistoryClear:\[\],gpsHistoryClearRevision:'disabled',gpsTripSuppressionMutation:false/);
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
