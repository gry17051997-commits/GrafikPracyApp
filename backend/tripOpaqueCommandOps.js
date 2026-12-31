// Internal test-only wiring, no server/bootstrap import. No generated or
// hardcoded runtime key; caller must supply a 32-byte secret explicitly.
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {cancelRouteCommand,cancelOrphanRouteCommand,findOwnPendingRouteCommand,getOwnRouteCommand,getRouteCommandGate,getRouteCommandCapability} from './tripSuppressionCommand.js';
import {issueOpaqueRestoreManagement,reserveOpaqueRestore} from './tripOpaqueRestore.js';
const invalid=()=>({status:400,body:{error:'ROUTE_COMMAND_CONTEXT_INVALID'}});
const unavailable=()=>({status:503,body:{error:'ROUTE_COMMAND_UNAVAILABLE'}});
export function createOpaqueRouteOps({pool,key,ready,mode,target}={}){
 const secret=Buffer.isBuffer(key)&&key.length===32?Buffer.from(key):null;
 const reviewed={reviewedSchema:target?{target}:true,opaqueOnly:true};
 const currentMode=()=>typeof mode==='function'?mode():(secret?'active':'unavailable');
 const recover=()=>['active','drain'].includes(currentMode());
 const active=()=>currentMode()==='active'&&!!secret;
 if(typeof ready!=='function'||!pool)throw Error('ROUTE_COMMAND_HTTP_NOT_READY');
 // Key-independent status/pending recovery remains available after valid
 // rotation. Missing/invalid key fails the entire test boundary closed.
 return {ready:async()=>recover()&&await ready()===true,ops:{
  capability:(s,v)=>{
   const mode=currentMode();
   return mode==='drain'||mode==='active'&&!!secret?getRouteCommandCapability(pool,s,v,{...reviewed,mode}):unavailable();
  },
  management:(s,v)=>active()?issueOpaqueRestoreManagement(pool,s,v,secret,reviewed):unavailable(),
  preview:(s,v)=>active()?previewVerifiedRoute(pool,s,v,reviewed):unavailable(),
  reserve:(s,v)=>{
   if(!active())return unavailable();
   if(v?.kind==='hide')return reserveVerifiedRoute(pool,s,v,reviewed);
   if(v?.kind==='restore'){
    const {kind,...request}=v;
    return reserveOpaqueRestore(pool,s,request,secret,reviewed);
   }
   return invalid();
  },
  execute:s=>active()?executeVerifiedRoute(pool,s,reviewed):unavailable(),cancel:s=>recover()?cancelRouteCommand(pool,s,reviewed):unavailable(),
  pending:s=>recover()?findOwnPendingRouteCommand(pool,s,reviewed):unavailable(),status:s=>recover()?getOwnRouteCommand(pool,s,reviewed):unavailable(),
  orphan:s=>recover()?cancelOrphanRouteCommand(pool,s,reviewed):unavailable(),gate:s=>recover()?getRouteCommandGate(pool,s,reviewed):unavailable()
 }};
}
