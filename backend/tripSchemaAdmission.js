// Internal admission must run on the SAME already-open transaction client
// that will perform the journal operation. No nested BEGIN/COMMIT and no
// separate connection lease. Call before any actor/vehicle/source reads.
// The caller sets bounded lock/statement timeouts before this function.
import {verifiedRemovalSchema} from './employeeRemovalSchema.js';
export class ReviewedRouteSchemaUnavailable extends Error{
 constructor(){super('ROUTE_COMMAND_UNAVAILABLE');this.name='ReviewedRouteSchemaUnavailable';}
}
export async function requireReviewedRouteSchema(client){
 try{
   // Same deterministic order as permanent account deletion.
   await client.query('LOCK TABLE users IN SHARE UPDATE EXCLUSIVE MODE');
   if(await verifiedRemovalSchema(client,'command-v1')!==true)throw new ReviewedRouteSchemaUnavailable();
 }catch{throw new ReviewedRouteSchemaUnavailable();}
}
