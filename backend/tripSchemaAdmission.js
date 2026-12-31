// Internal admission must run on the SAME already-open transaction client
// that will perform the journal operation. No nested BEGIN/COMMIT and no
// separate connection lease. Call before any actor/vehicle/source reads.
// The caller sets bounded lock/statement timeouts before this function.
import {verifiedRemovalSchema} from './employeeRemovalSchema.js';
import {tryRouteSchemaShared,verifyRouteDbTarget,verifyRestrictedRouteRuntimeRole} from './routeSchemaLifecycle.js';
export class ReviewedRouteSchemaUnavailable extends Error{
 constructor(){super('ROUTE_COMMAND_UNAVAILABLE');this.name='ReviewedRouteSchemaUnavailable';}
}
export async function requireReviewedRouteSchema(client,options={}){
 try{
   const q=(sql,args)=>client.query(sql,args);
   if(!await tryRouteSchemaShared(q))throw new ReviewedRouteSchemaUnavailable();
   if(options?.target&&(!await verifyRouteDbTarget(q,options.target)||!await verifyRestrictedRouteRuntimeRole(client)))throw new ReviewedRouteSchemaUnavailable();
   // Same deterministic order as permanent account deletion.
   await client.query('LOCK TABLE users IN SHARE UPDATE EXCLUSIVE MODE');
   if(await verifiedRemovalSchema(client,'command-v1')!==true)throw new ReviewedRouteSchemaUnavailable();
 }catch{throw new ReviewedRouteSchemaUnavailable();}
}

// RR read-only cannot take SUX. Controlled migration exclusive advisory
// plus restricted DDL roles and ACCESS SHARE locks cover the same snapshot.
export async function requireReviewedRouteSchemaReadOnly(query,{target}={}){
 try{
  if(target&&(!await verifyRouteDbTarget(query,target)||!await verifyRestrictedRouteRuntimeRole({query})))throw new ReviewedRouteSchemaUnavailable();
  await query('LOCK TABLE users IN ACCESS SHARE MODE');
  if(await verifiedRemovalSchema({query},'command-v1',{readOnly:true})!==true)throw new ReviewedRouteSchemaUnavailable();
 }catch{throw new ReviewedRouteSchemaUnavailable();}
}
