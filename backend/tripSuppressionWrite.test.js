import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveSuppressionPreview} from './tripSuppressionPreview.js';
import {makeSuppressionPreview,suppressOne,restoreOne,projectSuppression,fetchProjection,withSuppressionWrite} from './tripSuppressionWrite.js';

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
const context={...request,actorId:actor,tokenHash:token,generatorRevision:generator};
function fixture(){
  let source=raw(),ledger=[],validActor=true,snapshotClock=asOf;const calls=[];
  const query=async(sql,params)=>{
    calls.push(sql);
    if(sql.includes('JOIN sessions'))return {rows:validActor?[{id:actor}]:[]};
    if(sql.includes('FROM vehicles'))return {rows:[{id:v}]};
    if(sql.includes('pg_class'))return {rows:[{asOf:snapshotClock,recentFrom,olderFrom,rawReadUnfiltered:true,repeatableReadOnly:true}]};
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
  return {query,calls,ledger,get raw(){return source;},set raw(x){source=x;},revoke(){validActor=false;},advanceClock(ms){snapshotClock=new Date(Date.parse(asOf)+ms).toISOString();}};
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
  const before=await fetchProjection(f.query,v,'recent',generator);
  assert.equal((await suppressOne(f.query,c)).status,200);
  const hidden=await fetchProjection(f.query,v,'recent',generator);
  assert.ok(hidden.hidden.has('trip-20'));
  assert.equal((await restoreOne(f.query,{...context,id:idempotencyKey,expectedRevision:'1',confirmation:'RESTORE_ONE_ROUTE'})).status,200);
  const restored=await fetchProjection(f.query,v,'recent',generator);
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
