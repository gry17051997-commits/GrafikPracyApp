import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import crypto from 'node:crypto';
const source=readFileSync(new URL('./server.js',import.meta.url),'utf8');
let validateScheduleDuration,validateScheduleStorePayload;
try{({validateScheduleDuration,validateScheduleStorePayload}=await import('./scheduleDurationValidation.js'));}catch(error){if(error.code!=='ERR_MODULE_NOT_FOUND')throw error;}
const weekId='2026-12-28', aKey='shift_2026-12-28_1', bKey='shift_2026-12-28_2';
const times10={s1:'06:00',e1:'16:00',s2:'20:00',e2:'06:00'}, times12={s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'};
const config10={hours:10,times:times10},config12={hours:12,times:times12};
const valid={weekId,config:config10,shifts:{[aKey]:{shift:1,person:'A'},[bKey]:{shift:2,person:'B'}}};
const mixed={...valid,shifts:{[aKey]:{shift:1,person:'A',startTime:'06:00',endTime:'14:00'},[bKey]:{shift:2,person:'B',startTime:'14:00',endTime:'02:00'}}};
const clone=x=>x==null?x:JSON.parse(JSON.stringify(x));
function harness(initial=valid,opts={}){
  const routes=new Map(),events=[];let record=clone(initial),transaction=null,proposal={status:'pending',weekKey:weekId,fromDay:0,fromShift:1,toDay:0,toShift:2,fromPerson:'A',toPerson:'B'};
  const client={async query(sql,params=[]){events.push({sql:sql.split(' ')[0],text:sql});
    if(sql==='BEGIN'){transaction={record:clone(record),proposal:clone(proposal)};return {rows:[]};}
    if(sql==='COMMIT'){record=transaction.record;proposal=transaction.proposal;transaction=null;return {rows:[]};}
    if(sql==='ROLLBACK'){transaction=null;return {rows:[]};}
    if(sql.startsWith('SELECT payload FROM documents')&&params[0]==='proposals')return {rows:[{payload:transaction.proposal}]};
    if(sql.includes('FOR UPDATE')&&params[0]==='schedules')return {rows:transaction.record?[{payload:transaction.record,revision:1}]:[]};
    if(sql.startsWith('INSERT INTO documents')&&params[0]==='schedules'){
      if(opts.insertRace&&!transaction.record){record=clone(opts.insertRace);transaction.record=clone(record);return {rows:[]};}
      if(!transaction.record){transaction.record=JSON.parse(params[2]);return {rows:sql.includes('RETURNING')?[{payload:transaction.record,doc_id:params[1],revision:1,updated_at:'2026-12-25T02:00:00Z'}]:[]};}
      return {rows:[]};}
    if(sql.startsWith('UPDATE documents')){
      if(params[0]==='schedules'){transaction.record=JSON.parse(params[2]);return {rows:[{payload:transaction.record,doc_id:params[1],revision:2,updated_at:'2026-12-25T02:00:00Z'}]};}
      if(params[0]==='proposals'){transaction.proposal=JSON.parse(params[2]);return {rows:[]};}
    }
    throw Error('unhandled query '+sql);
  },release(){events.push({sql:'RELEASE'});}};
  const q=async(sql,params)=>{events.push({sql:sql.split(' ')[0],text:sql});
    if(sql.startsWith('SELECT payload,revision'))return {rows:record?[{payload:record,revision:1}]:[]};
    const payload=typeof params[2]==='string'?JSON.parse(params[2]):params[2];
    record=sql.includes('documents.payload ||')&&record?{...record,...payload}:payload;
    return {rows:[{payload:record,doc_id:params[1],revision:2,updated_at:'2026-12-25T02:00:00Z'}]};};
  const app={put:(path,...handlers)=>routes.set('PUT '+path,handlers.at(-1)),patch:(path,...handlers)=>routes.set('PATCH '+path,handlers.at(-1)),post:(path,...handlers)=>routes.set('POST '+path,handlers.at(-1))};
  const get=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
  const genericStart=source.includes('async function putValidatedScheduleStore')?'async function putValidatedScheduleStore':"app.put('/api/store/:collection/:id'";
  const code=get("app.put('/api/schedules/:weekId'","// Public read-only weekly schedule")+'\n'+get('async function lockDocument',"app.post('/api/proposals/:proposalId/reject'")+'\n'+get(genericStart,"app.delete('/api/store/:collection/:id'");
  new Function('app','auth','admin','scheduleWriteLimit','proposalWriteLimit','q','pool','validateScheduleDuration','validateScheduleStorePayload','assertCollectionName','canStoreWrite','validateWarehouseGeoPayload','crypto',code)(app,()=>{},()=>{},()=>{},()=>{},q,{connect:async()=>client},validateScheduleDuration,validateScheduleStorePayload,()=>{},(_,user)=>user.role==='admin',()=>({valid:true}),crypto);
  const invoke=async(route,body={},params={weekId,proposalId:'mock-proposal'},query={},role='admin')=>{let response={status:200,body:null};const res={status(n){response.status=n;return this;},json(v){response.body=v;return this;}};await routes.get(route)({body,params,query,user:{id:'fixture-admin',role}},res);return response;};
  return {invoke,events,get record(){return record;},get proposal(){return proposal;}};
}
const PATCH='PATCH /api/schedules/:weekId/patch', PUT='PUT /api/schedules/:weekId', APPROVE='POST /api/proposals/:proposalId/approve';

test('canonical PUT refuses a mixed 8h/12h plan under common 10h without mutation',async()=>{
  const h=harness();const r=await h.invoke(PUT,{payload:mixed});assert.equal(r.status,400);assert.equal(r.body.error,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.deepEqual(h.record,valid);assert.equal(h.events.length,0);
});
test('canonical PUT accepts an equal-length 10h plan with different starts and midnight',async()=>{
  const h=harness();const doc={...valid,shifts:{[aKey]:{person:'A',startTime:'08:00',endTime:'18:00'},[bKey]:{person:'B',startTime:'20:00',endTime:'06:00'}}};assert.equal((await h.invoke(PUT,{payload:doc})).status,200);assert.deepEqual(h.record,doc);
});
test('PATCH rejects a single invalid slot and rolls back, before UPDATE',async()=>{
  const h=harness();const r=await h.invoke(PATCH,{slots:{[aKey]:mixed.shifts[aKey]},expectedSlots:{[aKey]:valid.shifts[aKey]}});
  assert.equal(r.status,400);assert.deepEqual(h.record,valid);assert.ok(h.events.some(e=>e.sql==='ROLLBACK'));assert.ok(!h.events.some(e=>e.sql==='UPDATE'||e.sql==='COMMIT'));
});
test('PATCH validates the final config together with unchanged per-shift overrides',async()=>{
  const initial={...valid,shifts:{...valid.shifts,[aKey]:{person:'A',startTime:'08:00',endTime:'18:00'}}};
  const h=harness(initial);const r=await h.invoke(PATCH,{slots:{},config:config12,expectedConfig:config10});assert.equal(r.status,400);assert.deepEqual(h.record,initial);
});
test('PATCH allows a deliberate valid 12h common plan updated atomically',async()=>{
  const h=harness();const r=await h.invoke(PATCH,{slots:{[aKey]:{person:'A',startTime:'07:00',endTime:'19:00'}},expectedSlots:{[aKey]:valid.shifts[aKey]},config:config12,expectedConfig:config10});assert.equal(r.status,200);assert.equal(h.record.config.hours,12);assert.equal(h.record.shifts[aKey].endTime,'19:00');assert.ok(h.events.some(e=>e.sql==='COMMIT'));
});
test('PATCH creating missing document with invalid plan rolls back placeholder insert',async()=>{
  const h=harness(null);const r=await h.invoke(PATCH,{createIfMissing:true,slots:{[aKey]:mixed.shifts[aKey]},expectedSlots:{},config:config10});assert.equal(r.status,400);assert.equal(h.record,null);assert.ok(h.events.some(e=>e.sql==='ROLLBACK'));
});
test('proposal swap cannot rewrite an invalid historic plan; both updates roll back',async()=>{
  const h=harness(mixed);const r=await h.invoke(APPROVE,{weekId,fromKey:aKey,toKey:bKey});assert.equal(r.status,400);assert.deepEqual(h.record,mixed);assert.equal(h.proposal.status,'pending');assert.ok(!h.events.some(e=>e.sql==='UPDATE'||e.sql==='COMMIT'));
});
test('proposal swap on a valid plan retains times and commits both shifts and proposal',async()=>{
  const h=harness();const r=await h.invoke(APPROVE,{weekId,fromKey:aKey,toKey:bKey});assert.equal(r.status,200);assert.equal(h.record.shifts[aKey].person,'B');assert.equal(h.record.config.hours,10);assert.equal(h.proposal.status,'approved');
});
test('occupied legacy plan with unknown system is rejected without guessing',async()=>{
  const h=harness();const r=await h.invoke(PUT,{payload:{weekId,shifts:valid.shifts}});assert.equal(r.status,400);assert.deepEqual(h.record,valid);
});
test('unoccupied schedule with known system is valid, and legacy hours-only uses its existing defaults',async()=>{
  const h=harness();const doc={weekId,config:{hours:10},shifts:{[aKey]:{person:null},[bKey]:{person:null}}};assert.equal((await h.invoke(PUT,{payload:doc})).status,200);assert.deepEqual(h.record,doc);
});
test('stale PATCH conflict remains 409 before validating incompatible requested times',async()=>{
  const h=harness();const r=await h.invoke(PATCH,{slots:{[aKey]:mixed.shifts[aKey]},expectedSlots:{[aKey]:{person:'C'}}});assert.equal(r.status,409);assert.deepEqual(h.record,valid);
});

test('canonical PUT rejects non-HH:MM values even when a malformed override is falsy',async()=>{
  const h=harness();const doc={...valid,shifts:{...valid.shifts,[aKey]:{person:'A',startTime:0,endTime:'16:00'}}};const r=await h.invoke(PUT,{payload:doc});assert.equal(r.status,400);assert.equal(r.body.error,'SCHEDULE_TIME_INVALID');assert.deepEqual(h.record,valid);
});
test('canonical PUT rejects zero duration and malformed midnight spelling',async()=>{
  for(const endTime of ['06:00','24:00','16:75']){const h=harness();const doc={...valid,shifts:{...valid.shifts,[aKey]:{person:'A',startTime:'06:00',endTime}}};assert.equal((await h.invoke(PUT,{payload:doc})).status,400);assert.deepEqual(h.record,valid);}
});
test('canonical PUT rejects an unsupported new 8h system and incorrect weekly defaults',async()=>{
  for(const conf of [{hours:8,times:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'}},{hours:10,times:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'02:00'}}]){const h=harness();assert.equal((await h.invoke(PUT,{payload:{...valid,config:conf}})).status,400);assert.deepEqual(h.record,valid);}
});
test('legacy week representation accepted with explicit common system, rejected with mixed slots',async()=>{
  const legacy={weekId,config:config10,week:[{shifts:[{person:'A',startTime:'08:00',endTime:'18:00'},{person:'B',startTime:'20:00',endTime:'06:00'}]}]};const h=harness();assert.equal((await h.invoke(PUT,{payload:legacy})).status,200);
  const bad={...legacy,week:[{shifts:[{person:'A',startTime:'06:00',endTime:'14:00'}]}]};assert.equal((await h.invoke(PUT,{payload:bad})).status,400);assert.deepEqual(h.record,legacy);
});
test('canonical map takes precedence over stale legacy week shadow after patch',async()=>{
  const initial={...valid,week:[{shifts:[{person:'OLD',startTime:'06:00',endTime:'14:00'}]}]};const h=harness(initial);const r=await h.invoke(PATCH,{slots:{[aKey]:{person:'A',startTime:'07:00',endTime:'17:00'}},expectedSlots:{[aKey]:valid.shifts[aKey]}});assert.equal(r.status,200);assert.deepEqual(h.record.week,initial.week);
});

const STORE_PUT='PUT /api/store/:collection/:id',STORE_POST='POST /api/store/:collection';
const scheduleParams={collection:'schedules',id:weekId};
test('generic schedule PUT shallow merge validates final plan under transaction, rejects before UPDATE',async()=>{
  const h=harness();const r=await h.invoke(STORE_PUT,{payload:{shifts:mixed.shifts}},scheduleParams);
  assert.equal(r.status,400);assert.equal(r.body.error,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.deepEqual(h.record,valid);assert.ok(h.events.some(e=>e.sql==='ROLLBACK'));assert.ok(!h.events.some(e=>e.sql==='UPDATE'||e.sql==='COMMIT'));
});
test('generic schedule PUT valid merge retains config and returns committed payload',async()=>{
  const h=harness();const shifts={[aKey]:{person:'A',startTime:'08:00',endTime:'18:00'}};const r=await h.invoke(STORE_PUT,{payload:{shifts},expectedRevision:1},scheduleParams);
  assert.equal(r.status,200);assert.deepEqual(h.record,{...valid,shifts});assert.deepEqual(r.body.data,h.record);assert.ok(h.events.some(e=>e.sql==='COMMIT'));
});
test('generic schedule PUT without a known system rejects occupied first write before insert',async()=>{
  const competitor={...valid,config:config12};const h=harness(null,{insertRace:competitor});const doc={weekId,config:config10,shifts:{[aKey]:{person:'A',startTime:'07:00',endTime:'17:00'}}};
  // A standalone occupied first write has no known system; fail before insert.
  const r=await h.invoke(STORE_PUT,{payload:{weekId,shifts:doc.shifts}},scheduleParams);
  // Without a known system a new occupied document also fails; either way no insert/update is committed.
  assert.equal(r.status,400);assert.notDeepEqual(h.record,{weekId,shifts:doc.shifts});assert.ok(!h.events.some(e=>e.sql==='COMMIT'||e.sql==='UPDATE'));
});
test('generic schedule PUT race with valid standalone partial config re-locks competitor before merge',async()=>{
  const competitor={...valid,config:config12,shifts:{[aKey]:{person:'A',startTime:'06:00',endTime:'18:00'}}};
  const h=harness(null,{insertRace:competitor});const r=await h.invoke(STORE_PUT,{payload:{weekId,config:config10}},scheduleParams);
  assert.equal(r.status,400);assert.equal(r.body.error,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.deepEqual(h.record,competitor);assert.ok(!h.events.some(e=>e.sql==='UPDATE'||e.sql==='COMMIT'));
});
test('generic schedule PUT preserves expectedRevision conflict and rejects non-admin before transaction',async()=>{
  const h=harness();assert.equal((await h.invoke(STORE_PUT,{payload:{config:config12},expectedRevision:2},scheduleParams)).status,409);assert.deepEqual(h.record,valid);
  const denied=harness();assert.equal((await denied.invoke(STORE_PUT,{payload:{config:config12}},scheduleParams,{},'employee')).status,403);assert.deepEqual(denied.record,valid);
});
test('generic POST refuses an invalid schedule and does not insert',async()=>{
  const h=harness(null);const r=await h.invoke(STORE_POST,{payload:mixed},{collection:'schedules'});assert.equal(r.status,400);assert.equal(h.record,null);assert.ok(!h.events.some(e=>e.sql==='INSERT'));
});
test('legacy main requires explicit per-week system and preserves valid week data',async()=>{
  const old={weeks:{[weekId]:[{shifts:[{person:'A',startTime:'06:00',endTime:'16:00'}]}]},weekConfigs:{[weekId]:config10},hours:10};
  const h=harness(old),missing={weeks:{'2027-01-04':[{shifts:[{person:'B',startTime:'06:00',endTime:'16:00'}]}]}};const r=await h.invoke(STORE_PUT,{payload:missing},{collection:'schedules',id:'main'});assert.equal(r.status,400);assert.equal(r.body.error,'SCHEDULE_SYSTEM_REQUIRED');assert.deepEqual(h.record,old);
});
test('legacy main valid equal systems may differ between weeks; does not rewrite either',async()=>{
  const legacy={weeks:{[weekId]:[{shifts:[{person:'A'}]}],'2027-01-04':[{shifts:[{person:'B',startTime:'18:00',endTime:'06:00'}]}]},weekConfigs:{[weekId]:config10,'2027-01-04':config12}};
  const h=harness(null);const r=await h.invoke(STORE_PUT,{payload:legacy},{collection:'schedules',id:'main'},{merge:'false'});assert.equal(r.status,200);assert.deepEqual(h.record,legacy);
});
test('non-schedule generic store retains original behavior and does not route into schedule validator',async()=>{
  const h=harness({hours:10});const r=await h.invoke(STORE_PUT,{payload:{hours:8}},{collection:'settings',id:'main'});assert.equal(r.status,200);assert.deepEqual(h.record,{hours:8});assert.ok(!h.events.some(e=>e.sql==='BEGIN'));
});

test('generic valid first-insert race preserves the competitor slots during a valid shallow merge',async()=>{
  const competitor={...valid,shifts:{[aKey]:{person:'A',startTime:'08:00',endTime:'18:00'},[bKey]:{person:'B'}}};
  const h=harness(null,{insertRace:competitor});const r=await h.invoke(STORE_PUT,{payload:{weekId,config:config10}},scheduleParams);
  assert.equal(r.status,200);assert.deepEqual(h.record.shifts,competitor.shifts);assert.ok(h.events.filter(e=>e.text?.includes('FOR UPDATE')).length>=2);assert.ok(h.events.some(e=>e.sql==='COMMIT'));
});
test('generic valid first write returns revision 1 without running a second update',async()=>{
  const h=harness(null);const r=await h.invoke(STORE_PUT,{payload:valid},scheduleParams);assert.equal(r.status,200);assert.equal(r.body.revision,1);assert.deepEqual(h.record,valid);assert.ok(!h.events.some(e=>e.sql==='UPDATE'));
});
test('generic POST valid schedule keeps original create response',async()=>{
  const h=harness(null);const r=await h.invoke(STORE_POST,{payload:valid},{collection:'schedules'});assert.equal(r.status,201);assert.equal(r.body.revision,1);assert.deepEqual(h.record,valid);
});
test('generic schedule malformed payload cannot silently erase previous record',async()=>{
  const h=harness();const r=await h.invoke(STORE_PUT,{payload:null},scheduleParams,{merge:'false'});assert.equal(r.status,400);assert.deepEqual(h.record,valid);assert.ok(!h.events.some(e=>e.sql==='UPDATE'||e.sql==='INSERT'));
});

// Only the explicitly isolated localhost CI service is eligible; never use a
// generic DATABASE_URL here. The temp table lives on one connection and does
// not touch the real documents table or a production database.
function isolatedTestDatabase(){
  try{const u=new URL(process.env.GPS_TEST_DATABASE_URL||'');return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u.toString():null;}catch{return null;}
}
const isolatedDatabase=isolatedTestDatabase();
test('isolated PostgreSQL preserves actual row and revision on invalid PATCH and generic merge',{skip:!isolatedDatabase},async t=>{
  const {default:pg}=await import('pg');const pool=new pg.Pool({connectionString:isolatedDatabase});const client=await pool.connect();t.after(async()=>{client.release();await pool.end();});
  await client.query('CREATE TEMP TABLE documents(collection_name TEXT,doc_id TEXT,payload JSONB NOT NULL,revision INTEGER NOT NULL DEFAULT 1,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_by TEXT,PRIMARY KEY(collection_name,doc_id))');
  const routes=new Map(),app={put:(path,...handlers)=>routes.set('PUT '+path,handlers.at(-1)),patch:(path,...handlers)=>routes.set('PATCH '+path,handlers.at(-1)),post:(path,...handlers)=>routes.set('POST '+path,handlers.at(-1))};
  const get=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
  const code=get("app.put('/api/schedules/:weekId'","// Public read-only weekly schedule")+'\n'+get('async function lockDocument',"app.post('/api/proposals/:proposalId/reject'")+'\n'+get('async function putValidatedScheduleStore',"app.delete('/api/store/:collection/:id'");
  const q=(sql,params)=>client.query(sql,params);
  new Function('app','auth','admin','scheduleWriteLimit','proposalWriteLimit','q','pool','validateScheduleDuration','validateScheduleStorePayload','assertCollectionName','canStoreWrite','validateWarehouseGeoPayload','crypto',code)(app,()=>{},()=>{},()=>{},()=>{},q,{connect:async()=>({query:q,release:()=>{}})},validateScheduleDuration,validateScheduleStorePayload,()=>{},(_,user)=>user.role==='admin',()=>({valid:true}),crypto);
  const invoke=async(route,body,params)=>{let response={status:200,body:null};const res={status(n){response.status=n;return this;},json(v){response.body=v;return this;}};await routes.get(route)({body,params,query:{},user:{id:'fixture-admin',role:'admin'}},res);return response;};
  const before=await invoke(STORE_PUT,{payload:valid},scheduleParams);assert.equal(before.status,200);assert.equal(before.body.revision,1);
  const invalidGeneric=await invoke(STORE_PUT,{payload:{shifts:mixed.shifts}},scheduleParams);assert.equal(invalidGeneric.status,400);
  const invalidPatch=await invoke(PATCH,{slots:{[aKey]:mixed.shifts[aKey]},expectedSlots:{[aKey]:valid.shifts[aKey]}},{weekId});assert.equal(invalidPatch.status,400);
  const result=await q('SELECT payload,revision FROM documents WHERE collection_name=$1 AND doc_id=$2',['schedules',weekId]);assert.deepEqual(result.rows,[{payload:valid,revision:1}]);
  const success=await invoke(PATCH,{slots:{[aKey]:{person:'A',startTime:'08:00',endTime:'18:00'}},expectedSlots:{[aKey]:valid.shifts[aKey]}},{weekId});assert.equal(success.status,200);assert.equal(success.body.revision,2);
});
