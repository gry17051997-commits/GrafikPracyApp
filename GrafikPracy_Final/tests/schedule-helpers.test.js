import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyWeek,generateWeek,cloneWeek,shiftTime,hexToRgb,contrastText} from '../scheduleHelpers.js';

test('emptyWeek creates seven days with two independent empty shifts',()=>{
  const week=emptyWeek('SP3');
  assert.equal(week.length,7);
  assert.equal(week[0].warehouse,'SP3');
  assert.deepEqual(week[0].shifts.map(s=>s.id),['0-1','0-2']);
  assert.ok(week.every(day=>day.shifts.length===2&&day.shifts.every(s=>s.person===null&&s.locked===false&&s.manual===false)));
});

test('generateWeek preserves P/M alternating pattern and leaves Sunday empty',()=>{
  const week=generateWeek('P','DC2');
  assert.deepEqual(week.slice(0,6).map(day=>day.shifts.map(s=>s.person)),[['P','M'],['M','P'],['P','M'],['M','P'],['P','M'],['M','P']]);
  assert.deepEqual(week[6].shifts.map(s=>s.person),[null,null]);
  assert.ok(week.every(day=>day.warehouse==='DC2'));
});

test('generateWeek treats non-P rotation as M first, matching existing behavior',()=>{
  assert.deepEqual(generateWeek('M')[0].shifts.map(s=>s.person),['M','P']);
  assert.deepEqual(generateWeek('unexpected')[0].shifts.map(s=>s.person),['M','P']);
});

test('cloneWeek clones days and shifts without mutating source',()=>{
  const source=generateWeek();
  const copy=cloneWeek(source);
  assert.deepEqual(copy,source);
  assert.notEqual(copy,source);
  assert.notEqual(copy[0],source[0]);
  assert.notEqual(copy[0].shifts,source[0].shifts);
  assert.notEqual(copy[0].shifts[0],source[0].shifts[0]);
  copy[0].shifts[0].person='L';
  assert.equal(source[0].shifts[0].person,'P');
});

test('shiftTime supports default slots and per-shift overrides',()=>{
  const times={s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'};
  assert.equal(shiftTime(times,1),'06:00–16:00');
  assert.equal(shiftTime(times,2),'16:00–02:00');
  assert.equal(shiftTime(times,1,{startTime:'07:15',endTime:'17:15'}),'07:15–17:15');
});

test('hexToRgb and contrastText preserve current color behavior',()=>{
  assert.deepEqual(hexToRgb('#ffffff'),{r:255,g:255,b:255});
  assert.deepEqual(hexToRgb('#000000'),{r:0,g:0,b:0});
  assert.equal(contrastText('#ffffff'),'#11151c');
  assert.equal(contrastText('#000000'),'#ffffff');
});
