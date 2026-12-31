// Internal test-only wiring, no server/bootstrap import. No generated or
// hardcoded runtime key; caller must supply a 32-byte secret explicitly.
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {cancelRouteCommand,cancelOrphanRouteCommand,findOwnPendingRouteCommand,getOwnRouteCommand} from './tripSuppressionCommand.js';
import {issueOpaqueRestoreManagement,reserveOpaqueRestore} from './tripOpaqueRestore.js';
const invalid=()=>({status:400,body:{error:'ROUTE_COMMAND_CONTEXT_INVALID'}});
const unavailable=()=>({status:503,body:{error:'ROUTE_COMMAND_UNAVAILABLE'}});
export function createOpaqueRouteOps({pool,key,ready}={}){
 const secret=Buffer.isBuffer(key)&&key.length===32?Buffer.from(key):null;
 if(typeof ready!=='function'||!pool)throw Error('ROUTE_COMMAND_HTTP_NOT_READY');
 // Key-independent status/pending recovery remains available after valid
 // rotation. Missing/invalid key fails the entire test boundary closed.
 return {ready:async()=>!!secret&&await ready()===true,ops:{
  management:(s,v)=>secret?issueOpaqueRestoreManagement(pool,s,v,secret):unavailable(),
  preview:(s,v)=>previewVerifiedRoute(pool,s,v),
  reserve:(s,v)=>{
   if(!secret)return unavailable();
   if(v?.kind==='hide')return reserveVerifiedRoute(pool,s,v);
   if(v?.kind==='restore'){
    const {kind,...request}=v;
    return reserveOpaqueRestore(pool,s,request,secret);
   }
   return invalid();
  },
  execute:s=>executeVerifiedRoute(pool,s,{opaqueOnly:true}),cancel:s=>cancelRouteCommand(pool,s,{opaqueOnly:true}),
  pending:s=>findOwnPendingRouteCommand(pool,s,{opaqueOnly:true}),status:s=>getOwnRouteCommand(pool,s,{opaqueOnly:true}),
  orphan:s=>cancelOrphanRouteCommand(pool,s,{opaqueOnly:true})
 }};
}
