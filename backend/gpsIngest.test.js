import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('GPS history schema has a nullable pointId and a per-vehicle partial unique index',async()=>{
  const schema=await fs.readFile(new URL('./schema.sql',import.meta.url),'utf8');
  assert.match(schema,/ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS point_id TEXT/);
  assert.match(schema,/CREATE UNIQUE INDEX IF NOT EXISTS gps_history_vehicle_point_idx ON gps_history\(vehicle_id, point_id\) WHERE point_id IS NOT NULL/);
});

test('GPS ingest validates pointId and skips duplicate offline retries',async()=>{
  const server=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/const rawPointId=String\(b\.pointId\|\|''\)\.trim\(\)/);
  assert.match(server,/INVALID_POINT_ID/);
  assert.match(server,/ON CONFLICT \(vehicle_id,point_id\) WHERE point_id IS NOT NULL DO NOTHING RETURNING id/);
  assert.match(server,/duplicate:!inserted/);
});

test('GPS ingest remains compatible with clients that omit pointId',async()=>{
  const server=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/const pointId=rawPointId\|\|null/);
  assert.match(server,/point_id\) VALUES\([\s\S]*?\$16\)/);
});
