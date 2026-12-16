import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {insertGpsHistoryPoint} from './gpsHistoryInsert.js';

const databaseUrl = process.env.GPS_TEST_DATABASE_URL || process.env.DATABASE_URL;

test('PostgreSQL GPS retry stores one row and returns duplicate on repeated pointId', {skip: !databaseUrl}, async t => {
  const {default: pg} = await import('pg');
  const pool = new pg.Pool({connectionString: databaseUrl});
  const client = await pool.connect();
  t.after(async () => {
    client.release();
    await pool.end();
  });

  await client.query('CREATE TEMP TABLE gps_history (id BIGSERIAL PRIMARY KEY, vehicle_id UUID NOT NULL, latitude DOUBLE PRECISION NOT NULL, longitude DOUBLE PRECISION NOT NULL, accuracy DOUBLE PRECISION, altitude DOUBLE PRECISION, speed DOUBLE PRECISION, heading DOUBLE PRECISION, observed_at TIMESTAMPTZ NOT NULL, driver_key TEXT, driver_name TEXT, driver_color TEXT, shift_date DATE, shift_number SMALLINT, shift_started_at TIMESTAMPTZ, shift_ended_at TIMESTAMPTZ, point_id TEXT)');
  await client.query('CREATE UNIQUE INDEX gps_history_vehicle_point_idx ON gps_history(vehicle_id, point_id) WHERE point_id IS NOT NULL');

  const vehicleId = randomUUID();
  const point = {
    vehicleId,
    latitude: 51.1,
    longitude: 17.0,
    accuracy: 5,
    altitude: null,
    speed: 12.5,
    heading: 90,
    observedAt: new Date('2026-12-16T10:00:00.000Z'),
    driverAssignment: {
      driverKey: 'P',
      driverName: 'Test Driver',
      driverColor: '#123456',
      shiftDate: '2026-12-16',
      shiftNumber: 1,
      shiftStartedAt: '2026-12-16T06:00:00.000Z',
      shiftEndedAt: null
    },
    pointId: 'gps-retry-point-001'
  };
  const query = (sql, params) => client.query(sql, params);

  const first = await insertGpsHistoryPoint(query, point);
  const retry = await insertGpsHistoryPoint(query, point);
  const count = await client.query('SELECT COUNT(*)::int AS count FROM gps_history WHERE vehicle_id=$1 AND point_id=$2', [vehicleId, point.pointId]);

  assert.deepEqual(first, {inserted: true, duplicate: false});
  assert.deepEqual(retry, {inserted: false, duplicate: true});
  assert.equal(count.rows[0].count, 1);
});
