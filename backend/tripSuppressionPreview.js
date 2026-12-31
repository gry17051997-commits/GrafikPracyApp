import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {buildTrips} from './tripHistory.js';
import {buildRouteSnapshot} from './tripSuppressionPolicy.js';

// Targeted raw proof cap applies to one contiguous, witnessed route context,
// never the whole retained vehicle source. The separate target reader proves
// its exact tuple bounds and rejects LIMIT + 1.
export const MAX_PREVIEW_RAW_POINTS=20000;
const MAX_ID=9223372036854775807n;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
const validId=value=>typeof value==='string'&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=MAX_ID;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ms=value=>value instanceof Date?value.getTime():typeof value==='string'?Date.parse(value):NaN;
const validTime=value=>Number.isSafeInteger(ms(value));
const iso=value=>new Date(ms(value)).toISOString();
const unavailable=(error,status=409)=>({status,body:{error,mutationEnabled:false}});
const problem=(error,status=409)=>({error,status});
export function validSuppressionPreviewRequest({vehicleId,tripId,range}={}){
  return typeof vehicleId==='string'&&uuid.test(vehicleId)&&typeof tripId==='string'&&
    tripId.startsWith('trip-')&&validId(tripId.slice(5))&&['recent','older'].includes(range);
}
let generatorRevision;
export function getSuppressionGeneratorRevision(){
  if(!generatorRevision)generatorRevision=(async()=>{
    const hash=createHash('sha256');
    for(const path of ['./tripHistory.js','./tripTimingEvidence.js','../GrafikPracy_Final/warehouseLocations.js',
      './tripSuppressionPolicy.js','./tripSuppressionPreview.js','./tripSuppressionWrite.js','./tripSuppressionTarget.js']){
      hash.update(path+'\0');hash.update(await readFile(new URL(path,import.meta.url)));hash.update('\0');
    }
    return hash.digest('hex');
  })();
  return generatorRevision;
}

// Caller must run these reads inside dedicated RR READ ONLY or the
// serializable suppression writer transaction. Authorization, vehicle, snapshot clock, source, and geofence
// are verified there, not pieced together from old public DTOs.
export async function readSuppressionPreviewSnapshot({query,actorId,tokenHash,vehicleId,writer=false}){
  if(typeof actorId!=='string'||!uuid.test(actorId)||typeof tokenHash!=='string'||!hex.test(tokenHash)||
    typeof vehicleId!=='string'||!uuid.test(vehicleId))
    return problem('ROUTE_PREVIEW_CONTEXT_INVALID',400);
  const actor=(await query(`SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$1
    AND s.token_hash=$2 AND s.expires_at>clock_timestamp() AND u.role='admin' AND NOT u.disabled${writer?' FOR SHARE OF u,s':''}`,[actorId,tokenHash])).rows[0];
  if(!actor)return problem('ADMIN_REQUIRED',403);
  const vehicle=(await query('SELECT id FROM vehicles WHERE id=$1 AND active=true',[vehicleId])).rows[0];
  if(!vehicle)return problem('VEHICLE_NOT_FOUND',404);
  return readSuppressionContext({query,vehicleId,writer});
}
// Caller has independently authorized this vehicle read in the same transaction.
export async function readSuppressionContext({query,vehicleId,writer=false}){
  const clock=(await query(`SELECT transaction_timestamp() AS "asOf",
    (${writer?"current_setting('transaction_isolation')='serializable' AND current_setting('transaction_read_only')='off'":"current_setting('transaction_isolation')='repeatable read' AND current_setting('transaction_read_only')='on'"}) AS "repeatableReadOnly",
    transaction_timestamp()-INTERVAL '30 days' AS "recentFrom",
    transaction_timestamp()-INTERVAL '400 days' AS "olderFrom",
    (SELECT COUNT(*)=2 AND bool_and(c.relkind='r' AND NOT c.relrowsecurity AND NOT c.relforcerowsecurity
      AND NOT EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid))
      FROM pg_class c WHERE c.oid IN ('gps_history'::regclass,'documents'::regclass)) AS "rawReadUnfiltered"`)).rows[0];
  if(!clock||clock.repeatableReadOnly!==true||clock.rawReadUnfiltered!==true||![clock.asOf,clock.recentFrom,clock.olderFrom].every(validTime))
    return problem('ROUTE_SOURCE_UNVERIFIED');
  const geo=(await query(`SELECT payload,payload::text AS "payloadText",revision::text AS revision
    FROM documents WHERE collection_name='warehouseZones' AND doc_id='main'`)).rows[0];
  if(geo&&(!geo.payload||typeof geo.payload!=='object'||Array.isArray(geo.payload)||
    typeof geo.payloadText!=='string'||typeof geo.revision!=='string'||
    !geo.payload.warehouseGeo||typeof geo.payload.warehouseGeo!=='object'||Array.isArray(geo.payload.warehouseGeo)))
    return problem('ROUTE_GEOFENCE_UNVERIFIED');
  return {vehicleId,asOf:iso(clock.asOf),recentFrom:iso(clock.recentFrom),olderFrom:iso(clock.olderFrom),
    warehouseGeo:geo?geo.payload.warehouseGeo:{},
    geoRevision:digest(geo?['stored',geo.revision,geo.payloadText]:['builtin-default'])};
}
const fields=['id','vehicle_id','latitude','longitude','accuracy','altitude','speed','heading',
  'observed_text','received_text','driver_key','driver_name','driver_color','shift_date','shift_number',
  'shift_started_text','shift_ended_text','point_id'];
function dataValue(value){
  if(value==null)return null;
  if(value instanceof Date)return value.toISOString();
  // Preserve NaN/Infinity and negative zero as distinct representations even
  // if malformed historic samples are excluded by segmentation.
  return typeof value==='number'&&Object.is(value,-0)?'-0':String(value);
}
function sortedSource(rows,vehicleId,asOf){
  if(!Array.isArray(rows)||rows.length>MAX_PREVIEW_RAW_POINTS)return null;
  const seen=new Set(),sorted=[];
  for(const row of rows){
    if(!row||row.vehicle_id!==vehicleId||!validId(row.id)||!Number.isSafeInteger(Number(row.id))||seen.has(row.id)||
      !validTime(row.observed_at)||!validTime(row.received_at)||ms(row.observed_at)>asOf||ms(row.received_at)>asOf||
      typeof row.observed_text!=='string'||typeof row.received_text!=='string'||
      !fields.every(k=>Object.hasOwn(row,k)))return null;
    seen.add(row.id);sorted.push(row);
  }
  sorted.sort((a,b)=>ms(a.observed_at)-ms(b.observed_at)||(BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0));
  // PostgreSQL retains sub-millisecond precision that the existing segmenter
  // cannot order consistently. Same exact timestamps use safe numeric IDs;
  // ambiguous within-millisecond order must never mint suppression proof.
  for(let i=1;i<sorted.length;i++)if(ms(sorted[i-1].observed_at)===ms(sorted[i].observed_at)&&sorted[i-1].observed_text!==sorted[i].observed_text)return null;
  return sorted;
}
const sourceDigest=rows=>{
  const hash=createHash('sha256');
  for(const row of rows){hash.update(JSON.stringify(fields.map(k=>dataValue(row[k]))));hash.update('\n');}
  return hash.digest('hex');
};
const withoutPoints=group=>{const {points,...summary}=group;return summary;};
export function deriveSuppressionPreview(snapshot,{vehicleId,tripId,range,generatorRevision}={}){
  if(!validSuppressionPreviewRequest({vehicleId,tripId,range})||!snapshot||snapshot.vehicleId!==vehicleId||
    typeof generatorRevision!=='string'||!hex.test(generatorRevision)||typeof snapshot.geoRevision!=='string'||!hex.test(snapshot.geoRevision)||
    ![snapshot.asOf,snapshot.recentFrom,snapshot.olderFrom].every(validTime)||
    !(ms(snapshot.olderFrom)<ms(snapshot.recentFrom)&&ms(snapshot.recentFrom)<ms(snapshot.asOf))||
    !snapshot.warehouseGeo||typeof snapshot.warehouseGeo!=='object'||Array.isArray(snapshot.warehouseGeo))
    return unavailable('ROUTE_PREVIEW_CONTEXT_INVALID',400);
  const asOf=ms(snapshot.asOf),rows=sortedSource(snapshot.rawRows,vehicleId,asOf);
  if(!rows)return unavailable('ROUTE_SOURCE_UNVERIFIED');
  const options={vehicleId,includePoints:true,detailTripId:tripId,maxDetailPoints:40000,warehouseGeo:snapshot.warehouseGeo,
    requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true,activityAsOf:asOf};
  let fullProof;
  const full=buildTrips(rows,{...options,onSuppressionProof:proof=>{fullProof=proof;}})[0];
  if(!full)return unavailable('TRIP_NOT_FOUND',404);
  // Both anchors must be witnessed by the actual segmenter, not inferred
  // from mere raw row positions. Only the staged identity-reset origin and
  // verified arrival dwell qualify; missing/unusable evidence fails closed.
  if(!fullProof?.left||!fullProof?.right||!fullProof?.closure)return unavailable('ROUTE_BOUNDARY_UNVERIFIED');
  if(full.activityStatus!=='completed'||full.completed!==true)return unavailable('ROUTE_NOT_CONFIRMED_COMPLETE');
  if(!Array.isArray(full.points)||full.pointsOmitted)return unavailable('ROUTE_MEMBERSHIP_UNAVAILABLE');
  const lower=ms(range==='older'?snapshot.olderFrom:snapshot.recentFrom),upper=ms(snapshot.recentFrom);
  const windowRows=rows.filter(row=>ms(row.observed_at)>=lower&&(range!=='older'||ms(row.observed_at)<upper));
  let visibleProof;
  const visible=buildTrips(windowRows,{...options,recentWindow:range==='recent',onSuppressionProof:proof=>{visibleProof=proof;}})[0];
  if(!visibleProof?.left||!visibleProof?.right||!visibleProof?.closure||JSON.stringify(visibleProof)!==JSON.stringify(fullProof))
    return unavailable('ROUTE_BOUNDARY_UNVERIFIED');
  if(!visible||!Array.isArray(visible.points)||visible.pointsOmitted||visible.points.length!==full.points.length||
    visible.points.some((p,i)=>p.id!==full.points[i].id||p.observedAt!==full.points[i].observedAt)||
    JSON.stringify(withoutPoints(visible))!==JSON.stringify(withoutPoints(full)))
    return unavailable('ROUTE_WINDOW_MISMATCH');
  const verified=buildRouteSnapshot(full,{vehicleId,range,boundedGroupVerified:true});
  if(!verified.ok)return unavailable(verified.error);
  const firstIndex=rows.findIndex(row=>row.id===fullProof.left.id),arrivalIndex=rows.findIndex(row=>row.id===fullProof.right.id),closureIndex=rows.findIndex(row=>row.id===fullProof.closure.id);
  const lastIndex=Math.max(arrivalIndex,closureIndex);
  if(firstIndex<0||arrivalIndex<=firstIndex||closureIndex<=firstIndex)return unavailable('ROUTE_BOUNDARY_UNVERIFIED');
  const groupSourceRevision=sourceDigest(rows.slice(firstIndex,lastIndex+1));
  const proofRevision=digest([2,vehicleId,tripId,range,groupSourceRevision,snapshot.geoRevision,generatorRevision,
    verified.snapshot.membershipFingerprint,verified.snapshot.selectionFingerprint,fullProof]);
  // Internal proof only; the transaction service binds this result to the
  // current session, ledger state and time-bounded confirmation separately.
  // Never serialize the internal raw membership or group/source hashes.
  return {status:200,internal:{snapshot:verified.snapshot,groupSourceRevision,geoRevision:snapshot.geoRevision,generatorRevision,sourceSnapshotRevision:groupSourceRevision,boundaries:fullProof,visibleSummary:withoutPoints(full)},body:{ok:true,eligibility:'PREVIEW_ONLY',mutationEnabled:false,vehicleId,tripId,range,
    startedAt:full.startedAt,endedAt:full.endedAt,pointCount:full.pointCount,activityStatus:full.activityStatus,
    snapshotAt:iso(snapshot.asOf),proofRevision}};
}
