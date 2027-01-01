// Stage A: pure candidate validation only. No server, API, database or
// transaction harness. The prior endpoint/PG tests remain in draft history;
// integration must be reviewed separately against the current server.
import test from 'node:test';
import assert from 'node:assert/strict';
import {validateScheduleDuration,validateScheduleStorePayload} from './scheduleDurationValidation.js';
import {validateWeekPlan,validateWeeklyTimes,planWeeklyDurationRepair} from '../GrafikPracy_Final/scheduleHelpers.js';

const defaults={8:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'},10:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},12:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}};
const weekId='2027-01-04',a='shift_2027-01-04_1',b='shift_2027-01-05_2';
const clone=x=>JSON.parse(JSON.stringify(x));
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const result=(payload,reason)=>{const actual=validateScheduleDuration(payload);assert.equal(actual.ok,false);assert.equal(actual.reason,reason);return actual;};
const E={person:'A'},F={person:'B'};
const payload=(h,slots={[a]:E,[b]:F},times=defaults[h])=>({weekId,config:{hours:h,times},shifts:slots});

for(const [h,start,end] of [[8,'22:00','06:00'],[10,'20:00','06:00'],[12,'18:00','06:00']]){
 test('pure validator accepts explicit '+h+'h uniform plan with different starts and overnight, including numeric/string system',()=>{
  for(const hours of [h,String(h)]){
   const doc=freeze(payload(hours,{[a]:{person:'A',startTime:start,endTime:end},[b]:F},defaults[h]));
   const before=JSON.stringify(doc);assert.deepEqual(validateScheduleDuration(doc),{ok:true});assert.equal(JSON.stringify(doc),before);
  }
  assert.deepEqual(validateScheduleDuration({weekId,config:{hours:h},shifts:{[a]:E,[b]:F}}),{ok:true});
 });
 test('actual released UI validator and backend agree for '+h+'h defaults and override candidates',()=>{
  for(const [x,y] of [[start,end],['06:00','14:00'],['06:00','16:00'],['06:00','18:00'],['06:00','06:00'],['00:00','24:00'],[0,'16:00'],[null,end],[start,null]]){
   const week=[{shifts:[{person:'A',startTime:x,endTime:y},{person:'B'}]}];
   const config={hours:h,times:defaults[h]},ui=validateWeekPlan({config,week,hours:h,times:defaults[h]});
   const legacy=validateScheduleDuration({week,config}),canonical=validateScheduleDuration({config,shifts:{[a]:week[0].shifts[0],'shift_2027-01-04_2':week[0].shifts[1]}});
   assert.equal(legacy.ok,ui.ok,JSON.stringify([h,x,y,'legacy']));assert.equal(canonical.ok,ui.ok,JSON.stringify([h,x,y,'canonical']));
  }
 });
}
test('complete repaired candidate from actual GP1.83 repair helper accepted, mixed original rejected and unchanged',()=>{
 const week=[{shifts:[{person:'A',startTime:'06:00',endTime:'16:00',locked:true,warehouse:'SP3',off:true,recoveryDelta:1}]},{shifts:[{person:'B',startTime:'22:00',endTime:'10:00',warehouse:'DC2',manual:true}]}];
 const original=freeze({weekId,config:{hours:8,times:defaults[8]},week}),before=JSON.stringify(original);
 let r=result(original,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.equal(r.expectedMinutes,480);assert.equal(r.actualMinutes,600);
 const plan=planWeeklyDurationRepair({week,oldTimes:defaults[8],newTimes:defaults[8],hours:8});assert.equal(plan.ok,true);assert.equal(plan.repairs.length,2);
 const corrected=freeze({...original,week:plan.week});assert.deepEqual(validateScheduleDuration(corrected),{ok:true});
 assert.equal(corrected.week[0].shifts[0].locked,true);assert.equal(corrected.week[0].shifts[0].off,true);assert.equal(corrected.week[0].shifts[0].recoveryDelta,1);assert.equal(corrected.week[1].shifts[0].warehouse,'DC2');assert.equal(JSON.stringify(original),before);
 const partial={...original,week:[plan.week[0],week[1]]};result(partial,'SCHEDULE_SHIFT_DURATION_MISMATCH');
});
test('mixed defaults fail before any occupied slot; per-day override checks include vacant explicit fields',()=>{
 const bad=payload(10,{[a]:{person:null}},{...defaults[10],e1:'14:00'});assert.equal(result(bad,'SCHEDULE_SHIFT_DURATION_MISMATCH').slot,'config_1');
 const vacant=payload(12,{[a]:{person:null,startTime:'06:00',endTime:'14:00'}});assert.equal(result(vacant,'SCHEDULE_SHIFT_DURATION_MISMATCH').slot,a);
});
test('missing explicit system never inferred from global hours or existing planned intervals',()=>{
 for(const config of [undefined,null,{}, {warehouse:'SP3'}, {hours:null}, {times:defaults[8]}]){
  const p={weekId,hours:8,times:defaults[8],shifts:{[a]:{person:'A',startTime:'06:00',endTime:'14:00'}},config};
  assert.equal(result(p,'SCHEDULE_SYSTEM_REQUIRED').ok,false);
 }
 for(const hours of [0,6,9,16,'08',true,{},NaN])result(payload(hours), 'SCHEDULE_SYSTEM_INVALID');
 assert.deepEqual(validateScheduleDuration({weekId,shifts:{[a]:{person:null}}}),{ok:true});
 result({weekId,shifts:{[a]:{person:null,startTime:'06:00',endTime:'14:00'}}},'SCHEDULE_SYSTEM_REQUIRED');
});
test('wall-clock 8/10/12 on Warsaw spring and autumn DST days, independent of elapsed UTC',()=>{
 for(const date of ['2027-03-27','2027-10-30']){
  for(const [hours,start,end] of [[8,'22:00','06:00'],[10,'20:00','06:00'],[12,'18:00','06:00']]){
   const doc={config:{hours,times:defaults[hours]},shifts:{['shift_'+date+'_1']:{person:'A',startTime:start,endTime:end}}};
   assert.equal(validateScheduleDuration(doc).ok,true);
  }
 }
});
test('planned duration only: KAMAG, actual/overtime, rates, OFF and recovery metadata unchanged',()=>{
 const doc=freeze({...payload(8,{[a]:{person:'A',startTime:'06:00',endTime:'14:00',actualStartTime:'05:45',actualEndTime:'18:15',overtimeMinutes:255,rate:380,off:true,recoveryDelta:2},[b]:F}),kamag:[{startTime:'18:00',endTime:'06:00'}],payRates:{A:380},actualHours:12});
 const before=JSON.stringify(doc);assert.deepEqual(validateScheduleDuration(doc),{ok:true});assert.equal(JSON.stringify(doc),before);
});
test('canonical map authoritative over stale legacy shadow and malformed structures fail safely',()=>{
 const doc={...payload(10),week:[{shifts:[{person:'STALE',startTime:'06:00',endTime:'14:00'}]}]};
 assert.deepEqual(validateScheduleDuration(doc),{ok:true});assert.equal(validateScheduleDuration({...doc,shifts:[]}).reason,'SCHEDULE_SLOT_INVALID');
 for(const d of [null,[],true,'bad'])result(d,'SCHEDULE_PAYLOAD_INVALID');
 for(const shifts of [{bad:E},{[a]:null},{[a]:[]}])result({config:{hours:10},shifts},'SCHEDULE_SLOT_INVALID');
 for(const bad of [false,[],{s1:'06:00',e1:'14:00'}])result({config:{hours:8,times:bad},shifts:{[a]:E}},'SCHEDULE_TIME_INVALID');
});
test('legacy multiweek batch validates each explicit weekly config without using global defaults',()=>{
 const w2='2027-01-11',w3='2027-01-18',week=[{shifts:[{person:'A'}]}],doc=freeze({hours:10,weeks:{[weekId]:week,[w2]:week,[w3]:week},weekConfigs:{[weekId]:{hours:8},[w2]:{hours:10},[w3]:{hours:12}}});
 const before=JSON.stringify(doc);assert.deepEqual(validateScheduleStorePayload('main',doc),{ok:true});assert.equal(JSON.stringify(doc),before);
 const missing=clone(doc);delete missing.weekConfigs[w2];assert.deepEqual(validateScheduleStorePayload('main',missing),{ok:false,reason:'SCHEDULE_SYSTEM_REQUIRED',weekId:w2});
 const mixed=clone(doc);mixed.weeks[w3][0].shifts[0]={person:'A',startTime:'06:00',endTime:'14:00'};
 assert.equal(validateScheduleStorePayload('main',mixed).weekId,w3);
 assert.equal(validateScheduleStorePayload(weekId,doc).reason,'SCHEDULE_LEGACY_DOCUMENT_INVALID');
 assert.equal(validateScheduleStorePayload('main',{weeks:[]}).reason,'SCHEDULE_PAYLOAD_INVALID');
});

import * as transition from './scheduleDurationValidation.js';
test('historical invalid complete candidate only permits unrelated changes, complete repair; no partial interval change',()=>{
 const old=freeze(payload(8,{[a]:{person:'A',startTime:'06:00',endTime:'16:00',locked:true},[b]:{person:'B',startTime:'22:00',endTime:'10:00',warehouse:'SP3'}})),before=JSON.stringify(old);
 const unrelated={...old,shifts:{...old.shifts,[a]:{...old.shifts[a],person:'C',warehouse:'DC2',actualMinutes:1000,off:true}}};
 assert.deepEqual(transition.validateScheduleDurationTransition(old,unrelated,weekId),{ok:true,legacyUnchanged:true});
 const partial={...old,shifts:{...old.shifts,[a]:{...old.shifts[a],endTime:'14:00'}}};
 assert.equal(transition.validateScheduleDurationTransition(old,partial,weekId).reason,'SCHEDULE_SHIFT_DURATION_MISMATCH');
 const repaired={...partial,shifts:{...partial.shifts,[b]:{...old.shifts[b],endTime:'06:00'}}};
 assert.deepEqual(transition.validateScheduleDurationTransition(old,repaired,weekId),{ok:true});
 assert.equal(transition.validateScheduleDurationTransition(null,old,weekId).ok,false);
 assert.equal(transition.validateScheduleDurationTransition(repaired,old,weekId).ok,false);
 const third='shift_2027-01-06_1',extra={...old,shifts:{...old.shifts,[third]:{person:'D',startTime:'06:00',endTime:'16:00'}}};
 assert.equal(transition.validateScheduleDurationTransition(old,extra,weekId).ok,false);
 assert.equal(JSON.stringify(old),before);
});
test('historical invalid config detects all incompatible intervals, even when first error is identical',()=>{
 const badTimes={...defaults[8],e1:'16:00'},old=freeze(payload(8,{[a]:E,[b]:F},badTimes));
 const added={...old,shifts:{...old.shifts,'shift_2027-01-06_1':{person:'C'}}};
 assert.equal(transition.validateScheduleDurationTransition(old,added,weekId).ok,false);
 const validAddition={...old,shifts:{...old.shifts,'shift_2027-01-06_2':{person:'C'}}};
 assert.deepEqual(transition.validateScheduleDurationTransition(old,validAddition,weekId),{ok:true,legacyUnchanged:true});
 const oldUnknown=freeze({weekId,shifts:{[a]:E}}),changed={...oldUnknown,shifts:{[a]:{person:'B',warehouse:'DC2'}}};
 assert.deepEqual(transition.validateScheduleDurationTransition(oldUnknown,changed,weekId),{ok:true,legacyUnchanged:true});
 assert.equal(transition.validateScheduleDurationTransition(oldUnknown,{...changed,shifts:{...changed.shifts,[b]:F}},weekId).reason,'SCHEDULE_SYSTEM_REQUIRED');
});
test('legacy canonical conversion retains exact incompatibility; malformed source cannot receive waiver',()=>{
 const old={weekId,config:{hours:8,times:defaults[8]},week:[{shifts:[{person:'A',startTime:'06:00',endTime:'16:00'}]}]};
 const next={...old,shifts:{[a]:{...old.week[0].shifts[0],warehouse:'SP3'}}};
 assert.deepEqual(transition.validateScheduleDurationTransition(old,next,weekId),{ok:true,legacyUnchanged:true});
 const bad={...old,shifts:{[a]:null}};
 assert.equal(transition.validateScheduleDurationTransition(bad,bad,weekId).reason,'SCHEDULE_SLOT_INVALID');
 const third='shift_2027-01-06_1',before={...next,shifts:{...next.shifts,[third]:{person:'C',startTime:'06:00',endTime:'14:00'}}};
 const durationChanged={...before,shifts:{...before.shifts,[third]:{...before.shifts[third],startTime:'07:00',endTime:'15:00'}}};
 assert.equal(transition.validateScheduleDurationTransition(before,durationChanged,weekId).ok,false);
});

test('generic store transition requires explicit week identity for noncanonical IDs and rejects wrong-week/ambiguous plans',()=>{
 const valid=payload(8,{[a]:{person:'A'}});
 const id='12345678-0000-4000-8000-012345678901';
 const f=transition.validateScheduleStoreTransition;
 assert.deepEqual(f(id,null,{...valid,weekId}),{ok:true});
 const {weekId:omitted,...noId}={...valid,weekId};
 assert.equal(f(id,null,noId).reason,'SCHEDULE_WEEK_REQUIRED');
 assert.equal(f(id,null,{...valid,weekId:'2027-01-05'}).reason,'SCHEDULE_WEEK_INVALID');
 assert.equal(f(weekId,null,{...valid,weekId:'2027-01-11'}).reason,'SCHEDULE_WEEK_INVALID');
 assert.equal(f(weekId,null,{...valid,shifts:{'shift_2027-01-11_1':{person:'A'}}}).reason,'SCHEDULE_SLOT_INVALID');
 assert.equal(f(id,null,{weeks:{[weekId]:[]},weekConfigs:{}}).reason,'SCHEDULE_LEGACY_DOCUMENT_INVALID');
});
test('generic legacy main transition rejects partial week repair, mixed new invalid plan, permits whole week removal and preserves metadata',()=>{
 const f=transition.validateScheduleStoreTransition,w2='2027-01-11',w3='2027-01-18';
 const badA={person:'A',startTime:'06:00',endTime:'16:00'},badB={person:'B',startTime:'18:00',endTime:'06:00'};
 const bad=[{shifts:[badA,badB]}],good=[{shifts:[{person:'A',startTime:'06:00',endTime:'14:00'},{person:'B',startTime:'22:00',endTime:'06:00'}]}];
 const old=freeze({weeks:{[weekId]:bad,[w2]:good},weekConfigs:{[weekId]:{hours:8},[w2]:{hours:8}},hours:10});
 assert.deepEqual(f('main',old,{...old,note:'fixture'}),{ok:true});
 assert.equal(f('main',old,{...old,weeks:{...old.weeks,[weekId]:[{shifts:[good[0].shifts[0],badB]}]}}).reason,'SCHEDULE_SHIFT_DURATION_MISMATCH');
 assert.equal(f('main',old,{...old,weeks:{...old.weeks,[w3]:good}}).reason,'SCHEDULE_SYSTEM_REQUIRED');
 assert.deepEqual(f('main',old,{...old,weeks:{[w2]:good},weekConfigs:{[w2]:{hours:8}}}),{ok:true});
 assert.deepEqual(f('main',old,{...old,weeks:{[weekId]:good,[w2]:good}}),{ok:true});
 assert.equal(f('main',null,old).reason,'SCHEDULE_SHIFT_DURATION_MISMATCH');
});

test('global settings transition compares each occupied unresolved planner clock and nominal without rewriting history',()=>{
 const f=transition.validateScheduleSettingsTransition,global={hours:10,times:defaults};
 const state={documents:[{doc_id:weekId,payload:{weekId,shifts:{[a]:{person:'A'}}}}],legacySchedules:[],tombstones:[]};
 const before=JSON.stringify(state);
 assert.deepEqual(f(state,global,{...global,note:'fixture'}),{ok:true});
 assert.equal(f(state,global,{...global,hours:12}).reason,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');
 const changed={...global,times:{...defaults,10:{s1:'07:00',e1:'17:00',s2:'17:00',e2:'03:00'}}};
 assert.equal(f(state,global,changed).reason,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');
 assert.deepEqual(f(state,global,{...global,times:{...defaults,12:{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}}}),{ok:true});
 const explicit={...state,documents:[{doc_id:weekId,payload:{weekId,config:{hours:10,times:defaults[10]},shifts:{[a]:E}}}]};
 assert.deepEqual(f(explicit,global,changed),{ok:true});
 const hoursOnly={...explicit,documents:[{doc_id:weekId,payload:{weekId,config:{hours:10},shifts:{[a]:{person:'A',startTime:'06:00',endTime:'16:00'}}}}]};
 assert.equal(f(hoursOnly,global,changed).reason,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');
 assert.equal(JSON.stringify(state),before);
});
test('settings transition canonical/legacy precedence, tombstones, missing system and delete defaults',()=>{
 const f=transition.validateScheduleSettingsTransition,old={hours:12,times:defaults};
 const plan={weekId,shifts:{[a]:E}},full={...plan,config:{hours:12,times:defaults[12]}};
 const legacy={documents:[],legacySchedules:[{week_id:weekId,payload:plan}],tombstones:[]};
 assert.equal(f(legacy,old,null).reason,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');
 assert.deepEqual(f({...legacy,documents:[{doc_id:weekId,payload:full}]},old,null),{ok:true});
 assert.deepEqual(f({...legacy,tombstones:[{week_id:weekId}]},old,null),{ok:true});
 const aggregate={documents:[{doc_id:'main',payload:{hours:12,times:defaults,weeks:{[weekId]:[{shifts:[E]}]},weekConfigs:{}}}],legacySchedules:[],tombstones:[]};
 assert.equal(f(aggregate,{hours:10,times:defaults},{hours:8,times:defaults}).reason,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');
 assert.deepEqual(f(aggregate,null,{hours:12,times:defaults}),{ok:true});
 const empty={...legacy,legacySchedules:[{week_id:weekId,payload:{shifts:{[a]:{person:null}}}}]};
 assert.deepEqual(f(empty,old,null),{ok:true});
});
