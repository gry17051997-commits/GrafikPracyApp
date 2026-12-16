import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeGpsPayload} from './gpsPayload.js';

test('GPS payload preserves missing telemetry as null while retaining real zero values',()=>{
  const result=normalizeGpsPayload({
    latitude:0,longitude:0,accuracy:null,altitude:null,speed:null,heading:null,observedAt:null,pointId:null
  },123456);
  assert.equal(result.ok,true);
  assert.equal(result.latitude,0);
  assert.equal(result.longitude,0);
  assert.equal(result.accuracy,null);
  assert.equal(result.altitude,null);
  assert.equal(result.speed,null);
  assert.equal(result.heading,null);
  assert.equal(result.observed.getTime(),123456);
  assert.equal(result.pointId,null);
});

test('GPS payload retains explicit zero speed and optional numeric measurements',()=>{
  const result=normalizeGpsPayload({latitude:'51.1',longitude:'16.2',speed:0,accuracy:0,altitude:0,heading:0,observedAt:1000,pointId:'p-1'});
  assert.equal(result.ok,true);
  assert.equal(result.speed,0);
  assert.equal(result.accuracy,0);
  assert.equal(result.altitude,0);
  assert.equal(result.heading,0);
  assert.equal(result.observed.getTime(),1000);
  assert.equal(result.pointId,'p-1');
});

test('GPS payload accepts legacy ISO timestamps without changing their instant',()=>{
  const result=normalizeGpsPayload({latitude:51,longitude:16,observedAt:'2026-12-16T04:00:00.000Z'});
  assert.equal(result.ok,true);
  assert.equal(result.observed.toISOString(),'2026-12-16T04:00:00.000Z');
});

test('GPS payload rejects invalid coordinates, timestamps and point IDs',()=>{
  assert.equal(normalizeGpsPayload({latitude:91,longitude:0}).error,'INVALID_COORDINATES');
  assert.equal(normalizeGpsPayload({latitude:0,longitude:181}).error,'INVALID_COORDINATES');
  assert.equal(normalizeGpsPayload({latitude:0,longitude:0,observedAt:'not-a-time'}).error,'INVALID_OBSERVED_AT');
  assert.equal(normalizeGpsPayload({latitude:0,longitude:0,pointId:'bad id'}).error,'INVALID_POINT_ID');
});
