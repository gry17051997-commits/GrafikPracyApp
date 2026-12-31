// Internal test-only wiring, no server/bootstrap import. No generated or
// hardcoded runtime key; caller must supply a 32-byte secret explicitly.
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {cancelRouteCommand,cancelOrphanRouteCommand,findOwnPendingRouteCommand,getOwnRouteCommand} from './tripSuppressionCommand.js';
import {issueOpaqueRestoreManagement,reserveOpaqueRestore} from './tripOpaqueRestore.js';
const invalid=()=>({status:400,body:{error:'ROUTE_COMMAND_CONTEXT_INVALID'}});
const unavailable=()=>({status:503,body:{error:'ROUTE_COMMAND_UNAVAILABLE'}});
export function createOpaqueRouteOps({pool,key,ready}={}){
 const secret=Buffer.isBuffer(key)&&key.length===32?Buffer.from(key):null;
 const reviewed={reviewedSchema:true,opaqueOnly:true};
 if(typeof ready!=='function'||!pool)throw Error('ROUTE_COMMAND_HTTP_NOT_READY');
 // Key-independent status/pending recovery remains available after valid
 // rotation. Missing/invalid key fails the entire test boundary closed.
 return {ready:async()=>!!secret&&await ready()===true,ops:{
  management:(s,v)=>secret?issueOpaqueRestoreManagement(pool,s,v,secret,reviewed):unavailable(),
  preview:(s,v)=>previewVerifiedRoute(pool,s,v,reviewed),
  reserve:(s,v)=>{
   if(!secret)return unavailable();
   if(v?.kind==='hide')return reserveVerifiedRoute(pool,s,v,reviewed);
   if(v?.kind==='restore'){
    const {kind,...request}=v;
    return reserveOpaqueRestore(pool,s,request,secret,reviewed);
   }
   return invalid();
  },
  execute:s=>executeVerifiedRoute(pool,s,reviewed),cancel:s=>cancelRouteCommand(pool,s,reviewed),
  pending:s=>findOwnPendingRouteCommand(pool,s,reviewed),status:s=>getOwnRouteCommand(pool,s,reviewed),
  orphan:s=>cancelOrphanRouteCommand(pool,s,reviewed)
 }};
}
