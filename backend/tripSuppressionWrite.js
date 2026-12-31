import {createHash} from 'node:crypto';
import {restoreSummaryFromExact} from './tripRestoreSummary.js';
import {requireReviewedRouteSchema,ReviewedRouteSchemaUnavailable} from './tripSchemaAdmission.js';
import {confirmTripSelection,classifySuppression} from './tripSuppressionPolicy.js';
import {deriveSuppressionPreview,readSuppressionPreviewSnapshot,readSuppressionContext,validSuppressionPreviewRequest} from './tripSuppressionPreview.js';
import {deriveTargetSuppression,buildVisibleSuppressionEvidence} from './tripSuppressionTarget.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=(error,status=409)=>({status,body:{error}});
const limit=16;
const activeLedger=async(query,vehicleId,{restoreSummary=false}={})=>(await query(`SELECT *${restoreSummary?",started_at=date_trunc('milliseconds',started_at) AS restore_start_ms_exact,ended_at=date_trunc('milliseconds',ended_at) AS restore_end_ms_exact":''} FROM gps_trip_suppressions WHERE vehicle_id=$1 AND restored_at IS NULL
  ORDER BY id LIMIT ${limit+1}`,[vehicleId])).rows;
// The application never deletes audit rows; every insert and each restore
// advances this per-vehicle generation, including when active state returns empty.
const ledgerGeneration=async(query,vehicleId)=>{
  const row=(await query('SELECT COUNT(*)::text AS count,COALESCE(SUM(revision),0)::text AS generation FROM gps_trip_suppressions WHERE vehicle_id=$1',[vehicleId])).rows[0];
  if(!row||typeof row.count!=='string'||typeof row.generation!=='string'||!/^[0-9]+$/.test(row.count)||!/^[0-9]+$/.test(row.generation)||BigInt(row.generation)<BigInt(row.count))throw Error('ROUTE_LEDGER_GENERATION_UNVERIFIED');
  return [row.count,row.generation];
};
const previewBucketMs=150*1000;
const previewBucket=result=>Math.floor(Date.parse(result.body.snapshotAt)/previewBucketMs);
const selectionRevision=(result,context,ledger,generation,bucket=previewBucket(result))=>hash([3,context.actorId,context.tokenHash,bucket,result.body.proofRevision,generation,ledger.map(row=>[row.id,String(row.revision)])]);
export async function makeSuppressionPreview(query,context){
  const source=await readSuppressionPreviewSnapshot({query,...context});
  if(source.error)return fail(source.error,source.status);
  if(typeof context.readVisibleRows!=='function')return fail('ROUTE_WINDOW_UNVERIFIED',503);
  const visibleRows=await context.readVisibleRows(query);
  const result=await deriveTargetSuppression(query,source,visibleRows,context);
  if(result.status!==200)return result;
  const ledger=await activeLedger(query,context.vehicleId);
  const generation=await ledgerGeneration(query,context.vehicleId);
  if(ledger.length>=limit)return fail('ROUTE_SUPPRESSION_LIMIT');
  if(ledger.some(row=>String(row.trip_anchor_id)===context.tripId.slice(5)))return fail('ROUTE_ALREADY_SUPPRESSED');
  return {...result,internal:{...result.internal,stableSelectionRevision:hash(['route-command-selection-v1',context.actorId,context.vehicleId,context.tripId,context.range,result.body.proofRevision,generation,ledger.map(row=>[row.id,String(row.revision)])]),previousProofRevision:selectionRevision(result,context,ledger,generation,previewBucket(result)-1)},
    body:{...result.body,eligibility:'CONFIRMABLE',mutationEnabled:true,
    proofRevision:selectionRevision(result,context,ledger,generation),expiresAt:new Date((previewBucket(result)+2)*previewBucketMs).toISOString()}};
}
export function validSuppressionWrite(input){
  return validSuppressionPreviewRequest(input)&&typeof input?.idempotencyKey==='string'&&uuid.test(input.idempotencyKey)&&typeof input?.proofRevision==='string'&&hex.test(input.proofRevision)&&input.confirmation==='SUPPRESS_ONE_ROUTE';
}
const response=row=>({status:200,body:{ok:true,id:row.id,vehicleId:row.vehicle_id,tripId:'trip-'+row.trip_anchor_id,
  revision:String(row.revision),restored:row.restored_at!=null}});
async function lockActorAndVehicle(query,context){
  const actor=(await query(`SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$1
    AND s.token_hash=$2 AND s.expires_at>clock_timestamp() AND u.role='admin' AND NOT u.disabled FOR SHARE OF u,s`,[context.actorId,context.tokenHash])).rows[0];
  if(!actor)return fail('ADMIN_REQUIRED',403);
  const vehicle=(await query('SELECT id FROM vehicles WHERE id=$1 AND active=true FOR NO KEY UPDATE',[context.vehicleId])).rows[0];
  if(!vehicle)return fail('VEHICLE_NOT_FOUND',404);
  return null;
}
export async function suppressOne(query,context){
  if(!validSuppressionWrite(context))return fail('ROUTE_CONFIRMATION_INVALID',400);
  const denied=await lockActorAndVehicle(query,context);if(denied)return denied;
  const prior=(await query('SELECT * FROM gps_trip_suppressions WHERE id=$1',[context.idempotencyKey])).rows[0];
  const requestHash=hash([context.vehicleId,context.tripId,context.range,context.proofRevision]);
  if(prior)return prior.vehicle_id===context.vehicleId&&prior.created_by===context.actorId&&prior.evidence?.requestHash===requestHash
    ?{status:200,body:{...response(prior).body,replayed:true}}:fail('ROUTE_IDEMPOTENCY_CONFLICT');
  const current=await makeSuppressionPreview(query,{...context,writer:true});
  if(current.status!==200)return current;
  if(current.body.proofRevision!==context.proofRevision&&current.internal.previousProofRevision!==context.proofRevision)return fail('ROUTE_SELECTION_STALE');
  return insertVerifiedSuppression(query,context,current,requestHash);
}
async function insertVerifiedSuppression(query,context,current,requestHash){
  const p=current.internal;
  const selection=confirmTripSelection(p.snapshot,{...context,fingerprint:p.snapshot.selectionFingerprint});
  if(!selection.ok)return fail(selection.error);
  const evidence={...selection.evidence,requestHash};
  const expired=await lockActorAndVehicle(query,context);if(expired)return expired;
  const created=(await query(`INSERT INTO gps_trip_suppressions(id,vehicle_id,trip_anchor_id,started_at,ended_at,evidence,
    membership_fingerprint,selection_fingerprint,source_snapshot_revision,group_source_revision,geofence_revision,generator_revision,created_by)
    VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [context.idempotencyKey,context.vehicleId,context.tripId.slice(5),current.body.startedAt,current.body.endedAt,JSON.stringify(evidence),
      p.snapshot.membershipFingerprint,p.snapshot.selectionFingerprint,p.sourceSnapshotRevision,p.groupSourceRevision,p.geoRevision,p.generatorRevision,context.actorId])).rows[0];
  return response(created);
}
export async function restoreOne(query,context){
  if(typeof context.vehicleId!=='string'||!uuid.test(context.vehicleId)||typeof context.id!=='string'||!uuid.test(context.id)||
    context.expectedRevision!=='1'||context.confirmation!=='RESTORE_ONE_ROUTE')return fail('ROUTE_CONFIRMATION_INVALID',400);
  const denied=await lockActorAndVehicle(query,context);if(denied)return denied;
  const row=(await query('SELECT * FROM gps_trip_suppressions WHERE vehicle_id=$1 AND id=$2 FOR UPDATE',[context.vehicleId,context.id])).rows[0];
  if(!row)return fail('ROUTE_SUPPRESSION_NOT_FOUND',404);
  if(row.restored_at!=null)return row.restored_by===context.actorId&&String(row.revision)==='2'?{status:200,body:{...response(row).body,replayed:true}}:fail('ROUTE_REVISION_CONFLICT');
  const expired=await lockActorAndVehicle(query,context);if(expired)return expired;
  const restored=(await query(`UPDATE gps_trip_suppressions SET restored_by=$3,restored_at=clock_timestamp(),revision=revision+1
    WHERE vehicle_id=$1 AND id=$2 AND revision=1 AND restored_at IS NULL RETURNING *`,[context.vehicleId,context.id,context.actorId])).rows[0];
  return restored?response(restored):fail('ROUTE_REVISION_CONFLICT');
}
export async function withSuppressionWrite(pool,work,{reviewedSchema}={}){
  for(let n=0;n<3;n++){
    const client=await pool.connect();let destroy=true;
    try{
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      await client.query("SET LOCAL lock_timeout='1500ms'");
      await client.query("SET LOCAL statement_timeout='5000ms'");
      if(reviewedSchema)await requireReviewedRouteSchema(client,reviewedSchema===true?{}:reviewedSchema);
      const result=await work((sql,params)=>client.query(sql,params));
      await client.query('COMMIT');destroy=false;return result;
    }catch(error){
      try{await client.query('ROLLBACK');destroy=false;}catch{}
      if(error instanceof ReviewedRouteSchemaUnavailable)return fail('ROUTE_COMMAND_UNAVAILABLE',503);
      if(['40001','40P01','23505'].includes(error?.code)&&n<2)continue;
      if(['40001','40P01','23505','55P03'].includes(error?.code))return fail('ROUTE_WRITE_CONFLICT');
      throw error;
    }finally{client.release(destroy);}
  }
  return fail('ROUTE_WRITE_CONFLICT');
}
export async function fetchProjection(query,vehicleId,range,generatorRevision,visibleRows,{writer=false}={}){
  const ledger=await activeLedger(query,vehicleId,{restoreSummary:writer});
  const summaryByTripId=new Map();
  const generation=await ledgerGeneration(query,vehicleId);
  if(!ledger.length)return {hidden:new Set(),reviewRequired:false,management:[],summaryByTripId,revision:hash([generation,[],[],false])};
  const management=ledger.map(row=>({id:row.id,tripId:'trip-'+row.trip_anchor_id,revision:String(row.revision),startedAt:row.started_at,endedAt:row.ended_at}));
  const revision=projection=>hash([generation,ledger.map(row=>[row.id,String(row.revision)]),[...projection.hidden].sort(),projection.reviewRequired]);
  const uncertain={hidden:new Set(),reviewRequired:true,management,summaryByTripId};
  if(ledger.length>limit)return {...uncertain,revision:revision(uncertain)};
  const source=await readSuppressionContext({query,vehicleId,writer});
  if(source.error||!Array.isArray(visibleRows))return {...uncertain,revision:revision(uncertain)};
  const projection={hidden:new Set(),reviewRequired:false};
  const candidates=ledger.filter(row=>projectionScope(source,row,range)==='CANDIDATE');
  const visibleEvidence=candidates.length?buildVisibleSuppressionEvidence(source,visibleRows,range,candidates.map(row=>'trip-'+row.trip_anchor_id)):new Map();
  if(!visibleEvidence)return {...uncertain,revision:revision(uncertain)};
  for(const row of ledger){
    const scope=projectionScope(source,row,range);
    if(scope==='SKIP')continue;
    if(scope==='REVIEW'){projection.reviewRequired=true;continue;}
    const tripId='trip-'+row.trip_anchor_id;
    const result=await deriveTargetSuppression(query,source,visibleRows,{vehicleId,tripId,range,generatorRevision},visibleEvidence);
    if(matchesSuppression(source,row,result)){
      projection.hidden.add(tripId);
      if(writer)summaryByTripId.set(tripId,restoreSummaryFromExact(row,result.internal.snapshot));
    }else projection.reviewRequired=true;
  }
  return {...projection,management,summaryByTripId,revision:revision(projection)};
}
const millis=value=>value instanceof Date?value.getTime():Date.parse(value);
function projectionScope(source,row,range){
  const start=millis(row.started_at),end=millis(row.ended_at),lower=Date.parse(range==='older'?source.olderFrom:source.recentFrom),upper=Date.parse(source.recentFrom);
  if(![start,end,lower,upper].every(Number.isFinite))return 'REVIEW';
  if(end<lower||(range==='older'&&start>=upper))return 'SKIP';
  return start<lower?'REVIEW':'CANDIDATE';
}
function matchesSuppression(source,row,result){
  const p=result.internal;
  return result.status===200&&row.vehicle_id===source.vehicleId&&
      row.membership_fingerprint===p.snapshot.membershipFingerprint&&row.selection_fingerprint===p.snapshot.selectionFingerprint&&
      row.group_source_revision===p.groupSourceRevision&&row.geofence_revision===p.geoRevision&&row.generator_revision===p.generatorRevision&&
      classifySuppression(row.evidence,p.snapshot)==='EXACT_MATCH';
}
// Pure bounded fixture projection; runtime uses the actual legacy window and
// contiguous targeted PostgreSQL source in fetchProjection above.
export function projectSuppression(source,ledger,range,generatorRevision){
  const hidden=new Set();let reviewRequired=false;
  for(const row of ledger){
    const scope=projectionScope(source,row,range);
    if(scope==='SKIP')continue;
    if(scope==='REVIEW'){reviewRequired=true;continue;}
    const tripId='trip-'+row.trip_anchor_id;
    const result=deriveSuppressionPreview(source,{vehicleId:source.vehicleId,tripId,range,generatorRevision});
    if(matchesSuppression(source,row,result))hidden.add(tripId);else reviewRequired=true;
  }
  return {hidden,reviewRequired};
}

/** Internal-only adapter: fresh session-bound confirmation is admission only. */
export async function deriveReservedHideIntent(query,context){
 const current=await makeSuppressionPreview(query,{...context,writer:true});
 if(current.status!==200)return current;
 if(!hex.test(context.proofRevision??'')||(context.proofRevision!==current.body.proofRevision&&context.proofRevision!==current.internal.previousProofRevision))
  return fail('ROUTE_SELECTION_STALE');
 return {status:200,intent:{kind:'hide',tripId:context.tripId,range:context.range,selectionRevision:current.internal.stableSelectionRevision}};
}
export async function executeReservedHide(query,scope,intent){
 if(intent?.kind!=='hide'||!hex.test(intent.selectionRevision??'')||!uuid.test(scope.commandId??''))return fail('ROUTE_COMMAND_PROOF_UNVERIFIED',503);
 const context={...scope,tripId:intent.tripId,range:intent.range,idempotencyKey:scope.commandId};
 const current=await makeSuppressionPreview(query,{...context,writer:true});
 if(current.status!==200)return current;
 if(current.internal.stableSelectionRevision!==intent.selectionRevision)return fail('ROUTE_SELECTION_STALE');
 return insertVerifiedSuppression(query,context,current,hash(['route-command-effect-v1',scope.commandId,scope.actorId,scope.vehicleId,intent]));
}
export async function deriveReservedRestoreIntent(query,scope){
 if(!uuid.test(scope.suppressionId??'')||scope.expectedRevision!=='1')return fail('ROUTE_CONFIRMATION_INVALID',400);
 const denied=await lockActorAndVehicle(query,scope);if(denied)return denied;
 const row=(await query('SELECT * FROM gps_trip_suppressions WHERE vehicle_id=$1 AND id=$2 FOR UPDATE',[scope.vehicleId,scope.suppressionId])).rows[0];
 if(!row)return fail('ROUTE_SUPPRESSION_NOT_FOUND',404);
 if(row.restored_at!=null||String(row.revision)!=='1'||!(/^[1-9][0-9]*$/).test(String(row.trip_anchor_id)))return fail('ROUTE_REVISION_CONFLICT');
 return {status:200,intent:{kind:'restore',suppressionId:scope.suppressionId,expectedRevision:'1',tripId:'trip-'+row.trip_anchor_id}};
}
export async function executeReservedRestore(query,scope,intent){
 if(intent?.kind!=='restore')return fail('ROUTE_COMMAND_PROOF_UNVERIFIED',503);
 const current=await deriveReservedRestoreIntent(query,{...scope,suppressionId:intent.suppressionId,expectedRevision:intent.expectedRevision});
 if(current.status!==200)return current;
 if(current.intent.tripId!==intent.tripId)return fail('ROUTE_REVISION_CONFLICT');
 const expired=await lockActorAndVehicle(query,scope);if(expired)return expired;
 const restored=(await query(`UPDATE gps_trip_suppressions SET restored_by=$3,restored_at=clock_timestamp(),revision=revision+1
 WHERE vehicle_id=$1 AND id=$2 AND revision=1 AND restored_at IS NULL RETURNING *`,[scope.vehicleId,intent.suppressionId,scope.actorId])).rows[0];
 return restored?response(restored):fail('ROUTE_REVISION_CONFLICT');
}

export async function previewReservedRoute(query,context){
 const result=await makeSuppressionPreview(query,{...context,writer:true});
 const denied=await lockActorAndVehicle(query,context);if(denied)return denied;
 // The vehicle lock itself may wait; use wall-clock session expiry again
 // immediately before emitting any proof or route summary.
 const actor=(await query(`SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$1
  AND s.token_hash=$2 AND s.expires_at>clock_timestamp() AND u.role='admin' AND NOT u.disabled FOR SHARE OF u,s`,[context.actorId,context.tokenHash])).rows[0];
 return actor?{status:result.status,body:result.body}:fail('ADMIN_REQUIRED',403);
}
