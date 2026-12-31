import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveSuppressionPreview} from './tripSuppressionPreview.js';
import {makeSuppressionPreview,suppressOne,restoreOne,projectSuppression,fetchProjection,withSuppressionWrite} from './tripSuppressionWrite.js';

import * as reserved from './tripSuppressionWrite.js';
const {deriveReservedHideIntent,executeReservedHide,deriveReservedRestoreIntent,executeReservedRestore,previewReservedRoute}=reserved;
const v='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
const token='a'.repeat(64),generator='b'.repeat(64);
const t=Date.parse('2026-01-01T10:00:00Z'),at=s=>new Date(t+s*1000).toISOString();
const asOf=at(3600),recentFrom=new Date(Date.parse(asOf)-30*86400000).toISOString(),olderFrom=new Date(Date.parse(asOf)-400*86400000).toISOString();
const request={vehicleId:v,tripId:'trip-20',range:'recent'};
const point=(id,s,lat,speed,driver='P')=>({
  id:String(id),vehicle_id:v,latitude:lat,longitude:17.1,accuracy:5,altitude:100,speed,heading:90,
  observed_at:at(s),received_at:at(s),observed_text:at(s),received_text:at(s),
  driver_key:driver,driver_name:driver==='P'?'Fixture P':'Fixture M',driver_color:null,
  shift_date:'2026-01-01',shift_number:1,shift_started_at:null,shift_ended_at:null,
  shift_started_text:null,shift_ended_text:null,point_id:'fixture-'+id
});
const raw=()=>[point(10,-60,51.09,0,'M'),point(20,0,51.1,10),point(21,60,51.106,10),
  ...[0,100,200,300,400,500,600].map((s,i)=>point(22+i,70+s,51.106,0))];
const snapshot=(patch={})=>({vehicleId:v,asOf,recentFrom,olderFrom,rawRows:raw(),warehouseGeo:{},geoRevision:'c'.repeat(64),...patch});

const idempotencyKey='00000000-0000-4000-8000-000000000022';
const context={...request,actorId:actor,tokenHash:token,generatorRevision:generator,readVisibleRows:async query=>(await query('SELECT visible fixture rows')).rows};
function fixture(){
  let source=raw(),ledger=[],validActor=true,snapshotClock=asOf,expireOnVisible=false;const calls=[];
  const query=async(sql,params)=>{
    calls.push(sql);
    if(sql.includes('JOIN sessions'))return {rows:validActor?[{id:actor}]:[]};
    if(sql.includes('FROM vehicles'))return {rows:[{id:v}]};
    if(sql.includes('pg_class'))return {rows:[{asOf:snapshotClock,recentFrom,olderFrom,rawReadUnfiltered:true,repeatableReadOnly:true}]};
    if(sql==='SELECT visible fixture rows'){if(expireOnVisible)validActor=false;return {rows:source};}
    if(sql.includes('WITH endpoints AS')){
      const sorted=source.slice().sort((a,b)=>Date.parse(a.observed_at)-Date.parse(b.observed_at)||Number(a.id)-Number(b.id));
      const left=sorted.findIndex(row=>row.id===params[1]),right=sorted.findIndex(row=>row.id===params[2]);
      const ends=[sorted[left],sorted[right]];
      if(ends.some(endpoint=>endpoint&&source.some(row=>Date.parse(row.observed_at)===Date.parse(endpoint.observed_at)&&row.observed_text!==endpoint.observed_text)))return {rows:[]};
      return {rows:left>=0&&right>=left?sorted.slice(left,right+1).slice(0,params[3]):[]};
    }
    if(sql.includes('FROM gps_history'))return {rows:source};
    if(sql.includes('warehouseZones'))return {rows:[]};
    if(sql.startsWith('SELECT COUNT(*)::text'))return {rows:[{count:String(ledger.length),generation:String(ledger.reduce((sum,row)=>sum+Number(row.revision),0))}]};
    if(sql.startsWith('SELECT * FROM gps_trip_suppressions WHERE vehicle_id=$1 AND restored_at'))return {rows:ledger.filter(x=>x.restored_at==null)};
    if(sql.startsWith('SELECT * FROM gps_trip_suppressions WHERE id=$1'))return {rows:ledger.filter(x=>x.id===params[0])};
    if(sql.startsWith('SELECT * FROM gps_trip_suppressions WHERE vehicle_id=$1 AND id=$2'))return {rows:ledger.filter(x=>x.vehicle_id===params[0]&&x.id===params[1])};
    if(sql.startsWith('INSERT INTO gps_trip_suppressions')){
      const keys=['id','vehicle_id','trip_anchor_id','started_at','ended_at','evidence','membership_fingerprint','selection_fingerprint','source_snapshot_revision','group_source_revision','geofence_revision','generator_revision','created_by'];
      const row=Object.fromEntries(keys.map((k,i)=>[k,params[i]]));row.evidence=JSON.parse(row.evidence);row.revision='1';ledger.push(row);return {rows:[row]};
    }
    if(sql.startsWith('UPDATE gps_trip_suppressions')){
      const row=ledger.find(x=>x.vehicle_id===params[0]&&x.id===params[1]&&!x.restored_at);
      if(!row)return {rows:[]};row.restored_at=asOf;row.restored_by=params[2];row.revision='2';return {rows:[row]};
    }
    throw Error('unexpected SQL '+sql);
  };
  return {query,calls,ledger,get raw(){return source;},set raw(x){source=x;},revoke(){validActor=false;},expireDuringRead(){expireOnVisible=true;},advanceClock(ms){snapshotClock=new Date(Date.parse(asOf)+ms).toISOString();}};
}
async function preview(f){
  const out=await makeSuppressionPreview(f.query,context);assert.equal(out.status,200,JSON.stringify(out));assert.equal(out.body.mutationEnabled,true);return out.body;
}
const command=p=>({...context,idempotencyKey,proofRevision:p.proofRevision,confirmation:'SUPPRESS_ONE_ROUTE'});
test('single suppress is exact, audited and idempotent; restoration CAS and safe replay',async()=>{
  const f=fixture(),p=await preview(f),c=command(p),before=JSON.stringify(f.raw);
  const a=await suppressOne(f.query,c);assert.equal(a.status,200,JSON.stringify(a));assert.equal(a.body.id,idempotencyKey);assert.equal(f.ledger.length,1);
  assert.equal(f.ledger[0].created_by,actor);assert.equal(f.ledger[0].evidence.members.length,p.pointCount);
  assert.equal((await suppressOne(f.query,c)).body.replayed,true);assert.equal(f.ledger.length,1);
  assert.equal((await suppressOne(f.query,{...c,proofRevision:'f'.repeat(64)})).body.error,'ROUTE_IDEMPOTENCY_CONFLICT');
  assert.equal(JSON.stringify(f.raw),before);
  const restore={...context,id:idempotencyKey,expectedRevision:'1',confirmation:'RESTORE_ONE_ROUTE'};
  assert.equal((await restoreOne(f.query,{...restore,expectedRevision:'2'})).status,400);
  const r=await restoreOne(f.query,restore);assert.equal(r.body.restored,true);assert.equal(r.body.revision,'2');
  assert.equal(f.ledger[0].restored_by,actor);assert.equal((await restoreOne(f.query,restore)).body.replayed,true);
  assert.equal((await suppressOne(f.query,c)).body.restored,true);
});
test('create→restore never makes an old distinct-key preview or projection generation current again',async()=>{
  const f=fixture(),p=await preview(f),c=command(p);
  const before=await fetchProjection(f.query,v,'recent',generator,f.raw);
  assert.equal((await suppressOne(f.query,c)).status,200);
  const hidden=await fetchProjection(f.query,v,'recent',generator,f.raw);
  assert.ok(hidden.hidden.has('trip-20'));
  assert.equal((await restoreOne(f.query,{...context,id:idempotencyKey,expectedRevision:'1',confirmation:'RESTORE_ONE_ROUTE'})).status,200);
  const restored=await fetchProjection(f.query,v,'recent',generator,f.raw);
  assert.equal(restored.hidden.size,0);
  const stale=await suppressOne(f.query,{...c,idempotencyKey:other});
  assert.equal(stale.status,409,JSON.stringify(stale));assert.equal(stale.body.error,'ROUTE_SELECTION_STALE');
  assert.notEqual(before.revision,restored.revision);assert.notEqual(hidden.revision,restored.revision);
  assert.equal(f.ledger.length,1);
  const fresh=command(await preview(f));assert.equal((await suppressOne(f.query,{...fresh,idempotencyKey:other})).status,200);
});
test('stale selection, invalid confirmation and revoked session never write',async()=>{
  const f=fixture(),c=command(await preview(f));
  assert.equal((await suppressOne(f.query,{...c,confirmation:'wrong'})).status,400);
  f.raw=f.raw.map((r,i)=>i===0?{...r,latitude:51.091}:r);
  assert.equal((await suppressOne(f.query,c)).body.error,'ROUTE_SELECTION_STALE');assert.equal(f.ledger.length,0);
  f.revoke();assert.equal((await suppressOne(f.query,c)).status,403);assert.equal(f.ledger.length,0);
});
test('preview is session-bound and automatically expires within five minutes',async()=>{
  const f=fixture(),p=await preview(f),c=command(p);
  assert.ok(Date.parse(p.expiresAt)-Date.parse(asOf)<=300000);
  assert.equal((await suppressOne(f.query,{...c,tokenHash:'d'.repeat(64)})).body.error,'ROUTE_SELECTION_STALE');
  f.advanceClock(301000);assert.equal((await suppressOne(f.query,c)).body.error,'ROUTE_SELECTION_STALE');assert.equal(f.ledger.length,0);
});
test('unrelated >20k retained fixes do not stale a confirmed group or resurrect it after suppression',async()=>{
  const f=fixture(),p=await preview(f),c=command(p);
  const unrelated=Array.from({length:20001},(_,i)=>point(1000+i,1000+i/10,51.106,0,'N'));
  const earlier=Array.from({length:100},(_,i)=>point(22000+i,-10000+i,51.09,0,'M'));
  f.raw=[...earlier,...f.raw,...unrelated];
  assert.equal((await preview(f)).proofRevision,p.proofRevision);
  const write=await suppressOne(f.query,c);assert.equal(write.status,200,JSON.stringify(write));
  const projected=await fetchProjection(f.query,v,'recent',generator,f.raw);
  assert.ok(projected.hidden.has('trip-20'));assert.equal(projected.reviewRequired,false);
});
test('two active exact groups share one ordinary-window projection; a late relevant correction resurfaces only its own group',async()=>{
  const f=fixture(),shift=1200*1000;
  const second=raw().map(row=>{const observed=new Date(Date.parse(row.observed_at)+shift).toISOString();return {...row,id:String(Number(row.id)+100),observed_at:observed,received_at:observed,observed_text:observed,received_text:observed,point_id:'second-'+row.id};});
  f.raw=[...f.raw,...second];
  assert.equal((await suppressOne(f.query,command(await preview(f)))).status,200);
  const secondContext={...context,tripId:'trip-120'};
  const secondProof=await makeSuppressionPreview(f.query,secondContext);assert.equal(secondProof.status,200,JSON.stringify(secondProof));
  assert.equal((await suppressOne(f.query,{...secondContext,idempotencyKey:other,proofRevision:secondProof.body.proofRevision,confirmation:'SUPPRESS_ONE_ROUTE'})).status,200);
  const visible=await fetchProjection(f.query,v,'recent',generator,f.raw);
  assert.deepEqual([...visible.hidden].sort(),['trip-120','trip-20']);assert.equal(visible.reviewRequired,false);
  f.raw=f.raw.map(row=>row.id==='110'?{...row,latitude:51.091}:row);
  const changed=await fetchProjection(f.query,v,'recent',generator,f.raw);
  assert.deepEqual([...changed.hidden],['trip-20']);assert.equal(changed.reviewRequired,true);
});
test('older supported group remains scoped to its exact actual window',async()=>{
  const f=fixture(),delta=40*86400000;
  f.raw=raw().map(row=>{const observed=new Date(Date.parse(row.observed_at)-delta).toISOString();return {...row,observed_at:observed,received_at:observed,observed_text:observed,received_text:observed};});
  const older={...context,range:'older'};
  const p=await makeSuppressionPreview(f.query,older);assert.equal(p.status,200,JSON.stringify(p));
  assert.equal((await suppressOne(f.query,{...older,idempotencyKey,proofRevision:p.body.proofRevision,confirmation:'SUPPRESS_ONE_ROUTE'})).status,200);
  assert.equal((await fetchProjection(f.query,v,'older',generator,f.raw)).hidden.has('trip-20'),true);
  const recent=await fetchProjection(f.query,v,'recent',generator,[]);assert.equal(recent.hidden.size,0);assert.equal(recent.reviewRequired,false);
});
test('actual warehouse dwell closure and arrival are both server witnesses, not inferred right-edge clipping',async()=>{
  const f=fixture(),w=(id,s,lat,lon,speed,driver='P')=>({...point(id,s,lat,speed,driver),longitude:lon});
  f.raw=[w(10,-60,50.9989,16.9647,0,'M'),w(20,0,50.9989,16.9647,10),w(21,60,50.9968,16.9565,10),
    w(22,120,50.9947,16.9484,10),...[0,100,200,300,400,500,600].map((s,i)=>w(23+i,130+s,50.9947,16.9484,0))];
  const p=await makeSuppressionPreview(f.query,context);assert.equal(p.status,200,JSON.stringify(p));
  assert.equal(p.internal.boundaries.closure.kind,'warehouse_dwell');assert.equal(p.internal.boundaries.closure.id,'29');
  assert.equal(p.internal.boundaries.right.id,'29');
  assert.equal((await makeSuppressionPreview(f.query,{...context,readVisibleRows:async()=>f.raw.slice(0,-1)})).status,409);
});
test('target proof confirms same exact timestamp ordering, rejects ambiguous sub-ms ordering and verifies contiguous tuple bounds',async()=>{
  const f=fixture(),a=point(200,30,51.103,10),b=point(201,30,51.1031,10);
  f.raw=[...f.raw,b,a];
  const p=await preview(f);
  f.raw=f.raw.slice().reverse();assert.equal((await preview(f)).proofRevision,p.proofRevision);
  const sql=f.calls.find(q=>q.includes('WITH endpoints AS'));
  assert.match(sql,/\(h\.observed_at,h\.id\)>=\(b\.left_at,b\.left_id\)/);
  assert.match(sql,/\(h\.observed_at,h\.id\)<=\(b\.right_at,b\.right_id\)/);
  assert.match(sql,/ORDER BY h\.observed_at,h\.id LIMIT \$4/);
  assert.match(sql,/date_trunc\('milliseconds',l\.observed_at\)/);assert.match(sql,/date_trunc\('milliseconds',r\.observed_at\)/);
  assert.doesNotMatch(sql,/\b(?:DELETE|UPDATE|INSERT)\b/);
  f.raw=f.raw.map(row=>row.id==='201'?{...row,observed_text:row.observed_text.replace('.000Z','.000100Z')}:row);
  const ambiguous=await makeSuppressionPreview(f.query,context);assert.equal(ambiguous.status,409);assert.equal(ambiguous.body.error,'ROUTE_SOURCE_UNVERIFIED');
  // Just beyond the exact closure tuple, another raw sub-ms observation can
  // be ordered differently by the existing millisecond segmenter. Reject.
  const end=point(500,670,51.106,0,'P');end.observed_text=end.observed_text.replace('.000Z','.000100Z');
  f.raw=[...raw(),end];
  assert.equal((await makeSuppressionPreview(f.query,context)).status,409);
});
test('target proof fails closed on >20k raw context, clipped left/right visible boundaries, and source/window disagreement',async()=>{
  const f=fixture();
  const before=await preview(f);
  const coarse=Array.from({length:20001},(_,i)=>({...point(1000+i,1+i/400,51.103,10),accuracy:99999}));
  f.raw=[...f.raw,...coarse];
  assert.equal((await makeSuppressionPreview(f.query,context)).body.error,'ROUTE_PROOF_SOURCE_LIMIT');
  f.raw=raw();
  for(const rows of [f.raw.slice(1),f.raw.slice(0,-1)]){
    const denied=await makeSuppressionPreview(f.query,{...context,readVisibleRows:async()=>rows});assert.equal(denied.status,409);
  }
  const wrongWindow=f.raw.map(row=>row.id==='21'?{...row,latitude:51.107}:row);
  assert.equal((await makeSuppressionPreview(f.query,{...context,readVisibleRows:async()=>wrongWindow})).body.error,'ROUTE_WINDOW_MISMATCH');
  assert.equal((await preview(f)).proofRevision,before.proofRevision);
});
test('projection exact group survives unrelated later telemetry but changed prior, geo, or generator stays visible',async()=>{
  const f=fixture(),c=command(await preview(f));assert.equal((await suppressOne(f.query,c)).status,200);
  const base=(patch={})=>({...snapshot({rawRows:f.raw,geoRevision:f.ledger[0].geofence_revision}),...patch});
  const project=(source,gen=generator)=>projectSuppression(source,f.ledger,'recent',gen);
  assert.equal(project(base()).hidden.has('trip-20'),true);
  const later=point(99,2000,51.106,0,'N');
  assert.equal(project(base({rawRows:[...f.raw,later]})).hidden.has('trip-20'),true);
  const changed=base({rawRows:f.raw.map((r,i)=>i===0?{...r,latitude:51.091}:r)});
  assert.equal(project(changed).hidden.size,0);assert.equal(project(changed).reviewRequired,true);
  assert.equal(project(base({geoRevision:'e'.repeat(64)})).hidden.size,0);
  assert.equal(project(base(),'e'.repeat(64)).hidden.size,0);
  assert.equal(project(base({rawRows:[...f.raw,point(98,30,51.103,10)]})).hidden.size,0);
});
test('serializable runner rolls back conflict, obtains fresh lease and commits exactly once',async()=>{
  const calls=[];let n=0;
  const pool={connect:async()=>{const i=++n;return {query:async(sql)=>{calls.push([i,sql]);if(sql==='operation'&&i===1)throw Object.assign(Error('conflict'),{code:'40001'});return {rows:[]};},release:destroy=>calls.push([i,'release',destroy])}}};
  const result=await withSuppressionWrite(pool,async query=>{await query('operation');return {status:200};});
  assert.equal(result.status,200);assert.equal(n,2);assert.ok(calls.some(([i,x])=>i===1&&x==='ROLLBACK'));assert.ok(calls.some(([i,x])=>i===2&&x==='COMMIT'));assert.equal(calls.filter(([i,x])=>x==='COMMIT').length,1);
});

test('stable server selection survives token and clock rotation, admission does not',async()=>{
 const f=fixture(),p=await preview(f);
 const a=await deriveReservedHideIntent(f.query,{...context,proofRevision:p.proofRevision});
 assert.equal(a.status,200);assert.equal(a.intent.kind,'hide');
 const next={...context,tokenHash:'d'.repeat(64)};
 assert.notEqual((await deriveReservedHideIntent(f.query,{...next,proofRevision:p.proofRevision})).status,200);
 f.advanceClock(600000);
 const current=await makeSuppressionPreview(f.query,next);
 const b=await deriveReservedHideIntent(f.query,{...next,proofRevision:current.body.proofRevision});
 assert.deepEqual(b.intent,a.intent);
 const ack=await executeReservedHide(f.query,{...next,commandId:idempotencyKey},a.intent);
 assert.equal(ack.status,200);assert.equal(ack.body.id,idempotencyKey);
 assert.equal(f.ledger.length,1);
});
test('relevant source correction refuses reserved hide and strict restore binds anchor',async()=>{
 const f=fixture(),p=await preview(f),a=await deriveReservedHideIntent(f.query,{...context,proofRevision:p.proofRevision});
 f.raw=f.raw.map(x=>x.id==='21'?{...x,accuracy:6}:x);
 const denied=await executeReservedHide(f.query,{...context,commandId:idempotencyKey},a.intent);
 assert.equal(denied.body.error,'ROUTE_SELECTION_STALE');assert.equal(f.ledger.length,0);
 const fresh=await preview(f),b=await deriveReservedHideIntent(f.query,{...context,proofRevision:fresh.proofRevision});
 assert.equal((await executeReservedHide(f.query,{...context,commandId:idempotencyKey},b.intent)).status,200);
 const restore=await deriveReservedRestoreIntent(f.query,{...context,suppressionId:idempotencyKey,expectedRevision:'1'});
 assert.equal(restore.intent.tripId,'trip-20');
 assert.equal((await executeReservedRestore(f.query,context,{...restore.intent,tripId:'trip-21'})).status,409);
 assert.equal((await executeReservedRestore(f.query,context,restore.intent)).status,200);
 assert.equal((await executeReservedRestore(f.query,context,restore.intent)).status,409);
});

test('preview rechecks current actor after source proof and before returning private selection',async()=>{
 const f=fixture();f.expireDuringRead();
 const result=await previewReservedRoute(f.query,context);
 assert.equal(result.status,403);assert.deepEqual(result.body,{error:'ADMIN_REQUIRED'});
 assert.equal(f.ledger.length,0);
});
