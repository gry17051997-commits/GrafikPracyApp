import test from 'node:test';
import assert from 'node:assert/strict';
import {kamagOwner,overlaps,kamagPay} from './kamagPolicy.js';
const id='12345678-1234-1234-1234-123456789abc';
test('identity from authenticated DB row, never body or personKey',()=>{
  assert.equal(kamagOwner({id,role:'admin',disabled:false,person_key:''}),id);
  assert.equal(kamagOwner({id,role:'employee',disabled:false}),null);
  for(const u of [null,{id,role:'locator',disabled:false},{id,role:'employee',disabled:true},{id,role:'employee'},{id:'P',role:'employee',disabled:false}]) assert.equal(kamagOwner(u),null);
});
test('half-open overlap symmetric, adjacent allowed, cross-midnight',()=>{
  const a={start:Date.UTC(2026,11,27,22),end:Date.UTC(2026,11,28,6)};
  const b={start:Date.UTC(2026,11,28,5),end:Date.UTC(2026,11,28,7)};
  assert.equal(overlaps(a,b),true);assert.equal(overlaps(b,a),true);
  assert.equal(overlaps(a,{start:a.end,end:a.end+1}),false);
  assert.throws(()=>overlaps(a,{start:NaN,end:1}),/INVALID_INTERVAL/);
});
test('individual snapshot integer grosz and explicit overtime only',()=>{
  assert.equal(kamagPay({shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:90}),42500);
  assert.equal(kamagPay({shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:0}),38000);
  assert.throws(()=>kamagPay({shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:-1}),/INVALID_OVERTIME/);
});

import {mainPlan,parseShift,parseInstant,localWeekBounds,isRosterPerson,kamagPlanKind,validateKamagPlan} from './kamagPolicy.js';
const doc=(doc_id,payload)=>({doc_id,payload});
const state=(documents,settings={})=>({documents,settings});
test('absolute time validation: invalid calendar, fractions, local ambiguous wall timestamp; explicit offsets distinguish DST repeated hour',()=>{
  for(const v of ['2027-02-29T10:00:00Z','2027-03-28T02:30','2027-01-01T10:60Z','2027-01-01T10:00:01Z','2027-01-01T10:00+15:00'])assert.throws(()=>parseInstant(v),/INVALID_KAMAG_INPUT/);
  assert.equal(parseInstant('2027-10-31T02:30:00+01:00')-parseInstant('2027-10-31T02:30:00+02:00'),3600000);
  assert.throws(()=>parseShift({startsAt:'2027-01-01T08:00Z',endsAt:'2027-01-01T18:00Z',expectedRevision:0,overtimeMinutes:90}),/INVALID_KAMAG_INPUT/);
  assert.equal(parseShift({startsAt:'2027-01-01T08:00Z',endsAt:'2027-01-01T18:00Z',actualStartsAt:'2027-01-01T08:00Z',actualEndsAt:'2027-01-01T19:00Z',expectedRevision:0,overtimeMinutes:90}).overtimeMinutes,90);
});
test('main schedule parser: canonical map wins stale legacy, date and fixed existing main rate; non-owner absent',()=>{
  const plan=mainPlan(state([doc('2027-01-04',{config:{hours:12},week:[{shifts:[{person:'P',startTime:'21:00',endTime:'22:00'}]}],shifts:{'shift_2027-01-04_1':{person:'M'},'shift_2027-01-04_2':{person:'P'}}})]),'P');
  assert.equal(plan.length,1);assert.equal(plan[0].startsAt,'2027-01-04T17:00:00.000Z');
  assert.equal(plan[0].endsAt,'2027-01-05T05:00:00.000Z');assert.equal(plan[0].shiftGrosz,36000);
});
test('DST nonexistent main clock is unavailable; repeated hour uses conservative protection, Warsaw week boundaries reflect DST',()=>{
  const spring=state([doc('2027-03-22',{config:{hours:10},shifts:{'shift_2027-03-28_1':{person:'P',startTime:'02:30',endTime:'04:30'}}})]);
  assert.throws(()=>mainPlan(spring,'P'),/KAMAG_MAIN_UNAVAILABLE/);
  assert.deepEqual(mainPlan(spring,'P',[{start:Date.parse('2027-04-04T03:00Z'),end:Date.parse('2027-04-04T04:00Z')}]),[]);
  const fall=state([doc('2027-10-25',{config:{hours:10},shifts:{'shift_2027-10-31_1':{person:'P',startTime:'02:00',endTime:'02:30'}}})]);
  const plan=mainPlan(fall,'P');assert.equal(plan[0].startsAt,'2027-10-31T00:00:00.000Z');assert.equal(plan[0].endsAt,'2027-10-31T01:30:00.000Z');
  assert.equal(localWeekBounds('2027-10-25').end-localWeekBounds('2027-10-25').start,169*3600000);
});
test('ambiguous legacy settings fallback does not fabricate main overlap; roster validation excludes unknown or archived',()=>{
  const schedule=doc('2027-01-04',{shifts:{'shift_2027-01-04_1':{person:'P'}}});
  assert.throws(()=>mainPlan(state([schedule],{hours:10,times:{10:{s1:'07:00',e1:'17:00',s2:'17:00',e2:'03:00'}}}),'P'),/KAMAG_MAIN_UNAVAILABLE/);
  assert.equal(isRosterPerson('P',{}),true);assert.equal(isRosterPerson('E_unknown',{}),false);
  assert.equal(isRosterPerson('E_a',{customPeople:{E_a:{name:'Archived',archived:true}}}),false);
  assert.equal(isRosterPerson('E_a',{customPeople:{E_a:{name:'Active'}}}),true);
});

test('planned KAMAG D/N Warsaw wall times include DST nights and year/decade boundary',()=>{
  const make=(a,b)=>({start:parseInstant(a),end:parseInstant(b)});
  for(const [a,b,kind,hours] of [
    ['2027-01-10T06:00+01:00','2027-01-10T18:00+01:00','day',12],
    ['2027-03-27T18:00+01:00','2027-03-28T06:00+02:00','night',11],
    ['2027-10-30T18:00+02:00','2027-10-31T06:00+01:00','night',13],
    ['2029-12-31T18:00+01:00','2030-01-01T06:00+01:00','night',12]
  ]){
    const p=make(a,b);assert.equal(kamagPlanKind(p.start,p.end),kind);
    assert.equal((p.end-p.start)/3600000,hours);assert.doesNotThrow(()=>validateKamagPlan(p));
  }
  for(const [a,b] of [['2027-01-10T08:00+01:00','2027-01-10T20:00+01:00'],['2027-01-10T06:00+01:00','2027-01-10T17:59+01:00'],['2027-01-10T18:00+01:00','2027-01-11T18:00+01:00']]){
    assert.throws(()=>validateKamagPlan(make(a,b)),/INVALID_KAMAG_PLAN/);
  }
  const old=make('2027-01-10T08:00+01:00','2027-01-10T20:00+01:00');
  const current={starts_at:new Date(old.start),ends_at:new Date(old.end)};
  assert.doesNotThrow(()=>validateKamagPlan({...old,actualStart:old.start,actualEnd:old.end+60000},current));
  assert.throws(()=>validateKamagPlan(make('2027-01-10T06:00+01:00','2027-01-10T18:00+01:00'),current),/KAMAG_LEGACY_PLAN_LOCKED/);
  const fixed=make('2027-01-10T06:00+01:00','2027-01-10T18:00+01:00');
  assert.doesNotThrow(()=>validateKamagPlan(make('2027-01-10T18:00+01:00','2027-01-11T06:00+01:00'),{starts_at:new Date(fixed.start),ends_at:new Date(fixed.end)}));
});
