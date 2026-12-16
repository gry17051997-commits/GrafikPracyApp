const GPS_HISTORY_INSERT_SQL = 'INSERT INTO gps_history(vehicle_id,latitude,longitude,accuracy,altitude,speed,heading,observed_at,driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at,point_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT (vehicle_id,point_id) WHERE point_id IS NOT NULL DO NOTHING RETURNING id';

export async function insertGpsHistoryPoint(query, point) {
  const driver = point.driverAssignment || {};
  const result = await query(GPS_HISTORY_INSERT_SQL, [
    point.vehicleId,
    point.latitude,
    point.longitude,
    point.accuracy,
    point.altitude,
    point.speed,
    point.heading,
    point.observedAt,
    driver.driverKey ?? null,
    driver.driverName ?? null,
    driver.driverColor ?? null,
    driver.shiftDate ?? null,
    driver.shiftNumber ?? null,
    driver.shiftStartedAt ?? null,
    driver.shiftEndedAt ?? null,
    point.pointId ?? null
  ]);
  const inserted = Number(result.rowCount) > 0;
  return {inserted, duplicate: !inserted};
}
