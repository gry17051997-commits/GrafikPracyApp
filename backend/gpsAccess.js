import {isStaffProfile} from './accountAccess.js';
/**
 * Current product policy inferred from the app UI:
 * - admin and employees linked by an admin to a staff profile can read the fleet (employee is currently used by the
 *   non-locator fleet dashboard);
 * - locator can read only the vehicle assigned to that user.
 * Unknown roles are denied.
 */
export function canReadVehicleTelemetry({role,userId,assignedUserId,personKey}={}) {
  if(role==='admin')return true;
  if(role==='employee')return Boolean(userId)&&isStaffProfile(personKey);
  if(role==='locator')return Boolean(userId&&assignedUserId&&String(userId)===String(assignedUserId));
  return false;
}
