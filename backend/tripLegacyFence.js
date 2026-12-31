// Internal-only synchronization primitive. Both new reservations and legacy
// clears hold the same vehicle row lock before touching this tuple. An RC
// clear advances it in the same transaction as the raw delete; a SERIALIZABLE
// reservation with a pre-clear snapshot cannot update/insert it and commit.
export async function advanceLegacyFence(query,vehicleId){
 const result=await query(`INSERT INTO gps_trip_legacy_fences(vehicle_id,generation) VALUES($1,1)
  ON CONFLICT(vehicle_id) DO UPDATE SET generation=gps_trip_legacy_fences.generation+1
  RETURNING generation::text AS generation`,[vehicleId]);
 if(result.rows.length!==1||!/^[1-9][0-9]*$/.test(result.rows[0].generation??''))throw Error('ROUTE_LEGACY_FENCE_UNVERIFIED');
}
