// Internal only. No HTTP route or bootstrap imports this module.
import {getSuppressionGeneratorRevision,validSuppressionPreviewRequest} from './tripSuppressionPreview.js';
import {previewReservedRoute,withSuppressionWrite,deriveReservedHideIntent,deriveReservedRestoreIntent,executeReservedHide,executeReservedRestore} from './tripSuppressionWrite.js';
import {reserveRouteCommand,executeRouteCommand} from './tripSuppressionCommand.js';
const fail=(error,status=400)=>({status,body:{error}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const validScope=s=>uuid.test(s?.actorId??'')&&uuid.test(s?.vehicleId??'')&&uuid.test(s?.commandId??'')&&hex.test(s?.tokenHash??'');
// Exact legacy visible-row SQL, with range bound to internal command; never client-row input.
const visible=(vehicleId,range)=>async query=>(await query(`SELECT id,latitude,longitude,accuracy,altitude,speed,heading,observed_at,received_at,driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at FROM gps_history
 WHERE vehicle_id=$1 AND observed_at>=CASE WHEN $2::boolean THEN NOW()-INTERVAL '400 days' ELSE NOW()-INTERVAL '30 days' END
 AND observed_at<CASE WHEN $2::boolean THEN NOW()-INTERVAL '30 days' ELSE 'infinity'::timestamptz END
 ORDER BY observed_at DESC,id DESC LIMIT 120000`,[vehicleId,range==='older'])).rows;
const context=async(scope,selection)=>({...scope,...selection,generatorRevision:await getSuppressionGeneratorRevision(),readVisibleRows:visible(scope.vehicleId,selection.range)});
export async function previewVerifiedRoute(pool,scope,request,options){
 if(!validScope(scope)||!exact(request,['tripId','range'])||!validSuppressionPreviewRequest({...request,vehicleId:scope.vehicleId}))return fail('ROUTE_COMMAND_CONTEXT_INVALID');
 const c=await context(scope,request);
 const result=await withSuppressionWrite(pool,q=>previewReservedRoute(q,c),options);
 return {status:result.status,body:result.body};
}
export async function reserveVerifiedRoute(pool,scope,request,options){
 if(!validScope(scope)||scope.confirmation!=='RESERVE_ONE_ROUTE_COMMAND')return fail('ROUTE_COMMAND_CONTEXT_INVALID');
 let derive;
 if(request?.kind==='hide'&&exact(request,['kind','tripId','range','proofRevision'])&&validSuppressionPreviewRequest({...request,vehicleId:scope.vehicleId})&&hex.test(request.proofRevision)){
  const c=await context(scope,request);derive=q=>deriveReservedHideIntent(q,c);
 }else if(request?.kind==='restore'&&exact(request,['kind','suppressionId','expectedRevision'])&&uuid.test(request.suppressionId)&&request.expectedRevision==='1'){
  derive=q=>deriveReservedRestoreIntent(q,{...scope,...request});
 }else return fail('ROUTE_COMMAND_CONTEXT_INVALID');
 const initial=await withSuppressionWrite(pool,derive,options);
 if(initial.status!==200)return initial;
 return reserveRouteCommand(pool,scope,initial.intent,async q=>{
  const verified=await derive(q);
  return verified.status===200?verified.intent:null;
 },options);
}
export async function executeVerifiedRoute(pool,scope,options){
 if(!validScope(scope)||scope.confirmation!=='EXECUTE_ONE_ROUTE_COMMAND')return fail('ROUTE_COMMAND_CONTEXT_INVALID');
 return executeRouteCommand(pool,scope,async(q,intent,current)=>{
  if(intent.kind==='hide')return executeReservedHide(q,await context(current,intent),intent);
  return executeReservedRestore(q,current,intent);
 },options);
}
