import {approvedEmployee} from './accountAccess.js';
/**
 * Current product policy inferred from the app UI:
 * - admin and employees with a valid profile or explicit database approval can read the fleet (employee is currently used by the
 *   non-locator fleet dashboard);
 * - locator can read only the vehicle assigned to that user.
 * Unknown roles are denied.
 */
export function canReadVehicleTelemetry({role,userId,assignedUserId,personKey,unlinkedApproved}={}) {
  if(role==='admin')return true;
  if(role==='employee')return Boolean(userId)&&approvedEmployee(personKey,unlinkedApproved);
  if(role==='locator')return Boolean(userId&&assignedUserId&&String(userId)===String(assignedUserId));
  return false;
}
