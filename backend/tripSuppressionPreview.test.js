import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createTripReadDb} from './tripReadDb.js';
import {buildTrips} from './tripHistory.js';
import {readSuppressionPreviewSnapshot,deriveSuppressionPreview,validSuppressionPreviewRequest} from './tripSuppressionPreview.js';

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
const derive=(data=snapshot(),r=request)=>deriveSuppressionPreview(data,{...r,generatorRevision:generator});
const ok=(data=snapshot(),r=request)=>{const out=derive(data,r);assert.equal(out.status,200,JSON.stringify(out));assert.equal(out.body.mutationEnabled,false);return out.body;};
const denied=(data,r,error)=>{const out=derive(data,r);assert.notEqual(out.status,200,JSON.stringify(out));assert.equal(out.body.mutationEnabled,false);if(error)assert.equal(out.body.error,error);assert.equal(Object.hasOwn(out.body,'proofRevision'),false);};

test('read-only RR preview yields proof for the precise complete bounded full/window group, but no mutation',()=>{
  const result=ok();
  assert.equal(result.eligibility,'PREVIEW_ONLY');
  assert.equal(result.tripId,'trip-20');assert.equal(result.vehicleId,v);
  assert.match(result.proofRevision,/^[0-9a-f]{64}$/);assert.equal(result.activityStatus,'completed');
  assert.equal(result.startedAt,at(0));assert.equal(result.endedAt,at(70));
  assert.deepEqual(result,ok());
  assert.doesNotMatch(JSON.stringify(result),/51\.106|17\.1|latitude|longitude|fixture-2|rawRows|members|driver_name/);
});
test('source change with unchanged derived summary and late unrelated arrival change preview revision',()=>{
  const old=ok();
  const changed=raw();changed[0]={...changed[0],latitude:51.091};
  const corrected=ok(snapshot({rawRows:changed}));
  assert.equal(corrected.startedAt,old.startedAt);assert.equal(corrected.endedAt,old.endedAt);
  assert.notEqual(corrected.proofRevision,old.proofRevision);
  const late=[...raw(),point(98,-30,51.09,0,'M')];
  assert.notEqual(ok(snapshot({rawRows:late})).proofRevision,old.proofRevision);
  assert.notEqual(ok(snapshot({geoRevision:'d'.repeat(64)})).proofRevision,old.proofRevision);
  const gen=deriveSuppressionPreview(snapshot(),{...request,generatorRevision:'e'.repeat(64)});
  assert.equal(gen.status,200);assert.notEqual(gen.body.proofRevision,old.proofRevision);
});
test('retained start boundary, missing following evidence, mismatched range and future raw records reject proof',()=>{
  denied(snapshot({rawRows:raw().slice(1)}),request,'ROUTE_BOUNDARY_UNVERIFIED');
  denied(snapshot({rawRows:raw().slice(0,4)}),request);
  denied(snapshot(),{...request,range:'older'});
  denied(snapshot({rawRows:[...raw(),point(99,4000,51.2,0)]}),request,'ROUTE_SOURCE_UNVERIFIED');
  denied(snapshot({rawRows:[...raw(),{...raw()[1]}]}),request,'ROUTE_SOURCE_UNVERIFIED');
  denied(snapshot({rawRows:raw().map((p,i)=>i===1?{...p,vehicle_id:other}:p)}),request,'ROUTE_SOURCE_UNVERIFIED');
});
test('actual bounded view can clip a group across a window; no preview revision',()=>{
  // Full route starts before recent cutoff and reaches confirmed dwell after.
  // Legacy recent segment can acquire a different anchor; don't treat it as
  // the complete retained group merely because both are derived.
  denied(snapshot({recentFrom:at(30),olderFrom:at(-1000)}),request);
});
test('explicit route, vehicle, range validation, active/uncertain or nonexistent route cannot mint proof',()=>{
  for(const r of [{...request,vehicleId:'invalid'},{...request,tripId:'trip-0'},{...request,tripId:'trip-99999999999999999999'},{...request,range:'all'}])
    assert.equal(validSuppressionPreviewRequest(r),false);
  assert.equal(validSuppressionPreviewRequest(request),true);
  denied(snapshot(),{...request,tripId:'trip-999'});
  const tail=raw().slice(0,4);
  denied(snapshot({rawRows:tail}),request);
});
test('snapshot acquisition rechecks current admin session before history and rejects source cap/unknown table proof without exposing history',async()=>{
  const calls=[];
  const base=(patch={})=>async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes('JOIN sessions'))return {rows:patch.notAdmin?[]:[{id:actor}]};
    if(sql.includes('FROM vehicles'))return {rows:patch.noVehicle?[]:[{id:v}]};
    if(sql.includes('pg_class'))return {rows:[{asOf,recentFrom,olderFrom,rawReadUnfiltered:patch.rls!==true,repeatableReadOnly:patch.notRepeatable!==true}]};
    if(sql.includes('FROM gps_history'))return {rows:patch.rows||raw()};
    if(sql.includes('warehouseZones'))return {rows:patch.geo!==undefined?[patch.geo]:[]};
    throw Error('unexpected SQL');
  };
  const acquire=async(patch={},limit=20)=>readSuppressionPreviewSnapshot({query:base(patch),actorId:actor,tokenHash:token,vehicleId:v,limit});
  assert.equal((await acquire({notAdmin:true})).error,'ADMIN_REQUIRED');
  assert.equal(calls.some(x=>x.sql.includes('FROM gps_history')),false);
  assert.equal((await acquire({noVehicle:true})).error,'VEHICLE_NOT_FOUND');
  assert.equal((await acquire({rls:true})).error,'ROUTE_SOURCE_UNVERIFIED');
  assert.equal((await acquire({notRepeatable:true})).error,'ROUTE_SOURCE_UNVERIFIED');
  assert.equal((await acquire({},2)).error,'ROUTE_PROOF_SOURCE_LIMIT');
  const data=await acquire();
  assert.equal(data.error,undefined);assert.equal(data.rawRows.length,raw().length);assert.equal(data.vehicleId,v);
  assert.equal(calls.filter(x=>x.sql.includes('FROM gps_history')).at(-1).params[1],21);
  assert.match(calls.filter(x=>x.sql.includes('FROM gps_history')).at(-1).sql,/LIMIT \$2/);
  assert.doesNotMatch(calls.filter(x=>x.sql.includes('FROM gps_history')).at(-1).sql,/INTERVAL|DELETE|UPDATE/);
  assert.equal(calls.every(x=>/^\s*SELECT\b/i.test(x.sql)),true);
  const changed=await acquire({geo:{payload:{warehouseGeo:{}},payloadText:'{"warehouseGeo": {}}',revision:'2'}});
  assert.notEqual(changed.geoRevision,data.geoRevision);
  assert.equal((await acquire({geo:{payload:{warehouseGeo:[]},payloadText:'{"warehouseGeo":[]}',revision:'3'}})).error,'ROUTE_GEOFENCE_UNVERIFIED');
});
test('dedicated read pool supports explicit repeatable-read only for preview; ordinary list transaction unchanged',async()=>{
  const commands=[];
  class Pool{
    on(){}
    connect(cb){const client=Object.assign(new EventEmitter(),{async query(config){commands.push(config.text);return {rows:[]};},release(){}});cb(null,client);}
    async end(){}
  }
  const db=createTripReadDb(Pool,{});
  await db.read(q=>q('SELECT 1'),{repeatable:true});
  await db.read(q=>q('SELECT 2'));
  assert.equal(commands[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.ok(commands.includes('BEGIN READ ONLY'));
});

test('actual segmenter predecessor must be valid; arbitrary raw neighbor never establishes left boundary',()=>{
  const changes=[{latitude:NaN},{accuracy:99999},{accuracy:null},{accuracy:true},{speed:null}];
  for(const patch of changes){
    const rows=raw();rows[0]={...rows[0],...patch};
    denied(snapshot({rawRows:rows}),request,'ROUTE_BOUNDARY_UNVERIFIED');
  }
  // An older valid point is not enough if the immediate raw observation
  // between it and the identity reset is unusable.
  const barrier=[...raw(),{...point(11,-30,51.09,0,'M'),accuracy:99999}];
  denied(snapshot({rawRows:barrier}),request,'ROUTE_BOUNDARY_UNVERIFIED');
});
test('actual arrival dwell witness and full/window boundaries must remain present, not merely raw following row',()=>{
  for(const patch of [{latitude:NaN},{accuracy:99999}]){
    const rows=raw();const index=rows.findIndex(p=>p.id==='23');rows[index]={...rows[index],...patch};
    denied(snapshot({rawRows:rows}),request,'ROUTE_BOUNDARY_UNVERIFIED');
  }
  // Full and recent window still have the same route membership and summary,
  // but the recent window starts after the valid predecessor/reset witness.
  denied(snapshot({recentFrom:at(-30),olderFrom:at(-1000)}),request,'ROUTE_BOUNDARY_UNVERIFIED');
  denied(snapshot({recentFrom:at(300),olderFrom:at(-1000)}),{...request,range:'older'},'ROUTE_BOUNDARY_UNVERIFIED');
});
test('actual segmenter internal witnesses identify reset predecessor and end of verified arrival, without changing public DTO',()=>{
  const options={vehicleId:v,requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true,includePoints:true,detailTripId:'trip-20',activityAsOf:Date.parse(asOf)};
  const baseline=buildTrips(raw(),options),witnesses=[];
  const withProof=buildTrips(raw(),{...options,onSuppressionProof:proof=>witnesses.push(proof)});
  assert.deepEqual(withProof,baseline);
  assert.deepEqual(witnesses,[{tripId:'trip-20',left:{id:'10',observedAt:at(-60)},right:{id:'28',observedAt:at(670)}}]);
  const invalid=raw();invalid[0]={...invalid[0],latitude:NaN};
  const invalidWitnesses=[];
  buildTrips(invalid,{...options,onSuppressionProof:proof=>invalidWitnesses.push(proof)});
  assert.equal(invalidWitnesses[0]?.left??null,null);
});
