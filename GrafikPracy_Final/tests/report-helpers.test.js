import test from 'node:test';
import assert from 'node:assert/strict';
import {compactWarehouse,parseReportDurationMinutes,formatReportDuration,parseHM} from '../reportHelpers.js';

test('compactWarehouse preserves the existing whitespace removal and uppercase behavior',()=>{
  assert.equal(compactWarehouse('  glp   b '),'GLPB');
  assert.equal(compactWarehouse('PNT A'),'PNTA');
  assert.equal(compactWarehouse(null),'');
});

test('parseReportDurationMinutes handles hours, decimal hours and minutes',()=>{
  assert.equal(parseReportDurationMinutes('2 h 15 min'),135);
  assert.equal(parseReportDurationMinutes('1,5 h'),90);
  assert.equal(parseReportDurationMinutes('45 min'),45);
  assert.equal(parseReportDurationMinutes('0 h'),0);
  assert.equal(parseReportDurationMinutes(''),0);
});

test('formatReportDuration keeps Polish report duration formatting',()=>{
  assert.equal(formatReportDuration(135),'2 h 15 min');
  assert.equal(formatReportDuration(120),'2 h');
  assert.equal(formatReportDuration(45),'45 min');
  assert.equal(formatReportDuration(-5),'0 min');
  assert.equal(formatReportDuration('invalid'),'0 min');
});

test('parseHM converts valid 24-hour clock values and rejects malformed input',()=>{
  assert.equal(parseHM('00:00'),0);
  assert.equal(parseHM('9:05'),545);
  assert.equal(parseHM('23:59'),1439);
  assert.equal(parseHM('24:00'),1440);
  assert.equal(parseHM('9:5'),0);
  assert.equal(parseHM('abc'),0);
  assert.equal(parseHM(null),0);
});
