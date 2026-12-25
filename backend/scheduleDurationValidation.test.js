import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('./server.js',import.meta.url),'utf8');
let validateScheduleDuration;
try{({validateScheduleDuration}=await import('./scheduleDurationValidation.js'));}catch(error){if(error.code!=='ERR_MODULE_NOT_FOUND')throw error;}
const weekId='2026-12-28', aKey='shift_2026-12-28_1', bKey='shift_2026-12-28_2';
const times10={s1:'06:00',e1:'16:00',s2:'20:00',e2:'06:00'}, times12={s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'};
const config10={hours:10,times:times10},config12={hours:12,times:times12};
const valid={weekId,config:config10,shifts:{[aKey]:{shift:1,person:'A'},[bKey]:{shift:2,person:'B'}}};
const mixed={...valid,shifts:{[aKey]:{shift:1,person:'A',startTime:'06:00',endTime:'14:00'},[bKey]:{shift:2,person:'B',startTime:'14:00',endTime:'02:00'}}};
const clone=x=>x==null?x:JSON.parse(JSON.stringify(x));
function harness(initial=valid){
  const routes=new Map(),events=[];let record=clone(initial),transaction=null,proposal={status:'pending',weekKey:weekId,fromDay:0,fromShift:1,toDay:0,toShift:2,fromPerson:'A',toPerson:'B'};
  const client={async query(sql,params=[]){events.push({sql:sql.split(' ')[0],text:sql});
    if(sql==='BEGIN'){transaction={record:clone(record),proposal:clone(proposal)};return {rows:[]};}
    if(sql==='COMMIT'){record=transaction.record;proposal=transaction.proposal;transaction=null;return {rows:[]};}
    if(sql==='ROLLBACK'){transaction=null;return {rows:[]};}
    if(sql.startsWith('SELECT payload FROM documents')&&params[0]==='proposals')return {rows:[{payload:transaction.proposal}]};
    if(sql.includes('FOR UPDATE')&&params[0]==='schedules')return {rows:transaction.record?[{payload:transaction.record,revision:1}]:[]};
    if(sql.startsWith('INSERT INTO documents')&&params[0]==='schedules'){if(!transaction.record)transaction.record=JSON.parse(params[2]);return {rows:[]};}
    if(sql.startsWith('UPDATE documents')){
      if(params[0]==='schedules'){transaction.record=JSON.parse(params[2]);return {rows:[{payload:transaction.record,revision:2,updated_at:'2026-12-25T02:00:00Z'}]};}
      if(params[0]==='proposals'){transaction.proposal=JSON.parse(params[2]);return {rows:[]};}
    }
    throw Error('unhandled query '+sql);
  },release(){events.push({sql:'RELEASE'});}};
  const q=async(sql,params)=>{events.push({sql:sql.split(' ')[0],text:sql});record=JSON.parse(params[2]);return {rows:[{payload:record,doc_id:weekId,revision:2,updated_at:'2026-12-25T02:00:00Z'}]};};
  const app={put:(path,...handlers)=>routes.set('PUT '+path,handlers.at(-1)),patch:(path,...handlers)=>routes.set('PATCH '+path,handlers.at(-1)),post:(path,...handlers)=>routes.set('POST '+path,handlers.at(-1))};
  const get=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
  const code=get("app.put('/api/schedules/:weekId'","// Public read-only weekly schedule")+'\n'+get('async function lockDocument',"app.post('/api/proposals/:proposalId/reject'");
  new Function('app','auth','admin','scheduleWriteLimit','proposalWriteLimit','q','pool','validateScheduleDuration',code)(app,()=>{},()=>{},()=>{},()=>{},q,{connect:async()=>client},validateScheduleDuration);
  const invoke=async(route,body={},params={weekId,proposalId:'mock-proposal'})=>{let response={status:200,body:null};const res={status(n){response.status=n;return this;},json(v){response.body=v;return this;}};await routes.get(route)({body,params,user:{id:'fixture-admin'}},res);return response;};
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
