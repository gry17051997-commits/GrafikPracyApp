import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTrips} from './tripHistory.js';
import {buildRouteSnapshot,confirmTripSelection,classifySuppression} from './tripSuppressionPolicy.js';

const vehicle='00000000-0000-4000-8000-000000000001';
const otherVehicle='00000000-0000-4000-8000-000000000002';
const base=Date.parse('2026-01-01T10:00:00Z');
const at=s=>new Date(base+s*1000).toISOString();
const context=(range='recent',vehicleId=vehicle)=>({vehicleId,range,boundedGroupVerified:true});
const group=(pairs,{vehicleId=vehicle,activityStatus='completed',completed=true,distanceMetersExact=650,...extra}={})=>{
  const points=pairs.map(([id,time])=>({id:String(id),observedAt:at(time),latitude:10,longitude:20}));
  return {id:'trip-'+points[0].id,vehicleId,startedAt:points[0].observedAt,endedAt:points.at(-1).observedAt,
    pointCount:points.length,points,activityStatus,completed,distanceMetersExact,durationSeconds:120,
    driverKey:'P',shiftDate:'2026-01-01',shiftNumber:1,startWarehouse:null,endWarehouse:null,...extra};
};
const original=()=>group([[100,10],[101,20],[102,30],[103,40],[104,50]]);
const snap=(trip,ctx=context())=>{const r=buildRouteSnapshot(trip,ctx);assert.equal(r.ok,true,r.error);return r.snapshot;};
const confirmation=s=>({vehicleId:s.vehicleId,tripId:s.tripId,range:s.range,fingerprint:s.selectionFingerprint});
const tomb=s=>{const r=confirmTripSelection(s,confirmation(s));assert.equal(r.ok,true,r.error);return r.evidence;};
const classify=(e,trip,ctx=context())=>classifySuppression(e,snap(trip,ctx));

test('real buildTrips detailed output supports canonical exact point membership without coordinates in evidence',()=>{
  const rows=[
    {id:'1',observed_at:at(0),latitude:51.1,longitude:17.1,speed:10,accuracy:5},
    {id:'2',observed_at:at(60),latitude:51.106,longitude:17.1,speed:10,accuracy:5},
    ...[0,100,200,300,400,500,600].map((s,i)=>({id:String(i+3),observed_at:at(70+s),latitude:51.106,longitude:17.1,speed:0,accuracy:5}))
  ].map(p=>({...p,vehicle_id:vehicle,driver_key:'P',shift_date:'2026-01-01',shift_number:1}));
  const [detail]=buildTrips(rows,{vehicleId:vehicle,requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true,includePoints:true,activityAsOf:base+1000000});
  assert.equal(detail.activityStatus,'completed');
  const current=snap(detail);const evidence=tomb(current);
  assert.equal(evidence.tripId,detail.id);
  assert.equal(evidence.members.length,detail.pointCount);
  assert.equal(evidence.first.id,detail.points[0].id);
  assert.equal(evidence.last.id,detail.points.at(-1).id);
  assert.equal(classifySuppression(evidence,current),'EXACT_MATCH');
  const serialized=JSON.stringify(evidence);
  assert.doesNotMatch(serialized,/latitude|longitude|51\.106|17\.1/);
});

test('summary, truncated point detail, unverified window boundary, malformed and different vehicle fail closed',()=>{
  const trip=original();
  assert.equal(buildRouteSnapshot({...trip,points:undefined},context()).error,'ROUTE_MEMBERSHIP_UNAVAILABLE');
  assert.equal(buildRouteSnapshot({...trip,pointsOmitted:true},context()).error,'ROUTE_MEMBERSHIP_UNAVAILABLE');
  assert.equal(buildRouteSnapshot(trip,{...context(),boundedGroupVerified:false}).error,'ROUTE_BOUNDARY_UNVERIFIED');
  assert.equal(buildRouteSnapshot(trip,context('recent',otherVehicle)).error,'ROUTE_CONTEXT_MISMATCH');
  assert.equal(buildRouteSnapshot({...trip,id:'trip-999'},context()).error,'ROUTE_MEMBERSHIP_INVALID');
  assert.equal(buildRouteSnapshot({...trip,pointCount:trip.pointCount+1},context()).error,'ROUTE_MEMBERSHIP_INVALID');
  assert.equal(buildRouteSnapshot({...trip,points:[trip.points[0],trip.points[0],...trip.points.slice(2)]},context()).error,'ROUTE_MEMBERSHIP_INVALID');
  assert.equal(buildRouteSnapshot({...trip,points:[trip.points[0],trip.points[2],trip.points[1],...trip.points.slice(3)]},context()).error,'ROUTE_MEMBERSHIP_INVALID');
});

test('selection rejects stale group fingerprint, changed summary, range, trip and vehicle context',()=>{
  const previous=snap(original());const stale=confirmation(previous);
  const recomputed=snap(group([[100,10],[101,20],[900,25],[102,30],[103,40],[104,50]]));
  assert.equal(confirmTripSelection(recomputed,stale).error,'ROUTE_SELECTION_STALE');
  const corrected=snap(group([[100,10],[101,20],[102,30],[103,40],[104,50]],{distanceMetersExact:900}));
  assert.equal(confirmTripSelection(corrected,stale).error,'ROUTE_SELECTION_STALE');
  assert.equal(confirmTripSelection(previous,{...stale,range:'older'}).error,'ROUTE_SELECTION_STALE');
  assert.equal(confirmTripSelection(previous,{...stale,tripId:'trip-101'}).error,'ROUTE_SELECTION_STALE');
  assert.equal(confirmTripSelection(previous,{...stale,vehicleId:otherVehicle}).error,'ROUTE_SELECTION_STALE');
});

test('never creates suppression from active or uncertain activity, even when legacy completed boolean is true',()=>{
  for(const [activityStatus,completed] of [['recent_open',false],['historical_unconfirmed',true],['historical_unconfirmed',false],['completed',false]]){
    const value=snap(group([[100,10],[101,20],[102,30]],{activityStatus,completed}));
    assert.equal(confirmTripSelection(value,confirmation(value)).error,'ROUTE_NOT_CONFIRMED_COMPLETE');
  }
});

test('range rollover does not change stable group membership; exact match remains suppressed',()=>{
  const before=snap(original(),context('recent'));const after=snap(original(),context('older'));const evidence=tomb(before);
  assert.equal(before.membershipFingerprint,after.membershipFingerprint);
  assert.equal(before.selectionFingerprint,after.selectionFingerprint);
  assert.equal(classifySuppression(evidence,after),'EXACT_MATCH');
  assert.equal(confirmTripSelection(after,confirmation(before)).error,'ROUTE_SELECTION_STALE');
});

test('every changed membership including contained fragments requires review without trusted lineage',()=>{
  const evidence=tomb(snap(original()));
  assert.equal(classify(evidence,group([[101,20],[901,25],[102,30],[103,40]])),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group([[100,10],[901,25],[102,30],[104,50]])),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group([[100,10],[901,25],[902,35],[104,50]])),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group([[901,15],[902,25],[903,35]])),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group([[901,15],[101,20],[902,25]])),'REVIEW_REQUIRED');
});

test('two old outer anchors plus 100 new interior points cannot silently hide a newly recognized trip',()=>{
  const evidence=tomb(snap(original()));
  const manyNew=Array.from({length:100},(_,i)=>[1000+i,10+(i+1)*0.3]);
  assert.equal(classify(evidence,group([[100,10],...manyNew,[104,50]])),'REVIEW_REQUIRED');
});

test('mixed, extended, changed point time and active overlapping groups require review, never automatic suppression',()=>{
  const evidence=tomb(snap(original()));
  assert.equal(classify(evidence,group([[99,0],[100,10],[101,20],[102,30]])),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group([[101,20],[102,30],[104,50],[105,60]])),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group([[100,10],[101,21],[102,30]])),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group([[100,10],[101,20],[102,30]],{activityStatus:'recent_open',completed:false})),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group([[100,10],[101,20],[102,30],[103,40],[104,50]],{driverKey:'M'})),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group([[101,20],[102,30],[103,40]],{shiftNumber:2})),'REVIEW_REQUIRED');
});

test('identical membership with changed distance or warehouse summary requires review',()=>{
  const evidence=tomb(snap(original()));
  const pairs=[[100,10],[101,20],[102,30],[103,40],[104,50]];
  assert.equal(classify(evidence,group(pairs,{distanceMetersExact:1200})),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group(pairs,{endWarehouse:'DIFFERENT'})),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,group(pairs,{durationSeconds:300})),'REVIEW_REQUIRED');
  assert.equal(classify(evidence,original()),'EXACT_MATCH');
});

test('separate vehicle and non-overlapping or boundary-sharing neighboring routes are never suppressed',()=>{
  const evidence=tomb(snap(original()));
  assert.equal(classify(evidence,group([[90,0],[91,5]])),'UNRELATED');
  assert.equal(classify(evidence,group([[105,60],[106,70]])),'UNRELATED');
  assert.equal(classify(evidence,group([[104,50],[105,60],[106,70]])),'UNRELATED');
  assert.equal(classify(evidence,group([[90,0],[100,10]])),'UNRELATED');
  assert.equal(classify(evidence,group([[100,10],[101,20]],{vehicleId:otherVehicle}),context('recent',otherVehicle)),'UNRELATED');
});

test('bigint anchor ordering is exact and malformed/tampered evidence fails closed',()=>{
  const trip=group([['9007199254740992',10],['9007199254740993',10],['9007199254740994',11]]);
  const snapshot=snap(trip);const evidence=tomb(snapshot);
  assert.equal(classifySuppression(evidence,snapshot),'EXACT_MATCH');
  assert.equal(buildRouteSnapshot(group([['9007199254740993',10],['9007199254740992',10]]),context()).error,'ROUTE_MEMBERSHIP_INVALID');
  assert.equal(classifySuppression({...evidence,members:evidence.members.slice(1)},snapshot),'REVIEW_REQUIRED');
  assert.equal(classifySuppression({...evidence,membershipFingerprint:'invalid'},snapshot),'REVIEW_REQUIRED');
  assert.equal(classifySuppression({...evidence,selectionFingerprint:undefined},snapshot),'REVIEW_REQUIRED');
  assert.equal(classifySuppression({...evidence,selectionFingerprint:'0'.repeat(64)},snapshot),'REVIEW_REQUIRED');
  assert.equal(classifySuppression(evidence,null),'REVIEW_REQUIRED');
});
