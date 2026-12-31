import {createHash} from 'node:crypto';
import {advanceLegacyFence} from './tripLegacyFence.js';
import {requireReviewedRouteSchema,ReviewedRouteSchemaUnavailable} from './tripSchemaAdmission.js';

// Internal storage protocol only. No HTTP entry point or route executor is
// mounted until the trusted, token-independent source proof is integrated.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
const trip=/^trip-[1-9][0-9]{0,18}$/;
const exact=(value,keys)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const isUuid=value=>typeof value==='string'&&uuid.test(value);
const isHash=value=>typeof value==='string'&&hex.test(value);
const validTrip=value=>typeof value==='string'&&trip.test(value)&&BigInt(value.slice(5))<=9223372036854775807n;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure=(error,status=409)=>({status,body:{error}});
export function canonicalCommand(scope,intent){
  if(!isUuid(scope?.commandId)||!isUuid(scope?.actorId)||!isUuid(scope?.vehicleId))return null;
  let normalized;
  if(intent?.kind==='hide'&&exact(intent,['kind','tripId','range','selectionRevision'])&&
    validTrip(intent.tripId)&&['recent','older'].includes(intent.range)&&isHash(intent.selectionRevision)){
    normalized={kind:'hide',tripId:intent.tripId,range:intent.range,selectionRevision:intent.selectionRevision};
  }else if(intent?.kind==='restore'&&validTrip(intent.tripId)&&
    isUuid(intent.suppressionId)&&intent.suppressionId!==scope.commandId&&intent.expectedRevision==='1'){
    if(exact(intent,['kind','suppressionId','expectedRevision','tripId'])){
      normalized={kind:'restore',suppressionId:intent.suppressionId,expectedRevision:'1',tripId:intent.tripId};
    }else if(exact(intent,['kind','suppressionId','expectedRevision','tripId','range','requestDigest'])&&
      ['recent','older'].includes(intent.range)&&isHash(intent.requestDigest)){
      normalized={kind:'restore',suppressionId:intent.suppressionId,expectedRevision:'1',tripId:intent.tripId,range:intent.range,requestDigest:intent.requestDigest};
    }else return null;
  }else return null;
  return {intent:normalized,digest:digest([1,scope.commandId,scope.actorId,scope.vehicleId,normalized])};
}
export function parseCommandGate(row){
  const decimal=value=>typeof value==='string'&&/^(0|[1-9][0-9]*)$/.test(value);
  if(!row||!decimal(row.count)||!decimal(row.generation)||!['0','1'].includes(row.pending)||
    BigInt(row.pending)>BigInt(row.count)||BigInt(row.generation)!==2n*BigInt(row.count)-BigInt(row.pending))
    throw Error('ROUTE_COMMAND_GATE_UNVERIFIED');
  return {pending:row.pending==='1',revision:row.generation};
}
const deterministicRejects=new Set(['ROUTE_SELECTION_STALE','ROUTE_SUPPRESSION_NOT_FOUND','ROUTE_REVISION_CONFLICT','ROUTE_ALREADY_SUPPRESSED','ROUTE_SUPPRESSION_LIMIT']);
export function terminalCommandOutcome(row,result){
  const body=result?.body,intent=row?.intent;
  if(result?.status===200&&exact(body,['ok','id','vehicleId','tripId','revision','restored'])&&
    body.ok===true&&body.vehicleId===row.vehicle_id&&validTrip(body.tripId)){
    if(intent?.kind==='hide'&&body.id===row.id&&body.tripId===intent.tripId&&body.revision==='1'&&body.restored===false||
      intent?.kind==='restore'&&body.id===intent.suppressionId&&body.tripId===intent.tripId&&body.revision==='2'&&body.restored===true)
      return {state:'committed',outcome:{ok:true,id:body.id,vehicleId:body.vehicleId,tripId:body.tripId,revision:body.revision,restored:body.restored}};
  }
  if([404,409].includes(result?.status)&&exact(body,['error'])&&deterministicRejects.has(body.error))
    return {state:'rejected',outcome:{error:body.error}};
  return null;
}

const validScope=(scope,command=true)=>isUuid(scope?.actorId)&&isUuid(scope?.vehicleId)&&isHash(scope?.tokenHash)&&(!command||isUuid(scope?.commandId));
// Same actor/session -> vehicle row lock order as vetted #228; the session
// token hash is only used as query parameter, never stored in the ledger.
async function checkActor(query,scope){
 const actor=(await query(`SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$1
   AND s.token_hash=$2 AND s.expires_at>clock_timestamp() AND u.role='admin' AND NOT u.disabled FOR SHARE OF u,s`,[scope.actorId,scope.tokenHash])).rows[0];
 return actor?null:failure('ADMIN_REQUIRED',403);
}
async function lockScope(query,scope){
 const denied=await checkActor(query,scope);if(denied)return denied;
 const vehicle=(await query('SELECT id FROM vehicles WHERE id=$1 AND active=true FOR NO KEY UPDATE',[scope.vehicleId])).rows[0];
 return vehicle?null:failure('VEHICLE_NOT_FOUND',404);
}
async function transaction(pool,work,{reviewedSchema=false}={}){
 for(let attempt=0;attempt<3;attempt++){
  const client=await pool.connect();let destroy=true;
  try{
   await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
   await client.query("SET LOCAL lock_timeout='1500ms'");
   await client.query("SET LOCAL statement_timeout='5000ms'");
   if(reviewedSchema)await requireReviewedRouteSchema(client,reviewedSchema);
   const result=await work((sql,params)=>client.query(sql,params));
   await client.query('COMMIT');destroy=false;return result;
  }catch(error){
   try{await client.query('ROLLBACK');destroy=false;}catch{}
   if(error instanceof ReviewedRouteSchemaUnavailable)return failure('ROUTE_COMMAND_UNAVAILABLE',503);
   if(['40001','40P01','23505'].includes(error?.code)&&attempt<2)continue;
   if(['40001','40P01','23505','55P03'].includes(error?.code))return failure('ROUTE_COMMAND_WRITE_CONFLICT');
   throw error;
  }finally{client.release(destroy);}
 }
 return failure('ROUTE_COMMAND_WRITE_CONFLICT');
}
export async function readCommandGate(query,vehicleId){
 if(!isUuid(vehicleId))throw Error('ROUTE_COMMAND_GATE_UNVERIFIED');
 const row=(await query(`SELECT COUNT(*)::text AS count,(COUNT(*)+COUNT(*) FILTER (WHERE state<>'pending'))::text AS generation,
   (COUNT(*) FILTER (WHERE state='pending'))::text AS pending FROM gps_trip_suppression_commands WHERE vehicle_id=$1`,[vehicleId])).rows[0];
 return parseCommandGate(row);
}
const readCommand=async(query,id)=>(await query('SELECT * FROM gps_trip_suppression_commands WHERE id=$1 FOR UPDATE',[id])).rows[0];
const pendingCommand=async(query,vehicleId)=>(await query("SELECT * FROM gps_trip_suppression_commands WHERE vehicle_id=$1 AND state='pending' FOR UPDATE",[vehicleId])).rows[0];
const own=(row,scope)=>row?.actor_id===scope.actorId&&row.vehicle_id===scope.vehicleId;
function checkedRow(row){
 const canonical=canonicalCommand({commandId:row?.id,actorId:row?.actor_id,vehicleId:row?.vehicle_id},row?.intent);
 if(!canonical||canonical.digest!==row.command_digest||!['pending','committed','rejected','cancelled'].includes(row.state))throw Error('ROUTE_COMMAND_STORAGE_UNVERIFIED');
 if(row.state==='pending'){
  if(row.outcome!==null||row.terminal_at!==null||row.terminal_actor_id!==null||row.terminal_reason!==null)throw Error('ROUTE_COMMAND_STORAGE_UNVERIFIED');
 }else{
  if(row.terminal_at===null||!isUuid(row.terminal_actor_id)||!(row.terminal_reason==='origin-command'&&row.terminal_actor_id===row.actor_id||row.terminal_reason==='orphan-inactive'&&row.state==='cancelled'&&row.terminal_actor_id!==row.actor_id))throw Error('ROUTE_COMMAND_STORAGE_UNVERIFIED');
  const valid=row.state==='cancelled'?exact(row.outcome,['error'])&&row.outcome.error==='ROUTE_COMMAND_CANCELLED':
    terminalCommandOutcome(row,{status:row.state==='committed'?200:409,body:row.outcome})?.state===row.state;
  if(!valid)throw Error('ROUTE_COMMAND_STORAGE_UNVERIFIED');
 }
 return canonical.intent;
}
function summary(row){
 const intent=checkedRow(row);
 if(intent.kind==='restore'&&Object.hasOwn(intent,'requestDigest')){
  // Own opaque command recovery never serializes the original ledger ID,
  // receipt digest, or stored intent. Old raw HTTP adapter remains HOLD.
  const dto={id:row.id,state:row.state,kind:'restore',vehicleId:row.vehicle_id,tripId:intent.tripId,range:intent.range,expectedRevision:'1'};
  if(row.state==='committed')dto.outcome={ok:true,vehicleId:row.vehicle_id,tripId:intent.tripId,revision:'2',restored:true};
  else if(row.state!=='pending')dto.outcome={error:row.outcome.error};
  return dto;
 }
 return {id:row.id,state:row.state,kind:intent.kind,vehicleId:row.vehicle_id,
   ...(intent.kind==='hide'?{tripId:intent.tripId,range:intent.range}:{suppressionId:intent.suppressionId,expectedRevision:intent.expectedRevision,tripId:intent.tripId}),
   ...(row.state==='pending'?{}:{outcome:row.outcome})};
}
const response=row=>({status:200,body:{command:summary(row)}});
const rawRestore=intent=>intent.kind==='restore'&&!Object.hasOwn(intent,'requestDigest');
const rawUnavailable=()=>failure('ROUTE_COMMAND_UNAVAILABLE',503);
export async function getRouteCommandGate(pool,scope,{reviewedSchema=false}={}){
 if(!validScope(scope,false))return failure('ROUTE_COMMAND_CONTEXT_INVALID',400);
 return transaction(pool,async query=>{
  const denied=await lockScope(query,scope);if(denied)return denied;
  const gate=await readCommandGate(query,scope.vehicleId);
  const expired=await checkActor(query,scope);if(expired)return expired;
  return {status:200,body:{pending:gate.pending,revision:gate.revision}};
 },{reviewedSchema});
}
// Scoped management capability is not inferred from global health. Admission,
// current actor/session and exact active vehicle are checked in one transaction.
export async function getRouteCommandCapability(pool,scope,input,{reviewedSchema=false,mode}={}){
 if(!validScope(scope,false)||!exact(input,['range'])||!['recent','older'].includes(input.range))
   return failure('ROUTE_COMMAND_CONTEXT_INVALID',400);
 if(!reviewedSchema||!['active','drain'].includes(mode))return failure('ROUTE_COMMAND_UNAVAILABLE',503);
 return transaction(pool,async query=>{
  const denied=await lockScope(query,scope);if(denied)return denied;
  const gate=await readCommandGate(query,scope.vehicleId);
  const expired=await checkActor(query,scope);if(expired)return expired;
  return {status:200,body:{vehicleId:scope.vehicleId,range:input.range,contract:'opaque-v1',mode,canMutate:mode==='active',canRecover:true,pending:gate.pending,gateRevision:gate.revision}};
 },{reviewedSchema});
}
export async function findOwnPendingRouteCommand(pool,scope,{opaqueOnly=false,reviewedSchema=false}={}){
 if(!validScope(scope,false))return failure('ROUTE_COMMAND_CONTEXT_INVALID',400);
 return transaction(pool,async query=>{
  const denied=await lockScope(query,scope);if(denied)return denied;
  const row=await pendingCommand(query,scope.vehicleId);
  const expired=await checkActor(query,scope);if(expired)return expired;
  if(opaqueOnly&&own(row,scope)&&rawRestore(checkedRow(row)))return rawUnavailable();
  return {status:200,body:{pending:!!row,command:own(row,scope)?summary(row):null}};
 },{reviewedSchema});
}
export async function getOwnRouteCommand(pool,scope,{opaqueOnly=false,reviewedSchema=false}={}){
 if(!validScope(scope))return failure('ROUTE_COMMAND_CONTEXT_INVALID',400);
 return transaction(pool,async query=>{
  const denied=await lockScope(query,scope);if(denied)return denied;
  const row=await readCommand(query,scope.commandId);
  const expired=await checkActor(query,scope);if(expired)return expired;
  if(opaqueOnly&&own(row,scope)&&rawRestore(checkedRow(row)))return rawUnavailable();
  return own(row,scope)?response(row):failure('ROUTE_COMMAND_NOT_FOUND',404);
 },{reviewedSchema});
}
// The verifier is an internal server collaborator. It must return the exact
// canonical trusted intent derived from source proof, never a request echo.
// This seam is deliberately not exposed via HTTP before that integration.
export async function reserveRouteCommand(pool,scope,intent,verify,{reviewedSchema=false}={}){
 const canonical=canonicalCommand(scope,intent);
 if(!validScope(scope)||scope.confirmation!=='RESERVE_ONE_ROUTE_COMMAND'||!canonical||typeof verify!=='function')
  return failure('ROUTE_COMMAND_CONTEXT_INVALID',400);
 return transaction(pool,async query=>{
  const denied=await lockScope(query,scope);if(denied)return denied;
  const prior=await readCommand(query,scope.commandId);
  if(prior){const expired=await checkActor(query,scope);if(expired)return expired;
    return own(prior,scope)&&prior.command_digest===canonical.digest?response(prior):failure('ROUTE_COMMAND_CONFLICT');}
  const pending=await pendingCommand(query,scope.vehicleId);
  const stale=await checkActor(query,scope);if(stale)return stale;
  if(pending)return failure('ROUTE_COMMAND_PENDING');
  await query('SAVEPOINT route_command_verify');
  const confirmed=canonicalCommand(scope,await verify(query,scope,canonical.intent));
  // Verification cannot accidentally make durable writes in the reservation.
  await query('ROLLBACK TO SAVEPOINT route_command_verify');
  await query('RELEASE SAVEPOINT route_command_verify');
  if(!confirmed||confirmed.digest!==canonical.digest)return failure('ROUTE_COMMAND_PROOF_UNVERIFIED');
  const expired=await lockScope(query,scope);if(expired)return expired;
  await advanceLegacyFence(query,scope.vehicleId);
  const row=(await query(`INSERT INTO gps_trip_suppression_commands(id,actor_id,vehicle_id,intent,command_digest)
    VALUES($1,$2,$3,$4::jsonb,$5) RETURNING *`,[scope.commandId,scope.actorId,scope.vehicleId,JSON.stringify(confirmed.intent),confirmed.digest])).rows[0];
  return response(row);
 },{reviewedSchema});
}

// Server-only authoritative reserve for the opaque restore adapter. The
// verifier and keyed exact receipt digest are trusted collaborators, not
// client values. No initial proof/preflight is accepted.
export async function reserveOpaqueRestoreCommand(pool,scope,request,verify,{reviewedSchema=false}={}){
 if(!validScope(scope)||scope.confirmation!=='RESERVE_ONE_ROUTE_COMMAND'||
   !exact(request,['tripId','range','requestDigest','expiry'])||!validTrip(request.tripId)||
   !['recent','older'].includes(request.range)||!isHash(request.requestDigest)||
   !Number.isSafeInteger(request.expiry)||request.expiry<1e12||request.expiry>=1e13||typeof verify!=='function')
  return failure('ROUTE_RESTORE_CONTEXT_INVALID',400);
 return transaction(pool,async query=>{
  const denied=await lockScope(query,scope);if(denied)return denied;
  const prior=await readCommand(query,scope.commandId);
  if(prior){
   const expired=await checkActor(query,scope);if(expired)return expired;
   if(!own(prior,scope))return failure('ROUTE_COMMAND_CONFLICT');
   const i=checkedRow(prior);
   return i.kind==='restore'&&i.requestDigest===request.requestDigest&&i.range===request.range&&i.tripId===request.tripId?
     response(prior):failure('ROUTE_COMMAND_CONFLICT');
  }
  const pending=await pendingCommand(query,scope.vehicleId);
  const staleActor=await checkActor(query,scope);if(staleActor)return staleActor;
  if(pending)return failure('ROUTE_COMMAND_PENDING');
  await query('SAVEPOINT opaque_restore_verify');
  const proof=await verify(query);
  await query('ROLLBACK TO SAVEPOINT opaque_restore_verify');
  await query('RELEASE SAVEPOINT opaque_restore_verify');
  const proofActor=await checkActor(query,scope);if(proofActor)return proofActor;
  if(proof?.status!==200||!exact(proof.intent,['kind','suppressionId','expectedRevision','tripId'])||
    proof.intent.kind!=='restore'||proof.intent.tripId!==request.tripId)
   return failure('ROUTE_RESTORE_HANDLE_STALE');
  const canonical=canonicalCommand(scope,{...proof.intent,range:request.range,requestDigest:request.requestDigest});
  if(!canonical)return failure('ROUTE_RESTORE_HANDLE_STALE');
  await query('SAVEPOINT opaque_restore_persist');
  const discard=async result=>{
   await query('ROLLBACK TO SAVEPOINT opaque_restore_persist');
   await query('RELEASE SAVEPOINT opaque_restore_persist');
   return result;
  };
  await advanceLegacyFence(query,scope.vehicleId);
  const expired=await checkActor(query,scope);if(expired)return await discard(expired);
  // DB clock and session authorization are checked in the actual INSERT,
  // after fence/locks and the final actor recheck. An expired/rejected
  // request rolls back the fence with the savepoint.
  const row=(await query(`INSERT INTO gps_trip_suppression_commands(id,actor_id,vehicle_id,intent,command_digest)
    SELECT $1,$2,$3,$4::jsonb,$5
    WHERE clock_timestamp()<to_timestamp($6::double precision/1000)
      AND EXISTS(SELECT 1 FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$2
        AND s.token_hash=$7 AND s.expires_at>clock_timestamp() AND u.role='admin' AND NOT u.disabled)
    RETURNING *`,[scope.commandId,scope.actorId,scope.vehicleId,JSON.stringify(canonical.intent),canonical.digest,request.expiry,scope.tokenHash])).rows[0];
  if(!row){
   const auth=await checkActor(query,scope);
   return await discard(auth??failure('ROUTE_RESTORE_HANDLE_STALE'));
  }
  await query('RELEASE SAVEPOINT opaque_restore_persist');
  return response(row);
 },{reviewedSchema});
}

async function terminalize(query,row,state,outcome){
 const changed=(await query(`UPDATE gps_trip_suppression_commands SET state=$2,outcome=$3::jsonb,terminal_at=clock_timestamp(),terminal_actor_id=$4,terminal_reason=$5
  WHERE id=$1 AND state='pending' RETURNING *`,[row.id,state,JSON.stringify(outcome),row.actor_id,'origin-command'])).rows[0];
 if(!changed)throw Error('ROUTE_COMMAND_STORAGE_UNVERIFIED');
 return response(changed);
}
export async function cancelRouteCommand(pool,scope,{opaqueOnly=false,reviewedSchema=false}={}){
 if(!validScope(scope)||scope.confirmation!=='CANCEL_ONE_ROUTE_COMMAND')return failure('ROUTE_COMMAND_CONTEXT_INVALID',400);
 return transaction(pool,async query=>{
  const denied=await lockScope(query,scope);if(denied)return denied;
  const row=await readCommand(query,scope.commandId);
  const stale=await checkActor(query,scope);if(stale)return stale;
  if(!own(row,scope))return failure('ROUTE_COMMAND_NOT_FOUND',404);
  const intent=checkedRow(row);
  if(opaqueOnly&&rawRestore(intent))return rawUnavailable();
  if(row.state!=='pending')return response(row);
  const expired=await lockScope(query,scope);if(expired)return expired;
  return terminalize(query,row,'cancelled',{error:'ROUTE_COMMAND_CANCELLED'});
 },{reviewedSchema});
}
// The route executor must use the supplied transaction query only. Uncertain,
// malformed or transient results roll back every effect; known rejection
// rolls back effects to the savepoint before writing an immutable tombstone.
export async function executeRouteCommand(pool,scope,execute,{opaqueOnly=false,reviewedSchema=false}={}){
 if(!validScope(scope)||scope.confirmation!=='EXECUTE_ONE_ROUTE_COMMAND'||typeof execute!=='function')
  return failure('ROUTE_COMMAND_CONTEXT_INVALID',400);
 return transaction(pool,async query=>{
  const denied=await lockScope(query,scope);if(denied)return denied;
  const row=await readCommand(query,scope.commandId);
  const stale=await checkActor(query,scope);if(stale)return stale;
  if(!own(row,scope))return failure('ROUTE_COMMAND_NOT_FOUND',404);
  const intent=checkedRow(row);
  if(opaqueOnly&&rawRestore(intent))return rawUnavailable();
  if(row.state!=='pending')return response(row);
  await query('SAVEPOINT route_command_effect');
  const terminal=terminalCommandOutcome(row,await execute(query,intent,scope));
  if(!terminal)throw Error('ROUTE_COMMAND_OUTCOME_UNVERIFIED');
  if(terminal.state==='rejected')await query('ROLLBACK TO SAVEPOINT route_command_effect');
  await query('RELEASE SAVEPOINT route_command_effect');
  // A session which expires while source proof is read cannot commit.
  const expired=await lockScope(query,scope);if(expired)throw Error('ROUTE_COMMAND_AUTH_CHANGED');
  return terminalize(query,row,terminal.state,terminal.outcome);
 },{reviewedSchema});
}

/** Internal orphan fence. No foreign command ID or private intent is accepted/read/returned. */
export async function cancelOrphanRouteCommand(pool,scope,{opaqueOnly=false,reviewedSchema=false}={}){
 if(!exact(scope,['actorId','vehicleId','tokenHash','confirmation','expectedRevision'])||!validScope(scope,false)||
  scope.confirmation!=='CANCEL_ORPHAN_ROUTE_COMMAND'||typeof scope.expectedRevision!=='string'||!/^(0|[1-9][0-9]*)$/.test(scope.expectedRevision))
  return failure('ROUTE_COMMAND_CONTEXT_INVALID',400);
 return transaction(pool,async query=>{
  // Nonlocking admission only. Lock both users in deterministic UUID order
  // before the current session, then vehicle and command. Recheck all facts.
  const admitted=(await query(`SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$1
   AND s.token_hash=$2 AND s.expires_at>clock_timestamp() AND u.role='admin' AND NOT u.disabled`,[scope.actorId,scope.tokenHash])).rows[0];
  if(!admitted)return failure('ADMIN_REQUIRED',403);
  const initial=(await query("SELECT id,actor_id FROM gps_trip_suppression_commands WHERE vehicle_id=$1 AND state='pending'",[scope.vehicleId])).rows[0];
  if(!initial||initial.actor_id===scope.actorId||!isUuid(initial.actor_id)){
    const expired=await checkActor(query,scope);return expired||failure('ROUTE_ORPHAN_NOT_CONFIRMED');
  }
  const ids=[scope.actorId,initial.actor_id].sort();
  const users=(await query('SELECT id,role,disabled FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',[ids])).rows;
  const origin=users.find(u=>u.id===initial.actor_id);
  const current=await checkActor(query,scope);if(current)return current;
  if(!origin||typeof origin.disabled!=='boolean'||!['admin','employee','locator'].includes(origin.role)||
     origin.role==='admin'&&!origin.disabled)return failure('ROUTE_ORPHAN_NOT_CONFIRMED');
  const vehicle=(await query('SELECT id FROM vehicles WHERE id=$1 AND active=true FOR NO KEY UPDATE',[scope.vehicleId])).rows[0];
  if(!vehicle)return failure('VEHICLE_NOT_FOUND',404);
  // Match canonicalCommand's exact JS JSON.stringify order. Every accepted
  // value is a constrained ASCII string; to_jsonb(text)::text quotes it
  // without JSONB object ordering/whitespace. Only a boolean leaves SQL.
  const pending=(await query(opaqueOnly?`SELECT id,actor_id, (CASE
    WHEN intent->>'kind'='hide' AND (SELECT count(*) FROM jsonb_object_keys(intent))=4
      AND intent ?& ARRAY['kind','tripId','range','selectionRevision']
      AND jsonb_typeof(intent->'kind')='string' AND jsonb_typeof(intent->'tripId')='string'
      AND jsonb_typeof(intent->'range')='string' AND jsonb_typeof(intent->'selectionRevision')='string'
      AND intent->>'tripId' ~ '^trip-[1-9][0-9]{0,18}$'
      AND (length(intent->>'tripId')<24 OR substring(intent->>'tripId' FROM 6) COLLATE "C" <= '9223372036854775807')
      AND intent->>'range' IN ('recent','older') AND intent->>'selectionRevision' ~ '^[0-9a-f]{64}$'
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.format(
        '[1,%s,%s,%s,{"kind":"hide","tripId":%s,"range":%s,"selectionRevision":%s}]',
        pg_catalog.to_jsonb(id::text)::text,pg_catalog.to_jsonb(actor_id::text)::text,pg_catalog.to_jsonb(vehicle_id::text)::text,
        pg_catalog.to_jsonb(intent->>'tripId')::text,pg_catalog.to_jsonb(intent->>'range')::text,
        pg_catalog.to_jsonb(intent->>'selectionRevision')::text),'UTF8')),'hex')=command_digest
      THEN false
    WHEN intent->>'kind'='restore' AND (SELECT count(*) FROM jsonb_object_keys(intent))=6
      AND intent ?& ARRAY['kind','suppressionId','expectedRevision','tripId','range','requestDigest']
      AND jsonb_typeof(intent->'kind')='string' AND jsonb_typeof(intent->'suppressionId')='string'
      AND jsonb_typeof(intent->'expectedRevision')='string' AND jsonb_typeof(intent->'tripId')='string'
      AND jsonb_typeof(intent->'range')='string' AND jsonb_typeof(intent->'requestDigest')='string'
      AND intent->>'suppressionId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND intent->>'suppressionId' <> id::text AND intent->>'expectedRevision'='1'
      AND intent->>'tripId' ~ '^trip-[1-9][0-9]{0,18}$'
      AND (length(intent->>'tripId')<24 OR substring(intent->>'tripId' FROM 6) COLLATE "C" <= '9223372036854775807')
      AND intent->>'range' IN ('recent','older') AND intent->>'requestDigest' ~ '^[0-9a-f]{64}$'
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.format(
        '[1,%s,%s,%s,{"kind":"restore","suppressionId":%s,"expectedRevision":%s,"tripId":%s,"range":%s,"requestDigest":%s}]',
        pg_catalog.to_jsonb(id::text)::text,pg_catalog.to_jsonb(actor_id::text)::text,pg_catalog.to_jsonb(vehicle_id::text)::text,
        pg_catalog.to_jsonb(intent->>'suppressionId')::text,pg_catalog.to_jsonb(intent->>'expectedRevision')::text,
        pg_catalog.to_jsonb(intent->>'tripId')::text,pg_catalog.to_jsonb(intent->>'range')::text,
        pg_catalog.to_jsonb(intent->>'requestDigest')::text),'UTF8')),'hex')=command_digest
      THEN false ELSE true END) AS legacy_raw
    FROM gps_trip_suppression_commands WHERE vehicle_id=$1 AND state='pending' FOR UPDATE`:
    "SELECT id,actor_id FROM gps_trip_suppression_commands WHERE vehicle_id=$1 AND state='pending' FOR UPDATE",[scope.vehicleId])).rows[0];
  const gate=await readCommandGate(query,scope.vehicleId);
  const expired=await checkActor(query,scope);if(expired)return expired;
  if(!pending||pending.id!==initial.id||pending.actor_id!==initial.actor_id||!gate.pending||gate.revision!==scope.expectedRevision)
   return failure('ROUTE_COMMAND_GATE_STALE');
  if(opaqueOnly&&pending.legacy_raw!==false)return rawUnavailable();
  const changed=(await query(`UPDATE gps_trip_suppression_commands SET state=$2,outcome=$3::jsonb,terminal_at=clock_timestamp(),
    terminal_actor_id=$4,terminal_reason=$5 WHERE id=$1 AND state='pending' RETURNING state`,
    [pending.id,'cancelled',JSON.stringify({error:'ROUTE_COMMAND_CANCELLED'}),scope.actorId,'orphan-inactive'])).rows[0];
  if(changed?.state!=='cancelled')throw Error('ROUTE_COMMAND_STORAGE_UNVERIFIED');
  const next=await readCommandGate(query,scope.vehicleId);
  if(next.pending||BigInt(next.revision)!==BigInt(gate.revision)+1n)throw Error('ROUTE_COMMAND_GATE_UNVERIFIED');
  return {status:200,body:{...next,cancelled:true}};
 },{reviewedSchema});
}
