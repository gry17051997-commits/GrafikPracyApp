import {buildTrips} from './tripHistory.js';
import {deriveSuppressionPreview,MAX_PREVIEW_RAW_POINTS,validSuppressionPreviewRequest} from './tripSuppressionPreview.js';

const fail=(error,status=409)=>({status,body:{error,mutationEnabled:false}});
const safeId=value=>typeof value==='string'&&/^[1-9][0-9]*$/.test(value)&&Number.isSafeInteger(Number(value));
const summary=trip=>{const {points,...rest}=trip;return rest;};
const compare=(a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt)||Number(a.id)-Number(b.id);

// Segment the actual legacy window once per projection, not once per active
// suppression. Request internal member identity only for selected IDs; public
// DTO and unrelated list point materialization remain unchanged.
export function buildVisibleSuppressionEvidence(context,visibleRows,range,tripIds){
  if(!context||!Array.isArray(visibleRows)||visibleRows.length>120000||
    !Array.isArray(tripIds)||tripIds.length>16)return null;
  const ids=new Set(tripIds),proofs=new Map();let duplicate=false;
  const actual=buildTrips(visibleRows,{vehicleId:context.vehicleId,includePoints:false,
    detailTripId:ids.size===1?[...ids][0]:null,warehouseGeo:context.warehouseGeo,
    requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true,
    activityAsOf:Date.parse(context.asOf),recentWindow:range==='recent',
    suppressionProofTripIds:ids,suppressionMembershipLimit:MAX_PREVIEW_RAW_POINTS,
    onSuppressionProof:({members,...proof})=>{if(proofs.has(proof.tripId))duplicate=true;else proofs.set(proof.tripId,{proof,members});}});
  const selected=actual.filter(trip=>ids.has(trip.id));
  if(duplicate||new Set(selected.map(trip=>trip.id)).size!==selected.length)return null;
  return new Map(selected.map(trip=>[trip.id,{trip,...proofs.get(trip.id)}]));
}
// This is the actual current legacy window captured via readTripHistoryRows
// within the caller's RR/SERIALIZABLE transaction, never whole retention.
export async function deriveTargetSuppression(query,context,visibleRows,request,visibleEvidence){
  if(!validSuppressionPreviewRequest(request)||!context||context.vehicleId!==request.vehicleId||
    !Array.isArray(visibleRows)||visibleRows.length>120000)return fail('ROUTE_PREVIEW_CONTEXT_INVALID',400);
  const {vehicleId,tripId,range,generatorRevision}=request;
  const candidates=visibleEvidence??buildVisibleSuppressionEvidence(context,visibleRows,range,[tripId]);
  const actual=candidates?.get(tripId),visible=actual?.trip,proof=actual?.proof,members=actual?.members;
  if(!visible)return fail('TRIP_NOT_FOUND',404);
  if(!proof?.left||!proof?.right||!proof?.closure||!['outside_dwell','warehouse_dwell'].includes(proof.closure.kind)||
    ![proof.left,proof.right,proof.closure].every(p=>safeId(p.id)&&Number.isFinite(Date.parse(p.observedAt))))
    return fail('ROUTE_BOUNDARY_UNVERIFIED');
  if(visible.activityStatus!=='completed'||visible.completed!==true)return fail('ROUTE_NOT_CONFIRMED_COMPLETE');
  if(!Array.isArray(members))return fail('ROUTE_PROOF_SOURCE_LIMIT');
  const end=compare(proof.right,proof.closure)>=0?proof.right:proof.closure;
  // Bound by the actual server-derived left and later right witness. This one
  // SQL statement includes every raw observation, even coarse/invalid ones,
  // between the exact PostgreSQL timestamp+id tuples in the same snapshot.
  const rawRows=(await query(`WITH endpoints AS (
    SELECT l.observed_at AS left_at,l.id AS left_id,r.observed_at AS right_at,r.id AS right_id
    FROM gps_history l JOIN gps_history r ON r.vehicle_id=l.vehicle_id
    WHERE l.vehicle_id=$1 AND l.id=$2 AND r.id=$3
    AND NOT EXISTS (SELECT 1 FROM gps_history x WHERE x.vehicle_id=l.vehicle_id
      AND x.observed_at>=date_trunc('milliseconds',l.observed_at)
      AND x.observed_at<date_trunc('milliseconds',l.observed_at)+INTERVAL '1 millisecond'
      AND x.observed_at<>l.observed_at)
    AND NOT EXISTS (SELECT 1 FROM gps_history x WHERE x.vehicle_id=r.vehicle_id
      AND x.observed_at>=date_trunc('milliseconds',r.observed_at)
      AND x.observed_at<date_trunc('milliseconds',r.observed_at)+INTERVAL '1 millisecond'
      AND x.observed_at<>r.observed_at)
  )
  SELECT h.id::text AS id,h.vehicle_id::text AS vehicle_id,h.latitude,h.longitude,h.accuracy,h.altitude,h.speed,h.heading,
    h.observed_at,h.received_at,h.observed_at::text AS observed_text,h.received_at::text AS received_text,
    h.driver_key,h.driver_name,h.driver_color,h.shift_date,h.shift_number,h.shift_started_at,h.shift_ended_at,
    h.shift_started_at::text AS shift_started_text,h.shift_ended_at::text AS shift_ended_text,h.point_id
    FROM endpoints b JOIN gps_history h ON h.vehicle_id=$1
    AND (h.observed_at,h.id)>=(b.left_at,b.left_id) AND (h.observed_at,h.id)<=(b.right_at,b.right_id)
    ORDER BY h.observed_at,h.id LIMIT $4`,[vehicleId,proof.left.id,end.id,MAX_PREVIEW_RAW_POINTS+1])).rows;
  if(rawRows.length>MAX_PREVIEW_RAW_POINTS)return fail('ROUTE_PROOF_SOURCE_LIMIT');
  if(rawRows.length<2||rawRows[0].id!==proof.left.id||rawRows.at(-1).id!==end.id)return fail('ROUTE_BOUNDARY_UNVERIFIED');
  const verified=deriveSuppressionPreview({...context,rawRows},{vehicleId,tripId,range,generatorRevision});
  if(verified.status!==200)return verified;
  const p=verified.internal;
  // We have to prove that closing this independently bounded group is exactly
  // the same group as the route currently presented by the ordinary window.
  if(JSON.stringify(p.boundaries)!==JSON.stringify(proof)||
    JSON.stringify(p.visibleSummary)!==JSON.stringify(summary(visible))||
    members.length!==p.snapshot.members.length||
    members.some((point,i)=>point.id!==p.snapshot.members[i].id||point.observedAt!==p.snapshot.members[i].observedAt))
    return fail('ROUTE_WINDOW_MISMATCH');
  return verified;
}
