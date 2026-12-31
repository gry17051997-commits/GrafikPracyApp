// Internal candidate only, never mounted. The old raw-ID command HTTP adapter
// remains HOLD. Future reserve must call deriveOpaqueRestoreIntent *inside*
// its SERIALIZABLE verified transaction, not trust a preflight result.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {selectableRestoreRows} from './tripRestoreSummary.js';
import {getSuppressionGeneratorRevision,readSuppressionContext} from './tripSuppressionPreview.js';
import {withSuppressionWrite,fetchProjection,deriveReservedRestoreIntent} from './tripSuppressionWrite.js';
import {readCommandGate,reserveOpaqueRestoreCommand} from './tripSuppressionCommand.js';
const TTL=120000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
const trip=/^trip-[1-9][0-9]{0,18}$/;
const validTrip=v=>typeof v==='string'&&trip.test(v)&&BigInt(v.slice(5))<=9223372036854775807n;
const validScope=s=>uuid.test(s?.actorId??'')&&uuid.test(s?.vehicleId??'')&&hex.test(s?.tokenHash??'');
const validKey=k=>Buffer.isBuffer(k)&&k.length===32;
const validRange=r=>['recent','older'].includes(r);
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const issueFail=(status,error)=>({status,body:{error}});
const unavailable=()=>issueFail(503,'ROUTE_RESTORE_UNAVAILABLE');
const stale=()=>issueFail(409,'ROUTE_RESTORE_HANDLE_STALE');
async function lockScope(q,s){
 const actor=(await q(`SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$1
  AND s.token_hash=$2 AND s.expires_at>clock_timestamp() AND u.role='admin' AND NOT u.disabled FOR SHARE OF u,s`,[s.actorId,s.tokenHash])).rows[0];
 if(!actor)return issueFail(403,'ADMIN_REQUIRED');
 const vehicle=(await q('SELECT id FROM vehicles WHERE id=$1 AND active=true FOR NO KEY UPDATE',[s.vehicleId])).rows[0];
 return vehicle?null:issueFail(404,'VEHICLE_NOT_FOUND');
}
async function dbNow(q){
 const value=(await q('SELECT floor(extract(epoch FROM clock_timestamp())*1000)::text AS now')).rows[0]?.now;
 if(typeof value!=='string'||!/^[0-9]{13}$/.test(value))throw Error('ROUTE_RESTORE_CLOCK_UNVERIFIED');
 return Number(value);
}
const rowsFor=async(q,vehicleId,range)=>(await q(`SELECT id,latitude,longitude,accuracy,altitude,speed,heading,observed_at,received_at,driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at FROM gps_history
 WHERE vehicle_id=$1 AND observed_at>=CASE WHEN $2::boolean THEN NOW()-INTERVAL '400 days' ELSE NOW()-INTERVAL '30 days' END
 AND observed_at<CASE WHEN $2::boolean THEN NOW()-INTERVAL '30 days' ELSE 'infinity'::timestamptz END
 ORDER BY observed_at DESC,id DESC LIMIT 120000`,[vehicleId,range==='older'])).rows;
async function exactManagement(q,s,range){
 const denied=await lockScope(q,s);if(denied)return denied;
 const source=await readSuppressionContext({query:q,vehicleId:s.vehicleId,writer:true});
 if(source.error)return unavailable();
 const gate=await readCommandGate(q,s.vehicleId);
 if(gate.pending)return issueFail(409,'ROUTE_COMMAND_PENDING');
 const revision=await getSuppressionGeneratorRevision();
 const projection=await fetchProjection(q,s.vehicleId,range,revision,await rowsFor(q,s.vehicleId,range),{writer:true});
 if(!hex.test(projection.revision)||projection.management.length>16)return unavailable();
 const rows=projection.management.filter(row=>projection.hidden.has(row.tripId));
 if(rows.some(row=>!uuid.test(row.id)||row.revision!=='1'||!validTrip(row.tripId))||
    new Set(rows.map(row=>row.tripId)).size!==rows.length||rows.length!==projection.hidden.size)return unavailable();
 const selected=selectableRestoreRows(rows,projection.summaryByTripId);
 const after=await lockScope(q,s);if(after)return after;
 return {...selected,reviewRequired:projection.reviewRequired||selected.unselectableCount>0,projectionRevision:projection.revision,gateRevision:gate.revision};
}
const mac=(key,s,range,row,context,expiry)=>createHmac('sha256',key).update(JSON.stringify([
 'route-restore-handle-v1',s.actorId,s.tokenHash,s.vehicleId,range,row.tripId,row.id,row.revision,
 context.projectionRevision,context.gateRevision,expiry
])).digest();
const token=(key,s,range,row,c,expiry)=>'v1.'+expiry+'.'+mac(key,s,range,row,c,expiry).toString('hex');
const parsed=v=>{
 const m=typeof v==='string'&&v.match(/^v1\.([0-9]{13})\.([0-9a-f]{64})$/);
 return m?{expiry:Number(m[1]),mac:Buffer.from(m[2],'hex')}:null;
};
// Only this DTO is suitable for a later authenticated HTTP handler.
export async function issueOpaqueRestoreManagement(pool,scope,request,key,options){
 if(!validScope(scope)||!exact(request,['range'])||!validRange(request.range))return issueFail(400,'ROUTE_RESTORE_CONTEXT_INVALID');
 if(!validKey(key))return unavailable();
 try{
  return await withSuppressionWrite(pool,async q=>{
   const c=await exactManagement(q,scope,request.range);
   if(c.status)return c;
   const expiry=await dbNow(q)+TTL;
   const denied=await lockScope(q,scope);if(denied)return denied;
   return {status:200,body:{vehicleId:scope.vehicleId,range:request.range,items:c.rows.map(row=>({
    tripId:row.tripId,handle:token(key,scope,request.range,row,c,expiry),expiresAt:new Date(expiry).toISOString(),summary:row.summary
   })),reviewRequired:c.reviewRequired,unselectableCount:c.unselectableCount}};
  },options);
 }catch{return unavailable();}
}
// Trusted server-only intent, NOT an HTTP DTO; raw suppression IDs do not
// enter any issue/error payload. Future authoritative reserve re-verifies
// this function in its own transaction before it can persist the intent.
export async function deriveOpaqueRestoreIntent(query,scope,request,key){
 if(!validScope(scope)||!uuid.test(scope?.commandId??'')||!exact(request,['range','tripId','handle'])||
    !validRange(request.range)||!validTrip(request.tripId))return issueFail(400,'ROUTE_RESTORE_CONTEXT_INVALID');
 if(!validKey(key))return unavailable();
 const candidate=parsed(request.handle);if(!candidate)return stale();
 try{
  const c=await exactManagement(query,scope,request.range);if(c.status)return c;
  const now=await dbNow(query);
  if(candidate.expiry<=now||candidate.expiry>now+TTL)return stale();
  const row=c.rows.find(row=>row.tripId===request.tripId);
  if(!row||!timingSafeEqual(candidate.mac,mac(key,scope,request.range,row,c,candidate.expiry)))return stale();
  const result=await deriveReservedRestoreIntent(query,{...scope,suppressionId:row.id,expectedRevision:row.revision});
  if(result.status!==200)return stale();
  if(await dbNow(query)>=candidate.expiry)return stale();
  const denied=await lockScope(query,scope);if(denied)return denied;
  return {status:200,intent:result.intent};
 }catch{return unavailable();}
}

// Trusted adapter for this isolated reserve-only slice. Same exact request
// and session produce the same keyed receipt digest; no raw handle/token
// is stored. New sessions recover durable own commands via status/pending.
export async function reserveOpaqueRestore(pool,scope,request,key,options){
 if(!validScope(scope)||!uuid.test(scope?.commandId??'')||scope.confirmation!=='RESERVE_ONE_ROUTE_COMMAND'||
    !exact(request,['range','tripId','handle'])||!validRange(request.range)||!validTrip(request.tripId))
  return issueFail(400,'ROUTE_RESTORE_CONTEXT_INVALID');
 if(!validKey(key))return unavailable();
 const candidate=parsed(request.handle);if(!candidate)return stale();
 const requestDigest=createHmac('sha256',key).update(JSON.stringify([
  'route-opaque-reserve-v1',scope.actorId,scope.tokenHash,scope.vehicleId,scope.commandId,request.range,request.tripId,request.handle
 ])).digest('hex');
 try{
  return await reserveOpaqueRestoreCommand(pool,scope,{tripId:request.tripId,range:request.range,requestDigest,expiry:candidate.expiry},
    q=>deriveOpaqueRestoreIntent(q,scope,request,key),options);
 }catch{return unavailable();}
}
