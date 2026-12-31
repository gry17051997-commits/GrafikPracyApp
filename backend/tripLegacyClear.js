// Internal candidate; future HTTP mount must run the reviewed schema gate
// and preserve existing rate/admission/no-store behavior. No public import.
import {readCommandGate} from './tripSuppressionCommand.js';
import {advanceLegacyFence} from './tripLegacyFence.js';
import {requireReviewedRouteSchema} from './tripSchemaAdmission.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
const fail=(status,error)=>({status,body:{error}});
const actor=async(q,s)=>(await q(`SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$1
 AND s.token_hash=$2 AND s.expires_at>clock_timestamp() AND u.role='admin' AND NOT u.disabled FOR SHARE OF u,s`,[s.actorId,s.tokenHash])).rows[0];
export async function clearLegacyRouteHistory(pool,scope,{reviewedSchema=false}={}){
 if(!uuid.test(scope?.actorId??'')||!uuid.test(scope?.vehicleId??'')||!hex.test(scope?.tokenHash??'')||!['POST','DELETE'].includes(scope?.method))
   return fail(400,'ROUTE_COMMAND_CONTEXT_INVALID');
 let c,destroy=true;
 try{
  c=await pool.connect();
  await c.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  await c.query("SET LOCAL lock_timeout='1500ms'");
  await c.query("SET LOCAL statement_timeout='5000ms'");
  if(reviewedSchema)await requireReviewedRouteSchema(c,reviewedSchema);
  const q=(sql,args)=>c.query(sql,args);
  const rollback=async result=>{await q('ROLLBACK');destroy=false;return result;};
  if(!await actor(q,scope))return await rollback(fail(403,'ADMIN_REQUIRED'));
  // Legacy previously checked existence, including inactive vehicles.
  const vehicle=(await q('SELECT id FROM vehicles WHERE id=$1 FOR NO KEY UPDATE',[scope.vehicleId])).rows[0];
  if(!vehicle)return await rollback(fail(404,'VEHICLE_NOT_FOUND'));
  // Distinct post-lock statements in READ COMMITTED observe a prior reservation.
  if(!await actor(q,scope))return await rollback(fail(403,'ADMIN_REQUIRED'));
  if((await readCommandGate(q,scope.vehicleId)).pending)return await rollback(fail(409,'ROUTE_COMMAND_PENDING'));
  await advanceLegacyFence(q,scope.vehicleId);
  if(!await actor(q,scope))return await rollback(fail(403,'ADMIN_REQUIRED'));
  const deleted=await q('DELETE FROM gps_history WHERE vehicle_id=$1',[scope.vehicleId]);
  await q('COMMIT');destroy=false;
  return {status:200,body:{ok:true,deletedCount:deleted.rowCount||0,vehicleId:scope.vehicleId,method:scope.method}};
 }catch{
  if(c){try{await c.query('ROLLBACK');destroy=false;}catch{}}
  return fail(503,'ROUTE_COMMAND_UNAVAILABLE');
 }finally{if(c)c.release(destroy);}
}

// Trusted test-only binding; direct legacy fixture calls retain the optional
// old mode. Future runtime wiring must use the reviewed binding.
export const createReviewedLegacyClear=(pool,target)=>scope=>clearLegacyRouteHistory(pool,scope,{reviewedSchema:target?{target}:true});
