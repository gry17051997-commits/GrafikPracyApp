import {createHash} from 'node:crypto';

// Internal server policy only. The caller must derive both the complete point
// membership and boundary proof from the same authoritative database snapshot.
// Never construct either snapshot or suppression evidence from client JSON.
const VERSION=1;
const MAX_POINTS=40000;
const MAX_BIGINT=9223372036854775807n;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const statusSet=new Set(['completed','recent_open','historical_unconfirmed']);
const rangeSet=new Set(['recent','older']);
const fail=error=>({ok:false,error});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validUid=value=>typeof value==='string'&&uuid.test(value);
const validId=value=>typeof value==='string'&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=MAX_BIGINT;
const iso=value=>{
  if(typeof value!=='string')return false;
  const time=Date.parse(value);
  return Number.isFinite(time)&&new Date(time).toISOString()===value;
};
const compare=(a,b)=>{
  const time=Date.parse(a.observedAt)-Date.parse(b.observedAt);
  if(time!==0)return Math.sign(time);
  const x=BigInt(a.id),y=BigInt(b.id);
  return x<y?-1:x>y?1:0;
};
const samePoint=(a,b)=>a?.id===b?.id&&a?.observedAt===b?.observedAt;
function normalizeMembership(points){
  if(!Array.isArray(points)||points.length<2||points.length>MAX_POINTS)return null;
  const members=[],seen=new Set();
  for(const p of points){
    if(!p||!validId(p.id)||!iso(p.observedAt)||seen.has(p.id))return null;
    const entry={id:p.id,observedAt:p.observedAt};
    if(members.length&&compare(members.at(-1),entry)>=0)return null;
    seen.add(entry.id);members.push(entry);
  }
  return members;
}
const membershipDigest=(vehicleId,members)=>digest([VERSION,vehicleId,members.map(x=>[x.id,x.observedAt])]);
const optionalString=value=>value==null||typeof value==='string';
function normalizedSummary(trip){
  if(!statusSet.has(trip.activityStatus)||typeof trip.completed!=='boolean'||
    !Number.isFinite(trip.distanceMetersExact)||trip.distanceMetersExact<0||
    !Number.isSafeInteger(trip.durationSeconds)||trip.durationSeconds<0||
    !optionalString(trip.driverKey)||!optionalString(trip.shiftDate)||
    !(trip.shiftNumber==null||[1,2].includes(trip.shiftNumber))||
    !optionalString(trip.startWarehouse)||!optionalString(trip.endWarehouse))return null;
  return {activityStatus:trip.activityStatus,completed:trip.completed,
    distanceMetersExact:trip.distanceMetersExact,durationSeconds:trip.durationSeconds,
    driverKey:trip.driverKey??null,shiftDate:trip.shiftDate??null,shiftNumber:trip.shiftNumber??null,
    startWarehouse:trip.startWarehouse??null,endWarehouse:trip.endWarehouse??null};
}
const assignmentOf=s=>[s.driverKey,s.shiftDate,s.shiftNumber];
const selectionDigest=(membershipFingerprint,s)=>digest([VERSION,membershipFingerprint,
  s.activityStatus,s.completed,s.distanceMetersExact,s.durationSeconds,...assignmentOf(s),s.startWarehouse,s.endWarehouse]);
function validatedIdentity(value){
  if(!value||value.version!==VERSION||!validUid(value.vehicleId))return null;
  const members=normalizeMembership(value.members);
  if(!members||value.tripId!=='trip-'+members[0].id||
    !samePoint(value.first,members[0])||!samePoint(value.last,members.at(-1))||
    value.membershipFingerprint!==membershipDigest(value.vehicleId,members))return null;
  return {version:VERSION,vehicleId:value.vehicleId,tripId:value.tripId,
    first:members[0],last:members.at(-1),members,membershipFingerprint:value.membershipFingerprint};
}
function validatedSnapshot(value){
  const identity=validatedIdentity(value);
  if(!identity||!rangeSet.has(value.range)||value.boundedGroupVerified!==true||!value.summary)return null;
  const summary=normalizedSummary(value.summary);
  if(!summary||value.selectionFingerprint!==selectionDigest(identity.membershipFingerprint,summary))return null;
  return {...identity,range:value.range,summary,selectionFingerprint:value.selectionFingerprint};
}
const settled=s=>s.activityStatus==='completed'&&s.completed===true;

export function buildRouteSnapshot(trip,context){
  if(!trip||!context||!validUid(context.vehicleId)||trip.vehicleId!==context.vehicleId||
    !rangeSet.has(context.range))return fail('ROUTE_CONTEXT_MISMATCH');
  if(context.boundedGroupVerified!==true)return fail('ROUTE_BOUNDARY_UNVERIFIED');
  if(trip.pointsOmitted===true||!Array.isArray(trip.points))return fail('ROUTE_MEMBERSHIP_UNAVAILABLE');
  const members=normalizeMembership(trip.points);
  if(!members||trip.pointCount!==members.length||trip.id!=='trip-'+members[0].id||
    trip.startedAt!==members[0].observedAt||trip.endedAt!==members.at(-1).observedAt)
    return fail('ROUTE_MEMBERSHIP_INVALID');
  const summary=normalizedSummary(trip);
  if(!summary)return fail('ROUTE_SUMMARY_INVALID');
  const membershipFingerprint=membershipDigest(trip.vehicleId,members);
  return {ok:true,snapshot:{version:VERSION,vehicleId:trip.vehicleId,tripId:trip.id,range:context.range,
    boundedGroupVerified:true,first:members[0],last:members.at(-1),members,membershipFingerprint,summary,
    selectionFingerprint:selectionDigest(membershipFingerprint,summary)}};
}

// This is an eligibility check, NOT authorization. The future API must re-read
// a verified group in a transaction, authenticate the admin and enforce scope,
// confirmation, audit and server-owned revision/concurrency checks independently.
export function confirmTripSelection(snapshot,expected){
  const current=validatedSnapshot(snapshot);
  if(!current)return fail('ROUTE_SNAPSHOT_INVALID');
  if(!expected||expected.vehicleId!==current.vehicleId||expected.tripId!==current.tripId||
    expected.range!==current.range||expected.fingerprint!==current.selectionFingerprint)return fail('ROUTE_SELECTION_STALE');
  if(!settled(current.summary))return fail('ROUTE_NOT_CONFIRMED_COMPLETE');
  const {version,vehicleId,tripId,first,last,members,membershipFingerprint}=current;
  return {ok:true,evidence:{version,vehicleId,tripId,first,last,members,membershipFingerprint,
    assignmentFingerprint:digest(assignmentOf(current.summary)),selectionFingerprint:current.selectionFingerprint}};
}

export function classifySuppression(evidence,candidate){
  const original=validatedIdentity(evidence),current=validatedSnapshot(candidate);
  if(!original||!current||typeof evidence.assignmentFingerprint!=='string'||
    !/^[0-9a-f]{64}$/.test(evidence.assignmentFingerprint)||typeof evidence.selectionFingerprint!=='string'||
    !/^[0-9a-f]{64}$/.test(evidence.selectionFingerprint))return 'REVIEW_REQUIRED';
  if(original.vehicleId!==current.vehicleId)return 'UNRELATED';
  const originalTimes=new Map(original.members.map(p=>[p.id,p.observedAt]));
  let shared=0;
  for(const p of current.members){
    if(!originalTimes.has(p.id))continue;
    if(originalTimes.get(p.id)!==p.observedAt)return 'REVIEW_REQUIRED';
    shared++;
  }
  const endsBefore=compare(current.last,original.first),startsAfter=compare(current.first,original.last);
  if(endsBefore<0||startsAfter>0)return shared===0?'UNRELATED':'REVIEW_REQUIRED';
  // A single shared boundary is normal for adjacent trips; never hide a
  // neighboring trip merely because it reuses a dwell/departure anchor.
  if(shared===1&&(endsBefore===0||startsAfter===0))return 'UNRELATED';
  if(!settled(current.summary)||digest(assignmentOf(current.summary))!==evidence.assignmentFingerprint)return 'REVIEW_REQUIRED';
  // Even a fully contained group with unchanged outer anchors can be a new
  // journey after late telemetry or resegmentation. Current output carries no
  // trusted lineage between groups, so automatic matching requires the entire
  // exact prior membership AND reviewed coordinate-free summary fingerprint.
  // A changed source/geofence revision must still be checked in the future API.
  if(current.membershipFingerprint===original.membershipFingerprint&&
    current.selectionFingerprint===evidence.selectionFingerprint)return 'EXACT_MATCH';
  return 'REVIEW_REQUIRED';
}
